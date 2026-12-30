import { applyIcons } from "./icons.js?v=viewer-qa";
import { PAINTS, paintById } from "./paints.js?v=r1-paints";
import { DEFAULT_MODEL, MODELS, modelById, modelFromName } from "./models.js?v=order";
import { navigation } from "./navigation.js?v=wattson-0.11.0";

const $ = (id) => document.getElementById(id);
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const fmt = (value, decimals = 0) =>
  finite(value)
    ? value.toLocaleString(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : "—";
// Add a unit only to real values, so a missing one shows a plain dash.
const withUnit = (text, unit) => (text === "—" ? text : text + unit);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// Dates show in the tracker's time zone (WATTSON_TIMEZONE), sent with the data.
let timeZone;
const dates = (ts, options) =>
  finite(ts)
    ? new Date(ts * 1000).toLocaleString(undefined, { timeZone, ...options })
    : "Unavailable";
const when = (ts) =>
  dates(ts, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const age = (ts) => {
  if (!finite(ts)) return "Time unavailable";
  const m = Math.max(0, Math.floor((Date.now() / 1000 - ts) / 60));
  return m < 1
    ? "Just now"
    : m < 60
      ? m + "m ago"
      : m < 1440
        ? Math.floor(m / 60) + "h ago"
        : Math.floor(m / 1440) + "d ago";
};
const corners = {
  fl: "Front left",
  fr: "Front right",
  rl: "Rear left",
  rr: "Rear right",
};
const titles = {
  battery: "Energy & range",
  tires: "Tire pressure",
  nav: "Navigation",
  history: "Daily activity",
  connection: "Data connection",
};
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
const page = document.documentElement;
const main = $("main");
const CARD_GAP_MS = 145, CARD_RISE_MS = 380, TELEMETRY_BEAT_MS = 520;
main.style.setProperty("--card-gap", CARD_GAP_MS + "ms");
main.style.setProperty("--card-rise", CARD_RISE_MS + "ms");
main.style.setProperty("--telemetry-beat", TELEMETRY_BEAT_MS + "ms");
let telemetryCued = motion.matches, telemetryPlayed = false;
if (!telemetryCued) main.classList.add("telemetry-pending");
// Keep data useful if the model or its assets take longer than the opening.
const telemetryDeadline = telemetryCued ? null : setTimeout(cueTelemetry, 1000);
motion.addEventListener("change", () => {
  if (motion.matches) {
    delete page.dataset.opening;
    startReadouts();
  }
});
let state = null,
  period = 1,
  active = null,
  scene = null,
  realModel = false,
  cameraView = 0,
  chartId = 0;
let events = [],
  selectedEvent = null;
const views = [
  ["overview", "Perspective"],
  ["side", "Driver side"],
  ["front", "Front"],
  ["rear", "Rear"],
];
applyIcons();

function numberTo(node, value, animate) {
  if (!finite(value)) {
    node.textContent = "—";
    delete node.dataset.value;
    return;
  }
  const target = Math.round(value),
    from = Number(node.dataset.value ?? target * 0.86);
  if (node.dataset.value === String(target)) return;
  node.dataset.value = String(target);
  if (!animate || motion.matches || from === target) {
    node.textContent = fmt(target);
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    if (node.dataset.value !== String(target)) return;
    const progress = motion.matches ? 1 : Math.min(1, (now - start) / 650);
    node.textContent = fmt(from + (target - from) * (1 - (1 - progress) ** 3));
    if (progress < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const digits = Array.from({ length: 10 }, (_, i) => fmt(i));
function rollReadout(node) {
  if (!node) return;
  const text = node.textContent;
  // Assistive technology reads the actual value while the decorative reel moves.
  const accessible = document.createElement("span");
  accessible.className = "readout-accessible";
  accessible.textContent = text;
  const reel = document.createElement("span");
  reel.className = "readout-reel";
  reel.setAttribute("aria-hidden", "true");
  let columns = 0;
  for (const char of text) {
    const digit = digits.indexOf(char);
    if (digit < 0) {
      reel.append(char);
      continue;
    }
    const slot = document.createElement("span");
    slot.className = "readout-slot";
    const steps = 5 + (columns++ % 3);
    const strip = Array.from({ length: steps + 1 }, (_, i) =>
      `<span>${digits[(digit + 10 - steps + i) % 10]}</span>`).join("");
    slot.innerHTML = `<span class="readout-anchor">${char}</span><span class="readout-strip">${strip}</span>`;
    reel.append(slot);
  }
  const entering = reel.querySelector(".readout-strip");
  if (!entering) return;
  const settle = () => {
    if (reel.parentNode === node) node.textContent = text;
  };
  entering.addEventListener("animationend", settle, { once: true });
  setTimeout(settle, TELEMETRY_BEAT_MS + 100);
  node.replaceChildren(accessible, reel);
}

function cueTelemetry() {
  if (telemetryCued || page.dataset.opening === "cards") return;
  if (!motion.matches && page.dataset.opening === "vehicle") {
    page.dataset.opening = "cards";
    // Start the line, meter and digits once both telemetry cards are entering.
    setTimeout(startReadouts, CARD_GAP_MS + 60);
    setTimeout(() => { delete page.dataset.opening; }, CARD_RISE_MS + 2 * CARD_GAP_MS + 50);
    return;
  }
  startReadouts();
}

function startReadouts() {
  telemetryCued = true;
  if (state) playOpeningTelemetry();
  else main.classList.remove("telemetry-pending");
}

function playOpeningTelemetry() {
  if (!telemetryCued || telemetryPlayed) return;
  telemetryPlayed = true;
  clearTimeout(telemetryDeadline);
  if (!motion.matches) {
    for (const id of ["range", "soc", "odo", "history-level"]) rollReadout($(id));
    revealChartTrace();
    main.classList.add("telemetry-entering");
    setTimeout(() => main.classList.remove("telemetry-entering"), TELEMETRY_BEAT_MS + 40);
  }
  main.classList.remove("telemetry-pending");
}

function vehicleStatus(s) {
  if (!s?.ts) return "Awaiting data";
  if (s.charger_state === "charging_active") return "Charging";
  if (["D", "DRIVE", "R", "REVERSE"].includes(String(s.gear).toUpperCase()))
    return "Driving";
  if (["P", "PARK"].includes(String(s.gear).toUpperCase())) return "Parked";
  if (s.cloud_online === 0) return "Offline";
  if (s.cloud_online === 1) return "Connected";
  return "Last reported";
}

function activity() {
  return [
    ...(state?.trips || []).map((d) => ({ ...d, kind: "drive" })),
    ...(state?.charges || []).map((d) => ({ ...d, kind: "charge" })),
  ].sort((a, b) => b.end_ts - a.end_ts);
}
function eventName(d) {
  return d.kind === "drive"
    ? d.end_label
      ? "Drive to " + d.end_label
      : "Drive"
    : d.label
      ? "Charge at " + d.label
      : "Charging session";
}
let dayFormat = null;
function setTimeZone(zone) {
  if (dayFormat && zone === timeZone) return;
  try {
    dayFormat = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    });
    timeZone = zone;
  } catch {
    // Unknown zone name: fall back to the browser's own time zone.
    dayFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
    timeZone = undefined;
  }
}
setTimeZone(undefined);
const dayKey = (ts) => dayFormat.format(new Date(ts * 1000));
const dayTitle = (key) => new Date(key + "T12:00:00Z").toLocaleDateString(undefined,
  { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const clock = (ts) => dates(ts, { hour: "numeric", minute: "2-digit" });
let days = new Map(), selectedDay = null;
// "View all" opens a list of calendar days; a day card opens that day.
let historyView = "list", historyRange = 7, activityMonth = null;
let activityListPosition = null;

function activityDays() {
  const groups = new Map();
  function get(key) {
    if (!groups.has(key)) groups.set(key, { key, items: [], drives: [], errand: null });
    return groups.get(key);
  }
  for (const event of [...events].sort((a,b) => a.start_ts - b.start_ts)) {
    const day = get(event.day || dayKey(event.start_ts));
    day.items.push(event);
    if (event.kind === "drive") day.drives.push(event);
  }
  for (const errand of state.errands || []) get(errand.day).errand = errand;
  return new Map([...groups].sort(([a],[b]) => b.localeCompare(a)));
}

function routeMap(day, selected) {
  const size = state.maps?.[day.key];
  if (!size) return "";
  const paths = day.drives.filter(d => d.trace?.length > 1);
  const strokes = paths.map((d) => {
    const points = d.trace.map(p => p.join(",")).join(" ");
    const [x,y] = d.trace[0];
    const dim = selected && d.start_ts !== selected.start_ts;
    return '<g opacity="' + (dim ? '.22' : '1') + '"><polyline points="' + points +
      '"/><circle cx="' + x + '" cy="' + y + '" r="5"/></g>';
  });
  const src = "maps/day-" + day.key + ".jpg?v=" + Math.max(...day.drives.map(d => d.end_ts));
  return '<figure class="route-map" style="aspect-ratio:' + size.join('/') +
    '"><img loading="lazy" alt="" src="' + esc(src) + '"><svg role="img" aria-label="' +
    esc(selected ? eventName(selected) : "Recorded driving routes for " + dayTitle(day.key)) +
    '" viewBox="0 0 ' + size.join(" ") + '">' + strokes.join("") +
    '</svg><small>© Esri &amp; contributors</small></figure>';
}
document.addEventListener("error", e => {
  if (e.target.matches?.(".route-map img")) e.target.parentElement.classList.add("trace-only");
}, true);

function daySummary(day) {
  const count = day.drives.length + (day.errand?.drives || 0);
  if (!count) return "Charging activity";
  const records = day.errand ? [...day.drives, day.errand] : day.drives;
  const sum = (key) => records.every(d => finite(d[key])) ? records.reduce((n,d) => n + d[key], 0) : null;
  const miles = sum("miles"), energy = sum("kwh_used");
  return [count + (count === 1 ? " drive" : " drives"), finite(miles) && fmt(miles,1) + " mi",
    finite(energy) && fmt(energy,2) + " kWh", energy > 0 && finite(miles) && fmt(miles/energy,2) + " mi/kWh"]
    .filter(Boolean).join(" · ");
}
function dayPreview(day) {
  if (!day) return '<p class="empty">No recorded activity yet.</p>';
  return '<button class="day-preview" data-day="' + day.key + '"><strong>' + dayTitle(day.key) +
    '</strong><span>' + daySummary(day) + '</span>' + routeMap(day) + '</button>';
}
const emptyDay = (key) => ({ key, items: [], drives: [], errand: null });
const todayKey = () => dayKey(chartNow());
const shiftKey = (key, n) => {
  const d = new Date(key + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const firstKey = () => [...days.keys()].at(-1) || todayKey();
const monthStart = (key) => key.slice(0, 7) + "-01";
function shiftMonth(key, offset) {
  const date = new Date(key + "T12:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

function calendarDay(key, available) {
  const day = days.get(key);
  const drove = day?.drives.length || day?.errand?.drives;
  const charged = day?.items.some((item) => item.kind === "charge");
  const marks = [drove && "drive", charged && "charge"].filter(Boolean);
  const label = [dayTitle(key), drove && "Driving", charged && "Charging"].filter(Boolean).join(", ");
  return `<button type="button" id="calendar-day-${key}" data-day="${key}"
    aria-label="${esc(label)}" aria-pressed="${key === selectedDay}"${available ? "" : " disabled"}>
    <span>${Number(key.slice(-2))}</span>
    <span class="calendar-dots" aria-hidden="true">${marks.map((mark) => `<i class="calendar-dot ${mark}"></i>`).join("")}</span>
  </button>`;
}

function renderActivityCalendar() {
  const panel = $("activity-calendar");
  const open = Boolean(activityMonth);
  $("activity-date").setAttribute("aria-expanded", open);
  panel.hidden = !open;
  if (!open) {
    panel.replaceChildren();
    return;
  }
  const first = firstKey();
  const earliest = selectedDay < first ? selectedDay : first;
  const today = todayKey();
  const monthDate = new Date(activityMonth + "T12:00:00Z");
  const title = monthDate.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const nextMonth = shiftMonth(activityMonth, 1);
  const count = Number(shiftKey(nextMonth, -1).slice(-2));
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const dates = Array.from({ length: count }, (_, index) => {
    const key = shiftKey(activityMonth, index);
    return calendarDay(key, key >= earliest && key <= today);
  });
  panel.innerHTML = `<div class="calendar-month-nav">
    <button type="button" id="calendar-month-prev" data-month-step="-1" aria-label="Previous month"${activityMonth <= monthStart(earliest) ? " disabled" : ""}>‹</button>
    <strong id="activity-month-label" aria-live="polite" tabindex="-1">${esc(title)}</strong>
    <button type="button" id="calendar-month-next" data-month-step="1" aria-label="Next month"${nextMonth > today ? " disabled" : ""}>›</button>
  </div>
  <div class="activity-calendar-grid" role="group" aria-labelledby="activity-month-label">
    ${weekdays.map((day) => `<span class="calendar-weekday" aria-hidden="true">${day}</span>`).join("")}
    ${'<span aria-hidden="true"></span>'.repeat(monthDate.getUTCDay())}
    ${dates.join("")}
  </div>
  <div class="calendar-legend">
    <span><i class="calendar-dot drive" aria-hidden="true"></i>Driving</span>
    <span><i class="calendar-dot charge" aria-hidden="true"></i>Charging</span>
  </div>`;
}

function dayTotals(day) {
  const miles = day.drives.reduce((n, d) => n + (finite(d.miles) ? d.miles : 0), 0) + (day.errand?.miles || 0);
  const kwh = day.drives.reduce((n, d) => n + (finite(d.kwh_used) ? d.kwh_used : 0), 0) + (day.errand?.kwh_used || 0);
  const count = day.drives.length + (day.errand?.drives || 0);
  const charges = day.items.filter((d) => d.kind === "charge");
  return { miles, kwh, count, charges };
}
function activityList() {
  const span = historyRange === "all"
    ? Math.round((Date.parse(todayKey()) - Date.parse(firstKey())) / 86400000) + 1
    : historyRange;
  const keys = Array.from({ length: Math.max(1, span) }, (_, i) => shiftKey(todayKey(), -i));
  const sum = { miles: 0, kwh: 0, count: 0, charges: 0, added: 0, parked: 0 };
  const rows = keys.map((key) => {
    const day = days.get(key) || emptyDay(key);
    const t = dayTotals(day);
    sum.miles += t.miles; sum.kwh += t.kwh; sum.count += t.count;
    sum.charges += t.charges.length;
    sum.added += t.charges.reduce((n, c) => n + (c.kwh_added || 0), 0);
    const places = esc([...new Set(t.charges.map(chargePlace))].join(", "));
    const charged = t.charges.length
      ? '<span class="activity-charge" title="' + places + '"><i data-icon="bolt"></i><span>' +
        places + "</span></span>"
      : "";
    if (!t.count) {
      sum.parked++;
      return '<button class="activity-row parked" data-day="' + key + '"><span><strong>' +
        dayTitle(key) + "</strong><small>Parked · no drives</small></span>" + charged + "</button>";
    }
    return '<button class="activity-row" data-day="' + key + '"><span><strong>' + dayTitle(key) +
      "</strong><small>" + daySummary(day) + "</small></span>" + charged + "</button>";
  });
  const ranges = [[7, "7d"], [30, "30d"], ["all", "All"]];
  return '<div class="activity-head"><p class="day-summary">' + dayTitle(keys.at(-1)) + " – " +
    dayTitle(keys[0]) + '</p><div class="segments" role="group" aria-label="Activity period">' +
    ranges.map(([v, label]) => '<button data-range="' + v + '" aria-pressed="' + (historyRange === v) + '">' +
      label + "</button>").join("") + "</div></div>" +
    '<div class="charge-totals">' +
    stat("Distance", withUnit(fmt(sum.miles, 1), " mi")) +
    stat("Drives", fmt(sum.count)) +
    stat("Efficiency", sum.kwh > 0 ? withUnit(fmt(sum.miles / sum.kwh, 2), " mi/kWh") : "—") +
    stat("Energy used", withUnit(fmt(sum.kwh, 1), " kWh")) +
    stat("Charging", sum.charges + (sum.charges === 1 ? " session" : " sessions")) +
    stat("Parked days", fmt(sum.parked)) +
    "</div>" + rows.join("");
}
function dayActivity(key) {
  const day = days.get(key) || emptyDay(key);
  const first = firstKey(), last = todayKey();
  const nav = '<div class="day-nav"><span class="day-step">' +
    '<button data-day-step="-1" aria-label="Previous day"' + (key <= first ? " disabled" : "") +
    '>‹</button><button type="button" id="activity-date" aria-expanded="false" aria-controls="activity-calendar" aria-label="Choose a date, ' +
    esc(dayTitle(key)) + '">' + dayTitle(key) + '</button><button data-day-step="1" aria-label="Next day"' +
    (key >= last ? " disabled" : "") + ">›</button></span></div>";
  const rows = day.items.map(d => {
    if (d.kind === "charge") return chargeRow(d);
    const metrics = [withUnit(fmt(d.miles,1), " mi"), withUnit(fmt(d.kwh_used,2), " kWh"),
      d.wh_per_mi > 0 && withUnit(fmt(1000/d.wh_per_mi,2), " mi/kWh"),
      finite(d.avg_mph) && fmt(d.avg_mph) + " mph", finite(d.temp_f) && fmt(d.temp_f) + " °F"].filter(Boolean);
    return '<button class="day-leg" data-event="' + events.indexOf(d) + '"><small>' +
      clock(d.start_ts) + ' → ' + clock(d.end_ts) + ' · ' + (d.bracketed ? '≤ ' : '') +
      fmt((d.end_ts-d.start_ts)/60) + ' min</small><strong>' +
      esc(d.start_label || "Unknown departure") + ' → ' + esc(d.end_label || "Unknown arrival") +
      '</strong><span>' + metrics.join(" · ") + '</span></button>';
  }).join("");
  const errands = day.errand ? '<div class="day-leg"><strong>Short errands</strong><span>' +
    day.errand.drives + (day.errand.drives === 1 ? ' drive · ' : ' drives · ') + fmt(day.errand.miles,1) + ' mi · ' + fmt(day.errand.kwh_used,2) +
    ' kWh</span></div>' : "";
  const summary = day.drives.length || day.errand
    ? '<p class="day-summary">' + daySummary(day) + '</p>' + routeMap(day)
    : '<p class="day-summary">Parked all day. No drives recorded.</p>';
  return nav + '<div id="activity-calendar" class="activity-calendar" hidden></div>' + summary + rows + errands;
}
function chartNow() {
  return state?.mode === "demo" ? state.snapshot.ts : Date.now()/1000;
}
function render() {
  const s = state.snapshot || {};
  const name = state.vehicle_name || "";
  $("vehicle-name").textContent = name;
  $("detail-brand-name").textContent = name ? " / " + name.toUpperCase() : "";
  $("car-state").textContent = vehicleStatus(s);
  numberTo($("range"), s.range_mi, telemetryPlayed);
  $("soc").textContent = fmt(s.soc) + (finite(s.soc) ? "%" : "");
  const charge = finite(s.soc) ? Math.max(0, Math.min(100, s.soc)) : 0;
  $("range").closest(".range-button").style.setProperty("--charge-fraction", charge / 100);
  $("odo").textContent = finite(s.odometer)
    ? withUnit(fmt(s.odometer / 1609.344), " mi")
    : "—";
  const cellCount = 32;
  const charged = Math.round(charge * cellCount / 100);
  const track = $("charge-track");
  // Spread the fill across the lit cells so it also reads at low charge.
  track.style.setProperty("--charge-step", Math.max(0, (TELEMETRY_BEAT_MS - 65) / Math.max(1, charged - 1)) + "ms");
  if (track.dataset.charged !== String(charged)) {
    track.dataset.charged = String(charged);
    track.innerHTML = Array.from({ length: cellCount }, (_, i) =>
      `<i style="--cell:${i}"${i < charged ? ' class="on"' : ""}></i>`).join("");
  }
  const values = Object.values(state.tires || {}).filter(finite);
  const hasAlert = Object.values(state.flags || {}).some((level) => level > 0);
  $("tire-summary").textContent = hasAlert
    ? "Check tires"
    : values.length
      ? fmt(Math.min(...values), 1) + " PSI"
      : "No reading";
  for (const [corner, name] of Object.entries(corners)) {
    const pressure = state.tires?.[corner];
    const reading = finite(pressure) ? fmt(pressure, 1) + " PSI" : "No reading";
    pins[corner].querySelector("span").textContent = name + " · " + reading;
    pins[corner].setAttribute("aria-description", reading);
  }
  events = activity();
  days = activityDays();
  const latest = [...days.values()].find(day => day.drives.length || day.errand) || days.values().next().value;
  const preview = dayPreview(latest);
  if (preview !== previewHtml) {
    previewHtml = preview;
    $("activity-list").innerHTML = preview;
    applyIcons($("activity-list"));
  }
  drawChart();
  playOpeningTelemetry();
  const browsingCharges = active === "battery" && energyView === "ledger";
  if (active && active !== "nav" && active !== "event" && !browsingCharges) refreshDetails();
}
let previewHtml = null;

// Describe the focused control so the same one can be found after a redraw.
function focusTarget(body) {
  const el = document.activeElement;
  if (!el || el === body || !body.contains(el)) return null;
  if (el.id) return () => $(el.id);
  const attrs = [...el.attributes].filter((a) => a.name.startsWith("data-"));
  if (attrs.length) {
    const selector = el.tagName.toLowerCase() +
      attrs.map((a) => "[" + a.name + '="' + CSS.escape(a.value) + '"]').join("");
    return () => body.querySelector(selector);
  }
  const focusable = "button, a[href], input, select, textarea, [tabindex]";
  const index = [...body.querySelectorAll(focusable)].indexOf(el);
  return () => body.querySelectorAll(focusable)[index];
}
// Redraw the open panel with new data while keeping the reader's place.
function refreshDetails() {
  const dialog = $("detail"), body = $("detail-body");
  const scroll = dialog.scrollTop, find = focusTarget(body);
  renderDetails(true);
  dialog.scrollTop = scroll;
  if (find) find()?.focus({ preventScroll: true });
}
// Keep "5m ago" style labels current when the data itself has not changed.
function refreshAges() {
  for (const node of document.querySelectorAll("[data-age]"))
    node.textContent = age(Number(node.dataset.age));
}

function chartData(days) {
  const cutoff = chartNow() - days * 86400;
  return (state?.series || []).filter(
    (p) => finite(p[0]) && finite(p[1]) && p[0] >= cutoff,
  );
}
// The reading being inspected on each chart, kept across data refreshes.
const chartInspect = {};
function plot(host, days, caption) {
  const points = chartData(days);
  const inspecting = chartInspect[host.id] ?? null;
  host.replaceChildren();
  if (caption) caption.textContent = "";
  host.onpointermove =
    host.onkeydown =
    host.onpointerleave =
    host.onblur =
      null;
  if (!points.length) {
    host.removeAttribute("tabindex");
    delete chartInspect[host.id];
    host.innerHTML = '<p class="empty">No battery readings in this period.</p>';
    return;
  }
  const W = Math.max(230, host.clientWidth),
    H = host.clientHeight || 144,
    L = 34,
    R = 10,
    T = 10,
    B = 30;
  const values = points.map(p => p[1]);
  const hi = Math.max(10, Math.min(
      100,
      Math.ceil(Math.max(...values) / 10) * 10,
    )),
    lo = Math.max(
      0,
      Math.min(
        hi - 10,
        Math.floor(Math.min(...values) / 10) * 10,
      ),
    );
  const end = chartNow(),
    start = end - days * 86400;
  const x = (ts) => L + ((ts - start) / (end - start)) * (W - L - R),
    y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const grouped = [];
  let group = [];
  for (let i = 0; i < points.length; i++) {
    if (i && points[i][0] - points[i - 1][0] > Math.max(5400, days * 1800)) {
      grouped.push(group);
      group = [];
    }
    group.push(points[i]);
  }
  grouped.push(group);
  const id = "fill-" + ++chartId;
  let svg =
    '<svg role="img" aria-label="Battery level over the last ' +
    days +
    ' days" viewBox="0 0 ' +
    W +
    " " +
    H +
    '"><defs><linearGradient id="' +
    id +
    '" class="chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#259d68" stop-opacity=".16"/><stop offset="100%" stop-color="#259d68" stop-opacity=".015"/></linearGradient></defs>';
  for (let n = 0; n < 3; n++) {
    const v = lo + ((hi - lo) * n) / 2;
    svg +=
      '<line class="chart-gridline" x1="' +
      L +
      '" x2="' +
      (W - R) +
      '" y1="' +
      y(v) +
      '" y2="' +
      y(v) +
      '" stroke="#e1e6df"/><text x="0" y="' +
      (y(v) + 3) +
      '">' +
      Math.round(v) +
      "%</text>";
  }
  svg += '<g class="chart-trace">';
  grouped.forEach((g) => {
    const line = g
      .map(
        (p, i) =>
          (i ? "L" : "M") + x(p[0]).toFixed(1) + "," + y(p[1]).toFixed(1),
      )
      .join(" ");
    svg +=
      '<path d="' +
      line +
      " L" +
      x(g.at(-1)[0]) +
      "," +
      (H - B) +
      " L" +
      x(g[0][0]) +
      "," +
      (H - B) +
      'Z" fill="url(#' +
      id +
      ')"/><path class="line" pathLength="1" d="' +
      line +
      '"/>';
    if (g.length === 1)
      svg +=
        '<circle class="chart-point" cx="' +
        x(g[0][0]) +
        '" cy="' +
        y(g[0][1]) +
        '" r="2" fill="#13794e"/>';
  });
  const last = points.at(-1);
  svg += `<circle class="chart-point" cx="${x(last[0])}" cy="${y(last[1])}" r="3.8" fill="#13794e" stroke="white" stroke-width="1.5"/></g>`;
  const sessions = (state?.charges || []).filter(c => c.end_ts > start && c.start_ts < end);
  for (const c of sessions) {
    const left = x(Math.max(start,c.start_ts)), right = x(Math.min(end,c.end_ts));
    svg += '<rect class="charge-window" x="' + left + '" y="' + (H-B+5) +
      '" width="' + Math.max(1,right-left) + '" height="3" rx="1.5"><title>Charging · ' +
      esc(when(c.start_ts)) + '</title></rect>';
  }
  for (let i = 0; i <= 3; i++) {
    const t = start + ((end - start) * i) / 3;
    svg +=
      '<text x="' +
      x(t) +
      '" y="' +
      (H - 4) +
      '" text-anchor="' +
      (i === 0 ? "start" : i === 3 ? "end" : "middle") +
      '">' +
      esc(
        dates(
          t,
          days === 1 ? { hour: "numeric" } : { month: "short", day: "numeric" },
        ),
      ) +
      "</text>";
  }
  svg +=
    '<g data-cursor visibility="hidden"><line y1="' +
    T +
    '" y2="' +
    (H - B) +
    '" stroke="#627b63" stroke-dasharray="3 3"/><circle r="4" fill="#e96830" stroke="white" stroke-width="1.5"/></g></svg>';
  host.innerHTML = svg;
  if (!caption) return;
  const summary = sessions.length ? "Orange marks recorded charging sessions" : "No recorded charging sessions in this period";
  caption.textContent = summary;
  host.tabIndex = 0;
  host.setAttribute(
    "aria-label",
    "Battery chart. Use left and right arrows to inspect readings.",
  );
  const cursor = host.querySelector("[data-cursor]");
  let pos = points.length - 1;
  const inspect = (i) => {
    pos = Math.max(0, Math.min(i, points.length - 1));
    const p = points[pos];
    cursor.setAttribute("visibility", "visible");
    cursor.setAttribute("transform", "translate(" + x(p[0]) + " 0)");
    cursor.lastChild.setAttribute("cy", y(p[1]));
    caption.textContent = when(p[0]) + " · " + fmt(p[1], 1) + "% charge";
    chartInspect[host.id] = p[0];
  };
  host.onpointermove = (e) => {
    const px =
      ((e.clientX - host.getBoundingClientRect().left) / host.clientWidth) * W;
    const t = start + ((px - L) / (W - L - R)) * (end - start);
    let a = 0,
      b = points.length - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (points[m][0] < t) a = m + 1;
      else b = m;
    }
    inspect(a > 0 && t - points[a-1][0] < points[a][0] - t ? a-1 : a);
  };
  host.onpointerleave = host.onblur = () => {
    cursor.setAttribute("visibility", "hidden");
    caption.textContent = summary;
    delete chartInspect[host.id];
  };
  host.onkeydown = (e) => {
    if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      inspect(pos + (e.key === "ArrowRight" ? 1 : -1));
    }
  };
  // A data refresh redraws the chart; put the reading being inspected back.
  if (inspecting != null) {
    let nearest = 0;
    points.forEach((p, i) => {
      if (Math.abs(p[0] - inspecting) < Math.abs(points[nearest][0] - inspecting)) nearest = i;
    });
    inspect(nearest);
  }
}
function drawChart() {
  const points = chartData(period), values = points.map(p => p[1]);
  $("battery-readout").innerHTML = points.length ? '<strong><span id="history-level">' + fmt(values.at(-1),1) +
    '</span><small>%</small></strong><span>Latest reading<br>Range ' + fmt(Math.min(...values),1) + '–' +
    fmt(Math.max(...values),1) + '%</span>' : "";
  plot($("chart"), period, $("chart-caption"));
}
function revealChartTrace() {
  $("chart").querySelector(".chart-trace")?.classList.add("chart-trace-entering");
}
$("period").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  period = Number(b.dataset.days);
  for (const el of $("period").children)
    el.setAttribute("aria-pressed", String(el === b));
  drawChart();
  if (telemetryPlayed && !motion.matches) revealChartTrace();
};

const stat = (label, value) =>
  '<div class="mini-stat"><span>' +
  esc(label) +
  "</span><b>" +
  esc(value) +
  "</b></div>";
// Battery health: battery_health.py does the analysis and words every figure,
// so this only lays out what Wattson Classic shows too.
let healthRange = "All";
const healthLines = [["capacity", 1], ["range", 2], ["adjusted", 3]];
const healthView = (h) => h.views.find((v) => v.key === healthRange) || h.views.at(-1);
function healthSection(h) {
  const note = (text) => text ? '<small class="footnote">' + esc(text) + "</small>" : "";
  const tile = (label, value, sub) =>
    '<div class="mini-stat"><span>' + esc(label) + "</span><b>" + esc(value) + "</b><small>" + esc(sub) + "</small></div>";
  const trend = (label, rate) => note(label + ": " +
    (rate.value ? `${rate.value}% / year (${rate.note}). ` : rate.note + ". ") + (rate.hint || ""));
  const names = { capacity: "Pack capacity", range: "Implied full range", adjusted: h.adjusted_name };
  const current = healthView(h);
  return '<section class="health" id="battery-health"><h3>Battery health</h3>' +
    note("The car’s own estimates, not measured wear.") +
    '<div class="two-stats">' +
    tile("Pack capacity", h.capacity.value + " kWh", h.capacity.change) +
    (h.range ? tile("Implied full range", h.range.value + " mi", h.range.change)
      : tile("Implied full range", "—", h.no_range)) +
    (h.software_version ? tile("Software", h.software_version, h.software_since || "no update seen yet") : "") +
    "</div>" +
    (current
      ? (h.views.length > 1
          ? '<div class="segments" role="group" aria-label="Battery health period">' +
            h.views.map((v) => '<button data-health="' + esc(v.key) + '" aria-pressed="' + (v === current) + '">' +
              esc(v.key) + "</button>").join("") + "</div>"
          : "") +
        '<div class="chart" id="health-chart"></div><div class="health-legend">' +
        healthLines.filter(([id]) => names[id] && (id !== "range" || h.range))
          .map(([id]) => '<span><i class="health-' + id + '"></i>' + esc(names[id]) + "</span>").join("") +
        (h.views.some((v) => v.marks.length) ? '<span><i class="health-mark"></i>Software update</span>' : "") +
        "<span>" + esc(h.baseline) + "</span></div>"
      : "") +
    '<h4 class="health-verdict">' + esc(h.verdict + (h.confidence ? ` (${h.confidence} confidence)` : "")) + "</h4>" +
    [h.note, ...h.shifts].map(note).join("") +
    trend("Temperature-adjusted trend", h.adjusted) +
    trend("Trend as reported", h.raw) +
    note(h.coverage) +
    note(h.earlier_updates) +
    '<div class="health-links">' +
    // The static demo has no API to serve the files.
    (state.mode === "demo" ? "" :
      '<a class="text-action" href="/api/battery-health.csv">Export CSV</a>' +
      '<a class="text-action" href="/api/battery-health.json">Export JSON</a>') +
    '<a class="text-action" href="classic#battery-health">See it in Classic</a></div></section>';
}
function drawHealth() {
  const host = $("health-chart"), h = state?.battery_health;
  if (!host || !h?.views?.length) return;
  const { points, marks, low, high } = healthView(h);
  const W = Math.max(230, host.clientWidth), H = host.clientHeight || 190,
    L = 28, R = 20, T = 18, B = 26, char = 6.1;
  const last = points.length - 1, gap = (W - L - R) / Math.max(1, last);
  const x = (i) => L + i * gap, y = (v) => T + ((high - v) / (high - low)) * (H - T - B);
  let svg = '<svg role="img" aria-label="' + esc("Battery health trend. " + h.baseline + ".") +
    '" viewBox="0 0 ' + W + " " + H + '">';
  const step = high - low <= 12 ? 2 : 5;
  for (let v = Math.ceil(low / step) * step; v <= high; v += step)
    svg += '<line class="chart-gridline" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) +
      '" stroke="#e1e6df"/><text x="' + (L - 7) + '" y="' + (y(v) + 3) + '" text-anchor="end">' + v + "</text>";
  // A version that would run into the one before is left to its tooltip and
  // the list of updates.
  let from = 0;
  for (const [at, version, day] of marks) {
    const half = (version.length * char) / 2, mid = Math.min(Math.max(x(at), half), W - half);
    svg += "<g><title>" + esc("Software " + version + ", " + day) + "</title>" +
      ["health-hit", "health-mark"].map((c) => '<line class="' + c + '" x1="' + x(at) + '" x2="' + x(at) +
        '" y1="' + T + '" y2="' + (H - B) + '"/>').join("") + "</g>";
    if (mid - half < from) continue;
    svg += '<text x="' + mid + '" y="10" text-anchor="middle">' + esc(version) + "</text>";
    from = mid + half + 5;
  }
  for (const [id, column] of healthLines) {
    if (id === "adjusted" && !h.adjusted_name) continue;
    let d = "", open = false, dots = "";
    points.forEach((p, i) => {
      const v = p[column];
      if (v == null) { open = false; return; }
      d += (open ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1);
      // A point with a gap on both sides has no line to show it.
      if (!open && points[i + 1]?.[column] == null)
        dots += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="2"/>';
      open = true;
    });
    svg += '<g class="health-' + id + '"><path d="' + d + '"/>' + dots + "</g>";
  }
  const every = Math.ceil(Math.max(1, last) / 4);
  for (let i = last; i >= 0; i -= every)
    svg += '<text x="' + x(i) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(points[i][0]) + "</text>";
  host.innerHTML = svg + "</svg>";
}
let energyView = "overview", exampleActive = false, eventOrigin = null;
// period stays null until the person picks one; until then the ledger opens on
// the most recent period that has sessions.
// unpriced: list only the sessions without a price, to work through them.
const chargeFilter = { period: null, place: "", from: "", to: "", limit: 10, unpriced: false };
const dollars = value => finite(value) ? "$" + fmt(value, 2) : "Unpriced";
const cost = d => finite(d.rate) && finite(d.kwh_added) ? Math.round((d.rate * d.kwh_added + Number.EPSILON) * 100) / 100 : null;
// Savings vs gas, as in Classic: what a gas car would have paid for the miles a
// charge bought (gas_miles, at that day's gas_price), less the session's cost.
const gasCost = d => finite(d.gas_miles) && finite(d.gas_price) && state?.gas_mpg > 0
  ? Math.round(d.gas_miles / state.gas_mpg * d.gas_price * 100) / 100 : null;
const saved = d => finite(cost(d)) && finite(gasCost(d)) ? Math.round((gasCost(d) - cost(d)) * 100) / 100 : null;
// "Saving vs gas" as a tile; with no price yet it reads "—".
function savingsStat(save) {
  return finite(save)
    ? stat(save < 0 ? "Cost more than gas" : "Saving vs gas", dollars(Math.abs(save)))
    : stat("Saving vs gas", "—");
}
// "AC" and "DC fast" in plain words.
const chargeKind = d => /dc/i.test(d.charge_type || "") ? "DC fast" : /ac/i.test(d.charge_type || "") ? "Level 2" : d.charge_type || "";
const duration = seconds => {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? minutes + " min" : Math.floor(minutes / 60) + " h" + (minutes % 60 ? " " + minutes % 60 + " min" : "");
};
// A session's tiles, one question per row: cost, what you got, the battery,
// speed. Away from home the editable price leads instead of Cost and Price.
function chargeStats(d) {
  const hours = (d.end_ts - d.start_ts) / 3600;
  const battery = finite(d.soc_start) && finite(d.soc_end) ? fmt(d.soc_start) + "% → " + fmt(d.soc_end) + "%" : "—";
  const power = hours > 0 && finite(d.kwh_added) ? withUnit(fmt(d.kwh_added / hours, 1), " kW") : "—";
  const range = stat("Range added", withUnit(fmt(d.gas_miles), " mi"));
  const energy = stat("Energy added", withUnit(fmt(d.kwh_added, 1), " kWh"));
  const speed = stat("Duration", duration(d.end_ts - d.start_ts)) + stat("Average power", power);
  return d.home
    ? stat("Cost", dollars(cost(d))) + savingsStat(saved(d)) + range + energy +
      stat("Battery", battery) + stat("Price per kWh", finite(d.rate) ? "$" + fmt(d.rate, 3) : "Unpriced") + speed
    : savingsStat(saved(d)) + range + energy + stat("Battery", battery) + speed;
}
const chargePlace = d => d.home ? "Home" : d.label || "Unknown location";
const overnight = d => dayKey(d.start_ts) !== dayKey(d.end_ts);

function chargeRow(d) {
  return '<button class="session-row" data-event="' + events.indexOf(d) + '"><span><strong>' +
    esc(chargePlace(d)) + '</strong><small>' + esc(when(d.start_ts)) + (overnight(d) ? ' · Overnight' : '') +
    '</small></span><span><b>' + dollars(cost(d)) + '</b><small>' + fmt(d.kwh_added,1) + ' kWh</small></span></button>';
}

// Prices for charging away from home, entered in the session's detail panel.
// Saving uses the dashboard API that Classic's "? add cost" uses, so both
// dashboards share one price; the demo only pretends to save.
const PRICE_MODE_KEY = "wattson-studio.price-entry";
const MAX_RATE = 10; // $/kWh, the API's limit
let priceDraft = null, // { ts, mode, value } while the editor is open
  priceStatus = null; // { ts, text, error }
// Saved prices this page shows before the published telemetry catches up
// (Studio's data is rebuilt every minute, separately from the API).
const priceEdits = new Map(); // start_ts -> { rate, until }
const priceAnnouncer = document.createElement("p");
priceAnnouncer.className = "visually-hidden";
priceAnnouncer.setAttribute("role", "status");
$("detail").append(priceAnnouncer);

const rateText = rate => "$" + (Math.round(rate * 1000) / 1000).toFixed(Math.round(rate * 1000) % 10 ? 3 : 2);
const canTotal = d => finite(d.kwh_added) && d.kwh_added > 0;
const priceMode = d => canTotal(d) &&
  ((priceDraft?.ts === d.start_ts ? priceDraft.mode : null) ?? readViewerSetting(PRICE_MODE_KEY)) !== "rate" ? "total" : "rate";
function lastPriceHere(d) {
  return events.filter(e => e.kind === "charge" && !e.home && e.start_ts !== d.start_ts &&
    finite(e.rate) && chargePlace(e) === chargePlace(d)).sort((a, b) => b.start_ts - a.start_ts)[0]?.rate;
}
// "$12.40", "12.4", "12,40" or ".5" -> a number; anything else -> NaN.
function parseMoney(text) {
  let t = String(text ?? "").trim().replace(/^\$\s*/, "");
  if (/^\d+,\d{1,4}$/.test(t)) t = t.replace(",", ".");
  t = t.replace(/,(?=\d{3}\b)/g, "");
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}
// The $/kWh a draft works out to, or an error to show.
function draftRate(d, mode, text) {
  if (!String(text ?? "").trim()) return { error: "Enter what you paid, or choose Free." };
  const value = parseMoney(text);
  if (!Number.isFinite(value)) return { error: "Enter an amount like " + (mode === "total" ? "12.40." : "0.48.") };
  const rate = mode === "total" ? Math.round(value / d.kwh_added * 1e5) / 1e5 : value;
  if (rate > MAX_RATE) return { error: mode === "total"
    ? "That works out to more than $10 per kWh. Check the total."
    : "Enter a price between $0 and $10 per kWh." };
  return { rate };
}
function priceHint(d, mode, text) {
  const { rate } = draftRate(d, mode, text);
  if (rate === undefined || !canTotal(d)) return canTotal(d) ? "For " + fmt(d.kwh_added, 1) + " kWh added." : "";
  return mode === "total" ? "Works out to " + rateText(rate) + " per kWh." :
    "Works out to " + dollars(Math.round(rate * d.kwh_added * 100) / 100) + " for " + fmt(d.kwh_added, 1) + " kWh.";
}
function priceSection(d) {
  const priced = finite(d.rate), status = priceStatus?.ts === d.start_ts ? priceStatus : null;
  const statusLine = '<p class="price-status' + (status?.error ? " error" : "") + '" id="price-status">' +
    esc(status?.text || "") + '</p>';
  if (priced && priceDraft?.ts !== d.start_ts) {
    return '<div class="price-panel"><div class="price-summary"><div class="mini-stat"><span>Price</span><b>' +
      (d.rate === 0 ? "Free" : esc(dollars(cost(d)))) + '</b><small>' + (d.rate === 0 ? "$0 per kWh" : esc(rateText(d.rate)) + " per kWh") +
      '</small></div><button type="button" class="sub-button" data-price-edit>Edit price</button></div>' + statusLine + '</div>';
  }
  const mode = priceMode(d);
  const value = priceDraft?.ts === d.start_ts ? priceDraft.value
    : priced ? (mode === "total" ? cost(d).toFixed(2) : String(d.rate)) : "";
  const label = mode === "total" ? "Total paid" : "Price per kWh";
  const suggestion = priced ? undefined : lastPriceHere(d);
  const busy = priceStatus?.ts === d.start_ts && priceStatus.busy ? " disabled" : "";
  return '<form class="price-panel price-form" id="price-form" novalidate><h3>' +
    (priced ? "Edit price" : "What did you pay?") + '</h3>' +
    (priced ? "" : '<p class="charge-note">Add the price to count this session in your charging costs and savings.</p>') +
    (canTotal(d) ? '<div class="energy-switch price-mode" role="group" aria-label="Enter the price as">' +
      [["total", "Total paid"], ["rate", "Per kWh"]].map(([id, text]) =>
        '<button type="button" data-price-mode="' + id + '" aria-pressed="' + (mode === id) + '"' + busy + '>' + text + '</button>').join("") +
      '</div>' : "") +
    '<label class="price-field" for="price-input"><span>' + label + '</span></label>' +
    '<div class="field price-entry"><span aria-hidden="true">$</span><input id="price-input" inputmode="decimal" autocomplete="off" ' +
    'enterkeyhint="done" placeholder="' + (mode === "total" ? "0.00" : "0.000") + '" value="' + esc(value) + '" aria-describedby="price-hint price-status"' + busy + '></div>' +
    '<p class="charge-note price-hint" id="price-hint">' + esc(priceHint(d, mode, value)) + '</p>' +
    (finite(suggestion) ? '<button type="button" class="text-action price-suggest" data-price-use="' + suggestion + '"' + busy + '>Use ' +
      esc(rateText(suggestion)) + ' per kWh, your last price here</button>' : "") +
    '<div class="price-actions"><button type="submit" class="primary"' + busy + '>Save price</button>' +
    '<button type="button" class="sub-button" data-price-free' + busy + '>Free</button>' +
    (priced ? '<button type="button" class="sub-button" data-price-cancel' + busy + '>Cancel</button>' : "") + '</div>' +
    (priced ? '<button type="button" class="text-action price-clear" data-price-clear' + busy + '>Clear price</button>' : "") +
    statusLine + '</form>';
}
// Show a saved price everywhere at once: the panel, history and totals.
function applyPrice(ts, rate) {
  for (const c of state.charges || []) if (c.start_ts === ts) c.rate = rate;
  if (state.mode !== "demo") priceEdits.set(ts, { rate, until: Date.now() + 5 * 60000 });
  render();
  selectedEvent = events.find(e => e.kind === "charge" && e.start_ts === ts) ?? selectedEvent;
}
// Keep saved prices on screen until the published telemetry agrees.
function applyPriceEdits(data) {
  for (const [ts, edit] of priceEdits) {
    const c = data.charges?.find(c => c.start_ts === ts);
    const same = c && (c.rate === edit.rate || (finite(c.rate) && finite(edit.rate) && Math.abs(c.rate - edit.rate) < 1e-6));
    if (!c || same || Date.now() > edit.until) priceEdits.delete(ts);
    else c.rate = edit.rate;
  }
}
async function savePrice(d, rate) {
  const ts = d.start_ts;
  priceStatus = { ts, busy: true, text: rate === null ? "Clearing…" : "Saving…" };
  refreshDetails();
  try {
    if (state.mode === "demo") await new Promise(resolve => setTimeout(resolve, 450));
    else {
      const response = await fetch("/api/charge-cost", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ start_ts: ts, cost_per_kwh: rate === null ? "" : rate }),
        signal: AbortSignal.timeout(30000),
      });
      const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
      if (!data) throw Error("Prices can’t be saved right now. Check the dashboard connection and try again.");
      if (response.status === 401) throw Error("Sign in to the dashboard again, then save the price.");
      if (!response.ok || !data.ok) throw Error(/between 0 and 10|valid price/.test(data.error || "")
        ? "Enter a price between $0 and $10 per kWh." : data.error || "The price wasn’t saved. Try again.");
    }
    priceDraft = null;
    applyPrice(ts, rate);
    const text = rate === null ? "Price cleared. This session is left out of cost totals."
      : (state.mode === "demo" ? "Saved for this preview. " : "Saved. ") + "Your charging costs include it now.";
    priceStatus = { ts, text };
    if (active === "event" && selectedEvent?.start_ts === ts) {
      renderDetails(true);
      $("detail-body").querySelector(rate === null ? "#price-input" : "[data-price-edit]")?.focus({ preventScroll: true });
    }
    priceAnnouncer.textContent = text;
  } catch (error) {
    const text = error.name === "TimeoutError" ? "Saving took too long. Check the dashboard connection and try again." : error.message;
    priceStatus = { ts, text, error: true };
    if (active === "event" && selectedEvent?.start_ts === ts) {
      refreshDetails();
      $("price-input")?.focus({ preventScroll: true });
    }
    priceAnnouncer.textContent = text;
  }
}
$("detail-body").addEventListener("click", e => {
  const d = selectedEvent;
  if (active !== "event" || d?.kind !== "charge" || priceStatus?.busy) return;
  const input = $("price-input");
  const button = e.target.closest("[data-price-edit], [data-price-cancel], [data-price-mode], [data-price-free], [data-price-use], [data-price-clear]");
  if (!button) return;
  if (button.matches("[data-price-edit]")) {
    priceDraft = { ts: d.start_ts, mode: priceMode(d), value: null };
    priceDraft.value = priceDraft.mode === "total" ? cost(d).toFixed(2) : String(d.rate);
    priceStatus = null;
    renderDetails(true);
    $("price-input")?.focus();
    $("price-input")?.select();
  } else if (button.matches("[data-price-cancel]")) {
    priceDraft = null;
    priceStatus = null;
    renderDetails(true);
    $("detail-body").querySelector("[data-price-edit]")?.focus();
  } else if (button.matches("[data-price-mode]")) {
    const mode = button.dataset.priceMode, from = priceMode(d);
    if (mode === from) return;
    // Carry the amount over: a total becomes its $/kWh and back. Switching
    // straight back restores what was typed rather than a rounded figure.
    const typed = input?.value ?? "", previous = priceDraft?.ts === d.start_ts ? priceDraft.switched : null;
    const { rate } = draftRate(d, from, typed);
    const value = previous?.mode === mode && previous.shown === typed ? previous.value
      : rate === undefined ? "" : mode === "total" ? (rate * d.kwh_added).toFixed(2) : String(Math.round(rate * 1000) / 1000);
    priceDraft = { ts: d.start_ts, mode, value, switched: { mode: from, value: typed, shown: value } };
    saveViewerSetting(PRICE_MODE_KEY, mode);
    if (priceStatus?.error) priceStatus = null;
    refreshDetails();
    $("price-input")?.focus({ preventScroll: true });
  } else if (button.matches("[data-price-free]")) savePrice(d, 0);
  else if (button.matches("[data-price-use]")) savePrice(d, Number(button.dataset.priceUse));
  else if (button.matches("[data-price-clear]")) savePrice(d, null);
});
$("detail-body").addEventListener("input", e => {
  const d = selectedEvent;
  if (e.target.id !== "price-input" || !d) return;
  const mode = priceMode(d);
  priceDraft = { ts: d.start_ts, mode, value: e.target.value, switched: priceDraft?.switched };
  $("price-hint").textContent = priceHint(d, mode, e.target.value);
  if (priceStatus?.error) {
    // The reader is fixing it: drop the error until the next save.
    priceStatus = null;
    $("price-status").textContent = "";
    $("price-status").classList.remove("error");
    e.target.removeAttribute("aria-invalid");
  }
});
$("detail-body").addEventListener("submit", e => {
  if (e.target.id !== "price-form") return;
  e.preventDefault();
  const d = selectedEvent;
  if (!d || priceStatus?.busy) return;
  const { rate, error } = draftRate(d, priceMode(d), $("price-input").value);
  if (error) {
    priceStatus = { ts: d.start_ts, text: error, error: true };
    $("price-status").textContent = error;
    $("price-status").classList.add("error");
    $("price-input").setAttribute("aria-invalid", "true");
    $("price-input").focus();
    priceAnnouncer.textContent = error;
    return;
  }
  savePrice(d, rate);
});

function energySwitch() {
  return '<div class="energy-switch" role="group" aria-label="Energy views">' +
    [["overview","Overview"],["ledger","Charging history"]].map(([id,label]) =>
      '<button data-energy="' + id + '" aria-pressed="' + (energyView === id) + '">' + label + '</button>').join("") + '</div>';
}

function chargeLedger() {
  const all = events.filter(d => d.kind === "charge").sort((a,b) => b.start_ts-a.start_ts);
  const today = dayKey(chartNow()), month = today.slice(0,7);
  const last = new Date(month + "-01T12:00:00Z");
  last.setUTCMonth(last.getUTCMonth()-1);
  const lastMonth = last.toISOString().slice(0,7);
  const opening = all.some(d => dayKey(d.start_ts).startsWith(month)) ? "This month"
    : all.some(d => dayKey(d.start_ts).startsWith(lastMonth)) ? "Last month" : "All time";
  const f = { ...chargeFilter, period: chargeFilter.period || opening }, custom = f.period === "Custom dates";
  const invalid = custom && f.from && f.to && f.from > f.to;
  const matches = all.filter(d => {
    if (invalid || (f.place === "@away" && d.home) || (f.place.startsWith("place:") && chargePlace(d) !== f.place.slice(6))) return false;
    const day = dayKey(d.start_ts);
    if (custom) return (!f.from || day >= f.from) && (!f.to || day <= f.to);
    if (f.period === "All time") return true;
    return day.startsWith(f.period === "This month" ? month : lastMonth);
  });
  const options = (items, selected) => items.map(([v,label]) =>
    '<option value="' + esc(v) + '"' + (v === selected ? " selected" : "") + '>' + esc(label) + '</option>').join("");
  const places = [...new Set(all.map(chargePlace))].sort();
  const filters = '<div class="charge-filters"><label>Period<select data-filter="period">' +
    options(["This month","Last month","All time","Custom dates"].map(v=>[v,v]),f.period) +
    '</select></label><label>Location<select data-filter="place">' +
    options([["","All locations"],["@away","Away from home"],...places.map(v=>["place:"+v,v])],f.place) +
    '</select></label>' + (custom ? ["from","to"].map(k=>'<label>' + (k==="from"?"From":"Through") +
    '<input type="date" data-filter="'+k+'" value="'+esc(f[k])+'"></label>').join("") : "") + '</div>';
  if (invalid) return filters + '<p role="status">Choose an end date on or after the start date.</p>';
  // Unpriced sessions outside the period on show, so they can still be found.
  const elsewhere = f.period === "All time" ? 0 : all.filter(d => !finite(cost(d)) &&
    !((f.place === "@away" && d.home) || (f.place.startsWith("place:") && chargePlace(d) !== f.place.slice(6)))).length;
  // A missing rate means unknown cost. A recorded zero is a priced, free session.
  const priced = matches.map(cost).filter(finite), missing = matches.length-priced.length;
  const totalCost = priced.reduce((n,v)=>n+Math.round(v*100),0)/100;
  const energy = matches.every(d=>finite(d.kwh_added)) ? matches.reduce((n,d)=>n+d.kwh_added,0) : null;
  const summary = '<div class="charge-totals">' + stat("Sessions",fmt(matches.length)) + stat("Energy",withUnit(fmt(energy,1), " kWh")) +
    stat(missing ? "Known cost" : "Total cost", priced.length || !matches.length ? dollars(totalCost) : "—") +
    ledgerSavings(matches) + '</div>' +
    unpricedNote(missing, f.unpriced && missing, missing ? 0 : elsewhere);
  // Once every listed session has a price, go back to showing them all.
  if (!missing) chargeFilter.unpriced = false;
  const listed = f.unpriced && missing ? matches.filter(d => !finite(cost(d))) : matches;
  let group = "";
  const visible = listed.slice(0,f.limit);
  const list = visible.map(d=>{
    const label = dates(d.start_ts,{month:"long",year:"numeric"});
    const heading = group === label ? "" : '<h3>'+esc(label)+'</h3>';
    group=label;
    return heading + chargeRow(d);
  }).join("");
  return filters + summary + (list || '<p class="empty">No charging sessions match these filters.</p>') +
    (listed.length ? '<div class="charge-more"><small>' + visible.length + ' of ' + listed.length + ' shown</small>' +
    (visible.length < listed.length ? '<button class="sub-button" data-more>Show next ' + Math.min(10,listed.length-visible.length) + '</button>' : "") + '</div>' : "");
}
function ledgerSavings(matches) {
  const counted = matches.filter(d => finite(saved(d)));
  if (!counted.length) return "";
  return savingsStat(counted.reduce((n, d) => n + Math.round(saved(d) * 100), 0) / 100);
}
function unpricedNote(missing, showing, elsewhere = 0) {
  if (!missing && elsewhere) {
    const sessions = elsewhere + " unpriced " + (elsewhere === 1 ? "session" : "sessions");
    return '<p class="charge-note unpriced-note">Every session here has a price. ' + sessions + ' in other months. ' +
      '<button type="button" class="text-action" data-unpriced="all" aria-label="Show the ' + sessions + ' from all time">Show ' +
      (elsewhere === 1 ? "it" : "them") + '</button></p>';
  }
  if (!missing) return "";
  const sessions = missing + " unpriced " + (missing === 1 ? "session" : "sessions");
  return '<p class="charge-note unpriced-note">' + (showing
    ? "Showing " + (missing === 1 ? "the " : "all ") + sessions + '. <button type="button" class="text-action" data-unpriced="off">Show all sessions</button>'
    : sessions + ' excluded from cost and savings. <button type="button" class="text-action" data-unpriced="on" aria-label="Show the ' + sessions + '">Show ' + (missing === 1 ? "it" : "them") + '</button>') + '</p>';
}

function currentCharge(s) {
  const sample = state?.mode === "demo" && exampleActive;
  const session = sample ? state.example_charge : state?.active_charge;
  let html = "";
  if (session || s.charger_state === "charging_active") {
    const c = session || {};
    html = '<section class="current-charge"><strong>' + (sample ? "Example charging session" : "Charging now") +
      '</strong><div class="two-stats">' + stat("Battery",withUnit(fmt(c.soc ?? s.soc,1), "%")) +
      stat("Power",finite(c.kw) ? fmt(c.kw,1)+" kW" : "Pending reading") + '</div>' +
      (finite(c.target) ? '<p>Target ' + withUnit(fmt(c.target), '%') +
        (c.end ? ' · Estimated finish '+esc(c.end) : finite(c.minutes) ? ' · About '+fmt(c.minutes)+' min remaining' : '') + '</p>' : '') + '</section>';
  }
  return html + (state?.mode === "demo" ? '<button class="text-action example-charge" data-example>' +
    (sample ? "Close charging example" : "Preview active charge") + '</button>' : "");
}

function detailBackLabel() {
  if (active === "event") {
    if (eventOrigin.panel === "history") return "Back to " + dayTitle(selectedDay);
    return energyView === "ledger" ? "Back to charging history" : "Back to Energy & range";
  }
  return active === "history" && historyView === "day" ? "Back to all activity" : "";
}

function renderDetails(quiet = false) {
  const body = $("detail-body"),
    s = state?.snapshot || {},
    wheel = corners[active] ? active : null;
  const calendarFocus = document.activeElement?.closest("#activity-calendar, #activity-date")
    ? document.activeElement.id : null;
  const key = wheel ? "tires" : active;
  const backLabel = detailBackLabel();
  $("detail-back").hidden = !backLabel;
  $("detail-brand").hidden = Boolean(backLabel);
  $("detail-back-label").textContent = backLabel;
  $("detail-title").textContent =
    key === "event" ? eventName(selectedEvent) : titles[key] || "Vehicle";
  body.replaceChildren();
  body.className = quiet ? "" : "reveal";
  if (!quiet) delete chartInspect["detail-chart"];
  if (key === "nav") {
    navigation(body, state);
    return;
  }
  if (key === "connection") {
    const desc =
      state?.mode === "demo"
        ? "This demo uses 30 days of fictional driving and charging. Destination sends are simulated here."
        : state?.mode === "live"
          ? "Telemetry comes from your Wattson tracker and refreshes after each poll. Navigation uses the vehicle’s linked Rivian session."
          : "The tracker feed could not be loaded.";
    body.innerHTML =
      "<p>" +
      desc +
      "</p><h3>Latest vehicle reading</h3><p>" +
      when(s.ts) +
      "</p><h3>Latest tire reading</h3><p>" +
      when(state?.tire_ts) +
      '</p><h3>Wattson Classic</h3><p>The original dashboard, with every chart and table on one page.</p>' +
      '<p><a class="text-action" href="classic">Open Wattson Classic</a></p>';
  } else if (key === "battery") {
    const demoNote = state?.mode === "demo" ? '<p class="charge-note">Demo · fictional driving and charging</p>' : "";
    if (energyView === "ledger") {
      body.innerHTML = energySwitch() + demoNote + chargeLedger();
      return;
    }
    body.innerHTML = energySwitch() + currentCharge(s) +
      '<div class="measure">' +
      fmt(s.range_mi) +
      ' <small>mi remaining</small></div><div class="detail-block two-stats">' +
      stat("Battery level", withUnit(fmt(s.soc, 1), "%")) +
      stat("Driving efficiency", withUnit(fmt(state?.efficiency, 2), " mi/kWh")) +
      '</div><h3>Charge over 24 hours</h3><div class="chart" id="detail-chart"></div><p id="detail-chart-caption" class="chart-caption"></p><div class="last-charge-title"><h3>Last charge</h3><button class="text-action" data-energy="ledger">View all charges</button></div>' +
      (state?.charges?.length
        ? chargeRow(events.find(e => e.kind === "charge"))
        : "<p>No charging sessions recorded.</p>");
    if (state?.drain) {
      const d = state.drain;
      body.insertAdjacentHTML(
        "beforeend",
        '<h3>Last measured parked drain</h3><div class="two-stats">' +
          stat("Average draw", withUnit(fmt(d.watts_avg), " W")) +
          stat("Energy lost", withUnit(fmt(d.kwh_lost, 2), " kWh")) +
          '</div><small class="footnote">' +
          esc(when(d.wake_ts)) +
          " · " +
          fmt(d.hours, 1) +
          " hours parked</small>",
      );
    }
    if (state?.battery_health?.views) {
      body.insertAdjacentHTML("beforeend", healthSection(state.battery_health));
      drawHealth();
    }
    plot($("detail-chart"), 1, $("detail-chart-caption"));
  } else if (key === "tires") {
    body.innerHTML =
      '<div class="wheel-grid">' +
      Object.entries(corners)
        .map(([k, name]) => {
          const level = state?.flags?.[k],
            pressure = state?.tires?.[k];
          return (
            '<button class="wheel-cell" data-wheel="' +
            k +
            '" aria-pressed="' +
            String(wheel === k) +
            '"><span>' +
            name +
            "</span><b>" +
            fmt(pressure, 1) +
            ' <small style="display:inline">PSI</small></b><small>' +
            (!finite(pressure)
              ? "No reading"
              : level >= 2
                ? "Alert"
                : level === 1
                  ? "Check pressure"
                  : level === 0
                    ? "Within threshold"
                    : "Recorded pressure") +
            "</small></button>"
          );
        })
        .join("") +
      "</div><h3>Pressure reading</h3><p>" +
      esc(when(state?.tire_ts)) +
      (state?.tire_ts ? ' · <span data-age="' + state.tire_ts + '">' + esc(age(state.tire_ts)) + "</span>" : "") +
      "</p>";
  } else if (key === "history") {
    body.classList.add("activity-dialog");
    $("detail-title").textContent = historyView === "list" ? "All activity" : "Daily activity";
    body.innerHTML = historyView === "list" ? activityList() : dayActivity(selectedDay);
    if (activityMonth && historyView === "day") renderActivityCalendar();
    if (calendarFocus) $(calendarFocus)?.focus({ preventScroll: true });
  } else if (key === "event") {
    const d = selectedEvent;
    body.innerHTML =
      "<p>" +
      when(d.start_ts) +
      " – " +
      (overnight(d) ? when(d.end_ts) + " · Overnight" : clock(d.end_ts)) +
      (d.kind === "charge" && chargeKind(d) ? " · " + esc(chargeKind(d)) : "") +
      // Away from home the price leads, editable; home uses the home rate.
      '</p>' + (d.kind === "charge" && !d.home ? priceSection(d) : "") +
      '<div class="two-stats detail-block">' +
      (d.kind === "drive"
        ? stat("Distance", withUnit(fmt(d.miles, 1), " mi")) +
          stat("Duration", (d.bracketed ? "≤ " : "") + fmt((d.end_ts - d.start_ts) / 60) + " min") +
          stat("Energy used", withUnit(fmt(d.kwh_used, 1), " kWh")) +
          stat("Efficiency", d.wh_per_mi > 0 ? withUnit(fmt(1000/d.wh_per_mi,2), " mi/kWh") : "—") +
          (finite(d.avg_mph) ? stat("Average speed", withUnit(fmt(d.avg_mph), " mph")) : "") +
          (finite(d.temp_f) ? stat("Temperature", withUnit(fmt(d.temp_f), " °F")) : "")
        : chargeStats(d)) +
      "</div>";
    if (d.kind === "drive") {
      const day = days.get(d.day || dayKey(d.start_ts));
      body.innerHTML += '<h3>Route</h3><p>' + esc(d.start_label || "Unknown departure") +
        ' → ' + esc(d.end_label || "Unknown arrival") + '</p>' +
        (day && d.trace?.length > 1 ? routeMap(day,d)
          : day && !state.maps?.[day.key] && d.start_ts < chartNow() - 30 * 86400
            ? "<p>Route maps are kept for the last 30 days.</p>" : "<p>No driving points recorded.</p>");
    }
  }
  applyIcons(body);
}
function openDetail(key, returning = false) {
  if (key === "battery" && !returning) energyView = "overview";
  if (key === "event" && !priceStatus?.busy) priceDraft = priceStatus = null;
  activityMonth = null;
  const dialog = $("detail");
  active = key;
  dialog.scrollTop = 0;
  if (!dialog.open) dialog.showModal();
  renderDetails();
  const mapped = corners[key] ? "tires" : key === "event" ? eventOrigin.panel : key;
  document
    .querySelectorAll(".rail-btn")
    .forEach((el) =>
      el.classList.toggle("current", el.dataset.action === mapped),
    );
  if (corners[key] || ["battery", "nav", "history"].includes(key))
    scene?.view(key);
}
function home() {
  if ($("detail").open) $("detail").close();
  resetView();
  window.scrollTo({ top: 0, behavior: motion.matches ? "instant" : "smooth" });
}
$("close").onclick = () => $("detail").close();
$("detail-back").onclick = () => {
  const dialog = $("detail"), body = $("detail-body");
  if (active === "event") {
    const { panel, scrollTop, month } = eventOrigin;
    openDetail(panel, true);
    if (month) {
      activityMonth = month;
      renderActivityCalendar();
    }
    // Telemetry can rebuild the event array while a detail stays open.
    const index = events.findIndex(event => event.kind === selectedEvent.kind && event.start_ts === selectedEvent.start_ts);
    const row = body.querySelector(`[data-event="${index}"]`);
    // A session just priced leaves the unpriced list: go on to the next one.
    const fallback = panel === "history" ? $("activity-date")
      : (chargeFilter.unpriced && body.querySelector(".session-row")) || body.querySelector('[data-energy][aria-pressed="true"]');
    dialog.scrollTop = scrollTop;
    (row ?? fallback)?.focus({ preventScroll: true });
    eventOrigin = null;
    return;
  }
  if (active === "history" && historyView === "day") {
    const position = activityListPosition;
    activityListPosition = null;
    activityMonth = null;
    historyView = "list";
    renderDetails();
    const row = body.querySelector(`[data-day="${position?.day ?? selectedDay}"]`);
    dialog.scrollTop = position?.scrollTop ?? 0;
    (row ?? body.querySelector('[data-range][aria-pressed="true"]'))?.focus({ preventScroll: Boolean(position) });
  }
};
$("detail").onclose = () => {
  active = null;
  activityMonth = null;
  activityListPosition = null;
  eventOrigin = null;
  resetView();
  document
    .querySelectorAll(".rail-btn")
    .forEach((el) =>
      el.classList.toggle("current", el.dataset.action === "home"),
    );
};
$("detail").addEventListener("cancel", (e) => {
  if (!activityMonth) return;
  e.preventDefault();
  activityMonth = null;
  renderActivityCalendar();
  $("activity-date").focus();
});
$("detail").onclick = (e) => {
  if (e.target === $("detail")) {
    const r = $("detail").getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      $("detail").close();
  }
};
$("detail-body").addEventListener("change", e => {
  const key = e.target.dataset.filter;
  if (!key) return;
  chargeFilter[key] = e.target.value;
  chargeFilter.limit = 10;
  renderDetails();
  $("detail-body").querySelector('[data-filter="'+key+'"]').focus();
});
$("detail-body").addEventListener("keydown", (e) => {
  const day = e.target.closest("#activity-calendar [data-day]");
  const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (!day || !offset) return;
  e.preventDefault();
  const target = shiftKey(day.dataset.day, offset);
  if (!$("calendar-day-" + target) && monthStart(target) !== activityMonth) {
    // Step into the neighbouring month when it can be shown.
    const step = target < activityMonth ? "prev" : "next";
    if ($("calendar-month-" + step)?.disabled) return;
    const shown = activityMonth;
    activityMonth = monthStart(target);
    renderActivityCalendar();
    if (!$("calendar-day-" + target) || $("calendar-day-" + target).disabled) {
      // That day has no data to show; stay on the current month.
      activityMonth = shown;
      renderActivityCalendar();
      $("calendar-day-" + day.dataset.day)?.focus();
      return;
    }
  }
  const next = $("calendar-day-" + target);
  if (next && !next.disabled) next.focus();
});
document.addEventListener("click", (e) => {
  const health = e.target.closest("[data-health]");
  if (health) {
    healthRange = health.dataset.health;
    for (const el of health.parentElement.children)
      el.setAttribute("aria-pressed", String(el === health));
    drawHealth();
    return;
  }
  const energy = e.target.closest("[data-energy]");
  if (energy) {
    energyView = energy.dataset.energy;
    renderDetails();
    $("detail-body").querySelector('[data-energy="'+energyView+'"]').focus();
    return;
  }
  if (e.target.closest("[data-more]")) {
    const previous = chargeFilter.limit;
    chargeFilter.limit += 10;
    renderDetails();
    $("detail-body").querySelectorAll(".session-row")[previous]?.focus();
    return;
  }
  const unpriced = e.target.closest("[data-unpriced]");
  if (unpriced) {
    chargeFilter.unpriced = unpriced.dataset.unpriced !== "off";
    if (unpriced.dataset.unpriced === "all") Object.assign(chargeFilter, { period: "All time", from: "", to: "" });
    chargeFilter.limit = 10;
    renderDetails();
    $("detail-body").querySelector("[data-unpriced]")?.focus();
    return;
  }
  if (e.target.closest("[data-example]")) { exampleActive = !exampleActive; renderDetails(); $("detail-body").querySelector("[data-example]").focus(); return; }
  const wheel = e.target.closest("[data-wheel]");
  if (wheel) {
    openDetail(wheel.dataset.wheel);
    $("detail-body")
      .querySelector('[data-wheel="' + wheel.dataset.wheel + '"]')
      ?.focus();
    return;
  }
  const range = e.target.closest("[data-range]");
  if (range) {
    historyRange = range.dataset.range === "all" ? "all" : Number(range.dataset.range);
    renderDetails();
    $("detail-body").querySelector('[data-range="' + range.dataset.range + '"]')?.focus();
    return;
  }
  if (e.target.closest("#activity-date")) {
    activityMonth = activityMonth ? null : monthStart(selectedDay);
    renderActivityCalendar();
    if (activityMonth) $("calendar-day-" + selectedDay)?.focus({ preventScroll: true });
    return;
  }
  const monthStep = e.target.closest("[data-month-step]");
  if (monthStep) {
    activityMonth = shiftMonth(activityMonth, Number(monthStep.dataset.monthStep));
    renderActivityCalendar();
    const sameControl = $(monthStep.id);
    (sameControl.disabled ? $("activity-month-label") : sameControl).focus({ preventScroll: true });
    return;
  }
  const step = e.target.closest("[data-day-step]");
  if (step) {
    selectedDay = shiftKey(selectedDay, Number(step.dataset.dayStep));
    if (activityMonth) activityMonth = monthStart(selectedDay);
    renderDetails();
    $("detail-body").querySelector('[data-day-step="' + step.dataset.dayStep + '"]:not([disabled])')?.focus();
    return;
  }
  const day = e.target.closest("[data-day]");
  if (day) {
    if (active === "history" && historyView === "list") {
      activityListPosition = { day: day.dataset.day, scrollTop: $("detail").scrollTop };
    }
    selectedDay = day.dataset.day;
    historyView = "day";
    const fromCalendar = day.closest("#activity-calendar");
    openDetail("history");
    $(fromCalendar ? "activity-date" : "detail-back").focus({ preventScroll: true });
    return;
  }
  const row = e.target.closest("[data-event]");
  if (row) {
    selectedEvent = events[Number(row.dataset.event)];
    if (!selectedEvent) return;
    eventOrigin = { panel: active, scrollTop: $("detail").scrollTop, month: activityMonth };
    openDetail("event");
    $("detail-back").focus({ preventScroll: true });
    return;
  }
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (action === "home") home();
  else if (action) {
    if (action === "history") historyView = "list";
    openDetail(action);
  }
});

// The vehicle model on show (models.js): the one picked in this browser, else
// the car's own model from the telemetry (remembered for the next visit so the
// page opens on it), else the R2.
const MODEL_KEY = "wattson-studio.model";
const CAR_MODEL_KEY = "wattson-studio.car-model";
function pickedModel() {
  const id = readViewerSetting(MODEL_KEY);
  return id && modelById(id).id === id ? modelById(id) : null;
}
let vehicleModel = pickedModel() ?? modelById(readViewerSetting(CAR_MODEL_KEY));
const modelMenu = $("model-menu");
const modelOptions = $("model-options");
for (const m of MODELS) {
  const b = document.createElement("button");
  b.type = "button";
  b.setAttribute("role", "radio");
  b.dataset.model = m.id;
  b.innerHTML = "<span></span>";
  b.firstChild.textContent = m.name;
  if (m.available) {
    b.onclick = () => chooseModel(m);
    // Start building the car in the background when it is about to be picked.
    b.onpointerenter = b.onfocus = () => prepareModel(m);
  } else {
    b.setAttribute("aria-disabled", "true");
    b.insertAdjacentHTML("beforeend", "<small>Coming soon</small>");
  }
  modelOptions.append(b);
}
function prepareModel(m) {
  if (realModel) import(VEHICLE_JS).then((v) => v.prepareCar(m.id)).catch(() => {});
}
// The viewer module, once the model's car is built (in the background where
// the browser allows) and kept, so opening it does not hold up the page.
const viewerFor = (m) => import(VEHICLE_JS).then((v) => v.prepareCar(m.id).then(() => v));
function showModel() {
  const { name, title } = vehicleModel;
  $("model-title").textContent = title;
  $("model-name").textContent = name;
  $("model-label").textContent = name;
  $("model").setAttribute("aria-label", `Vehicle model: ${name}`);
  document.querySelector(".stage").setAttribute("aria-label", `Interactive ${name} vehicle`);
  for (const b of modelOptions.children) {
    const on = b.dataset.model === vehicleModel.id;
    b.setAttribute("aria-checked", on);
    b.tabIndex = on ? 0 : -1;
  }
}
showModel();
function modelMenuOpen(open) {
  if (open) {
    paintMenuOpen(false);
    styleMenuOpen(false);
  }
  modelMenu.hidden = !open;
  fitMenu(modelMenu);
  $("model").setAttribute("aria-expanded", open);
  // Fetch the models while the menu is open, so a switch starts at once.
  if (open && realModel) {
    import(VEHICLE_JS).catch(() => {});
    for (const m of MODELS) if (m.available) m.load().catch(() => {});
  }
  if (open) modelOptions.querySelector('[aria-checked="true"]')?.focus();
}
function chooseModel(m) {
  saveViewerSetting(MODEL_KEY, m.id);
  modelMenuOpen(false);
  $("model").focus();
  switchModel(m);
}
$("model").onclick = () => modelMenuOpen(modelMenu.hidden);
modelMenu.onkeydown = (e) => {
  if (e.key === "Escape") {
    modelMenuOpen(false);
    $("model").focus();
    return;
  }
  if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(e.key)) {
    e.preventDefault();
    const items = [...modelOptions.children];
    const i = items.indexOf(e.target);
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    items[(i + step + items.length) % items.length].focus();
  }
};
// Show another model. Once the 3D view is showing, the new car blurs in at
// the same camera angle, height and zoom (swapViewer). Before that (or with the
// photo instead of 3D) the viewer starts again from the new model's line
// drawing at the opening angle. The paint picked in this browser carries over
// when the model offers it; otherwise the model shows its default paint.
function switchModel(m) {
  if (!m?.available || m === vehicleModel) return;
  vehicleModel = m;
  paint = paintById(m.id, readViewerSetting(PAINT_KEY));
  buildPaintOptions();
  showPaint();
  showModel();
  if (scene && realModel) {
    swapViewer();
    return;
  }
  cameraView = 0;
  $("angle-label").textContent = views[0][1];
  startViewer();
}
// Show the telemetry's car model unless the person picked one here.
function useCarModel(name) {
  const car = modelFromName(name);
  if (car) saveViewerSetting(CAR_MODEL_KEY, car.id);
  else removeViewerSetting(CAR_MODEL_KEY);
  if (!pickedModel()) switchModel(car?.available ? car : DEFAULT_MODEL);
}
// Hotspots over the model's photo, for browsers without WebGL.
const photoHotspots = () => Object.fromEntries(
  Object.entries(vehicleModel.photoHotspots).map(([id, p]) => [id, { ...p, visible: true }]),
);
const pins = {};
for (const [id, label] of Object.entries({
  battery: "Battery & range",
  nav: "Send destination",
  history: "Drive history",
  ...corners,
})) {
  const pin = document.createElement("button");
  pin.className = "pin";
  pin.dataset.part = id;
  pin.hidden = true;
  pin.setAttribute("aria-label", label);
  const span = document.createElement("span");
  span.textContent = label;
  pin.append(span);
  pin.onclick = (e) => {
    e.stopPropagation();
    if (id === "history") historyView = "list";
    openDetail(id);
  };
  $("hotspots").append(pin);
  pins[id] = pin;
}
function project(points) {
  for (const [id, pin] of Object.entries(pins)) {
    const p = points[id];
    pin.hidden = !p?.visible;
    if (p?.visible) {
      pin.style.left = p.x * 100 + "%";
      pin.style.top = p.y * 100 + "%";
    }
  }
}
function resetView() {
  cameraView = 0;
  $("angle-label").textContent = views[0][1];
  scene?.reset();
}
const poster = $("poster");
let traceStarted = performance.now(), revealTimer;
// Time the reveal from when the line drawing appears.
poster.addEventListener("load", () => { traceStarted = performance.now(); });
function showDrawing() {
  const src = vehicleModel.drawing + "?v=light";
  if (poster.getAttribute("src") !== src) poster.src = src;
  poster.alt = `Line drawing of the ${vehicleModel.title} while the 3D view loads`;
}
function revealVehicle() {
  realModel = true;
  $("viewport").dataset.renderer = "webgl";
  document.querySelector(".view-tools").hidden = false;
  if (motion.matches) cueTelemetry();
  else {
    if (!active) scene?.revealPaint();
    setTimeout(cueTelemetry, 160);
  }
}
function flat() {
  clearTimeout(revealTimer);
  realModel = false;
  applyDashboardTheme("studio");
  poster.src = vehicleModel.photo;
  poster.alt = vehicleModel.photoAlt;
  const viewport = $("viewport");
  viewport.dataset.renderer = "photo";
  viewport.setAttribute("aria-label", "Vehicle photo and detail hotspots");
  project(photoHotspots());
  document.querySelector(".view-tools").hidden = true;
  cueTelemetry();
}
project(photoHotspots());
// Load the 3D viewer for the model on show, replacing the one already showing.
let viewerRun = 0;
function startViewer() {
  const run = ++viewerRun,
    viewport = $("viewport"),
    old = scene,
    showing = viewport.dataset.renderer === "webgl";
  clearTimeout(revealTimer);
  scene = null;
  realModel = false;
  if (viewport.dataset.renderer !== "photo") {
    delete viewport.dataset.renderer;
    showDrawing();
  }
  const replace = () => {
    old?.destroy();
    if (run === viewerRun) loadViewer(run);
  };
  // Let the current car fade out before its viewer is removed.
  if (showing && !motion.matches) setTimeout(replace, 480);
  else replace();
}
const VEHICLE_JS = "./vehicle.js?v=wattson-0.12.1";
// Swap the car in place, at the same pose: the car on show eases out of
// focus and holds there while the new model's viewer is built under it; the
// new car then takes its place still blurred and eases into focus. Hotspots
// fade out for the change and come back on the new car. Reduced motion swaps
// the cars directly.
const BLUR_OUT_MS = 170,
  FOCUS_MS = 410;
function swapViewer() {
  const run = ++viewerRun,
    old = scene,
    leaving = $("scene").querySelector("canvas"),
    hotspots = $("hotspots"),
    still = motion.matches;
  const pose = old.pose();
  leaving?.classList.add("leaving");
  hotspots.classList.add("switching");
  if (!still) leaving?.classList.add("blurring");
  const finish = () => {
    old.destroy();
    if (run === viewerRun) hotspots.classList.remove("switching");
  };
  const fail = () => {
    old.destroy();
    if (run !== viewerRun) return;
    hotspots.classList.remove("switching");
    flat();
  };
  const ready = () => {
    if (still) return finish();
    const arriving = $("scene").querySelector("canvas");
    arriving.classList.add("arriving");
    // Start on a fresh frame: the build can hold the clock of the frame it
    // ran in, which would make the change jump.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        leaving?.classList.add("gone");
        arriving.classList.add("focusing");
        arriving.classList.remove("arriving");
        setTimeout(() => {
          arriving.classList.remove("focusing");
          finish();
        }, FOCUS_MS);
      }),
    );
  };
  Promise.all([viewerFor(vehicleModel), vehicleModel.load(), new Promise((r) => setTimeout(r, still ? 0 : BLUR_OUT_MS))])
    .then(([{ initVehicle }, { default: model }]) => {
      if (run !== viewerRun) {
        old.destroy();
        return;
      }
      scene = initVehicle($("scene"), model, {
        ...viewerHandlers(run),
        onError: fail,
        pose,
        onReady: ready,
      });
    })
    .catch(fail);
}
function viewerHandlers(run) {
  return {
    onSelect: (id) => {
      if (id === "history") historyView = "list";
      if (id in pins) openDetail(id);
    },
    onProject: project,
    onError: () => {
      if (run === viewerRun) flat();
    },
    paint,
    style: renderStyle,
  };
}
function loadViewer(run) {
  Promise.all([viewerFor(vehicleModel), vehicleModel.load()])
  .then(([{ initVehicle }, { default: model }]) => {
    if (run !== viewerRun) return;
    scene = initVehicle($("scene"), model, {
      ...viewerHandlers(run),
      onReady: () => {
        if (run !== viewerRun) return;
        const hold = motion.matches || active ? 0 : Math.max(0, 520 - (performance.now() - traceStarted));
        if (hold) revealTimer = setTimeout(revealVehicle, hold);
        else revealVehicle();
      },
    });
  })
  .catch(() => {
    if (run === viewerRun) flat();
  });
}
startViewer();
// Viewer preferences are remembered in this browser.
const PAINT_KEY = "wattson-studio.paint";
const PAINT_TRANSITION_KEY = "wattson-studio.paint-transition";
const STYLE_KEY = "wattson-studio.render-style";
function readViewerSetting(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function saveViewerSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}
function removeViewerSetting(key) {
  try {
    localStorage.removeItem(key);
  } catch {}
}
const themeColor = document.querySelector('meta[name="theme-color"]');
function applyDashboardTheme(style) {
  const page = document.documentElement;
  page.dataset.theme = style;
  themeColor.content = getComputedStyle(page).backgroundColor;
}
const RENDER_STYLES = [
  { id: "studio", name: "3D Studio" },
  { id: "cel", name: "Cel Shade" },
  { id: "neon", name: "Neon Wireframe" },
];
const savedStyle = readViewerSetting(STYLE_KEY);
let renderStyle = RENDER_STYLES.some((s) => s.id === savedStyle) ? savedStyle : "studio";
applyDashboardTheme(renderStyle);
let paint = paintById(vehicleModel.id, readViewerSetting(PAINT_KEY));
let paintTransition = readViewerSetting(PAINT_TRANSITION_KEY) === "spin" ? "spin" : "swipe";
const paintMenu = $("paint-menu");
const paintColours = $("paint-colours");
for (const option of paintMenu.querySelectorAll('input[name="paint-transition"]')) {
  option.checked = option.value === paintTransition;
  option.onchange = () => {
    paintTransition = option.value;
    saveViewerSetting(PAINT_TRANSITION_KEY, paintTransition);
  };
}
// The paint options follow the model on show.
function buildPaintOptions() {
  paintColours.replaceChildren();
  for (const p of PAINTS[vehicleModel.id]) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.paint = p.id;
    b.innerHTML = '<span class="paint-dot"></span><span></span>';
    b.firstChild.style.background = p.swatch;
    b.lastChild.textContent = p.name;
    b.onclick = () => choosePaint(p);
    paintColours.append(b);
  }
}
buildPaintOptions();
function showPaint() {
  $("paint-dot").style.background = paint.swatch;
  $("paint-label").textContent = paint.name;
  $("paint").setAttribute("aria-label", `Paint colour: ${paint.name}`);
  for (const b of paintColours.children) {
    const on = b.dataset.paint === paint.id;
    b.setAttribute("aria-checked", on);
    b.tabIndex = on ? 0 : -1;
  }
}
// Keep an open viewer menu inside the vehicle card, which clips anything
// beyond its edge. A colour list too tall for one column goes into two;
// a menu that still does not fit scrolls.
function fitMenu(menu) {
  menu.classList.remove("paired", "scrolls");
  menu.style.maxHeight = "";
  if (menu.hidden) return;
  const room = menu.getBoundingClientRect().bottom - menu.closest(".stage").getBoundingClientRect().top - 10;
  if (menu.scrollHeight > room && menu.querySelector(".paint-colours")) menu.classList.add("paired");
  if (menu.scrollHeight > room) {
    menu.classList.add("scrolls");
    menu.style.maxHeight = `${Math.max(120, room)}px`;
    menu.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }
}
addEventListener("resize", () => [modelMenu, paintMenu, styleMenu].forEach(fitMenu));
function paintMenuOpen(open) {
  if (open) {
    styleMenuOpen(false);
    modelMenuOpen(false);
  }
  paintMenu.hidden = !open;
  fitMenu(paintMenu);
  $("paint").setAttribute("aria-expanded", open);
  if (open) paintColours.querySelector('[aria-checked="true"]')?.focus();
}
function choosePaint(p) {
  paint = p;
  scene?.setPaint(p, paintTransition);
  saveViewerSetting(PAINT_KEY, p.id);
  showPaint();
  paintMenuOpen(false);
  $("paint").focus();
}
showPaint();
$("paint").onclick = () => paintMenuOpen(paintMenu.hidden);
paintMenu.onkeydown = (e) => {
  if (e.key === "Escape") {
    paintMenuOpen(false);
    $("paint").focus();
    return;
  }
  if (paintColours.contains(e.target) && ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(e.key)) {
    e.preventDefault();
    const items = [...paintColours.children];
    const i = items.indexOf(e.target);
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    items[(i + step + items.length) % items.length].focus();
  }
};
document.addEventListener("pointerdown", (e) => {
  if (!modelMenu.hidden && !e.target.closest(".model-picker"))
    modelMenuOpen(false);
  if (!paintMenu.hidden && !e.target.closest(".paint-picker"))
    paintMenuOpen(false);
  if (!styleMenu.hidden && !e.target.closest(".style-picker"))
    styleMenuOpen(false);
});
const styleMenu = $("style-menu");
const styleOptions = $("style-options");
for (const s of RENDER_STYLES) {
  const b = document.createElement("button");
  b.type = "button";
  b.setAttribute("role", "radio");
  b.dataset.style = s.id;
  b.innerHTML = '<span class="style-dot"></span><span></span>';
  b.firstChild.dataset.style = s.id;
  b.lastChild.textContent = s.name;
  b.onclick = () => chooseStyle(s.id);
  styleOptions.append(b);
}
function showStyle() {
  const current = RENDER_STYLES.find((s) => s.id === renderStyle);
  $("style-dot").dataset.style = renderStyle;
  $("style-label").textContent = current.name;
  $("render-style").setAttribute("aria-label", `Vehicle render style: ${current.name}`);
  for (const b of styleOptions.children) {
    const on = b.dataset.style === renderStyle;
    b.setAttribute("aria-checked", on);
    b.tabIndex = on ? 0 : -1;
  }
}
function styleMenuOpen(open) {
  if (open) {
    paintMenuOpen(false);
    modelMenuOpen(false);
  }
  styleMenu.hidden = !open;
  fitMenu(styleMenu);
  $("render-style").setAttribute("aria-expanded", open);
  if (open) styleOptions.querySelector('[aria-checked="true"]')?.focus();
}
function chooseStyle(id) {
  renderStyle = id;
  scene?.setStyle(id);
  applyDashboardTheme(id);
  saveViewerSetting(STYLE_KEY, id);
  showStyle();
  showAppearance();
  styleMenuOpen(false);
  $("render-style").focus();
}
showStyle();
// Light or dark for Studio and Cel (Neon is always dark). Auto follows the
// device; index.html sets the first appearance before the page paints.
const APPEARANCE_KEY = "wattson-studio.appearance";
const darkDevice = matchMedia("(prefers-color-scheme: dark)");
let appearance = ["light", "dark"].includes(readViewerSetting(APPEARANCE_KEY))
  ? readViewerSetting(APPEARANCE_KEY)
  : "auto";
