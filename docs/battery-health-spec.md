# Battery health report: spec

## Problem

An owner sees the pack capacity Wattson reports drift down over a first
autumn and winter and wants to know: **is the pack degrading, or is it cold
weather or a drifting estimate?** The Pack health chart shows the drift but
cannot explain it. The report should answer in plain English, say how sure it
is, and say "not yet" when the data cannot tell.

A second, longer question (do some models lose less than others?) needs data
from many owners, so the report also has an anonymized export.

## What the API can and cannot tell us

| Signal | Where | What it is |
| --- | --- | --- |
| `capacity_kwh` | every poll | The car's own estimate (`batteryCapacity`). Not a measurement, and not usable capacity. |
| `range_mi / soc` | every poll | Implied full range. |
| `odometer` | every poll | Meters, so capacity can also be plotted per mile. |
| Ambient temperature | `weather_cache`, `trips.temp_f` | Outside air from Open-Meteo, not the car. |

Not available: pack temperature, cell voltages, charge counters, cycle count,
state of health, pack size and trim.

Three consequences:

- **We only see the estimate.** The car can revise it without the pack
  changing, and a steady bias looks exactly like wear.
- **Implied range may not be independent evidence.** On the R2 data checked so
  far the two indexes match within a few tenths of a percent, which suggests
  the car works range out from the same capacity estimate. Both falling
  together therefore does not confirm wear. The report checks this for each
  car and says so.
- **Outside air is a stand-in for pack temperature.** The pack warms and cools
  slowly, and a garage or a drive changes it. Weekly medians blunt this.

## Method

`battery_health.py` holds pure functions; only `load()` reads the database.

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
   the same source with the same rounded location.
5. **Fit.** Least squares on weekly points:
   `capacity = a + b * years + c * temperature`. `b` is the
   temperature-adjusted trend. The raw trend is the same fit without
   temperature. 95% intervals are widened for week-to-week autocorrelation.
   Nobody outside Rivian knows how the estimate reacts to cold, and assuming
   the wrong reaction leaves a leftover slope that looks just like wear. So
   the fit runs three times: with the same week's temperature, with the mean
   of the last five weeks (a pack that trails the season), and counting only
   degrees below 55°F. The best fit is shown; a loss must appear in all three.
   Rates are given in kWh and as a percentage of the first-week baseline.
6. **Mileage.** The same fit against odometer per 10,000 miles, once 1,000
   miles are covered. Time and miles rise together, so this is another view of
   the same loss, not an extra one.

"Now" is the median of the last seven days with data, not the latest poll: a
single reading can sit a percent or more away from it.

## Verdicts

| Verdict | When |
| --- | --- |
| Not enough data yet | Under 90 days or 8 weeks; or temperature known for too few weeks; or it varied under 15°F with less than a year of data |
| Too early to separate cold from wear | Time and temperature moved together (correlation above 0.8); or the interval is too wide; or there is a loss but the three fits disagree, or there is under a year of data and the last five weeks are more than 5°F colder than the first five |
| Consistent with cold weather | Capacity clearly follows temperature and no clear loss is left after adjusting |
| Capacity estimate is falling | In all three fits the interval is entirely below zero and the estimated decline is at least 1% a year. This does not prove wear |
| Capacity estimate is stable | The adjusted trend is above -1% a year, with an interval within 3% either way |

Temperature readings must span at least 90 calendar days. If they span less
than 365 days, a loss also requires weather in each of the first and last
five calendar weeks, with the last five averaging no more than 5°F colder.
Missing weeks do not extend the five-week lag window. After a year with
under 15°F of variation the raw trend can support a stable verdict, but a
decline is inconclusive without all three fits.

Confidence is a rule of thumb about the trend, not a probability of wear.
It follows the fitted span: low under 180 days, medium under a year, high
after that, and one step lower when the interval is wide or temperatures are
patchy. With less than a year, every verdict says to check again next spring:
seasonal loss comes back, wear does not.

### How often it is wrong

From 300 simulated packs per case (20°F seasonal swing either way, noisy
weather and estimates):

| Simulated pack | Result |
| --- | --- |
| Healthy, reacts to cold at once or only to real cold | Called a loss in at most 1% of runs |
| Healthy, no reaction to cold | Called a loss in at most 2% |
| Healthy, trails the weather by two weeks | Called a loss in at most 5%, worst near 210 days |
| Losing 3% a year, 200 days | Found in 17-80%, otherwise mostly "too early" |
| Losing 3% a year, 400 days | Found in 31-100% |

The low ends are estimates that wander for weeks at a time. The rules lean
towards "too early" on purpose. These figures describe the simulation, not
real packs.

Capacity and range are also compared: both falling, only range falling
(points to the car's efficiency guess), or only capacity falling.

## Interface

- **Classic:** a Battery health card after Pack health, with now vs first
  week, raw and adjusted trends, the verdict, a short explanation, and a chart
  of raw vs adjusted capacity. Yearly rates stay hidden until there is enough
  data: a few weeks scaled to a year gives alarming, meaningless numbers.
- **Studio:** the verdict in the Energy panel, linking to Classic.
- **Command line:** `python battery_health.py` prints the report.

## Export

`/api/battery-health.csv`, `/api/battery-health.json` (behind the dashboard
login) and `python battery_health.py --export csv|json [--out FILE]`. The file
is only downloaded; Wattson never sends it anywhere.

One row per week: `model`, `pack`, `trim`, `week_start`,
`odometer_bucket_mi` (rounded down to 1,000), `capacity_kwh_median`,
`implied_range_mi_median`, `ambient_temp_f_median` (nearest 5°F), `n_samples`.
The JSON form carries `schema: 1` and the vehicle fields once. `model` is R2,
R1T, R1S or unknown. `pack` and `trim` are empty: Wattson does not have them.

Never included: VIN, vehicle name, coordinates, places, tokens, or times finer
than a week. Temperatures are rounded because a precise weekly series could be
matched to weather records and hint at a region. Rounding makes that harder,
not impossible, so treat the file as low-risk rather than untraceable.

## Limitations

- A straight line is a simplification. Packs usually lose more early on, and
  the response to cold is not linear.
- The approximate 95% intervals account for scatter and estimated lag-one
  correlation, not bias, missing observations or choosing the best fit.
- A one-off recalibration by the car can look like a trend for months.
- Comparing models needs similar age, mileage, climate and software. The
  export makes that possible; it does not do it.
- Wattson has not been checked against R1 data.
