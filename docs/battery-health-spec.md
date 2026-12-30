# Battery health report: spec

## Problem

An owner sees the pack capacity Wattson reports drift down over a first
autumn and winter and wants to know: **is the pack degrading, or is it cold
weather or a drifting estimate?** A chart alone shows the drift but cannot
explain it. The report should answer in plain English, say how sure it is, and
say "not yet" when the data cannot tell.

A second, longer question (do some models lose less than others?) needs data
from many owners, so the report also has an anonymized export.

## What the API can and cannot tell us

| Signal | Where | What it is |
| --- | --- | --- |
| `capacity_kwh` | every poll | The car's own estimate (`batteryCapacity`). Not a measurement, and not usable capacity. |
| `range_mi / soc` | every poll | Implied full range. |
| `odometer` | every poll | Meters, so capacity can also be plotted per mile. |
| `sw_version` | every poll, if the car sends it | Installed software (`otaCurrentVersion`), from when Wattson began recording it. Not yet confirmed on a live R2. |
| Ambient temperature | `weather_cache`, `trips.temp_f` | Outside air from Open-Meteo, not the car. |

Not available: pack temperature, cell voltages, charge counters, cycle count,
state of health, pack size and trim.

Three consequences:

- **We only see the estimate.** The car can revise it without the pack
  changing, and a steady bias looks exactly like wear. A software update may
  change how the car works the estimate out, so the version is recorded.
- **Implied range may not be independent evidence.** On the R2 data checked so
  far the two indexes match within a few tenths of a percent, which suggests
  the car works range out from the same capacity estimate. Both falling
  together therefore does not confirm wear. The report checks this for each
  car and says so.
- **Outside air is a stand-in for pack temperature.** The pack warms and cools
  slowly, and a garage or a drive changes it. Weekly medians blunt this.

## Method

`battery_health.py` holds pure functions; only its "database" section reads
and saves.

1. **Clean.** Drop impossible readings (`readings.drop_glitches`), capacity
   that is zero or missing, and repeats of one cached reading while the car
   sleeps (same `cloud_sync_ts` and values).
2. **Prefer settled readings.** Each day uses readings taken neither while
   charging nor within 10 minutes of waking, if it has any. Implied range also
   needs 20% battery or more, because rounding is magnified below that.
3. **Aggregate.** Median per day, then median of days per week (Monday start),
   so a day of frequent polling counts no more than a quiet one.
4. **Join temperature.** The cached value for that hour in the car's ~11 km
   cell, else the nearest cached cell within about 0.5 degrees, else the
   nearest trip within 12 hours, else none. Weather used to be fetched only
   for drives; the poller now also fills in parked days, a few per poll, from
   the same source with the same rounded location (see "Weather lookups").
5. **Fit.** Least squares on weekly points:
   `capacity = a + b * years + c * temperature`. `b` is the
   temperature-adjusted trend. The raw trend is the same fit without
   temperature. 95% intervals are widened for week-to-week autocorrelation.
   Nobody outside Rivian knows how the estimate reacts to cold, and assuming
   the wrong reaction leaves a leftover slope that looks just like wear. So
   the fit runs three times: with the same week's temperature, with the mean
   of the last five weeks (a pack that trails the season), and counting only
   degrees below 55°F. The best fit is shown; a loss must appear in all three
   (see "Verdicts").
   Rates are given in kWh and as a percentage of the first-week baseline.
6. **Mileage.** The same fit against odometer per 10,000 miles, once 1,000
   miles are covered. Time and miles rise together, so this is another view of
   the same loss, not an extra one.
7. **Software updates.** See below. Shifts that came with an update are taken
   out before steps 5 and 6.

"Now" is the median of the last seven days with data, not the latest poll: a
single reading can sit a percent or more away from it.

## Software updates

Wear is gradual. A jump in the estimate within days of an update is more
likely the car working it out differently. Around each version change, the
report looks four weeks either way for the jump that best fits on top of a
straight line. It is put down to the update when all of these hold:

