# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.16.2] - 2026-12-30
### Changed
- The demo now shows Battery health with a year of fictional battery readings,
  temperatures and software updates, instead of "Not enough data yet". Its
  drives still cover the last 30 days.

### Fixed
- A charging session now starts when charging starts, not when the car parked
  or was plugged in. A scheduled overnight charge used to include the hours of
  waiting, so it looked longer and slower than it was. Past sessions are
  corrected on the next update, and prices you entered stay with them.
- The activity bar no longer shows climate use when a car wakes up and its
  battery reading catches up with what it used while asleep.

## [0.16.1] - 2026-12-30
### Fixed
- With a dashboard password set, signing in from a download link (such as
  `/api/charges.csv`) works again. Since 0.16.0 the form posted to the wrong
  address and never signed you in. Restart the `web` container after updating:
  `web/nginx.conf` changed.
- When your sign-in has expired, Send destination in Studio now asks you to
  sign in again instead of blaming the dashboard connection.

## [0.16.0] - 2026-12-30
### Added
- Battery health, a Classic card that replaces Pack health and tracks the car's capacity estimate,
  not measured wear. It compares the last seven days with readings to the
  first seven, estimates how the trend relates to outside temperature,
  and gives a verdict with a confidence level. It needs about 90 days and
  some change of season; until then it says so. Studio shows the same
  figures, chart and verdict in its energy panel, and `python battery_health.py` prints the report. See
  [docs/battery-health-spec.md](docs/battery-health-spec.md) for the method
  and its limits. Contributed by @shanselman.
- A battery export for comparing cars between owners: weekly
  capacity, implied range, outside temperature and mileage, all rounded,
  with no VIN, name, location or time of day. Download it from either dashboard,
  `/api/battery-health.csv` or `/api/battery-health.json`, or run
  `python battery_health.py --export csv`. Wattson never sends it anywhere.
  Contributed by @shanselman.
- The car's software version is recorded with every poll, if the car reports
  it. Battery health marks updates on its chart. When the capacity estimate
  jumps with an update, it says so and leaves the jump out of the trend: that
  may be a recalibration, not wear. The export has the version for each week.
  Versions from before this release are not known.
- `WATTSON_WEATHER_DAILY_REQUESTS` limits weather lookups per day (default
  100), and `WATTSON_PARKED_DAY_WEATHER=0` turns them off for days without a
  drive.

### Changed
- Outside temperature is now also looked up for days without a drive, a few
  days per poll until your history is filled in. As for trips, Open-Meteo
  receives the date and a location rounded to about 11 km. Temperatures
  older than about three months, which used to be unavailable, now come from
  its archive.
- After a failed weather lookup, Wattson waits an hour, then longer each time,
  up to a day. Restarting it no longer starts over.
- Building the dashboard is much faster with years of history.
  Contributed by @shanselman.
- Every link, request and redirect the dashboards make is now relative, so
  Wattson also works behind a proxy that serves it under a path, such as
  `https://example.com/wattson/`. This prepares for a Home Assistant
  add-on, which shows Wattson in Home Assistant's sidebar under its own
  path. Serving at the site root works as before.
- With a dashboard password set, a page that needs signing in now shows the
  sign-in form at its own address instead of redirecting to `/login`. A
  price saved from Studio after the sign-in has expired now says to sign in
  again, instead of failing with a general error.

### Fixed
- Saving a charging price in Wattson Classic returns to Classic's charging
  section again. Since Studio became the home page, it went to Studio.

## [0.15.3] - 2026-12-07
### Changed
- Studio's All activity list shows a parked day like any other day: the
  date at full size, with "Parked · no drives" underneath. Parked days used
  to be squeezed into a smaller, greyed-out row that could look disabled
  next to days with drives.

## [0.15.2] - 2026-12-07
### Fixed
- A small rise in battery level when the car wakes up is no longer counted
  as a charging session. After a night asleep, the car's first reading can
  be a few tenths of a percent higher than when it parked, and Wattson
  showed that as a short Level 2 charge at home even though the car was
  never plugged in. A rise under 1% now counts as a charge only when the
  car reports being plugged in, and that night's battery drain is shown
  instead of "plugged in".

