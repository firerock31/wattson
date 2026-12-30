# Wattson

Wattson keeps an eye on your Rivian so you don't have to. It's a friendly,
free dashboard that turns your drives, charging, and battery into something
you'll actually enjoy checking.

<p align="center">
  <a href="https://www.givemeasec.com/wattson-demo/">
    <img src="docs/images/studio-tour.gif" width="960"
      alt="Wattson Studio: the 3D car turns, the Energy and range panel opens, the page switches between the 3D Studio, Cel Shade, and Neon Wireframe looks, and a day of drives opens on a map">
  </a>
</p>

## New in 0.16.2: scheduled charges show their real time

If you plug in at 10 PM and charging starts at 2 AM, Wattson no longer counts
the hours in between as charging, so the session's length and average power
are right. Past sessions correct themselves, and prices you entered stay with
them. The activity bar also stops mistaking a battery reading that catches up
after sleep for climate use. See [CHANGELOG.md](CHANGELOG.md) for the details.

## New in 0.16.0: is it the battery, or the cold?

Wattson now has a **Battery health** view, contributed by Scott Hanselman
([@shanselman](https://github.com/shanselman)).

**Why we added it.** Scott and I were talking about battery drain, and kept
coming back to a question the old Pack health chart couldn't answer. The
car's own estimate of its battery capacity drifts, but is the pack wearing
out, is it just cold outside, or did a software update change the math? Over
a few months, all three look the same.

**What it does.** Battery health compares your car's capacity estimate with
the outside temperature and marks each software update it sees. Then it gives
you a plain verdict, such as "Capacity estimate is stable" or "Estimate
trending down", and says how confident it is. The verdict is the same in
Studio (open Energy and range) and Classic, where it replaces Pack health.

**What to expect.** It needs about 90 days of data and a change of season, and
says "Not enough data yet" until then. It follows the car's own estimate, so
it can't measure wear directly. [How it works](docs/battery-health-spec.md)
covers the method, its limits and how often it gets it wrong.

**Weather lookups.** To know the temperature on days you don't drive, Wattson
now asks Open-Meteo about those days too. It sends the date and your car's
location rounded to about 11 km. Set `WATTSON_PARKED_DAY_WEATHER=0` to turn
that off.

You can also download your weekly numbers without your VIN, name or location,
if you want to compare cars with other owners. Wattson never sends them
anywhere.

**Thank you, Scott.** He took a chat between friends and came back with the
analysis, both dashboards, 85 new tests, a simulation that measures how often
the verdict is wrong, and a fix that makes building the dashboard much faster
once you have years of history. He ran it on his own R2 first, too.

This release also makes every dashboard link relative, so Wattson can sit
behind a proxy under a path such as `https://example.com/wattson/`. See
[CHANGELOG.md](CHANGELOG.md) for the details.

## New in 0.15.3: clearer parked days

Studio's All activity list now shows days when the car stayed parked the
same way as days with drives, with "Parked · no drives" under the date, so
quiet days no longer look greyed out. See [CHANGELOG.md](CHANGELOG.md) for
the details.

## New in 0.15.2: no more phantom charges on wake

When your car wakes up after a night parked, its battery can read a few
tenths of a percent higher than when you left it. Wattson used to count that
as a short Level 2 charge at home even though you never plugged in. Small
rises like that now count as charging only when the car says it's plugged
in, and that night's battery drain shows up instead. The phantom session
disappears on your next poll. See [CHANGELOG.md](CHANGELOG.md) for the
details.

## New in 0.15.1: tidier activity list

Studio's All activity list stays readable on a phone when a day has several
charging stops. The places move below the day's summary and are shortened,
so the date and drives keep their room. Thanks again, @gdalgas, for finding
and fixing it. See [CHANGELOG.md](CHANGELOG.md) for the details.

## New in 0.15.0: savings vs gas in Studio

Studio's Charging history now shows how much you've saved compared with a
gas car, for any period or place, and each session shows its own saving.
The gas car follows your model: a 25 MPG SUV for the R2, a 20 MPG pickup
for the R1T and a 20 MPG SUV for the R1S. Gas prices now come from the U.S.
Energy Information Administration for the area nearest your home, since AAA
started blocking scripts. Studio's activity list also covers your whole
history instead of the last 30 days. See [CHANGELOG.md](CHANGELOG.md) for
the details.

## New in 0.14.0: dark mode in Studio

Studio now has a dark appearance for the 3D Studio and Cel Shade looks. Open
the style menu in the viewer's toolbar and pick Auto, Light or Dark under
Appearance. Auto follows your phone or computer. 3D Studio becomes a
showroom at night, and Cel Shade turns into the same comic on dark paper.
Neon Wireframe stays dark as always. See [CHANGELOG.md](CHANGELOG.md) for
the details.

## New in 0.13.0: charging prices in Studio

Studio now lets you add, change or clear what you paid for a charge, right
in the session's details: enter the total or the price per kWh, mark it
free, or reuse your last price at the same place. Charging history can list
just the unpriced sessions so none are missed. Drive details show average
speed and temperature, and efficiency is in mi/kWh throughout. Wattson also
skips impossible battery readings from Rivian's cloud, such as a single 0%
reading that used to show up as a phantom fast charge at home. See
[CHANGELOG.md](CHANGELOG.md) for the details.

## New in 0.12.1: settings that follow your car

Wattson now uses the model saved when you linked your Rivian everywhere, not
just for Studio's 3D car. An R1T or R1S gets an R1 tire target (48 PSI) and an
estimate of its usable battery size without any extra settings, and Classic's
header shows the same model as Studio. If Rivian names your model in a way
Wattson doesn't recognize, the linker and the poller's log say so. Classic's
fuel savings also count Level 2 charging away from home once you enter what
you paid (thanks, @gdalgas). See [CHANGELOG.md](CHANGELOG.md) for the details.

## New in 0.12.0: the R1T and R1S

Wattson Studio now shows the **Rivian R1T and R1S** as well as the R2. Pick
your model from the viewer's toolbar and the car changes in place, keeping
your camera angle. Each model has its own paint colors (thirteen for the R1)
and tap points. Studio opens on the model saved when you linked your car, or set
`RIVIAN_VEHICLE_MODEL`, and R1 owners can set `RIVIAN_USABLE_KWH` to their
pack's usable size (see [Configuration](#configuration)).

## Wattson Studio

Since 0.11.0, Wattson's home screen is **Wattson Studio**. It puts your car
front and center as a 3D model you can spin, zoom, and tap. Tap a wheel for its tire
pressure, the hood for battery and range, the windshield to send a
destination, or the cargo area for your drives. The home screen shows just
the essentials at a glance: range, battery, tires, a battery chart, and your
latest day. Everything else waits one tap away, so it stays simple until you
want more.

- **Play with your car.** Pick your Rivian (R2, R1T or R1S), orbit it,
  switch camera angles, try its paint colors, and pick a look: 3D Studio,
  hand-painted Cel Shade, or a glowing Neon Wireframe, in light or dark.
  Wattson remembers your choices.
- **Your day, on a map.** Every day gets its own map with the routes you
  drove, plus a calendar to jump to any day in the last month.
- **Charging history** with filters by period and place, and the cost of
  every session.
- **Send destination** right from the car, with a clear difference between
  "Rivian accepted it" and "the car confirmed it."
- **Wattson Classic is still here.** The original one-page dashboard, with
  every chart and table, lives at `/classic`. Both read the same data.

<table align="center">
  <tr>
    <td align="center"><img src="docs/images/studio-day.webp" width="340"
      alt="A day of drives on a map, with each trip's time, distance, energy, and efficiency"><br>
      <sub>Your day, on a map</sub></td>
    <td align="center"><img src="docs/images/studio-charging.webp" width="340"
      alt="Charging history filtered to last month, with sessions, energy, and total cost"><br>
      <sub>Charging history</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/studio-looks.webp"
    alt="The car in three looks: 3D Studio, hand-painted Cel Shade, and Neon Wireframe">
  <br>
  <sub>Three looks: 3D Studio, Cel Shade, and Neon Wireframe</sub>
</p>

**[Try Wattson Studio in the live demo](https://www.givemeasec.com/wattson-demo/)**

> [!IMPORTANT]
> If your install still keeps `.token_key` beside `tokens.enc`,
> [move the Rivian session key](#upgrading-credential-storage) before restarting
> after this update. Before enabling remote access, read the
> [self-hosting security guide](#self-hosting-security).

## Why this exists

I drive a Rivian R2. Love the car. But Rivian doesn't keep drive history, so
every unrecorded drive is just gone. I wanted to know my real efficiency per
trip, what home charging actually costs me, and how much charge disappears
overnight. The app shows none of that.

So I built this. It was supposed to be a small weekend thing. It was not.

Along the way I figured out how Rivian's unofficial API works, how to poll a
car without keeping it awake, and how to store its session credentials. Wattson
encrypts the session, stores the key separately, and never saves your password. There
were bugs, rewrites, and one very confusing stretch where my overnight drain
numbers made no sense at all.

This is a personal side project. It works, I run it every day, and I'm
sharing it in case it's useful or fun for you too. No roadmap, no SLA, no
promises. Take it, run it, break it, make it yours.

## Try the demo (no Rivian account needed)

**[Click through the live demo](https://www.givemeasec.com/wattson-demo/)**, or build it yourself:

```bash
python demo.py
```

This builds a 30-day fictional driving history for a Demo R2 in Los
Angeles (Santa Monica home base, weekday commutes on real road routes,
Westside outings, a Thanksgiving drive to Pasadena, home, workplace
and DC fast charging), runs the real analysis pipeline on it, and
writes a dashboard stamped with a demo banner. All data is synthetic;
the places are real, the driver is not.

Preview it with a small local web server (Studio needs one, it won't open
straight from the file):

```bash
python -m http.server --directory demo-data/www 8000
```

Then open **http://localhost:8000** for Wattson Studio, or
**http://localhost:8000/classic/** for Wattson Classic. The whole
`demo-data/www/` folder is a static site, so you can also upload it anywhere
to share the demo.

## What it does

Wattson comes with two dashboards that read the same data. **Wattson Studio**
(the home page) shows the essentials and lets you dig in by tapping the car.
**Wattson Classic** (`/classic`) has the full detail on one page, including
the fuel savings, phantom drain charts, and CSV export below.

<p align="center">
  <img src="docs/images/classic.webp" width="720"
    alt="Wattson Classic: range, battery level, lifetime savings, phantom drain, efficiency, and tire pressures on one page">
  <br>
  <sub>Wattson Classic</sub>
</p>

- **Send destination**, send an address, a saved place, or a pasted map
  link to the car's navigation from the dashboard, with an energy check
  at your real efficiency and confirmation from the car's own route report.
  An address from search is sent as a trip, so it becomes a route in the
  car instead of a link the car cannot resolve; the modal reports Sent
  as soon as the cloud accepts, and refuses a send while the car is
  already navigating somewhere else unless you choose Send anyway.
  Requires a dashboard password (WATTSON_DASHBOARD_TOKEN) to be set
- **Per-trip efficiency**, every drive with mi/kWh, energy used, drive mode,
  and a route map
- **Charging log**, sessions with kWh added, your real home electricity cost,
  charge curves, and CSV export
- **Phantom drain tracking**, idle drain measured between actual drives with
  watts as the primary metric, drawn as a real-time timeline on short ranges,
  with a running estimate while the car is parked and awake/asleep labels on
  closed parks
- **Battery health** tracks the car's capacity estimate against outside
  temperature. It cannot measure wear directly. Weather lookups send
  Open-Meteo the date and location rounded to 0.1 degrees, including parked
  days (`WATTSON_PARKED_DAY_WEATHER=0` turns those off). It also records the
  car's software version, so a jump that comes with an update is not mistaken
  for wear. The weekly export omits identifiers but may still hint at a region
  ([how it works](docs/battery-health-spec.md))
- **Tire pressure tile**, per-tire pressures in the hero grid, amber/red
  warnings relative to your door-jamb placard pressure
- **Fuel savings vs gas**, per-session and lifetime savings against a gas
  car like yours, priced at each charge's weekly EIA gas price for your area,
  with transparent assumptions
- **Drive history**, the record Rivian never kept, with a daily activity bar
  showing driving, charging, awake, deep sleep, and climate
- **Optional dashboard login**, password-protect your dashboard when exposing
  it through a tunnel

## Recent updates

See [CHANGELOG.md](CHANGELOG.md) for the full release history. Latest:
correct times for scheduled charges (0.16.2), a fix for signing in from a
download link (0.16.1), and
**Battery health** (0.16.0, thanks @shanselman), which tells cold weather and
software updates apart from a real downward trend, along with relative links
for running Wattson under a path.
Before that, clearer parked days in the All activity list (0.15.3), no more phantom charging sessions when the car wakes up
(0.15.2), a tidier All activity list on busy charging days (0.15.1,
thanks @gdalgas), and **savings vs gas in Studio** (0.15.0), with gas prices from the
EIA and a gas car that matches your model.
Earlier, **charging prices in Studio** (0.13.0), with an
unpriced-sessions list, richer drive details and a guard against impossible
battery readings. Then settings that follow your car's model (0.12.1), and **the R1T and
R1S in Wattson Studio** (0.12.0), with a model picker, R1
paint colors, and settings for your car's model and battery size. Before
that, **Wattson Studio** (0.11.0) brought a new interactive home screen with
a 3D car, day maps, and simpler views. Wattson Classic stays available at
`/classic`.

## Quick start

**You need:** a machine that's always on (Raspberry Pi, old laptop, NAS, or a
small VPS) and [Docker](https://docs.docker.com/get-docker/).

```bash
git clone https://github.com/firerock31/wattson.git
cd wattson
cp .env.example .env
chmod 600 .env
# Edit .env: add your home coordinates and electricity rate
```

Link your Rivian account (one time, interactive):

```bash
docker compose run --rm tracker python auth.py
```

Enter your Rivian email and password when prompted, then the OTP code Rivian
sends you if required. Wattson writes the encrypted session to `data/tokens.enc`
and keeps its key in a separate Docker volume. Your password is never saved.

Then start it:

```bash
docker compose up -d
```

Open **http://localhost:8080**. The first poll takes a few minutes; the
dashboards build themselves after that. Wattson Studio is the home page, and
Wattson Classic is at **http://localhost:8080/classic**. Studio needs a
browser with WebGL for the 3D car; without it, Studio shows a photo instead.

**Updating an existing install?** Pull the new code, then rebuild:
`docker compose up -d --build`. Studio appears after the next poll. Old
bookmarks to `rivian-dashboard.html` keep working.

## Self-hosting security

- **Keep the dashboard private.** Keep Docker Compose bound to `127.0.0.1`.
  To reach Wattson from your own devices, use a private connection such as
  Tailscale Serve. [Tailscale's private Docker guide](https://tailscale.com/docs/solutions/host-private-server-docker)
- **Turn on the dashboard login before enabling remote access.** Generate a
  unique password for Wattson and store it in `WATTSON_DASHBOARD_TOKEN`. If you
  use a public hostname, use HTTPS and require sign-in at the proxy or tunnel
  as well. [Wattson login setup](#exposing-the-dashboard) · [Cloudflare Access setup](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
- **Keep files and backups private.** On Unix hosts, use `chmod 600 .env`
  to protect your settings. Keep `.env`, `data/`, `www/`, and backups out of
  public repos and shared folders. They can contain credentials, home
  coordinates, and trip history. Encrypt backups you store off the host. Use
  the [synthetic demo](#try-the-demo-no-rivian-account-needed) to share a public
  example.

## Upgrading credential storage

Earlier installs stored `.token_key` beside `tokens.enc`. The key was
owner-only by default, but a copy of both files could expose the session.
After updating the code, move the key before restarting Wattson. For Docker
Compose, run these commands from the same checkout with the same Compose project
name.

```bash
docker compose stop tracker api
docker compose build tracker api
docker compose run --rm --no-deps tracker python auth.py --migrate-key
docker compose up -d
```

The migration verifies the existing session and the destination key before
removing the old key. It keeps the current Rivian session and requires no
sign-in. If the old key was at a custom location, pass its path after
`--migrate-key` as seen by the process running the command. Keep the
`rivian-credentials` volume across updates. `docker compose down -v` removes
it, and you will need to link the account again.

For a native install on macOS or desktop Linux, install the updated
requirements and run `python auth.py --migrate-key` under the same OS account
that runs Wattson. Wattson uses macOS Keychain or the Linux Secret Service.
The running app needs access to that user's unlocked credential store. On a
headless native install, set `RIVIAN_TOKEN_KEY_PATH` to a file in a private
directory outside the checkout and outside the token directory, then run the
same migration. If you previously set that variable to the old key location,
update it first and pass the old path to `--migrate-key`.

Separating the key protects copies of the project and data folder. Wattson's
runtime, sufficiently privileged host users, and Docker administrators can
still access the session. Migration keeps the same key and session. If the
old key or a session token may have been copied, contact Rivian about
invalidating the session, then re-link with a fresh encryption key. The
linker generates a fresh key when the configured credential store has no
Wattson key. The dashboard password and home coordinates in `.env`, and the
location history in the database, are separate from this key.

## Exposing the dashboard

The dashboard login is off by default. Before enabling remote access,
generate a password for this dashboard and store it in `.env`. For first-time
setup, run the command below. To rotate an existing password, generate a fresh
value with `openssl rand -hex 24` and replace the existing entry in `.env`.

```bash
echo "WATTSON_DASHBOARD_TOKEN=$(openssl rand -hex 24)" >> .env
```

Then `docker compose up -d` again. Now:

- Browsers get a login page once, then stay logged in for 30 days.
- Scripts skip the login with `Authorization: Bearer <token>`.
- Changing the token logs everyone out.
- Five wrong passwords from one IP within 10 minutes locks that IP out
  for the rest of the 10 minutes.

`/api/health` stays open so uptime checks keep working.

## How it works

A poller hits Rivian's API on an adaptive schedule, frequent while driving,
backing off when the car sleeps, and stores snapshots in a local SQLite
database. An analyzer turns snapshots into trips, charging sessions, and
drain events. A report generator builds the dashboard HTML. Everything runs
locally: your data never leaves your machine.

**Polling without waking the car**

The tricky part: asking a car for its status can keep it awake, and an
awake car drains battery. So the poller runs on an adaptive schedule,
frequent while driving, backing off when the car sleeps. Sleep detection
uses the cloud connection state, since Rivian's power and gear fields
report nothing useful. A lightweight daemon handles the polling on its
own; nothing needs to wake up every few minutes just to check.
Outbound Rivian calls go through a shared traffic governor (3 s spacing,
escalating cooldowns on rate limits), so a rate limit pauses the tracker
instead of failing it, and the dashboard says so while it waits.

> **Note:** this uses Rivian's unofficial API, which isn't publicly
> documented and can change without notice. If it breaks, the fix is usually
> quick, but there are no guarantees. Not affiliated with Rivian.

## Configuration

| Variable | Required | What it does |
|---|---|---|
| `RIVIAN_HOME_LAT` / `RIVIAN_HOME_LON` | Yes | Home coordinates (decimal degrees), for home-charge detection |
| `RIVIAN_HOME_KWH_RATE` | No | Your all-in $/kWh home rate, for charging cost (default `0.30`) |
| `RIVIAN_TIRE_TARGET_PSI` | No | Target cold tire pressure in PSI from your door-jamb placard, for Tires tile warnings (default `48` for an R1T or R1S, `42` for an R2) |
| `WATTSON_TIMEZONE` | No | IANA timezone for dashboard dates/times (default `America/Los_Angeles`) |
| `RIVIAN_VEHICLE_NAME` | No | Your car's name in both dashboards (defaults to your Rivian account's vehicle name) |
| `RIVIAN_VEHICLE_MODEL` | No | `R2`, `R1T` or `R1S`: your car's model, for its battery size, tire target, Classic's header and the 3D model Studio opens on (defaults to the model saved when linking, then the R2). Anyone can switch models in Studio's picker; that choice is visual only |
| `RIVIAN_USABLE_KWH` | No | Usable battery size in kWh, used to turn battery % into kWh for trips, charging and drain. Unset: 87.9 for an R2; for an R1T or R1S, an estimate from the pack capacity your car last reported (scaled by about 0.96, as on the R2). Set it if you know your pack's usable size |
| `WATTSON_GAS_COMPARISON_MPG` | No | MPG of the gas car you compare against (default by model: `25` for an R2, `20` for an R1T or R1S) |
| `WATTSON_GAS_AREA` | No | EIA area for gas prices, by code, for example `SCA` (California), `Y05LA` (Los Angeles) or `NUS` (U.S.). Default: the EIA area nearest home (see [Fuel savings vs gas](#fuel-savings-vs-gas)) |
| `WATTSON_GAS_PRICE` | No | Pin a $/gal gas price for every day, with no network (the demo sets this) |
| `WATTSON_WEATHER_DAILY_REQUESTS` | No | Most weather lookups (Open-Meteo) per day, for trips and parked days together (default `100`; `0` stops them all) |
| `WATTSON_PARKED_DAY_WEATHER` | No | Set to `0` to skip weather lookups for days without a drive. Trips keep theirs, but [Battery health](docs/battery-health-spec.md) has less to go on (default on) |
| `WATTSON_DASHBOARD_TOKEN` | No | Dashboard password; unset leaves the dashboard open (see [Exposing the dashboard](#exposing-the-dashboard)) |

Drop a `hero.webp` image of your car in `assets/` to customize the dashboard
hero. (Optional; the layout holds without it.)

## Project layout

- `poller.py`, periodic vehicle polling and snapshot capture
- `governor.py`, shared pacing and cooldowns for outbound Rivian calls
- `analyze.py`, trips, charging sessions, and overnight drain detection
- `report.py`, dashboard HTML generation (Wattson Classic), which also
  publishes Wattson Studio after each build
- `studio/`, Wattson Studio: the interactive dashboard (`studio/web/`) and
  its data export (`studio/export.py`); see [studio/README.md](studio/README.md)
- `auth.py`, one-time Rivian account linking
- `battery_health.py`, temperature-adjusted capacity estimates and weekly
  export (`python battery_health.py --export csv`)
- `tools/`, scripts for developers: how often the battery health verdict is
  wrong on simulated packs, and how long a publish takes on a big database
- `geocode.py`, `weather.py`, location names and ambient temperatures
- `gasprice.py`, weekly EIA gas prices for the area nearest home, fetched at most once a day
- `api.py`, records what you paid per kWh at DC fast chargers
- `dashboard_auth.py`, the optional dashboard login

## Fuel savings vs gas

Classic's hero card and Studio's Charging history show savings against
driving a gas car like yours: a 25 MPG SUV for an R2, a 20 MPG pickup for
an R1T and a 20 MPG SUV for an R1S (`WATTSON_GAS_COMPARISON_MPG` sets your
own). Each charging session is priced individually. EV cost is kWh times
your home rate (or the price you entered for a public session). Gas cost is
the session's miles divided by the comparison MPG, times that week's gas
price. Home sessions count automatically; public sessions (DC fast, or
Level 2 away from home) are excluded until you record what you paid.

Gas prices are the U.S. Energy Information Administration's weekly Regular
retail prices: free, no key, and years of history. Wattson picks the EIA
area nearest home: one of its ten cities within 50 miles (Los Angeles, San
Francisco, Seattle, Denver, Houston, Chicago, Cleveland, Miami, New York
City, Boston), else your state if EIA covers it (CA, CO, FL, MA, MN, NY,
OH, TX, WA), else your region, else the U.S. average. Finding your state
sends home's location, rounded to about 1 km, to OpenStreetMap's Nominatim
once. Run `python gasprice.py` to see the area and latest price, set
`WATTSON_GAS_AREA` to choose another, or `WATTSON_GAS_PRICE` to use one
price for every day.

In Studio, open the session from Charging history and enter the total or
the price per kWh, or mark it free. "Show them" next to the unpriced count
lists the sessions still missing a price. In Classic, click **? add cost**
on the charging-log row; a small modal saves the $/kWh rate in place.
Editing a priced session reopens the modal with the current value, and
`$0.00` marks a free session. Both dashboards share the same prices.

Use **Export CSV** in the charging log to download all stored charging sessions,
not just the latest rows shown on the dashboard. Times are UTC; energy, distance,
duration, and battery levels use kWh, miles, minutes, and percent. Unentered
prices stay blank, including home rates derived from configuration rather than
stored on the session. The download follows the optional dashboard login.

## Contributing

Hobby project, no SLA. Issues and pull requests welcome.

Built something cool with Wattson? I'd love to hear about it. And pay
it forward: keep it open, keep it fun.

## Credits

Map tiles by [Esri](https://www.esri.com) (World Dark Gray
Canvas). Wattson Studio's 3D view uses [three.js](https://threejs.org)
(MIT). Rivian, R1T, R1S, R2, and the Rivian logo are trademarks of Rivian; the
bundled R2, R1T and R1S photos are Rivian's. Wattson is not affiliated with Rivian. Rivian API access via the
[rivian-python-client](https://pypi.org/project/rivian-python-client/)
library (MIT). The send-destination protocol was reverse
engineered by
[walthowd/rivian-gen2-key-poc](https://github.com/walthowd/rivian-gen2-key-poc)
(MIT); nav.py's header carries the details. Scott Hanselman
([@shanselman](https://github.com/shanselman)) contributed
Battery health, the trip-map memory bound, CSV export, last-poll age, and a run of mobile
and savings fixes.

## License

MIT. See [LICENSE](LICENSE).




