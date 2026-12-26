import * as THREE from 'three'
import { roadPoint } from '../road'
import type { World } from '../world'
import { type CityTrack, cityRoad } from './city'

const walls: Record<string, readonly string[]> = {
  house: ['#e8dcc0', '#e9d39a', '#d9a68a', '#eeeae0', '#e3b9b0', '#bcd2d8', '#d8c4a0', '#f0e6d2'],
  block: ['#d6cfc4', '#c9b8a2', '#e2d9c9', '#b7b2aa'],
  office: ['#5d7388', '#48606f', '#6c7f8c', '#3f5566', '#7a8a96'],
  tagged: ['#5d7388', '#48606f'],
}
const glassiness: Record<string, number> = { house: 0, block: 0.4, office: 1, tagged: 1 }

function hash(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

const boards = ['#c8202a', '#f2b705', '#1f5fd1', '#1d9a5b', '#e8601c', '#ffffff', '#7a2a8c']

function buildingGeometry(track: CityTrack, base: number) {
  const road = cityRoad(track)
  const signs: { matrix: THREE.Matrix4; color: string }[] = []
  const position: number[] = []
  const normal: number[] = []
  const color: number[] = []
  const facade: number[] = []
  const tint = new THREE.Color()
  const tanks: THREE.Vector3[] = []
  for (const [index, building] of track.buildings.entries()) {
    const ring: [number, number][] = []
    for (let i = 0; i < building.p.length; i += 2)
      ring.push([building.p[i] as number, building.p[i + 1] as number])
    const palette = walls[building.k] ?? (walls.house as readonly string[])
    tint.set(palette[Math.floor(hash(index) * palette.length)] as string)
    const glass = glassiness[building.k] ?? 0
    const top = base + building.h
    const [cx, cs] = ring.reduce(
      ([sx, ss], [x, s]) => [sx + x / ring.length, ss + s / ring.length],
      [0, 0],
    )
    const center = road(cs)
    const away = Math.sign(cx - center.x)
    const reach = Math.hypot(1, center.dx)
    let facing = { score: 0.55, mid: [0, 0], normal: [0, 0], length: 0 }
    let run = 0
    for (let i = 0; i < ring.length; i++) {
      const [ax, as] = ring[i] as [number, number]
      const [bx, bs] = ring[(i + 1) % ring.length] as [number, number]
      const length = Math.hypot(bx - ax, bs - as)
      if (length < 0.01) continue
      const nx = (bs - as) / length
      const nz = (bx - ax) / length
      const score = (-away * (nx + nz * center.dx)) / reach
      if (building.k !== 'office' && score > facing.score && length > 3)
        facing = { score, mid: [(ax + bx) / 2, (as + bs) / 2], normal: [nx, nz], length }
      const corners = [
        [ax, base, as, run, 0],
        [bx, base, bs, run + length, 0],
        [bx, top, bs, run + length, building.h],
        [ax, top, as, run, building.h],
      ] as const
      for (const corner of [0, 1, 2, 0, 2, 3]) {
        const [x, y, s, u, v] = corners[corner] as readonly number[]
        position.push(x as number, y as number, -(s as number))
        normal.push(nx, 0, nz)
        color.push(tint.r, tint.g, tint.b)
        facade.push(u as number, v as number, glass)
      }
      run += length
    }
    const contour = ring.map(([x, s]) => new THREE.Vector2(x, s))
    const roof = tint.clone().multiplyScalar(building.k === 'office' ? 0.7 : 0.82)
    for (const triangle of THREE.ShapeUtils.triangulateShape(contour, [])) {
      const [a, b, c] = triangle.map((i) => ring[i] as [number, number]) as [
        [number, number],
        [number, number],
        [number, number],
      ]
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
      for (const [x, s] of area >= 0 ? [a, b, c] : [a, c, b]) {
        position.push(x, top, -s)
        normal.push(0, 1, 0)
        color.push(roof.r, roof.g, roof.b)
        facade.push(-1, -1, 0)
      }
    }
    if (facing.length && Math.abs(cx - center.x) < 160 && hash(index + 0.25) > 0.25) {
      const [mx, ms] = facing.mid as [number, number]
      const [fx, fz] = facing.normal as [number, number]
      signs.push({
        matrix: new THREE.Matrix4().compose(
          new THREE.Vector3(mx + fx * 0.25, base + 3.2, -ms + fz * 0.25),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(fx, fz)),
          new THREE.Vector3(Math.min(facing.length * 0.8, 9), 1.15, 0.25),
        ),
        color: boards[Math.floor(hash(index + 0.75) * boards.length)] as string,
      })
    }
    if (building.k === 'house' && hash(index + 0.5) > 0.35) {
      tanks.push(new THREE.Vector3(cx, top, -cs))
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.setAttribute('facade', new THREE.Float32BufferAttribute(facade, 3))
  geometry.computeBoundingSphere()
  return { geometry, tanks, signs }
}

function facadeMaterial(night: { value: number }) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.05,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.night = night
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 facade;\nvarying vec3 vFacade;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vFacade;\nuniform float night;\nfloat windowMask;\nfloat windowLit;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
windowMask = 0.0;
windowLit = 0.0;
if (vFacade.x >= 0.0) {
  float glass = vFacade.z;
  vec2 cell = vec2(vFacade.x / mix(3.4, 2.2, glass), vFacade.y / 3.3);
  vec2 f = fract(cell);
  float wide = mix(0.2, 0.04, glass);
  float tall = mix(0.32, 0.12, glass);
  windowMask = step(wide, f.x) * step(f.x, 1.0 - wide) * step(tall, f.y) * step(f.y, 0.88) * step(3.0, vFacade.y);
  float pick = fract(sin(dot(floor(cell), vec2(12.9898, 78.233))) * 43758.5453);
  windowLit = step(0.62, pick) * windowMask;
  vec3 pane = mix(vec3(0.26, 0.29, 0.31), vec3(0.32, 0.46, 0.58), glass);
  diffuseColor.rgb = mix(diffuseColor.rgb, pane, windowMask * 0.9);
  float shop = (1.0 - glass) * step(vFacade.y, 3.0) * step(0.4, vFacade.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.42, 0.44), shop * step(0.1, fract(vFacade.x / 4.0)) * 0.8);
  diffuseColor.rgb *= 1.0 - 0.18 * step(fract(vFacade.y / 3.3), 0.06);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += windowLit * night * vec3(1.0, 0.78, 0.45) * 1.4;',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.18, windowMask * vFacade.z);',
      )
  }
  return material
}

