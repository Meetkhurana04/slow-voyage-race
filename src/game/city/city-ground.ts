import * as THREE from 'three'
import { roadLevel, roadPoint, roadways } from '../road'
import { type CityTrack, cityRoad } from './city'
import { cityNoise, patch } from './city-noise'

const tints = { dust: '#6f6a61', paver: '#a39686', concrete: '#a9a59c', asphalt: '#38383b' }
type GroundKind = keyof typeof tints

const random = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
const cell = (id: string, offset: number) => `cityHash(mod(${id}, 251.0) + ${offset.toFixed(2)})`

const bump = `{
vec3 cityDx = dFdx(-vViewPosition);
vec3 cityDy = dFdy(-vViewPosition);
vec3 cityR1 = cross(cityDy, normal);
vec3 cityR2 = cross(normal, cityDx);
float cityDet = dot(cityDx, cityR1) * faceDirection;
normal = normalize(abs(cityDet) * normal - sign(cityDet) * (dFdx(cityHeight) * cityR1 + dFdy(cityHeight) * cityR2));
}`

const surfaces: Record<GroundKind, string> = {
  dust: `
float dustBig = cityFbm(cityP * 0.07);
float dustMid = cityFbm(cityQ * 1.4 + 7.0);
float dustTuft = smoothstep(0.6, 0.72, cityFbm(cityQ * 1.9 + 31.0));
vec2 dustCell = floor(cityQ * 5.0);
float dustSpeck = step(0.99, ${cell('dustCell', 0.1)}) * step(length(fract(cityQ * 5.0) - 0.5), 0.22) * cityDetail;
cityTint = mix(vec3(1.14, 1.08, 0.97), vec3(0.84, 0.82, 0.8), smoothstep(0.35, 0.65, dustBig)) * (0.88 + 0.24 * dustMid);
cityTint = mix(cityTint, vec3(0.58, 0.64, 0.44), dustTuft * 0.7);
cityTint = mix(cityTint, mix(vec3(1.7, 1.65, 1.55), vec3(0.7, 0.9, 1.6), step(0.5, ${cell('dustCell', 0.5)})), dustSpeck);
cityHeight = dustMid * 0.012 + dustTuft * 0.01;
cityAo = 1.0 - 0.25 * dustTuft;`,
  paver: `
vec2 paverG = cityQ / 0.3;
vec2 paverId = floor(paverG);
vec2 paverE = min(fract(paverG), 1.0 - fract(paverG));
float paverR = ${cell('paverId', 0.2)};
float paverGroove = (1.0 - smoothstep(0.015, 0.06, min(paverE.x, paverE.y))) * cityDetail;
float paverMissing = step(0.975, ${cell('paverId', 0.31)});
float paverBroken = step(0.92, ${cell('paverId', 0.67)}) * step(0.5, cityNoise(paverG * 3.0 + paverR * 17.0)) * (1.0 - paverMissing);
float paverStain = smoothstep(0.55, 0.75, cityFbm(cityP * 0.3 + 3.0));
cityTint = vec3(0.9 + 0.2 * paverR, 0.9 + 0.17 * paverR, 0.88 + 0.12 * ${cell('paverId', 0.13)});
cityTint *= mix(1.0, 0.7, paverGroove) * mix(1.0, 0.82, paverBroken) * mix(1.0, 0.7, paverStain);
cityTint = mix(cityTint, vec3(0.62, 0.55, 0.47), paverMissing);
cityHeight = 0.004 * paverR - 0.006 * paverGroove - 0.02 * paverMissing - 0.004 * paverBroken;
cityRough = mix(1.0, 0.7, paverStain);
cityAo = 1.0 - 0.5 * max(paverGroove, paverMissing * 0.7);`,
  concrete: `
float concB = cityFbm(cityP * 0.35);
float concF = cityFbm(cityQ * 3.0 + 9.0);
float concBlot = smoothstep(0.58, 0.75, cityFbm(cityP * 0.8 + 2.0));
float concC = abs(cityFbm(cityQ * 0.45 + 21.0) - 0.5);
float concCrack = (1.0 - smoothstep(0.0, fwidth(concC) * 1.2 + 0.003, concC)) * step(0.5, cityNoise(cityP * 0.15 + 4.0)) * cityDetail;
cityTint = vec3(0.84 + 0.3 * concB) * (0.94 + 0.12 * concF) * mix(1.0, 0.78, concBlot) * mix(1.0, 0.5, concCrack);
cityHeight = concF * 0.003 - concCrack * 0.004;
cityRough = 0.92 + 0.08 * concF;
cityAo = 1.0 - 0.55 * concCrack;`,
  asphalt: `
vec2 asphCell = floor(cityP / 6.0);
vec2 asphF = fract(cityP / 6.0);
float asphRepair = step(0.82, ${cell('asphCell', 0.4)}) * step(0.12, asphF.x) * step(asphF.x, 0.7) * step(0.2, asphF.y) * step(asphF.y, 0.9);
float asphGrain = cityNoise(mod(cityP, 7.68) * 30.0);
float asphStone = step(0.9, ${cell('floor(cityQ * 45.0)', 0.7)}) * cityDetail;
float asphOil = smoothstep(0.6, 0.72, cityFbm(cityP * 0.4 + 13.0));
cityTint = vec3(0.86 + 0.22 * asphGrain + 0.35 * asphStone) * mix(1.0, 0.82, asphRepair) * mix(1.0, 0.55, asphOil) * (0.92 + 0.16 * cityFbm(cityP * 0.12));
cityHeight = 0.0015 * asphGrain + 0.001 * asphStone + 0.003 * asphRepair;
cityRough = mix(1.0, 0.35, asphOil) * mix(1.0, 0.9, asphRepair);
cityAo = 0.9 + 0.1 * asphGrain;`,
}

