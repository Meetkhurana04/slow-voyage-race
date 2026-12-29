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

export function patch(source: string, anchor: string, addition: string) {
  if (!source.includes(anchor)) throw new Error(`shader anchor missing: ${anchor}`)
  return source.replace(anchor, `${anchor}\n${addition}`)
}