- it is within 7 days of the day the new version was first seen;
- it is at least 1% of the baseline, and its 95% interval excludes zero;
- it is more than 1.25 times the biggest jump the same estimate makes away from
  any update;
- where temperatures are available on both sides, the weather did not turn
  8°F or more in the same direction.

The report then says: "Software changed to X around <date>; capacity estimate
shifted by Y kWh — may be a BMS recalibration, not wear." The verdict and the
adjusted trend leave the shift out, and confidence drops one level because its
size is an estimate. Current capacity, the raw trend and the export stay as the
car reported them. If a loss shows only once a shift is taken out, the verdict
is "too early", not a loss.

The timing is a coincidence test, not proof. The interval is for the selected
jump, not corrected for searching multiple dates. A real fault that begins in the
week of an update would be described as a possible recalibration. The chart
marks every version change, whether or not the estimate moved.

There is no history from before Wattson recorded versions, and the first
version seen is not a change. If the car sends no version, none of this
applies and the rest of the report is unaffected. If Rivian rejects the field,
Wattson keeps usable data returned alongside an error on that field, otherwise
repeating the query once without it. A schema rejection or field error puts
the field on hold for 7 days. An unexplained GraphQL error followed by a
successful retry puts it on hold for 1 hour. A null version needs no retry.

## Verdicts

| Verdict | When |
| --- | --- |
| Not enough data yet | Under 90 days or 8 weeks; or temperature known for too few weeks; or it varied under 15°F with less than a year of data |
| Too early to separate cold from wear | Time and temperature moved together (correlation above 0.8); or the interval is too wide; or there is a loss but the three fits disagree, or there is under a year of data and the last five weeks are more than 5°F colder than the first five |
| Too early to separate software from wear | A loss shows only after taking out a shift that came with an update |
| Consistent with cold weather | Capacity clearly follows temperature and no clear loss is left after adjusting |
| Estimate trending down | In all three fits the estimated decline is at least 1% a year and the interval is entirely below zero. After a full year, a fit with over twice the squared error of the best one may have a wider interval. This does not prove wear |
| Capacity estimate is stable | The adjusted trend is above -1% a year, with an interval within 3% either way |

Temperature readings must span at least 90 calendar days. If they span less
than 365 days, a loss also requires weather in each of the first and last
five calendar weeks, with the last five averaging no more than 5°F colder.
Missing weeks do not extend the five-week lag window. After a year with
under 15°F of variation the raw trend can support a stable verdict, but a
decline is inconclusive without all three fits.

The allowance after a full year exists because a wrong model of cold leaves
the seasons in its residuals. They look like strong autocorrelation, so its
interval becomes very wide, and most of all on a quiet pack where nothing hides
them. That is a flaw of the model, not doubt about the pack. Before a full year
the same allowance caused more false losses, so there it does not apply.

Confidence is a rule of thumb about the trend, not a probability of wear.
It follows the fitted span: low under 180 days, medium under a year, high
after that, and one step lower when the interval is wide or temperatures are
patchy, another when a software shift was taken out, and another when a loss
is not clear in all three fits. With less than a year, every verdict says to
check again next spring: seasonal loss comes back, wear does not.

### How often it is wrong

`python tools/battery_health_sim.py` tries the rules on made-up packs with
fixed seeds and prints these tables. Each case is 300 packs that start tracking
in October and 300 that start in April; a range covers the two. Weather swings
20°F either way. A steady estimate scatters by 0.3 kWh a day; a wandering one
also drifts by 0.6 kWh for about three weeks at a time. Quiet packs scatter by
half as much, in calmer weather, and react more strongly to cold.

