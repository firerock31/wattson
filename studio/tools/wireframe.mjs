// Generates a model's loading drawing (for the R2, studio/web/wireframe-r2.svg):
// a hidden-line drawing of the 3D model from the viewer's opening camera angle.
// The studio shows it while the 3D model loads. Silhouettes and lights lead the
// finer nose-to-tail linework.
//
// Run from the repository root after changing a model or the opening camera,
// naming the model (an id from models.js; the default is r2):
//   node studio/tools/wireframe.mjs r2
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as T from "../web/vendor/three.module.min.js";
import { createCar, frameCamera, placeCamera, ORBIT } from "../web/vehicle.js";
import { DEFAULT_MODEL, MODELS } from "../web/models.js";
import { paintById } from "../web/paints.js";

const wanted = process.argv[2] ?? DEFAULT_MODEL.id;
const entry = MODELS.find((m) => m.id === wanted);
if (!entry) {
  console.error(`Unknown model "${wanted}". Use one of: ${MODELS.map((m) => m.id).join(", ")}.`);
  process.exit(1);
}
const model = (await entry.load()).default;
const OUT = fileURLToPath(new URL(`../web/${entry.drawing}`, import.meta.url));
const CREASE = Math.cos(T.MathUtils.degToRad(32)); // draw sharper folds
const DEPTH_TOLERANCE = 0.015; // metres
const GROUPS = 10; // draw-in stagger buckets, nose to tail
const timing = {
  outline: { delay: 0, stagger: 9 },
  lamps: { delay: 60, stagger: 8 },
  detail: { delay: 160, stagger: 16 },
};

// The viewer scales the car with the card's width when the card is narrow and
// with its height when it is wide. At the crossover ratio both agree, so a
// drawing made there and shown with object-fit: contain matches at any size.
const camera = new T.PerspectiveCamera(18, 1, 0.1, 100);
let lo = 1,
  hi = 4;
const fitAt = (a) => frameCamera(camera, a, model)(ORBIT.elevation);
const narrow = fitAt(1);
for (let i = 0; i < 40; i++) {
  const mid = (lo + hi) / 2;
  if (fitAt(mid) < narrow - 1e-6) hi = mid;
  else lo = mid;
}
const ASPECT = lo;
const W = 1600,
  H = Math.round(W / ASPECT);
const fitFor = frameCamera(camera, ASPECT, model);
placeCamera(camera, ORBIT.azimuth, ORBIT.elevation, new T.Vector3(...model.focus));
camera.zoom = fitFor(ORBIT.elevation);
camera.updateProjectionMatrix();
const eye = camera.position.clone();
const view = camera.matrixWorldInverse;

const { car } = createCar(model, paintById(model.id));
car.updateMatrixWorld(true);

// Project to SVG pixels; depth is distance along the view axis.
const tmp = new T.Vector3();
function screen(p) {
  const d = -tmp.copy(p).applyMatrix4(view).z;
  tmp.copy(p).project(camera);
  return [(tmp.x + 1) * 0.5 * W, (1 - tmp.y) * 0.5 * H, d];
}

// Gather triangles of every mesh in world space.
const meshes = [];
car.traverse((o) => {
  if (!o.isMesh) return;
  const g = o.geometry,
    pos = g.attributes.position,
    nrm = g.attributes.normal,
    idx = g.index;
  // Matte rubber (the tires) gets outlines only, not every tread block.
  const soft = o.material.roughness >= 0.8 && o.material.metalness < 0.05;
  const lamp = o.material.emissiveIntensity >= 0.2 && o.material.emissive?.getHex() > 0;
  const normals = [];
  const normalMatrix = new T.Matrix3().getNormalMatrix(o.matrixWorld);
  for (let i = 0; i < pos.count; i++)
    normals.push(new T.Vector3().fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize());
  const count = idx ? idx.count : pos.count;
  const at = (i) => (idx ? idx.getX(i) : i);
  const world = [];
  const projected = [];
  for (let i = 0; i < pos.count; i++) {
    const p = new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
    world.push(p);
    projected.push(screen(p));
  }
  const tris = [];
  for (let i = 0; i < count; i += 3) tris.push([at(i), at(i + 1), at(i + 2)]);
  meshes.push({ world, projected, normals, tris, soft, lamp });
});

