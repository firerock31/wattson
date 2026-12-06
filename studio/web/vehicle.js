// Interactive vehicle exterior. The model (see r2.js and models.js) supplies
// the car and its framing, hotspots and views; the viewer, lighting, styles and
// paint transitions are shared. Metres, +Y up, front toward −X, driver's side +Z.
import * as T from "./vendor/three.module.min.js";
import { createNeonMaterial } from "./neon-material.js?v=neon-tint-50";
import { createVehicleOutline } from "./vehicle-outline.js?v=viewer-qa";
import { paintById } from "./paints.js?v=r1-paints";
import { mergeCar, paintMaterial, unpackCar } from "./car-merge.js?v=worker";

const V = (x, y, z) => new T.Vector3(x, y, z);
const { clamp } = T.MathUtils;
const azimuth = -1.035;
const elevation = 0.012;
// Camera framing shared by the live viewer and the wireframe generator
// (studio/tools/wireframe.mjs), so the loading drawing lines up with the car.
export const ORBIT = Object.freeze({
  radius: 14,
  maxPitch: 0.5,
  azimuth,
  elevation,
});
const FIT_X = 0.97,
  FIT_Y = 0.7;
// Orbit the camera around `focus` (a model's focus point, as a Vector3).
export function placeCamera(camera, yaw, pitch, focus) {
  const flat = ORBIT.radius * Math.cos(pitch);
  camera.position.set(
    focus.x + flat * Math.sin(yaw),
    focus.y + ORBIT.radius * Math.sin(pitch),
    focus.z + flat * Math.cos(yaw),
  );
  camera.lookAt(focus);
  camera.updateMatrixWorld();
}
// Set the lens for a card of this aspect ratio. Returns fitFor(pitch): for
// each camera height, the largest scale at which the model fits the card from
// every direction around it.
export function frameCamera(camera, aspect, model) {
  const focus = V(...model.focus),
    { x: bx, y: by, z: bz } = model.bounds;
  const hull = bx.flatMap((x) => by.flatMap((y) => bz.map((z) => V(x, y, z))));
  camera.aspect = aspect;
  const frameHalfHeight = Math.max(2.65 / aspect, 1.06);
  camera.fov = T.MathUtils.radToDeg(
    2 * Math.atan(
      frameHalfHeight / (ORBIT.radius - model.runningGear.halfTrack - 0.101),
    ),
  );
  camera.zoom = 1;
  camera.updateProjectionMatrix();
  const corner = new T.Vector3(),
    fits = [];
  for (let i = 0; i <= 10; i++) {
    let halfX = 0,
      halfY = 0;
    for (let k = 0; k < 72; k++) {
      placeCamera(camera, (k / 72) * 2 * Math.PI, (i / 10) * ORBIT.maxPitch, focus);
      for (const c of hull) {
        const { x, y } = corner.copy(c).project(camera);
        halfX = Math.max(halfX, Math.abs(x));
        halfY = Math.max(halfY, Math.abs(y));
      }
    }
    fits.push(Math.min(FIT_X / halfX, FIT_Y / halfY));
  }
  return (pitch) => {
    const t = (clamp(pitch, 0, ORBIT.maxPitch) / ORBIT.maxPitch) * 10,
      i = Math.min(9, Math.floor(t));
    return T.MathUtils.lerp(fits[i], fits[i + 1], t - i);
  };
}

