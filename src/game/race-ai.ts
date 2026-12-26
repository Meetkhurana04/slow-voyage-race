import { bodyFootprint } from './car-bodies'
import type { Footprint } from './collision'
import { fitCar, reachableSpeed } from './engines'
import { following, type Leader } from './following'
import { CarPhysics, type Input } from './physics'
import { Pilot } from './pilot'
import { roadCoordinates } from './road'
import { type VehiclePatch, vehicleRoster } from './vehicle-roster'
import { angleDifference, clamp, random, type Settings, type World } from './world'

export const difficulties = ['easy', 'normal', 'hard'] as const
export type Difficulty = (typeof difficulties)[number]

export const raceAi = {
  grip: [0.8, 0.995],
  power: [0.78, 1],
  levels: {
    easy: { band: [0.02, 0.15], up: 0.12, down: 0.5, lead: -0.02 },
    normal: { band: [0.38, 0.52], up: 0.22, down: 0.2, lead: -0.005 },
    hard: { band: [0.8, 0.95], up: 0.3, down: 0.04, lead: 0.01 },
  },
  scripts: [
    [0, 0],
    [0.05, -0.025],
    [0.08, 0.012],
    [0.03, -0.01],
  ],
  scriptCap: 320,
  reach: 150,
  scripted: 0.8,
  surge: { time: 10, blend: 5, bonus: 0.15 },
  rhythm: { size: 0.09, period: [30, 65] },
  attack: { range: 28, bonus: 0.14, time: 6, rest: 5, headway: 0.15 },
  headway: [0.5, 0.25],
  clearance: 1.6,
  look: 70,
  margin: 0.35,
  berth: { room: 1.4, steer: 0.07, bold: 0.6 },
  pass: { look: 35, held: 0.6, clear: 1.1, edge: 0.4, time: 7, done: 1.5, abort: 3 },
  defend: { range: 18, closing: 1, apart: 1, bold: 0.55, time: 1.8, rest: 6 },
  steering: { gain: 0.02, most: 0.08 },
  mistakes: { rate: [0.012, 0.04], pressure: 16, lift: [0.5, 1.2], wide: 0.75, calm: 6 },
  launch: [0.18, 0.7],
  throttle: [2.5, 8],
  pool: 6,
} as const

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

function performance(settings: Settings) {
  const choice = { ...settings, power: 1 }
  return reachableSpeed(choice) * Math.sqrt(Math.max(0.1, fitCar(choice).metrics.acceleration))
}

export function rivalCars(settings: Settings, count: number, roll: () => number): VehiclePatch[] {
  const mine = performance(settings)
  const candidates = vehicleRoster
    .filter((entry) => entry.patch.vehicle !== 'motorcycle' && entry.patch.vehicle !== 'bus')
    .map((entry) => ({
      patch: entry.patch,
      distance: Math.abs(Math.log(performance({ ...settings, ...entry.patch }) / mine)),
    }))
    .filter(
      ({ patch }) => patch.engineCar !== settings.engineCar || patch.vehicle !== settings.vehicle,
    )
    .sort((a, b) => a.distance - b.distance)
    .slice(0, Math.max(count, raceAi.pool))
  const chosen: VehiclePatch[] = []
  while (chosen.length < count && candidates.length) {
    const [pick] = candidates.splice(Math.floor(roll() * candidates.length), 1)
    if (pick) chosen.push(pick.patch)
  }
  return chosen
}

export interface Persona {
  skill: number
  aggression: number
  control: number
  mistakes: number
  launch: number
  period: number
  phase: number
  script: readonly [number, number]
  up: number
  down: number
}

export function persona(index: number, difficulty: Difficulty, seed: number): Persona {
  const roll = random(seed * 7919 + index * 104729)
  const level = raceAi.levels[difficulty]
  const [low, high] = level.band
  const [early, late] = raceAi.scripts[index % raceAi.scripts.length] as readonly [number, number]
  const pick = ([a, b]: readonly [number, number]) => lerp(a, b, roll())
  return {
    skill: lerp(low, high, roll()),
    aggression: roll(),
    control: roll(),
    mistakes: pick(raceAi.mistakes.rate),
    launch: pick(raceAi.launch),
    period: pick(raceAi.rhythm.period),
    phase: roll() * Math.PI * 2,
    script: [early, late + level.lead],
    up: level.up,
    down: level.down,
  }
}

export interface Pace {
  progress: number
  gap: number
  time: number
  length: number
}

