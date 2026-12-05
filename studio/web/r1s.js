// Rivian R1S for the 3D viewer, on the shared R1 base (r1.js). The R1S is
// the R2's three-row sibling, so it keeps the R2's door layout, quarter
// windows and liftgate, re-proportioned to its published size: 200.8 in
// long, 121.1 in wheelbase, on 33 in tyres. Its front end matches the R1T's.
// Metres, +Y up, front toward −X, driver's side +Z.
//
// Positions below are given in R1S metres and converted to the R2's
// coordinates (before the stretch) with toR2X and toR2Y.
import * as T from "./vendor/three.module.min.js";
import { buildBody, buildBodyInk, face, side, sideReturn } from "./r2-body.js?v=r1s";
import { buildCabin, R2_CABIN } from "./r2-cabin.js?v=mirror";
import { buildFascias } from "./r2-fascias.js?v=smooth";
import { buildMirrors } from "./r1-mirror.js?v=front";
import { curve, stretch } from "./model-stretch.js?v=smooth";
import {
  frame,
  inch,
  mix,
  frontBar,
  noseShift,
  NOSE_SHIFT_BEFORE,
  R1_HEIGHT,
  roundInset,
  SHADOW_LOBES,
  smooth,
  taper,
  TYRE_RADIUS,
  VIEWS,
  wheels,
} from "./r1.js?v=smooth";

const RUNNING_GEAR = Object.freeze({
  frontAxle: -1.63,
  rearAxle: -1.63 + 121.1 * inch,
  halfTrack: 0.87,
  centerY: TYRE_RADIUS,
});
const { frontAxle, rearAxle, centerY, halfTrack } = RUNNING_GEAR;

const { mapX, mapY, toR2X, toR2Y } = frame({
  frontAxle,
  rearAxle,
  halfLength: (200.8 * inch) / 2,
  ends: [1.2, 1.3],
  height: R1_HEIGHT,
});
// `lift` lowers the hood, most at the nose, as on the R1T, and tucks the
// bumpers up for the approach and departure angles.
const HOOD = [toR2X(-1.47), toR2X(-0.77)];
const NOSE = [toR2X(-2.55), toR2X(-1.49)];
const HOOD_DROP = 0.01,
  NOSE_DROP = 0.08;
const APPROACH = [toR2X(-2.17), toR2X(-1.87)];
const DEPARTURE = [toR2X(1.75), toR2X(2.05)];
const SHOULDER = curve([
  [0.92, 1.03, 0],
  [1.1, 0.985, -0.12],
  [1.705, 0.95, 0],
]);
const TAIL = [toR2X(1.2), toR2X(2.3)];
const smoothSlope = (x, a, b) => {
  const t = (x - a) / (b - a);
  return t <= 0 || t >= 1 ? 0 : (6 * t * (1 - t)) / (b - a);
};
const MAP = {
  x: mapX,
  y: mapY,
  // The shoulder and greenhouse narrow more toward the roof than the R2's,
  // and the upper body more toward the tail.
  z(y, x) {
    const [w, dw] = SHOULDER(y);
    const t = smooth(x, ...TAIL),
      u = smooth(y, 0.95, 1.4);
    const dt = smoothSlope(x, ...TAIL),
      du = smoothSlope(y, 0.95, 1.4);
    return [w - 0.08 * t * u, dw - 0.08 * t * du, -0.08 * dt * u];
  },
  lift(x, y) {
    const upper = smooth(y, 0.55, 1.1);
    const hood = -HOOD_DROP * (1 - smooth(x, ...HOOD)) - NOSE_DROP * taper(x, ...NOSE);
    const lower = 1 - smooth(y, 0.2, 0.62);
    const tuck = 0.04 * (1 - smooth(x, ...APPROACH)) + 0.135 * smooth(x, ...DEPARTURE);
    return upper * hood + lower * tuck;
  },
  // The flatter nose of Rivian's dimension drawing (see `noseShift`).
  shift: (x, y, z) => noseShift(x, mapY(y)[0] + MAP.lift(x, y), z),
  shiftBefore: NOSE_SHIFT_BEFORE,
};