function ribbon(points: [number, number][], width: number, y: number) {
  const position: number[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, as] = points[i] as [number, number]
    const [bx, bs] = points[i + 1] as [number, number]
    const length = Math.hypot(bx - ax, bs - as)
    if (length < 0.01) continue
    const ox = ((bs - as) / length) * (width / 2)
    const os = (-(bx - ax) / length) * (width / 2)
    const quad = [
      [ax - ox, as - os],
      [ax + ox, as + os],
      [bx + ox, bs + os],
      [bx - ox, bs - os],
    ] as const
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const [x, s] = quad[corner] as readonly [number, number]
      position.push(x, y, -s)
    }
  }
  return position
}

function band(track: CityTrack, near: number, far: number, y: number) {
  const road = cityRoad(track)
  const from = Math.min(near, far)
  const to = Math.max(near, far)
  const position: number[] = []
  const first = track.first - 300
  const last = track.first + track.x.length + 300
  for (let s = first; s < last; s += 2) {
    const a = road(s)
    const b = road(s + 2)
    const quad = [
      roadPoint(a, s, from),
      roadPoint(a, s, to),
      roadPoint(b, s + 2, to),
      roadPoint(b, s + 2, from),
    ]
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const point = quad[corner] as { x: number; s: number }
      position.push(point.x, y, -point.s)
    }
  }
  return position
}

function mesh(
  position: number[],
  color: string,
  options: THREE.MeshStandardMaterialParameters = {},
) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.computeVertexNormals()
  const result = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.95,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      ...options,
    }),
  )
  result.receiveShadow = true
  return result
}

function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
) {
  const result = new THREE.InstancedMesh(geometry, material, Math.max(1, matrices.length))
  result.count = matrices.length
  for (const [i, matrix] of matrices.entries()) result.setMatrixAt(i, matrix)
  result.castShadow = true
  result.receiveShadow = true
  return result
}

const place = (x: number, y: number, s: number, yaw = 0, scale = new THREE.Vector3(1, 1, 1)) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, -s),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    scale,
  )

