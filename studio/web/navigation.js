const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function api(path, body) {
  const options = {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(45000),
  };
  if (body)
    Object.assign(options, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const response = await fetch("api/nav/" + path, options);
  if (response.status === 401)
    throw Object.assign(Error("Sign in to the dashboard again."), {
      code: "signin",
    });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw Error(
      "Navigation is unavailable. Check the dashboard connection.",
    );
  const data = await response.json();
  if (!response.ok || !data.ok)
    throw Object.assign(
      Error(
        data.error || "The navigation service could not complete the request.",
      ),
      { code: data.code },
    );
  return data;
}
let operation = null;
// Places are copied when picked, so compare what they are, not which copy.
const samePlace = (a, b) =>
  Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b);
let notify = () => {};
async function send(place, demo, force) {
  const job = {
    place,
    busy: true,
    message: demo ? "Simulating delivery…" : "Sending destination…",
    conflict: false,
    delivered: false,
  };
  operation = job;
  const update = (message) => {
    job.message = message;
    notify();
  };
  notify();
  try {
    if (demo) {
      await wait(550);
      job.delivered = true;
      update("Preview complete. Simulated destination: " + place.name + ".");
      return;
    }
    const result = await api("send", {
      place,
      mode: "direct",
      round_trip: false,
      force,
    });
    const deadline = Date.now() + 180000;
    let misses = 0;
    while (Date.now() < deadline) {
      await wait(2500);
      let status;
      try {
        ({ job: status } = await api(
          "status?job=" + encodeURIComponent(result.job_id),
        ));
        misses = 0;
      } catch (error) {
        // A dropped check is not a failed send: keep waiting unless the
        // service answered with an error or the connection keeps failing.
        if (error.code || ++misses >= 3) throw error;
        continue;
      }
      if (status.state === "confirmed") {
        job.delivered = true;
        update(
          "Confirmed by the car: " +
            ((status.route?.destinations || []).map((p) => p.name).join(", ") ||
              place.name) +
            ".",
        );
        return;
      }
      if (status.state === "failed") {
        update(status.error || "The vehicle could not confirm delivery.");
        return;
      }
      if (status.cloud_accepted || status.state === "sent") {
        update(
          "Rivian accepted the destination. Check the vehicle for the route.",
        );
        if (status.state === "sent") {
          job.delivered = true;
          return;
        }
      }
    }
    update("Confirmation timed out. Check the vehicle before sending again.");
  } catch (error) {
    job.conflict = error.code === "active_trip";
    const text = /[.!?]$/.test(error.message)
      ? error.message
      : error.message + ".";
    update(text + (error.code ? "" : " Check the vehicle before retrying."));
  } finally {
    job.busy = false;
    notify();
  }
}

export function navigation(root, state) {
  const demo = state?.mode === "demo";
  const samplePlaces = state?.places || [];
  if (!demo && state?.mode !== "live") {
    root.textContent = "Vehicle connection unavailable.";
    return;
  }
  const car = state.vehicle_name || "your car";
  const route = state.route;
  if (route?.names?.length)
    root.append(element("p", "Current route · " + route.names.join(", ")));
  const intro = element(
    "p",
    demo
      ? "Preview a route with a sample destination."
      : "Find a destination or choose a saved place to send to " + car + ".",
  );
  const form = element("form", null, "field"),
    input = element("input"),
    search = element("button", "Search");
  input.type = "search";
  input.placeholder = "Search destinations";
  input.setAttribute("aria-label", "Search destinations");
  input.maxLength = 200;
  form.append(input, search);
  const heading = element("h3", "Saved places"),
    list = element("div"),
    message = element("p", null, "nav-status");
  message.setAttribute("role", "status");
  const confirm = element("button", "Send destination", "primary");
  root.append(intro, form, heading, list, confirm, message);
  let selected = operation?.place || null,
    resend = false,
    token = 0;
  function renderSend() {
    const inFlight = operation?.busy === true;
    const same = samePlace(selected, operation?.place);
    // After a delivered send, the same place stays disabled to avoid a double
    // send until it is picked again; after a failure it can be retried.
    confirm.disabled =
      !selected || inFlight || (same && operation?.delivered && !resend);
    const force = same && operation?.conflict;
    confirm.textContent = force
      ? "Replace active route"
      : (demo ? "Simulate send" : "Send to " + car) +
        (selected ? " · " + selected.name : "");
    message.textContent = inFlight || same ? operation?.message || "" : "";
  }
  function listPlaces(items, label) {
    heading.textContent = label;
    list.replaceChildren();
    if (!items.length) {
      list.append(element("p", "No destinations found."));
      return;
    }
    for (const place of items) {
      const button = element("button", place.name || "Destination", "place");
      button.append(element("small", place.address || "Saved place"));
      button.onclick = () => {
        if (operation?.busy) return;
        selected = { ...place };
        resend = samePlace(selected, operation?.place);
        for (const row of list.children) {
          row.classList.toggle("selected", row === button);
          row.setAttribute("aria-pressed", String(row === button));
        }
        renderSend();
      };
      list.append(button);
    }
  }
  notify = () => {
    if (root.isConnected) renderSend();
  };
  confirm.onclick = () => {
    if (!selected || operation?.busy) return;
    resend = false;
    void send(
      selected,
      demo,
      samePlace(selected, operation?.place) && operation.conflict,
    );
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (operation?.busy) return;
    const thisToken = ++token,
      q = input.value.trim();
    selected = null;
    renderSend();
    if (q.length > 0 && q.length < 3) {
      heading.textContent = "Enter at least 3 characters";
      list.replaceChildren();
      return;
    }
    list.replaceChildren();
    heading.textContent = "Looking up places…";
    try {
      const items = demo
        ? samplePlaces.filter((p) =>
            (p.name + " " + p.address).toLowerCase().includes(q.toLowerCase()),
          )
        : q
          ? (await api("search?q=" + encodeURIComponent(q))).results
          : (await api("state")).places;
      if (thisToken === token)
        listPlaces(items || [], q ? "Search results" : "Saved places");
    } catch (error) {
      if (thisToken === token) heading.textContent = error.message;
    }
  };
  renderSend();
  const startToken = ++token;
  if (demo) listPlaces(samplePlaces.slice(0, 5), "Wattson destinations");
  else {
    heading.textContent = "Loading saved places…";
    api("state")
      .then((data) => {
        if (startToken === token) listPlaces(data.places || [], "Saved places");
      })
      .catch((error) => {
        if (startToken === token) heading.textContent = error.message;
      });
  }
}
