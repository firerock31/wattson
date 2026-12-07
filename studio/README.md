# Wattson Studio

Wattson Studio is Wattson's interactive dashboard and its home page. Your car
is a 3D Rivian R2 drawn in the browser with three.js. Drag it to orbit, use
the camera button for preset views, and zoom with plus and minus. Select a
wheel for tire pressure, the hood for energy and range, the windshield to send
a destination, or the cargo area for your drives. The tool rail on the side
opens the same views.

The home screen keeps to the essentials: range, battery, the lowest tire
pressure, a battery chart, and your latest day. Everything else opens one
step away in a side panel, and **Back** always returns to where you were.

Wattson Classic, the original one-page dashboard, stays available at
`/classic`. Both dashboards read the same database.

## What's inside

- **Energy & range:** battery level, driving efficiency, the last 24 hours of
  charge, the last charge, and the last measured parked drain. **Charging
  history** lists every session with filters by period and place, the
  total cost, and the saving vs gas (each session shows its own).
- **Daily activity:** the last 7 or 30 days, or all of it, as a list. Select a day to see its
  drives on a map, its charges, and its totals. The date button opens a month
  calendar with dots for days you drove (green) and charged (orange).
- **Tire pressure:** each wheel's reading and alert state.
- **Send destination:** search for a place or pick a saved one and send it to
  the car. Studio tells you when Rivian accepted the destination and when the
  car confirmed it, and asks before replacing a route the car is already
  following. Sending needs the dashboard password
  (`WATTSON_DASHBOARD_TOKEN`), like Classic.
- **Looks:** the toolbar under the car switches between **3D Studio**,
  **Cel Shade** (a hand-painted look), and **Neon Wireframe**. The paint
  picker has the eight R2 colors, with a **Swipe** or **Spin** transition.
  The browser remembers your choices.

Studio checks for new data every minute and only redraws what changed, so an
open panel keeps your place. Times use `WATTSON_TIMEZONE` and the car's name
comes from `RIVIAN_VEHICLE_NAME` (or your Rivian account).

## How it's published

There is nothing extra to run. After each poll, `report.py` builds Wattson
Classic and then calls `studio/export.py`, which:

1. copies `studio/web/` into the dashboard folder (`www/`), so `index.html`
   is Studio,
2. writes `telemetry.json` with the latest readings, every drive (with
   routes for the last 30 days), and the charging history with each
   session's gas comparison,
3. writes a map for each day of the last 30 that has drives (`www/maps/`,
   the same maps Classic uses).

The database is opened read-only. `telemetry.json` contains your trip and
charging history, so it is served behind the same login as everything else
(see `web/nginx.conf`). If Studio's export fails, Classic is still built and
the error is printed to the tracker's log.

## Try it with demo data

From the repository root:

```bash
python demo.py
python -m http.server --directory demo-data/www 8000
```

Open **http://localhost:8000**. The demo uses 30 days of fictional driving
and charging around Santa Monica; sending a destination is simulated, and
**Preview active charge** on the Energy panel shows a sample charging session.

## Changing the 3D model

Studio has three models, listed in `web/models.js`: the R1S, R1T and R2. Each
has a definition (`web/r2.js`, `web/r1t.js`, `web/r1s.js`) that builds the car
and holds its camera framing and hotspot anchors. The R2 is modeled from
Rivian's published dimensions (185.9 in long, 66.9 in high, 115.6 in
wheelbase, 32 in tires): `web/r2-body.js`, `web/r2-cabin.js`,
`web/r2-fascias.js`, and `web/r2-wheels.js`. The R1T and R1S reuse those
builders and re-proportion them (`web/model-stretch.js`, with shared R1 parts
in `web/r1.js` and `web/r1-mirror.js`) to Rivian's published sizes and studio
renders at standard ride height. The R1T (217.1 in long, 135.8 in wheelbase,
33 in tires on 20 in wheels) gets its own crew cab, door cuts, gear tunnel
door and closed tonneau. The R1S (200.8 in long, 121.1 in wheelbase) keeps
the R2's door and window layout and liftgate with the R1T's front end. Both
noses follow Rivian's R1T dimension drawing, so they come out about 4 in
shorter than the published lengths. The viewer is `web/vehicle.js`, and the paints for each
model are in `web/paints.js`. Cars are built in a background worker
(`web/car-worker.js`, `web/car-merge.js`); if a site's security policy blocks
workers, the viewer builds them on the page instead.

While a model loads, Studio shows its line drawing (`web/wireframe-r2.svg`,
`web/wireframe-r1t.svg`, `web/wireframe-r1s.svg`). Regenerate a drawing after
changing its model or the opening camera:

```bash
node studio/tools/wireframe.mjs r2
```

When editing `web/studio.js` or `web/navigation.js`, change the `?v=` tag
where they are loaded (`web/index.html` and the top of `web/studio.js`) so
browsers fetch the new file.

Browsers without WebGL see a photo of the model (`web/r2.webp`, `web/r1t.webp`,
`web/r1s.webp`) instead of the 3D model, with the same hotspots. The R2
photo is from rivian.com; the R1T (Forest Green) and R1S (Rivian Blue) photos
were saved from Rivian's online configurator in December 2026 (front
three-quarter view, transparent background, cropped, 1440 px wide). The bundled three.js is covered by
`web/vendor/THREE-LICENSE.txt`.
