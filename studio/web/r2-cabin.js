// R2 greenhouse. The four glazing faces, roof fillet, roof and underside
// are sections of one loft. Each aperture is trimmed into that surface.
import * as T from "./vendor/three.module.min.js";

const { clamp } = T.MathUtils;
const PI = Math.PI;
const mix = (a, b, t) => a + (b - a) * t;
const vec = (x, y, z) => new T.Vector3(x, y, z);
function ease(a, b, x) {
  const k = clamp((x - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
}

// The greenhouse's shape. Another model built from this cabin (see r1t.js)
// passes its own; buildCabin uses it while it builds.
export const R2_CABIN = Object.freeze({
  name: "R2 greenhouse",
  // The A-pillar is nearly straight in elevation. Only the last few
  // centimetres turn into the roof. The D-pillar has a broader heel.
  frontSide: (v) => -0.949 + 0.671 * v + 0.049 * v ** 6,
  rearSide: (v) => 2.186 - 0.078 * v - 0.050 * v ** 4,
  // Height of the glass base along the cabin (u from front to rear).
  sill: (u, bow) =>
    1.147 + 0.096 * u + 0.012 * ease(0.63, 0.83, u) - 0.003 * (1 - u) * bow * bow,
  // How far the windshield's centre runs ahead of its pillars at the base and
  // top, how far the back glass bows out, and the spoiler.
  frontBow: [0.216, 0.147],
  rearBow: [0.086, 0.067],
  spoiler: true,
  // Side aperture edges along the cabin at height v: B-pillar centre, rear
  // door glass end, rear door shut line, quarter window start and end.
  side: (v, d) => ({
    b: mix(0.205, 0.302, v),
    closeC: mix(1.008, 1.036, v) - roundInset(v, 0.03, 0.976, 0.062, 0.024),
    c: mix(1.155, 1.14, v),
    openC: mix(1.393, 1.326, v) + roundInset(v, 0.091, 0.976, 0.063, 0.032),
    closeD: d - 0.107 - roundInset(v, 0.091, 0.976, 0.045, 0.067),
  }),
  // Back glass: its base and top on the end face, and its half-width.
  rearGlass: { lower: 0.026, upper: 0.86, width: 0.872 },
  mirrorX: -0.592,
  // How far the roof's rear edge drops toward the back glass, and the roof
  // radius there (the R2's is the same all round).
  roofDrop: 0,
  rearRound: 0.05,
});
let spec = R2_CABIN;
const frontSide = (v) => spec.frontSide(v);
const rearSide = (v) => spec.rearSide(v);

function shell(u, n, v) {
  const bow = Math.sqrt(Math.max(0, 1 - n * n));
  const camber = Math.sin(PI * v);
  const front =
    frontSide(v) - mix(...spec.frontBow, v) * bow - 0.022 * camber * bow;
  // The spoiler projects at the header only. Keep the reflection across
  // the back glass continuous all the way down to the liftgate.
  const spoiler = spec.spoiler ? 0.037 * ease(0.89, 0.97, v) : 0;
  const rear = rearSide(v) + (mix(...spec.rearBow, v) + spoiler) * bow;
  const crown = Math.sin(PI * u);
  const sill = spec.sill(u, bow);
  const eave =
    1.631 +
    0.012 * u +
    0.01 * crown +
    0.02 * bow * bow -
    0.01 * ease(0.8, 1, u) -
    spec.roofDrop * ease(0.84, 1, u);
  const lowerWidth = 0.874 - 0.005 * u + 0.02 * crown;
  const upperWidth = 0.709 + 0.013 * u + 0.032 * crown;
  return vec(
    mix(front, rear, u),
    mix(sill, eave, v),
    n * (mix(lowerWidth, upperWidth, v) + 0.02 * camber),
  );
}

function rim(u, n, bend) {
  const p = shell(u, n, 1);
  // Carry the slope of the glass into the roof radius. Starting the
  // fillet vertically here would leave a raised lip above the windshield.
  const tangent = p.clone().sub(shell(u, n, 0.995));
  const a = (bend * PI) / 2;
  const lift = 0.031 * Math.sin(a);
  p.addScaledVector(tangent, lift / tangent.y);
  const inward = 1 - Math.cos(a);
  p.x += inward * mix(0.05, spec.rearRound, ease(0.75, 1, u)) * (1 - 2 * u);
  p.z -= inward * 0.032 * n;
  return p;
}
function roof(u, n) {
  const p = rim(u, n, 1);
  p.y += 0.007 * Math.sin(PI * u) * (1 - n * n);
  return p;
}

function finish(color, metalness, roughness, physical = {}) {
  return new T.MeshPhysicalMaterial({
    color,
    metalness,
    roughness,
    ...physical,
  });
}
function patch(
  parent,
  name,
  material,
  id,
  columns,
  rows,
  point,
  flip = false,
  normalAt = null,
) {
  const positions = new Float32Array((columns + 1) * (rows + 1) * 3);
  const normals = normalAt && new Float32Array(positions.length);
  const index = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      const s = i / columns;
      const t = j / rows;
      const vertex = j * (columns + 1) + i;
      point(s, t).toArray(positions, vertex * 3);
      if (normals) normalAt(s, t).toArray(normals, vertex * 3);
      if (i === columns || j === rows) continue;
      const a = vertex,
        b = a + 1,
        c = a + columns + 1,
        d = c + 1;
      if (flip) index.push(a, c, b, b, c, d);
      else index.push(a, b, c, b, d, c);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.BufferAttribute(positions, 3));
  geo.setIndex(index);
  if (normals) geo.setAttribute("normal", new T.BufferAttribute(normals, 3));
  else geo.computeVertexNormals();
  const object = new T.Mesh(geo, material);
  object.name = name;
  object.userData.id = id;
  parent.add(object);
  return object;
}
function normal(surface, u, v, flip) {
  const h = 0.0002;
  const du = surface(Math.min(1, u + h), v).sub(surface(Math.max(0, u - h), v));
  const dv = surface(u, Math.min(1, v + h)).sub(surface(u, Math.max(0, v - h)));
  const n = du.cross(dv).normalize();
  return flip ? n.negate() : n;
}

// Horizontal inset through a round corner. Endpoints and tangents meet the
// vertical edge exactly, including the wider radii on the quarter windows.
function roundInset(v, a, b, lowRadius, highRadius) {
  const bottom = (v - a) * 0.46;
  const top = (b - v) * 0.46;
  function quadrant(distance, radius) {
    if (distance >= radius || radius <= 0) return 0;
    const t = clamp(distance / radius, 0, 1) - 1;
    return radius * (1 - Math.sqrt(1 - t * t));
  }
  return quadrant(bottom, lowRadius) + quadrant(top, highRadius);
}

function sideShell(group, sign, m) {
  const front = sign > 0 ? "left" : "right";
  const skin = (u, v) => shell(u, sign, v);
  const lower = 0.03,
    quarterLower = 0.091,
    upper = 0.976;
  function edges(v) {
    const a = frontSide(v),
      d = rearSide(v);
    const { b, c, closeC, openC, closeD } = spec.side(v, d);
    const frit = 0.008;
    const openA =
      a +
      0.028 +
      0.114 * (1 - v) ** 5 +
      roundInset(v, lower, upper, 0.014, 0.035);
    const closeB = b - 0.062 - roundInset(v, lower, upper, 0.013, 0.014);
    const openB = b + 0.064 + roundInset(v, lower, upper, 0.016, 0.013);
    return [
      a,
      openA - frit,
      openA,
      closeB,
      closeB + frit,
      b + 0.012,
      b + 0.016,
      openB - frit,
      openB,
      closeC,
      closeC + frit,
      c - 0.0017,
      c + 0.0017,
      openC - frit,
      openC,
      closeD,
      closeD + frit,
      d,
    ].map((x) => (x - a) / (d - a));
  }
  const zone = [
    m.frame,
    m.frit,
    m.glass,
    m.frit,
    m.pillar,
    m.seam,
    m.pillar,
    m.frit,
    m.privacy,
    m.frit,
    m.paint,
    m.seam,
    m.paint,
    m.frit,
    m.privacy,
    m.frit,
    m.pillar,
  ];
  const cols = [5, 1, 24, 1, 3, 1, 3, 1, 26, 1, 4, 1, 4, 1, 15, 1, 4];
  const groups = [
    [0, lower, 3, "bottom"],
    [lower, lower + 0.011, 2, "frit"],
    [lower + 0.011, quarterLower, 5, "belowQuarter"],
    [quarterLower, quarterLower + 0.011, 2, "quarterSeal"],
    [quarterLower + 0.011, upper - 0.014, 34, "open"],
    [upper - 0.014, upper, 2, "frit"],
    [upper, 1, 3, "top"],
  ];
  for (const [v0, v1, rows, area] of groups) {
    // Cosine spacing samples the tighter aperture fillets near the ends.
    const cachedBounds = new Map();
    function doRow(t) {
      if (!cachedBounds.has(t)) {
        const v = mix(v0, v1, (1 - Math.cos(t * PI)) / 2);
        cachedBounds.set(t, { v, edge: edges(v) });
      }
      return cachedBounds.get(t);
    }
    for (let col = 0; col < zone.length; col++) {
      let mat = zone[col];
      if (mat === m.glass || mat === m.privacy) {
        if (area === "top") mat = m.frame;
        if (area === "bottom") mat = m.paint;
        if (area === "frit") mat = m.frit;
      }
      if (col >= 13 && col <= 15) {
        if (v1 <= quarterLower) mat = m.paint;
        else if (area === "quarterSeal") mat = m.frit;
      }
      const uv = (s, t) => {
        const { v, edge } = doRow(t);
        return [mix(edge[col], edge[col + 1], s), v];
      };
      patch(
        group,
        front + " side",
        mat,
        col >= 10 ? "history" : "nav",
        cols[col],
        rows,
        (s, t) => skin(...uv(s, t)),
        sign < 0,
        (s, t) => normal(skin, ...uv(s, t), sign < 0),
      );
    }
  }
}

function endShell(group, rear, m) {
  const id = rear ? "history" : "nav";
  const name = rear ? "backlight" : "windscreen";
  const skin = (u, v) => shell(rear ? 1 : 0, Math.sin((u - 0.5) * PI), v);
  const lower = rear ? spec.rearGlass.lower : 0.026,
    upper = rear ? spec.rearGlass.upper : 0.957;
  function glazingWidth(v) {
    return (
      (rear ? spec.rearGlass.width : 0.952) -
      roundInset(v, lower, upper, 0.058, 0.087) / 0.84
    );
  }
  // s is proportional to the angle around the windscreen so its curved ends
  // land on the side face with a common normal instead of a sharp join.
  const arc = (n) => 0.5 + Math.asin(clamp(n, -1, 1)) / PI;
  const rows = [
    [0, lower, "lower"],
    [lower, lower + 0.012, "frit"],
    [lower + 0.012, upper - 0.02, "open"],
    [upper - 0.02, upper, "frit"],
  ];
  if (rear && spec.spoiler)
    rows.push(
      [upper, 0.897, "frame"],
      [0.897, 0.945, "slot"],
      [0.945, 1, "wing"],
    );
  else rows.push([upper, 1, "frame"]);
  for (const [v0, v1, area] of rows) {
    const uv = (col, s, t) => {
      const v = mix(v0, v1, (1 - Math.cos(t * PI)) / 2);
      const w = glazingWidth(v);
      const edges = [
        0,
        arc(-w - 0.009),
        arc(-w),
        arc(-0.036),
        arc(0.036),
        arc(w),
        arc(w + 0.009),
        1,
      ];
      return [mix(edges[col], edges[col + 1], s), v];
    };
    for (let col = 0; col < 7; col++) {
      let mat =
        col === 0 || col === 6
          ? m.frame
          : col === 1 || col === 5
            ? m.frit
            : rear
              ? m.privacy
              : m.glass;
      if (area === "lower") mat = rear ? m.paint : m.cowl;
      if (area === "frame") mat = m.frame;
      if (area === "wing") mat = m.roof;
      if (area === "frit" && col >= 2 && col <= 4) mat = m.frit;
      if (area === "slot")
        mat = col === 3 ? m.stop : col >= 2 && col <= 4 ? m.slot : m.frame;
      patch(
        group,
        name,
        mat,
        id,
        [8, 1, 22, 3, 22, 1, 8][col],
        area === "open" ? 25 : 5,
        (s, t) => skin(...uv(col, s, t)),
        rear,
        (s, t) => normal(skin, ...uv(col, s, t), rear),
      );
    }
  }
}

function roofAndSill(group, m) {
  for (const sign of [-1, 1]) {
    patch(
      group,
      "painted belt return",
      m.paint,
      "nav",
      70,
      3,
      (u, v) => {
        const p = shell(u, sign, 0);
        p.y -= (1 - v) * 0.037;
        p.z -= sign * (1 - v) * 0.012;
        return p;
      },
      sign < 0,
    );
    patch(
      group,
      "roof cant rail",
      m.roof,
      "nav",
      64,
      10,
      (u, t) => rim(u, sign, t),
      sign < 0,
    );
  }
  for (const previous of [false, true]) {
    patch(
      group,
      "glass base return",
      previous ? m.paint : m.cowl,
      previous ? "history" : "nav",
      64,
      3,
      (u, v) => {
        const p = shell(previous ? 1 : 0, Math.sin((u - 0.5) * PI), 0);
        p.y -= (1 - v) * 0.056;
        p.x += (previous ? -1 : 1) * (1 - v) * 0.016;
        return p;
      },
      previous,
    );
    patch(
      group,
      "roof header",
      m.roof,
      previous ? "history" : "nav",
      72,
      10,
      (u, t) => rim(previous ? 1 : 0, Math.sin((u - 0.5) * PI), t),
      previous,
    );
  }
  const panels = [
    [0, 0.079, m.roof],
    [0.079, 0.082, m.seam],
    [0.082, 0.918, m.roofGlass],
    [0.918, 0.921, m.seam],
    [0.921, 1, m.roof],
  ];
  const bands = [-1, -0.952, -0.943, 0.943, 0.952, 1];
  for (const [a, b, mat] of panels) {
    for (let j = 0; j < bands.length - 1; j++) {
      const s = bands[j],
        e = bands[j + 1];
      const useMat =
        j === 0 || j === 4 ? m.roof : j === 1 || j === 3 ? m.seam : mat;
      patch(
        group,
        "panoramic roof",
        useMat,
        "nav",
        Math.max(2, Math.ceil((b - a) * 60)),
        j === 2 ? 40 : 3,
        (u, v) => roof(mix(a, b, u), mix(s, e, v)),
        true,
      );
    }
  }
  patch(group, "cabin underside", m.cowl, "nav", 45, 30, (u, v) =>
    shell(u, Math.sin((v - 0.5) * PI), 0),
  );
}

// Only the silhouettes above the belt are visible through the tinted front
// panes. The parcel shelf and dash cover the painted deck beneath the glass.
function cabinSilhouettes(group, m) {
  const charcoal = finish(0x292b2c, 0.02, 0.8);
  patch(
    group,
    "dash and parcel shelf",
    m.cowl,
    "nav",
    48,
    28,
    (u, v) => {
      const n = Math.sin((v - 0.5) * PI);
      const p = shell(u, n, 0);
      p.y += 0.059 * (1 - n * n) * Math.sin(PI * u);
      p.y += 0.013 * Math.sin(PI * u);
      p.z *= 0.985;
      return p;
    },
    true,
  );
  // Smooth upholstered sections share a rounded rectangular cross-section.
  function cushion(x, z, sections) {
    const profile = new T.CatmullRomCurve3(
      sections.map(([y, depth, width]) => vec(depth, y, width)),
    );
    patch(
      group,
      "seat silhouette",
      charcoal,
      "nav",
      32,
      16,
      (u, v) => {
        const { x: depth, y, z: width } = profile.getPoint(v);
        const angle = 2 * PI * u;
        return vec(
          x + (y - 1.2) * 0.16 + depth * signedPower(Math.cos(angle), 0.62),
          y,
          z + width * signedPower(Math.sin(angle), 0.58),
        );
      },
      true,
    );
  }
  for (const z of [-0.4, 0.4]) {
    cushion(0.03, z, [
      [1.1, 0.085, 0.215],
      [1.25, 0.082, 0.216],
      [1.32, 0.068, 0.18],
      [1.353, 0.04, 0.12],
      [1.355, 0, 0],
    ]);
    cushion(0.045, z, [
      [1.32, 0.041, 0.087],
      [1.35, 0.059, 0.12],
      [1.445, 0.055, 0.116],
      [1.473, 0.042, 0.092],
      [1.48, 0, 0],
    ]);
  }
  const steering = new T.TorusGeometry(0.158, 0.014, 10, 56);
  steering.rotateY(Math.PI / 2);
  steering.rotateZ(0.33);
  steering.translate(-0.55, 1.19, 0.4);
  const wheel = new T.Mesh(steering, charcoal);
  wheel.userData.id = "nav";
  group.add(wheel);
}

function signedPower(x, p) {
  return Math.sign(x) * Math.abs(x) ** p;
}

function mirror(group, sign, m) {
  // A tapered pedestal rises into the body-colored cap. The reverse face is
  // inset into a common rounded bezel, with the glass aimed back and out.
  const cx = spec.mirrorX,
    cy = 1.243,
    cz = 0.9978;
  const stem = (u, t) => {
    const a = t * 2 * PI;
    const scale = 1 - 0.42 * Math.sin(PI * u);
    return vec(
      cx + mix(0.088, -0.018, u) + scale * 0.1 * Math.cos(a),
      1.168 + 0.055 * u + 0.027 * scale * Math.sin(a),
      sign * (0.849 + 0.143 * u),
    );
  };
  patch(group, "mirror pedestal", m.frame, "nav", 12, 32, stem, sign > 0);

  function contour(u, angle, radial = 1) {
    const nose = Math.sqrt(Math.max(0, 1 - Math.max(0, 1 - u / 0.38) ** 2));
    const full = nose * (1 - 0.08 * ease(0.73, 1, u)) * radial;
    const z = signedPower(Math.cos(angle), 0.68) * full;
    const y = signedPower(Math.sin(angle), 0.73) * full;
    return vec(
      cx + mix(-0.102, 0.085, u) - 0.027 * z - 0.014 * y,
      cy + 0.067 * y + 0.006 * u,
      sign * (cz + 0.08 * z - 0.008 * (1 - u)),
    );
  }
  const arcs = [
    [0, PI, m.paint],
    [PI, PI * 1.105, m.frame],
    [PI * 1.105, PI * 1.866, m.cowl],
    [PI * 1.866, PI * 1.948, m.signal],
    [PI * 1.948, 2 * PI, m.frame],
  ];
  for (const [a, b, mat] of arcs) {
    patch(
      group,
      "mirror housing",
      mat,
      "nav",
      24,
      Math.max(2, Math.ceil((b - a) * 12)),
      (u, v) => contour(u, mix(a, b, v)),
      sign < 0,
    );
  }
  const face = (a, scale, depth) => {
    const p = contour(1, a, scale);
    p.x += depth;
    return p;
  };
  for (const [outer, inner, depth, material] of [
    [1, 0.89, 0.002, m.frame],
    [0.89, 0.86, -0.001, m.frit],
    [0.86, 0, -0.001, m.mirror],
  ]) {
    patch(
      group,
      "mirror face",
      material,
      "nav",
      64,
      inner === 0 ? 7 : 2,
      (u, v) =>
        face(
          2 * PI * u,
          mix(outer, inner, v),
          depth - 0.003 * Math.sin(v * PI),
        ),
      sign > 0,
    );
  }
}

export function buildCabin(paint, shape = R2_CABIN) {
  spec = shape;
  try {
    return build(paint);
  } finally {
    spec = R2_CABIN;
  }
}
function build(paint) {
  const group = new T.Group();
  group.name = spec.name;
  const m = {
    paint,
    roof: finish(0x202429, 0.2, 0.27, {
      clearcoat: 0.49,
      envMapIntensity: 0.66,
      clearcoatRoughness: 0.2,
    }),
    roofGlass: finish(0x111b22, 0.1, 0.19, {
      clearcoat: 0.48,
      envMapIntensity: 0.62,
      clearcoatRoughness: 0.15,
    }),
    glass: finish(0x2c363c, 0.035, 0.14, {
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      clearcoat: 0.25,
      clearcoatRoughness: 0.16,
      specularIntensity: 0.9,
      envMapIntensity: 0.67,
    }),
    privacy: finish(0x293238, 0.035, 0.13, {
      clearcoat: 0.3,
      clearcoatRoughness: 0.16,
      specularIntensity: 0.88,
      envMapIntensity: 0.65,
    }),
    frit: finish(0x11171c, 0.1, 0.24),
    frame: finish(0x1a2024, 0.1, 0.27, {
      clearcoat: 0.35,
      envMapIntensity: 0.52,
      clearcoatRoughness: 0.18,
    }),
    pillar: finish(0x171d23, 0.08, 0.24, {
      clearcoat: 0.35,
      envMapIntensity: 0.52,
      clearcoatRoughness: 0.18,
    }),
    seam: finish(0x101416, 0.04, 0.55),
    cowl: finish(0x22282b, 0.07, 0.49),
    slot: finish(0x0a1013, 0.08, 0.54),
    stop: finish(0x742022, 0.21, 0.24, {
      emissive: 0x581313,
      emissiveIntensity: 0.17,
    }),
    mirror: finish(0x819095, 0.84, 0.14),
    signal: finish(0x455055, 0.4, 0.26),
  };
  m.frit.userData.neonLine = 0.28;
  m.seam.userData.neonLine = 0.39;
  // Side glass, for details another model lays onto it (see r1s.js).
  m.glass.userData.glass = m.privacy.userData.glass = true;
  // An opaque pane and roof have dark inner faces, visible through the
  // windscreen at grazing angles. This keeps the cabin enclosed on orbit.
  for (const material of [
    m.roof,
    m.roofGlass,
    m.privacy,
    m.frame,
    m.pillar,
    m.frit,
  ])
    material.side = T.DoubleSide;
  sideShell(group, 1, m);
  sideShell(group, -1, m);
  endShell(group, false, m);
  endShell(group, true, m);
  roofAndSill(group, m);
  cabinSilhouettes(group, m);
  // A model with its own mirrors (the R1's) sets `mirrors: false`.
  if (spec.mirrors !== false) {
    mirror(group, 1, m);
    mirror(group, -1, m);
  }
  return group;
}
