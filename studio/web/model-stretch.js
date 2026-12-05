// Smoothly re-proportion parts sculpted in another model's coordinates (see
// r1t.js). Length and height each follow a curve through matching stations,
// so a part can keep its own size near the axles while the cabin, hood and
// overhangs stretch. Width scales evenly, or `z(y, x)` gives the width scale
// and its slopes [scale, along y, along x] (for a greenhouse and tail that
// narrow more than the source model's). An optional `lift(x, y)` adds a
// height offset that varies along the car (for a lower hood or a flat bed
// rail); it takes the part's own coordinates. An optional `shift(x, y, z)`
// moves points along the car by an amount that can vary across it too (for
// a flatter nose); with it, normals follow the mapping's full Jacobian. Give
// `shiftBefore`, the R2 x behind which the shift is zero, to keep the rest of
// the car on the faster path.
// Everything stays smooth, so reflections travel across the stretched
// panels without creases.
import * as T from "./vendor/three.module.min.js";

// A smooth curve through [from, to, slope] stations, straight beyond the ends.
// Returns [value, slope] at x.
export function curve(stations) {
  return (x) => {
    const first = stations[0],
      last = stations.at(-1);
    if (x <= first[0]) return [first[1] + (x - first[0]) * first[2], first[2]];
    if (x >= last[0]) return [last[1] + (x - last[0]) * last[2], last[2]];
    let i = 0;
    while (x > stations[i + 1][0]) i++;
    const [x0, y0, m0] = stations[i],
      [x1, y1, m1] = stations[i + 1];
    const h = x1 - x0,
      t = (x - x0) / h;
    const t2 = t * t,
      t3 = t2 * t;
    const value =
      (2 * t3 - 3 * t2 + 1) * y0 +
      (t3 - 2 * t2 + t) * h * m0 +
      (-2 * t3 + 3 * t2) * y1 +
      (t3 - t2) * h * m1;
    const slope =
      ((6 * t2 - 6 * t) * y0) / h +
      (3 * t2 - 4 * t + 1) * m0 +
      ((-6 * t2 + 6 * t) * y1) / h +
      (3 * t2 - 2 * t) * m1;
    return [value, slope];
  };
}

const lift = (map, x, y) => (map.lift ? map.lift(x, y) : 0);

// Width scale and its slopes along y and x.
const width = (map, x, y) => (typeof map.z === "function" ? map.z(y, x) : [map.z, 0, 0]);

// Map a point: { x, y } stations as curves, z a scale or a curve over height.
export function stretchPoint(map, x, y, z) {
  if (shifted(map, x)) return new T.Vector3(...mapPoint(map, x, y, z));
  return new T.Vector3(map.x(x)[0], map.y(y)[0] + lift(map, x, y), z * width(map, x, y)[0]);
}

// Whether a point at x is moved by the map's `shift`. `shiftBefore` (R2 x)
// says where the shift ends, so the rest of the car takes the faster path.
const shifted = (map, x) => map.shift && !(x > (map.shiftBefore ?? Infinity) + 1e-3);
// The whole mapping, for maps with a `shift`.
function mapPoint(map, x, y, z) {
  return [
    map.x(x)[0] + map.shift(x, y, z),
    map.y(y)[0] + lift(map, x, y),
    z * width(map, x, y)[0],
  ];
}
const jacobian = new T.Matrix3();
function shiftedNormal(map, p, n) {
  const h = 1e-4;
  const d = (dx, dy, dz) => {
    const a = mapPoint(map, p.x + dx, p.y + dy, p.z + dz),
      b = mapPoint(map, p.x - dx, p.y - dy, p.z - dz);
    return a.map((v, i) => (v - b[i]) / (2 * h));
  };
  const [cx, cy, cz] = [d(h, 0, 0), d(0, h, 0), d(0, 0, h)];
  jacobian.set(cx[0], cy[0], cz[0], cx[1], cy[1], cz[1], cx[2], cy[2], cz[2]);
  return n.applyMatrix3(jacobian.invert().transpose()).normalize();
}