function applyAppearance() {
  const dark = appearance === "dark" || (appearance === "auto" && darkDevice.matches);
  document.documentElement.dataset.appearance = dark ? "dark" : "light";
  applyDashboardTheme(renderStyle);
}
function showAppearance() {
  const neon = renderStyle === "neon";
  for (const input of document.querySelectorAll('input[name="appearance"]')) {
    input.checked = neon ? input.value === "dark" : input.value === appearance;
    input.disabled = neon;
  }
  $("appearance-note").hidden = !neon;
}
for (const input of document.querySelectorAll('input[name="appearance"]')) {
  input.onchange = () => {
    appearance = input.value;
    if (appearance === "auto") removeViewerSetting(APPEARANCE_KEY);
    else saveViewerSetting(APPEARANCE_KEY, appearance);
    applyAppearance();
  };
}
darkDevice.addEventListener("change", () => {
  if (appearance === "auto") applyAppearance();
});
applyAppearance();
showAppearance();
$("render-style").onclick = () => styleMenuOpen(styleMenu.hidden);
styleMenu.onkeydown = (e) => {
  if (e.key === "Escape") {
    styleMenuOpen(false);
    $("render-style").focus();
    return;
  }
  if (styleOptions.contains(e.target) && ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(e.key)) {
    e.preventDefault();
    const items = [...styleOptions.children];
    const i = items.indexOf(e.target);
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    items[(i + step + items.length) % items.length].focus();
  }
};
$("angle").onclick = () => {
  cameraView = (cameraView + 1) % views.length;
  scene?.view(views[cameraView][0]);
  $("angle-label").textContent = views[cameraView][1];
};
$("reset").onclick = resetView;
$("zoom-in").onclick = () => scene?.zoom(1);
$("zoom-out").onclick = () => scene?.zoom(-1);
$("viewport").onkeydown = (e) => {
  if (!realModel || e.target !== $("viewport")) return;
  const k = e.key;
  if (!["ArrowRight", "ArrowLeft", "+", "=", "-", "Home"].includes(k)) return;
  e.preventDefault();
  if (k.startsWith("Arrow")) scene.rotate(k === "ArrowRight" ? 1 : -1);
  else if (k === "Home") resetView();
  else scene.zoom(k === "-" ? -1 : 1);
};

let lastSignature = null;
async function refresh() {
  try {
    const res = await fetch("./telemetry.json", {
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw Error();
    const text = await res.text();
    const data = JSON.parse(text);
    if (!["demo", "live"].includes(data.mode) || !data.snapshot) throw Error();
    applyPriceEdits(data);
    // Same data on the same day: leave the screen alone so nothing jumps.
    const signature = text + "|" + (data.mode === "live" ? dayKey(Date.now() / 1000) : "");
    if (signature === lastSignature) {
      $("car-state").textContent = vehicleStatus(state.snapshot);
      refreshAges();
      return;
    }
    lastSignature = signature;
    setTimeZone(data.timezone);
    state = data;
    useCarModel(data.vehicle_model);
    render();
  } catch {
    $("car-state").textContent = "Refresh unavailable";
    if (!state) {
      main.classList.remove("telemetry-pending");
      $("car-state").textContent = "Unavailable";
      $("activity-list").innerHTML =
        '<p class="empty">Activity feed unavailable.</p>';
      drawChart();
    }
  }
}
await refresh();
setInterval(() => {
  if (!document.hidden) refresh();
}, 60000);
let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    drawChart();
    drawHealth();
  }, 100);
}).observe($("chart"));
