// R2 exterior in metres. The front is −X; the driver's side is +Z.
import * as T from "./vendor/three.module.min.js";

const HALF_LENGTH = 2.361;
export const RUNNING_GEAR = Object.freeze({
  frontAxle: -1.53,
  rearAxle: -1.53 + 115.6 * 0.0254,
  halfTrack: 0.824,
  centerY: (32 * 0.0254) / 2,
});
const { frontAxle, rearAxle } = RUNNING_GEAR;
const frontJoin = frontAxle - 0.58,
  rearJoin = rearAxle + 0.59;
const V = (x, y, z) => new T.Vector3(x, y, z);
const { clamp, lerp } = T.MathUtils;
// Above the front wheel opening the nose can wrap further round the corner
// than at bumper height, where the arch sits close behind the fascia.
const frontJoinAt = (y) =>
  frontJoin +
  0.045 * T.MathUtils.smoothstep(y, 0.6, 0.8) +
  0.125 * T.MathUtils.smoothstep(y, 0.86, 0.96);

// Monotone cubic interpolation through measured stations. Flat sections stay
// flat; the adjoining curves share a tangent, so reflections travel across
// the hood, shoulders and door skins without a crease at every station.
function profile(points) {
  const slopes = points
    .slice(1)
    .map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === slopes.length) return slopes[i - 1];
    const a = slopes[i - 1],
      b = slopes[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points.at(-1)[0]) return points.at(-1)[1];
    let i = 0;
    while (x > points[i + 1][0]) i++;
    const [x0, y0] = points[i],
      [x1, y1] = points[i + 1];
    const dx = x1 - x0,
      t = (x - x0) / dx,
      b = 1 - t;
    return (
      (1 + 2 * t) * b * b * y0 +
      t * b * b * dx * tangents[i] +
      t * t * (3 - 2 * t) * y1 -
      t * t * b * dx * tangents[i + 1]
    );
  };
}

export const belt = profile([
  [-HALF_LENGTH, 1.09],
  [-2.16, 1.094],
  [-1.88, 1.1],
  [-1.53, 1.108],
  [-1.12, 1.129],
  [-0.82, 1.143],
  [0.16, 1.164],
  [0.95, 1.187],
  [1.59, 1.218],
  [1.97, 1.246],
  [2.19, 1.239],
  [HALF_LENGTH, 1.218],
]);
// Cross-car section through the door. The widest part is the shoulder below
// the glass; the lower door turns in above the rocker.
const section = profile([
  [0, -0.056],
  [0.2, -0.037],
  [0.34, -0.02],
  [0.46, -0.018],
  [0.64, -0.007],
  [0.8, 0.012],
  [0.865, 0.019],
  [0.9, 0.016],
  [0.95, 0.0],
  [1, -0.034],
]);
// The R2 nose stands upright to the light bar, then rolls over a tight
// radius into a nearly flat hood. The lower fascia tucks under for approach.
const frontReach = profile([
  [0.23, 2.09],
  [0.31, 2.172],
  [0.4, 2.25],
  [0.475, 2.297],
  [0.55, 2.318],
  [0.6, 2.325],
  [0.69, 2.327],
  [0.74, 2.29],
  [0.8, 2.305],
  [0.851, 2.316],
  [0.935, 2.321],
  [1.0, 2.321],
  [1.05, 2.316],
  [1.08, 2.302],
  [1.1, 2.278],
  [1.115, 2.245],
  [1.13, 2.2],
]);
const rearReach = profile([
  [0.23, 2.105],
  [0.3, 2.160],
  [0.36, 2.206],
  [0.42, 2.252],
  [0.5, 2.297],
  [0.55, 2.312],
  [0.66, 2.327],
  [0.712, 2.325],
  [0.743, 2.304],
  [0.82, 2.313],
  [0.97, 2.325],
  [1.09, 2.326],
  [1.17, 2.322],
  [1.223, 2.315],
  [1.252, 2.297],
  [1.28, 2.26],
]);