// Re-proportion every mesh under `root` in place. Transforms are baked into
// the geometry first; shared geometry is copied so each mesh moves once.
export function stretch(root, map) {
  root.updateMatrixWorld(true);
  const seen = new Set();
  const p = new T.Vector3(),
    n = new T.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (seen.has(o.geometry)) o.geometry = o.geometry.clone();
    seen.add(o.geometry);
    const g = o.geometry;
    g.applyMatrix4(o.matrixWorld);
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.set(1, 1, 1);
    o.updateMatrix();
    const position = g.attributes.position,
      normal = g.attributes.normal;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      // Where the shift is zero its slope is too (it eases in), so the
      // faster path gives the same result.
      if (shifted(map, p.x) && map.shift(p.x, p.y, p.z) !== 0) {
        if (normal) {
          n.fromBufferAttribute(normal, i);
          shiftedNormal(map, p, n);
          normal.setXYZ(i, n.x, n.y, n.z);
        }
        position.setXYZ(i, ...mapPoint(map, p.x, p.y, p.z));
        continue;
      }
      const [x, dx] = map.x(p.x),
        [y, dy] = map.y(p.y);
      const up = lift(map, p.x, p.y);
      const [w, dw, dwx] = width(map, p.x, p.y);
      if (normal) {
        // Normals follow the inverse transpose of the stretch. The lift
        // tilts them by its slope along the car and adds to the height scale.
        const h = 1e-4;
        const along = map.lift ? (lift(map, p.x + h, p.y) - lift(map, p.x - h, p.y)) / (2 * h) : 0;
        const tall = dy + (map.lift ? (lift(map, p.x, p.y + h) - lift(map, p.x, p.y - h)) / (2 * h) : 0);
        n.fromBufferAttribute(normal, i);
        if (dw || dwx) {
          // Width that changes along the car or with height also tilts normals.
          const nz = n.z / w,
            ny = (n.y - p.z * dw * nz) / tall;
          n.set((n.x - along * ny - p.z * dwx * nz) / dx, ny, nz).normalize();
        } else n.set(n.x / dx - (along * n.y) / (dx * tall), n.y / tall, n.z / w).normalize();
        normal.setXYZ(i, n.x, n.y, n.z);
      }
      position.setXYZ(i, x, y + up, p.z * w);
    }
    position.needsUpdate = true;
    if (normal) normal.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
  });
  root.updateMatrixWorld(true);
  return root;
}

// Remap distances from a wheel's axle (its local x–y plane) with `f`, a curve
// as above, for example to fit a smaller rim inside the same tyre. Each mesh
// gets its own copy of the geometry with its offset baked in.
export function radial(wheel, f) {
  wheel.updateMatrix();
  const p = new T.Vector3(),
    n = new T.Vector3();
  for (const o of [...wheel.children]) {
    if (!o.isMesh) continue;
    o.updateMatrix();
    o.geometry = o.geometry.clone();
    const g = o.geometry;
    g.applyMatrix4(o.matrix);
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.set(1, 1, 1);
    const position = g.attributes.position,
      normal = g.attributes.normal;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      const r = Math.hypot(p.x, p.y);
      const [to, slope] = f(r);
      const k = r > 1e-6 ? to / r : f(1e-6)[1];
      if (normal && r > 1e-6) {
        n.fromBufferAttribute(normal, i);
        const cx = p.x / r,
          cy = p.y / r;
        const along = n.x * cx + n.y * cy,
          across = -n.x * cy + n.y * cx;
        const a = along / slope,
          c = across / k;
        n.set(a * cx - c * cy, a * cy + c * cx, n.z).normalize();
        normal.setXYZ(i, n.x, n.y, n.z);
      }
      position.setXYZ(i, p.x * k, p.y * k, p.z);
    }
    position.needsUpdate = true;
    if (normal) normal.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
  }
  return wheel;
}