function applyPaint(material, p) {
  material.color.setHex(p.color);
  material.metalness = p.metalness;
  material.roughness = p.roughness;
  material.clearcoat = p.clearcoat;
  material.iridescence = p.iridescence ?? 0;
  material.iridescenceIOR = 1.45;
  material.iridescenceThicknessRange = [180, 520];
}
// Paint sweep: while a new colour is applied, the old finish stays on the
// part of the body the wipe has not reached yet, and a thin warm line of
// light, soft and broad, travels with the wipe's leading edge.
const sweep = {
  uR2From: { value: new T.Color() },
  uR2FromMetal: { value: 0 },
  uR2FromRough: { value: 0 },
  uR2Front: { value: 10 },
  uR2Glow: { value: 0 },
};
function sweepShader(shader) {
  Object.assign(shader.uniforms, sweep);
  shader.vertexShader = shader.vertexShader
    .replace("void main() {", "varying vec3 vR2Pos;\nvoid main() {")
    .replace(
      "#include <project_vertex>",
      "#include <project_vertex>\n\tvR2Pos = transformed;",
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "void main() {",
      `varying vec3 vR2Pos;
uniform vec3 uR2From;
uniform float uR2FromMetal, uR2FromRough, uR2Front, uR2Glow;
void main() {`,
    )
    .replace(
      "vec4 diffuseColor = vec4( diffuse, opacity );",
      `// Lean the wipe forward so the roof turns slightly before the sills.
\tfloat r2Edge = uR2Front - (vR2Pos.x - 0.35 * (vR2Pos.y - 0.8));
\tfloat r2New = smoothstep(-0.12, 0.12, r2Edge);
\tvec4 diffuseColor = vec4(mix(uR2From, diffuse, r2New), opacity);`,
    )
    .replace(
      "#include <metalnessmap_fragment>",
      "float metalnessFactor = mix(uR2FromMetal, metalness, r2New);",
    )
    .replace(
      "#include <roughnessmap_fragment>",
      "float roughnessFactor = mix(uR2FromRough, roughness, r2New);",
    )
    .replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
\ttotalEmissiveRadiance += uR2Glow * vec3(1.0, 0.93, 0.82) *
\t\t(0.38 * exp(-pow(r2Edge / 0.24, 2.0)) +
\t\t 0.1 * exp(-pow(r2Edge / 0.6, 2.0)));`,
    );
}

function celMaterial(source, painted) {
  const material = new T.MeshBasicMaterial({
    map: source.map,
    side: source.side,
    toneMapped: false,
  });
  // Share the paint colour with the studio material so both styles follow
  // the same swipe and spin, including when switched during an animation.
  material.color = source.color;
  const emission = source.emissive.clone().multiplyScalar(source.emissiveIntensity);
  material.onBeforeCompile = (shader) => {
    if (painted) sweepShader(shader);
    shader.uniforms.celEmission = { value: emission };
    shader.uniforms.celPaint = { value: painted ? 1 : 0 };
    shader.uniforms.celGlass = { value: source.transparent ? 1 : 0 };
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", `varying vec3 celPosition, celNormal;
void main() {`)
      .replace("#include <project_vertex>", `#include <project_vertex>
	celPosition = transformed;
	celNormal = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", `varying vec3 celPosition, celNormal;
uniform vec3 celEmission;
uniform float celPaint, celGlass;
void main() {`)
      .replace("#include <opaque_fragment>", `
	// Face normals bring out the facets. Blend in the vertex normal so
	// the shadow boundary stays legible across the tighter curves.
	vec3 faceNormal = normalize(cross(dFdx(celPosition), dFdy(celPosition)));
	faceNormal *= gl_FrontFacing ? 1.0 : -1.0;
	vec3 normal = normalize(mix(faceNormal, normalize(celNormal), 0.66));
	// Keep broad, hard-edged patches across the metal with irregular joins.
	float seam = sin(celPosition.x * 16.0 + celPosition.y * 17.0)
		* sin(celPosition.y * 29.0 - celPosition.z * 19.0);
	float flank = 1.0 - smoothstep(0.48, 0.78, abs(normal.y));
	float key = dot(normal, normalize(vec3(-0.61, 0.72, 0.45))) + seam * 0.023 * celPaint * flank;
	float baseBand = smoothstep(-0.054, -0.046, key);
	float lightBand = smoothstep(0.344, 0.356, key);
	float glareBand = smoothstep(0.684, 0.696, key);
	float baseLuma = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
	vec3 pigment = max(vec3(0.0), mix(vec3(baseLuma), outgoingLight, 1.0 + 0.31 * celPaint));
	vec3 shadowTone = pigment * vec3(0.29, 0.38, 0.53) + vec3(0.010, 0.006, 0.023) * celPaint;
	vec3 midTone = pigment * vec3(0.68, 0.94, 1.28) + vec3(0.004, 0.014, 0.032) * celPaint;
	vec3 lightTone = pigment * vec3(1.15, 1.34, 1.41) + vec3(0.029, 0.057, 0.068) * celPaint;
	vec3 glareTone = pigment * 1.54 + vec3(0.091, 0.138, 0.137) * celPaint;
	vec3 inked = mix(mix(shadowTone, midTone, baseBand), mix(lightTone, glareTone, glareBand), lightBand);
	// Paint two oblique reflection streaks onto the opaque cabin glass.
	float reflection = celPosition.y + celPosition.x * 0.37 + celPosition.z * 0.22;
	float glassStripe = step(1.20, reflection) - step(1.34, reflection);
	float glassEdge = step(1.37, reflection) - step(1.40, reflection);
	inked += celGlass * (glassStripe * vec3(0.055, 0.090, 0.145) + glassEdge * vec3(0.025, 0.048, 0.070));
	outgoingLight = inked + celEmission;
	#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => painted ? "r2-cel-paint" : "r2-cel-trim";
  return material;
}

export function createCar(model, initialPaint) {
  const paint = paintMaterial();
  return finishCar({ ...mergeCar(model.build(paint)), paint }, initialPaint);
}
// The page's side of a built car: the paint's sweep shader and colour.
function finishCar(built, initialPaint) {
  built.paint.onBeforeCompile = sweepShader;
  applyPaint(built.paint, initialPaint);
  return built;
}

// Built cars, kept for each model so switching back to one skips the build.
// A kept car is lent to one viewer at a time with its studio materials back
// on; that viewer frees the car's GPU copies when it closes and the next
// viewer makes them again. If the kept car is still on show (a switch back
// while the old viewer fades out), a fresh one is built instead.
const keptCars = new Map();
function borrowCar(model, initialPaint) {
  const kept = keptCars.get(model.id);
  if (kept && !kept.lent) {
    kept.lent = true;
    kept.car.children.forEach((mesh, i) => (mesh.material = kept.studio[i]));
    applyPaint(kept.paint, initialPaint);
    return kept;
  }
  const loan = keep(createCar(model, initialPaint), true);
  if (!kept) keptCars.set(model.id, loan);
  return loan;
}
const keep = (built, lent = false) => ({
  ...built,
  studio: built.car.children.map((mesh) => mesh.material),
  lent,
});

// Build a model's car in the background (car-worker.js) and keep it, so the
// viewer opening it next finds it ready and the page keeps animating
// meanwhile. Resolves once it is kept, or when the worker fails or takes too
// long; the viewer then builds the car itself as before.
const WORKER_WAIT_MS = 8000;
let worker = null,
  workerFailures = 0;
const waiting = new Map();
export function prepareCar(id) {
  // A worker that fails twice in a visit (a site policy can block workers)
  // leaves every build to the viewer from then on.
  if (keptCars.has(id) || workerFailures >= 2) return Promise.resolve();
  if (waiting.has(id)) return waiting.get(id).promise;
  let settle;
  const promise = new Promise((resolve) => (settle = resolve));
  const timer = setTimeout(() => settleWait(id), WORKER_WAIT_MS);
  waiting.set(id, { promise, settle, timer });
  try {
    worker ??= startWorker();
    worker.postMessage({ id });
  } catch {
    workerFailed();
  }
  return promise;
}
function settleWait(id) {
  const wait = waiting.get(id);
  waiting.delete(id);
  if (!wait) return;
  clearTimeout(wait.timer);
  wait.settle();
}
function workerFailed() {
  [...waiting.keys()].forEach(settleWait);
  worker?.terminate();
  worker = null;
  workerFailures += 1;
}
function startWorker() {
  const w = new Worker(new URL("./car-worker.js?v=worker", import.meta.url), { type: "module" });
  w.onmessage = ({ data: { id, data } }) => {
    if (data && !keptCars.has(id)) keptCars.set(id, keep(finishCar(unpackCar(data), paintById(id))));
    settleWait(id);
  };
  // A worker that cannot start, run or send its car back.
  w.onerror = w.onmessageerror = workerFailed;
  return w;
}

// An offline studio lighting rig. The softboxes appear as broad highlights in
// the paint and windows and the darker horizon defines the shoulder contour.
function studioEnvironment(renderer) {
  // Linear radiance above 1 keeps the long strip lights distinct from the
  // surrounding cove after the reflection is filtered for each finish.
  const width = 512,
    height = 256,
    pixels = new Uint16Array(width * height * 4);
  const half = T.DataUtils.toHalfFloat,
    step = T.MathUtils.smoothstep;
  const sky = [
    [-Math.PI / 2, 0.34],
    [-0.47, 0.5],
    [-0.14, 0.19],
    [-0.025, 0.025],
    [0.09, 0.075],
    [0.29, 0.21],
    [0.53, 0.75],
    [0.78, 1.14],
    [1.12, 0.98],
    [Math.PI / 2, 0.64],
  ];
  // Longitude, elevation, angular half-width/height, incline, linear RGB.
  const boxes = [
    [1.19, 0.39, 1.3, 0.19, 0.055, [1.24, 1.34, 1.38]],
    [-1.65, 0.49, 1.1, 0.23, -0.12, [1.41, 1.59, 1.67]],
    [2.75, 0.69, 0.76, 0.17, -0.075, [1.75, 1.61, 1.43]],
    [-2.79, 0.16, 0.48, 0.24, 0.12, [0.61, 0.65, 0.67]],
  ];
  let at = 0;
  for (let y = 0; y < height; y++) {
    const lat = ((y + 0.5) / height - 0.5) * Math.PI;
    const upper = sky.findIndex(([h]) => h >= lat),
      [lowerAngle, lo] = sky[upper - 1],
      [upperAngle, hi] = sky[upper];
    const base = T.MathUtils.lerp(lo, hi, step(lat, lowerAngle, upperAngle));
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const cove = base * (0.91 + 0.09 * Math.cos(2 * lon - 0.45));
      let r = cove * 0.96,
        g = cove,
        b = cove * (1 + 0.05 * Math.sin(lat));
      for (const [az, el, w, h, tilt, color] of boxes) {
        const d =
          T.MathUtils.euclideanModulo(lon - az + Math.PI, 2 * Math.PI) -
          Math.PI;
        const vertical = Math.abs(lat - el - tilt * d);
        const intensity =
          (1 - step(Math.abs(d), w * 0.7, w)) *
          (1 - step(vertical, h * 0.42, h));
        r += color[0] * intensity;
        g += color[1] * intensity;
        b += color[2] * intensity;
      }
      pixels[at++] = half(r);
      pixels[at++] = half(g);
      pixels[at++] = half(b);
      pixels[at++] = half(1);
    }
  }
  const source = new T.DataTexture(
    pixels,
    width,
    height,
    T.RGBAFormat,
    T.HalfFloatType,
  );
  source.colorSpace = T.LinearSRGBColorSpace;
  source.mapping = T.EquirectangularReflectionMapping;
  source.minFilter = source.magFilter = T.LinearFilter;
  source.needsUpdate = true;
  const pmrem = new T.PMREMGenerator(renderer),
    target = pmrem.fromEquirectangular(source);
  pmrem.dispose();
  source.dispose();
  return target;
}

function contactShadow(scene, model) {
  const { frontAxle, rearAxle, halfTrack } = model.runningGear,
    [floorWidth, floorDepth] = model.shadow.size;
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 384;
  const ctx = canvas.getContext("2d");
  function lobe(x, y, rx, ry, opacity) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, "rgba(25,36,35," + opacity + ")");
    grad.addColorStop(0.58, "rgba(25,36,35," + opacity * 0.63 + ")");
    grad.addColorStop(1, "rgba(25,36,35,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  for (const shape of model.shadow.lobes) lobe(...shape);
  for (const x of [frontAxle, rearAxle])
    for (const s of [-1, 1]) {
      const cx = 384 + (x * 768) / floorWidth;
      const cy = 192 + (s * halfTrack * 384) / floorDepth;
      lobe(cx, cy, 54, 25, 0.5);
      lobe(cx, cy, 21, 14, 0.82);
    }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const floor = new T.Mesh(new T.PlaneGeometry(floorWidth, floorDepth), mat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.005;
  scene.add(floor);
  return { floor, texture };
}

/**
 * Mount a private, self-contained WebGL viewer for `model` (a loaded model
 * definition, such as r2.js). onSelect(id) is called by mesh hits,
 * onProject({id:{x,y,visible}}) when the camera changes.
 * view(name), rotate(-1|1), zoom(-1|1), reset(), destroy() are synchronous.
 * pose() returns the camera's pose; pass it as `pose` to open another viewer
 * at the same angle, height and zoom.
 */
export function initVehicle(
  container,
  model,
  {
    onSelect = () => {},
    onReady = () => {},
    onProject = () => {},
    onError = () => {},
    paint: initialPaint = paintById(model.id),
    style: initialStyle = "studio",
    pose = null,
  } = {},
) {
  const sensors = Object.fromEntries(
    Object.entries(model.hotspots).map(([id, spot]) => [
      id,
      { ...spot, at: V(...spot.at) },
    ]),
  );
  const views = { overview: [azimuth, elevation, 1], ...model.views };
  let renderer;
  try {
    renderer = new T.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
  } catch (error) {
    onError(error);
    return {
      view() {},
      rotate() {},
      zoom() {},
      reset() {},
      pose() {
        return null;
      },
      setPaint() {},
      setStyle() {},
      destroy() {},
    };
  }
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const canvas = renderer.domElement;
  canvas.style.cssText =
    "width:100%;height:100%;display:block;touch-action:none;cursor:grab;";
  canvas.setAttribute("aria-hidden", "true");
  container.prepend(canvas);
  const scene = new T.Scene();
  scene.environmentIntensity = 1.05;
  const key = new T.DirectionalLight(0xfff6e9, 1.38);
  key.position.set(-3.4, 6.5, 4.6);
  scene.add(key);
  const kicker = new T.DirectionalLight(0xe8f5ff, 0.66);
  kicker.position.set(2.8, 3.2, -2.8);
  scene.add(kicker);
  const fill = new T.HemisphereLight(0xe7eff1, 0xb4b2a9, 0.79);
  scene.add(fill);
  const loan = borrowCar(model, initialPaint);
  const { car, materials, paint, studio: studioMaterials } = loan;
  const styleMaterials = { cel: new Map(), neon: new Map() };
  scene.add(car);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -3,
    right: 3,
    top: 2.7,
    bottom: -2.7,
    near: 1,
    far: 15,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.012;
  key.shadow.bias = -0.00022;
  const camera = new T.PerspectiveCamera(18, 1, 0.1, 100),
    caster = new T.Raycaster();
  const focus = V(...model.focus);
  let fitFor = () => 1;
  const directions = { yaw: azimuth, pitch: elevation, scale: 1, ...pose?.target };
  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
  // Start exactly on the loading line drawing's pose so the model fades in
  // over it without shifting, or on the pose handed over by another viewer.
  const current = { ...directions, ...pose?.current };
  let frame = 0,
    last = 0,
    width = 0,
    height = 0,
    dead = false,
    ready = false;
  const pointers = new Map();
  let pressed = null,
    pinch = 0;
  const SWEEP_MS = 1300,
    SPIN_MS = 1800;
  let paintChange = null,
    paintSpin = null;
  let style, bodyInk, outline, environment, shadow;
  let cameraYaw, cameraPitch;

  function setStyle(next) {
    if (dead || next === style) return;
    style = next;
    // Only Studio has PBR materials that use the environment and shadow map.
    if (style === "studio" && !environment) {
      environment = studioEnvironment(renderer);
      scene.environment = environment.texture;
      for (const material of materials) {
        if (material.envMapIntensity !== 1) material.envMap = environment.texture;
      }
      renderer.shadowMap.needsUpdate = true;
    }
    if (style === "cel" && !bodyInk) {
      bodyInk = model.buildInk();
      scene.add(bodyInk);
    }
    const palette = styleMaterials[style];
    if (palette && !outline) {
      outline = createVehicleOutline(renderer);
      if (width >= 2 && height >= 2) outline.resize(width, height);
    }
    if (bodyInk) bodyInk.visible = style === "cel";
    if (style !== "neon" && !shadow) shadow = contactShadow(scene, model);
    if (shadow) shadow.floor.visible = style !== "neon";
    car.children.forEach((mesh, index) => {
      const studio = studioMaterials[index];
      if (palette && !palette.has(studio)) {
        const material = style === "cel"
          ? celMaterial(studio, studio === paint)
          : createNeonMaterial(studio, studio === paint ? sweepShader : null);
        palette.set(studio, material);
      }
      mesh.material = palette?.get(studio) ?? studio;
    });
    schedule();
  }

  function draw(timestamp) {
    frame = 0;
    if (dead || width < 2 || height < 2) return;
    const dt = last ? Math.min((timestamp - last) / 1000, 0.07) : 1 / 60;
    last = timestamp;
    const t = lessMotion.matches
      ? 1
      : 1 - Math.exp(-dt * (pointers.size ? 28 : 8.4));
    let moving = false;
    for (const k of ["yaw", "pitch", "scale"]) {
      const diff = directions[k] - current[k];
      if (Math.abs(diff) < 0.0003) current[k] = directions[k];
      else {
        current[k] += t * diff;
        moving = true;
      }
    }
    // A colour change runs a nose-to-tail sweep; the camera stays put.
    if (paintChange) {
      const k = clamp((timestamp - paintChange.start) / paintChange.duration, 0, 1);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      paintChange.progress = e;
      sweep.uR2Front.value = T.MathUtils.lerp(-3.4, 3.4, e);
      sweep.uR2Glow.value = paintChange.glow * (1 - T.MathUtils.smoothstep(k, 0.82, 1));
      if (k >= 1 || lessMotion.matches) endSweep();
      else moving = true;
    }
    const spinAngle = paintSpin ? animateSpin(timestamp) : 0;
    if (paintSpin) moving = true;
    // Fixed distance and a framing scale that depends only on camera height:
    // turning the car never changes its size or perspective on screen.
    const yaw = current.yaw + spinAngle;
    const zoom = fitFor(current.pitch) * current.scale;
    const poseChanged = yaw !== cameraYaw || current.pitch !== cameraPitch;
    const zoomChanged = zoom !== camera.zoom;
    if (poseChanged) {
      cameraYaw = yaw;
      cameraPitch = current.pitch;
      placeCamera(camera, cameraYaw, cameraPitch, focus);
    }
    if (zoomChanged) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
    }
    if (styleMaterials[style]) outline.render(scene, camera, style === "neon");
    else renderer.render(scene, camera);
    // Paint and style changes can repaint the car without moving its hotspots.
    if (poseChanged || zoomChanged) projectHotspots();
    if (!ready) {
      ready = true;
      onReady();
    }
    if (moving) schedule();
    else last = 0;
  }
  function projectHotspots() {
    const projected = {};
    const eye = camera.position.clone().sub(focus).normalize();
    const nearSide = clamp(eye.z / 0.5, -1, 1);
    for (const [id, spot] of Object.entries(sensors)) {
      const p = spot.at.clone();
      let exposed;
      if (spot.eyeX) {
        if (spot.nearSide) p.z *= nearSide;
        if (spot.tail) {
          const hatch = T.MathUtils.smoothstep(eye.x, ...spot.tailFrom);
          p.set(
            T.MathUtils.lerp(p.x, spot.tail[0], hatch),
            T.MathUtils.lerp(p.y, spot.tail[1], hatch),
            p.z * (1 - hatch),
          );
        }
        exposed = eye.x > spot.eyeX[0] && eye.x < spot.eyeX[1];
      } else {
        exposed =
          ((camera.position.z - p.z) * Math.sign(p.z)) / ORBIT.radius > 0.14 &&
          eye.y < 0.88;
      }
      const q = p.clone().project(camera);
      const visible = exposed && Math.abs(q.x) < 0.99 && Math.abs(q.y) < 0.99;
      projected[id] = { x: (q.x + 1) / 2, y: (1 - q.y) / 2, visible };
    }
    onProject(projected);
  }
  function schedule() {
    if (!frame && !dead) frame = requestAnimationFrame(draw);
  }
  function size() {
    const rect = container.getBoundingClientRect();
    const nextWidth = Math.round(rect.width);
    const nextHeight = Math.round(rect.height);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const sizeChanged = nextWidth !== width || nextHeight !== height;
    const pixelRatioChanged = pixelRatio !== renderer.getPixelRatio();
    if (!sizeChanged && !pixelRatioChanged) return;
    width = nextWidth;
    height = nextHeight;
    if (width < 2 || height < 2) return;
    if (sizeChanged) {
      fitFor = frameCamera(camera, width / height, model);
      // Framing samples multiple poses. Restore the active camera on the next draw.
      cameraYaw = undefined;
    }
    if (pixelRatioChanged) renderer.setPixelRatio(pixelRatio);
    if (sizeChanged) renderer.setSize(width, height, false);
    outline?.resize(width, height);
    schedule();
  }
  const observer = new ResizeObserver(size);
  observer.observe(container);
  function changeView(name) {
    finishSpin(true);
    const target = views[name] || views.overview;
    const delta = Math.atan2(
      Math.sin(target[0] - current.yaw),
      Math.cos(target[0] - current.yaw),
    );
    directions.yaw = current.yaw + delta;
    directions.pitch = target[1];
    directions.scale = target[2];
    schedule();
  }
  function rotate(dir) {
    finishSpin(true);
    directions.yaw += (dir * Math.PI) / 6;
    schedule();
  }
  function zoom(delta) {
    finishSpin(true);
    directions.scale = clamp(
      directions.scale * Math.exp(delta * 0.105),
      0.72,
      1.43,
    );
    schedule();
  }
  function pointerDown(e) {
    if (e.button !== 0 && e.pointerType !== "touch") return;
    finishSpin(true);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    if (pointers.size === 1)
      pressed = { x: e.clientX, y: e.clientY, drag: false };
    else if (pointers.size === 2) {
      pressed.drag = true;
      const [a, b] = [...pointers.values()];
      pinch = Math.hypot(a.x - b.x, a.y - b.y);
    }
    canvas.style.cursor = "grabbing";
  }
  function hit(e) {
    const rect = canvas.getBoundingClientRect();
    const ndc = new T.Vector2(
      (2 * (e.clientX - rect.left)) / rect.width - 1,
      1 - (2 * (e.clientY - rect.top)) / rect.height,
    );
    caster.setFromCamera(ndc, camera);
    return caster.intersectObjects(car.children, false)[0]?.object.userData.id;
  }
  function move(e) {
    const old = pointers.get(e.pointerId);
    if (!old) {
      if (e.pointerType === "mouse")
        canvas.style.cursor = hit(e) ? "pointer" : "grab";
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()],
        length = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && length > 0)
        directions.scale = clamp(
          (directions.scale * length) / pinch,
          0.72,
          1.43,
        );
      pinch = length;
      schedule();
      return;
    }
    if (
      !pressed ||
      (!pressed.drag &&
        Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 5)
    )
      return;
    pressed.drag = true;
    directions.yaw -= (e.clientX - old.x) * 0.01;
    directions.pitch = clamp(
      directions.pitch + (e.clientY - old.y) * 0.006,
      0.005,
      ORBIT.maxPitch,
    );
    schedule();
  }
  function up(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      if (pressed && !pressed.drag && e.type === "pointerup") {
        const id = hit(e);
        if (id) onSelect(id);
      }
      pressed = null;
      canvas.style.cursor = "grab";
    }
    if (canvas.hasPointerCapture(e.pointerId))
      canvas.releasePointerCapture(e.pointerId);
  }
  function wheel(e) {
    if (e.ctrlKey || e.metaKey || document.activeElement === canvas) {
      e.preventDefault();
      zoom(clamp(-e.deltaY * 0.04, -2, 2));
    }
  }
  function lost(e) {
    e.preventDefault();
    onError(new Error("3D graphics context lost"));
    api.destroy();
  }
  canvas.addEventListener("pointerdown", pointerDown);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("lostpointercapture", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  canvas.addEventListener("webglcontextlost", lost);
  function endSweep() {
    paintChange = null;
    sweep.uR2Front.value = 10;
    sweep.uR2Glow.value = 0;
  }
  function saveSweepSource() {
    sweep.uR2From.value.copy(paint.color);
    sweep.uR2FromMetal.value = paint.metalness;
    sweep.uR2FromRough.value = paint.roughness;
  }
  function beginSweep(duration, glow) {
    paintChange = { start: performance.now(), progress: 0, duration, glow };
    schedule();
  }
  function startSpin(target) {
    // If a swipe is still visible, start from the finish covering most of the body.
    if (paintChange && paintChange.progress <= 0.5) {
      paint.color.copy(sweep.uR2From.value);
      paint.metalness = sweep.uR2FromMetal.value;
      paint.roughness = sweep.uR2FromRough.value;
    }
    endSweep();
    // A new choice during the spin updates the reveal while the orbit continues.
    const spin = paintSpin ?? { start: performance.now(), angle: 0, progress: 0 };
    const { metalness, roughness, clearcoat, iridescence } = paint;
    spin.from = { color: paint.color.clone(), metalness, roughness, clearcoat, iridescence };
    spin.target = target;
    spin.toColor = new T.Color(target.color);
    spin.revealAt = Math.max(0.5, spin.progress);
    paintSpin = spin;
  }
  function animateSpin(timestamp) {
    const spin = paintSpin;
    const progress = clamp((timestamp - spin.start) / SPIN_MS, 0, 1);
    if (progress === 1 || lessMotion.matches) {
      finishSpin();
      return 0;
    }
    spin.progress = progress;
    const { lerp, smoothstep, smootherstep } = T.MathUtils;
    // Concentrate the rotation in the middle and ease gently at both ends.
    spin.angle = 2 * Math.PI * smootherstep(progress, 0, 1);
    const grey = smoothstep(progress, 0, 0.34) * (1 - smoothstep(progress, 0.5, 0.98));
    canvas.style.filter = `grayscale(${grey})`;
    const reveal = smoothstep(progress, spin.revealAt, 1);
    paint.color.lerpColors(spin.from.color, spin.toColor, reveal);
    for (const property of ["metalness", "roughness", "clearcoat", "iridescence"]) {
      paint[property] = lerp(spin.from[property], spin.target[property] ?? 0, reveal);
    }
    return spin.angle;
  }
  function finishSpin(keepAngle = false) {
    if (!paintSpin) return;
    if (keepAngle) {
      const angle = Math.atan2(Math.sin(paintSpin.angle), Math.cos(paintSpin.angle));
      current.yaw += angle;
      directions.yaw += angle;
    }
    applyPaint(paint, paintSpin.target);
    paintSpin = null;
    canvas.style.removeProperty("filter");
  }
  const api = {
    setStyle,
    revealPaint() {
      // Cel uses the sweep for a change of pigment, with no highlight to reveal.
      if (style === "cel" || !ready || lessMotion.matches || paintChange || paintSpin) return;
      // Both sides of the opening sweep use the selected finish, so only the light moves.
      saveSweepSource();
      beginSweep(560, 0.42);
    },
    setPaint(p, transition = "swipe") {
      if (lessMotion.matches || !ready) {
        finishSpin();
        endSweep();
        applyPaint(paint, p);
        schedule();
        return;
      }
      if (transition === "spin") {
        startSpin(p);
        schedule();
        return;
      }
      finishSpin(true);
      // A change mid-sweep starts from whichever finish covers most of the car.
      if (!paintChange || paintChange.progress > 0.5) saveSweepSource();
      applyPaint(paint, p);
      beginSweep(SWEEP_MS, 1);
    },
    pose() {
      finishSpin(true);
      return { current: { ...current }, target: { ...directions } };
    },
    view: changeView,
    rotate,
    zoom,
    reset: () => changeView("overview"),
    destroy() {
      if (dead) return;
      dead = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("lostpointercapture", up);
      canvas.removeEventListener("wheel", wheel);
      car.children.forEach((o) => o.geometry.dispose());
      for (const palette of Object.values(styleMaterials)) {
        palette.forEach((material) => material.dispose());
      }
      outline?.dispose();
      bodyInk?.children.forEach((mesh) => {
        mesh.geometry.dispose();
        mesh.material.dispose();
      });
      materials.forEach((m) => {
        m.map?.dispose();
        m.dispose();
      });
      environment?.dispose();
      key.shadow.dispose();
      if (shadow) {
        shadow.floor.geometry.dispose();
        shadow.floor.material.dispose();
        shadow.texture.dispose();
      }
      renderer.dispose();
      scene.remove(car);
      loan.lent = false;
      // Release the WebGL context now: browsers keep only about 16, and a
      // model switch makes a new one each time.
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
  setStyle(initialStyle);
  size();
  return api;
}
