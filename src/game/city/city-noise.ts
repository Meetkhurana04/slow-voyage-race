import type * as THREE from 'three'

export const cityNoise = /* glsl */ `
float cityHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float cityNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = cityHash(i);
  float b = cityHash(i + vec2(1.0, 0.0));
  float c = cityHash(i + vec2(0.0, 1.0));
  float d = cityHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float cityFbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * cityNoise(p);
    p = p * 2.03 + 17.1;
    amp *= 0.5;
  }
  return sum;
}
`

export const cityBump = /* glsl */ `
vec3 cityDx = dFdx(-vViewPosition);
vec3 cityDy = dFdy(-vViewPosition);
vec3 cityR1 = cross(cityDy, normal);
vec3 cityR2 = cross(normal, cityDx);
float cityDet = dot(cityDx, cityR1) * faceDirection;
normal = normalize(abs(cityDet) * normal - sign(cityDet) * (dFdx(cityHeight) * cityR1 + dFdy(cityHeight) * cityR2));
`

export function hash(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

function patch(source: string, anchor: string, addition: string) {
  if (!source.includes(anchor)) throw new Error(`shader anchor missing: ${anchor}`)
  return source.replace(anchor, `${anchor}\n${addition}`)
}

type Patches = [anchor: string, code: string][]

export function decorate<T extends THREE.Material>(
  material: T,
  key: string,
  vertex: Patches,
  fragment: Patches,
  uniforms: Record<string, THREE.IUniform> = {},
) {
  material.customProgramCacheKey = () => key
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = vertex.reduce(
      (source, [a, c]) => patch(source, a, c),
      shader.vertexShader,
    )
    shader.fragmentShader = fragment.reduce(
      (source, [a, c]) => patch(source, a, c),
      shader.fragmentShader,
    )
  }
  return material
}