## [0.15.1] - 2026-12-07
### Fixed
- All activity no longer squeezes a day's date and drive summary into a
  narrow column when that day's list of charging places is long. On a narrow
  screen the places move below the summary and are shortened with "…"; hover
  over them to see the full list, or open the day to see each charge.
  Contributed by @gdalgas.

## [0.15.0] - 2026-12-06
### Added
- Studio shows savings vs gas. Charging history has a "Saving vs gas" tile
  beside Sessions, Energy and Total cost, so the four sit two by two, and it
  follows the period and place you pick. Studio works it out the same way
  as Classic, so the totals agree. A price you enter in Studio counts at
  once. Unpriced sessions are left out of both cost and savings.
- A charging session's details are laid out as even tiles, one question per
  row: Cost and Saving vs gas, then Range added and Energy added, then
  Battery (start → end) and Price per kWh, then Duration and the new Average
  power. Away from home the price you can edit comes first, followed by the
  other six. The charging type moves into the date line in plain words
  ("Level 2" or "DC fast").
- The gas car you're compared against follows your model: a 25 MPG SUV for
  the R2, a 20 MPG pickup for the R1T and a 20 MPG SUV for the R1S. Classic's
  savings note names it. `WATTSON_GAS_COMPARISON_MPG` still sets
  your own MPG.

### Changed
- Gas prices come from the U.S. Energy Information Administration's weekly
  Regular retail prices instead of AAA. AAA's site now shows a bot check to
  scripts, so Wattson was falling back to $4.50 a gallon. EIA's figures are
  free government data with no key, and they go back years, so a charge
  from before Wattson started saving prices gets its own week's price
  instead of today's. Wattson uses the EIA area nearest home: one of ten
  cities (Los Angeles, San Francisco, Seattle, Denver, Houston, Chicago,
  Cleveland, Miami, New York City or Boston) within 50 miles, else your
  state if EIA covers it (CA, CO, FL, MA, MN, NY, OH, TX or WA), else your
  region, else the U.S. average. Finding your state sends home's location,
  rounded to about 1 km, to OpenStreetMap's Nominatim once, as street names
  already do. `WATTSON_GAS_AREA` picks an area yourself, and
  `WATTSON_GAS_PRICE` still pins one price with no network at all. Days
  already saved from AAA keep their price, and days saved at the fallback
  get their EIA week. `WATTSON_GAS_PRICE_URL` and `WATTSON_GAS_PRICE_METRO`
  are no longer used.
- Studio's activity list shows your whole history. "All" used to stop at
  30 days, and older charges were left out of it, so the totals there
  (distance, drives, charging, parked days) only covered the last month.
  The month calendar now goes back to your first drive. Route maps are
  still kept for the last 30 days; an older drive says so.
- `.env.example` no longer sets `WATTSON_GAS_COMPARISON_MPG=25`. If you
  copied that line into your `.env`, remove it to use your model's gas car.
- The charging filters' dropdowns in Studio draw their own arrow, with room
  from the edge.
- `gas_price_history.json` and the new `gas_eia.json` (which holds home,
  rounded) are git-ignored.

## [0.14.0] - 2026-12-06
### Added
- Studio has a dark appearance. The style menu has a new Appearance switch
  under the three looks: Auto follows your phone or computer's light or dark
  setting (and changes with it), or pick Light or Dark. 3D Studio turns into
  a showroom at night, with a pool of light on the floor under the car, and
  Cel Shade becomes the same comic printed on dark paper, with cream line work
  and a dusk-blue stage. Neon Wireframe was already dark, so the switch shows
  Dark there and your own choice comes back when you change looks. The page
  opens in the right appearance without flashing the light one first.

## [0.13.0] - 2026-12-06
### Added
- Add, change or clear what you paid for a charge right in Studio. A
  session away from home opens with its price at the top of its details.
  If it has no price yet, it asks "What did you pay?": enter the total or
  the price per kWh (Studio remembers which you use), mark it free, or
  reuse your last price at the same place with one tap. A priced session
  shows its price with Edit price, Cancel and Clear price. Prices save
  through the same API as Classic's "? add cost", so both dashboards show
  the same price, and Studio rebuilds straight away. When a dashboard
  password is set and the sign-in has expired, Studio asks you to sign in
  again instead of losing the price you typed. The public demo only
  pretends to save.