function halfWidth(x, y) {
  const t = clamp((y - 0.292) / (belt(x) - 0.292), 0, 1);
  const f = Math.exp(-(((x - frontAxle) / 0.66) ** 2));
  const r = Math.exp(-(((x - rearAxle) / 0.72) ** 2));
  const doors = Math.exp(-(((x + 0.06) / 1.1) ** 4));
  // The fender bulges sit over the axles. Between them the lower door has
  // a shallow scallop, rising slightly toward the rear wheel.
  const waist = 0.49 + 0.055 * x;
  return (
    0.931 +
    section(t) +
    (0.045 * f + 0.042 * r) * Math.sin(Math.PI * t) ** 0.85 -
    0.026 * doors * Math.exp(-(((t - waist) / 0.21) ** 2)) -
    0.012 * (Math.abs(x) / HALF_LENGTH) ** 5
  );
}

// The ends and flanks use the same rounded plan outline. The end panel turns
// through a quarter ellipse into a fore-aft tangent at the side of the car.
function capShape(n, end = 1) {
  const a = Math.abs(n);
  // The nose bows across its whole width; the tail is squarer.
  const flat = end < 0 ? 0.32 : 0.5;
  const angle = (clamp((a - flat) / (1 - flat), 0, 1) * Math.PI) / 2;
  const z = a <= flat ? a : flat + (1 - flat) * Math.sin(angle);
  return { z: Math.sign(n) * z, bend: 1 - Math.cos(angle) };
}
function endDistance(end, y, z, bend) {
  const reach = end === -1 ? frontReach(y) : rearReach(y);
  // The nose turns gradually through the painted fender, with a tighter
  // corner on the separate bumper below. The tail has a squarer plan.
  const painted = T.MathUtils.smoothstep(y, 0.68, 0.81);
  const upper = T.MathUtils.smoothstep(y, 0.86, 0.98);
  // The tail wraps round its corners through the lamp and bumper band, then
  // squares up again under the D-pillars, where the greenhouse sits.
  const tail =
    T.MathUtils.smoothstep(y, 0.5, 0.86) *
    (1 - T.MathUtils.smoothstep(y, 1.12, 1.24));
  const corner =
    end < 0
      ? lerp(lerp(0.088, 0.108, painted), 0.19, upper)
      : lerp(0.119, 0.2, tail);
  const sweep = end < 0 ? 0.11 : 0.075;
  const outerStation = end < 0 ? -frontJoinAt(y) : rearJoin;
  const roundness = Math.min(
    1,
    (reach - outerStation - 0.014) / (corner + sweep),
  );
  return end * (reach - roundness * (sweep * z * z + corner * bend));
}
function facePoint(end, n, y) {
  const shape = capShape(n, end);
  const corner = endDistance(end, y, 1, 1);
  const z = shape.z * halfWidth(corner, y);
  let x = endDistance(end, y, shape.z, shape.bend);
  if (end > 0) {
    const shoulder = T.MathUtils.smoothstep(Math.abs(z), 0.57, 0.77);
    const yy = y - 0.023 * shoulder;
    const lip =
      T.MathUtils.smoothstep(yy, 0.852, 0.959) *
      (1 - T.MathUtils.smoothstep(yy, 1.054, 1.115));
    x -= 0.017 * (1 - shoulder) * lip;
  }
  return V(x, y, z);
}
function sidePoint(x, y, sign) {
  let worldX = x;
  // End mapping finishes before the wheel opening, keeping the axle and
  // fender on the same physical centerline at every height.
  const join = frontJoinAt(y);
  if (x < join)
    worldX = lerp(
      endDistance(-1, y, 1, 1),
      join,
      (x + HALF_LENGTH) / (join + HALF_LENGTH),
    );
  if (x > rearJoin)
    worldX = lerp(
      rearJoin,
      endDistance(1, y, 1, 1),
      (x - rearJoin) / (HALF_LENGTH - rearJoin),
    );
  return V(worldX, y, sign * halfWidth(worldX, y));
}
export function face(end, n, y, offset = 0) {
  const p = facePoint(end, n, y);
  if (!offset) return p;
  const epsilon = 0.0004;
  const tangent = facePoint(end, Math.min(1, n + epsilon), y).sub(
    facePoint(end, Math.max(-1, n - epsilon), y),
  );
  const vertical = facePoint(end, n, y + epsilon).sub(
    facePoint(end, n, y - epsilon),
  );
  return p.addScaledVector(tangent.cross(vertical).normalize(), -end * offset);
}
export function side(x, y, sign, offset = 0) {
  const p = sidePoint(x, y, sign);
  if (!offset) return p;
  const dx = sidePoint(x + 0.0004, y, sign).sub(sidePoint(x - 0.0004, y, sign));
  const dy = sidePoint(x, y + 0.0004, sign).sub(sidePoint(x, y - 0.0004, sign));
  return p.addScaledVector(dx.cross(dy).normalize(), sign * offset);
}
// Distance along the straight flank from the end of the rounded corner.
// A lamp's side return has a physical length even where the body loft's
// longitudinal stations bunch up beside the wheel arch.
export function sideReturn(end, distance, y, sign, offset = 0) {
  const join = end < 0 ? frontJoinAt(y) : rearJoin;
  const corner = endDistance(end, y, 1, 1);
  const span = (corner - join) * end;
  const x =
    distance < span
      ? lerp(end * HALF_LENGTH, join, distance / span)
      : corner - end * distance;
  return side(x, y, sign, offset);
}

