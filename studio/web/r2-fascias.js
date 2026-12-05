// Exterior trim attached to the same crowned end sections as the painted body.
// Dimensions are in metres. Facing the front, positive world Z is screen right.
import * as THREE from "./vendor/three.module.min.js";

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const halfLength = 2.361;
const front = -1;
const rear = 1;

function finish(color, metalness, roughness, options = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness,
    roughness,
    side: THREE.DoubleSide,
    ...options,
  });
}

// One molded prism repeats down the light guide. Mipmapping lets the ribs
// resolve into an even glow when the car is small or seen at a grazing angle.
function lensPrism() {
  const w = 16,
    h = 32,
    texels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = (y + 0.5) / h,
        phase = (x + 0.5) / w;
      const ridge = Math.pow(0.5 + 0.5 * Math.cos(phase * 2 * Math.PI), 2.5);
      const bleed = 0.65 + 0.35 * Math.sin(Math.PI * v);
      const value = Math.round(bleed * (219 + 36 * ridge));
      texels.set(
        [value, value, Math.min(255, value + 1), 255],
        4 * (y * w + x),
      );
    }
  const texture = new THREE.DataTexture(texels, w, h);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// Each straight and each quarter circle occupies one eighth of the cycle.
// Matching samples on consecutive contours give a continuous rounded bevel.
function contour(u, width, height, radius) {
  const x = width / 2;
  const y = height / 2;
  const r = Math.min(radius, x, y);
  const phase = (u % 1) * 8;
  const segment = Math.floor(phase);
  const t = phase - segment;
  switch (segment) {
    case 0:
      return [x, lerp(-y + r, y - r, t)];
    case 2:
      return [lerp(x - r, -x + r, t), y];
    case 4:
      return [-x, lerp(y - r, -y + r, t)];
    case 6:
      return [lerp(-x + r, x - r, t), -y];
    default: {
      const quadrant = (segment - 1) / 2;
      const a = ((quadrant + t) * Math.PI) / 2;
      const cx = quadrant === 0 || quadrant === 3 ? x - r : -x + r;
      const cy = quadrant < 2 ? y - r : -y + r;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    }
  }
}

