import { describe, expect, test } from 'bun:test'
import { roadCoordinates, roadPoint, roadways } from '../road'
import { defaults, World } from '../world'
import { type CityTrack, cityCourse, cityRoad, enterCity } from './city'
import cyberhub from './cyberhub.json'

const track = cyberhub as CityTrack
const road = cityRoad(track)
const end = track.first + track.x.length - 1

describe('cyber hub track', () => {
  test('is a real 1.1 km route that never turns past 75 degrees', () => {
    expect(track.x.length).toBeGreaterThan(1000)
    expect(track.x.length).toBeLessThan(1500)
    for (let s = track.first - 50; s < end + 50; s += 0.5)
      expect(Math.abs(road(s).yaw)).toBeLessThan((75 * Math.PI) / 180)
  })

  test('bends no tighter than a 50 m radius and the slope matches the shape', () => {
    for (let s = track.first; s < end; s += 0.37) {
      const ahead = road(s + 0.01)
      const behind = road(s - 0.01)
      expect(Math.abs((ahead.x - behind.x) / 0.02 - road(s).dx)).toBeLessThan(0.01)
      const bend = Math.abs(road(s + 0.5).dx - road(s - 0.5).dx) / (1 + road(s).dx ** 2) ** 1.5
      expect(bend).toBeLessThan(1 / 50)
    }
  })

  test('maps points on the road back to themselves', () => {
    for (let s = track.first + 20; s < end - 20; s += 97)
      for (const distance of [-8, 0, 6]) {
        const point = roadPoint(road(s), s, distance)
        const frame = roadCoordinates({ road }, point.x, point.s)
        expect(Math.abs(frame.distance - distance)).toBeLessThan(0.01)
        expect(Math.abs(frame.s - s)).toBeLessThan(0.01)
      }
  })

  test('keeps every building off the road and the median', () => {
    const half = roadways.race.halfWidth
    expect(track.buildings.length).toBeGreaterThan(500)
    for (const building of track.buildings)
      for (let i = 0; i < building.p.length; i += 2) {
        const x = building.p[i] as number
        const s = building.p[i + 1] as number
        if (s < track.first || s > end) continue
        const d = x - road(s).x
        expect(d < -(half + 5) || d > 2 * (half + 1.5) + half + 5).toBe(true)
      }
  })

  test('races from just past the start to just before the end', () => {
    const { s0, length } = cityCourse(track)
    expect(s0).toBeGreaterThanOrEqual(track.first)
    expect(s0 + length).toBeLessThanOrEqual(end)
    expect(length).toBeGreaterThan(1000)
  })
})

describe('entering the city', () => {
  test('swaps the road for the real one and gives it back on leave', () => {
    const world = new World({ ...defaults, roadWidth: 'race' })
    const before = world.road(500)
    const leave = enterCity(world, track)
    expect(world.road(500)).toEqual(road(500))
    expect(world.guardrail(500, 1)).toBe(true)
    expect(
      Math.abs(world.height(road(500).x + 300, 500) - world.height(road(900).x - 300, 900)),
    ).toBeLessThan(0.01)
    leave()
    expect(world.road(500)).toEqual(before)
  })
})