function surface(parent, cols, rows, sample, material, id, reverse = false) {
  const coords = [],
    indices = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      sample(i / cols, j / rows).toArray(coords, coords.length);
      if (i === cols || j === rows) continue;
      const a = j * (cols + 1) + i,
        b = a + 1,
        c = a + cols + 1,
        d = c + 1;
      if (reverse) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(coords, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  const obj = new T.Mesh(g, material);
  obj.userData.id = id;
  parent.add(obj);
  return obj;
}

function crown(x, n) {
  // A round fender shoulder rolls into the near-flat hood. Two shallow hood
  // pressings run back from the fascia to the cowl.
  const a = Math.abs(n);
  // End the crown at the inclination of the upper side skin. A full quarter
  // ellipse here has a vertical tangent and leaves a ridge along the hood.
  const shoulder = (Math.sqrt(1 - 0.96 * a ** 6) - 0.2) / 0.8;
  const hood =
    T.MathUtils.smoothstep(x, -2.32, -2.02) *
    (1 - T.MathUtils.smoothstep(x, -1.24, -0.96));
  // A broad shallow valley between two stamped shoulders. Fade the stamping
  // into the nose radius before the hood meets the top of the light strip.
  const swage = Math.exp(-(((a - 0.65) / 0.14) ** 2));
  // The nose is flatter across than the cowl: the fender tops stand nearly
  // level with the hood centre at the light bar.
  const nose = lerp(0.55, 1, T.MathUtils.smoothstep(x, -2.3, -1.5));
  return (
    nose *
    shoulder *
    (0.047 + 0.01 * (1 - a * a) + hood * (0.024 * swage - 0.012 * (1 - a * a)))
  );
}
export function deck(x, n) {
  // Make all four edges coincide with the actual end/flank skins, including
  // the swept-back front corners and the crown of the liftgate.
  const fromFront = clamp((-0.99 - x) / (HALF_LENGTH - 0.99), 0, 1);
  const fromRear = clamp((x - 1.65) / (HALF_LENGTH - 1.65), 0, 1);
  const weight = Math.max(fromFront ** 1.8, fromRear ** 1.8);
  const z = lerp(n, capShape(n, x).z, weight);
  const y = belt(x) + crown(x, z);
  const flank = sidePoint(x, belt(x), 1);
  let worldX = flank.x;
  if (weight) {
    const end = x < 0 ? -1 : 1;
    const edge = sidePoint(end * HALF_LENGTH, belt(end * HALF_LENGTH), 1);
    const capY =
      belt(end * HALF_LENGTH) + crown(end * HALF_LENGTH, capShape(n, end).z);
    worldX += weight * (facePoint(end, n, capY).x - edge.x);
  }
  return V(worldX, y, z * sidePoint(x, y, 1).z);
}

// Cross-sections of the tire opening and the outer edge of the cladding.
// Following each contour as a path preserves the nearly vertical tangents at
// the sill and the broad, flat shoulders above each wheel.
const opening = [
  [-0.527, 0.255],
  [-0.519, 0.452],
  [-0.495, 0.625],
  [-0.448, 0.765],
  [-0.388, 0.847],
  [-0.28, 0.889],
  [-0.135, 0.9],
  [0, 0.903],
  [0.145, 0.9],
  [0.28, 0.888],
  [0.394, 0.842],
  [0.454, 0.756],
  [0.499, 0.607],
  [0.523, 0.434],
  [0.529, 0.276],
];
const molding = [
  [-0.585, 0.526],
  [-0.561, 0.617],
  [-0.52, 0.754],
  [-0.462, 0.86],
  [-0.37, 0.926],
  [-0.27, 0.951],
  [-0.135, 0.961],
  [0, 0.964],
  [0.145, 0.961],
  [0.283, 0.95],
  [0.386, 0.92],
  [0.478, 0.845],
  [0.531, 0.735],
  [0.574, 0.61],
  [0.596, 0.52],
];
const rockerRoll = profile([
  [0, 0],
  [0.16, 0.002],
  [0.32, 0.015],
  [0.63, 0.021],
  [0.77, 0.023],
  [0.89, 0.009],
  [1, 0],
]);
function stations() {
  const samples = [];
  const add = (ix, iy, ox, oy) => samples.push({ ix, iy, ox, oy });
  function lineTo(ix, iy, ox, oy, steps) {
    const a = samples.at(-1);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      add(
        lerp(a.ix, ix, t),
        lerp(a.iy, iy, t),
        lerp(a.ox, ox, t),
        lerp(a.oy, oy, t),
      );
    }
  }
  add(-HALF_LENGTH, 0.365, -HALF_LENGTH, 0.6);
  for (const axle of [frontAxle, rearAxle]) {
    const inner = new T.CatmullRomCurve3(
      opening.map(([x, y]) => V(axle + x, y, 0)),
    );
    const outer = new T.CatmullRomCurve3(
      molding.map(([x, y]) => V(axle + x, y, 0)),
    );
    const i0 = inner.getPoint(0),
      o0 = outer.getPoint(0);
    // The short arch returns drop below the long, level rocker in profile.
    lineTo(
      i0.x - 0.038,
      0.301,
      o0.x - 0.038,
      o0.y,
      axle === frontAxle ? 14 : 44,
    );
    lineTo(i0.x - 0.018, i0.y + 0.003, o0.x - 0.018, o0.y, 3);
    lineTo(i0.x, i0.y, o0.x, o0.y, 2);
    for (let i = 1; i <= 84; i++) {
      const a = inner.getPoint(i / 84),
        b = outer.getPoint(i / 84);
      add(a.x, a.y, b.x, b.y);
    }
    const last = samples.at(-1);
    lineTo(last.ix + 0.012, last.iy, last.ox + 0.012, last.oy, 2);
    lineTo(last.ix + 0.031, 0.301, last.ox + 0.031, last.oy, 3);
  }
  lineTo(HALF_LENGTH, 0.419, HALF_LENGTH, 0.683, 22);
  return samples;
}

