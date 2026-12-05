// The R1T and R1S door mirrors, from Rivian's dimension drawing of the R1T:
// a body-colour cap shaped like a D (raked front, flat top, rounded back
// edge) on a black base, which runs in to the door and tapers forward to a
// foot on the door's top front corner. The glass faces back. Both models
// share the front doors, so positions are measured from the front axle
// (metres along the car, and above the axle). Built after the stretch, in
// the model's own metres.
import * as T from "./vendor/three.module.min.js";

// Side outlines, [along the car from the front axle, height above it].
const CAP = [
  [0.776, 0.915], [0.792, 0.951], [0.809, 0.972], [0.849, 1.004], [0.898, 1.021],
  [0.955, 1.021], [0.983, 0.996], [0.995, 0.95], [0.995, 0.916], [0.9, 0.914],
  [0.83, 0.913],
];
const BASE = [
  [0.691, 0.83], [0.72, 0.856], [0.752, 0.882], [0.776, 0.905], [0.79, 0.916],
  [0.83, 0.918], [0.9, 0.919], [0.993, 0.918], [0.993, 0.885], [0.98, 0.862],
  [0.955, 0.846], [0.9, 0.839], [0.835, 0.835], [0.78, 0.828], [0.72, 0.825],
];
const BACK = 0.995; // the cap's back edge, where the glass sits
const OUTER = 1.1; // half the width across the mirrors
const TAPER = 0.3; // seen from above, the front sweeps back toward the tip

const black = new T.MeshStandardMaterial({ color: 0x15181a, metalness: 0.2, roughness: 0.45 });
const glass = new T.MeshStandardMaterial({ color: 0x819095, metalness: 0.84, roughness: 0.14, side: T.DoubleSide });

const smooth = (x, a, b) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// A closed outline swept across the car from `inner` to `outer` (a width, or
// a function of the distance along the car), with rounded edges of radius
// `round` and faces at both ends. `taper` pulls the front of the outline back
// toward BACK as it reaches outward across `span` ([from, to] across the car),
// so parts with the same taper and span line up. `belly` and `crown` round
// the outer end's lower and upper edges with those radii, for the mirror's
// D shape seen from the front: the lowest (or highest) points move most.
function slab(points, { inner, outer, round, taper = 0, span = [inner, OUTER], belly = 0, crown = 0 }) {
  const reach = typeof outer === "function" ? outer : () => outer;
  const curve = new T.CatmullRomCurve3(points.map(([x, y]) => new T.Vector3(x, y, 0)), true, "centripetal");
  const N = 96;
  const ring = curve.getSpacedPoints(N).slice(0, N);
  let area = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % N];
    area += p.x * q.y - q.x * p.y;
  });
  const out = Math.sign(area); // counter-clockwise outlines have positive area
  const centre = ring.reduce((c, p) => c.add(p), new T.Vector3()).multiplyScalar(1 / N);
  const [low, high] = ring.reduce(([a, b], p) => [Math.min(a, p.y), Math.max(b, p.y)], [Infinity, -Infinity]);
  const normals = ring.map((p, i) => {
    const a = ring[(i + N - 1) % N],
      b = ring[(i + 1) % N];
    return new T.Vector2((b.y - a.y) * out, -(b.x - a.x) * out).normalize();
  });
  // Rows from the inner face's centre to the outer face's centre:
  // [depth, inset, toward the centre]. Depth runs 0 (inner face) to 1 (outer
  // face) through the inner rounding, the wall and the outer rounding.
  const rows = [];
  const arc = 6,
    face = 5,
    wall = 6;
  for (let i = face; i >= 1; i--) rows.push([[0, -1], round, i / face]);
  for (let i = 0; i <= arc; i++) {
    const a = (Math.PI / 2) * (1 - i / arc);
    rows.push([[0, -Math.cos(a)], round * (1 - Math.sin(a)), 0]);
  }
  for (let i = 1; i < wall; i++) rows.push([[i / wall, 0], 0, 0]);
  for (let i = 0; i <= arc; i++) {
    const a = (Math.PI / 2) * (i / arc);
    rows.push([[1, Math.sin(a)], round * (1 - Math.cos(a)), 0]);
  }
  for (let i = 1; i <= face; i++) rows.push([[1, 1], round, i / face]);
  // [fraction of the wall, offset in radii from its end] → z for a given reach.
  const depth = ([f, r], to) => inner + round + (to - inner - 2 * round) * f + round * r;
  const position = [];
  for (const [d, inset, toCentre] of rows) {
    for (let i = 0; i < N; i++) {
      let x = ring[i].x - normals[i].x * inset,
        y = ring[i].y - normals[i].y * inset;
      x += (centre.x - x) * toCentre;
      y += (centre.y - y) * toCentre;
      const to = reach(x);
      const z = depth(d, to);
      const bend = (r) => r - Math.sqrt(Math.max(0, r * r - Math.max(0, z - (to - r)) ** 2));
      if (belly) y += ((high - y) / (high - low)) * bend(belly);
      if (crown) y -= ((y - low) / (high - low)) * bend(crown);
      const w = Math.min(1, Math.max(0, (z - span[0]) / (span[1] - span[0])));
      x = BACK + (x - BACK) * (1 - taper * w);
      position.push(x, y, z);
    }
  }
  const index = [];
  for (let r = 0; r < rows.length - 1; r++)
    for (let i = 0; i < N; i++) {
      const a = r * N + i,
        b = r * N + ((i + 1) % N),
        c = a + N,
        d = b + N;
      index.push(a, c, b, b, c, d);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  return g;
}