| Simulated pack | Days | Called a loss: steady estimate | wandering estimate |
| --- | ---: | ---: | ---: |
| Healthy, no reaction to cold | 120 | 0% | 0% |
| Healthy, no reaction to cold | 210 | 0% | 0-5% |
| Healthy, no reaction to cold | 300 | 0% | 0-1% |
| Healthy, no reaction to cold | 400 | 0% | 1% |
| Healthy, reacts to cold at once | 120 | 0% | 0% |
| Healthy, reacts to cold at once | 210 | 0% | 0-1% |
| Healthy, reacts to cold at once | 300 | 0% | 0% |
| Healthy, reacts to cold at once | 400 | 0% | 0-2% |
| Healthy, reacts only below 55°F | 120 | 0% | 0% |
| Healthy, reacts only below 55°F | 210 | 0% | 0-3% |
| Healthy, reacts only below 55°F | 300 | 0% | 0-1% |
| Healthy, reacts only below 55°F | 400 | 0% | 0-1% |
| Healthy, trails the weather by two weeks | 120 | 0% | 0% |
| Healthy, trails the weather by two weeks | 210 | 0% | 0-3% |
| Healthy, trails the weather by two weeks | 300 | 0% | 0% |
| Healthy, trails the weather by two weeks | 400 | 0% | 0-3% |
| Healthy and quiet, reacts only below 55°F | 120 | 0% | 0% |
| Healthy and quiet, reacts only below 55°F | 210 | 0% | 0-1% |
| Healthy and quiet, reacts only below 55°F | 300 | 0% | 0-1% |
| Healthy and quiet, reacts only below 55°F | 400 | 0% | 1% |
| Losing 3% a year, reacts to cold at once | 120 | 0% | 0% |
| Losing 3% a year, reacts to cold at once | 210 | 2-90% | 1-25% |
| Losing 3% a year, reacts to cold at once | 300 | 0-98% | 0-24% |
| Losing 3% a year, reacts to cold at once | 400 | 100% | 63-76% |
| Losing 3% a year, quiet, reacts only below 55°F | 120 | 0% | 0% |
| Losing 3% a year, quiet, reacts only below 55°F | 210 | 0-62% | 0-25% |
| Losing 3% a year, quiet, reacts only below 55°F | 300 | 0% | 0-30% |
| Losing 3% a year, quiet, reacts only below 55°F | 400 | 100% | 46-55% |

The low ends at 210 and 300 days are packs tracked from April: their loss and
the cooling season run together, so they get "too early" until the next spring.
Requiring a clear interval from every fit even after a year, as an earlier
version did, finds 0% of the quiet losing packs at 400 days with a steady
estimate and 43-46% with a wandering one.

Healthy packs with software updates:

| Healthy pack, 300 days | Shift reported: steady estimate | wandering estimate | Called a loss: steady | wandering |
| --- | ---: | ---: | ---: | ---: |
| One update, no jump | 0% | 0% | 0% | 0% |
| Monthly updates, no jump | 1-2% | 7-8% | 0% | 0% |
| One update, estimate drops 1.0 kWh | 25-28% | 4-5% | 0% | 0-5% |
| One update, estimate drops 1.5 kWh | 71-83% | 14-19% | 0-1% | 0-7% |
| One update, estimate drops 2.5 kWh | 90-97% | 63-70% | 0% | 0-6% |

Small shifts are often missed, more so when the estimate wanders. The rules
lean towards "too early", and towards not blaming software, on purpose. These
figures describe the simulation, not real packs.