// Software depth buffer for hidden-line removal.
const zbuf = new Float32Array(W * H).fill(Infinity);
function raster(a, b, c) {
  const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
  const maxX = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  if (minX > maxX || minY > maxY) return;
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) return;
  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5;
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
      const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
      const k = y * W + x;
      if (z < zbuf[k]) zbuf[k] = z;
    }
  }
}
for (const m of meshes)
  for (const [i, j, k] of m.tris) raster(m.projected[i], m.projected[j], m.projected[k]);

// Feature edges: open borders and folds sharper than CREASE. Outlines of
// smooth surfaces are traced separately below.
const key = (p) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`;
const segments = [];
const ab = new T.Vector3(),
  ac = new T.Vector3();
for (const m of meshes) {
  const ids = new Map(),
    canon = m.world.map((p) => {
      const k = key(p);
      if (!ids.has(k)) ids.set(k, ids.size);
      return ids.get(k);
    });
  const edges = new Map();
  for (const [i, j, k] of m.tris) {
    const a = m.world[i],
      b = m.world[j],
      c = m.world[k];
    const n = ab.subVectors(b, a).cross(ac.subVectors(c, a));
    if (n.lengthSq() < 1e-14) continue;
    n.normalize();
    const facing = n.dot(tmp.subVectors(eye, a)) > 0;
    const normal = n.clone();
    for (const [u, v] of [[i, j], [j, k], [k, i]]) {
      const cu = canon[u],
        cv = canon[v];
      if (cu === cv) continue;
      const ek = cu < cv ? `${cu}_${cv}` : `${cv}_${cu}`;
      if (!edges.has(ek)) edges.set(ek, { u, v, faces: [] });
      edges.get(ek).faces.push({ normal, facing });
    }
  }
  if (!m.soft)
    for (const e of edges.values()) {
      const f = e.faces;
      let draw = f.length === 1;
      if (!draw && f.length === 2)
        draw = Math.abs(f[0].normal.dot(f[1].normal)) < CREASE;
      if (draw) segments.push([m.projected[e.u], m.projected[e.v], m.lamp ? "lamps" : "detail"]);
    }
  // Smooth outlines: where the interpolated surface normal turns edge-on to
  // the eye. Unlike facet silhouettes, these run continuously along a curve.
  const facing = m.world.map((p, i) => m.normals[i].dot(tmp.subVectors(eye, p).normalize()));
  for (const [i, j, k] of m.tris) {
    const hits = [];
    for (const [u, v] of [[i, j], [j, k], [k, i]]) {
      const fu = facing[u],
        fv = facing[v];
      if ((fu > 0) === (fv > 0)) continue;
      const t = fu / (fu - fv);
      hits.push(screen(new T.Vector3().lerpVectors(m.world[u], m.world[v], t)));
    }
    if (hits.length === 2) segments.push([hits[0], hits[1], m.lamp ? "lamps" : "outline"]);
  }
}

// Keep only the visible stretches of each edge.
const visible = [];
// A point on an outline sits where its own surface meets whatever lies
// behind, so test it against the farthest of the neighbouring pixels: a line
// is hidden only when everything around it is nearer to the camera.
function seen(x, y, z) {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  let farthest = -Infinity;
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const xx = xi + dx,
      yy = yi + dy;
    if (xx < 0 || yy < 0 || xx >= W || yy >= H) return true;
    farthest = Math.max(farthest, zbuf[yy * W + xx]);
  }
  return z <= farthest + DEPTH_TOLERANCE;
}
for (const [a, b, layer] of segments) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 0.4) continue;
  const steps = Math.max(1, Math.ceil(len / 0.75));
  let start = null,
    last = null;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    if (seen(p[0], p[1], p[2])) {
      if (!start) start = p;
      last = p;
    } else if (start) {
      visible.push([start, last, layer]);
      start = null;
    }
  }
  if (start) visible.push([start, last, layer]);
}

// Chain touching segments into longer paths.
const q = (v) => Math.round(v * 2) / 2;
const pk = (p, layer) => `${layer}:${q(p[0])},${q(p[1])}`;
const ends = new Map();
visible.forEach(([a, b, layer], i) => {
  for (const p of [a, b]) {
    const k = pk(p, layer);
    if (!ends.has(k)) ends.set(k, []);
    ends.get(k).push(i);
  }
});
const used = new Uint8Array(visible.length);
const paths = [];
function extend(chain, tail, layer) {
  for (;;) {
    const list = ends.get(pk(tail, layer)) || [];
    const next = list.find((i) => !used[i]);
    if (next === undefined) return tail;
    used[next] = 1;
    const [a, b] = visible[next];
    tail = pk(a, layer) === pk(tail, layer) ? b : a;
    chain.push(tail);
  }
}
visible.forEach(([a, b, layer], i) => {
  if (used[i]) return;
  used[i] = 1;
  const forward = [a, b];
  extend(forward, b, layer);
  const backward = [];
  extend(backward, a, layer);
  const chain = backward.reverse().concat(forward);
  const length = chain.reduce(
    (n, p, j) => (j ? n + Math.hypot(p[0] - chain[j - 1][0], p[1] - chain[j - 1][1]) : 0),
    0,
  );
  if (length >= 1.2) paths.push({ chain, layer });
});

// Bucket paths left to right (the opening view puts the nose on the left).
const xs = paths.map(({ chain }) => Math.min(...chain.map((p) => p[0])));
const minX = Math.min(...xs),
  maxX = Math.max(...xs);
const groups = Object.fromEntries(Object.keys(timing).map((layer) =>
  [layer, Array.from({ length: GROUPS }, () => [])]));
// Drop points that sit within SIMPLIFY px of the line through their
// neighbours (Douglas–Peucker): the drawing looks the same with far fewer.
const SIMPLIFY = 0.25;
function simplify(points) {
  if (points.length < 3) return points;
  const [ax, ay] = points[0],
    [bx, by] = points.at(-1);
  const dx = bx - ax,
    dy = by - ay,
    len = Math.hypot(dx, dy);
  let far = 0,
    at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i];
    const d = len > 1e-9 ? Math.abs(dy * (px - ax) - dx * (py - ay)) / len : Math.hypot(px - ax, py - ay);
    if (d > far) [far, at] = [d, i];
  }
  if (far <= SIMPLIFY) return [points[0], points.at(-1)];
  return simplify(points.slice(0, at + 1)).slice(0, -1).concat(simplify(points.slice(at)));
}
// One decimal, no leading zero: 0.5 → .5, -0.5 → -.5.
const num = (v) => {
  const s = (Math.round(v * 10) / 10).toString();
  return s === "-0" ? "0" : s.replace(/^(-?)0\./, "$1.");
};
// Path data with every point after the first relative to the one before,
// measured between rounded points so the line never drifts.
function pathData(chain) {
  const pts = simplify(chain).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  let d = `M${num(pts[0][0])} ${num(pts[0][1])}`;
  for (let j = 1; j < pts.length; j++) {
    const x = num(pts[j][0] - pts[j - 1][0]),
      y = num(pts[j][1] - pts[j - 1][1]);
    d += `${j === 1 ? "l" : x.startsWith("-") ? "" : " "}${x}${y.startsWith("-") ? "" : " "}${y}`;
  }
  return d;
}
paths.forEach(({ chain, layer }, i) => {
  const g = Math.min(GROUPS - 1, Math.floor(((xs[i] - minX) / (maxX - minX + 1e-9)) * GROUPS));
  groups[layer][g].push(pathData(chain));
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" fill="none">
<style>
path{stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke;stroke-dasharray:1;stroke-dashoffset:1;animation:draw .38s cubic-bezier(.4,0,.2,1) var(--delay) forwards}
.outline{stroke:#263a32;stroke-opacity:.66;stroke-width:1.05}
.lamps{stroke:#385749;stroke-opacity:.8;stroke-width:1.1}
.detail{stroke:#2c3d36;stroke-opacity:.39;stroke-width:.8}
@keyframes draw{to{stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){path{animation:none;stroke-dashoffset:0}}
</style>
${Object.entries(groups).flatMap(([layer, buckets]) => buckets.map((g, i) => {
  const { delay, stagger } = timing[layer];
  return `<g class="${layer}" style="--delay:${delay + i * stagger}ms">${g.map((d) => `<path pathLength="1" d="${d}"/>`).join("")}</g>`;
})).join("\n")}
</svg>
`;
writeFileSync(OUT, svg);
console.log(
  `${entry.drawing}: ${paths.length} paths from ${visible.length} visible segments, ` +
    `${(svg.length / 1024).toFixed(0)} KB, ${W}x${H} (aspect ${ASPECT.toFixed(3)})`,
);