// The glass, a rounded rectangle on the back of the head facing rearward.
function mirrorGlass(inner, outer) {
  const shape = new T.Shape();
  const [z0, z1, y0, y1, r] = [inner + 0.012, outer - 0.014, 0.868, 0.986, 0.022];
  shape.moveTo(z0 + r, y0);
  shape.lineTo(z1 - r, y0);
  shape.quadraticCurveTo(z1, y0, z1, y0 + r);
  shape.lineTo(z1, y1 - r);
  shape.quadraticCurveTo(z1, y1, z1 - r, y1);
  shape.lineTo(z0 + r, y1);
  shape.quadraticCurveTo(z0, y1, z0, y1 - r);
  shape.lineTo(z0, y0 + r);
  shape.quadraticCurveTo(z0, y0, z0 + r, y0);
  const g = new T.ShapeGeometry(shape, 8);
  // Shape (z, y) → world (x, y, z), facing +x (backward).
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, BACK + 0.003, p.getY(i), p.getX(i));
  return g;
}

// Place a geometry built in axle-relative metres on one side of the car.
function place(g, { frontAxle, centerY }, sign) {
  g.translate(frontAxle, centerY, 0);
  if (sign < 0) {
    g.scale(1, 1, -1);
    const index = g.index.array;
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  }
  g.computeVertexNormals();
  return g;
}

// Both mirrors for a model. `body` is the stretched body, used to find the
// door skin under the foot.
export function buildMirrors(paint, runningGear, body) {
  const { frontAxle, centerY } = runningGear;
  body.updateMatrixWorld(true);
  const ray = new T.Raycaster(
    new T.Vector3(frontAxle + 0.8, centerY + 0.87, 3),
    new T.Vector3(0, 0, -1),
  );
  const door = ray.intersectObject(body, true)[0]?.point.z ?? 0.95;
  const head = { inner: door + 0.025, outer: OUTER, taper: TAPER };
  // The base runs in to the door and narrows to the foot at its front.
  const base = {
    inner: door - 0.012,
    outer: (x) => door + 0.06 + (OUTER - door - 0.06) * smooth(x, 0.74, 0.84),
    taper: TAPER,
    span: [head.inner, OUTER],
  };
  const parts = [];
  for (const sign of [1, -1]) {
    const mesh = (g, material) => {
      const m = new T.Mesh(place(g, runningGear, sign), material);
      m.name = "mirror";
      m.userData.id = "nav";
      parts.push(m);
    };
    mesh(slab(CAP, { ...head, round: 0.024, crown: 0.07 }), paint);
    mesh(slab(BASE, { ...base, round: 0.016, belly: 0.065 }), black);
    mesh(mirrorGlass(head.inner, head.outer), glass);
  }
  return parts;
}
