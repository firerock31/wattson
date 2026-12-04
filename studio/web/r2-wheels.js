// R2 21-inch split-spoke wheels. Metres, wheel-local +Z points outboard.
// All surfaces are geometry so the rim openings, brake and tread retain their
// depth in a side view, a three-quarter view, and from inside the wheel well.
import * as THREE from "./vendor/three.module.min.js";

const TAU = Math.PI * 2;
const TIRE_RADIUS = 0.4064;
// The catalog wheel size is measured at the bead seat. The machined outer
// flange is visible beyond it when the wheel is used as a profile reference.
const BEAD_RADIUS = 0.2667;
const FLANGE = 0.015;
const RIM_RADIUS = BEAD_RADIUS + FLANGE;
const TREAD_REPEAT = 64;

const finish = (color, metalness, roughness) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness });

function addMesh(parent, geometry, material) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.id = parent.userData.id;
  parent.add(mesh);
  return mesh;
}

// Cross-section of one closed casing from the exterior bead, across the crown,
// to the interior bead. Longitudinal drainage channels are cut into the crown.
function tireGeometry(centerY) {
  const side = [
    [0.261, 0.102],
    [0.266, 0.113],
    [0.275, 0.119],
    [0.283, 0.122],
    [0.293, 0.125],
    [0.296, 0.1268],
    [0.299, 0.1261],
    [0.316, 0.13],
    [0.34, 0.1325],
    [0.352, 0.1322],
    [0.355, 0.1325],
    [0.357, 0.1316],
    [0.372, 0.126],
    [0.386, 0.117],
    [0.397, 0.104],
    [0.402, 0.095],
  ].map(([r, z]) => [
    r + FLANGE * (1 - THREE.MathUtils.smoothstep(r, 0.268, 0.36)),
    z,
  ]);
  const crown = [];
  const stations = [0.092, 0.086, 0, -0.086, -0.092];
  for (const groove of [-0.073, -0.026, 0.026, 0.073]) {
    for (const edge of [-0.005, -0.002, 0, 0.002, 0.005])
      stations.push(groove + edge);
  }
  for (const z of stations.sort((a, b) => b - a)) {
    let radius = TIRE_RADIUS - 0.0037 * (Math.abs(z) / 0.092) ** 3;
    for (const groove of [-0.073, -0.026, 0.026, 0.073]) {
      const t = THREE.MathUtils.clamp(
        (0.004 - Math.abs(z - groove)) / 0.0018,
        0,
        1,
      );
      radius -= t * 0.0048;
    }
    crown.push([radius, z]);
  }
  const profile = [
    ...side,
    ...crown,
    ...side.map(([r, z]) => [r, -z]).reverse(),
    side[0],
  ];
  const treadStations = [0, 0.09, 0.61, 0.91];
  const segments = TREAD_REPEAT * treadStations.length;
  const coordinates = [],
    indices = [];
  for (let j = 0; j < profile.length; j++) {
    const [r, z] = profile[j];
    const shoulder = THREE.MathUtils.smoothstep(r, 0.354, 0.401);
    for (let i = 0; i < segments; i++) {
      // Vary the phase across the carcass to make the transverse cuts follow
      // the shoulder. A cut always stays inside the outer radius of the tire.
      const withinBlock = i % treadStations.length;
      const pitch =
        Math.floor(i / treadStations.length) + treadStations[withinBlock];
      const lane = Math.floor((z + 0.105) / 0.047);
      const phase = 0.26 * (lane % 2) + 0.43 * (z / 0.13) ** 2;
      const theta = (TAU * (pitch + phase)) / TREAD_REPEAT;
      const incision = withinBlock === 0 ? 0.0038 : 0;
      const radius = r - shoulder * incision;
      const y = radius * Math.sin(theta);
      // A narrow flattened contact patch, continuous with both sidewalls.
      coordinates.push(
        radius * Math.cos(theta),
        Math.max(y, -centerY + 0.001),
        z,
      );
      if (j === profile.length - 1) continue;
      const a = j * segments + i;
      const b = j * segments + ((i + 1) % segments);
      indices.push(a, a + segments, b, b, a + segments, b + segments);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(coordinates, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Revolve a closed profile around the wheel axle. The duplicate ring at the
// seam produced by LatheGeometry is welded in its normal calculations.
function lathe(profile, segments = 72) {
  return new THREE.LatheGeometry(
    profile.map(([r, z]) => new THREE.Vector2(r, z)),
    segments,
  ).rotateX(Math.PI / 2);
}

// A complete forged face with five forked spokes. Its fifteen apertures share
// the centre casting and outer lip, including the slim pocket near each rim edge.
// Coordinates are normalized to the radius. The paths are drawn explicitly so
// the spokes preserve the distinctive Y junction and the valve-side insert.
function aperture(outline, kind, angle, inset) {
  const radius = RIM_RADIUS;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const center = kind === "main" ? 0.58 : kind === "triangle" ? 0.65 : 0.89;
  const point = (x, y) => {
    x *= inset;
    y = center + (y - center) * inset;
    return [(x * cos - y * sin) * radius, (x * sin + y * cos) * radius];
  };
  const path = new THREE.Path();
  const move = (x, y) => path.moveTo(...point(x, y));
  const line = (x, y) => path.lineTo(...point(x, y));
  const quad = (x1, y1, x2, y2) =>
    path.quadraticCurveTo(...point(x1, y1), ...point(x2, y2));
  const bez = (x1, y1, x2, y2, x3, y3) =>
    path.bezierCurveTo(...point(x1, y1), ...point(x2, y2), ...point(x3, y3));
  if (kind === "main") {
    move(0, 0.139);
    bez(-0.033, 0.14, -0.052, 0.168, -0.073, 0.205);
    line(-0.148, 0.322);
    quad(-0.186, 0.375, -0.186, 0.451);
    line(-0.182, 0.867);
    quad(-0.18, 0.931, -0.144, 0.939);
    bez(-0.056, 0.955, 0.056, 0.955, 0.144, 0.939);
    quad(0.18, 0.931, 0.182, 0.867);
    line(0.186, 0.451);
    quad(0.186, 0.375, 0.148, 0.322);
    line(0.073, 0.205);
    bez(0.052, 0.168, 0.033, 0.14, 0, 0.139);
  } else if (kind === "triangle") {
    move(0, 0.487);
    quad(-0.035, 0.486, -0.056, 0.518);
    line(-0.25, 0.779);
    quad(-0.264, 0.804, -0.226, 0.804);
    line(0.226, 0.804);
    quad(0.264, 0.804, 0.25, 0.779);
    line(0.056, 0.518);
    quad(0.035, 0.486, 0, 0.487);
  } else {
    move(-0.193, 0.854);
    quad(-0.214, 0.854, -0.225, 0.873);
    line(-0.243, 0.901);
    quad(-0.251, 0.92, -0.217, 0.926);
    quad(0, 0.985, 0.217, 0.926);
    quad(0.251, 0.92, 0.243, 0.901);
    line(0.225, 0.873);
    quad(0.214, 0.854, 0.193, 0.854);
    line(-0.193, 0.854);
  }
  path.closePath();
  outline.holes.push(path);
}

function machinedFace(inset) {
  const shape = new THREE.Shape();
  const steps = 100;
  shape.moveTo(RIM_RADIUS, 0);
  for (let i = 1; i < steps; i++)
    shape.lineTo(
      RIM_RADIUS * Math.cos((i * TAU) / steps),
      RIM_RADIUS * Math.sin((i * TAU) / steps),
    );
  shape.closePath();
  for (let i = 0; i < 5; i++) {
    const a = (TAU * i) / 5;
    aperture(shape, "main", a, inset);
    aperture(shape, "triangle", a + Math.PI / 5, inset);
    aperture(shape, "outer", a + Math.PI / 5, inset);
  }
  return shape;
}

// A shallow dish is characteristic of this wheel. The machined face curves
// outward through each shoulder, and back toward the seating lip at the rim.
function dish(x, y) {
  const t = Math.min(Math.hypot(x, y) / RIM_RADIUS, 1);
  const span =
    THREE.MathUtils.smoothstep(t, 0.12, 0.37) *
    (1 - THREE.MathUtils.smoothstep(t, 0.75, 0.98));
  // The five forged arms rise toward their forks. Both the graphite casting
  // and the cut face follow this surface, including the edges of each hole.
  const ridge = 0.01 * span * Math.cos(5 * Math.atan2(x, y));
  return (
    0.09 -
    ridge +
    0.032 * THREE.MathUtils.smoothstep(t, 0.11, 0.62) -
    0.006 * THREE.MathUtils.smoothstep(t, 0.72, 1)
  );
}

function formFace(geometry, offset) {
  // Earcut's long, thin triangles can cross the hub. Subdivide them in the
  // original flat plane so both layers follow the same dish even at its centre.
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = source.attributes.position,
    n = source.attributes.normal;
  const positions = [],
    normals = [];
  const point = (i) => [
    p.getX(i),
    p.getY(i),
    p.getZ(i),
    n.getX(i),
    n.getY(i),
    n.getZ(i),
  ];
  const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
  const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function emit(v) {
    const [x, y, z, nx, ny, nz] = v;
    const h = 0.0001;
    const dx = (dish(x + h, y) - dish(x - h, y)) / (2 * h);
    const dy = (dish(x, y + h) - dish(x, y - h)) / (2 * h);
    const normal = new THREE.Vector3(
      nx - dx * nz,
      ny - dy * nz,
      nz,
    ).normalize();
    positions.push(x, y, z + dish(x, y) + offset);
    normals.push(normal.x, normal.y, normal.z);
  }
  function triangle(a, b, c) {
    const ab = length(a, b),
      bc = length(b, c),
      ca = length(c, a),
      longest = Math.max(ab, bc, ca);
    if (longest < 0.036) {
      emit(a);
      emit(b);
      emit(c);
      return;
    }
    if (longest === ab) {
      const m = mid(a, b);
      triangle(a, m, c);
      triangle(m, b, c);
    } else if (longest === bc) {
      const m = mid(b, c);
      triangle(b, m, a);
      triangle(m, c, a);
    } else {
      const m = mid(c, a);
      triangle(c, m, b);
      triangle(m, a, b);
    }
  }
  for (let i = 0; i < p.count; i += 3)
    triangle(point(i), point(i + 1), point(i + 2));
  const formed = new THREE.BufferGeometry();
  formed.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  formed.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  if (source !== geometry) source.dispose();
  geometry.dispose();
  return formed;
}

function brakeCaliper(side) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.036, 0.058);
  shape.quadraticCurveTo(-0.041, 0.042, -0.037, 0.019);
  shape.lineTo(-0.032, -0.056);
  shape.quadraticCurveTo(-0.028, -0.069, -0.012, -0.071);
  shape.lineTo(0.02, -0.066);
  shape.quadraticCurveTo(0.035, -0.06, 0.037, -0.037);
  shape.lineTo(0.036, -0.018);
  shape.quadraticCurveTo(0.024, 0, 0.031, 0.019);
  shape.lineTo(0.036, 0.021);
  shape.lineTo(0.033, 0.047);
  shape.quadraticCurveTo(0.03, 0.062, 0.01, 0.067);
  shape.quadraticCurveTo(-0.028, 0.072, -0.036, 0.058);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.023,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 5,
  });
  geometry.rotateZ(0.16 * side);
  if (side > 0) geometry.rotateY(Math.PI);
  return geometry.translate(0.157 * side, 0.028, side > 0 ? 0.074 : 0.051);
}

