// Shared base for the R1T and R1S (r1t.js, r1s.js). The R1 shares the R2's
// design language (stadium lamps, full-width light bars, rounded nose), so
// both reuse the R2's sculpted body, lights and cabin builders, then
// re-proportion them (model-stretch.js) to their published size on 33 in
// tyres. Heights follow Rivian's renders at standard ride height.
//
// Each model gives positions in its own metres and converts them to the R2's
// coordinates (before the stretch) with toR2X and toR2Y.
import { buildWheels } from "./r2-wheels.js";
import { curve, radial } from "./model-stretch.js?v=smooth";

export const inch = 0.0254;
export const R2_AXLES = [-1.53, -1.53 + 115.6 * inch];
const R2_HALF_LENGTH = 2.361;
export const TYRE_RADIUS = (33 * inch) / 2;

export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (x, a, b) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// 1 before a, easing to 0 at b: steepest at a and level at b, so a hood
// lowered by it falls away fastest at the nose and runs straight into the
// windshield.
export const taper = (x, a, b) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return (1 - t) * (1 - t);
};
// A rounded corner on a window edge, as in the R2's cabin.
export function roundInset(v, a, b, lowRadius, highRadius) {
  const quadrant = (distance, radius) => {
    if (distance >= radius || radius <= 0) return 0;
    const t = Math.min(1, Math.max(0, distance / radius)) - 1;
    return radius * (1 - Math.sqrt(1 - t * t));
  };
  return quadrant((v - a) * 0.46, lowRadius) + quadrant((b - v) * 0.46, highRadius);
}