export function scriptTarget(script: readonly [number, number], progress: number, length: number) {
  const fraction = lerp(script[0], script[1], clamp(progress, 0, 1))
  return clamp(fraction * length, -raceAi.scriptCap, raceAi.scriptCap)
}

export function directed(persona: Persona, pace: Pace, attack: boolean) {
  const { surge, rhythm, scripted, reach } = raceAi
  const want = scriptTarget(persona.script, pace.progress, pace.length)
  const behind = clamp((want - pace.gap) / reach, -1, 1)
  const strength = pace.progress < scripted ? 1 : clamp((1 - pace.progress) / (1 - scripted), 0, 1)
  const fresh = pace.time < surge.time ? 1 : clamp(1 - (pace.time - surge.time) / surge.blend, 0, 1)
  const wave = Math.sin((pace.time / persona.period) * Math.PI * 2 + persona.phase)
  const skill =
    persona.skill +
    behind * (behind > 0 ? persona.up : persona.down) * strength +
    fresh * surge.bonus +
    wave * rhythm.size +
    (attack ? raceAi.attack.bonus * (0.5 + persona.aggression) : 0)
  return { skill: clamp(skill, 0, 1), behind: behind * strength }
}

export const finishDrift = { aim: 1.2, gain: 2, damp: 0.5, brake: 0.5, entry: 24, still: 3 }

export class DriftStop {
  private side = 0
  private last: number | null = null
  private kicked = false

  input(body: Pick<Racer, 'x' | 's' | 'yaw' | 'speed'>, world: World, dt: number): Input {
    const { aim, gain, damp, brake, entry, still } = finishDrift
    const heading = angleDifference(body.yaw, world.road(body.s).yaw)
    const rate = this.last === null || dt <= 0 ? 0 : angleDifference(heading, this.last) / dt
    this.last = heading
    if (!this.side) this.side = roadCoordinates(world, body.x, body.s).distance > 0 ? 1 : -1
    const speed = Math.abs(body.speed)
    const stopped = speed < still
    this.kicked ||= speed < entry
    const steer = clamp(gain * (this.side * aim - heading) - damp * rate, -1, 1)
    return {
      throttle: 0,
      boost: false,
      brake: stopped ? 0 : this.kicked ? brake : 0.8,
      steer: stopped || !this.kicked ? 0 : steer,
      steeringSource: null,
      handbrake: stopped || (this.kicked && Math.abs(heading) < aim),
      regenBrake: 0,
    }
  }
}

export interface Racer {
  s: number
  x: number
  yaw: number
  speed: number
  footprint: Footprint
}

interface Placed {
  racer: Racer
  offset: number
}

export class RaceDriver implements Racer {
  readonly physics: CarPhysics
  readonly pilot: Pilot
  readonly footprint: Footprint
  skill: number
  grip = 1
  push = 0
  time = 0
  leader: Leader | null = null
  tactic: Tactic = freshTactic()
  nudge = 0
  pressure = false
  attack = 0
  rest = 0
  mistake: { kind: 'lift' | 'wide'; left: number } | null = null
  finish: DriftStop | null = null
  private throttle = 0
  private roll: () => number

  constructor(
    world: World,
    settings: Settings,
    start: number,
    offset: number,
    readonly persona: Persona,
    seed: number,
  ) {
    const own = Object.create(world) as World
    own.settings = { ...settings, laneCruise: false, traffic: 'off', power: 1 }
    this.physics = new CarPhysics(own)
    this.physics.reset(start, offset)
    const grip = this.physics.drivingGrip.bind(this.physics)
    this.physics.drivingGrip = (onRoad, sand) => grip(onRoad, sand) * this.grip
    this.physics.leader = () => this.leader
    this.pilot = new Pilot(seed)
    this.footprint = bodyFootprint(own.settings)
    this.skill = persona.skill
    this.roll = random(seed * 31 + 17)
    this.tune(persona.skill)
  }

  get s() {
    return this.physics.s
  }
  get x() {
    return this.physics.x
  }
  get yaw() {
    return this.physics.yaw
  }
  get speed() {
    return this.physics.speed
  }

  tune(skill: number) {
    this.skill = skill
    this.grip = lerp(raceAi.grip[0], raceAi.grip[1], skill)
    this.physics.world.settings.power = lerp(raceAi.power[0], raceAi.power[1], skill)
  }

  pace(pace: Pace) {
    const { skill, behind } = directed(this.persona, pace, this.attack > 0)
    this.push = behind
    this.tune(skill)
  }