// Three-row greenhouse: the R1T's windshield and B-pillar, the rear door
// glass, a body-colour C-pillar carrying the rear door's shut line, a long
// third-row window and an upright liftgate under a roof spoiler.
const windshield = [toR2X(-1.23), toR2X(-0.5)];
const rearDoor = toR2X(1.13);
const CABIN = Object.freeze({
  ...R2_CABIN,
  name: "R1S greenhouse",
  frontSide: (v) => windshield[0] + (windshield[1] - windshield[0] - 0.049) * v + 0.049 * v ** 6,
  rearSide: (v) => 2.221 - 0.03 * v - 0.085 * v ** 4,
  roofDrop: 0.015,
  rearRound: 0.09,
  spoiler: false,
  frontBow: [-0.06, 0],
  side: (v, d) => ({
    b: mix(toR2X(0.14), toR2X(0.17), v),
    closeC: mix(toR2X(1.06), toR2X(1.07), v) - roundInset(v, 0.03, 0.976, 0.05, 0.024),
    c: rearDoor,
    openC: toR2X(1.38) + roundInset(v, 0.091, 0.976, 0.063, 0.032),
    closeD: d - 0.1 - roundInset(v, 0.091, 0.976, 0.045, 0.067),
  }),
  mirrors: false,
});

// Door shut lines on the R2 body, in R2 coordinates: the R2's front door,
// hood line and rear door round the arch, with the B-pillar and the rear
// door's back edge moved to the R1S's glass.
const bPillar = toR2X(0.14) - 0.205;
const rearEdge = rearDoor - 1.154;
// The front door is the R1T's: its leading edge sits further forward than
// the R2's (FRONT_CUT metres, in R1S length), at the same distance from the
// front axle as on the R1T.
const FRONT_CUT = 0.02;
const forward = (points) => points.map(([x, y]) => [toR2X(MAP.x(x)[0] - FRONT_CUT), y]);
const JOINTS = [
  [forward([[-0.885, 1.151], [-0.92, 1.075], [-0.942, 0.986], [-0.944, 0.8],
    [-0.922, 0.62], [-0.903, 0.529]]), 0.0032, "nav"],
  [[[0.205, 1.181], [0.176, 1.08], [0.183, 0.866], [0.175, 0.625],
    [0.165, 0.524]].map(([x, y]) => [x + bPillar, y]), 0.0032, "nav"],
  [[...[[1.154, 1.216], [1.158, 1.11], [1.163, 1.007], [1.15, 0.962]].map(([x, y]) => [x + rearEdge, y]),
    [1.065, 0.936], [0.99, 0.898], [0.918, 0.818], [0.865, 0.698],
    [0.813, 0.536]], 0.0034, "history"],
  [[[-2.324, 1.07], [-2.17, 1.074], [-1.91, 1.07], [-1.53, 1.058],
    [-1.19, 1.068], ...forward([[-0.919, 1.082]])], 0.0029, "battery"],
];
const HANDLES = [
  [toR2X(-0.16), 1.067, "nav"],
  [toR2X(0.9), 1.07, "history"],
];

