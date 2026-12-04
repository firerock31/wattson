import * as T from "./vendor/three.module.min.js";

export function createNeonMaterial(source, paintSweep) {
  const material = new T.MeshBasicMaterial({ side: source.side, toneMapped: false });
  material.color = source.color;
  const lamp = source.emissiveIntensity >= 0.14 && source.emissive.getHex() !== 0;
  const red = lamp && source.emissive.r > source.emissive.b * 2;
  const light = new T.Color(red ? 0xff294d : 0xe2fcff);
  light.multiplyScalar(lamp ? (red ? 0.9 : 0.85) : 0);
  const edge = paintSweep ? 0 : Math.max(source.userData.neonLine ?? 0, source.metalness * 0.18);

  material.onBeforeCompile = (shader) => {
    paintSweep?.(shader);
    shader.uniforms.neonLamp = { value: light };
    shader.uniforms.neonEdge = { value: edge };
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", `varying vec3 neonPosition, neonNormal, neonEye;
void main() {`)
      .replace("#include <project_vertex>", `#include <project_vertex>
  neonPosition = transformed;
  neonNormal = normalMatrix * normal;
  neonEye = -mvPosition.xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", `varying vec3 neonPosition, neonNormal, neonEye;
uniform vec3 neonLamp;
uniform float neonEdge;

float trace(float coordinate, float width) {
  float pixel = max(fwidth(coordinate), 0.0001);
  return (1.0 - smoothstep(width, width + pixel, abs(coordinate))) * min(1.0, 1.5 * width / pixel);
}

void main() {`)
      .replace("#include <opaque_fragment>", `
  float facing = abs(dot(normalize(neonEye), normalize(neonNormal)));
  float rim = pow(1.0 - facing, 5.6);
  vec3 cyan = vec3(0.035, 0.68, 1.0);
  vec3 shell = vec3(0.004, 0.010, 0.024) + outgoingLight * ${paintSweep ? "0.50" : "0.028"};
  float lines = 0.40 * rim + neonEdge;
  ${paintSweep ? `
  // Draw a sparse set of section curves directly on the painted panels.
  vec3 p = neonPosition;
  float shoulder = 1.048 + 0.039 * p.x + 0.018 * p.x * p.x;
  float side = smoothstep(0.72, 0.89, abs(p.z));
  float hood = (1.0 - smoothstep(-1.21, -0.93, p.x)) * smoothstep(1.10, 1.14, p.y);
  float fascia = smoothstep(2.12, 2.29, abs(p.x)) * (1.0 - smoothstep(0.73, 0.88, abs(p.z)));
  float sections = trace(fract((p.x + 0.04) / 0.47 + 0.5) - 0.5, 0.009);
  float hoodRail = trace(abs(p.z) - (0.46 + 0.049 * (p.x + 1.4)), 0.005)
    + 0.6 * trace(abs(p.z) - 0.68, 0.005);
  lines += side * (0.33 * trace(p.y - shoulder, 0.005)
    + 0.17 * trace(p.y - (0.64 + 0.026 * p.x), 0.005)
    + 0.14 * sections * smoothstep(0.56, 0.76, p.y) * (1.0 - smoothstep(1.04, 1.17, p.y)));
  lines += hood * (0.34 * hoodRail + 0.15 * sections);
  lines += 0.19 * fascia * trace(p.y - (p.x < 0.0 ? 0.815 : 0.928) + 0.052 * p.z * p.z, 0.005);
  lines += uR2Glow * 0.36 * exp(-pow(r2Edge / 0.13, 2.0));
  ` : ""}
  outgoingLight = shell + cyan * lines + neonLamp;
  #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => paintSweep ? "r2-neon-paint" : "r2-neon-trim";
  return material;
}