export function buildCity(world: World, track: CityTrack) {
  const group = new THREE.Group()
  group.name = 'city'
  const night = { value: 0 }
  const road = cityRoad(track)
  const base = world.height(road(track.first).x + 400, track.first)
  const halfWidth = world.roadway.halfWidth
  const median = halfWidth + 1.5

  const { geometry, tanks, signs } = buildingGeometry(track, base - 0.3)
  const buildings = new THREE.Mesh(geometry, facadeMaterial(night))
  buildings.castShadow = true
  buildings.receiveShadow = true
  group.add(buildings)

  const tank = new THREE.MeshStandardMaterial({ color: '#2b2b2e', roughness: 0.6 })
  group.add(
    instanced(
      new THREE.CylinderGeometry(0.7, 0.7, 1.4, 10).translate(0, 0.7, 0),
      tank,
      tanks.map((spot) => new THREE.Matrix4().makeTranslation(spot.x, spot.y, spot.z)),
    ),
  )

  const boardMaterial = new THREE.MeshStandardMaterial({ roughness: 0.5 })
  const signboards = instanced(
    new THREE.BoxGeometry(1, 1, 1),
    boardMaterial,
    signs.map((sign) => sign.matrix),
  )
  for (const [i, sign] of signs.entries()) signboards.setColorAt(i, new THREE.Color(sign.color))
  group.add(signboards)

  const trunks: THREE.Matrix4[] = []
  const crowns: THREE.Matrix4[] = []
  for (let s = track.first - 250; s < track.first + track.x.length + 250; s += 13) {
    const center = road(s)
    for (const offset of [-(halfWidth + 3.6), 2 * median + halfWidth + 2.2]) {
      if (hash(s * 7 + offset) < 0.25) continue
      const foot = roadPoint(center, s + (hash(s + offset) - 0.5) * 5, offset)
      const size = 0.8 + hash(s * 3 + offset) * 0.6
      trunks.push(place(foot.x, base, foot.s, 0, new THREE.Vector3(size, size, size)))
      crowns.push(
        place(
          foot.x,
          base + 4.6 * size,
          foot.s,
          hash(s) * 6,
          new THREE.Vector3(size * 1.15, size * 0.85, size * 1.15),
        ),
      )
    }
  }
  const bark = new THREE.MeshStandardMaterial({ color: '#5b4636', roughness: 1 })
  const leaves = new THREE.MeshStandardMaterial({
    color: '#3f6b35',
    roughness: 0.95,
    flatShading: true,
  })
  group.add(
    instanced(new THREE.CylinderGeometry(0.16, 0.24, 4, 7).translate(0, 2, 0), bark, trunks),
  )
  group.add(instanced(new THREE.IcosahedronGeometry(2.4, 1), leaves, crowns))

  const lateral = (x: number, s: number) => x - road(s).x
  const streets: number[] = []
  for (const street of track.streets) {
    const points: [number, number][] = []
    for (let i = 0; i < street.p.length; i += 2) {
      const x = street.p[i] as number
      const s = street.p[i + 1] as number
      const d = lateral(x, s)
      if (d > -(halfWidth + 5) && d < 2 * median + halfWidth) {
        if (points.length > 1) streets.push(...ribbon(points, street.w, base + 0.07))
        points.length = 0
        continue
      }
      points.push([x, s])
    }
    if (points.length > 1) streets.push(...ribbon(points, street.w, base + 0.07))
  }
  group.add(mesh(streets, '#3d3d40'))
  for (const [near, far] of [
    [-(halfWidth + 5), -(halfWidth + 180)],
    [2 * median + halfWidth + 4, 2 * median + halfWidth + 180],
  ] as const)
    group.add(mesh(band(track, near, far, base + 0.02), '#6f6a61', { side: THREE.DoubleSide }))

  group.add(mesh(band(track, -(halfWidth + 1.3), -(halfWidth + 5), base + 0.18), '#a39686'))
  group.add(
    mesh(band(track, halfWidth + 0.9, 2 * median - halfWidth * 0.75, base + 0.22), '#a9a59c'),
  )
  group.add(
    mesh(
      band(track, 2 * median - halfWidth * 0.75, 2 * median + halfWidth * 0.75, base + 0.03),
      '#38383b',
    ),
  )
  group.add(
    mesh(
      band(track, 2 * median + halfWidth * 0.75, 2 * median + halfWidth + 4, base + 0.18),
      '#a39686',
    ),
  )

  const metro: [number, number][] = []
  for (let i = 0; i < track.metro.length; i += 2)
    metro.push([track.metro[i] as number, track.metro[i + 1] as number])
  const concrete = new THREE.MeshStandardMaterial({ color: '#c9c4ba', roughness: 0.9 })
  const beams: THREE.Matrix4[] = []
  const pillars: THREE.Matrix4[] = []
  const caps: THREE.Matrix4[] = []
  for (let i = 0; i + 1 < metro.length; i++) {
    const [ax, as] = metro[i] as [number, number]
    const [bx, bs] = metro[i + 1] as [number, number]
    const yaw = Math.atan2(-(bx - ax), bs - as)
    const length = Math.hypot(bx - ax, bs - as)
    beams.push(
      place(
        (ax + bx) / 2,
        base + 10.2,
        (as + bs) / 2,
        yaw,
        new THREE.Vector3(7.4, 1.6, length + 0.3),
      ),
    )
    if (i % 3 === 0) {
      pillars.push(place(ax, base, as, yaw))
      caps.push(place(ax, base + 8.8, as, yaw))
    }
  }
  group.add(instanced(new THREE.BoxGeometry(1, 1, 1), concrete, beams))
  group.add(
    instanced(new THREE.CylinderGeometry(0.85, 1, 9, 14).translate(0, 4.5, 0), concrete, pillars),
  )
  group.add(instanced(new THREE.BoxGeometry(6.6, 1.2, 2.2), concrete, caps))

  const deck = new THREE.MeshStandardMaterial({ color: '#d7d3cb', roughness: 0.7 })
  const canopy = new THREE.MeshStandardMaterial({
    color: '#7f8a93',
    roughness: 0.4,
    metalness: 0.5,
  })
  for (const station of track.stations) {
    let best = 0
    for (let i = 1; i < metro.length; i++)
      if (
        Math.hypot(
          (metro[i] as [number, number])[0] - station.x,
          (metro[i] as [number, number])[1] - station.s,
        ) <
        Math.hypot(
          (metro[best] as [number, number])[0] - station.x,
          (metro[best] as [number, number])[1] - station.s,
        )
      )
        best = i
    const [ax, as] = metro[Math.max(0, best - 1)] as [number, number]
    const [bx, bs] = metro[Math.min(metro.length - 1, best + 1)] as [number, number]
    const [cx, cs] = metro[best] as [number, number]
    const yaw = Math.atan2(-(bx - ax), bs - as)
    const box = new THREE.Mesh(new THREE.BoxGeometry(17, 2.2, 90), deck)
    box.position.set(cx, base + 12, -cs)
    box.rotation.y = yaw
    const roof = new THREE.Mesh(new THREE.BoxGeometry(19, 0.6, 94), canopy)
    roof.position.set(cx, base + 18.5, -cs)
    roof.rotation.y = yaw
    for (const piece of [box, roof]) {
      piece.castShadow = true
      piece.receiveShadow = true
      group.add(piece)
    }
  }

  const poles: THREE.Matrix4[] = []
  const heads: THREE.Matrix4[] = []
  for (let s = track.first - 200; s < track.first + track.x.length + 200; s += 32) {
    const center = road(s)
    for (const [side, offset] of [
      [-1, -(halfWidth + 1.8)],
      [1, 2 * median - halfWidth * 0.75 - 0.7],
    ] as const) {
      const foot = roadPoint(center, s, offset)
      const yaw = center.yaw + (side < 0 ? 0 : Math.PI)
      poles.push(place(foot.x, base, foot.s, yaw))
      const head = roadPoint(center, s, offset - side * 2.2)
      heads.push(place(head.x, base + 9.1, head.s, yaw))
    }
  }
  const steel = new THREE.MeshStandardMaterial({ color: '#6f757a', roughness: 0.5, metalness: 0.6 })
  const lamp = new THREE.MeshStandardMaterial({
    color: '#fff4d6',
    emissive: '#ffd59a',
    emissiveIntensity: 0,
  })
  group.add(
    instanced(new THREE.CylinderGeometry(0.09, 0.14, 9.3, 8).translate(0, 4.65, 0), steel, poles),
  )
  group.add(instanced(new THREE.BoxGeometry(0.5, 0.18, 2.6), lamp, heads))

  return {
    group,
    update(lamps: number) {
      night.value = lamps
      lamp.emissiveIntensity = lamps * 2.5
    },
    dispose() {
      group.removeFromParent()
      group.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose()
          for (const material of [node.material].flat()) material.dispose()
        }
      })
    },
  }
}