// Details laid onto the finished cabin, both sides: the rear door glass's
// fixed divider and the Rivian compass on the body-colour C-pillar. Each is
// placed where a ray from beside the car meets the cabin.
const DIVIDER = { x: 0.878, width: 0.025 };
const COMPASS = { x: 1.26, y: 1.46, size: 0.034 };
const ray = new T.Raycaster();
function hitCabin(cabin, x, y, s) {
  ray.set(new T.Vector3(x, y, s * 3), new T.Vector3(0, 0, -s));
  const hit = ray.intersectObject(cabin, true)[0];
  if (!hit) return null;
  const normal = hit.face.normal.clone();
  if (normal.z * s < 0) normal.negate();
  return { point: hit.point, normal, glass: !!hit.object.material.userData.glass };
}
// A frame on the surface: along the car, up it, and out of it.
function surfaceFrame(normal) {
  const along = new T.Vector3(1, 0, 0).addScaledVector(normal, -normal.x).normalize();
  return [along, new T.Vector3().crossVectors(normal, along).normalize()];
}
function divider(cabin, s, material) {
  const hits = [];
  for (let y = 1.2; y <= 1.95; y += 0.01) {
    const hit = hitCabin(cabin, DIVIDER.x, y, s);
    if (hit?.glass) hits.push(hit);
  }
  const coords = [],
    index = [];
  hits.forEach(({ point, normal }, i) => {
    const [along] = surfaceFrame(normal);
    for (const side of [-1, 1])
      point
        .clone()
        .addScaledVector(along, (side * DIVIDER.width) / 2)
        .addScaledVector(normal, 0.0025)
        .toArray(coords, coords.length);
    if (i > 0) {
      const a = 2 * i;
      index.push(...(s > 0 ? [a - 2, a - 1, a, a, a - 1, a + 1] : [a - 2, a, a - 1, a, a + 1, a - 1]));
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(coords, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const mesh = new T.Mesh(g, material);
  mesh.name = "rear door glass divider";
  mesh.userData.id = "history";
  return mesh;
}
// The compass: a diamond outline around a small diamond.
function compass(cabin, s, material) {
  const hit = hitCabin(cabin, COMPASS.x, COMPASS.y, s);
  const diamond = (r) => [new T.Vector2(0, r), new T.Vector2(r, 0), new T.Vector2(0, -r), new T.Vector2(-r, 0)];
  const ring = new T.Shape(diamond(1));
  ring.holes.push(new T.Path(diamond(0.72).reverse()));
  const geometry = new T.ExtrudeGeometry([ring, new T.Shape(diamond(0.36))], {
    depth: 0.05,
    bevelEnabled: false,
  });
  const [along, up] = surfaceFrame(hit.normal);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = hit.point
      .clone()
      .addScaledVector(along, p.getX(i) * COMPASS.size * s)
      .addScaledVector(up, p.getY(i) * COMPASS.size * s)
      .addScaledVector(hit.normal, 0.0015 + p.getZ(i) * COMPASS.size);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry, material);
  mesh.name = "C-pillar compass";
  mesh.userData.id = "history";
  return mesh;
}
function details(cabin) {
  cabin.updateMatrixWorld(true);
  const frame = new T.MeshStandardMaterial({ color: 0x15181a, metalness: 0.2, roughness: 0.4, side: T.DoubleSide });
  const ink = new T.MeshStandardMaterial({ color: 0x2d3033, metalness: 0.38, roughness: 0.4, side: T.DoubleSide });
  const parts = [];
  for (const s of [1, -1]) parts.push(divider(cabin, s, frame), compass(cabin, s, ink));
  return parts;
}

const wheel = (x, s) => ({ at: [x, centerY, s * (halfTrack + 0.15)] });

export default Object.freeze({
  id: "r1s",
  runningGear: RUNNING_GEAR,
  build(paint) {
    const shaped = new T.Group();
    shaped.add(
      buildBody(paint, { joints: JOINTS, handles: HANDLES, chargeDoor: false }),
      buildCabin(paint, CABIN),
      buildFascias({
        face,
        side,
        sideReturn,
        badge: null,
        lightBar: 0.62,
        tailWrap: 0.6,
        doorBadge: { x: toR2X(-0.857), y: toR2Y(0.79), height: 0.036, tracking: 0.04 },
        straight: (z, y) => (z * 1.03) / SHOULDER(y)[0],
        front: frontBar({ lift: MAP.lift, toR2X, toR2Y, frontAxle }),
      }),
    );
    stretch(shaped, MAP);
    return [
      ...shaped.children,
      ...details(shaped.children[1]),
      ...buildMirrors(paint, RUNNING_GEAR, shaped.children[0]),
      wheels(RUNNING_GEAR),
    ];
  },
  buildInk: () => stretch(buildBodyInk({ joints: JOINTS }), MAP),
  focus: [0, 0.87, 0],
  bounds: { x: [-2.55, 2.56], y: [0, 1.875], z: [-1.0, 1.0] },
  hotspots: {
    nav: { at: [-0.75, 1.58, 0.34], nearSide: true, eyeX: [-Infinity, 0.53] },
    battery: { at: [-1.85, 1.22, 0.38], nearSide: true, eyeX: [-Infinity, 0.36] },
    history: {
      at: [1.75, 1.6, 0.875],
      nearSide: true,
      eyeX: [-0.93, Infinity],
      tail: [2.5, 1.08],
      tailFrom: [0.24, 0.91],
    },
    fl: wheel(frontAxle, 1),
    fr: wheel(frontAxle, -1),
    rl: wheel(rearAxle, 1),
    rr: wheel(rearAxle, -1),
  },
  views: VIEWS,
  shadow: { size: [6.95, 3.52], lobes: SHADOW_LOBES },
});
