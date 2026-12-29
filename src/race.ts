import { useEffect, useReducer, useRef } from 'react'
import { bodyFootprint } from './game/car-bodies'
import {
  type CityId,
  cityCourse,
  cityIds,
  citySeed,
  cityTrack,
  enterCity,
  loadCity,
} from './game/city/city'
import { kickDust } from './game/city/city-air'
import { buildCity } from './game/city/city-scene'
import type { RoadEngine } from './game/engine'
import { landscapeIds } from './game/landscapes'
import { minimapLayout } from './game/minimap'
import {
  type Difficulty,
  DriftStop,
  directField,
  persona,
  RaceDriver,
  rivalCars,
} from './game/race-ai'
import {
  blendPose,
  clash,
  cleanLook,
  decodePose,
  encodePose,
  gantry,
  type Look,
  lookOf,
  RivalCar,
  rivalSpot,
  sameLook,
} from './game/rival'
import { decodeSettings } from './game/settings'
import { clamp, type Settings } from './game/world'

export type RacePhase = 'lobby' | 'countdown' | 'racing' | 'finished'

export interface Racer {
  id: string
  name: string
  look: Look | null
  s: number
  time: number | null
}

interface Start {
  seed: number
  landscape: Settings['landscape']
  season: Settings['season']
  daylight: Settings['daylight']
  weather: Settings['weather']
  roadMode: Settings['roadMode']
  s0: number
  length: number
  grid: string[]
  city: CityId | null
}

export const raceLengths = [2000, 5000, 10000] as const
const countdown = 5000

interface Bot {
  id: string
  driver: RaceDriver
  held: number[] | null
}
const poseEvery = 50
const step = 1 / 120
const aiNames = ['Arjun', 'Zoya', 'Kabir']
const paints = ['#c8202a', '#1f5fd1', '#f2b705', '#1d9a5b']

function serverUrl() {
  const given = new URLSearchParams(location.search).get('server')
  if (given) return given
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
}

const cityOf = (value: unknown) => (cityIds.includes(value as CityId) ? (value as CityId) : null)

const number = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

export class RaceClient {
  socket: WebSocket | null = null
  status: 'offline' | 'connecting' | 'online' = 'offline'
  error = ''
  code = ''
  me = ''
  host = ''
  name = ''
  racers = new Map<string, Racer>()
  rivals = new Map<string, RivalCar>()
  private dots: HTMLCanvasElement | null = null
  private tick = 0
  phase: RacePhase = 'lobby'
  start: Start | null = null
  goAt = 0
  clock = 0
  length: number = raceLengths[0]
  landscape: Settings['landscape'] = 'highlands'
  city: CityId | null = null
  private town: { id: CityId; leave: () => void; scene: ReturnType<typeof buildCity> } | null = null
  private life: Settings['life'] | null = null
  private loads = 0
  lastPose = 0
  gantries: { dispose(): void }[] = []
  bots: Bot[] = []
  solo = false
  difficulty: Difficulty = 'normal'
  onChange = () => {}

  constructor(
    readonly engine: () => RoadEngine | null,
    readonly settings: () => Settings,
    readonly apply: (changes: Partial<Settings>) => void,
    readonly begin: () => void,
  ) {}

  get isHost() {
    return this.me !== '' && this.me === this.host
  }

  get inRoom() {
    return this.code !== ''
  }

