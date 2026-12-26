import { type RoadSample, roadCoordinates, roadLayout, roadLevel } from '../road'
import type { World } from '../world'

export interface CityTrack {
  name: string
  credit: string
  first: number
  x: number[]
  metro: number[]
  stations: { name: string; x: number; s: number }[]
  buildings: { h: number; k: string; p: number[] }[]
  streets: { w: number; p: number[] }[]
}

export const cityIds = ['cyberhub'] as const
export type CityId = (typeof cityIds)[number]
export const citySeed = 1_330_400_217
export const cityLevel = 30

const loaded = new Map<CityId, CityTrack>()
export const cityTrack = (id: CityId) => loaded.get(id)
export async function loadCity(id: CityId) {
  const track = loaded.get(id) ?? ((await import('./cyberhub.json')).default as CityTrack)
  loaded.set(id, track)
  return track
}

export function cityCourse(track: CityTrack) {
  const s0 = track.first + 12
  return { s0, length: Math.floor(track.first + track.x.length - 1 - 15 - s0) }
}

export function cityRoad(track: CityTrack) {
  const { first, x } = track
  const last = x.length - 1
  const point = (i: number) => x[Math.min(Math.max(i, 0), last)] as number
  const startSlope = point(1) - point(0)
  const endSlope = point(last) - point(last - 1)
  const at = (i: number) =>
    i < 0 ? point(0) + i * startSlope : i > last ? point(last) + (i - last) * endSlope : point(i)
  return (s: number): RoadSample => {
    const u = s - first
    let position: number
    let dx: number
    if (u <= 0) {
      dx = startSlope
      position = at(0) + u * dx
    } else if (u >= last) {
      dx = endSlope
      position = at(last) + (u - last) * dx
    } else {
      const i = Math.floor(u)
      const t = u - i
      const p0 = at(i - 1)
      const p1 = at(i)
      const p2 = at(i + 1)
      const p3 = at(i + 2)
      const b = -p0 + p2
      const c = 2 * p0 - 5 * p1 + 4 * p2 - p3
      const d = -p0 + 3 * p1 - 3 * p2 + p3
      position = 0.5 * (2 * p1 + b * t + c * t * t + d * t * t * t)
      dx = 0.5 * (b + 2 * c * t + 3 * d * t * t)
    }
    return { x: position, y: cityLevel, dx, dy: 0, yaw: Math.atan2(-dx, 1), bank: 0 }
  }
}

const patched = ['road', 'ground', 'guardrail'] as const

export function enterCity(world: World, track: CityTrack) {
  const road = cityRoad(track)
  const ground = (position: number, s: number) => {
    const center = road(s)
    const offset = position - center.x
    const distance =
      Math.abs(offset) < 40 ? roadCoordinates({ road }, position, s, center).distance : offset
    return roadLevel(center, distance, world.roadway) - roadLayout.surfaceRecess
  }
  Object.assign(world, { road, ground, guardrail: () => true })
  return () => {
    for (const key of patched) Reflect.deleteProperty(world, key)
  }
}
