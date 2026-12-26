import { expect, test } from 'bun:test'
import { minimapLayout } from './minimap'
import { blendPose, cleanLook, decodePose, encodePose, lookOf, rivalSpot } from './rival'
import { roadWidths, roadways } from './road'
import { decodeSettings } from './settings'
import { defaults } from './world'

const body = {
  x: 1.23456,
  y: 2,
  s: 300,
  yaw: 0.1,
  pitch: 0,
  roll: 0,
  speed: 40,
  yawRate: 0.01,
  suspension: {
    wheels: [0, 1, 2, 3].map(() => ({ offset: 0.02, steering: 0.1 })),
  },
} as unknown as Parameters<typeof encodePose>[0]

test('poses survive the wire and bad poses are refused', () => {
  const pose = encodePose(body, true)
  expect(pose.length).toBe(9 + 8)
  expect(pose[0]).toBe(1.235)
  expect(pose[8]).toBe(1)
  expect(decodePose(JSON.parse(JSON.stringify(pose)))).toEqual(pose)
  expect(decodePose('x')).toBeNull()
  expect(decodePose([1, 2])).toBeNull()
  expect(decodePose([Number.NaN, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull()
  expect(decodePose([0, 0, 1.7e308, 0, 0, 0, 1.7e308, 0, 0])).toBeNull()
  expect(decodePose(new Array(40).fill(0))).toBeNull()
})

test('a peer look is cleaned to known values', () => {
  expect(cleanLook({ vehicle: 'bogus', color: 'red' })).toEqual(lookOf(defaults))
  expect(cleanLook({ vehicle: 'supercar', color: '#ff0000' })).toMatchObject({
    vehicle: 'supercar',
    color: '#ff0000',
  })
  expect(cleanLook(null)).toEqual(lookOf(defaults))
})

test('the race road is eighteen metres and never leaks into the free drive settings', () => {
  expect(roadways.race.halfWidth).toBe(9)
  expect(roadWidths).toEqual(['narrow', 'normal', 'wide'])
  expect(decodeSettings({ roadWidth: 'race' }).roadWidth).toBe(defaults.roadWidth)
})

test('every rival shows on the map, and one out of range sits on the ring toward it', () => {
  const { radius, range, carDrop } = minimapLayout
  const pose = { x: 0, s: 1000, yaw: 0 }
  const near = rivalSpot(pose, 4, 1060)
  expect(near.pinned).toBe(false)
  expect(near.x).toBeGreaterThan(0)
  expect(near.y).toBeCloseTo(radius * carDrop - (60 * radius) / range)
  const ahead = rivalSpot(pose, 0, 1000 + range * 4)
  const behind = rivalSpot(pose, 0, 1000 - range * 4)
  for (const far of [ahead, behind]) {
    expect(far.pinned).toBe(true)
    expect(Math.hypot(far.x, far.y)).toBeLessThan(radius)
    expect(Math.hypot(far.x, far.y)).toBeGreaterThan(radius - 12)
  }
  expect(ahead.y).toBeLessThan(0)
  expect(behind.y).toBeGreaterThan(0)
  const turned = rivalSpot({ ...pose, yaw: Math.PI / 2 }, -60, 1000)
  expect(turned.x).toBeCloseTo(0)
  expect(turned.y).toBeLessThan(radius * carDrop)
})

test('an AI car is drawn between its last two steps, like the player car, so it never stutters', () => {
  const held = [0, 1, 100, Math.PI - 0.1, 0, 0, 30, 0, 0, 0.2, 0.1]
  const now = [1, 1, 100.25, -Math.PI + 0.1, 0.02, 0, 31, 0, 1, 0.3, 0.2]
  const half = blendPose(held, now, 0.5)
  expect(half[0]).toBeCloseTo(0.5)
  expect(half[2]).toBeCloseTo(100.125)
  expect(Math.abs(half[3] ?? 0)).toBeCloseTo(Math.PI)
  expect(half[4]).toBeCloseTo(0.01)
  expect(half.slice(6)).toEqual(now.slice(6))
  expect(blendPose(held, now, 1)).toEqual(now)
  expect(blendPose(null, now, 0.3)).toEqual(now)
})
