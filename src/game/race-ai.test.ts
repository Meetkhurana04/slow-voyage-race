import { expect, test } from 'bun:test'
import { simulate } from '../../scripts/race-sim'
import { fitCar } from './engines'
import { following } from './following'
import {
  DriftStop,
  directed,
  leaderFor,
  persona,
  placeRacers,
  RaceDriver,
  raceAi,
  rivalCars,
} from './race-ai'
import { clash } from './rival'
import { roadCoordinates } from './road'
import type { TrafficBody } from './traffic'
import { angleDifference, defaults, random, type Settings, World } from './world'

const footprint = { front: 2.2, rear: 2.2, halfWidth: 0.9 }

const body = (x: number, s: number, speed: number, lateralSpeed = 0): TrafficBody => ({
  x,
  s,
  yaw: 0,
  speed,
  lateralSpeed,
  impact: 0,
  hits: 0,
  hitStrength: 0,
  hitMaterial: 'car',
  hitMass: 0,
  hitBroke: false,
})

test('two cars side by side push apart and share the blow', () => {
  const left = body(0, 100, 30, 2)
  const right = body(1.5, 100.5, 30, -2)
  expect(clash(left, footprint, right, footprint)).toBe(true)
  expect(Math.abs(right.x - left.x)).toBeGreaterThanOrEqual(1.8)
  expect(left.lateralSpeed + right.lateralSpeed).toBeCloseTo(0, 6)
  expect(left.lateralSpeed).toBeLessThan(2)
  expect(clash(body(0, 100, 30), footprint, body(5, 100, 30), footprint)).toBe(false)
})

test('rivals drive different cars from the same class, never bikes or buses', () => {
  const settings = { ...defaults, vehicle: 'hatchback' as const }
  const cars = rivalCars(settings, 3, random(4))
  expect(new Set(cars.map((car) => JSON.stringify(car))).size).toBe(3)
  for (const car of cars) {
    expect(['motorcycle', 'bus']).not.toContain(car.vehicle)
    const ratio =
      fitCar({ ...settings, ...car }).metrics.acceleration / fitCar(settings).metrics.acceleration
    expect(ratio).toBeGreaterThan(0.4)
    expect(ratio).toBeLessThan(2.5)
  }
})

test('the race director eases off a runaway rival and lets the finish decide', () => {
  const driver = persona(1, 'normal', 7)
  const pace = { progress: 0.5, time: 40, length: 2000 }
  const ahead = directed(driver, { ...pace, gap: 400 }, false)
  const behind = directed(driver, { ...pace, gap: -400 }, false)
  expect(ahead.skill).toBeLessThan(behind.skill)
  expect(directed(driver, { ...pace, progress: 1, gap: 400 }, false).behind).toBeCloseTo(0, 9)
  const hard = persona(1, 'hard', 7).skill
  const easy = persona(1, 'easy', 7).skill
  expect(hard).toBeGreaterThan(easy)
})

test('only a car ahead on the same line is followed', () => {
  const world = new World({ ...defaults, roadWidth: 'race' })
  const road = world.road(300)
  const at = (s: number, across: number) => ({
    s,
    x: world.road(s).x + Math.cos(road.yaw) * across,
    yaw: road.yaw,
    speed: 30,
    footprint,
  })
  const field = placeRacers(world, [at(300, 0), at(320, 0.5), at(310, 5)])
  const leader = leaderFor(field[0] as (typeof field)[number], field, 0.3)
  expect(leader?.speed).toBe(30)
  expect(leader?.gap).toBeCloseTo(20 - 4.4 + following.standstill - raceAi.clearance, 6)
  const beside = placeRacers(world, [at(300, 0), at(310, 5)])
  expect(leaderFor(beside[0] as (typeof beside)[number], beside, 0.3)).toBeNull()
  expect(raceAi.look).toBeGreaterThan(20)
})

test('a simulated race finishes close, with passing and without cars inside each other', () => {
  const race = simulate('normal', 0.8, 11)
  expect(Number.isFinite(race.time)).toBe(true)
  expect(race.overlapping).toBe(0)
  expect(Math.abs(race.margin)).toBeLessThan(5)
  expect(race.passes).toBeGreaterThan(0)
})

test('past the finish line a car swings into a drift and stops sideways on the road', () => {
  const step = 1 / 120
  for (const [seed, run] of [
    [3, 8],
    [7, 22],
  ] as const) {
    const settings: Settings = {
      ...defaults,
      seed,
      landscape: 'highlands',
      roadWidth: 'race',
      traffic: 'off',
    }
    const world = new World(settings)
    const car = new RaceDriver(world, settings, 200, 0, { ...persona(0, 'hard', 7), launch: 0 }, 3)
    for (let t = 0; t < run; t += step) car.step(step)
    expect(car.speed).toBeGreaterThan(20)
    car.finish = new DriftStop()
    let peak = 0
    let wide = 0
    for (let t = 0; t < 5; t += step) {
      car.step(step)
      peak = Math.max(peak, Math.abs(angleDifference(car.yaw, world.road(car.s).yaw)))
      wide = Math.max(wide, Math.abs(roadCoordinates(world, car.x, car.s).distance))
    }
    expect(Math.abs(car.speed)).toBeLessThan(0.1)
    expect(peak).toBeGreaterThan(0.8)
    expect(peak).toBeLessThan(1.8)
    expect(wide).toBeLessThan(world.roadway.halfWidth)
  }
})