- In Studio's Charging history, "N unpriced sessions excluded from cost"
  has a "Show them" link that lists just those sessions. A session priced
  from there drops off the list, and the list returns to all sessions once
  none are left. When the month on show is fully priced but others aren't,
  the note says how many are unpriced in other months and the link opens
  All time.
- A drive's details in Studio now show its average speed and the
  temperature, the same figures as its row in the day list.

### Changed
- Studio shows driving efficiency in mi/kWh everywhere. A drive's details
  used Wh/mi.
- Drive details list Distance, Duration, Energy used, Efficiency, Average
  speed and Temperature, in that order.
- Studio's left rail is now Vehicle, Activity, Energy, Navigation, Tires.

### Fixed
- Impossible battery readings are left out. Rivian's cloud can answer a
  poll with 0% and 0 mi between two normal readings, and Wattson turned the
  jump back up into a large "DC fast" session at home, with a dip to 0% in
  the battery chart. Now a reading like that, or a one-off spike up or
  down, is skipped by trips, charging, drain, both dashboards and the API.
  A 0% latest reading waits for the next poll; one that lasts 10 minutes is
  believed, since a battery that really ran down keeps reading 0%. Readings
  stay stored as Rivian sent them, and any phantom session disappears on
  the next poll after upgrading.
- Studio no longer brings back a price you cleared. It read an old stored
  value when a session had no price; it now uses the same price record as
  Classic.

## [0.12.1] - 2026-12-06
### Fixed
- The model saved when linking now counts everywhere, not just in Studio.
  Before, an R1T or R1S without `RIVIAN_VEHICLE_MODEL` used the R2's
  87.9 kWh battery size and 42 PSI tire target, and Classic's header left
  the model out. Linking now saves the model in the database; for cars
  linked earlier, the poller copies it from the session once and restarts
  itself. Restart the API once afterwards (`docker compose restart api`) so
  its battery size follows.
- An R1T or R1S without `RIVIAN_TIRE_TARGET_PSI` uses a 48 PSI tire target
  (the R2 keeps 42). Tire options vary, so check your door-jamb placard.
- R1 kWh figures are an estimate: the pack capacity the car reports, scaled
  by the R2's usable-to-reported ratio (about 0.96). `RIVIAN_USABLE_KWH`
  still gives exact numbers.
- A model setting or saved model Wattson does not recognize is reported by
  the linker and in the poller's log instead of quietly showing an R2.
- Studio no longer stops using its background worker after one failure: it
  tries once more, gives up on a build after 8 seconds, and handles a car
  that cannot be sent back from the worker.
- Classic's fuel savings now count Level 2 charging away from home, such as
  a hotel or workplace charger. Every session that isn't at home is a public
  session and works the way DC fast charging did: the charging log offers
  "? add cost", a priced session (free ones too) counts toward savings, and
  an unpriced one is listed as excluded. Before, these sessions were left
  out without a word, and when they were the only ones the card said no
  charges were recorded. Classic now agrees with Studio. If home isn't
  recognized (no "Home" label in the Rivian app and no `RIVIAN_HOME_LAT` /
  `RIVIAN_HOME_LON`), home charges now show "? add cost" too. Contributed
  by @gdalgas.

### Changed
- Studio's README records where the bundled car photos come from.

## [0.12.0] - 2026-12-05
### Added
- The Rivian R1T and R1S in Studio, beside the R2. A model picker leads the
  viewer toolbar (R1S, R1T, R2), and switching blurs one car into the next
  while keeping the camera angle and zoom. Each model has its own hotspots,
  loading drawing, no-WebGL photo and paint list (thirteen R1 colors).
- `RIVIAN_VEHICLE_MODEL` picks the model Studio opens on; otherwise it uses
  the model saved when linking, then the R2. A choice made in the picker is
  remembered per browser and is visual only.
- `RIVIAN_USABLE_KWH` sets the usable battery size. Unset, an R2 uses
  87.9 kWh and an R1T or R1S named in `RIVIAN_VEHICLE_MODEL` uses the pack
  capacity the car last reported.

### Changed
- Cars are built in a background worker, so the page keeps animating while a
  model loads, and each built model is kept for the visit. If workers are
  blocked, Studio builds on the page instead.
