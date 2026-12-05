// Rivian R1T for the 3D viewer, on the shared R1 base (r1.js): the R2's
// body, lights and cabin builders with the truck's own door cuts, crew cab
// and tailgate, re-proportioned to the R1T's published size: 217.1 in long,
// 135.8 in wheelbase, about 82 in wide, on 33 in tyres. The flat deck behind
// the cab is the closed tonneau cover. Metres, +Y up, front toward −X,
// driver's side +Z.
//
// Positions below are given in R1T metres and converted to the R2's
// coordinates (before the stretch) with toR2X and toR2Y.
import * as T from "./vendor/three.module.min.js";
import { belt, buildBody, buildBodyInk, deck, face, side, sideReturn } from "./r2-body.js?v=r1s";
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
  frontAxle: -1.843,
  rearAxle: -1.843 + 135.8 * inch,
  halfTrack: 0.87,
  centerY: TYRE_RADIUS,
});
const { frontAxle, rearAxle, centerY, halfTrack } = RUNNING_GEAR;

// `lift` lowers the hood, most at the nose, so its line rises straight to the
// windshield, and keeps the bed rail level to the tail. Targets come from Rivian's studio renders at standard ride height.
const { mapX, mapY, toR2X, toR2Y } = frame({
  frontAxle,
  rearAxle,
  halfLength: (217.1 * inch) / 2,
  ends: [1.2, 1.4],
  height: R1_HEIGHT,
});
const HOOD = [toR2X(-1.67), toR2X(-0.98)];
const NOSE = [toR2X(-2.75), toR2X(-1.7)];
const BED = [toR2X(1.0), toR2X(1.2)];
const APPROACH = [toR2X(-2.37), toR2X(-2.07)];
const DEPARTURE = [toR2X(1.93), toR2X(2.23)];
const RAIL = 1.285;
const HOOD_DROP = 0.01,
  NOSE_DROP = 0.08;
// Width scale by height, fitted to the front view of Rivian's dimension
// drawing (in proportion to the body's width): the fenders roll in toward
// the hood and the greenhouse leans in toward a narrower roof. Stations are
// [height in R1T metres, scale]; slopes follow the neighbouring stations.
const WIDTH = (() => {
  const at = [[0.99, 1.03], [1.137, 0.991], [1.234, 0.964], [1.526, 0.95], [1.79, 0.932]]
    .map(([y, w]) => [toR2Y(y), w]);
  return curve(at.map(([y, w], i) => {
    if (i === 0 || i === at.length - 1) return [y, w, 0];
    const [y0, w0] = at[i - 1], [y1, w1] = at[i + 1];
    return [y, w, ((w - w0) / (y - y0) + (w1 - w) / (y1 - y)) / 2];
  }));
})();
const MAP = {
  x: mapX,
  y: mapY,
  z: (y) => [...WIDTH(y), 0],
  lift(x, y) {
    // Upper body: a lower hood falling toward the nose, and a level bed rail.
    const upper = smooth(y, 0.55, 1.1);
    const hood = -HOOD_DROP * (1 - smooth(x, ...HOOD)) - NOSE_DROP * taper(x, ...NOSE);
    const bed = smooth(x, ...BED) * (RAIL - mapY(belt(x))[0]);
    // Lower body: the bumpers tuck up for the truck's approach and
    // departure angles.
    const lower = 1 - smooth(y, 0.2, 0.62);
    const tuck = 0.085 * (1 - smooth(x, ...APPROACH)) + 0.12 * smooth(x, ...DEPARTURE);
    return upper * (hood + bed) + lower * tuck;
  },
  // The flatter nose of Rivian's dimension drawing (see `noseShift`).
  shift: (x, y, z) => noseShift(x, mapY(y)[0] + MAP.lift(x, y), z),
  shiftBefore: NOSE_SHIFT_BEFORE,
};

// Crew cab: a raked windshield with little wrap, a near-vertical cab back
// just ahead of the rear wheel, and a small power rear window. No quarter
// windows: a body-colour C-pillar carries the rear door's shut line.
const windshield = [toR2X(-1.4), toR2X(-0.62)];
const cabBack = [toR2X(1.0), toR2X(0.97)];
const rearDoor = [toR2X(0.8), toR2X(0.82)];
const CAB = Object.freeze({
  ...R2_CABIN,
  name: "R1T cab",
  frontSide: (v) => windshield[0] + (windshield[1] - windshield[0] - 0.049) * v + 0.049 * v ** 6,
  rearSide: (v) => mix(cabBack[0], cabBack[1], v),
  sill: (u) => belt(mix(windshield[0], cabBack[0], u)) + 0.011,
  frontBow: [-0.06, 0],
  rearBow: [0.022, 0.016],
  spoiler: false,
  side: (v, d) => ({
    b: mix(toR2X(-0.15), toR2X(-0.12), v),
    closeC: mix(toR2X(0.68), toR2X(0.66), v) - roundInset(v, 0.03, 0.976, 0.05, 0.024),
    c: mix(rearDoor[0], rearDoor[1], v),
    openC: d - 0.02,
    closeD: d - 0.019,
  }),
  rearGlass: { lower: 0.3, upper: 0.82, width: 0.66 },
  mirrors: false,
});