  private send(message: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  private connect(then: () => void) {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) {
      if (this.socket.readyState === WebSocket.OPEN) then()
      else this.socket.addEventListener('open', then, { once: true })
      return
    }
    this.status = 'connecting'
    this.error = ''
    this.onChange()
    const socket = new WebSocket(serverUrl())
    this.socket = socket
    socket.addEventListener('open', () => {
      this.status = 'online'
      then()
      this.onChange()
    })
    socket.addEventListener('message', (event) => {
      let message: unknown
      try {
        message = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (message && typeof message === 'object') this.receive(message as Record<string, unknown>)
    })
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return
      this.socket = null
      this.status = 'offline'
      if (this.inRoom) this.error = 'Lost the connection to the race server.'
      this.reset()
    })
    socket.addEventListener('error', () => {
      this.error = 'Could not reach the race server. Is it running?'
      this.onChange()
    })
  }

  create(name: string) {
    this.name = name
    this.landscape = this.settings().landscape
    this.connect(() => this.send({ t: 'create', name }))
  }

  join(code: string, name: string) {
    this.name = name
    this.connect(() => this.send({ t: 'join', code, name }))
  }

  leave() {
    this.send({ t: 'leave' })
    this.reset()
  }

  practice(name: string, opponents = 1, difficulty = this.difficulty) {
    this.leave()
    const settings = this.settings()
    this.solo = true
    this.difficulty = difficulty
    this.name = name
    this.code = 'AI'
    this.me = this.host = 'you'
    this.landscape = settings.landscape
    this.racers.set('you', { id: 'you', name, look: lookOf(settings), s: 0, time: null })
    for (let i = 0; i < opponents; i++)
      this.racers.set(`ai${i}`, {
        id: `ai${i}`,
        name: aiNames[i] ?? `AI ${i + 1}`,
        look: null,
        s: 0,
        time: null,
      })
    this.pickRivals()
    this.onChange()
  }

  setDifficulty(difficulty: Difficulty) {
    this.difficulty = difficulty
    this.onChange()
  }

  private pickRivals() {
    const settings = this.settings()
    const rivals = [...this.racers.values()].filter((racer) => racer.id !== this.me)
    const cars = rivalCars(settings, rivals.length, Math.random)
    const palette = paints.filter((paint) => paint !== settings.color)
    for (const [index, racer] of rivals.entries()) {
      const patch = cars[index] ?? {}
      const color =
        patch.color && patch.color !== settings.color ? patch.color : (palette[index] ?? '#c8202a')
      racer.look = lookOf({ ...settings, ...patch, color })
    }
  }

  private reset() {
    this.clearTrack()
    this.code = this.me = this.host = ''
    this.solo = false
    this.racers.clear()
    this.phase = 'lobby'
    this.start = null
    this.park()
    this.onChange()
  }

  private park() {
    const engine = this.engine()
    if (!engine) return
    engine.override = undefined
    engine.gridHold = true
  }

  restart() {
    if (this.solo && this.start) this.go(this.start)
  }

  stop() {
    if (!this.solo) return
    this.clearTrack()
    this.start = null
    this.phase = 'lobby'
    this.park()
    this.onChange()
  }

  private clearTrack() {
    this.loads++
    for (const piece of this.gantries) piece.dispose()
    this.gantries = []
    this.bots = []
    for (const rival of this.rivals.values()) rival.dispose()
    this.rivals.clear()
    this.dots?.remove()
    this.dots = null
  }

  hello() {
    if (!this.inRoom) return
    const mine = this.racers.get(this.me)
    const look = lookOf(this.settings())
    const changed = !mine?.look || !sameLook(mine.look, look)
    if (mine) mine.look = look
    if (this.solo && changed && this.phase === 'lobby') this.pickRivals()
    this.send({ t: 'hello', name: this.name, look })
    this.onChange()
  }

  setTrack(length: number, landscape: Settings['landscape'], city: CityId | null = null) {
    this.length = length
    this.landscape = landscape
    this.city = city
    if (city) loadCity(city).then(() => this.onChange())
    if (this.isHost) this.send({ t: 'track', length, landscape, city })
    this.onChange()
  }

  private enterTown(engine: RoadEngine, id: CityId | null) {
    if (this.town?.id === id) return
    this.town?.leave()
    this.town?.scene.dispose()
    this.town = null
    const track = id && cityTrack(id)
    if (!id || !track) return
    const leave = enterCity(engine.world, track)
    const scene = buildCity(engine.world, track)
    engine.scene.add(scene.group)
    this.town = { id, leave, scene }
  }

  launch() {
    if (!this.isHost) return
    const settings = this.settings()
    const track = this.city && cityTrack(this.city)
    if (this.city && !track) return
    const course = track ? cityCourse(track) : { s0: 200, length: this.length }
    const start: Start = {
      seed: track ? citySeed : (Math.random() * 2 ** 31) | 0,
      landscape: track ? 'highlands' : this.landscape,
      season: settings.season,
      daylight: settings.daylight === 'cycle' ? 'day' : settings.daylight,
      weather: settings.weather,
      roadMode: 'winding',
      s0: course.s0,
      length: course.length,
      grid: [...this.racers.keys()],
      city: this.city,
    }
    this.send({ t: 'start', ...start })
    this.go(start)
  }

  private go(start: Start) {
    const engine = this.engine()
    if (!engine) return
    if (start.city && !cityTrack(start.city)) {
      const loads = this.loads
      loadCity(start.city).then(
        () => loads === this.loads && this.go(start),
        () => {
          this.error = 'Could not load the city.'
          this.onChange()
        },
      )
      return
    }
    this.clearTrack()
    this.start = start
    if (!this.town) this.life = this.settings().life
    this.enterTown(engine, start.city)
    this.apply({
      seed: start.seed,
      landscape: start.landscape,
      season: start.season,
      daylight: start.daylight,
      weather: start.weather,
      roadMode: start.roadMode,
      roadWidth: 'race',
      traffic: 'off',
      ...(start.city ? { life: 'none' as const } : this.life ? { life: this.life } : {}),
    })
    this.begin()
    engine.setAssistance('off')
    engine.setPaused(false)
    engine.override = undefined
    engine.gridHold = true
    const offset = (id: string) =>
      (Math.max(0, start.grid.indexOf(id)) - (start.grid.length - 1) / 2) * 3.6
    engine.physics.reset(start.s0, offset(this.me))
    engine.physics.wall = engine.frontier.restart(start.s0)
    engine.view.center()
    engine.view.snap()
    for (const [s, label] of [
      [start.s0 + 5, 'START'],
      [start.s0 + start.length, 'FINISH'],
    ] as const) {
      const piece = gantry(engine.world, s, label)
      engine.scene.add(piece.group)
      this.gantries.push(piece)
    }
    let index = 0
    for (const racer of this.racers.values()) {
      racer.time = null
      racer.s = start.s0
      if (!this.solo || racer.id === this.me || !racer.look) continue
      const driver = new RaceDriver(
        engine.world,
        { ...engine.settings, ...racer.look },
        start.s0,
        offset(racer.id),
        persona(index, this.difficulty, start.seed),
        start.seed + index + 1,
      )
      index++
      driver.physics.trunks = engine.physics.trunks
      driver.physics.fences = engine.physics.fences
      this.bots.push({ id: racer.id, driver, held: null })
      const rival = this.rivalFor(racer)
      rival.local = true
      rival.setPose(encodePose(driver.physics, false))
    }
    this.clock = 0
    this.goAt = performance.now() + countdown
    this.phase = 'countdown'
    this.onChange()
  }

  private receive(message: Record<string, unknown>) {
    const from = typeof message.from === 'string' ? message.from : ''
    switch (message.t) {
      case 'joined': {
        this.code = String(message.code)
        this.me = String(message.id)
        this.host = String(message.host)
        this.error = ''
        this.racers.clear()
        if (Array.isArray(message.peers))
          for (const peer of message.peers as { id: string; name: string }[])
            this.racers.set(String(peer.id), {
              id: String(peer.id),
              name: String(peer.name),
              look: null,
              s: 0,
              time: null,
            })
        this.hello()
        break
      }
      case 'peer': {
        const id = String(message.id)
        this.racers.set(id, { id, name: String(message.name), look: null, s: 0, time: null })
        this.hello()
        if (this.isHost)
          this.send({ t: 'track', length: this.length, landscape: this.landscape, city: this.city })
        break
      }
      case 'gone': {
        const id = String(message.id)
        this.racers.delete(id)
        this.host = String(message.host)
        this.rivals.get(id)?.dispose()
        this.rivals.delete(id)
        break
      }
      case 'error':
        this.error = String(message.message)
        break
      case 'hello': {
        const racer = this.racers.get(from)
        if (!racer) return
        if (typeof message.name === 'string') racer.name = message.name.slice(0, 16)
        racer.look = cleanLook(message.look)
        const rival = this.rivals.get(from)
        if (rival && !sameLook(rival.look, racer.look)) {
          rival.dispose()
          this.rivals.delete(from)
        }
        break
      }
      case 'track':
        if (from !== this.host) return
        this.length = number(message.length, this.length)
        if (landscapeIds.includes(message.landscape as Settings['landscape']))
          this.landscape = message.landscape as Settings['landscape']
        this.city = cityOf(message.city)
        if (this.city) loadCity(this.city).then(() => this.onChange())
        break
      case 'start': {
        if (from !== this.host) return
        const grid = Array.isArray(message.grid) ? message.grid.map(String) : []
        if (!landscapeIds.includes(message.landscape as Settings['landscape'])) return
        const sky = decodeSettings({
          season: message.season,
          daylight: message.daylight,
          weather: message.weather,
        })
        this.length = number(message.length, this.length)
        this.landscape = message.landscape as Settings['landscape']
        this.go({
          seed: number(message.seed, 1) | 0,
          landscape: this.landscape,
          season: sky.season,
          daylight: sky.daylight,
          weather: sky.weather,
          roadMode: 'winding',
          s0: number(message.s0, 200),
          length: Math.min(50000, Math.max(500, this.length)),
          grid,
          city: cityOf(message.city),
        })
        break
      }
      case 'pose': {
        if (this.phase === 'lobby') return
        const racer = this.racers.get(from)
        const pose = decodePose(message.p)
        const engine = this.engine()
        if (!racer || !pose || !engine) return
        racer.s = pose[2] ?? racer.s
        this.rivalFor(racer).setPose(pose)
        return
      }
      case 'finish': {
        const racer = this.racers.get(from)
        if (racer) racer.time = number(message.time, 0)
        break
      }
      default:
        return
    }
    this.onChange()
  }

  private rivalFor(racer: Racer) {
    const engine = this.engine()
    if (!engine) throw new Error('no engine')
    let rival = this.rivals.get(racer.id)
    if (!rival) {
      rival = new RivalCar(
        engine.scene,
        engine.settings,
        racer.look ?? lookOf(engine.settings),
        racer.name,
        engine.software,
        (group) => engine.reflect(group, engine.scene.environment),
        engine.world,
      )
      this.rivals.set(racer.id, rival)
    }
    return rival
  }

  private driveBots(simulated: number, start: Start) {
    const engine = this.engine()
    if (!engine || !this.bots.length) return
    const mine = bodyFootprint(engine.settings)
    const { s, x, yaw, speed } = engine.physics
    const player = { s, x, yaw, speed, footprint: mine }
    const drivers = this.bots.map((bot) => bot.driver)
    const length = start.length
    directField(
      engine.world,
      drivers,
      player,
      { progress: (s - start.s0) / length, time: this.clock, length },
      simulated,
    )
    const steps = Math.round(simulated / step)
    const before = this.clock - simulated
    for (let k = 0; k < steps; k++) {
      if (k === steps - 1)
        for (const bot of this.bots) bot.held = encodePose(bot.driver.physics, false)
      for (const driver of drivers) driver.step(step)
      for (let a = 0; a < drivers.length; a++)
        for (let b = a + 1; b < drivers.length; b++) {
          const one = drivers[a] as RaceDriver
          const two = drivers[b] as RaceDriver
          clash(one.physics, one.footprint, two.physics, two.footprint)
        }
      for (const bot of this.bots) {
        const racer = this.racers.get(bot.id)
        if (racer && racer.time === null && bot.driver.s >= start.s0 + length) {
          racer.time = before + (k + 1) * step
          bot.driver.finish = new DriftStop()
          this.onChange()
        }
      }
    }
    const blend = clamp(engine.simulation.accumulator / engine.simulation.step, 0, 1)
    for (const bot of this.bots) {
      clash(engine.physics, mine, bot.driver.physics, bot.driver.footprint)
      const racer = this.racers.get(bot.id)
      if (!racer) continue
      racer.s = bot.driver.s
      const now = encodePose(bot.driver.physics, bot.driver.physics.brakeForce > 0)
      this.rivalFor(racer).setPose(blendPose(bot.held, now, blend))
    }
  }

  private drawMap(engine: RoadEngine) {
    if (!this.dots?.isConnected) {
      const map = document.querySelector('.minimap')
      if (!map) return
      this.dots = document.createElement('canvas')
      this.dots.className = 'race-dots'
      map.append(this.dots)
    }
    const { size } = minimapLayout
    const scale = Math.min(window.devicePixelRatio || 1, 2)
    const pixels = Math.round(size * scale)
    if (this.dots.width !== pixels) this.dots.width = this.dots.height = pixels
    const context = this.dots.getContext('2d')
    if (!context) return
    context.setTransform(scale, 0, 0, scale, 0, 0)
    context.clearRect(0, 0, size, size)
    const pose = engine.present()
    for (const rival of this.rivals.values()) {
      if (!rival.placed) continue
      const spot = rivalSpot(pose, rival.shown.x, rival.shown.s)
      context.beginPath()
      context.arc(size / 2 + spot.x, size / 2 + spot.y, 3, 0, Math.PI * 2)
      context.fillStyle = rival.look.color
      context.strokeStyle = spot.pinned ? '#ffffff' : '#1d2822'
      context.lineWidth = 1.6
      context.fill()
      context.stroke()
    }
  }

  private cityFrame(engine: RoadEngine, scene: ReturnType<typeof buildCity>, dt: number) {
    scene.update(engine.lampLevel, dt, engine.camera, engine.renderer.domElement.height)
    const particles = engine.effects?.particles
    if (!particles || !dt) return
    const time = performance.now() / 1000
    kickDust(particles, engine.physics, scene.base, dt, time)
    for (const rival of this.rivals.values()) kickDust(particles, rival.shown, scene.base, dt, time)
  }

  frame(dt: number, simulated: number) {
    const engine = this.engine()
    if (engine && this.town) this.cityFrame(engine, this.town.scene, simulated > 0 ? dt : 0)
    const start = this.start
    if (!engine || !start || this.phase === 'lobby') return
    const now = performance.now()
    const mine = this.racers.get(this.me)
    if (this.phase === 'countdown' && now >= this.goAt) {
      engine.gridHold = false
      this.phase = 'racing'
      this.onChange()
    }
    if (this.phase !== 'countdown') {
      this.clock += simulated
      this.driveBots(simulated, start)
    }
    if (simulated > 0)
      for (const rival of this.rivals.values())
        rival.collide(engine.physics, bodyFootprint(engine.settings))
    for (const rival of this.rivals.values()) rival.update(dt, engine.lampLevel > 0.05)
    if (this.tick++ % 2 === 0) this.drawMap(engine)
    if (mine) mine.s = engine.physics.s
    if (this.phase === 'racing' && mine && mine.time === null) {
      if (engine.physics.s >= start.s0 + start.length) {
        mine.time = this.clock
        const drift = new DriftStop()
        engine.override = (_, dt) => drift.input(engine.physics, engine.world, dt)
        this.send({ t: 'finish', time: mine.time })
        this.phase = 'finished'
        this.onChange()
      }
    }
    if (now - this.lastPose >= poseEvery) {
      this.lastPose = now
      this.send({ t: 'pose', p: encodePose(engine.physics, engine.physics.brakeForce > 0) })
    }
  }

  elapsed() {
    if (this.phase === 'countdown') return 0
    return this.racers.get(this.me)?.time ?? this.clock
  }

  standings() {
    return [...this.racers.values()].sort((a, b) => {
      if (a.time !== null && b.time !== null) return a.time - b.time
      if (a.time !== null) return -1
      if (b.time !== null) return 1
      return b.s - a.s
    })
  }

  dispose() {
    const socket = this.socket
    this.socket = null
    socket?.close()
    this.clearTrack()
    this.town?.leave()
    this.town?.scene.dispose()
    this.town = null
  }

  get inCity() {
    return this.town !== null
  }
}