- Loading drawings are about 60% smaller.
- A paint list too tall for the viewer card splits into two columns, then
  scrolls.

### Fixed
- Each model switch no longer keeps an old WebGL context alive.

### Removed
- `studio/web/wireframe.svg` and `studio/web/car-photo.webp`, replaced by one
  drawing and one photo per model. Publishing removes the old copies.

## [0.11.0] - 2026-12-03
### Added
- Wattson Studio, a new interactive home screen. A 3D Rivian R2 you can
  orbit, zoom, and tap: the wheels open tire pressure, the hood opens energy
  and range, the windshield sends a destination, and the cargo area opens
  your drives. The home screen keeps to the essentials (range, battery,
  tires, a battery chart, and your latest day), and details open one step
  away in a side panel.
- Daily activity in Studio: a 7- or 30-day list, a map of each day's drives,
  and a month calendar marking days with driving and charging.
- Charging history in Studio with period and place filters and session
  costs. It opens on the latest period that has sessions.
- Three looks for Studio (3D Studio, Cel Shade, Neon Wireframe) and the
  eight R2 paint colors, remembered per browser.
- Send destination from Studio, with separate states for "Rivian accepted"
  and "the car confirmed", and a prompt before replacing an active route.
- `python demo.py` now builds both dashboards: Studio at `demo-data/www/`
  and Classic at `demo-data/www/classic/`.

### Changed
- Wattson Studio is the home page. The original dashboard, now called
  Wattson Classic, is at `/classic`; `rivian-dashboard.html` links keep
  working. Each dashboard links to the other.
- `report.py` publishes Studio after each Classic build. A Studio export
  failure is logged and never stops Classic from building.

### Security
- Store the Rivian session encryption key outside the project and token
  directories. Native installs use the OS credential store by default, and
  Docker Compose uses a dedicated volume. Existing installs can move their
  key with `auth.py --migrate-key` and keep their Rivian session.
- Redact Rivian API errors that can carry session headers before they reach
  the logs or navigation status.

## [0.10.0] - 2026-11-13
### Added
- Phantom drain chart: short ranges now draw a one-row timeline
  (real time on the x-axis, segment length = duration) instead of
  per-park bars, with all value labels in watts; the average line
  shows miles lost per parked day.
- Outbound Rivian cloud calls are now paced through a shared traffic
  governor (3 s spacing, 5/15/60 min cooldown ladder on rate
  limits, fail-fast during cooldowns), with a quiet dashboard note
  while a cooldown is active.
- The open park now shows a running drain estimate (charge lost so
  far, implied %/day, awake share), and closed parks are labeled
  awake/asleep from the cloud-online signal.
- Parked periods with the climate running are now shown as their
  own activity class on the daily activity bar.
- Trip rows now show the drive mode.
- Send destination: the dashboard now refuses a send while the car
  is already navigating somewhere else, and offers Send anyway to
  override. A place counts as the same destination when its name
  matches or its coordinates are within half a mile, and the check
  fails open, so a send is never blocked by a check that could not
  run.
### Changed
- DC cost entry now saves in place with the error shown in the
  modal.
- Charging-log rows all start collapsed.
### Fixed
- Send destination: an address from search is now sent as a trip
  instead of a bare link, so it becomes a route in the car. A shared
  coordinate link is accepted by the cloud but the car cannot
  resolve it into a place, which used to leave the send looking
  failed while the car kept its previous route.
- Send destination: the modal now reports Sent as soon as the cloud
  accepts a send, instead of only confirmed or failed, and keeps
  watching for the car's own route report to upgrade it to
  confirmed. The Send button also re-enables on every terminal
  state, including the modal timeout.
- Send destination: search results without a business name now show
  the full address as the row title instead of a blank.
- Send destination: route confirmation now matches the sent place
  against the correct leg of a multi-stop route (the final
  destination one way, the first stop on a round trip, which must
  also end at home), so a route passing near the sent place on its
  way elsewhere can no longer confirm a send by accident.
  Confirmation radius tightened to 0.1 miles.
- Linker login failures now report the actual problem instead of one
  generic rejection: invalid credentials, a temporary account lock,
  rate limiting, and an expired sign-in session at the one-time code
  step each get their own message, so a failed link attempt says what
  to do next. Error details are still never printed, since the
  underlying errors can carry the request (password included).