// Door shut lines on the R2 body, in R2 coordinates. The front door's
// leading edge and the hood line are the R2's. The B-pillar moves with the
// cab's glass. The rear door's back edge slants forward toward the sill,
// and the gear tunnel door's top edge runs from there back to the rear
// arch, whose edge (the R2's rear door line) closes it.
const r1 = (points) => points.map(([x, y]) => [toR2X(x), toR2Y(y)]);
const bPillar = toR2X(-0.15) - 0.205;
// The front door's leading edge sits further forward than the R2's, as in
// Rivian's dimension drawing (FRONT_CUT metres, in R1T length).
const FRONT_CUT = 0.063;
const forward = (points) => points.map(([x, y]) => [toR2X(mapX(x)[0] - FRONT_CUT), y]);
const JOINTS = [
  [forward([[-0.885, 1.151], [-0.92, 1.075], [-0.942, 0.986], [-0.944, 0.8],
    [-0.922, 0.62], [-0.903, 0.529]]), 0.0032, "nav"],
  [[[0.205, 1.181], [0.176, 1.08], [0.183, 0.866], [0.175, 0.625],
    [0.165, 0.524]].map(([x, y]) => [x + bPillar, y]), 0.0032, "nav"],
  [[[rearDoor[0], belt(rearDoor[0]) + 0.016],
    ...r1([[0.795, 1.18], [0.785, 1.1], [0.74, 0.93], [0.65, 0.75], [0.54, 0.6], [0.49, 0.53]])],
    0.0034, "history"],
  [[...r1([[0.8, 1.18], [0.95, 1.18], [1.08, 1.16], [1.2, 1.11], [1.27, 1.07]]),
    [1.15, 0.962], [1.065, 0.936], [0.99, 0.898], [0.918, 0.818],
    [0.865, 0.698], [0.813, 0.536]], 0.0034, "history"],
  [[[-2.324, 1.07], [-2.17, 1.074], [-1.91, 1.07], [-1.53, 1.058],
    [-1.19, 1.068], ...forward([[-0.919, 1.082]])], 0.0029, "battery"],
];
const HANDLES = [
  [toR2X(-0.36), toR2Y(1.17), "nav"],
  [toR2X(0.56), toR2Y(1.17), "history"],
];

function tonneau() {
  const cover = new T.MeshStandardMaterial({
    color: 0x1b1e21,
    metalness: 0.12,
    roughness: 0.5,
    side: T.DoubleSide,
  });
  const from = cabBack[0] + 0.012,
    to = 2.24,
    cols = 40,
    rows = 24;
  const coords = [],
    index = [];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      const p = deck(mix(from, to, i / cols), mix(-0.86, 0.86, j / rows));
      p.y += 0.004;
      p.toArray(coords, coords.length);
      if (i < cols && j < rows) {
        const a = j * (cols + 1) + i;
        index.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
      }
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(coords, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const mesh = new T.Mesh(g, cover);
  mesh.userData.id = "history";
  return mesh;
}

const spot = (x, y, z) => [x, y, z];
const wheel = (x, s) => ({ at: [x, centerY, s * (halfTrack + 0.15)] });

export default Object.freeze({
  id: "r1t",
  runningGear: RUNNING_GEAR,
  build(paint) {
    const shaped = new T.Group();
    shaped.add(
      buildBody(paint, { joints: JOINTS, handles: HANDLES, chargeDoor: false }),
      buildCabin(paint, CAB),
      buildFascias({
        face,
        side,
        sideReturn,
        badge: null,
        shutLines: [0.86, 0],
        lightBar: 0.62,
        tailBar: 0.62,
        tailWrap: 0.35,
        doorBadge: { x: toR2X(-1.07), y: toR2Y(0.79), height: 0.036, tracking: 0.04 },
        straight: (z, y) => (z * 1.03) / WIDTH(y)[0],
        front: frontBar({ lift: MAP.lift, toR2X, toR2Y, frontAxle }),
      }),
      tonneau(),
    );
    stretch(shaped, MAP);
    return [...shaped.children, ...buildMirrors(paint, RUNNING_GEAR, shaped.children[0]), wheels(RUNNING_GEAR)];
  },
  buildInk: () => stretch(buildBodyInk({ joints: JOINTS }), MAP),
  focus: [0, 0.87, 0],
  bounds: { x: [-2.75, 2.765], y: [0, 1.875], z: [-1.0, 1.0] },
  hotspots: {
    nav: { at: spot(-0.95, 1.58, 0.34), nearSide: true, eyeX: [-Infinity, 0.53] },
    battery: { at: spot(-2.05, 1.22, 0.38), nearSide: true, eyeX: [-Infinity, 0.36] },
    history: {
      at: spot(1.9, 1.345, 0.62),
      nearSide: true,
      eyeX: [-0.93, Infinity],
      tail: [2.72, 1.1],
      tailFrom: [0.24, 0.91],
    },
    fl: wheel(frontAxle, 1),
    fr: wheel(frontAxle, -1),
    rl: wheel(rearAxle, 1),
    rr: wheel(rearAxle, -1),
  },
  views: VIEWS,
  shadow: {
    size: [7.48, 3.52],
    lobes: SHADOW_LOBES,
  },
});
