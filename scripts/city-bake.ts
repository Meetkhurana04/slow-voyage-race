import { roadways } from '../src/game/road'

const servers = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]
const metroWay = 360422867
const stations = [
  { name: 'DLF Phase 2', lat: 28.48756, lon: 77.09299 },
  { name: 'Belvedere Towers', lat: 28.4917, lon: 77.08813 },
  { name: 'Cyber City', lat: 28.49807, lon: 77.08926 },
] as const
const box = [28.4825, 77.0845, 28.5015, 77.0995].join(',')
const origin = { lat: 28.4917, lon: 77.0905 }
const halfWidth = roadways.race.halfWidth
const median = halfWidth + 1.5
const routeStart = 100
const reach = 420
const maxHeading = (75 * Math.PI) / 180

type Point = [number, number]
interface Way {
  id: number
  tags?: Record<string, string>
  geometry?: { lat: number; lon: number }[]
}

async function overpass(query: string): Promise<Way[]> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const server = servers[attempt % servers.length] as string
    const response = await fetch(server, {
      method: 'POST',
      headers: { 'User-Agent': 'city-bake', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
    }).catch(() => null)
    const text = response?.ok ? await response.text() : ''
    if (text.startsWith('{')) return (JSON.parse(text) as { elements: Way[] }).elements
    await Bun.sleep(4000)
  }
  throw new Error('Overpass did not answer')
}

const k = Math.cos((origin.lat * Math.PI) / 180)
const project = (lat: number, lon: number): Point => [
  (lon - origin.lon) * 111320 * k,
  (lat - origin.lat) * 110574,
]

function resample(line: Point[], spacing: number) {
  const out: Point[] = [line[0] as Point]
  let carry = 0
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1] as Point
    const [bx, by] = line[i] as Point
    const length = Math.hypot(bx - ax, by - ay)
    let at = spacing - carry
    while (at <= length) {
      out.push([ax + ((bx - ax) * at) / length, ay + ((by - ay) * at) / length])
      at += spacing
    }
    carry = length - (at - spacing)
  }
  return out
}

function smooth(line: Point[], radius: number, passes: number) {
  let current = line
  for (let pass = 0; pass < passes; pass++)
    current = current.map((_, i) => {
      let x = 0
      let y = 0
      let n = 0
      for (let j = Math.max(0, i - radius); j <= Math.min(current.length - 1, i + radius); j++) {
        x += (current[j] as Point)[0]
        y += (current[j] as Point)[1]
        n++
      }
      return [x / n, y / n] as Point
    })
  return current
}

export function sampleRoad(line: Point[]) {
  const first = Math.ceil((line[0] as Point)[1])
  const last = Math.floor((line[line.length - 1] as Point)[1])
  const xs: number[] = []
  let i = 0
  for (let s = first; s <= last; s++) {
    while (i < line.length - 2 && (line[i + 1] as Point)[1] < s) i++
    const [ax, as] = line[i] as Point
    const [bx, bs] = line[i + 1] as Point
    if (bs <= as) throw new Error(`road turns back near s=${s}`)
    xs.push(ax + ((bx - ax) * (s - as)) / (bs - as))
  }
  return { first, xs }
}

function area(ring: Point[]) {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i] as Point
    const [bx, by] = ring[(i + 1) % ring.length] as Point
    sum += ax * by - bx * ay
  }
  return sum / 2
}