- Trip maps no longer allocate an enormous raster for long routes
  or GPS outliers: the zoom floor is dropped so the route fits the
  viewport instead. Contributed by @shanselman.
- PII scan: the workflow scan is green again. Its example origin
  in config.py used a real dashboard host; replaced with a generic
  placeholder.

## [0.9.1] - 2026-10-23
### Fixed
- Phantom drain hero tile: now headlines the last completed park's
  total battery loss, with the park's time window as the sublabel,
  instead of a per-day rate that read as if it described one day.
- Sub-step parks no longer get an invented rate anywhere. A park
  whose battery drop fits inside one gauge step (0.1%) prints no
  watts and no %/day: the chart draws a hollow stub, the table
  reads "below one gauge step", and the long-range heat strip
  renders the cell flat with the same note. The heat strip
  previously still showed confident watts and kWh for these.
- A park that ends one gauge step higher than it started (the
  gauge recalibrating as the car wakes) displays 0.0% instead of
  a negative drain, matching what the analyzer stores.
- The drain breakdown table prints battery endpoints to one
  decimal, so the battery column agrees with the loss column on
  the same row, and each row notes how many car reports the
  period rests on. The chart footnote now explains the
  report-to-report measurement.
- The drain chart's median label moved into the axis gutter,
  clear of the bars, and no longer clips at the chart's edge.
  Stub labels survive the dense long-range charts.
- A measured park with a missing battery reading can no longer
  crash the dashboard render; the hero falls back to the latest
  park that has a reading.

## [0.9.0] - 2026-10-22
### Added
- Send destination: a hero action sends a place to the car's
  navigation without opening the Rivian app. Search by name or
  address (OpenStreetMap), pick from the account's saved and recent
  places, or paste a Google Maps link. An energy pre-check uses the
  car's recent real efficiency; when arrival charge looks tight,
  the car's own planner previews the trip first (arrival charge and
  the charging stops it would add) before anything is sent. Sends
  ride the existing signed-in session only: no paired key, no
  Bluetooth. The cloud's "success" is not trusted; a send counts as
  confirmed only when the car reports the route itself, with one
  automatic re-send if it never does. The nav endpoints stay off
  until a dashboard password (WATTSON_DASHBOARD_TOKEN) is set, since
  they act on the car and read its saved places and live location.

### Changed
- The Send destination confirmation map renders at zoom 15
  (trip and charge maps are unchanged), and clicking it opens
  the place in Google Maps in a new tab.
- The dashboard's CSS and JavaScript moved out of the generated
  HTML into static/dashboard.css and static/dashboard.js, which the
  web server serves as their own files (the page links them).
  Demo builds still inline both files, so the demo page remains a
  single self-contained file.
- No inline styles left: all dashboard markup and scripts use
  classes from dashboard.css (the few per-render values, like bar
  widths, are CSS custom properties), and a test guards against
  inline styles creeping back. Place search now runs when you
  press Enter instead of as you type, per Nominatim's usage
  policy.
- The public demo shows the Send destination button. The demo
  has no server behind it, so the modal opens with demo notes
  where live places and search results would be, instead of
  hiding the feature.

### Fixed
- Send confirmation checked only that a route report named a
  destination the baseline did not have, never that the new
  destination was the place that was sent, so an unrelated
  route change during the confirmation window could confirm a
  send. New destinations now have to match the sent place, and
  a round trip with no captured baseline also requires the
  route to include the trip home.
- Direct sends no longer fail when the tracker has no recent
  car position, and no longer fetch the saved places they
  never use. Only trip sends need the car's position and a
  Home place.
- The session-token rehydration in nav.py assembles the
  attribute name indirectly no longer; it assigns it directly,
  like the rest of the codebase. The unused send_in_progress
  helper is removed.
- The inline-style guard now matches attributes
  case-insensitively, resolves constant interpolations of the
  attribute name, and resolves module-level variables in
  split strings; regression tests cover all three.
- If the API service restarted while a send was being
  confirmed, the dashboard polled a job the new process no
  longer knew and waited forever. It now reports that it
  lost track of the send (the car may still have received
  it) and stops polling.
