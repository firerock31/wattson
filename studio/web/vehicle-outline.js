import * as T from "./vendor/three.module.min.js";

export function createVehicleOutline(renderer) {
  const target = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    samples: Math.min(4, renderer.capabilities.maxSamples),
  });
  const uniforms = {
    carColor: { value: target.texture },
    carDepth: { value: target.depthTexture },
    inkPixel: { value: new T.Vector2() },
    cssSize: { value: new T.Vector2() },
    clip: { value: new T.Vector2() },
    neon: { value: false },
  };
  const material = new T.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: T.NoBlending,
    toneMapped: false,
    vertexShader: `varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`,
    fragmentShader: `#include <packing>
uniform sampler2D carColor, carDepth;
uniform vec2 inkPixel, cssSize, clip;
uniform bool neon;
varying vec2 vUv;

float depthAt(vec2 uv) {
  return -perspectiveDepthToViewZ(texture2D(carDepth, uv).r, clip.x, clip.y);
}

void main() {
  vec4 color = texture2D(carColor, vUv);
  float center = depthAt(vUv);
  vec2 radius = 1.6 * inkPixel;
  if (!neon) {
    // Vary the cel stroke pressure over irregular stretches of the outline.
    vec2 p = vUv * cssSize;
    float grain = sin(p.x * 0.19 + p.y * 0.11) * sin(p.y * 0.23 - p.x * 0.13);
    radius = inkPixel * (2.65 + grain * 0.47 + 0.22 * sin(dot(p, vec2(0.64, 0.41))));
  }
  float outside = step(clip.y - 0.02, center);
  float nearest = center;
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float angle = float(i) * 0.785398;
    vec2 offset = vec2(cos(angle), sin(angle)) * radius * mix(0.70, 1.0, outside);
    nearest = min(nearest, depthAt(vUv + offset));
    if (neon) {
      vec3 nearby = texture2D(carColor, vUv + offset * 3.0).rgb;
      glow += max(nearby - 0.17, 0.0);
    }
  }
  // The shadow plane doesn't write depth. Only the vehicle throws an outline.
  // Short depth jumps pick up overlapping forms like the wheels and mirrors.
  float edge = smoothstep(0.095, 0.23, center - nearest) * mix(0.80, 0.96, outside);
  edge = max(edge, (1.0 - outside) * (1.0 - color.a) * 0.96);
  vec3 ink = vec3(0.005, 0.006, 0.011);
  if (neon) {
    edge = smoothstep(0.060, 0.18, center - nearest) * mix(0.48, 0.78, outside);
    ink = vec3(0.037, 0.60, 0.85);
  }
  float alpha = color.a * (1.0 - edge) + edge;
  vec3 rgb = color.rgb * (1.0 - edge) + ink * edge;
  if (neon) {
    vec3 bloom = 0.11 * glow;
    alpha = clamp(alpha + max(bloom.r, max(bloom.g, bloom.b)), 0.0, 1.0);
    rgb += bloom;
  }
  rgb /= max(alpha, 0.0001);
  gl_FragColor = vec4(rgb, alpha);
  #include <colorspace_fragment>
  gl_FragColor.rgb *= alpha;
}`,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new T.Scene();
  scene.add(quad);
  const camera = new T.Camera();
  const bufferSize = new T.Vector2();

  return {
    resize(width, height) {
      renderer.getDrawingBufferSize(bufferSize);
      target.setSize(bufferSize.x, bufferSize.y);
      const brushScale = T.MathUtils.clamp(width / 550, 0.68, 1);
      uniforms.inkPixel.value.set(brushScale / width, brushScale / height);
      uniforms.cssSize.value.set(width, height);
    },
    render(vehicleScene, vehicleCamera, neon) {
      uniforms.clip.value.set(vehicleCamera.near, vehicleCamera.far);
      uniforms.neon.value = neon;
      renderer.setRenderTarget(target);
      renderer.render(vehicleScene, vehicleCamera);
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    },
    dispose() {
      target.dispose();
      quad.geometry.dispose();
      material.dispose();
    },
  };
}