function hash(n: number) {
  let h = n | 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const tall = new Set(['office', 'commercial', 'retail', 'hotel', 'hospital', 'college'])
function storeys(way: Way, footprint: number) {
  const tags = way.tags ?? {}
  const height = Number.parseFloat(tags.height ?? '')
  if (Number.isFinite(height) && height > 2) return { height, kind: 'tagged' }
  const levels = Number.parseFloat(tags['building:levels'] ?? '')
  const kind =
    tall.has(tags.building ?? '') || footprint > 1500 || (tags.name && footprint > 400)
      ? 'office'
      : footprint > 500
        ? 'block'
        : 'house'
  if (Number.isFinite(levels) && levels > 0) return { height: levels * 3.2 + 1, kind }
  const r = hash(way.id)
  if (kind === 'office') return { height: 40 + r * 50, kind }
  if (kind === 'block') return { height: 16 + r * 14, kind }
  return { height: 9 + r * 5, kind }
}

const streetWidth: Record<string, number> = {
  trunk: 14,
  primary: 12,
  secondary: 10,
  tertiary: 8,
  primary_link: 7,
  secondary_link: 6,
  tertiary_link: 6,
  unclassified: 6,
  residential: 6,
  service: 4,
}

const round = (n: number) => Math.round(n * 10) / 10

async function bake() {
  const elements = await overpass(
    `[out:json][timeout:120];(way(${metroWay});way["building"](${box});way["highway"](${box}););out geom;`,
  )
  const metro = elements.find((way) => way.id === metroWay)
  if (!metro?.geometry) throw new Error('metro line missing')
  const loop = metro.geometry.map((p) => project(p.lat, p.lon))
  const nearest = (lat: number, lon: number) => {
    const target = project(lat, lon)
    let best = 0
    for (let i = 1; i < loop.length; i++)
      if (
        Math.hypot((loop[i] as Point)[0] - target[0], (loop[i] as Point)[1] - target[1]) <
        Math.hypot((loop[best] as Point)[0] - target[0], (loop[best] as Point)[1] - target[1])
      )
        best = i
    return best
  }
  const from = nearest(stations[0].lat, stations[0].lon)
  const to = nearest(stations[2].lat, stations[2].lon)
  const path: Point[] = []
  for (let i = from; ; i = (i - 1 + loop.length) % loop.length) {
    const point = loop[i] as Point
    const prior = path[path.length - 1]
    if (!prior || prior[0] !== point[0] || prior[1] !== point[1]) path.push(point)
    if (i === to) break
  }
  const rail = smooth(resample(path, 1), 12, 4).slice(20)
  const heading = rail
    .slice(1)
    .map((p, i) => Math.atan2(p[0] - (rail[i] as Point)[0], p[1] - (rail[i] as Point)[1]))
  const turn = (Math.min(...heading) + Math.max(...heading)) / 2
  const rotate = ([x, y]: Point): Point => [
    x * Math.cos(turn) - y * Math.sin(turn),
    x * Math.sin(turn) + y * Math.cos(turn),
  ]
  const turned = rail.map(rotate)
  const road = turned.map((point, i) => {
    const next = turned[Math.min(i + 1, turned.length - 1)] as Point
    const prior = turned[Math.max(i - 1, 0)] as Point
    const dx = next[0] - prior[0]
    const ds = next[1] - prior[1]
    const length = Math.hypot(dx, ds)
    return [point[0] - (ds / length) * median, point[1] + (dx / length) * median] as Point
  })
  const shift = routeStart - (road[0] as Point)[1]
  const place = (p: Point): Point => [p[0], p[1] + shift]
  const { first, xs } = sampleRoad(road.map(place))
  for (let i = 1; i < xs.length; i++)
    if (Math.abs(Math.atan((xs[i] as number) - (xs[i - 1] as number))) > maxHeading)
      throw new Error(`too sharp at ${first + i}`)
  const end = first + xs.length - 1
  const lateral = (x: number, s: number) => {
    const index = Math.round(Math.min(Math.max(s, first), end) - first)
    return x - (xs[index] as number)
  }
  const inPlay = ([x, s]: Point) =>
    s > first - 250 && s < end + 250 && Math.abs(lateral(x, s)) < reach
  const keepClear = ([x, s]: Point) => {
    const d = lateral(x, s)
    return d > -(halfWidth + 6) && d < 2 * median + halfWidth + 6
  }
  const world = (lat: number, lon: number) => place(rotate(project(lat, lon)))

  const buildings: { h: number; k: string; p: number[] }[] = []
  const streets: { w: number; p: number[] }[] = []
  for (const way of elements) {
    if (!way.geometry || way.id === metroWay) continue
    const points = way.geometry.map((p) => world(p.lat, p.lon))
    if (way.tags?.building) {
      const ring = points.slice(0, -1)
      if (ring.length < 3 || !ring.some(inPlay) || ring.some(keepClear)) continue
      const footprint = Math.abs(area(ring))
      if (footprint < 12) continue
      const ordered = area(ring) < 0 ? ring.reverse() : ring
      const { height, kind } = storeys(way, footprint)
      buildings.push({ h: round(height), k: kind, p: ordered.flat().map(round) })
    } else if (way.tags?.highway && streetWidth[way.tags.highway] && points.some(inPlay)) {
      streets.push({ w: streetWidth[way.tags.highway] as number, p: points.flat().map(round) })
    }
  }
  const track = {
    name: 'Gurugram · Cyber Hub',
    credit: '© OpenStreetMap contributors',
    first,
    x: xs.map((x) => Math.round(x * 1000) / 1000),
    metro: turned
      .filter((_, i) => i % 10 === 0)
      .flatMap(place)
      .map(round),
    stations: stations.map((station) => {
      const [x, s] = place(rotate(project(station.lat, station.lon)))
      return { name: station.name, x: round(x), s: round(s) }
    }),
    buildings,
    streets,
  }
  const file = new URL('../src/game/city/cyberhub.json', import.meta.url)
  await Bun.write(file, JSON.stringify(track))
  Bun.spawnSync(['bunx', 'biome', 'format', '--write', file.pathname])
  console.log(
    `route ${xs.length} m of s, turn ${((turn * 180) / Math.PI).toFixed(1)} deg, ${buildings.length} buildings, ${streets.length} streets, ${(JSON.stringify(track).length / 1024).toFixed(0)} KB`,
  )
}

if (import.meta.main) await bake()