function decorate(
  material: THREE.MeshStandardMaterial,
  key: string,
  fragment: [string, string][],
  attribute?: [string, string],
) {
  const [type, name] = attribute ?? []
  const varying = type ? `\nvarying ${type} vCity_${name};` : ''
  material.customProgramCacheKey = () => key
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = patch(
      patch(
        shader.vertexShader,
        '#include <common>',
        `varying vec3 vCityWorld;${varying}${type ? `\nattribute ${type} ${name};` : ''}`,
      ),
      '#include <begin_vertex>',
      `vCityWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;${type ? `\nvCity_${name} = ${name};` : ''}`,
    )
    shader.fragmentShader = fragment.reduce(
      (source, [anchor, code]) => patch(source, anchor, code),
      patch(
        shader.fragmentShader,
        '#include <common>',
        `varying vec3 vCityWorld;${varying}\n${cityNoise}`,
      ),
    )
  }
  return material
}

export function groundMaterial(
  kind: GroundKind,
  options: THREE.MeshStandardMaterialParameters = {},
) {
  return decorate(
    new THREE.MeshStandardMaterial({ color: tints[kind], roughness: 0.95, ...options }),
    `city-ground-${kind}`,
    [
      [
        '#include <color_fragment>',
        `vec2 cityP = vCityWorld.xz;
vec2 cityQ = mod(cityP, 76.8);
float cityDetail = 1.0 - smoothstep(0.02, 0.1, length(fwidth(cityP)));
vec3 cityTint = vec3(1.0);
float cityHeight = 0.0;
float cityRough = 1.0;
float cityAo = 1.0;
${surfaces[kind]}
cityHeight *= cityDetail;
float cityWet = smoothstep(0.66, 0.74, cityFbm(cityP * 0.05 + 40.0));
diffuseColor.rgb *= cityTint * mix(1.0, 0.78, cityWet);
cityRough *= mix(1.0, 0.3, cityWet);`,
      ],
      [
        '#include <roughnessmap_fragment>',
        'roughnessFactor = clamp(roughnessFactor * cityRough, 0.04, 1.0);',
      ],
      ['#include <normal_fragment_maps>', bump],
      [
        '#include <aomap_fragment>',
        'reflectedLight.indirectDiffuse *= cityAo;\nreflectedLight.indirectSpecular *= cityAo;',
      ],
    ],
  )
}