- Send confirmation could be fooled when no baseline route was
  captured before the send (the car reported nothing during the
  baseline wait): any later route counted as confirmation,
  including the stale route a waking car re-reports. Such a
  report now becomes the baseline unless it names the place
  that was sent.
- The confirmation fingerprint included charger minutes and
  unrounded coordinates, so a routine re-plan of the car's
  existing route could pass as a changed plan. It now compares
  destinations (coordinates rounded to about 11 m) and charger
  names only.
- A send job stuck in "sending" (a network wait that never
  returns) blocked every later send until the process
  restarted. Jobs still running after 10 minutes are now
  reaped as timed out.
- The map zoom clamp allowed 17 and 18, where the tile
  provider serves a placeholder tile that the tile cache would
  then keep for days. The ceiling is 16, the last real zoom.
- The Send destination focus trap cycled through the hidden
  selection panel's buttons when nothing was selected; it now
  cycles visible elements only. The map link also gained
  rel="noreferrer" alongside noopener.
- The CI email check used a regex lookahead that grep -E does
  not support, so it never matched anything. It now matches
  addresses first and filters out the example placeholders.
- Session cookies are signed with a key derived from the
  dashboard token under a domain separator, not the raw token.
- The inline-style guard test missed single-quoted attributes,
  interpolated property names and values, and attributes split
  across string literals; it catches all of them now, and new
  tests cover the round-trip coercion, the zoom clamp, and the
  places-failure message. The README credits the map tile
  provider and the Rivian API client library.
- The places list could claim "No recent places" when Rivian's
  API timed out during the load. The endpoint now retries a
  failed fetch once, and when the places genuinely cannot load
  the modal says so (search still works) instead of showing an
  empty list.
- Changing the confirmation map's zoom had no visible effect
  for places already viewed: browsers cache each rendered map
  for a day under a URL that did not include the zoom, so they
  kept serving the old picture. The zoom is now part of the
  request URL, so a zoom change fetches a fresh map.
- The Cancel button in the Send destination panel closed the
  whole modal; it now just deselects the place and returns to
  the list. The modal's × (or Escape, or a backdrop click)
  remains the way to close it.
- Send confirmation can no longer be fooled by the car
  re-reporting an unchanged route (traffic refresh, wake cycle):
  a same-destination confirmation now requires the plan itself
  to have changed. A second send is also refused atomically
  while one is in flight; the check and the job start are a
  single locked step.
- /dashboard.css and /dashboard.js now require the same login as
  the rest of the dashboard when a password is set, and the
  Send destination button stays hidden while no password is set
  (the feature is off in that state).

## [0.8.1] - 2026-10-21
### Fixed
- Phantom drain could book driving energy as parked drain. A park's
  closing reading used the last report filed under the car's wake
  sync, but the car keeps updating its reported battery level under
  that one sync timestamp while it is awake, so the closing reading
  could already include the next drive, or several short ones; in
  the worst case a short park between errands measured hundreds of
  watts. The closing reading now uses the first report under the
  wake sync, the car's state before any driving under that sync.
  Parks whose closing sync arrived cleanly are unchanged.
- A battery gain of one gauge step (0.1%) at a park's closing
  reading is now treated as recalibration noise (reported as an
  approximate zero) instead of evidence that the car was plugged
  in; the plugged-in backstop now requires a gain past 0.15%.

## [0.8.0] - 2026-10-20
### Changed
- Phantom drain is now measured between fresh cloud-sync anchors:
  each park between drives is measured from the car's last report
  after parking to its first report on waking, instead of between
  poll timestamps. While the car sleeps the cloud replays its last
  report, so poll-based endpoints could invent drain that never
  happened (or hide drain that did). The hero tile headlines the
  most recent completed park as %/day; a park still in progress is
  never headlined and shows as a "Parked now" line instead.
  Plugged-in periods no longer get a drain rate (the car tops
  itself off while plugged in); they are marked in the breakdown
  table and counted separately in the trend.
### Removed
- The cooldown/steady-state split and the per-period wake-up
  counts. Wake-ups were never measurable from cloud data at this
  polling cadence, and the split rested on the poll timestamps the
  new measurement no longer trusts.
### Fixed
- Morning summary: a plugged-in night no longer breaks the
  summary, it picks a measured night, and it reports the same
  %/day figure as the dashboard.