function inverse(map) {
  return (target) => {
    let low = -4,
      high = 4;
    for (let i = 0; i < 48; i++) {
      const mid = (low + high) / 2;
      if (map(mid)[0] < target) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  };
}

// R2 → R1. Length keeps its scale at the axles (round wheel arches) and
// stretches the overhangs and the wheelbase; `ends` are the stretch's slopes
// at the nose and tail. Height lifts the body onto the taller running gear
// and raises the belt and roof.
export function frame({ frontAxle, rearAxle, halfLength, ends: [nose, tail], height }) {
  const mapX = curve([
    [-R2_HALF_LENGTH, -halfLength, nose],
    [R2_AXLES[0], frontAxle, 1],
    [R2_AXLES[1], rearAxle, 1],
    [R2_HALF_LENGTH, halfLength, tail],
  ]);
  const mapY = curve(height);
  return { mapX, mapY, toR2X: inverse(mapX), toR2Y: inverse(mapY) };
}
export const R1_HEIGHT = [
  [0, 0, 1.1],
  [0.26, 0.31, 1.05],
  [0.903, 0.94, 1.15],
  [1.16, 1.28, 1.12],
  [1.705, 1.82, 0.95],
];

// The R1's nose, fitted to the front view of Rivian's R1T dimension drawing
// in proportion to the body's width (the drawing draws the body about 10%
// wider than the real truck). R2 coordinates, before the stretch; see
// `front` in r2-fascias.js. The R1T and R1S share it.
export const R1_FRONT = Object.freeze({
  // Stadium headlamps: two pairs of lamp modules, the upper pair higher.
  lamp: { z: 0.59, y: 0.955, modules: [0.0954, 0.0695, 0.0082, -0.0362], module: [0.84, 0.52] },
  // A slotted grille band just under the bumper's top edge.
  grille: {
    y: 0.662, w: 1.17, h: 0.106, r: 0.024,
    slot: [0.049, 0.015], pitch: 0.0563, rows: [0.04, 0.0135, -0.0135, -0.04],
  },
  lowerLamp: { z: 0.744, y: 0.69, w: 0.22, h: 0.077, r: 0.016 },
  // The body-colour panel between the headlamps, under the light bar.
  panel: { y: 0.92, w: 0.953, h: 0.168, r: 0.03 },
  pocket: { z: 0.478, y: 0.485, w: 0.263, h: 0.138, loop: [0.114, 0.0264], loopY: -0.002 },
  skidTop: 0.38,
  // The light bar's outer ends, after photos of the R1T: the light guide's
  // [bottom, top] in model metres above the ground, a little thicker than
  // the bar between the headlamps and level with it, and the dark lens
  // round it [below, above]. Each model adds the end and `height` (see
  // `frontBar`).
  bar: { guide: [1.036, 1.084], lens: [0.004, 0.012] },
});

// How far (R2 x, toward the back) the R1 nose sits behind the R2-shaped body
// at R2 x, model height h and z across: Rivian's dimension drawing of the R1T
// shows a flatter face than the stretch gives. The middle of the face, from
// just under the hood's edge down through the bumper, sits back while its
// corners and the hood stay put, and the bumper steps back again above its
// top lip, under the light bar. The R1S shares the R1T's front end.
const NOSE_BACK = 0.092,
  NOSE_STEP = 0.07,
  NOSE_FLAT = [0.4, 0.82],
  STEP_FLAT = [0.8, 1.0];
// R2 x behind which the nose doesn't move (the stretch's `shiftBefore`).
export const NOSE_SHIFT_BEFORE = -1.7;
export function noseShift(x, h, z) {
  const across = 1 - smooth(Math.abs(z), ...NOSE_FLAT);
  const tall = smooth(h, 0.4, 0.58) * (1 - smooth(h, 1.08, 1.2));
  const step = smooth(h, 0.65, 0.69) * (1 - smooth(h, 0.72, 0.76));
  const wide = 1 - smooth(Math.abs(z), ...STEP_FLAT);
  return (NOSE_BACK * tall * across + NOSE_STEP * step * wide) * (1 - smooth(x, -2.0, NOSE_SHIFT_BEFORE));
}

// The R1 nose for a model whose `lift(x, y)` lowers the hood toward the
// nose: the light bar's outer ends run level through it, at the heights in
// `bar`, and end on the fender `end` ahead of the front axle.
// Positions are distances ahead of the front axle in R1 metres, converted
// with the model's `toR2X`.
export function frontBar({ lift, toR2X, toR2Y, frontAxle }) {
  const at = (ahead) => toR2X(frontAxle - ahead);
  // The R2 height y with toR1 height h at x: mapY(y) + lift(x, y) = h.
  const height = (x, h) => {
    let y = toR2Y(h);
    for (let i = 0; i < 4; i++) y = toR2Y(h - lift(x, y));
    return y;
  };
  return {
    ...R1_FRONT,
    bar: { ...R1_FRONT.bar, end: at(0.6), height },
  };
}

// The R2's wheel, scaled up to the R1's 33 in tyre, with its rim, brake and
// hub shrunk to a 20 in wheel inside a taller sidewall.
const R2_TYRE = 0.4064;
const RIM = (20 / 21) * (R2_TYRE / TYRE_RADIUS);
const rimFit = curve([
  [0, 0, RIM],
  [0.29, 0.29 * RIM, RIM],
  [R2_TYRE, R2_TYRE, 1],
]);
export function wheels(runningGear) {
  const set = buildWheels({ ...runningGear, centerY: R2_TYRE });
  const scale = runningGear.centerY / R2_TYRE;
  for (const wheel of set.children) {
    radial(wheel, rimFit);
    wheel.position.y = runningGear.centerY;
    wheel.scale.setScalar(scale);
  }
  return set;
}

// Camera poses and the floor shadow's body lobes, as on the R2.
export const VIEWS = Object.freeze({
  front: [-Math.PI / 2, 0.027, 1.06],
  side: [0.018, 0.058, 1.065],
  rear: [Math.PI / 2, 0.032, 1.04],
  battery: [-0.76, 0.3, 1.065],
  nav: [-0.67, 0.28, 1.08],
  history: [0.67, 0.23, 1.05],
  fl: [-0.46, 0.15, 1.12],
  fr: [-Math.PI + 0.46, 0.15, 1.12],
  rl: [0.43, 0.15, 1.12],
  rr: [Math.PI - 0.43, 0.15, 1.12],
});
export const SHADOW_LOBES = Object.freeze([
  [382, 193, 359, 133, 0.34],
  [384, 192, 317, 93, 0.65],
  [299, 192, 172, 68, 0.38],
  [469, 192, 172, 68, 0.38],
]);
