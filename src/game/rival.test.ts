import { expect, test } from 'bun:test'
import { cleanLook, decodePose, encodePose, lookOf } from './rival'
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