function surface(cols, rows, position, reverse) {
  const vertices = [],
    indices = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const point = position(i / cols, j / rows);
      vertices.push(point.x, point.y, point.z);
      if (i === cols || j === rows) continue;
      const a = j * (cols + 1) + i;
      const b = a + 1,
        c = a + cols + 1,
        d = c + 1;
      if (reverse) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

// A small physical badge uses beveled metal letters. It stays legible in
// grazing light and does not depend on a downloadable font or a decal texture.
function badgeLetter(letter) {
  const shape = new THREE.Shape();
  function polygon(points, path = shape) {
    path.moveTo(...points[0]);
    points.slice(1).forEach(([x, y]) => path.lineTo(x, y));
    path.closePath();
    return path;
  }
  if (letter === "R") {
    shape.moveTo(-0.37, -0.5);
    shape.lineTo(-0.37, 0.5);
    shape.lineTo(0.04, 0.5);
    shape.quadraticCurveTo(0.39, 0.5, 0.39, 0.2);
    shape.quadraticCurveTo(0.39, -0.02, 0.16, -0.09);
    shape.lineTo(0.43, -0.5);
    shape.lineTo(0.16, -0.5);
    shape.lineTo(-0.13, -0.045);
    shape.lineTo(-0.13, -0.5);
    shape.closePath();
    const cut = new THREE.Path();
    cut.moveTo(-0.13, 0.31);
    cut.lineTo(-0.13, 0.09);
    cut.lineTo(0.025, 0.09);
    cut.quadraticCurveTo(0.15, 0.09, 0.15, 0.2);
    cut.quadraticCurveTo(0.15, 0.31, 0.025, 0.31);
    cut.closePath();
    shape.holes.push(cut);
  } else if (letter === "I") {
    polygon([
      [-0.1, -0.5],
      [-0.1, 0.5],
      [0.1, 0.5],
      [0.1, -0.5],
    ]);
  } else if (letter === "V") {
    polygon([
      [-0.45, 0.5],
      [-0.21, 0.5],
      [0, -0.13],
      [0.21, 0.5],
      [0.45, 0.5],
      [0.07, -0.5],
      [-0.07, -0.5],
    ]);
  } else if (letter === "A") {
    polygon([
      [-0.46, -0.5],
      [-0.1, 0.5],
      [0.11, 0.5],
      [0.47, -0.5],
      [0.23, -0.5],
      [0.16, -0.3],
      [-0.16, -0.3],
      [-0.23, -0.5],
    ]);
    shape.holes.push(
      polygon(
        [
          [-0.09, -0.11],
          [0.09, -0.11],
          [0, 0.2],
        ],
        new THREE.Path(),
      ),
    );
  } else if (letter === "N") {
    polygon([
      [-0.39, -0.5],
      [-0.39, 0.5],
      [-0.19, 0.5],
      [0.16, -0.08],
      [0.16, 0.5],
      [0.39, 0.5],
      [0.39, -0.5],
      [0.19, -0.5],
      [-0.16, 0.08],
      [-0.16, -0.5],
    ]);
  } else if (letter === "2") {
    shape.moveTo(-0.34, 0.28);
    shape.quadraticCurveTo(-0.2, 0.54, 0.1, 0.5);
    shape.quadraticCurveTo(0.46, 0.47, 0.37, 0.14);
    shape.quadraticCurveTo(0.34, 0.02, -0.1, -0.3);
    shape.lineTo(0.39, -0.3);
    shape.lineTo(0.39, -0.5);
    shape.lineTo(-0.4, -0.5);
    shape.lineTo(-0.4, -0.3);
    shape.lineTo(0.08, 0.1);
    shape.quadraticCurveTo(0.28, 0.33, 0.02, 0.31);
    shape.quadraticCurveTo(-0.12, 0.31, -0.2, 0.17);
    shape.closePath();
  }
  return shape;
}

// `badge` names the small model badge (null for none), `shutLines` the
// tailgate's vertical shut lines: [half-spacing at the bottom, extra at the top],
// `lightBar` and `tailBar` scale the height of the front light bar and the
// tail lamp, `tailWrap` how far the tail lamp wraps around onto the sides, and `doorBadge` places a small
// RIVIAN wordmark low on both front doors: { x, y, height, tracking }.
// `straight(z, y)` places lamps and other hardware for a body whose width
// scale changes with height (the R1's), so they keep their shape after the
// stretch: it returns the width to build at for a part meant to sit at z.
// `front` replaces the R2's lower nose and lamp modules with the R1's (see
// R1_FRONT in r1.js): a slotted grille band under the bumper's top edge,
// lower lamps outboard of it, wide recovery-point pockets, a shut line round
// the panel between the headlamps and four lamp modules in two pairs.
export function buildFascias({
  face,
  side,
  sideReturn,
  badge: modelBadge = "R2",
  shutLines = [0.701, 0.029],
  lightBar = 1,
  tailBar = 1,
  tailWrap = 1,
  doorBadge = null,
  straight = (z) => z,
  front: r1Front = null,
}) {
  const group = new THREE.Group();
  group.name = "R2 exterior nose and liftgate";
  const plastic = finish(0x26272b, 0.09, 0.42);
  const undertray = finish(0x17191a, 0.01, 0.86);
  const graphite = finish(0x686a6d, 0.23, 0.42);
  const recess = finish(0x121416, 0.035, 0.56);
  const gasket = finish(0x171a1e, 0.12, 0.39);
  const piano = finish(0x171a1f, 0.26, 0.22);
  const brightMetal = finish(0xb4b9ba, 0.69, 0.24);
  const lensFrame = finish(0x687178, 0.6, 0.22);
  const optics = finish(0x30383e, 0.42, 0.16);
  const opticalHighlight = finish(0x5d666d, 0.36, 0.22);
  const opal = finish(0xe3e7e8, 0.08, 0.26, {
    emissive: 0xe6edf1,
    emissiveIntensity: 0.45,
  });
  const diffuser = opal.clone();
  diffuser.map = lensPrism();
  diffuser.emissiveIntensity = 0.22;
  const coolEdge = finish(0xaab9c2, 0.24, 0.22, {
    emissive: 0xaec5d0,
    emissiveIntensity: 0.14,
  });
  const ruby = finish(0x620e1b, 0.25, 0.23);
  const redGuide = finish(0xa81524, 0.16, 0.22, {
    emissive: 0xdf1023,
    emissiveIntensity: 0.25,
  });
  const amber = finish(0xe1a537, 0.32, 0.28);
  const plate = finish(0x333639, 0.12, 0.57);

  function add(end, name, geometry, material) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.userData.id = end === front ? "battery" : "history";
    group.add(mesh);
    return mesh;
  }

  function patch(end, name, material, cols, rows, position) {
    return add(
      end,
      name,
      surface(cols, rows, position, end === rear),
      material,
    );
  }

  // Place hardware by its measured transverse distance. The body's face
  // parameter can compress near its corners, so it need not equal Z / width.
  function faceZ(end, z, y, depth) {
    let low = -1,
      high = 1;
    let n = clamp(z / Math.max(0.01, face(end, 1, y).z), -1, 1);
    let probe = face(end, n, y);
    for (let j = 0; j < 12 && Math.abs(probe.z - z) > 0.00012; j++) {
      if (probe.z < z) low = n;
      else high = n;
      n = (low + high) / 2;
      probe = face(end, n, y);
    }
    return face(end, n, y, depth);
  }

  function wrap(end, u, y, depth) {
    const along = Math.abs(u) - 1;
    if (along <= 0) return face(end, u, y, depth);
    return side(end * (halfLength - along), y, Math.sign(u), depth);
  }

  // A stamp is a sequence of concentric radiused outlines [w, h, r, d].
  // Each pair specifies one molded shoulder or gasket; a final filled
  // footprint closes the lens, badge, or inset at the innermost outline.
  function stamp(end, name, z, y, layers, fill, foundation = () => 0) {
    const at = (zz, yy, d) =>
      faceZ(end, straight(z + zz, y + yy), y + yy, foundation(z + zz, y + yy) + d);
    for (let j = 1; j < layers.length; j++) {
      const prev = layers[j - 1],
        next = layers[j];
      patch(end, name, next[4], 64, 1, (u, v) => {
        const a = contour(u, prev[0], prev[1], prev[2]);
        const b = contour(u, next[0], next[1], next[2]);
        return at(
          lerp(a[0], b[0], v),
          lerp(a[1], b[1], v),
          lerp(prev[3], next[3], v),
        );
      });
    }
    if (!fill) return;
    const [w, h, r, d] = layers.at(-1);
    const radius = Math.min(w / 2, h / 2, r);
    patch(end, name, fill, 32, 6, (u, v) => {
      const zz = (u - 0.5) * w;
      const corner = Math.max(0, Math.abs(zz) - (w / 2 - radius));
      const hh =
        h / 2 -
        radius +
        Math.sqrt(Math.max(0, radius * radius - corner * corner));
      return at(zz, lerp(-hh, hh, v), d);
    });
  }

  // All lower trim and molded pockets follow the same bumper envelope.
  // The gentle rolled shoulder catches environment light above the black TPU.
  function bottom(end, u) {
    const f = Math.abs(u);
    return (
      (end === front ? 0.3 : 0.296) +
      (end === front ? 0.03 : 0.041) * f * f +
      (end === front ? 0.033 : 0.055) * smoothstep(f, 0.64, 1.23)
    );
  }
  function top(end, u) {
    const f = Math.abs(u);
    return (
      (end === front ? 0.73 : 0.735) +
      0.012 * f * f -
      0.067 * smoothstep(f, 1, 1.34)
    );
  }
  function bumperDepth(end, u, y) {
    const f = clamp(
      (y - bottom(end, u)) / (top(end, u) - bottom(end, u)),
      0,
      1,
    );
    const middle =
      0.023 +
      0.007 * Math.sin(Math.PI * f) -
      0.005 * Math.exp(-(((f - 0.5) / 0.11) ** 2));
    const roll = smoothstep(f, 0, 0.12) * (1 - smoothstep(f, 0.88, 1));
    return (
      (0.0015 + middle * roll) *
      (1 - 0.65 * smoothstep(Math.abs(u), 1.21, 1.394))
    );
  }
  function bumperBase(end, z, y) {
    return bumperDepth(end, z / face(end, 1, y).z, y);
  }
  for (const end of [front, rear]) {
    const reach = end === front ? 1.294 : 1.38;
    patch(end, "Contoured bumper", plastic, 192, 28, (u, v) => {
      const t = (2 * u - 1) * reach;
      const y = lerp(bottom(end, t), top(end, t), v);
      return wrap(end, t, y, bumperDepth(end, t, y));
    });
    patch(end, "Bumper underside", undertray, 158, 5, (u, v) => {
      const t = (2 * u - 1) * reach,
        y = bottom(end, t);
      const p = wrap(end, t, y, bumperDepth(end, t, y));
      const turn = smoothstep(Math.abs(t), 0.7, 1.16);
      p.x -= end * v * 0.155 * (1 - turn);
      p.z -= Math.sign(t) * 0.105 * v * turn;
      p.y += v * 0.017 - 0.006 * Math.sin(Math.PI * v);
      return p;
    });
    for (const s of [-1, 1]) {
      patch(end, "Bumper return", plastic, 3, 26, (u, v) => {
        const t = s * reach,
          y = lerp(bottom(end, t), top(end, t), v);
        return wrap(end, t, y, lerp(-0.002, bumperDepth(end, t, y), u));
      });
    }
    patch(end, "Bumper to body reveal", gasket, 156, 2, (u, v) => {
      const t = (2 * u - 1) * reach;
      const y = top(end, t) - 0.002 + v * 0.007;
      return wrap(end, t, y, 0.0025);
    });
  }

  const frontBase = (z, y) => bumperBase(front, z, y);
  const rearBase = (z, y) => bumperBase(rear, z, y);

  // Lower front skid plate rises under the two recovery loops and rolls
  // underneath the vehicle. The central black opening sits inside its lip.
  function skid(end, material, width, shape) {
    patch(end, "Stamped skid plate", material, 76, 12, (u, v) => {
      const z = ((2 * u - 1) * width) / 2;
      const bounds = shape(Math.abs(z) / (width / 2));
      const y = lerp(bounds[0], bounds[1], v);
      const roll = 0.003 + 0.012 * Math.sin(Math.PI * v) ** 0.62;
      return faceZ(end, z, y, bumperBase(end, z, y) + roll);
    });
  }
  const skidTop = r1Front?.skidTop ?? 0.462;
  skid(front, graphite, 1.34, (t) => {
    const round = smoothstep(t, 0.93, 1);
    return [
      0.3 + 0.02 * t * t + 0.019 * round,
      skidTop + 0.014 * smoothstep(t, 0.62, 0.69) - 0.018 * round,
    ];
  });
  if (r1Front) {
    const { grille, lowerLamp, panel } = r1Front;
    stamp(
      front,
      "Slotted grille",
      0,
      grille.y,
      [
        [grille.w, grille.h, grille.r, 0.004],
        [grille.w - 0.01, grille.h - 0.008, grille.r - 0.003, 0.012, gasket],
        [grille.w - 0.022, grille.h - 0.016, grille.r - 0.006, 0.011, plastic],
      ],
      plastic,
      frontBase,
    );
    // Four rows of rounded slots, every other row offset by half a pitch.
    const [slotW, slotH] = grille.slot;
    const reach = (grille.w - 0.022) / 2 - slotW / 2 - 0.008;
    grille.rows.forEach((dy, row) => {
      const shift = (row % 2) * grille.pitch * 0.5;
      for (let z = shift - Math.floor((reach + shift) / grille.pitch) * grille.pitch; z <= reach; z += grille.pitch) {
        if (Math.abs(z) > reach) continue;
        stamp(
          front,
          "Grille slot",
          z,
          grille.y + dy,
          [
            [slotW, slotH, slotH / 2, 0.011],
            [slotW - 0.004, slotH - 0.004, slotH / 2 - 0.002, 0.006, recess],
          ],
          recess,
          frontBase,
        );
      }
    });
    for (const s of [-1, 1]) {
      stamp(
        front,
        "Lower lamp",
        s * lowerLamp.z,
        lowerLamp.y,
        [
          [lowerLamp.w, lowerLamp.h, lowerLamp.r, 0.004],
          [lowerLamp.w - 0.008, lowerLamp.h - 0.007, lowerLamp.r - 0.002, 0.012, gasket],
          [lowerLamp.w - 0.02, lowerLamp.h - 0.017, lowerLamp.r - 0.004, 0.014, lensFrame],
          [lowerLamp.w - 0.03, lowerLamp.h - 0.027, lowerLamp.r - 0.006, 0.016, piano],
        ],
        optics,
        frontBase,
      );
      stamp(
        front,
        "Lower lamp light guide",
        s * lowerLamp.z,
        lowerLamp.y + 0.006,
        [
          [lowerLamp.w - 0.05, 0.011, 0.005, 0.017],
          [lowerLamp.w - 0.054, 0.007, 0.0035, 0.018, coolEdge],
        ],
        coolEdge,
        frontBase,
      );
    }
    // A shallow shut line around the body-colour panel between the lamps.
    stamp(
      front,
      "Panel shut line",
      0,
      panel.y,
      [
        [panel.w, panel.h, panel.r, 0.0008],
        [panel.w - 0.007, panel.h - 0.007, panel.r - 0.0035, 0.0008, gasket],
      ],
      null,
    );
  } else {
    stamp(
      front,
      "Lower air inlet",
      0,
      0.385,
      [
        [0.936, 0.118, 0.04, 0.014],
        [0.923, 0.106, 0.036, 0.0185, graphite],
        [0.902, 0.094, 0.03, 0.0175, gasket],
        [0.873, 0.074, 0.022, 0.015, recess],
      ],
      recess,
      frontBase,
    );
    stamp(
      front,
      "Intake louver",
      0,
      0.389,
      [
        [0.863, 0.012, 0.005, 0.016],
        [0.841, 0.009, 0.004, 0.025, plastic],
      ],
      plastic,
      frontBase,
    );
    for (const z of [-0.278, 0, 0.278]) {
      stamp(
        front,
        "Recessed grille support",
        z,
        0.391,
        [
          [0.009, 0.065, 0.002, 0.0157],
          [0.006, 0.063, 0.002, 0.0172, piano],
        ],
        piano,
        frontBase,
      );
    }
  }
  // Scale a stamp's outlines [w, h, r, d] to a new outer width and height.
  const resize = (layers, w, h) => {
    const [sw, sh] = [w / layers[0][0], h / layers[0][1]];
    return layers.map(([lw, lh, r, ...rest]) => [lw * sw, lh * sh, r * Math.min(sw, sh), ...rest]);
  };
  const pocket = r1Front?.pocket ?? { z: 0.565, y: 0.55, w: 0.206, h: 0.094, loop: [0.145, 0.031], loopY: -0.008 };
  for (const s of [-1, 1]) {
    stamp(
      front,
      "Recovery point pocket",
      s * pocket.z,
      pocket.y,
      resize([
        [0.206, 0.094, 0.035, 0.003],
        [0.199, 0.09, 0.032, 0.009, gasket],
        [0.175, 0.066, 0.024, 0.01, plastic],
        [0.16, 0.054, 0.021, 0.005, recess],
      ], pocket.w, pocket.h),
      recess,
      frontBase,
    );
    stamp(
      front,
      "Recovery loop",
      s * pocket.z,
      pocket.y + pocket.loopY,
      resize([
        [0.145, 0.031, 0.015, 0.008],
        [0.142, 0.029, 0.014, 0.016, graphite],
        [0.13, 0.021, 0.01, 0.02, brightMetal],
      ], ...pocket.loop),
      brightMetal,
      frontBase,
    );
  }

  // Replace the visual tube of a light bar with a gasket, a domed,
  // machined reflector, and a convex light guide, each rounding the corner.
  function ribbon(
    end,
    name,
    material,
    reach,
    height,
    center,
    base,
    bulge,
    cap,
  ) {
    const cols = 208,
      rows = 8;
    const lamp = patch(end, name, material, cols, rows, (u, v) => {
      const t = (2 * u - 1) * reach;
      const remaining = reach - Math.abs(t);
      const round =
        remaining >= cap
          ? 1
          : Math.sqrt(Math.max(0, 1 - (1 - remaining / cap) ** 2));
      const y = center(t) + (v - 0.5) * height(t) * round;
      const depth = base + bulge * Math.sin(Math.PI * v) * round;
      return Math.abs(t) <= 1
        ? face(end, t, y, depth)
        : sideReturn(end, Math.abs(t) - 1, y, Math.sign(t), depth);
    });
    if (material.map) {
      const pos = lamp.geometry.attributes.position;
      const uv = new Float32Array(pos.count * 2),
        previous = new THREE.Vector3(),
        here = new THREE.Vector3();
      let length = 0;
      for (let i = 0; i <= cols; i++) {
        here.fromBufferAttribute(pos, 4 * (cols + 1) + i);
        if (i) length += here.distanceTo(previous);
        for (let j = 0; j <= rows; j++) {
          const index = 2 * (j * (cols + 1) + i);
          uv[index] = length / 0.009;
          uv[index + 1] = j / rows;
        }
        previous.copy(here);
      }
      lamp.geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    }
  }
  const frontCenter = (t) =>
    1.045 + 0.004 * t * t;
  const frontHeight = (t) =>
    lightBar *
    (0.069 +
      0.009 * smoothstep(Math.abs(t), 0.49, 0.81) -
      0.018 * smoothstep(Math.abs(t), 0.94, 1.06));
  // On the R1 the bar's outer ends run on from the stadium headlamps as a
  // slightly thicker light guide, level with the bar, round the corner to a
  // rounded end on the fender (`end`, R2 x). A thin dark lens frames it,
  // mostly above (`lens`: [below, above]). `guide` is its [bottom, top] in
  // model metres above the ground; `height(x, h)` turns them into R2 heights
  // at R2 x, so the lamp stays level through the model's lift. Between the
  // headlamps the bar keeps the R2's shape; the change hides behind the
  // headlamp.
  const bar = r1Front?.bar;
  const xAt = (t) => {
    const y = frontCenter(t);
    return Math.abs(t) > 1 ? sideReturn(front, Math.abs(t) - 1, y, 1).x : face(front, Math.abs(t), y).x;
  };
  // The t at which `test(t)` turns false, searched in [a, b].
  const edge = (test, a, b) => {
    for (let i = 0; i < 30; i++) {
      const m = (a + b) / 2;
      if (test(m)) a = m;
      else b = m;
    }
    return a;
  };
  const tLamp = bar ? edge((t) => face(front, t, r1Front.lamp.y).z < straight(r1Front.lamp.z, r1Front.lamp.y), 0, 1) : 0;
  const tEnd = bar ? edge((t) => xAt(t) < bar.end, 0.5, 1.2) : 1.066;
  const outer = (t) => smoothstep(Math.abs(t), tLamp - 0.03, tLamp + 0.03);
  // The R2 bar's height less `inset`, or on the R1's outer ends the guide
  // grown by [below, above] model metres: [centre, height] in R2 units.
  const band = (inset, below, above) => {
    if (!bar) return [frontCenter, (t) => frontHeight(t) - inset];
    // Each column of the ribbon shares one t: work its band out once.
    const known = new Map();
    const at = (t) => {
      if (known.has(t)) return known.get(t);
      const x = xAt(t),
        lo = bar.height(x, bar.guide[0] - below),
        hi = bar.height(x, bar.guide[1] + above);
      known.set(t, [(lo + hi) / 2, hi - lo]);
      return known.get(t);
    };
    return [
      (t) => lerp(frontCenter(t), at(t)[0], outer(t)),
      (t) => lerp(frontHeight(t) - inset, at(t)[1], outer(t)),
    ];
  };
  const [housingCenter, housing] = band(0, ...(bar?.lens ?? [0, 0]));
  const [reflectorCenter, reflector] = band(0.014, 0.002, 0.003);
  const [guideCenter, guide] = band(0.02, 0, 0);
  ribbon(
    front,
    "DRL recessed gasket",
    gasket,
    bar ? tEnd + 0.008 : 1.085,
    housing,
    housingCenter,
    0.004,
    0.004,
    0.024,
  );
  ribbon(
    front,
    "DRL reflector",
    coolEdge,
    bar ? tEnd + 0.004 : 1.072,
    reflector,
    reflectorCenter,
    0.009,
    0.003,
    0.022,
  );
  ribbon(
    front,
    "White transverse light guide",
    diffuser,
    tEnd,
    guide,
    guideCenter,
    0.013,
    0.002,
    0.021,
  );

  const lamp = r1Front?.lamp ?? { z: 0.558, y: 0.955, modules: [-0.064, 0, 0.064], module: [1, 1] };
  for (const s of [-1, 1]) {
    const z = s * lamp.z,
      y = lamp.y;
    stamp(
      front,
      "Stadium headlamp housing",
      z,
      y,
      [
        [0.165, 0.306, 0.082, 0.005],
        [0.163, 0.302, 0.081, 0.017, gasket],
        [0.152, 0.291, 0.076, 0.024, piano],
        [0.143, 0.28, 0.071, 0.026, brightMetal],
        [0.136, 0.271, 0.068, 0.031, coolEdge],
        [0.112, 0.249, 0.056, 0.032, opal],
        [0.104, 0.242, 0.052, 0.029, brightMetal],
        [0.098, 0.234, 0.049, 0.025, gasket],
      ],
      optics,
    );
    // Matrix optics sit in distinct wells behind the common lens.
    const [mw, mh] = lamp.module;
    for (const offset of lamp.modules) {
      const yy = y + offset;
      stamp(
        front,
        "Matrix projector",
        z,
        yy,
        resize([
          [0.075, 0.052, 0.019, 0.026],
          [0.073, 0.05, 0.018, 0.029, lensFrame],
          [0.067, 0.045, 0.016, 0.031, optics],
          [0.058, 0.035, 0.015, 0.0315, piano],
          [0.052, 0.029, 0.011, 0.032, optics],
        ], 0.075 * mw, 0.052 * mh),
        opticalHighlight,
      );
      stamp(
        front,
        "Projector reflection",
        z + 0.002 * mw,
        yy + 0.005 * mh,
        resize([
          [0.036, 0.008, 0.004, 0.033],
          [0.029, 0.005, 0.002, 0.0335, lensFrame],
        ], 0.036 * mw, 0.008 * mh),
        lensFrame,
      );
    }
  }

  const tailCenter = (t) => 1.113 + 0.008 * t * t;
  const tailHeight = (t) =>
    tailBar * (0.096 - 0.013 * smoothstep(Math.abs(t), 0.7, 1.2));
  const tailReach = (reach) => 1 + (reach - 1) * tailWrap;
  ribbon(
    rear,
    "Tail lamp black surround",
    piano,
    tailReach(1.166),
    tailHeight,
    tailCenter,
    0.004,
    0.005,
    0.032,
  );
  ribbon(
    rear,
    "Wraparound ruby lens",
    ruby,
    tailReach(1.158),
    (t) => tailHeight(t) - 0.021,
    (t) => tailCenter(t) + 0.003,
    0.01,
    0.004,
    0.034,
  );
  ribbon(
    rear,
    "Tail lamp light guide",
    redGuide,
    tailReach(1.15),
    (t) => tailHeight(t) * 0.39,
    (t) => tailCenter(t) + 0.009,
    0.015,
    0.002,
    0.03,
  );

  // Vertical liftgate shut lines interrupt the outer and center assemblies.
  for (const s of [-1, 1]) {
    patch(rear, "Liftgate shut line", gasket, 2, 52, (u, v) => {
      const y = lerp(0.73, 1.24, v);
      const z =
        s * (shutLines[0] + shutLines[1] * smoothstep(y, 0.74, 1.24)) +
        (u - 0.5) * 0.0031;
      const within = Math.abs(y - tailCenter(z / 0.95)) < 0.049;
      return faceZ(rear, z, y, within ? 0.018 : 0.0022);
    });
  }

  function badge(text, centerZ, centerY, letterHeight, tracking) {
    [...text].forEach((ch, index) => {
      const geometry = new THREE.ExtrudeGeometry(badgeLetter(ch), {
        depth: 0.04,
        bevelEnabled: true,
        bevelThickness: 0.022,
        bevelSize: 0.024,
        bevelSegments: 2,
        curveSegments: 6,
      });
      const p = geometry.attributes.position;
      const zc = centerZ + ((text.length - 1) / 2 - index) * tracking;
      for (let i = 0; i < p.count; i++) {
        const z = zc - p.getX(i) * letterHeight;
        const y = centerY + p.getY(i) * letterHeight;
        const point = faceZ(rear, z, y, 0.006 + p.getZ(i) * letterHeight);
        p.setXYZ(i, point.x, point.y, point.z);
      }
      geometry.computeVertexNormals();
      add(rear, "Liftgate badge " + ch, geometry, brightMetal);
    });
  }
  badge("RIVIAN", 0, 1.0, 0.044, 0.132);
  if (doorBadge) {
    const { x, y, height, tracking } = doorBadge;
    const ink = finish(0x2d3033, 0.38, 0.4);
    for (const s of [1, -1])
      [..."RIVIAN"].forEach((ch, index) => {
        const geometry = new THREE.ExtrudeGeometry(badgeLetter(ch), {
          depth: 0.04,
          bevelEnabled: true,
          bevelThickness: 0.022,
          bevelSize: 0.024,
          bevelSegments: 2,
          curveSegments: 6,
        });
        // Each side reads front to back as seen from beside the car.
        const along = s > 0 ? 1 : -1;
        const xc = x + along * (index - 2.5) * tracking;
        const p = geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const point = side(
            xc + along * p.getX(i) * height,
            y + p.getY(i) * height,
            s,
            0.003 + p.getZ(i) * height,
          );
          p.setXYZ(i, point.x, point.y, point.z);
        }
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry, ink);
        mesh.name = "Door badge " + ch;
        mesh.userData.id = "nav";
        group.add(mesh);
      });
  }
  if (modelBadge) {
    badge(modelBadge, 0.575, 0.785, 0.022, 0.024);
    stamp(
      rear,
      modelBadge + " badge inlay",
      0.575,
      0.769,
      [
        [0.05, 0.003, 0.001, 0.0052],
        [0.048, 0.002, 0.001, 0.0061, amber],
      ],
      amber,
    );
  }

  skid(rear, graphite, 1.44, (t) => {
    const round = smoothstep(t, 0.89, 1);
    return [
      0.285 + 0.013 * t * t + 0.023 * round,
      0.467 - 0.013 * t * t - 0.022 * round,
    ];
  });
  for (const z of [-0.4, -0.13, 0.13, 0.4]) {
    stamp(
      rear,
      "Skid rib",
      z,
      0.347,
      [
        [0.022, 0.061, 0.01, 0.015],
        [0.014, 0.053, 0.006, 0.017, plastic],
      ],
      plastic,
      rearBase,
    );
  }
  stamp(
    rear,
    "License plate pocket",
    0,
    0.566,
    [
      [0.717, 0.198, 0.044, 0.004],
      [0.685, 0.184, 0.04, 0.009, plastic],
      [0.624, 0.153, 0.031, 0.007, gasket],
      [0.593, 0.139, 0.025, 0.0045, recess],
    ],
    recess,
    rearBase,
  );
  stamp(
    rear,
    "Rear plate",
    0,
    0.557,
    [
      [0.452, 0.134, 0.015, 0.0065],
      [0.442, 0.126, 0.012, 0.012, plate],
    ],
    plate,
    rearBase,
  );
  for (const s of [-1, 1]) {
    stamp(
      rear,
      "Plate fastener",
      s * 0.164,
      0.603,
      [
        [0.008, 0.008, 0.004, 0.0125],
        [0.006, 0.006, 0.003, 0.014, lensFrame],
      ],
      lensFrame,
      rearBase,
    );
    stamp(
      rear,
      "Rear reflector",
      s * 0.783,
      0.513,
      [
        [0.177, 0.033, 0.012, 0.004],
        [0.168, 0.028, 0.01, 0.008, gasket],
        [0.158, 0.021, 0.009, 0.009, ruby],
      ],
      ruby,
      rearBase,
    );
  }

  return group;
}