function hubMark() {
  const cap = new THREE.Shape();
  cap.moveTo(0, 0.012);
  cap.lineTo(0.011, 0);
  cap.lineTo(0, -0.012);
  cap.lineTo(-0.011, 0);
  cap.closePath();
  const hole = new THREE.Path();
  hole.moveTo(0, 0.007);
  hole.lineTo(-0.006, 0);
  hole.lineTo(0, -0.007);
  hole.lineTo(0.006, 0);
  hole.closePath();
  cap.holes.push(hole);
  return new THREE.ShapeGeometry(cap).translate(0, 0, 0.1016);
}

// Small raised rubber markings run tangentially around the sidewall. They use
// the same world geometry as the tire, so they survive static mesh batching.
function sidewallMarkings() {
  const outlines = {
    R: [
      [
        [0, 0],
        [0, 1],
        [0.48, 1],
        [0.66, 0.85],
        [0.66, 0.61],
        [0.49, 0.48],
        [0, 0.48],
      ],
      [
        [0.33, 0.48],
        [0.7, 0],
      ],
    ],
    A: [
      [
        [0, 0],
        [0.3, 1],
        [0.45, 1],
        [0.76, 0],
      ],
      [
        [0.17, 0.42],
        [0.6, 0.42],
      ],
    ],
    D: [
      [
        [0, 0],
        [0, 1],
        [0.39, 1],
        [0.66, 0.76],
        [0.66, 0.23],
        [0.43, 0],
        [0, 0],
      ],
    ],
    I: [
      [
        [0.3, 0],
        [0.3, 1],
      ],
    ],
    L: [
      [
        [0, 1],
        [0, 0],
        [0.62, 0],
      ],
    ],
    T: [
      [
        [0, 1],
        [0.73, 1],
      ],
      [
        [0.36, 1],
        [0.36, 0],
      ],
    ],
    U: [
      [
        [0, 1],
        [0, 0.23],
        [0.16, 0],
        [0.5, 0],
        [0.67, 0.23],
        [0.67, 1],
      ],
    ],
    B: [
      [
        [0, 0],
        [0, 1],
        [0.46, 1],
        [0.63, 0.85],
        [0.63, 0.66],
        [0.45, 0.51],
        [0, 0.51],
      ],
      [
        [0.45, 0.51],
        [0.67, 0.38],
        [0.67, 0.17],
        [0.48, 0],
        [0, 0],
      ],
    ],
    E: [
      [
        [0.66, 1],
        [0, 1],
        [0, 0],
        [0.66, 0],
      ],
      [
        [0, 0.52],
        [0.54, 0.52],
      ],
    ],
    S: [
      [
        [0.65, 0.89],
        [0.5, 1],
        [0.16, 1],
        [0, 0.83],
        [0, 0.66],
        [0.16, 0.52],
        [0.48, 0.46],
        [0.65, 0.3],
        [0.65, 0.16],
        [0.5, 0],
        [0.12, 0],
        [0, 0.11],
      ],
    ],
    2: [
      [
        [0, 0.81],
        [0.15, 1],
        [0.48, 1],
        [0.65, 0.83],
        [0.65, 0.69],
        [0, 0],
        [0.68, 0],
      ],
    ],
    1: [
      [
        [0.06, 0.8],
        [0.34, 1],
        [0.34, 0],
      ],
    ],
  };
  const positions = [],
    size = 0.0112;
  function point(a, x, y) {
    const rho = 0.3205 + y * size;
    const theta = a - (x * size) / rho;
    return [rho * Math.cos(theta), rho * Math.sin(theta), 0.1312 + y * 0.0021];
  }
  for (const [word, at] of [
    ["RADIAL", 0.28],
    ["TUBELESS", Math.PI + 0.32],
    ["R21", 2.21],
  ]) {
    for (let k = 0; k < word.length; k++)
      for (const stroke of outlines[word[k]]) {
        const a = at - k * 0.032;
        for (let j = 1; j < stroke.length; j++) {
          const [x0, y0] = stroke[j - 1],
            [x1, y1] = stroke[j];
          const length = Math.hypot(x1 - x0, y1 - y0);
          const dx = (0.052 * (y1 - y0)) / length,
            dy = (0.052 * (x0 - x1)) / length;
          const p = point(a, x0 + dx, y0 + dy),
            q = point(a, x1 + dx, y1 + dy);
          const r = point(a, x1 - dx, y1 - dy),
            t = point(a, x0 - dx, y0 - dy);
          positions.push(...p, ...q, ...r, ...p, ...r, ...t);
        }
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

export function buildWheels({
  frontAxle = -1.53,
  rearAxle = 1.406,
  halfTrack = 0.825,
  centerY = 0.4064,
} = {}) {
  const assembly = new THREE.Group();
  assembly.name = "R2 wheels";
  const material = {
    tire: finish(0x252628, 0.0, 0.81),
    bead: finish(0x212224, 0.03, 0.63),
    molding: finish(0x303132, 0.01, 0.76),
    graphite: finish(0x34383b, 0.68, 0.32),
    cut: finish(0xa5aaab, 0.83, 0.26),
    barrel: finish(0x222829, 0.42, 0.52),
    brake: finish(0x343738, 0.6, 0.56),
    gold: finish(0xc28c28, 0.44, 0.36),
    cap: finish(0xc2c6c8, 0.64, 0.31),
    lug: finish(0x919697, 0.83, 0.28),
    mark: finish(0x5a6466, 0.65, 0.36),
  };
  const casing = tireGeometry(centerY);
  const lettering = sidewallMarkings();
  const rimBody = formFace(
    new THREE.ExtrudeGeometry(machinedFace(0.97), {
      depth: 0.018,
      bevelEnabled: true,
      bevelSize: 0.0013,
      bevelThickness: 0.0012,
      bevelSegments: 2,
      curveSegments: 7,
    }),
    -0.022,
  );
  const face = formFace(new THREE.ShapeGeometry(machinedFace(1), 10), 0.001);
  // The inner wheel is a capped drum, so the opposite tire is never visible
  // through the webbing regardless of orbit angle.
  const flangeScale = RIM_RADIUS / BEAD_RADIUS;
  const barrel = lathe([
    [0.0001, -0.104],
    [0.245, -0.104],
    [0.261, -0.097],
    [0.266, -0.079],
    [0.265, 0.109],
    [0.258, 0.114],
    [0.249, 0.11],
    [0.246, -0.078],
    [0.0001, -0.082],
    [0.0001, -0.104],
  ]).scale(flangeScale, flangeScale, 1);
  const rotor = lathe([
    [0.0001, 0.032],
    [0.202, 0.032],
    [0.204, 0.038],
    [0.204, 0.046],
    [0.199, 0.05],
    [0.189, 0.05],
    [0.187, 0.0492],
    [0.186, 0.05],
    [0.178, 0.05],
    [0.177, 0.0492],
    [0.176, 0.05],
    [0.166, 0.05],
    [0.165, 0.0494],
    [0.164, 0.05],
    [0.104, 0.05],
    [0.087, 0.072],
    [0.063, 0.078],
    [0.0001, 0.078],
    [0.0001, 0.032],
  ]);
  const centerCap = lathe(
    [
      [0.0001, 0.093],
      [0.027, 0.093],
      [0.028, 0.096],
      [0.025, 0.1],
      [0.018, 0.101],
      [0.0001, 0.101],
      [0.0001, 0.093],
    ],
    48,
  );
  const rimSeal = lathe([
    [0.262, 0.111],
    [0.269, 0.112],
    [0.272, 0.115],
    [0.272, 0.118],
    [0.269, 0.119],
    [0.263, 0.117],
    [0.262, 0.111],
  ]).scale(flangeScale, flangeScale, 1);
  const lugG = new THREE.SphereGeometry(0.0096, 12, 8).scale(1, 1, 0.63);
  const lugSocket = lathe(
    [
      [0.0001, 0],
      [0.014, 0],
      [0.014, -0.004],
      [0.009, -0.008],
      [0.0001, -0.008],
    ],
    24,
  );
  const mark = hubMark();
  const brakePin = lathe(
    [
      [0.0001, 0.0],
      [0.004, 0.0],
      [0.0038, 0.0015],
      [0.0001, 0.0015],
    ],
    16,
  );
  const badgeG = new THREE.BoxGeometry(0.028, 0.006, 0.001);
  for (const [axle, front] of [
    [frontAxle, true],
    [rearAxle, false],
  ])
    for (const side of [1, -1]) {
      const wheel = new THREE.Group();
      wheel.userData.id = (front ? "f" : "r") + (side > 0 ? "l" : "r");
      wheel.name = wheel.userData.id;
      wheel.position.set(axle, centerY, side * halfTrack);
      wheel.rotation.y = side > 0 ? 0 : Math.PI;
      assembly.add(wheel);
      for (const [geo, mat] of [
        [casing, material.tire],
        [lettering, material.molding],
        [rimSeal, material.bead],
        [barrel, material.barrel],
        [rotor, material.brake],
        [rimBody, material.graphite],
        [face, material.cut],
        [centerCap, material.cap],
        [mark, material.mark],
      ])
        addMesh(wheel, geo, mat);
      addMesh(wheel, brakeCaliper(side), material.gold);
      for (const y of [-0.014, 0.074]) {
        addMesh(wheel, brakePin, material.barrel).position.set(
          0.172 * side,
          y,
          0.0783,
        );
      }
      for (let i = 0; i < 5; i++) {
        const a = (i * TAU) / 5;
        const x = 0.054 * Math.sin(a),
          y = 0.054 * Math.cos(a);
        addMesh(wheel, lugSocket, material.barrel).position.set(x, y, 0.0785);
        addMesh(wheel, lugG, material.lug).position.set(x, y, 0.082);
      }
      const badge = addMesh(wheel, badgeG, material.gold);
      badge.position.set(
        0.148 * flangeScale,
        -0.194 * flangeScale,
        dish(0.148 * flangeScale, -0.194 * flangeScale) + 0.002,
      );
      badge.rotation.z = 0.652;
    }
  return assembly;
}