function standard(color, metalness, roughness) {
  return new T.MeshStandardMaterial({
    color,
    metalness,
    roughness,
    side: T.DoubleSide,
  });
}

const panelJoints = [
  [[[-0.885, 1.151], [-0.92, 1.075], [-0.942, 0.986], [-0.944, 0.8],
    [-0.922, 0.62], [-0.903, 0.529]], 0.0032, "nav"],
  [[[0.205, 1.181], [0.176, 1.08], [0.183, 0.866], [0.175, 0.625],
    [0.165, 0.524]], 0.0032, "nav"],
  [[[1.154, 1.216], [1.158, 1.11], [1.163, 1.007], [1.15, 0.962],
    [1.065, 0.936], [0.99, 0.898], [0.918, 0.818], [0.865, 0.698],
    [0.813, 0.536]], 0.0034, "history"],
  [[[-2.324, 1.07], [-2.17, 1.074], [-1.91, 1.07], [-1.53, 1.058],
    [-1.19, 1.068], [-0.919, 1.082]], 0.0029, "battery"],
];

// Another model built from this body (see r1t.js) can supply its own door
// shut lines, handles and charge door; the defaults are the R2's.
const R2_HANDLES = [
  [0.016, 1.027, "nav"],
  [0.952, 1.051, "history"],
];
export function buildBody(
  paint,
  { joints = panelJoints, handles = R2_HANDLES, chargeDoor = true } = {},
) {
  const body = new T.Group();
  const trim = standard(0x282a2b, 0.12, 0.48);
  const liner = standard(0x141617, 0.025, 0.88);
  const seam = standard(0x10191b, 0.18, 0.41);
  seam.userData.neonLine = 0.64;
  const handleShadow = standard(0x1d3036, 0.28, 0.31);
  const amber = standard(0xb77a24, 0.27, 0.3);
  const columns = stations();
  const station = (u) => columns[Math.round(u * (columns.length - 1))];

  for (const s of [1, -1]) {
    const reversed = s < 0;
    // Paint and arch cladding meet edge-to-edge; the tire openings are actual
    // cutouts in this sheet, including on the far side during a full orbit.
    surface(
      body,
      columns.length - 1,
      28,
      (u, v) => {
        const p = station(u);
        return side(p.ox, lerp(p.oy, belt(p.ox), v), s);
      },
      paint,
      "battery",
      reversed,
    );
    surface(
      body,
      columns.length - 1,
      20,
      (u, v) => {
        const p = station(u),
          x = lerp(p.ix, p.ox, v),
          y = lerp(p.iy, p.oy, v);
        const sill =
          T.MathUtils.smoothstep(x, frontAxle + 0.48, frontAxle + 0.68) *
          (1 - T.MathUtils.smoothstep(x, rearAxle - 0.71, rearAxle - 0.5));
        const thickness =
          0.009 * (1 - v) +
          0.009 * Math.sin(v * Math.PI) +
          sill * rockerRoll(v);
        return side(x, y, s, thickness);
      },
      trim,
      "battery",
      reversed,
    );
    surface(
      body,
      columns.length - 1,
      5,
      (u, v) => {
        const p = station(u),
          lip = side(p.ix, p.iy, s, 0.009);
        return V(
          lip.x,
          lip.y + 0.006 * Math.sin(v * Math.PI),
          lerp(lip.z, s * 0.653, v),
        );
      },
      liner,
      "battery",
      reversed,
    );
    // Opaque inboard wheel-house wall and flat sealed battery enclosure.
    surface(
      body,
      columns.length - 1,
      1,
      (u, v) => {
        const p = station(u),
          lip = side(p.ix, p.iy, s, 0.009);
        const underside =
          0.265 +
          0.086 *
            (1 - T.MathUtils.smoothstep(p.ix, -HALF_LENGTH, frontAxle - 0.44)) +
          0.113 * T.MathUtils.smoothstep(p.ix, rearAxle + 0.45, HALF_LENGTH);
        return V(
          lip.x,
          lerp(Math.min(underside, p.iy - 0.003), p.iy, v),
          s * 0.653,
        );
      },
      liner,
      "battery",
      reversed,
    );

    function joint(points, width = 0.0032, id = "nav", material = seam) {
      const path = new T.CatmullRomCurve3(points.map(([x, y]) => V(x, y, 0)));
      surface(
        body,
        Math.max(16, points.length * 7),
        2,
        (u, v) => {
          const p = path.getPoint(u),
            t = path.getTangent(u);
          const w = (v - 0.5) * width;
          return side(p.x - w * t.y, p.y + w * t.x, s, 0.0017);
        },
        material,
        id,
        reversed,
      );
    }
    // Door shut lines follow the C-pillar and the rear wheel opening. Their
    // width is measured on the sheet metal, keeping the seams flush at grazing angles.
    for (const [points, width, id] of joints) joint(points, width, id);

    function handle(x, y, id) {
      // Shallow recessed pocket and body-colored flush paddle, wrapped to the door.
      const capsule = (length, height, offset, mat, shift) => {
        surface(
          body,
          32,
          4,
          (u, v) => {
            const xx = ((u * 2 - 1) * length) / 2;
            const cap = clamp(
              (Math.abs(xx) - (length - height) / 2) / (height / 2),
              0,
              1,
            );
            const span = height * 0.5 * Math.sqrt(1 - cap * cap);
            return side(
              x + xx,
              y + (v * 2 - 1) * span + shift,
              s,
              offset + 0.0015 * Math.sin(Math.PI * v),
            );
          },
          mat,
          id,
          reversed,
        );
      };
      capsule(0.157, 0.03, 0.0027, handleShadow, 0);
      capsule(0.145, 0.02, 0.0049, paint, 0.0004);
    }
    for (const [x, y, id] of handles) handle(x, y, id);

    const marker = (x, y, dx, dy) => {
      const length = Math.hypot(dx, dy),
        wx = (-dy / length) * 0.005,
        wy = (dx / length) * 0.005;
      surface(
        body,
        8,
        2,
        (u, v) =>
          side(
            x + dx * u + wx * (v * 2 - 1),
            y + dy * u + wy * (v * 2 - 1),
            s,
            0.022,
          ),
        amber,
        "battery",
        reversed,
      );
    };
    marker(frontAxle - 0.523, 0.643, 0.026, 0.079);
    marker(frontAxle + 0.494, 0.664, 0.049, 0.001);

    if (s > 0 && chargeDoor) {
      joint(
        [
          [1.91, 0.892],
          [2.055, 0.895],
          [2.106, 0.884],
          [2.115, 0.853],
          [2.118, 0.759],
          [2.107, 0.729],
          [2.08, 0.721],
          [1.957, 0.723],
        ],
        0.0028,
        "battery",
      );
    }
  }

  surface(
    body,
    76,
    56,
    (u, v) =>
      deck(lerp(-HALF_LENGTH, HALF_LENGTH, u), Math.sin(Math.PI * (v - 0.5))),
    paint,
    "battery",
    true,
  );
  // Four compass points on a flush enamel diamond. Sample the hood for
  // every vertex so the crest follows the actual stamping.
  const enamel = standard(0x303335, 0.46, 0.29),
    nickel = standard(0xb8b5a8, 0.76, 0.27);
  function crest(x, z, raise) {
    const p = deck(-2.043 + x, z / 0.908);
    p.y += raise;
    return p;
  }
  surface(
    body,
    6,
    8,
    (u, v) =>
      crest(
        (2 * v - 1) * 0.04,
        (2 * u - 1) * 0.045 * (1 - Math.abs(2 * v - 1)),
        0.0018,
      ),
    nickel,
    "battery",
  );
  surface(
    body,
    6,
    8,
    (u, v) =>
      crest(
        (2 * v - 1) * 0.034,
        (2 * u - 1) * 0.038 * (1 - Math.abs(2 * v - 1)),
        0.0024,
      ),
    enamel,
    "battery",
  );
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      surface(
        body,
        2,
        2,
        (u, v) => {
          const x = lerp(0.003, 0.028, u) * (1 - v) + lerp(0.003, 0.01, u) * v;
          const z = lerp(0.03, 0.003, u) * (1 - v) + lerp(0.011, 0.003, u) * v;
          return crest(sx * x, sz * z, 0.0029);
        },
        nickel,
        "battery",
      );
    }
  for (const end of [-1, 1]) {
    const x = end * HALF_LENGTH;
    surface(
      body,
      104,
      42,
      (u, v) => {
        const n = u * 2 - 1,
          top = belt(x) + crown(x, capShape(n, end).z);
        return facePoint(
          end,
          n,
          lerp(0.36 + (end > 0 ? 0.075 : 0.044) * n * n, top, v),
        );
      },
      paint,
      end === 1 ? "history" : "battery",
      end > 0,
    );
  }
  surface(
    body,
    8,
    4,
    (u, v) => V(lerp(-2.0, 1.97, u), 0.264, lerp(-0.7, 0.7, v)),
    liner,
    "battery",
  );
  return body;
}