Capacity and range are also compared: both falling, only range falling
(points to the car's efficiency guess), or only capacity falling.

## Interface

- **Classic:** one Battery health card, which replaces Pack health. It has now
  vs first week, a chart of capacity and implied range (1M / 6M / 1Y / All)
  with the temperature-adjusted capacity over it, the software version and
  earlier updates, then the verdict, a short explanation, adjusted and raw
  trends, temperature coverage, and the exports. All of it uses the same daily
  figures and the same baseline, the first seven days with data. Yearly rates
  stay hidden until there is enough data: a few weeks scaled to a year gives
  alarming, meaningless numbers. Updates are dashed lines on the chart. The raw
  trend is the smaller figure, with a hint when cold and updates make its range
  very wide.
- **Studio:** a Battery health section in the Energy panel, with the same
  figures, chart, verdict, trends and exports, but only the first line of the
  explanation and any software shift. It links to Classic for the rest.
- Both only lay out `battery_health.summary()`, from the one analysis run that
  `report.generate()` makes per publish. Wording, rounding and chart points
  belong there, not in either dashboard.
- **Command line:** `python battery_health.py` prints the report.

## Export

`/api/battery-health.csv`, `/api/battery-health.json` (behind the dashboard
login) and `python battery_health.py --export csv|json [--out FILE]`. The file
is only downloaded; Wattson never sends it anywhere.

One row per week: `model`, `pack`, `trim`, `week_start`,
`odometer_bucket_mi` (rounded down to 1,000), `capacity_kwh_median`,
`implied_range_mi_median`, `ambient_temp_f_median` (nearest 5°F), `n_samples`,
`sw_version`, `sw_changed`. `sw_version` is the version at the end of the week
(the only one in most weeks). `sw_changed` is 1 when a version was first seen
that week, else 0; both are empty while no version is known, and the first
known version is not a change. Only the version number is exported; Wattson
never asks for the build hash.

The JSON form carries `schema: 1` and the vehicle fields once. `model` is R2,
R1T, R1S or unknown. `pack` and `trim` are empty: Wattson does not have them.

Never included: VIN, vehicle name, coordinates, places, tokens, or times finer
than a week. Temperatures are rounded because a precise weekly series could be
matched to weather records and hint at a region. Rounding makes that harder,
not impossible, so treat the file as low-risk rather than untraceable.

## Weather lookups

Trips and parked days get their temperature from Open-Meteo, one request per
day and place. They share a limit of 100 requests a day
(`WATTSON_WEATHER_DAILY_REQUESTS`; 0 stops them all), with a quarter kept for
trips. When Open-Meteo cannot be reached, is overloaded or refuses, both wait
an hour, then two, up to a day. A numeric Retry-After can extend the wait
up to that same cap. When one day and place
has no data, only that one waits. The count and the waits are in the `meta`
table, so a restart does not reset them. `WATTSON_PARKED_DAY_WEATHER=0` turns
off lookups for days without a drive; the report then has fewer weeks with a
temperature and may stay at "not enough data".

## Speed

The `battery_days` table keeps the figures for each day, so a publish or export
does not read every snapshot again. A day is worked out again when readings or
temperatures arrive for it; the result always equals a full read. The poller
saves them; exports and the command line only read. Editing or deleting old
snapshots removes the `battery_days` row from `meta` (a database trigger does
this), so every day is worked out again.

`python tools/battery_health_bench.py` times this on a made-up database:

| Snapshots | Step | Before | After |
| ---: | --- | ---: | ---: |
| 65,000 | Publish after a poll | 0.81 s | 0.41 s |
| 65,000 | of which Battery health | 0.142 s | 0.005 s |
| 65,000 | Export | 0.135 s | 0.002 s |
| 500,000 (3 years) | Publish after a poll | 30.9 s | 3.1 s |
| 500,000 (3 years) | of which Battery health | 1.13 s | 0.02 s |
| 500,000 (3 years) | Export | 1.13 s | 0.013 s |

Most of the 30 s was the idle history rereading every snapshot for each drive.

The rest of a publish (trips, charts, idle history) still reads the whole
history, as it did before Battery health.

## Limitations

- A straight line is a simplification. Packs usually lose more early on, and
  the response to cold is not linear.
- The approximate 95% intervals account for scatter and estimated lag-one
  correlation, not bias, missing observations or choosing the best fit.
- A one-off recalibration by the car can look like a trend for months. Only
  larger ones that come with a recorded software update are recognised.
- Comparing models needs similar age, mileage, climate and software. The
  export makes that possible; it does not do it.
- Wattson has not been checked against R1 data.