export function useRace(
  engine: () => RoadEngine | null,
  settings: Settings,
  apply: (changes: Partial<Settings>) => void,
  begin: () => void,
) {
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const actions = useRef({ apply, begin })
  actions.current = { apply, begin }
  const client = useRef<RaceClient | null>(null)
  client.current ??= new RaceClient(
    engine,
    () => settingsRef.current,
    (changes) => actions.current.apply(changes),
    () => actions.current.begin(),
  )
  const race = client.current
  race.onChange = refresh
  useEffect(() => () => race.dispose(), [race])
  useEffect(() => {
    const instance = engine()
    if (!instance) return
    instance.onFrame = (dt, simulated) => race.frame(dt, simulated)
    instance.racing = true
    if (race.phase === 'lobby') instance.gridHold = true
    if (import.meta.env.DEV) Reflect.set(window, 'race', race)
    return () => {
      instance.onFrame = undefined
    }
  })
  const lookKey = JSON.stringify(lookOf(settings))
  useEffect(() => {
    if (lookKey) race.hello()
  }, [race, lookKey])
  useEffect(() => {
    if (race.phase !== 'countdown' && race.phase !== 'racing') return
    const timer = setInterval(refresh, 100)
    return () => clearInterval(timer)
  }, [race.phase])
  return race
}
