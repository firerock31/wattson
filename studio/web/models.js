// The vehicles Studio can show, in the model picker's order. These light
// details let the page name the car and fill the paint picker before the 3D
// model loads. `load()` imports the model itself (see r2.js); paints for each
// model are in paints.js. A model without `available` is listed as coming soon.
export const MODELS = Object.freeze([
  Object.freeze({
    id: "r1s",
    available: true,
    name: "R1S",
    title: "Rivian R1S",
    drawing: "wireframe-r1s.svg",
    photo: "r1s.webp",
    photoAlt: "Rivian R1S in Rivian Blue, front three-quarter view",
    photoHotspots: {
      battery: { x: 0.29, y: 0.42 },
      nav: { x: 0.45, y: 0.3 },
      fl: { x: 0.52, y: 0.75 },
      rl: { x: 0.84, y: 0.7 },
      history: { x: 0.82, y: 0.31 },
    },
    load: () => import("./r1s.js?v=smooth"),
  }),
  Object.freeze({
    id: "r1t",
    available: true,
    name: "R1T",
    title: "Rivian R1T",
    drawing: "wireframe-r1t.svg",
    photo: "r1t.webp",
    photoAlt: "Rivian R1T in Forest Green, front three-quarter view",
    photoHotspots: {
      battery: { x: 0.28, y: 0.43 },
      nav: { x: 0.43, y: 0.3 },
      fl: { x: 0.5, y: 0.75 },
      rl: { x: 0.84, y: 0.7 },
      history: { x: 0.83, y: 0.4 },
    },
    load: () => import("./r1t.js?v=smooth"),
  }),
  Object.freeze({
    id: "r2",
    available: true,
    name: "R2",
    title: "Rivian R2",
    // Line drawing shown while the 3D view loads. Generate it with
    // `node studio/tools/wireframe.mjs r2`.
    drawing: "wireframe-r2.svg",
    // Photo shown when the browser cannot draw 3D, with hotspot positions over
    // it as fractions of the viewer's width and height.
    photo: "r2.webp",
    photoAlt: "Dark blue Rivian R2 in a front three-quarter view",
    photoHotspots: {
      battery: { x: 0.45, y: 0.61 },
      nav: { x: 0.49, y: 0.39 },
      fl: { x: 0.46, y: 0.76 },
      rl: { x: 0.79, y: 0.65 },
      history: { x: 0.71, y: 0.39 },
    },
    load: () => import("./r2.js?v=smooth"),
  }),
]);
export const DEFAULT_MODEL = MODELS.find((m) => m.id === "r2");
// The available model with this id, or the default.
export const modelById = (id) =>
  MODELS.find((m) => m.id === id && m.available) ?? DEFAULT_MODEL;
// The model named in free text such as Rivian's "R1T" or a setting like
// "Rivian R1S", available or not; null when none is named.
export function modelFromName(name) {
  const id = String(name ?? "").toLowerCase().match(/\br1t\b|\br1s\b|\br2\b/)?.[0];
  return MODELS.find((m) => m.id === id) ?? null;
}
