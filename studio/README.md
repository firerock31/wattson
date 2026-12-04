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
  history** lists every session with filters by period and place, and the
  total cost.
- **Daily activity:** the last 7 or 30 days as a list. Select a day to see its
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
2. writes `telemetry.json` with the latest readings, the last 30 days of
   drives and their routes, and the charging history,
3. writes a map for each day that has drives (`www/maps/`, the same maps
   Classic uses).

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

The R2 is modeled from Rivian's published dimensions (185.9 in long, 66.9 in
high, 115.6 in wheelbase, 32 in tires): `web/r2-body.js`, `web/r2-cabin.js`,
`web/r2-fascias.js`, and `web/r2-wheels.js`. The viewer is `web/vehicle.js`,
and the paints are in `web/paints.js`.

While the model loads, Studio shows a line drawing, `web/wireframe.svg`.
Regenerate it after changing the model or the opening camera:

```bash
node studio/tools/wireframe.mjs
```

When editing `web/studio.js` or `web/navigation.js`, change the `?v=` tag
where they are loaded (`web/index.html` and the top of `web/studio.js`) so
browsers fetch the new file.

Browsers without WebGL see `web/car-photo.webp` instead of the 3D model, with
the same hotspots. The bundled three.js is covered by
`web/vendor/THREE-LICENSE.txt`.