function sheet() {
  const position: number[] = []
  const extra: number[] = []
  const index: number[] = []
  return {
    grid(rows: number, cols: number, at: (i: number, j: number) => number[]) {
      const start = position.length / 3
      for (let i = 0; i < rows; i++)
        for (let j = 0; j < cols; j++) {
          const [x = 0, y = 0, s = 0, ...rest] = at(i, j)
          position.push(x, y, -s)
          extra.push(...rest)
        }
      for (let i = 0; i + 1 < rows; i++)
        for (let j = 0; j + 1 < cols; j++) {
          const n = start + i * cols + j
          index.push(n, n + 1, n + cols + 1, n, n + cols + 1, n + cols)
        }
    },
    mesh(name: string, size: number, material: THREE.Material) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(extra, size))
      geometry.setIndex(index)
      geometry.computeVertexNormals()
      geometry.computeBoundingSphere()
      const result = new THREE.Mesh(geometry, material)
      result.receiveShadow = true
      return result
    },
  }
}

const overlay = {
  transparent: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -4,
  polygonOffsetUnits: -4,
}

export function tyreMarks(track: CityTrack, _base: number) {
  const road = cityRoad(track)
  const end = track.first + track.x.length - 1
  const out = sheet()
  const strip = (from: number, length: number, lane: (t: number) => number, strength: number) => {
    const rows = Math.ceil(length)
    for (const wheel of [-0.8, 0.8])
      out.grid(rows + 1, 2, (i, j) => {
        const t = i / rows
        const s = from + t * length
        const center = road(s)
        const d = lane(t) + wheel + (j ? 0.125 : -0.125)
        const point = roadPoint(center, s, d)
        const fade = strength * Math.min(1, t / 0.5, (1 - t) / 0.08)
        return [point.x, roadLevel(center, d, roadways.race) + 0.03, point.s, j ? 1 : -1, s, fade]
      })
  }
  const curve = (s: number) => (road(s + 1).dx - road(s - 1).dx) / 2 / (1 + road(s).dx ** 2) ** 1.5
  const samples: { s: number; k: number }[] = []
  for (let s = track.first + 70; s < end - 5; s += 2) samples.push({ s, k: Math.abs(curve(s)) })
  samples.sort((a, b) => b.k - a.k)
  const bends: number[] = []
  for (const { s } of samples)
    if (bends.length < 5 && bends.every((b) => Math.abs(b - s) > 90)) bends.push(s)
  for (const [k, apex] of bends.entries()) {
    const turn = Math.sign(curve(apex))
    for (let car = 0; car < 3; car++) {
      const r = (m: number) => random(k * 31 + car * 7 + m)
      if (car === 2 && r(0) < 0.5) continue
      const length = 25 + r(1) * 30
      const start = (r(2) - 0.5) * 11
      strip(apex - 8 - r(3) * 12 - length, length, (t) => start + turn * 1.5 * t * t, 1)
    }
  }
  for (let k = 0; k < 4; k++) {
    const r = (m: number) => random(100 + k * 13 + m)
    const length = 80 + r(1) * 70
    const start = (r(2) - 0.5) * 12
    const from = track.first + 20 + r(3) * (end - track.first - 40 - length)
    strip(from, length, (t) => start + 0.4 * Math.sin(t * 9 + r(4) * 6), 0.45)
  }
  const material = decorate(
    new THREE.MeshStandardMaterial({
      color: '#141414',
      roughness: 0.95,
      opacity: 0.85,
      ...overlay,
    }),
    'city-tyre-marks',
    [
      [
        '#include <color_fragment>',
        `float markEdge = 1.0 - smoothstep(0.55, 1.0, abs(vCity_mark.x));
float markGrain = cityFbm(vec2(vCity_mark.x * 3.0, vCity_mark.y * 0.35) + 5.0);
float markRubber = vCity_mark.z * markEdge * (0.35 + 0.65 * markGrain) * smoothstep(0.25, 0.5, cityFbm(vCityWorld.xz * 0.6 + 11.0));
diffuseColor.a *= markRubber;
float cityHeight = -0.002 * markRubber * (0.6 + 0.4 * sin(vCity_mark.x * 14.0));`,
      ],
      [
        '#include <roughnessmap_fragment>',
        'roughnessFactor = mix(roughnessFactor, 0.55, markRubber);',
      ],
      ['#include <normal_fragment_maps>', bump],
    ],
    ['vec3', 'mark'],
  )
  return out.mesh('mark', 3, material)
}