  step(dt: number) {
    const input = this.finish
      ? this.finish.input(this, this.physics.world, dt)
      : this.shape(this.pilot.drive(this.physics, dt), dt)
    this.physics.update(dt, input, this.physics.world.settings)
    this.time += dt
  }

  private shape(input: Input, dt: number): Input {
    const { persona } = this
    if (this.time < persona.launch) return { ...input, throttle: 0, boost: false }
    const rate = lerp(raceAi.throttle[0], raceAi.throttle[1], persona.control)
    let throttle = Math.min(input.throttle, this.throttle + rate * dt)
    let steer = input.steer + this.nudge
    this.mistake = this.mistake && this.mistake.left > dt ? this.mistake : null
    if (this.mistake) this.mistake.left -= dt
    else if (this.time > raceAi.mistakes.calm && this.physics.speed > 12) {
      const chance = persona.mistakes * (this.pressure ? 3 : 1) * dt
      if (this.roll() < chance) {
        const [short, long] = raceAi.mistakes.lift
        this.mistake =
          Math.abs(steer) > 0.04 && this.roll() < 0.5
            ? { kind: 'wide', left: lerp(0.4, 0.8, this.roll()) }
            : { kind: 'lift', left: lerp(short, long, this.roll()) }
      }
    }
    if (this.mistake?.kind === 'lift') throttle = 0
    if (this.mistake?.kind === 'wide') steer *= raceAi.mistakes.wide
    this.throttle = throttle
    const boost = input.boost && (this.push > 0.15 || this.attack > 0)
    return { ...input, throttle, steer, boost }
  }
}

export function placeRacers(world: World, racers: readonly Racer[]): Placed[] {
  return racers.map((racer) => ({
    racer,
    offset: roadCoordinates(world, racer.x, racer.s).distance,
  }))
}

export function leaderFor(me: Placed, field: readonly Placed[], headway: number): Leader | null {
  let best: Leader | null = null
  for (const other of field) {
    if (other === me) continue
    const ahead = other.racer.s - me.racer.s
    if (ahead <= 0 || ahead > raceAi.look) continue
    const side = me.racer.footprint.halfWidth + other.racer.footprint.halfWidth + raceAi.margin
    if (Math.abs(other.offset - me.offset) > side) continue
    const gap =
      ahead -
      me.racer.footprint.front -
      other.racer.footprint.rear +
      following.standstill -
      raceAi.clearance
    if (!best || gap < best.gap) best = { gap, speed: other.racer.speed, headway }
  }
  return best
}

export function berthFor(me: Placed, field: readonly Placed[], bold: number) {
  const { room, steer } = raceAi.berth
  let nudge = 0
  for (const other of field) {
    if (other === me) continue
    const along = other.racer.s - me.racer.s
    const reach = (me.racer.footprint.front + other.racer.footprint.rear) / 2 + 1.5
    if (Math.abs(along) > reach) continue
    const across = other.offset - me.offset
    const gap = Math.abs(across) - me.racer.footprint.halfWidth - other.racer.footprint.halfWidth
    if (gap > room) continue
    const squeeze = clamp(1 - gap / room, 0, 1)
    nudge += Math.sign(across) * steer * squeeze * (1 - bold * raceAi.berth.bold)
  }
  return clamp(nudge, -raceAi.berth.steer, raceAi.berth.steer)
}

export interface Tactic {
  mode: 'race' | 'pass' | 'defend'
  side: number
  target: number
  left: number
  rest: number
  held: number
  made: number
}

export const freshTactic = (): Tactic => ({
  mode: 'race',
  side: 0,
  target: 0,
  left: 0,
  rest: 0,
  held: 0,
  made: 0,
})

function inLine(me: Placed, other: Placed) {
  const side = me.racer.footprint.halfWidth + other.racer.footprint.halfWidth + raceAi.margin
  return Math.abs(other.offset - me.offset) <= side
}

function blocker(me: Placed, field: readonly Placed[]) {
  let best: Placed | null = null
  for (const other of field) {
    const ahead = other.racer.s - me.racer.s
    if (other === me || ahead <= 0 || ahead > raceAi.pass.look || !inLine(me, other)) continue
    if (!best || ahead < best.racer.s - me.racer.s) best = other
  }
  return best
}