// Painted strokes follow the same surface samplers as the body panels.
// They live on a separate group so the studio finish and raycasts use the base model.
export function buildBodyInk({ joints = panelJoints } = {}) {
  const group = new T.Group();
  const dark = [], light = [];

  function stroke(vertices, project, points, width, pressure, seed) {
    const curve = new T.CatmullRomCurve3(points.map(([x, y]) => V(x, y, 0)));
    const steps = Math.max(12, Math.ceil(curve.getLength() * 36));
    let previous;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = curve.getPoint(t);
      const { x, y } = curve.getTangent(t);
      const wobble = 0.31 * Math.sin(t * 23 + seed) + 0.11 * Math.sin(t * 91 + seed);
      const taper = Math.sin(t * Math.PI) ** 0.65;
      const halfWidth = width * (1 + wobble) * lerp(pressure, 1, taper) / 2;
      const jitter = width * 0.25 * wobble;
      const place = (edge) => project(p.x - y * edge, p.y + x * edge);
      const low = place(jitter - halfWidth);
      const high = place(jitter + halfWidth);
      if (previous) {
        const [a, b] = previous;
        for (const vertex of [a, b, low, low, b, high]) vertex.toArray(vertices, vertices.length);
      }
      previous = [low, high];
    }
  }

  for (const sign of [-1, 1]) {
    const flank = (x, y) => side(x, y, sign, 0.006);
    const hood = (x, n) => {
      const p = deck(x, sign * n);
      p.y += 0.004;
      return p;
    };
    for (const [points] of joints) stroke(dark, flank, points, 0.022, 0.64, sign + points[0][0]);

    for (const axle of [frontAxle, rearAxle]) {
      const arch = molding.map(([x, y]) => [axle + x, y + 0.013]);
      stroke(dark, flank, arch, 0.031, 0.55, axle + sign);
      const crest = arch.slice(3, 11).map(([x, y]) => [x, y + 0.031]);
      stroke(light, flank, crest, 0.027, 0.09, axle - sign);
    }

    // The longer marks follow pressed metal. Shorter hatch groups break away from it.
    const shoulder = [-0.84, -0.39, 0.34, 0.99, 1.52, 1.99];
    stroke(dark, flank, shoulder.map((x) => [x, belt(x) - 0.025]), 0.025, 0.12, sign + 2);
    stroke(light, flank, [[-0.77, 1.079], [-0.56, 1.093], [-0.22, 1.103], [0.05, 1.118]], 0.043, 0.04, sign);
    stroke(light, flank, [[0.26, 1.127], [0.55, 1.145], [0.87, 1.147], [1.04, 1.163]], 0.034, 0.09, -sign);
    stroke(dark, flank, [[-0.87, 0.606], [-0.61, 0.577], [-0.18, 0.578], [0.34, 0.61], [0.69, 0.648]], 0.024, 0.12, sign);
    for (const [x, y, length] of [[-1.13, 1.018, 0.091], [-1.08, 1.024, 0.102], [-1.027, 1.027, 0.068], [1.77, 1.128, 0.086], [1.822, 1.121, 0.067]]) {
      stroke(dark, flank, [[x, y], [x - 0.014, y - length * 0.47], [x - 0.035, y - length]], 0.018, 0.13, x + sign);
    }

    stroke(dark, hood, [[-2.29, 0.78], [-1.94, 0.75], [-1.57, 0.74], [-1.26, 0.7], [-1.03, 0.66]], 0.032, 0.35, sign);
    stroke(light, hood, [[-2.24, 0.7], [-1.95, 0.67], [-1.61, 0.66], [-1.43, 0.63]], 0.059, 0.08, -sign);
    stroke(light, hood, [[-2.25, 0.57], [-2.13, 0.551], [-1.99, 0.54]], 0.023, 0.14, sign);
    stroke(dark, hood, [[-1.48, 0.85], [-1.33, 0.83], [-1.19, 0.82]], 0.025, 0.10, sign + 4);

    for (const end of [-1, 1]) {
      const fascia = (n, y) => face(end, n * sign, y, 0.006);
      const y = end < 0 ? 0.796 : 0.919;
      stroke(dark, fascia, [[0.06, y], [0.27, y - 0.008], [0.53, y], [0.83, y - 0.026]], 0.023, 0.12, end + sign);
      stroke(light, fascia, [[0.36, y + 0.028], [0.56, y + 0.022], [0.76, y + 0.01]], 0.027, 0.08, end - sign);
    }
  }

  for (const [vertices, color] of [[dark, 0x10121b], [light, 0xc2e4e4]]) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    const ink = new T.Mesh(geometry, new T.MeshBasicMaterial({
      color, side: T.DoubleSide, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    }));
    ink.renderOrder = 1;
    group.add(ink);
  }
  return group;
}