## [0.7.0] - 2026-10-20
### Added
- Tire pressure tile: the hero grid gains a Tires tile with the latest
  per-tire pressures in a footprint layout (FL/FR over RL/RR), grabbed
  only while the car is already awake, at most once an hour. A tire
  turns amber at 10% below target and red at 20% below (or when the car
  itself flags it); a tire far below its siblings also warns, as a
  slow-leak catcher. A tire also turns amber at 15% above target
  (over-inflation; amber only, there is no red tier on the high side).
  Target pressure is configurable with `RIVIAN_TIRE_TARGET_PSI`
  (default 42; use the cold pressure on your door-jamb placard).
### Fixed
- Empty or partial tire messages no longer overwrite good data: a
  message with no pressures stores nothing and leaves warning levels
  (and the hourly grab schedule) untouched, and a corner that did not
  report keeps its previous value instead of going blank.
### Changed
- Hero stats grid: now a 2x2 grid at all widths (was three across on
  desktop, stacking to one column on phones), making room for the
  Tires tile as the fourth stat.

## [0.6.1] - 2026-10-19
### Fixed
- Home Screen icon contrast: the Apple touch icon now renders in Rivian
  yellow on an opaque charcoal tile for better contrast in light and dark
  appearances. Contributed by @shanselman.

## [0.6.0] - 2026-10-19
### Added
- CSV export: charging history can now be exported as CSV, with UTC times,
  proper quoting, formula injection protection, and the blank vs free price
  distinction preserved. Contributed by @shanselman.

## [0.5.0] - 2026-10-19
### Added
- Last-poll age beside Updated: the dashboard now shows a relative age
  (e.g. "5 min ago") next to the absolute timestamp, refreshing each minute
  without polling the vehicle. Contributed by @shanselman.
- Savings transparency: the savings section now shows which unpriced DC
  sessions are excluded from the total and states the MPG and fallback
  gas-price assumptions. Contributed by @shanselman.
### Fixed
- Mobile charging-cost entry: decimal keyboard hint and 44px tap targets for
  cost actions on phones. Contributed by @shanselman.
- Idle-drain tables on narrow screens: wrapped in a horizontal scroll
  container so wide content is not clipped. Contributed by @shanselman.
- Section navigation on phones: section links now show in a horizontally
  scrollable mobile row, with scrollspy kept working and the fixed header
  measured dynamically when jumping to a section. Contributed by @shanselman.

## [0.4.0] - 2026-10-15
### Added
- Drive-mode trip cards: each trip now shows the drive mode beside the
  temperature, e.g. "Everyday + Offroad" when a trip used more than one mode.
- Per-session paid display: DC fast-charge rows now show the session's total
  paid next to the saved/lost figure.

## [0.3.0] - 2026-10-14
### Added
- Phantom drain rework: idle drain is now measured between actual drives
  (not a fixed overnight window), with watts as the primary metric. Periods
  with no fresh data show as "no data" instead of fake zeros.
### Fixed
- Stale charging sessions: charging sessions now end at the last SoC increase
  when the API reports stale charging state, killing phantom sessions.

## [0.2.0] - 2026-10-11
### Added
- Optional dashboard login: set `WATTSON_DASHBOARD_TOKEN` to password-protect
  your dashboard (handy if you're exposing it through a tunnel). Unset by
  default, everything works as before. Contributed by @brianleach.
### Fixed
- Rivian authentication response handling. Contributed by Scott Hanselman.

## [0.1.0] - 2026-10-04
### Added
- Initial public release of Wattson, the open-source Rivian energy tracker.
- Fuel savings vs gas: lifetime and per-session savings against a gas SUV,
  priced at each charge day's AAA gas price. Home sessions count
  automatically; DC fast-charge costs are entered by hand.
- Clickable hero cards: the top stats jump to their detail sections.
- Savings breakdown table: every session with AC/DC type, kWh, EV cost,
  and gas equivalent.
- Section navigation: sticky nav with scrollspy that follows you down
  the page.
- Demo mode: synthetic 10-day driving history generator with a "Demo data"
  banner, so you can explore the dashboard without a car.
- PII protection: pre-commit hook plus a GitHub Actions scan on every push,
  so personal data never lands in the public repo.