export function contactShade(track: CityTrack, base: number) {
  const position: number[] = []
  const color: number[] = []
  const y = base + 0.1
  const reach = 2.5
  const push = (x: number, s: number, alpha: number) => {
    position.push(x, y, -s)
    color.push(1, 1, 1, alpha)
  }
  for (const { p } of track.buildings) {
    const ring: [number, number][] = []
    for (let i = 0; i < p.length; i += 2) ring.push([p[i] as number, p[i + 1] as number])
    const next = (i: number) => ring[(i + 1) % ring.length] as [number, number]
    let area = 0
    for (const [i, [ax, as]] of ring.entries()) area += ax * next(i)[1] - next(i)[0] * as
    const side = Math.sign(area)
    const normals = ring.map(([ax, as], i) => {
      const [bx, bs] = next(i)
      const length = Math.hypot(bx - ax, bs - as) || 1
      return [(side * (bs - as)) / length, (-side * (bx - ax)) / length] as const
    })
    for (const [i, [ax, as]] of ring.entries()) {
      const [bx, bs] = next(i)
      const [nx, ns] = normals[i] as readonly [number, number]
      const [mx, ms] = normals[(i + 1) % ring.length] as readonly [number, number]
      push(ax, as, 1)
      push(bx, bs, 1)
      push(bx + nx * reach, bs + ns * reach, 0)
      push(ax, as, 1)
      push(bx + nx * reach, bs + ns * reach, 0)
      push(ax + nx * reach, as + ns * reach, 0)
      if ((nx * ms - ns * mx) * side > 0) {
        push(bx, bs, 1)
        push(bx + nx * reach, bs + ns * reach, 0)
        push(bx + mx * reach, bs + ms * reach, 0)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 4))
  geometry.computeBoundingSphere()
  const result = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: '#0b0a08',
      vertexColors: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      ...overlay,
    }),
  )
  result.receiveShadow = true
  return result
}

export function puddles(track: CityTrack, base: number) {
  const road = cityRoad(track)
  const { halfWidth } = roadways.race
  const out = sheet()
  for (let k = 0; k < 14; k++) {
    const r = (m: number) => random(500 + k * 17 + m)
    const s = track.first + 30 + r(0) * (track.x.length - 60)
    const spot = k % 4
    const across = spot < 2 ? 0.7 + r(1) * 0.6 : 1.5 + r(1) * 2
    const along = across * (1.3 + r(2) * 1.5)
    const d = [
      -(halfWidth - 0.3 - across),
      halfWidth - 0.3 - across,
      -(halfWidth + 7 + r(3) * 20),
      3 * halfWidth + 9 + r(3) * 20,
    ][spot] as number
    out.grid(6, 6, (i, j) => {
      const v = (i / 5 - 0.5) * 2.8
      const u = (j / 5 - 0.5) * 2.8
      const at = s + v * along
      const center = road(at)
      const point = roadPoint(center, at, d + u * across)
      const y = spot < 2 ? roadLevel(center, d + u * across, roadways.race) + 0.035 : base + 0.05
      return [point.x, y, point.s, u, v]
    })
  }
  const material = decorate(
    new THREE.MeshStandardMaterial({ color: '#26282a', roughness: 0.05, metalness: 0, ...overlay }),
    'city-puddles',
    [
      [
        '#include <color_fragment>',
        `float pudShape = length(vCity_puddle) + (cityFbm(vCityWorld.xz * 0.7 + 3.0) - 0.5) * 0.9;
float pudCore = 1.0 - smoothstep(0.75, 0.9, pudShape);
diffuseColor.a *= max(pudCore * 0.92, (1.0 - smoothstep(0.9, 1.25, pudShape)) * 0.35);
float cityHeight = 0.0004 * cityNoise(mod(vCityWorld.xz, 7.68) * 6.0) * pudCore;`,
      ],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(0.85, 0.03, pudCore);'],
      ['#include <normal_fragment_maps>', bump],
    ],
    ['vec2', 'puddle'],
  )
  return out.mesh('puddle', 2, material)
}
