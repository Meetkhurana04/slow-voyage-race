import { bodyFootprint } from '../src/game/car-bodies'
import { CarPhysics } from '../src/game/physics'
import { Pilot } from '../src/game/pilot'
import {
  berthFor,
  type Difficulty,
  directField,
  freshTactic,
  leaderFor,
  persona,
  RaceDriver,
  type Racer,
  rivalCars,
  tactics,
} from '../src/game/race-ai'
import { clash, overlap } from '../src/game/rival'
import { defaults, random, type Settings, World } from '../src/game/world'

const step = 1 / 120
const frame = 1 / 60

interface Car extends Racer {
  physics: CarPhysics
  step(dt: number): void
}

function oldBot(
  world: World,
  settings: Settings,
  start: number,
  offset: number,
  seed: number,
): Car {
  const own = Object.create(world) as World
  own.settings = { ...settings, laneCruise: false, power: 1 }
  const physics = new CarPhysics(own)
  physics.reset(start, offset)
  const pilot = new Pilot(seed)
  return {
    physics,
    footprint: bodyFootprint(own.settings),
    get s() {
      return physics.s
    },
    get x() {
      return physics.x
    },
    get yaw() {
      return physics.yaw
    },
    get speed() {
      return physics.speed
    },
    step(dt) {
      physics.update(dt, pilot.drive(physics, dt), own.settings)
    },
  }
}

export function simulate(
  difficulty: Difficulty | 'old',
  playerSkill: number,
  seed: number,
  length = 2000,
) {
  const settings: Settings = {
    ...defaults,
    seed,
    landscape: 'highlands',
    roadWidth: 'race',
    traffic: 'off',
  }
  const world = new World(settings)
  const s0 = 200
  const roll = random(seed)
  const old = difficulty === 'old'
  const level = old ? 'normal' : difficulty
  const patches = old ? [{}, {}, {}] : rivalCars(settings, 3, roll)
  const count = patches.length + 1
  const offset = (index: number) => (index - (count - 1) / 2) * 3.6
  const player = new RaceDriver(
    world,
    settings,
    s0,
    offset(0),
    { ...persona(9, level, seed), skill: playerSkill, mistakes: 0.02, launch: 0.35 },
    seed + 99,
  )
  player.tune(playerSkill)
  player.push = 1
  const bots: Car[] = patches.map((patch, index) =>
    old
      ? oldBot(world, { ...settings, ...patch }, s0, offset(index + 1), seed + index + 1)
      : new RaceDriver(
          world,
          { ...settings, ...patch },
          s0,
          offset(index + 1),
          persona(index, level, seed),
          seed + index + 1,
        ),
  )
  const all: Car[] = [player, ...bots]
  const playerTactic = freshTactic()
  const finish = s0 + length
  const times = all.map(() => Number.NaN)
  const sides = bots.map(() => 0)
  const touching = new Set<string>()
  let swaps = 0
  let battle = 0
  let contacts = 0
  let overlapping = 0
  let t = 0
  while (t < 400 && times.some(Number.isNaN)) {
    if (!old) {
      const field = directField(
        world,
        bots as RaceDriver[],
        player,
        { progress: (player.s - s0) / length, time: t, length },
        frame,
      )
      player.leader = leaderFor(field[0] as (typeof field)[number], field, 0.3)
      const me = field[0] as (typeof field)[number]
      player.nudge =
        tactics(me, field, playerTactic, world.roadway.halfWidth, 0.5, false, frame) +
        berthFor(me, field, 0.5)
    }
    for (let k = 0; k < frame / step; k++) {
      for (const [index, car] of all.entries())
        if (Number.isNaN(times[index] as number)) car.step(step)
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++) {
          const one = all[a] as Car
          const two = all[b] as Car
          const key = `${a}:${b}`
          const touch = old
            ? overlap(one.physics, one.footprint, two.physics, two.footprint) !== null
            : clash(one.physics, one.footprint, two.physics, two.footprint)
          if (touch && !touching.has(key)) contacts++
          if (touch) touching.add(key)
          else touching.delete(key)
          const left = overlap(one.physics, one.footprint, two.physics, two.footprint)
          if (left && left.depth > 0.3) overlapping += step
        }
      t += step
      for (const [index, car] of all.entries())
        if (Number.isNaN(times[index] as number) && car.s >= finish) times[index] = t
    }
    for (const [index, bot] of bots.entries()) {
      const gap = bot.s - player.s
      if (Math.abs(gap) < 30) battle += frame
      const side = gap > 2 ? 1 : gap < -2 ? -1 : (sides[index] as number)
      if (side !== sides[index] && sides[index] !== 0) swaps++
      sides[index] = side
    }
  }
  const order = times
    .map((time, index) => ({ index, time }))
    .sort((a, b) => (a.time || 1e9) - (b.time || 1e9))
  return {
    place: order.findIndex((entry) => entry.index === 0) + 1,
    time: times[0] as number,
    margin: (times[0] as number) - Math.min(...times.slice(1)),
    swaps,
    battle: battle / bots.length / (times[0] as number),
    contacts,
    overlapping,
    hard: all.reduce((sum, car) => sum + car.physics.hits, 0) / 2,
    passes: old ? 0 : (bots as RaceDriver[]).reduce((sum, bot) => sum + bot.tactic.made, 0),
  }
}

if (import.meta.main) {
  const seeds = (process.env.SEEDS ?? '11,22,33,44').split(',').map(Number)
  const levels = (process.env.LEVELS ?? 'old,easy,normal,hard').split(',') as Difficulty[]
  const players = (process.env.PLAYERS ?? '0.3,0.6,0.9,1').split(',').map(Number)
  for (const difficulty of levels)
    for (const skill of players) {
      const runs = seeds.map((seed) => simulate(difficulty, skill, seed))
      const mean = (pick: (run: (typeof runs)[number]) => number) =>
        runs.reduce((sum, run) => sum + pick(run), 0) / runs.length
      console.log(
        [
          `${difficulty.padEnd(6)} player ${skill.toFixed(2)}`,
          `places ${runs.map((run) => run.place).join(' ')}`,
          `margin ${mean((run) => run.margin).toFixed(1)}s`,
          `swaps ${mean((run) => run.swaps).toFixed(1)}`,
          `battle ${(mean((run) => run.battle) * 100).toFixed(0)}%`,
          `contacts ${mean((run) => run.contacts).toFixed(1)}`,
          `hard ${mean((run) => run.hard).toFixed(1)}`,
          `ai-passes ${mean((run) => run.passes).toFixed(1)}`,
          `overlap ${mean((run) => run.overlapping).toFixed(2)}s`,
        ].join('  '),
      )
    }
}