function attacker(me: Placed, field: readonly Placed[]) {
  const { range, closing, apart } = raceAi.defend
  for (const other of field) {
    const behind = me.racer.s - other.racer.s
    const length = me.racer.footprint.rear + other.racer.footprint.front
    if (other === me || behind < length || behind > range) continue
    if (other.racer.speed < me.racer.speed + closing) continue
    if (Math.abs(other.offset - me.offset) < apart) continue
    return other
  }
  return null
}

export function tactics(
  me: Placed,
  field: readonly Placed[],
  tactic: Tactic,
  road: number,
  aggression: number,
  defends: boolean,
  dt: number,
) {
  const { pass, defend } = raceAi
  tactic.rest = Math.max(0, tactic.rest - dt)
  tactic.left -= dt
  const ahead = blocker(me, field)
  const limit = road - me.racer.footprint.halfWidth - pass.edge
  if (tactic.mode === 'pass') {
    const passed = field.every(
      (other) =>
        other === me ||
        other.racer.s < me.racer.s - other.racer.footprint.front - me.racer.footprint.rear ||
        other.racer.s - me.racer.s > pass.look ||
        Math.sign(other.offset - me.offset) !== -tactic.side,
    )
    if (passed || tactic.left <= 0) {
      if (passed) tactic.made++
      tactic.mode = 'race'
      tactic.rest = passed ? pass.done : pass.abort
    } else if (ahead) {
      const need = me.racer.footprint.halfWidth + ahead.racer.footprint.halfWidth + pass.clear
      tactic.target = clamp(ahead.offset + tactic.side * need, -limit, limit)
    }
  }
  if (tactic.mode === 'defend' && tactic.left <= 0) {
    tactic.mode = 'race'
    tactic.rest = defend.rest
  }
  if (tactic.mode === 'race' && tactic.rest === 0) {
    tactic.held = ahead ? tactic.held + dt : 0
    const threat = defends && aggression > defend.bold ? attacker(me, field) : null
    if (ahead && tactic.held > pass.held * (1.5 - aggression)) {
      const need = me.racer.footprint.halfWidth + ahead.racer.footprint.halfWidth + pass.clear
      const sides = [1, -1]
        .map((side) => ({ side, target: ahead.offset + side * need }))
        .filter((option) => Math.abs(option.target) <= limit)
        .sort((a, b) => Math.abs(a.target - me.offset) - Math.abs(b.target - me.offset))
      const choice = sides[0]
      if (choice) Object.assign(tactic, { mode: 'pass', ...choice, left: pass.time, held: 0 })
    } else if (threat) {
      Object.assign(tactic, { mode: 'defend', target: threat.offset, left: defend.time })
    }
  }
  if (tactic.mode === 'race') return 0
  const { gain, most } = raceAi.steering
  return clamp(-(tactic.target - me.offset) * gain, -most, most)
}

export function directField(
  world: World,
  drivers: readonly RaceDriver[],
  player: Racer,
  pace: Omit<Pace, 'gap'>,
  dt: number,
) {
  const field = placeRacers(world, [player, ...drivers])
  for (const [index, driver] of drivers.entries()) {
    const placed = field[index + 1] as Placed
    const gap = driver.s - player.s
    driver.rest = Math.max(0, driver.rest - dt)
    driver.attack = Math.max(0, driver.attack - dt)
    const closing = gap < 0 && -gap < raceAi.attack.range && driver.speed > player.speed - 1
    if (closing && driver.attack === 0 && driver.rest === 0 && driver.time > raceAi.surge.time) {
      driver.attack = raceAi.attack.time * (0.5 + driver.persona.aggression)
      driver.rest = driver.attack + raceAi.attack.rest
    }
    driver.pressure = field.some(
      (other) =>
        other !== placed &&
        other.racer.s < driver.s &&
        driver.s - other.racer.s < raceAi.mistakes.pressure,
    )
    const headway =
      driver.attack > 0
        ? raceAi.attack.headway
        : lerp(raceAi.headway[0], raceAi.headway[1], driver.persona.aggression)
    driver.leader = leaderFor(placed, field, headway)
    const steer = tactics(
      placed,
      field,
      driver.tactic,
      world.roadway.halfWidth,
      driver.persona.aggression,
      true,
      dt,
    )
    const bold =
      driver.tactic.mode === 'race' && driver.attack === 0 ? driver.persona.aggression : 1
    driver.nudge = clamp(
      steer + berthFor(placed, field, bold),
      -raceAi.steering.most,
      raceAi.steering.most,
    )
    driver.pace({ ...pace, gap })
  }
  return field
}
