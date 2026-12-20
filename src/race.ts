import { useEffect, useReducer, useRef } from 'react'
import { bodyFootprint } from './game/car-bodies'
import type { RoadEngine } from './game/engine'
import { landscapeIds } from './game/landscapes'
import { type Difficulty, directField, persona, RaceDriver, rivalCars } from './game/race-ai'
import {
  clash,
  cleanLook,
  decodePose,
  encodePose,
  gantry,
  type Look,
  lookOf,
  RivalCar,
  sameLook,
} from './game/rival'
import type { Settings } from './game/world'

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
}

export const raceLengths = [2000, 5000, 10000] as const
const countdown = 5000

interface Bot {
  id: string
  driver: RaceDriver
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
  phase: RacePhase = 'lobby'
  start: Start | null = null
  goAt = 0
  clock = 0
  length: number = raceLengths[0]
  landscape: Settings['landscape'] = 'highlands'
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
    const engine = this.engine()
    if (engine) {
      engine.racing = false
      engine.gridHold = false
    }
    this.onChange()
  }

  private clearTrack() {
    for (const piece of this.gantries) piece.dispose()
    this.gantries = []
    this.bots = []
    const engine = this.engine()
    if (!engine) return
    for (const rival of engine.rivals.values()) rival.dispose()
    engine.rivals.clear()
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

  setTrack(length: number, landscape: Settings['landscape']) {
    this.length = length
    this.landscape = landscape
    if (this.isHost) this.send({ t: 'track', length, landscape })
    this.onChange()
  }

  launch() {
    if (!this.isHost) return
    const settings = this.settings()
    const start: Start = {
      seed: (Math.random() * 2 ** 31) | 0,
      landscape: this.landscape,
      season: settings.season,
      daylight: settings.daylight === 'cycle' ? 'day' : settings.daylight,
      weather: settings.weather,
      roadMode: 'winding',
      s0: 200,
      length: this.length,
      grid: [...this.racers.keys()],
    }
    this.send({ t: 'start', ...start })
    this.go(start)
  }

  private go(start: Start) {
    const engine = this.engine()
    if (!engine) return
    this.clearTrack()
    this.start = start
    this.apply({
      seed: start.seed,
      landscape: start.landscape,
      season: start.season,
      daylight: start.daylight,
      weather: start.weather,
      roadMode: start.roadMode,
      roadWidth: 'race',
      traffic: 'off',
    })
    this.begin()
    engine.setAssistance('off')
    engine.setPaused(false)
    engine.racing = true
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
      this.bots.push({ id: racer.id, driver })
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
        if (this.isHost) this.send({ t: 'track', length: this.length, landscape: this.landscape })
        break
      }
      case 'gone': {
        const id = String(message.id)
        this.racers.delete(id)
        this.host = String(message.host)
        const engine = this.engine()
        engine?.rivals.get(id)?.dispose()
        engine?.rivals.delete(id)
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
        const engine = this.engine()
        const rival = engine?.rivals.get(from)
        if (rival && !sameLook(rival.look, racer.look)) {
          rival.dispose()
          engine?.rivals.delete(from)
        }
        break
      }
      case 'track':
        if (from !== this.host) return
        this.length = number(message.length, this.length)
        if (landscapeIds.includes(message.landscape as Settings['landscape']))
          this.landscape = message.landscape as Settings['landscape']
        break
      case 'start': {
        if (from !== this.host) return
        const grid = Array.isArray(message.grid) ? message.grid.map(String) : []
        if (!landscapeIds.includes(message.landscape as Settings['landscape'])) return
        const settings = this.settings()
        this.length = number(message.length, this.length)
        this.landscape = message.landscape as Settings['landscape']
        this.go({
          seed: number(message.seed, 1) | 0,
          landscape: this.landscape,
          season: (message.season as Settings['season']) ?? settings.season,
          daylight: (message.daylight as Settings['daylight']) ?? settings.daylight,
          weather: (message.weather as Settings['weather']) ?? settings.weather,
          roadMode: 'winding',
          s0: number(message.s0, 200),
          length: Math.min(50000, Math.max(500, this.length)),
          grid,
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
    let rival = engine.rivals.get(racer.id)
    if (!rival) {
      rival = new RivalCar(
        engine.scene,
        engine.settings,
        racer.look ?? lookOf(engine.settings),
        racer.name,
        engine.software,
        (group) => engine.reflect(group, engine.scene.environment),
      )
      engine.rivals.set(racer.id, rival)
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
          this.onChange()
        }
      }
    }
    for (const bot of this.bots) {
      clash(engine.physics, mine, bot.driver.physics, bot.driver.footprint)
      const racer = this.racers.get(bot.id)
      if (!racer) continue
      racer.s = bot.driver.s
      this.rivalFor(racer).setPose(
        encodePose(bot.driver.physics, bot.driver.physics.brakeForce > 0),
      )
    }
  }

  frame(simulated: number) {
    const engine = this.engine()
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
    if (mine) mine.s = engine.physics.s
    if (this.phase === 'racing' && mine && mine.time === null) {
      if (engine.physics.s >= start.s0 + start.length) {
        mine.time = this.clock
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
    instance.onFrame = (_, simulated) => race.frame(simulated)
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
