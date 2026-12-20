import * as THREE from 'three'
import {
  Atmosphere,
  atmosphereProfile,
  bounceLevel,
  bounceTint,
  daylight,
  fieldBounce,
  fillColor,
  lightBalance,
  scatterAir,
  scatterFor,
  sunOffset,
} from './atmosphere'
import { DriveAudio } from './audio'
import { away, idleTime, untouched } from './away'
import { Calipers } from './calipers'
import { DrivingCamera, roadShake } from './camera'
import { bodyFootprint, bodyFor, type CarBody, retireBody, withholdBodies } from './car-bodies'
import { carPicture, carPictureIds, warmCarPicture } from './car-pictures'
import { Cast } from './cast'
import { CinematicPipeline, cinemaLook } from './cinema'
import { setCloudSky } from './cloud-shade'
import { coachworkFor, dressVehicle } from './coachwork'
import {
  contactPatch,
  contactShade,
  contactShadow,
  layShade,
  restingShade,
  shapeUnderside,
  tyreShade,
  tyreShadow,
} from './contact-shadow'
import {
  automaticTarget,
  mergeManualInput,
  neutralInput,
  releaseAssistance,
  resolveInput,
  SteeringHandover,
  steers,
} from './controls'
import { SceneCrossfade } from './crossfade'
import { FenceDebris } from './debris'
import { canvasRatio, limitedHardware } from './device'
import { DiscGlow } from './disc-glow'
import { effectsLevel, RoadEffects } from './effects'
import { fitCar } from './engines'
import { developOnFilm, undevelop } from './film'
import { Frontier } from './frontier'
import { type ControllerLook, type ControllerStatus, GamepadControls } from './gamepad'
import {
  choiceKey,
  type GarageChoice,
  GaragePrefetch,
  type GarageStep,
  garagePace,
  garagePlan,
  idle,
  inputShape,
  savingData,
  stored,
} from './garage-prefetch'
import type { GarageJob, GarageStatus } from './garage-session'
import { FrameGovernor, governorPlan, reliefLevels } from './governor'
import {
  cinemaRelief,
  cinemaStepFor,
  createGraphicsRenderer,
  displayCapped,
  frameStrained,
  GpuClock,
  graphicsBudget,
  renderWait,
  SoftwareGauge,
  StrainGauge,
  softwareRelief,
  textureDetail,
  ultraReach,
} from './graphics'
import { wiperLayout } from './grime'
import { railLook } from './guard-rail'
import { HoodGauge } from './hood'
import { beamGloom, beamHaze, headBeam, headlightCookie, Lamps, lampDemand } from './lamps'
import { type LandmarkKind, landmarkLayout, landmarksBetween } from './landmarks'
import { fieldTone } from './landscapes'
import { castKinds, Life } from './life'
import { noCallers, noFlyers } from './life-sound'
import { Minimap, roadGuide } from './minimap'
import {
  arrivalPose,
  createVehicleModel,
  positionVehicle,
  type VehicleModel,
  vehicleArrival,
} from './model'
import { bikeLooks, bikeUrl } from './motorcycle'
import { MouseControls } from './mouse'
import { easyOpenLayout, fogHiding } from './open-grid'
import { nextOrigin, originAlong, originLayout, originSteps, worldZ } from './origin'
import { finishPaint, paintFinish } from './paint'
import { CarPhysics, type Input, type Telemetry } from './physics'
import { Pilot } from './pilot'
import { Precipitation } from './precipitation'
import { ProgramKeeper } from './program-keeper'
import { bulky, carFrame, heft, reactionLayout } from './reactions'
import { ReflectionProbe } from './reflection-probe'
import type { RivalCar } from './rival'
import { roadCoordinates, roadLayout } from './road'
import { RoadClosure } from './road-closure'
import { SeatedDriver } from './seated'
import { storage } from './settings'
import { fitShadowsToSurfaces } from './shadow-filter'
import { SimulationClock } from './simulation-clock'
import { ScenicSky } from './sky'
import { HorizonTracer, horizonOpening, skyCover, skyline, skyVisibility } from './skyline'
import { snowPack } from './snow'
import { SoftwareAntialias } from './software-antialias'
import { specimens } from './specimens'
import { keepBumpsFinite } from './steady-bump'
import { Terrain } from './terrain'
import { Traffic } from './traffic'
import type { TrafficVoice } from './traffic-sound'
import { cockpitLooks } from './trim'
import { allTrimTextures } from './trim-textures'
import { impression, SkidMarks } from './tyre-trail'
import type { UltraPipeline } from './ultra'
import { Wake, wakeDensity, wakeStrength } from './wake'
import { Water } from './water'
import { restyles } from './wheel-styling'
import { Workshop } from './workshop'
import {
  type AssistanceMode,
  angleDifference,
  clamp,
  damp,
  defaults,
  type Settings,
  World,
} from './world'

const paintBudget = 30
const retireDelay = 90
const compileGrace = 1.5

function texturesIn(root: THREE.Object3D, visibleOnly = false) {
  const textures = new Set<THREE.Texture>()
  const collect = (value: unknown) => {
    if (value instanceof THREE.Texture && !value.isRenderTargetTexture) textures.add(value)
  }
  const collectTextures = (object: THREE.Object3D) => {
    if (!(object instanceof THREE.Mesh)) return
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) collect(value)
      if (material instanceof THREE.ShaderMaterial)
        for (const uniform of Object.values(material.uniforms)) collect(uniform.value)
    }
  }
  if (visibleOnly) root.traverseVisible(collectTextures)
  else root.traverse(collectTextures)
  return textures
}

export const garageFraming = {
  narrow: 640,
  side: 190,
  busy: 0,
  lift: 0.22,
  low: 0.06,
  handover: 2,
}
export const garageLight = { fill: 9, spot: 5, height: 4.4, across: 15.4, along: 3.2 }
export const lightingPace = { step: 0.5, reflection: 6 }
export const stormFlash = { shortest: 5, longest: 14, strength: 9, decay: 7 }

export interface DriveState extends Telemetry {
  assistance: AssistanceMode
  paused: boolean
  fps: number
  controller: ControllerStatus
  mouseSteering: number
  roadDistance: number
  roadBearing: number
  photo: boolean
  found: number
  garageNear: boolean
  garage: GarageStatus
  grime: number
}
const quietRoad: readonly TrafficVoice[] = []

export class RoadEngine {
  renderer: THREE.WebGLRenderer
  antialiasing: SoftwareAntialias | null
  cinema: CinematicPipeline | null = null
  ultra: UltraPipeline | null = null
  mirror: ReflectionProbe | null = null
  mirrored = false
  ultraKit: typeof import('./ultra') | null = null
  ultraPending: Promise<void> | null = null
  ultraLate = false
  governor = new FrameGovernor()
  gpuClock: GpuClock | null = null
  strainGauge = new StrainGauge()
  softwareGauge = new SoftwareGauge()
  handover = new SteeringHandover()
  pilot = new Pilot((Math.random() * 2 ** 31) | 0)
  private towed = 0
  redraw = false
  framePace = 1 / 60
  frameJitter = 0
  dayClock = 0
  lifeClock = 0
  life: Life | null = null
  cast: Cast | null = null
  traffic: Traffic | null = null
  racing = false
  gridHold = false
  rivals = new Map<string, RivalCar>()
  onFrame?: (dt: number, simulated: number) => void
  contact = contactShadow()
  seated = new SeatedDriver()
  wheelShade = tyreShadow(4)
  groundShare = 1
  groundField = new THREE.Color()
  groundLevel = 1
  wheelMatrix = new THREE.Matrix4()
  effects: RoadEffects | null = null
  lamps: Lamps
  lampLevel = 0
  beamHaze = 0
  rainfall = 0
  skids = new SkidMarks()
  discGlow = new DiscGlow()
  calipers = new Calipers()
  wake: Wake | null = null
  debris = new FenceDebris()
  horizon = new HorizonTracer()
  skyOpen = 1
  private skyWatch = Number.POSITIVE_INFINITY
  private canopyOver = 0
  wetRoad = false
  private travel = new THREE.Vector3()
  private skyTone = new THREE.Color()
  private lampFront = new THREE.Vector3()
  private lampBack = new THREE.Vector3()
  private lampSpread = 0
  photo = false
  onProgress?: (fraction: number, stage: 'stone' | 'hills' | 'light') => void
  software = false
  renderScale = 0
  carriedScale = 0
  retired: UltraPipeline | null = null
  retiredFrames = 0
  compiling: Promise<unknown> | null = null
  onDiscover?: (kind: LandmarkKind, found: number) => void
  onQuality?: (quality: Settings['quality']) => void
  onClosure?: () => void
  closureTold = false
  lightingAt = 0
  reflectionAt = Number.NEGATIVE_INFINITY
  dark = false
  lightning = { next: 6, flash: 0, base: 0 }
  cinemaBlocked = false
  private skyDensity = 0
  budgetReadout = {
    quality: 'high',
    target: governorPlan.frame * 1000,
    median: 0,
    tail: 0,
    scale: 1,
    relief: 0,
    gpu: 0,
  }
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(68, 1, 0.1, 3600)
  settings: Settings
  world: World
  physics: CarPhysics
  frontier = new Frontier()
  closure: RoadClosure
  minimap: Minimap
  water: Water
  terrain: Terrain
  car: VehicleModel
  incoming: VehicleModel | null = null
  audio = new DriveAudio()
  atmosphere: Atmosphere
  precipitation: Precipitation
  sun = new THREE.DirectionalLight('#fff3d5', 2.5)
  ambient = new THREE.HemisphereLight('#dae9ec', '#9ba47c', 1.9)
  headlights: THREE.SpotLight[] = []
  spill = new THREE.SpotLight('#ffe6c2', 0, 60, 0.4, 1, 0)
  tailGlow = [new THREE.PointLight('#ff2812', 0, 5, 2), new THREE.PointLight('#ff2812', 0, 5, 2)]
  sky: ScenicSky
  frame = 0
  arrival = vehicleArrival.duration
  sunHeight = 110
  started = false
  paused = false
  idle = 0
  assistance: AssistanceMode = 'off'
  controlsBlocked = false
  keys = new Set<string>()
  touch: Input = { ...neutralInput }
  controller = new GamepadControls()
  controllerInput: Input = { ...neutralInput }
  controllerLook: ControllerLook = { x: 0, y: 0, zoom: 0 }
  controllerStatus: ControllerStatus = 'none'
  mouse = new MouseControls()
  lookPointer: number | null = null
  lookButton = 0
  lastTime = 0
  simulation = new SimulationClock()
  held = { x: 0, y: 0, s: 0, yaw: 0, pitch: 0, roll: 0 }
  shown: CarPhysics | null = null
  driver = { x: 0, y: 0, s: 0, yaw: 0, speed: 0, halfWidth: 1, front: 2, rear: 2 }
  trafficDriver = { x: 0, s: 0, yaw: 0, speed: 0, halfWidth: 1, front: 2, rear: 2 }
  lifeAlarm = -10
  shiftQueue = 0
  neutral = false
  lastPace = 0
  workshop: Workshop
  private readonly limited = limitedHardware()
  bikeLooks: ReturnType<typeof bikeLooks> | null = null
  keeper: ProgramKeeper
  prefetch: GaragePrefetch<GarageStep> | null = null
  prefetchOpen = false
  private prefetchShown = -1
  private prefetchLook = ''
  private inputSteady = 0
  private inputHeld = ''
  cockpitLooks: ReturnType<typeof cockpitLooks> | null = null
  bayLit = false
  bayFill = new THREE.PointLight('#fff1dc', 0, 26, 1.1)
  handLook = new THREE.Vector3()
  handEye = new THREE.Vector3()
  mirrorCentre = new THREE.Vector3()
  chaseEye = new THREE.Vector3()
  blendLook = new THREE.Vector3()
  blendTurn = new THREE.Quaternion()
  chaseTurn = new THREE.Quaternion()
  departing = 1
  garageFov = 0
  garageCuts = 0
  viewShift = { x: 0, y: 0 }
  sunReach = new THREE.Vector3()
  sunToward = new THREE.Vector3()
  sunAcross = new THREE.Vector3()
  sunUpward = new THREE.Vector3()
  lastTelemetry = 0
  view = new DrivingCamera(this.camera)
  hood = new HoodGauge()
  disposed = false
  crossfade: SceneCrossfade
  rendered = false
  frameRate = 60
  onState?: (state: DriveState) => void
  onError?: () => void
  onAction?: (
    action:
      | 'pause'
      | 'auto'
      | 'camera'
      | 'help'
      | 'autoMode'
      | 'cruiseUp'
      | 'cruiseDown'
      | 'mouse'
      | 'mute'
      | 'journeyNext'
      | 'journeyPrevious'
      | 'vehicleNext'
      | 'vehiclePrevious'
      | 'photo'
      | 'garage'
      | 'garageLeave'
      | 'garageSkip',
  ) => void
  resize = () => {
    this.redraw = true
    this.viewShift.x = this.viewShift.y = -1
    const width = Math.max(1, window.innerWidth)
    const height = Math.max(1, window.innerHeight)
    const ratio = this.pixelRatio(graphicsBudget(this.renderer, this.settings.quality))
    this.renderer.setDrawingBufferSize(width, height, ratio)
    this.canvas.style.width = `${width}px`
    this.canvas.style.height = `${height}px`
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }
  keyDown = (event: KeyboardEvent) => {
    if (!this.rendered) return
    if (this.workshop.session.active) {
      if (this.controlsBlocked && event.code !== 'Escape') return
      if (['Escape', 'KeyO'].includes(event.code) && !event.repeat) {
        event.preventDefault()
        this.onAction?.('garageLeave')
      }
      if (['Space', 'Enter'].includes(event.code) && this.workshop.session.busy) {
        if (event.target instanceof HTMLElement && event.target.closest('.garage-skip')) return
        event.preventDefault()
        if (!event.repeat) this.onAction?.('garageSkip')
      }
      return
    }
    if (this.photo) {
      if (['Escape', 'KeyT'].includes(event.code)) this.onAction?.('photo')
      if (['Enter', 'Space'].includes(event.code)) this.screenshot()
      if (['Escape', 'Space', 'Enter'].includes(event.code)) event.preventDefault()
      return
    }
    if (this.controlsBlocked || document.querySelector('dialog[open]')) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (
      event.target instanceof HTMLElement &&
      ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)
    )
      return
    if (event.target instanceof HTMLButtonElement && ['Space', 'Enter'].includes(event.code)) {
      const handbrake =
        event.code === 'Space' &&
        this.started &&
        !event.target.closest('.settings-panel, dialog, .touch-controls')
      if (!handbrake) return
      event.target.blur()
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Escape'].includes(event.code))
      event.preventDefault()
    if (event.repeat) return
    this.keys.add(event.code)
    if (!this.started && ['KeyW', 'ArrowUp'].includes(event.code)) this.start()
    if (['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'].includes(event.code)) this.manualOverride('speed')
    if (['ShiftLeft', 'ShiftRight'].includes(event.code) && this.manualInput().throttle > 0)
      this.manualOverride('speed')
    if (['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'].includes(event.code))
      this.manualOverride('steer')
    if (event.code === 'Space') this.manualOverride('all')
    if (event.code === 'KeyF') this.onAction?.('auto')
    if (event.code === 'KeyG') this.onAction?.('autoMode')
    if (event.code === 'KeyM') this.onAction?.('mute')
    if (event.code === 'KeyU') this.onAction?.('mouse')
    if (event.code === 'KeyZ') this.toggleNeutral()
    if (event.code === 'KeyQ' && !this.shiftBy(-1)) this.onAction?.('journeyPrevious')
    if (event.code === 'KeyE' && !this.shiftBy(1)) this.onAction?.('journeyNext')
    if (event.code === 'KeyV') this.onAction?.(event.shiftKey ? 'vehiclePrevious' : 'vehicleNext')
    if (['Equal', 'NumpadAdd'].includes(event.code)) this.onAction?.('cruiseUp')
    if (['Minus', 'NumpadSubtract'].includes(event.code)) this.onAction?.('cruiseDown')
    if (event.code === 'KeyP' || event.code === 'Escape') this.onAction?.('pause')
    if (event.code === 'KeyC') this.onAction?.('camera')
    if (event.code === 'KeyH') this.onAction?.('help')
    if (event.code === 'KeyR') this.reset()
    if (event.code === 'KeyT' && this.started) this.onAction?.('photo')
    if (event.code === 'KeyO' && this.started) this.onAction?.('garage')
    if (event.code === 'KeyB') this.audio.hornHeld = this.started
    if (event.code === 'KeyX') this.view.rear = this.started
  }
  keyUp = (event: KeyboardEvent) => {
    this.keys.delete(event.code)
    if (event.code === 'KeyB') this.audio.hornHeld = false
    if (event.code === 'KeyX') this.view.rear = false
  }
  blur = () => {
    this.keys.clear()
    this.touch = { ...neutralInput }
    this.controllerInput = { ...neutralInput }
    this.controllerLook = { x: 0, y: 0, zoom: 0 }
    this.physics.boosting = false
    this.audio.hornHeld = false
    this.view.rear = false
    this.controller.suspend()
    this.mouse.reset()
    this.physics.steeringControl.releaseInput()
    this.cancelLook()
  }
  rest() {
    this.idle = 0
    if (this.racing) return
    if (this.started && !this.paused && !this.photo) this.setPaused(true)
  }
  leave = () => {
    this.blur()
    this.rest()
  }
  visibility = () => {
    this.lastTime = 0
    this.simulation.reset()
    if (document.hidden) this.leave()
  }
  pointerMove = (event: PointerEvent) => {
    if (this.controlsBlocked || this.paused) return
    if (this.settings.mouseEnabled && event.pointerType === 'mouse') {
      this.mouse.setButtons(event.buttons)
      if (this.lookPointer === null && (event.buttons & 4) !== 0) this.beginLook(event, 4)
    }
    if (this.lookPointer === event.pointerId) {
      if (event.pointerType === 'mouse' && (event.buttons & this.lookButton) === 0) {
        this.cancelLook()
        return
      }
      const area = this.canvas.getBoundingClientRect()
      this.view.moveDrag(event.pointerId, event.clientX, event.clientY, area.width, area.height)
      event.preventDefault()
      return
    }
    if (
      !this.settings.mouseEnabled ||
      this.controlsBlocked ||
      this.paused ||
      event.pointerType !== 'mouse'
    )
      return
    const area = this.canvas.getBoundingClientRect()
    if (this.mouse.move(event.clientX - area.left, area.width, this.settings.mouseSensitivity))
      this.manualOverride('steer')
  }
  pointerDown = (event: PointerEvent) => {
    if (this.controlsBlocked || this.paused || !this.rendered) return
    if (
      this.started &&
      (event.pointerType !== 'mouse' ||
        event.button === 1 ||
        (!this.settings.mouseEnabled && [0, 2].includes(event.button))) &&
      this.beginLook(event, event.button === 1 ? 4 : event.button === 2 ? 2 : 1)
    ) {
      event.preventDefault()
      return
    }
    if (
      !this.settings.mouseEnabled ||
      this.controlsBlocked ||
      this.paused ||
      event.pointerType !== 'mouse' ||
      ![0, 2].includes(event.button)
    )
      return
    this.pointerMove(event)
    this.mouse.setButtons(event.buttons)
    this.canvas.setPointerCapture(event.pointerId)
    if (!this.started) this.start()
    this.manualOverride('speed')
    event.preventDefault()
  }
  pointerUp = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') this.mouse.setButtons(event.buttons)
    if (this.lookPointer === event.pointerId) this.cancelLook()
  }
  beginLook = (event: PointerEvent, button: number) => {
    if (
      !this.started ||
      !this.view.beginDrag(event.pointerId, event.clientX, event.clientY, this.settings.camera)
    )
      return false
    this.lookPointer = event.pointerId
    this.lookButton = button
    this.canvas.setPointerCapture(event.pointerId)
    return true
  }
  cancelLook = () => {
    const pointer = this.lookPointer
    this.lookPointer = null
    this.lookButton = 0
    this.view.cancelDrag()
    if (pointer !== null && !this.mouse.buttons && this.canvas.hasPointerCapture(pointer))
      this.canvas.releasePointerCapture(pointer)
  }
  pointerCancel = () => {
    this.mouse.reset()
    this.cancelLook()
  }
  pointerLeave = () => {
    if (!this.mouse.buttons) this.mouse.reset()
  }
  contextMenu = (event: Event) => {
    if (this.started && !this.controlsBlocked) event.preventDefault()
  }
  cameraWheel = (event: WheelEvent) => {
    if (!this.started || this.controlsBlocked || this.paused) return
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.canvas.clientHeight : 1
    if (this.view.scroll(event.deltaY * scale, this.settings.camera)) event.preventDefault()
  }
  cameraCenter = () => {
    if (this.started && !this.controlsBlocked && !this.settings.mouseEnabled) this.view.center()
  }
  constructor(
    public canvas: HTMLCanvasElement,
    settings: Settings = defaults,
    vault: Storage | null = storage(),
  ) {
    this.settings = { ...settings }
    this.world = new World(this.settings)
    this.physics = new CarPhysics(this.world)
    if (this.physics.drivingOffset) this.physics.reset(this.physics.s, this.physics.drivingOffset)
    this.physics.wall = this.frontier.restart(this.physics.s)
    this.closure = new RoadClosure(this.world)
    this.scene.add(this.closure.group)
    this.minimap = new Minimap(this.world)
    this.crossfade = new SceneCrossfade(canvas)
    fitShadowsToSurfaces()
    keepBumpsFinite()
    developOnFilm()
    scatterAir()
    this.renderer = createGraphicsRenderer(canvas)
    const budget = graphicsBudget(this.renderer, this.settings.quality)
    textureDetail.anisotropy = budget.anisotropy
    this.antialiasing = budget.software ? new SoftwareAntialias() : null
    this.software = budget.software
    withholdBodies(budget.software)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.CustomToneMapping
    this.renderer.toneMappingExposure = 1.1
    this.scene.fog = new THREE.FogExp2('#d3ddd2', 0.00095)
    this.scene.add(this.ambient, this.sun, this.sun.target)
    this.sun.castShadow = true
    this.sun.shadow.camera.near = 1
    this.sun.shadow.camera.far = 350
    this.configureShadows(budget)
    this.sky = new ScenicSky(budget.software)
    this.scene.add(this.sky)
    this.water = new Water(this.scene, (x, s) => this.world.height(x, s))
    this.terrain = new Terrain(this.scene, this.world, budget.detail, budget.software, this.limited)
    this.terrain.wallAt = () => this.physics.wall
    if (!budget.software) {
      this.life = new Life(this.world)
      this.cast = new Cast()
      this.life.stage = this.cast
      const canopy = this.terrain
      this.life.shadeAt = (x, s) => canopy.shadeAt(x, s)
      this.scene.add(this.life.group, this.cast.group)
      this.traffic = new Traffic(this.world)
      this.scene.add(this.traffic.group)
    }
    const terrain = this.terrain
    const life = this.life
    const traffic = this.traffic
    const garages = () => this.workshop?.sites
    if (life)
      life.solids = function* (s, x) {
        yield* terrain.trunksNear(s, x)
        if (traffic) yield* traffic.parkedNear(s)
      }
    this.physics.trunks = function* (s, x) {
      yield* terrain.trunksNear(s, x)
      const sites = garages()
      if (sites) yield* sites.trunksNear(s)
      if (life) yield* life.obstacles(s)
      if (traffic) yield* traffic.parkedNear(s)
    }
    this.physics.fences = (s, out, reach) => terrain.fencesNear(s, out, reach)
    if (traffic) {
      this.physics.leader = () => traffic.leaderFor(this.physics, bodyFootprint(this.settings))
      this.physics.traffic = () => traffic.nearby()
    }
    this.atmosphere = new Atmosphere(this.renderer, budget.software)
    this.precipitation = new Precipitation(this.scene, budget.software)
    this.workshop = new Workshop(
      this.scene,
      this.world,
      this.physics,
      this.audio,
      () => this.car,
      () => this.settings,
      vault,
    )
    if (!this.limited || budget.software) {
      this.bikeLooks = bikeLooks(this.workshop.grime)
      this.cockpitLooks = cockpitLooks(this.workshop.grime)
    }
    this.keeper = new ProgramKeeper(this.renderer.properties)
    this.car = createVehicleModel(this.settings, budget.software)
    this.workshop.outfit(this.car)
    const noise = this.terrain.grassMaterial.fieldUniforms.fieldNoiseMap
    this.lamps = new Lamps()
    const dressed = () => {
      this.workshop.dressed(this.car)
      this.shadeUnderside(this.car)
      this.configureHeadlights()
      this.applyLighting()
    }
    if (budget.software || !dressVehicle(this.car, this.settings, dressed, this.bodyMissing))
      this.workshop.dressed(this.car)
    finishPaint(this.car.body, this.settings.color)
    this.shadeUnderside(this.car)
    this.contact.add(this.wheelShade)
    this.scene.add(this.car.group, this.contact, this.bayFill, this.debris.mesh)
    this.canvas.dataset.vehicleShown = this.settings.vehicle
    this.canvas.dataset.bodyShown = bodyFor(this.settings)?.id ?? ''
    if (!budget.software) {
      this.wake = new Wake(noise)
      this.effects = new RoadEffects(noise)
      this.scene.add(this.effects.particles.mesh, this.skids.mesh, this.wake.group)
    }
    this.configureHeadlights()
    this.applyLighting()
    this.configureCinema(budget)
    this.resize()
    window.addEventListener('resize', this.resize)
    window.addEventListener('keydown', this.keyDown)
    window.addEventListener('keyup', this.keyUp)
    window.addEventListener('blur', this.leave)
    document.addEventListener('visibilitychange', this.visibility)
    canvas.addEventListener('pointermove', this.pointerMove)
    canvas.addEventListener('pointerdown', this.pointerDown)
    canvas.addEventListener('pointerup', this.pointerUp)
    canvas.addEventListener('pointercancel', this.pointerCancel)
    canvas.addEventListener('pointerleave', this.pointerLeave)
    canvas.addEventListener('contextmenu', this.contextMenu)
    canvas.addEventListener('wheel', this.cameraWheel, { passive: false })
    canvas.addEventListener('dblclick', this.cameraCenter)
    canvas.addEventListener('lostpointercapture', this.pointerCancel)
    void this.prepare().catch(() => {
      if (!this.disposed) this.onError?.()
    })
  }
  async prepare() {
    this.canvas.style.visibility = 'hidden'
    this.onProgress?.(0.04, 'stone')
    await Promise.resolve()
    if (this.disposed) return
    const p = this.physics
    this.follow(p.s)
    await Promise.all([
      this.terrain.grassMaterial.rock.ready,
      this.terrain.boulders?.ready,
      this.terrain.foliage.ready,
      this.paint(),
    ])
    if (this.disposed) return
    this.terrain.update(p.s, 0, p.s, p.x)
    this.car.group.position.set(p.x, p.y, -p.s)
    this.camera.position.set(p.x, p.y + 5, -p.s + 12)
    this.camera.lookAt(p.x, p.y + 1, -p.s)
    this.sky.position.copy(this.camera.position)
    this.water.update(p.x, p.s, 0)
    this.precipitation.update(this.camera, this.canvas.height, 0, this.travel)
    this.sun.position.set(p.x + sunOffset.x, p.y + this.sunHeight, -p.s + sunOffset.z)
    this.sun.target.position.set(p.x, p.y, -p.s - 15)
    this.precipitation.rain.visible = this.precipitation.snow.visible = true
    const pipeline = this.ultra ?? this.cinema
    if (pipeline) {
      pipeline.resize()
      this.renderer.setRenderTarget(pipeline.scene)
    }
    this.onProgress?.(0.9, 'light')
    const warming = specimens([
      ...this.terrain.specimens(),
      ...(this.terrain.boulders?.specimens() ?? []),
    ])
    warming.group.position.set(p.x, p.y, -p.s)
    this.scene.add(warming.group)
    await this.renderer.compileAsync(this.scene, this.camera)
    this.renderer.setRenderTarget(null)
    await this.settleGraphics()
    if (this.disposed) return warming.dispose()
    this.onProgress?.(1, 'light')
    if (!this.software) this.drawScene()
    warming.dispose()
    if (!this.software) this.renderer.getContext().finish()
    if (this.ultra) this.judgeUltra()
    else this.ultraLate = this.ultraPending !== null
    this.precipitation.setAppearance(this.settings, atmosphereProfile(this.settings, this.dayClock))
    this.strainGauge.hold()
    this.governor.hold()
    if (this.disposed) return
    this.frame = requestAnimationFrame(this.render)
    this.warmBikes()
    this.warmCabins()
    this.startPrefetch()
  }
  judgeUltra() {
    this.cinema?.warm()
    if (this.probe() > ultraReach.probe) this.easeQuality('high')
  }
  compileAside(group: THREE.Object3D, plain = false) {
    const target = this.renderer.getRenderTarget()
    const pipeline = plain ? null : (this.ultra ?? this.cinema)
    this.renderer.setRenderTarget(pipeline ? pipeline.scene : null)
    const compiled = this.renderer.compileAsync(group, this.camera, this.scene)
    this.renderer.setRenderTarget(target)
    return compiled
  }
  warmBikes() {
    if (!this.bikeLooks) return
    const warming = specimens(this.bikeLooks.specimens())
    void this.compileAside(warming.group)
      .then(() => (this.lowered() ? this.compileAside(warming.group, true) : undefined))
      .finally(() => warming.dispose())
  }
  warmCabins() {
    const warming = specimens([
      ...(this.limited && !this.software ? [] : this.workshop.specimens()),
      ...(this.cockpitLooks?.specimens() ?? []),
    ])
    void this.compileAside(warming.group)
      .then(() => idle())
      .then(() => {
        if (this.disposed) return
        for (const texture of texturesIn(warming.group)) this.renderer.initTexture(texture)
        if (this.cockpitLooks)
          for (const texture of allTrimTextures()) this.renderer.initTexture(texture)
      })
      .finally(() => warming.dispose())
  }
  lowered() {
    return !this.disposed && this.settings.quality !== 'low' && (this.ultra ?? this.cinema) !== null
  }
  openPrefetch() {
    this.prefetchOpen = true
  }
  lookKey() {
    const pipeline = this.ultra
      ? 'ultra'
      : this.cinema
        ? this.cinemaBlocked
          ? 'bare'
          : 'cinema'
        : 'plain'
    return `${this.settings.quality}|${pipeline}`
  }
  startPrefetch() {
    this.prefetch?.stop()
    this.prefetch = null
    this.prefetchLook = this.lookKey()
    delete this.canvas.dataset.garagePrefetch
    if (this.software || this.limited || this.settings.quality === 'low' || savingData()) return
    this.prefetchShown = -1
    this.prefetch = new GaragePrefetch(garagePlan(this.settings, carPictureIds()), (step) =>
      step.kind === 'picture' ? this.warmPicture(step.picture) : this.warmVehicle(step.choice),
    )
  }
  async warmPicture(id: string) {
    const picture = carPicture(id)
    if (!picture) return true
    if (!(await stored(picture.base)) || !(await stored(picture.mask))) return false
    await warmCarPicture(id)
    return true
  }
  async warmVehicle(choice: GarageChoice) {
    const settings = { ...this.settings, ...choice }
    if (this.disposed || choiceKey(settings) === choiceKey(this.settings)) return
    if (settings.engineCar && !bodyFor(settings)) return
    const url =
      settings.vehicle === 'motorcycle' ? bikeUrl(settings.bike) : coachworkFor(settings)?.url
    if (url && !(await stored(url))) return false
    await this.steadyHands()
    if (this.disposed) return
    const model = createVehicleModel(settings)
    try {
      this.workshop.outfit(model)
      const dressed = await new Promise<boolean>((resolve) => {
        if (
          !dressVehicle(
            model,
            settings,
            () => resolve(true),
            () => resolve(false),
          )
        )
          resolve(true)
      })
      if (!dressed || this.disposed) return
      await this.steadyHands()
      if (this.disposed) return
      this.workshop.finish(model, settings)
      this.reflect(model.group, this.scene.environment)
      const exhaust = specimens(
        settings.vehicle === 'supercar' ? this.workshop.exhaustSpecimens() : [],
      )
      model.group.add(exhaust.group)
      try {
        await this.compileAside(model.group)
        if (this.lowered()) {
          this.reflect(model.group, this.scene.environment, null)
          await this.compileAside(model.group, true)
        }
      } finally {
        exhaust.dispose()
      }
      if (!this.disposed) this.keeper.hold(model.group)
    } finally {
      model.dispose()
    }
  }
  async steadyHands() {
    do await idle()
    while (!this.disposed && this.inputSteady < garagePace.steady)
  }
  bodyMissing = (body: CarBody) => {
    retireBody(body.id)
    this.swapVehicle()
  }
  settleGraphics() {
    const textures = texturesIn(this.scene, this.limited && !this.software)
    const steps = [
      ...(this.renderer.info.programs ?? []).map((program) => () => program.getUniforms()),
      ...[...textures].map((texture) => () => this.renderer.initTexture(texture)),
    ]
    return new Promise<void>((resolve) => {
      const channel = new MessageChannel()
      const settle = () => {
        const deadline = performance.now() + paintBudget
        while (steps.length && performance.now() < deadline) steps.shift()?.()
        if (steps.length && !this.disposed) return channel.port2.postMessage(null)
        channel.port1.close()
        resolve()
      }
      channel.port1.onmessage = settle
      settle()
    })
  }
  paint() {
    return new Promise<void>((resolve) => {
      const channel = new MessageChannel()
      const stroke = () => {
        if (this.disposed) {
          channel.port1.close()
          return resolve()
        }
        const painted = this.software
          ? 1
          : this.terrain.prime(this.physics.s, paintBudget, this.physics.x)
        this.onProgress?.(0.1 + painted * 0.78, 'hills')
        if (painted < 1) return channel.port2.postMessage(null)
        channel.port1.close()
        resolve()
      }
      channel.port1.onmessage = stroke
      stroke()
    })
  }
  start(assistance: AssistanceMode = 'off') {
    this.started = true
    this.assistance = assistance
    this.pilot.reset()
    this.paused = false
    this.governor.hold()
    this.audio.start(this.settings.volume)
    this.physics.distance = 0
    if (assistance === 'off' || assistance === 'steer') this.physics.speed = 0
    this.emitState()
  }
  setAssistance(mode: AssistanceMode) {
    if (!this.started && mode !== 'off') this.start(mode)
    else {
      if (steers(this.assistance) && !steers(mode)) this.handover.begin()
      else if (steers(mode)) this.handover.cancel()
      if (mode !== this.assistance) this.pilot.reset()
      this.assistance = mode
      this.emitState()
    }
  }
  manualOverride(axis: 'steer' | 'speed' | 'all') {
    const next = releaseAssistance(this.assistance, axis)
    if (next !== this.assistance) this.setAssistance(next)
  }
  setPaused(paused: boolean) {
    if (!this.started) return
    if (this.paused && !paused) this.strainGauge.hold()
    this.paused = paused
    this.blur()
    this.emitState()
  }
  setControlsBlocked(blocked: boolean) {
    this.redraw = true
    this.controlsBlocked = blocked
    if (blocked) this.blur()
  }
  setTouch(key: 'throttle' | 'brake' | 'steer' | 'boost', value: number) {
    if (this.controlsBlocked) return
    if (key === 'boost') this.touch.boost = value > 0
    else this.touch[key] = value
    if (key === 'steer') this.touch.steeringSource = value ? 'digital' : null
    if (value && (key !== 'boost' || this.touch.throttle > 0))
      this.manualOverride(key === 'steer' ? 'steer' : 'speed')
  }
  emitState() {
    if (!this.rendered) return
    const found = this.minimap.found
    const { x, s } = this.physics
    const guide = roadGuide(this.world, this.physics)
    if (this.started)
      for (const landmark of landmarksBetween(
        this.world,
        s - landmarkLayout.found,
        s + landmarkLayout.found,
      )) {
        if (found.has(landmark.id)) continue
        if (Math.hypot(landmark.x - x, landmark.s - s) > landmarkLayout.found) continue
        found.add(landmark.id)
        this.onDiscover?.(landmark.kind, found.size)
      }
    this.onState?.({
      ...this.physics.telemetry(),
      roadDistance: guide.distance,
      roadBearing: guide.angle,
      photo: this.photo,
      found: found.size,
      assistance: this.assistance,
      paused: this.paused,
      fps: this.frameRate,
      controller: this.controllerStatus,
      mouseSteering: this.mouse.steer,
      garageNear: this.started && this.workshop.near,
      garage: this.workshop.session.status(),
      grime: this.workshop.grimeLevel,
    })
  }
  setPhoto(photo: boolean) {
    if (!this.started || this.paused) return
    this.photo = photo
    this.blur()
    this.emitState()
  }
  follow(s: number) {
    if (this.workshop.session.active) return
    const origin = nextOrigin(originAlong(), s)
    const shift = origin - originAlong()
    if (!shift) return
    originSteps.value = origin / originLayout.step
    this.scene.position.z = origin
    this.scene.updateMatrix()
    this.scene.matrixWorld.copy(this.scene.matrix)
    this.effects?.particles.rebase(shift)
    this.skids.rebase(shift)
  }
  travelTo(s: number) {
    this.physics.reset(s, this.physics.drivingOffset)
    this.physics.wall = this.frontier.restart(s)
    this.view.center()
    this.view.snap()
  }
  enterGarage() {
    if (!this.started || this.paused || this.photo) return false
    this.camera.getWorldDirection(this.handLook).multiplyScalar(12).add(this.camera.position)
    const entered = this.workshop.enter(this.camera.position, this.handLook)
    if (entered) {
      this.blur()
      this.emitState()
    }
    return entered
  }
  garageJob(job: GarageJob) {
    const chosen = this.workshop.choose(job)
    this.emitState()
    return chosen
  }
  leaveGarage() {
    const leaving = this.workshop.leave()
    this.emitState()
    return leaving
  }
  skipGarage() {
    const skipped = this.workshop.skip()
    this.emitState()
    return skipped
  }
  frameAround(garaged: boolean, dt = 0) {
    const width = window.innerWidth
    const height = window.innerHeight
    const wide = width > garageFraming.narrow
    const open =
      garaged && this.workshop.session.phase === 'ready' && !this.workshop.session.status().settling
    const aside = garaged ? (wide ? (open ? garageFraming.side : garageFraming.busy) : 0) : 0
    const above = garaged && !wide ? height * (open ? garageFraming.lift : garageFraming.low) : 0
    const first = this.viewShift.x < 0
    const shift = first || dt <= 0 ? aside : damp(this.viewShift.x, aside, 3, dt)
    const lift = first || dt <= 0 ? above : damp(this.viewShift.y, above, 3, dt)
    const settled = Math.abs(shift - aside) < 0.5 && Math.abs(lift - above) < 0.5
    const nextX = settled ? aside : shift
    const nextY = settled ? above : lift
    if (nextX === this.viewShift.x && nextY === this.viewShift.y) return
    this.viewShift.x = nextX
    this.viewShift.y = nextY
    if (nextX || nextY) this.camera.setViewOffset(width, height, nextX, nextY, width, height)
    else this.camera.clearViewOffset()
  }
  lightBay(level: number) {
    const inside = level > 0.01
    this.bayFill.intensity = garageLight.fill * level
    if (inside) {
      const site = this.workshop.session.site
      if (site) {
        this.bayFill.position.set(
          this.workshop.session.garage?.side === -1 ? -garageLight.across : garageLight.across,
          garageLight.height,
          garageLight.along,
        )
        site.localToWorld(this.bayFill.position)
        this.bayFill.position.z -= originAlong()
      }
      this.spill.position.set(0, 3.4, 0.4)
      this.spill.target.position.set(0, 0, 0)
      this.spill.angle = 1.05
      this.spill.penumbra = 0.8
      this.spill.distance = 9
      this.spill.intensity = garageLight.spot * level
      const technician = this.workshop.session.crew.find((member) => member.tool === 'lamp')
      if (technician?.ready) {
        technician.toolTip(this.spill.position)
        this.car.group.worldToLocal(this.spill.position)
        this.spill.target.position.set(0, 0.14, (this.workshop.outlets[0]?.[2] ?? 2.17) - 0.52)
        this.spill.angle = 0.88
        this.spill.intensity = 1.8 * level
      }
    }
    if (inside === this.bayLit) return
    this.bayLit = inside
    if (!inside) {
      this.spill.angle = 0.4
      this.spill.penumbra = 1
      this.spill.distance = 60
      this.configureHeadlights()
    }
  }
  reset() {
    if (this.workshop.session.active) return
    this.neutral = false
    this.handover.cancel()
    this.mouse.reset()
    this.physics.reset(this.physics.s, this.physics.drivingOffset)
    this.view.center()
    this.view.snap()
  }
  setSettings(settings: Settings) {
    const budget = graphicsBudget(this.renderer, settings.quality)
    const roadChange =
      settings.landscape !== this.settings.landscape ||
      settings.seed !== this.settings.seed ||
      settings.roadMode !== this.settings.roadMode ||
      settings.roadWidth !== this.settings.roadWidth
    const refresh =
      roadChange ||
      settings.season !== this.settings.season ||
      settings.rocks !== this.settings.rocks
    const vehicleChange =
      settings.vehicle !== this.settings.vehicle ||
      settings.rightHandDrive !== this.settings.rightHandDrive ||
      bodyFor(settings) !== bodyFor(this.settings) ||
      (settings.vehicle === 'supercar' && settings.supercarModel !== this.settings.supercarModel) ||
      (settings.vehicle === 'motorcycle' && settings.bike !== this.settings.bike)
    const wheelChange =
      settings.wheelStyle !== this.settings.wheelStyle ||
      settings.rimFinish !== this.settings.rimFinish
    const groundChange =
      settings.landscape !== this.settings.landscape || settings.season !== this.settings.season
    const assistanceChange = settings.autodriveMode !== this.settings.autodriveMode
    if (roadChange || vehicleChange || settings.laneCruise !== this.settings.laneCruise)
      this.pilot.reset()
    const mouseChange = settings.mouseEnabled !== this.settings.mouseEnabled
    const cameraChange = settings.camera !== this.settings.camera
    const environmentChange =
      refresh ||
      settings.daylight !== this.settings.daylight ||
      settings.weather !== this.settings.weather
    this.redraw = true
    if (environmentChange && this.rendered) this.crossfade.capture()
    this.strainGauge.hold()
    this.governor.hold()
    if (settings.quality !== this.settings.quality) {
      this.renderScale = this.carriedScale
      this.carriedScale = 0
      this.cinemaBlocked = false
      this.governor.reset()
    }
    if (environmentChange) this.minimap.invalidate()
    this.cast?.expect(castKinds(settings))
    this.settings = { ...settings }
    this.world.settings = this.settings
    if (roadChange || groundChange) this.world.film.reset(this.settings)
    else this.world.film.advance(this.settings, 0)
    if (roadChange) this.minimap.found.clear()
    if (roadChange || groundChange || vehicleChange) {
      this.skids.clear()
      this.terrain.roadSurface.paths.clear()
    }
    if (roadChange) this.workshop.refresh()
    if (groundChange && !vehicleChange) this.workshop.matchVehicle()
    if (roadChange) {
      const speed = this.physics.speed
      this.physics.reset(this.physics.s, this.physics.drivingOffset)
      this.physics.speed = speed
      this.physics.wall = this.frontier.restart(this.physics.s)
      this.closure.invalidate()
      this.view.snap()
    }
    if (mouseChange || cameraChange) {
      this.mouse.reset()
      this.physics.steeringControl.releaseInput()
      this.cancelLook()
    }
    if (refresh || (budget.detail === 'high' && this.terrain.quality === 'low'))
      this.terrain.refresh(this.settings, budget.detail)
    else if (budget.detail !== this.terrain.quality) this.terrain.setDetail(budget.detail)
    if (roadChange) this.water.shore?.reset()
    if (vehicleChange) this.swapVehicle()
    finishPaint((this.incoming ?? this.car).body, settings.color)
    if (wheelChange && !vehicleChange) this.workshop.restyle()
    this.configureCinema(budget)
    this.applyRenderScale(budget)
    this.configureShadows(budget)
    this.applyLighting()
    if (assistanceChange && this.assistance !== 'off') this.setAssistance(settings.autodriveMode)
  }
  swapVehicle() {
    if (this.disposed) return
    const settings = this.settings
    this.incoming?.dispose()
    if (this.workshop.session.active) this.workshop.refresh()
    const next = createVehicleModel(settings, this.software)
    this.workshop.outfit(next)
    this.incoming = next
    const ready = () => {
      if (this.disposed || this.incoming !== next) return
      this.incoming = null
      this.workshop.dressed(next)
      this.mountVehicle(next)
    }
    const dressing = !this.software && dressVehicle(next, settings, ready, this.bodyMissing)
    if (!dressing) ready()
    this.physics.suspension.configure(settings.vehicle, bodyFor(settings))
    this.physics.suspension.reset(this.physics)
    finishPaint(next.body, settings.color)
  }
  pixelRatio(budget: ReturnType<typeof graphicsBudget>) {
    const base = canvasRatio(
      budget.pixelRatio,
      window.innerWidth,
      window.innerHeight,
      this.limited,
      this.renderer.capabilities.maxTextureSize,
    )
    const scales = budget.software ? softwareRelief.scales : cinemaRelief.scales
    return budget.cinematic ? base : base * (scales[this.renderScale] ?? 1)
  }
  applyRenderScale(budget: ReturnType<typeof graphicsBudget>) {
    const ratio = this.pixelRatio(budget)
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio)
    if (this.cinema) this.cinema.scale = cinemaRelief.scales[this.renderScale] ?? 1
  }
  configureCinema(budget: ReturnType<typeof graphicsBudget>) {
    if (budget.cinematic && !this.mirror) this.mirror = new ReflectionProbe()
    if (!budget.cinematic && this.mirror) {
      this.water.reflect(null)
      this.reflect(this.car.group, this.scene.environment, null)
      if (this.incoming) this.reflect(this.incoming.group, this.scene.environment, null)
      this.mirror.dispose()
      this.mirror = null
      this.mirrored = false
    }
    if (budget.ultra && !this.ultra && this.ultraKit) {
      this.ultra = new this.ultraKit.UltraPipeline(this.renderer, this.scene, this.camera)
      this.gpuClock ??= new GpuClock(this.renderer.getContext() as WebGL2RenderingContext)
    }
    if (budget.ultra && !this.ultraKit)
      this.ultraPending ??= import('./ultra')
        .then((kit) => {
          this.ultraKit = kit
          if (this.disposed) return
          const budget = graphicsBudget(this.renderer, this.settings.quality)
          if (this.ultraLate && budget.ultra) this.crossfade.capture()
          this.configureCinema(budget)
          if (!this.ultraLate || !this.ultra) return
          this.ultraLate = false
          this.judgeUltra()
        })
        .catch(() => {})
        .finally(() => {
          this.ultraPending = null
        })
    if (!budget.ultra && this.ultra) {
      this.retired?.dispose()
      this.retired = this.ultra
      this.retiredFrames = retireDelay
      this.ultra = null
    }
    this.ultra?.tune(this.governor.scale, this.governor.relief)
    if (this.ultra) this.cinema?.rest()
    const cinematic = budget.cinematic
    if (cinematic && !this.cinema) this.cinema = new CinematicPipeline(this.renderer)
    if (this.cinema) this.cinema.bare = this.cinemaBlocked
    if (!cinematic && this.cinema) {
      this.cinema.dispose()
      this.cinema = null
    }
    const level = effectsLevel(budget.software, this.settings.quality, budget.ultra)
    this.effects?.setLevel(level)
    this.lamps.setLevel(level)
    const solid = this.sky.material.uniforms.solid
    if (solid) solid.value = this.cinema || this.ultra ? 0 : 1
  }
  probe() {
    const context = this.renderer.getContext()
    let quickest = Number.POSITIVE_INFINITY
    for (let frame = 0; frame < 3; frame++) {
      const before = performance.now()
      this.drawScene()
      context.finish()
      quickest = Math.min(quickest, performance.now() - before)
    }
    return quickest / 1000
  }
  easeQuality(quality: 'high' | 'low', governed = false) {
    if (governed) this.carriedScale = cinemaStepFor(this.governor.scale)
    this.setSettings({ ...this.settings, quality })
    this.onQuality?.(quality)
    this.precompile()
  }
  precompile() {
    if (this.software || this.compiling) return
    const pipeline = this.ultra ?? (this.cinema && !this.cinemaBlocked ? this.cinema : null)
    const previous = this.renderer.getRenderTarget()
    this.renderer.setRenderTarget(pipeline?.scene ?? null)
    const compiled = this.renderer.compileAsync(this.scene, this.camera)
    this.renderer.setRenderTarget(previous)
    const patience = new Promise((done) => setTimeout(done, compileGrace * 1000))
    const compiling = Promise.race([compiled, patience]).catch(() => {})
    this.compiling = compiling
    compiling.then(() => {
      if (this.compiling === compiling) this.compiling = null
    })
  }
  frameBudget() {
    const { governor } = this
    this.budgetReadout.quality = this.ultra ? 'ultra' : this.cinema ? 'high' : 'low'
    this.budgetReadout.median = governor.median * 1000
    this.budgetReadout.tail = governor.tail * 1000
    this.budgetReadout.scale = this.ultra
      ? governor.scale
      : (cinemaRelief.scales[this.renderScale] ?? 1)
    this.budgetReadout.relief = governor.relief
    this.budgetReadout.gpu = governor.load * 1000
    return this.budgetReadout
  }
  configureShadows(budget: ReturnType<typeof graphicsBudget>) {
    const shadow = this.sun.shadow
    const radius = budget.shadowSpan / 2
    if (shadow.camera.right !== radius) {
      shadow.camera.left = shadow.camera.bottom = -radius
      shadow.camera.right = shadow.camera.top = radius
      shadow.camera.updateProjectionMatrix()
    }
    shadow.radius = budget.shadowRadius
    shadow.bias = budget.shadowBias
    shadow.normalBias = budget.shadowNormalBias
    if (shadow.mapSize.x !== budget.shadowSize) {
      shadow.mapSize.set(budget.shadowSize, budget.shadowSize)
      shadow.map?.dispose()
      shadow.map = null
    }
  }
  mountVehicle(next: VehicleModel) {
    this.canvas.dataset.vehicleShown = this.settings.vehicle
    this.canvas.dataset.bodyShown = bodyFor(this.settings)?.id ?? ''
    this.strainGauge.hold()
    this.scene.remove(this.car.group)
    this.seated.detach()
    if (!this.limited || this.software) this.keeper.hold(this.car.group)
    this.car.dispose()
    this.car = next
    this.scene.add(next.group)
    this.shadeUnderside(next)
    this.configureHeadlights()
    this.reflect(next.group, this.scene.environment)
    this.arrival = this.software && this.controlsBlocked ? vehicleArrival.duration : 0
  }
  shadeUnderside(model: VehicleModel) {
    const map = this.contact.material.map
    if (!(map instanceof THREE.DataTexture)) return
    const skip = new Set<THREE.Object3D>(model.wheels.map((spin) => spin.parent ?? spin))
    skip.add(model.firstPerson)
    shapeUnderside(
      map,
      model.group,
      model.exterior ?? model.group,
      skip,
      bodyFootprint(this.settings),
    )
  }
  reflect(
    group: THREE.Object3D,
    environment: THREE.Texture | null,
    live = this.mirror?.ready && this.settings.quality !== 'low' ? this.mirror.texture : null,
  ) {
    const stale = this.mirror?.texture ?? null
    const level = live ? 1 : this.atmosphere.level
    group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) {
        if (material instanceof THREE.MeshPhysicalMaterial) {
          material.envMap = live ?? environment
          const base: number = material.userData.envBase ?? material.envMapIntensity
          material.userData.envBase = base
          material.envMapIntensity = base * level
        } else if (
          live &&
          material instanceof THREE.MeshStandardMaterial &&
          (material.metalness >= 0.5 || material.transparent || /^lens/.test(material.name))
        ) {
          material.envMap = live
          material.envMapIntensity = material.transparent ? 1.6 : 1
        } else if (
          !live &&
          material instanceof THREE.MeshStandardMaterial &&
          material.envMap === stale
        )
          material.envMap = null
      }
    })
  }
  configureHeadlights() {
    if (!this.headlights.length)
      this.headlights = Array.from(
        { length: 2 },
        () =>
          new THREE.SpotLight(
            '#fff3df',
            0,
            headBeam.reach,
            headBeam.angle,
            headBeam.penumbra,
            headBeam.decay,
          ),
      )
    const kerb = this.settings.rightHandDrive ? -1 : 1
    if (this.headlights[0]?.map?.userData.kerb !== kerb) {
      const cookie = headlightCookie(kerb)
      cookie.userData.kerb = kerb
      this.headlights[0]?.map?.dispose()
      for (const light of this.headlights) light.map = cookie
    }
    for (const [index, light] of this.headlights.entries()) {
      const position = this.car.headlightPositions[index] ??
        this.car.headlightPositions[0] ?? [0, 0, 0]
      light.position.set(...position)
      light.target.position.set(
        position[0] * headBeam.toeOut,
        position[1],
        position[2] - headBeam.aim,
      )
      this.car.group.add(light, light.target)
    }
    const nose = this.car.headlightPositions[0] ?? [0, 0.6, -2]
    const reach = bodyFootprint(this.settings)
    this.spill.position.set(0, 1.5, nose[2] + 1)
    this.spill.target.position.set(0, -1.2, nose[2] - 24)
    this.car.group.add(this.spill, this.spill.target, ...this.tailGlow)
    const heads = this.car.headlightPositions
    const tails =
      this.car.tailLightPositions ??
      heads.map(([x, y]) => [x * 0.92, y + 0.06, reach.rear - 0.06] as [number, number, number])
    this.lamps.fit(heads, tails)
    for (const [index, light] of this.tailGlow.entries()) {
      const spot = tails[index] ?? tails[0]
      if (spot) light.position.set(spot[0], spot[1], spot[2] + 0.09)
      else light.position.set(0, 0.72, reach.rear)
    }
    this.lampFront.set(0, nose[1], nose[2] - 0.3)
    this.lampBack.set(0, tails[0]?.[1] ?? 0.8, (tails[0]?.[2] ?? reach.rear) + 0.3)
    this.lampSpread = Math.abs(tails[0]?.[0] ?? 0)
    this.car.group.add(this.lamps.group)
  }
  applyLighting(drifting = false) {
    const profile = atmosphereProfile(this.settings, this.dayClock)
    this.water.setAppearance(this.settings, profile)
    this.sunHeight = profile.sunHeight
    if (!drifting || this.dayClock - this.reflectionAt >= lightingPace.reflection) {
      this.reflectionAt = this.dayClock
      const environment = this.atmosphere.setAppearance(this.settings, profile)
      this.scene.environment = environment
      this.scene.environmentIntensity = lightBalance.environment * this.atmosphere.level
      this.reflect(this.car.group, environment)
      this.terrain.roadMaterial.envMap = environment
      this.terrain.railMaterial.envMap = environment
    }
    this.precipitation.setAppearance(this.settings, profile)
    const night = profile.night > 0.5
    this.dark = night
    this.wetRoad = profile.wet
    this.rainfall = profile.wet ? (profile.downpour > 0.5 ? 1 : wiperLayout.drizzle) : 0
    this.wake?.setLight(
      clamp(
        (profile.sunlight / daylight.sun) * 0.55 + (profile.ambient / daylight.sky) * 0.45,
        0.08,
        1,
      ) ** 1.4,
    )
    if (this.effects) {
      this.effects.setScene(this.settings, profile.wet)
      const light = this.effects.particles.light
      light.sunDirection.value.set(sunOffset.x, profile.sunHeight, sunOffset.z).normalize()
      light.sunColor.value.set(profile.sun).multiplyScalar(profile.sunlight / Math.PI)
      light.skyColor.value
        .copy(fillColor(this.skyTone, profile.skyFill))
        .multiplyScalar(profile.fill / Math.PI + 0.02)
      light.groundColor.value.copy(light.skyColor.value).multiplyScalar(0.55)
      const haze = light.hazeColor.value.set(profile.horizon)
      haze
        .lerp(this.skyTone.setScalar((haze.r + haze.g + haze.b) / 3), 0.5)
        .multiplyScalar(1.5)
        .addScalar(0.06)
    }
    this.beamHaze =
      beamHaze(profile.fog, profile.wet || profile.snow, night) *
      beamGloom(profile.sunlight, profile.ambient, night)
    this.terrain.setNight(night)
    setCloudSky(this.settings.weather, profile)
    this.minimap.dim = clamp(0.3 + (profile.ambient / daylight.sky) * 0.7, 0.5, 1)
    this.lightning.base = profile.fill
    this.sky.setAppearance(profile)
    if (this.scene.fog instanceof THREE.FogExp2) {
      undevelop(this.scene.fog.color.set(profile.horizon), profile.exposure)
      this.skyDensity = profile.fog
      this.scene.fog.density = Math.max(this.skyDensity, this.terrain.fogFloor)
      this.closure.setLight(this.scene.fog.color, night, this.terrain.quality === 'low')
    }
    this.sun.color.set(profile.sun)
    this.sun.intensity = profile.sunlight
    this.ambient.intensity = profile.fill
    fillColor(this.ambient.color, profile.skyFill)
    this.terrain.boulders?.tint(fieldTone(this.settings, 'rock', '#8c877a'))
    this.terrain.boulders?.dress(this.settings.season)
    const glow = Math.max(
      profile.night ? 0.38 : 0.2,
      clamp(profile.ambient / daylight.sky, 0.06, 1) * (profile.night ? 0.5 : 1),
    )
    skyline.horizon.value.set(profile.horizon).multiplyScalar(glow * 0.9)
    skyline.zenith.value.set(profile.sky).multiplyScalar(glow * 0.8)
    skyline.ground.value.set('#3b4034').multiplyScalar(glow)
    skyline.cloud.value.set(profile.cloudColor).multiplyScalar(glow)
    skyline.clouds.value = profile.clouds
    this.groundField.set(fieldBounce(this.settings))
    this.groundLevel = bounceLevel(profile)
    bounceTint(this.ambient.groundColor, this.groundField, this.groundShare, this.groundLevel)
    this.renderer.toneMappingExposure = profile.exposure
    const snow = snowPack(this.settings)
    this.terrain.grassMaterial.fieldUniforms.fieldFrost.value = snow
    this.terrain.roadSurface.uniforms.roadSnow.value = snow
    this.terrain.roadWetness.value = this.world.film.wetness
    this.terrain.roadSurface.setCondition(
      this.settings.roadWear,
      this.world.film.level,
      profile.wet,
      fieldTone(this.settings, 'soil', '#7d6a4f', '#b9bcb8'),
      this.skyTone.set(profile.horizon).multiplyScalar(clamp(profile.ambient / 2.6, 0.12, 1) * 0.9),
      fieldTone(this.settings, 'gravel', '#a9a99b', '#b4bab8'),
    )
    this.terrain.roadMaterial.color.set(profile.wet ? '#a9b1b6' : '#cbc9c4')
    this.terrain.roadMaterial.envMapIntensity = (profile.wet ? 0.8 : 0.2) * this.atmosphere.level
    this.terrain.railMaterial.envMapIntensity = railLook.reflection * this.atmosphere.level
    this.lampLevel = lampDemand(profile, this.settings.weather)
    for (const [index, light] of this.headlights.entries())
      light.intensity =
        index < this.car.headlightPositions.length ? headBeam.intensity * this.lampLevel : 0
  }
  advanceSky(dt: number) {
    this.dayClock += dt
    const film = this.world.film
    if (!this.wetRoad && film.wetness > 0) {
      film.advance(this.settings, dt)
      this.terrain.roadWetness.value = film.wetness
      this.terrain.roadSurface.uniforms.roadPuddleLevel.value = film.level
    }
    if (
      this.settings.daylight === 'cycle' &&
      this.dayClock - this.lightingAt >= lightingPace.step
    ) {
      this.lightingAt = this.dayClock
      this.applyLighting(true)
    }
    const flash = this.lightning
    if (this.settings.weather !== 'storm') {
      flash.flash = 0
      return
    }
    flash.next -= dt
    if (flash.next <= 0) {
      flash.next = stormFlash.shortest + Math.random() * (stormFlash.longest - stormFlash.shortest)
      flash.flash = 1
      this.audio.thunder(0.4 + Math.random() * 1.8)
    }
    flash.flash = Math.max(0, flash.flash - dt * stormFlash.decay * (0.4 + Math.random()))
    this.ambient.intensity = flash.base * (1 + flash.flash * stormFlash.strength)
  }
  trailTyres(dt: number, seconds: number) {
    const p = this.physics
    const speed = Math.abs(p.speed)
    const active = this.started && !this.paused && !this.photo
    const road = this.terrain.roadSurface
    const snow = road.uniforms.roadSnow.value > 0.15
    const pressing =
      active && !this.workshop.session.active && (snow || this.world.film.wetness > 0)
    road.uniforms.roadPathCenter.value = -worldZ(p.s)
    if (pressing) road.paths.advance(p.s, dt, snow)
    this.skids.age(active ? dt : 0)
    let spray = 0
    for (const [index, wheel] of p.suspension.wheels.entries()) {
      const width = p.suspension.tread(wheel.front)
      if (pressing) {
        const contact = wheel.contact && wheel.onRoad && wheel.load > 0 && speed > 0.2
        const pressure = contact
          ? Math.min(1, Math.sqrt(wheel.load / 3800)) * Math.min(1, speed / (snow ? 1 : 8))
          : 0
        road.paths.trace(
          index,
          wheel.s,
          pressure ? roadCoordinates(this.world, wheel.x, wheel.s).distance : 0,
          width,
          this.world.roadway.halfWidth,
          pressure,
        )
      }
      if (this.wake && !wheel.front) {
        const level =
          active && wheel.contact
            ? wakeStrength(p.speed, this.wetRoad, wheel.onRoad, wheel.puddle)
            : 0
        this.wake.place(
          spray++,
          wheel.x,
          wheel.ground + 0.02,
          -wheel.s,
          p.yaw + (p.speed < 0 ? Math.PI : 0),
          level,
          seconds,
          dt,
          wakeDensity(p.speed),
          this.effects?.particles.light.tailLevel.value ?? 0,
        )
      }
      const surface = snow
        ? 'snow'
        : wheel.onRoad
          ? 'asphalt'
          : wheel.sand
            ? 'sand'
            : this.wetRoad
              ? 'mud'
              : Math.abs(roadCoordinates(this.world, wheel.x, wheel.s).distance) <
                  this.world.roadway.halfWidth + roadLayout.verge
                ? 'dirt'
                : 'grass'
      const work =
        Math.abs(p.yawRate * p.speed) /
        (9.81 * Math.max(0.05, p.drivingGrip(wheel.onRoad, wheel.sand)))
      const alpha =
        active && !p.wading
          ? impression(
              wheel,
              surface,
              speed,
              this.world.film.wetness > 0.32,
              work,
              p.antilockPhase !== undefined,
            )
          : 0
      this.skids.trace(
        index,
        alpha > 0.005,
        wheel.x,
        wheel.ground + 0.008,
        worldZ(wheel.s),
        width,
        surface,
        alpha,
        wheel.slopeX,
        wheel.slopeS,
      )
    }
    if (this.effects && active && !this.workshop.session.active)
      this.workshop.vapour.emit(
        this.effects.particles,
        this.workshop.outlets,
        this.car.group,
        this.settings,
        p.gearbox.rpm,
        p.gearbox.load,
        p.speed,
        seconds,
        dt,
      )
    this.effects?.update(p, this.world, active, seconds, dt, this.workshop.dirt.tyres)
    this.effects?.chimneys(this.world, p.s, seconds, this.paused || this.photo ? 0 : dt)
    this.wake?.hide(spray)
  }
  breakFences(dt: number, seconds: number) {
    const damage = this.world.fences
    const debris = this.debris
    debris.sync(this.world.course)
    const pending = damage.pending
    if (pending.length) {
      this.terrain.refreshFences(pending.map((event) => event.s))
      for (const event of pending) debris.spawn(event, this.effects?.particles, seconds)
      pending.length = 0
    }
    debris.update(this.paused || this.photo ? 0 : dt, this.world)
  }
  stickDriven() {
    return (
      this.started &&
      this.settings.transmission === 'manual' &&
      this.assistance !== 'full' &&
      this.assistance !== 'speed'
    )
  }
  toggleNeutral() {
    if (!this.started || this.paused || this.photo) return false
    this.neutral = !this.neutral
    if (this.neutral) this.manualOverride('speed')
    this.shiftQueue = 0
    this.emitState()
    return true
  }
  shiftBy(direction: number) {
    if (!this.stickDriven() || this.paused || this.photo) return false
    if (this.neutral) {
      this.neutral = false
      this.shiftQueue = 0
      return true
    }
    this.shiftQueue = clamp(this.shiftQueue + direction, -3, 3)
    return true
  }
  manualInput(): Input {
    if (this.controlsBlocked) return { ...neutralInput }
    const has = (...codes: string[]) => codes.some((c) => this.keys.has(c))
    return mergeManualInput(
      {
        ...neutralInput,
        throttle: has('KeyW', 'ArrowUp') ? 1 : 0,
        boost: has('ShiftLeft', 'ShiftRight'),
        brake: has('KeyS', 'ArrowDown') ? 1 : 0,
        steer: (has('KeyA', 'ArrowLeft') ? 1 : 0) - (has('KeyD', 'ArrowRight') ? 1 : 0),
        steeringSource: has('KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight') ? 'digital' : null,
        handbrake: has('Space'),
      },
      this.touch,
      this.controllerInput,
      this.settings.mouseEnabled ? this.mouse.input() : null,
    )
  }
  pollController() {
    this.controllerInput = { ...neutralInput }
    this.controllerLook = { x: 0, y: 0, zoom: 0 }
    if (!this.settings.controllerEnabled) {
      this.controllerStatus = 'none'
      this.controller.suspend()
      return
    }
    try {
      if (!navigator.getGamepads) {
        this.controllerStatus = 'unavailable'
        return
      }
      const blocked = this.controlsBlocked || document.hidden || !document.hasFocus()
      if (blocked) this.controller.suspend()
      const frame = this.controller.read(
        navigator.getGamepads(),
        this.settings.controllerDeadzone,
        this.settings.controllerMode === 'custom' ? this.settings.controllerBindings : null,
      )
      this.controllerStatus = frame.status
      if (blocked) return
      this.controllerInput = frame.input
      if (!this.paused) this.controllerLook = frame.look
      if (!this.paused && !this.settings.mouseEnabled) {
        if (frame.steerActive) this.manualOverride('steer')
        if (frame.pedalsActive) this.manualOverride('speed')
        if (frame.handbrakeActive) this.manualOverride('all')
      }
      for (const action of frame.actions) {
        if (action === 'start') {
          if (!this.started) this.start()
          else if (this.paused) this.onAction?.('pause')
        } else if (action === 'reset') this.reset()
        else if (action === 'cameraCenter') this.view.center()
        else if (action === 'neutral') this.toggleNeutral()
        else if (action === 'journeyNext' && this.shiftBy(1)) continue
        else if (action === 'journeyPrevious' && this.shiftBy(-1)) continue
        else this.onAction?.(action)
      }
      if (!this.started && frame.pedalsActive && !this.settings.mouseEnabled) this.start()
    } catch {
      this.controllerStatus = 'unavailable'
    }
  }
  render = (time: number) => {
    if (this.disposed) return
    this.frame = requestAnimationFrame(this.render)
    const settled = this.arrival >= vehicleArrival.duration && this.incoming === null
    if (
      this.software &&
      this.controlsBlocked &&
      this.started &&
      settled &&
      this.rendered &&
      !this.redraw &&
      !this.terrain.rebuilding &&
      !this.workshop.session.active &&
      !this.photo &&
      this.assistance === 'off' &&
      Math.abs(this.physics.speed) < 0.01
    ) {
      this.lastTime = time
      this.crossfade.rendered()
      return
    }
    const wait = renderWait(this.paused, this.software && this.controlsBlocked && settled)
    this.terrain.unhurried = wait > 0 && !this.paused
    if (wait > 0 && !this.photo && !this.redraw && this.rendered && time - this.lastTime < wait)
      return
    this.redraw = false
    const elapsed = this.lastTime ? (time - this.lastTime) / 1000 : 1 / 60
    const dt = Math.min(elapsed, 0.05)
    this.frameRate = Math.round(1 / Math.max(elapsed, 0.001))
    this.framePace += (elapsed - this.framePace) * 0.05
    this.frameJitter += (Math.abs(elapsed - this.framePace) - this.frameJitter) * 0.05
    const strained = frameStrained(elapsed, this.framePace, this.frameJitter)
    const running = !this.paused && !this.photo
    const changing = this.terrain.rebuilding || this.crossfade.active || this.incoming !== null
    const busy = changing || (this.prefetch?.working ?? false)
    if (!this.prefetch?.working && this.lookKey() !== this.prefetchLook) this.startPrefetch()
    if (this.prefetch) {
      const arriving = this.arrival < vehicleArrival.duration
      const calm = !running || this.strainGauge.strain < cinemaRelief.patience * garagePace.strain
      this.prefetch.frame(
        elapsed,
        this.prefetchOpen &&
          !changing &&
          !arriving &&
          calm &&
          !document.hidden &&
          (!running || !strained),
        this.inputSteady >= garagePace.steady,
      )
      if (this.prefetch.done !== this.prefetchShown) {
        this.prefetchShown = this.prefetch.done
        this.canvas.dataset.garagePrefetch = this.prefetch.progress
      }
    }
    const governed = this.governor.step(
      elapsed,
      busy || !running || !this.started,
      displayCapped(this.framePace, this.frameJitter),
      this.ultra !== null,
      this.gpuClock?.read(),
    )
    if (governed === 'adjust') {
      this.ultra?.tune(this.governor.scale, this.governor.relief)
      if (this.governor.relief === reliefLevels.plain && this.cinema) {
        this.cinema.scale = cinemaRelief.scales[cinemaStepFor(this.governor.scale)] ?? 1
        this.cinema.resize()
      } else if (this.ultra) this.cinema?.rest()
    }
    if (governed === 'fallback') this.easeQuality('high', true)
    if (governed === 'lighten') this.easeQuality('low', true)
    if (this.retired && --this.retiredFrames <= 0) {
      this.retired.dispose()
      this.retired = null
    }
    if (!this.software && !this.ultra && running && this.started) {
      const verdict = this.strainGauge.step(elapsed, strained, changing, this.renderScale)
      if (verdict) {
        const budget = graphicsBudget(this.renderer, this.settings.quality)
        const crawling = this.framePace > governorPlan.frame * governorPlan.crawling
        if (verdict === 'raise') {
          this.renderScale--
          if (this.cinemaBlocked) {
            this.cinemaBlocked = false
            this.configureCinema(budget)
          }
        } else if (
          crawling &&
          this.settings.quality !== 'low' &&
          (!this.cinema || this.cinemaBlocked || this.limited)
        ) {
          this.carriedScale = this.renderScale
          this.easeQuality('low')
        } else if (crawling && this.cinema && this.renderScale > 0) {
          this.cinemaBlocked = true
          this.configureCinema(budget)
        } else if (this.renderScale < cinemaRelief.scales.length - 1) {
          this.renderScale++
        } else if (this.cinema && !this.cinemaBlocked) {
          this.cinemaBlocked = true
          this.configureCinema(budget)
        }
        this.applyRenderScale(graphicsBudget(this.renderer, this.settings.quality))
      }
    }
    if (this.software && this.started && !this.paused && !this.photo) {
      const verdict = this.softwareGauge.step(
        elapsed,
        this.controlsBlocked ||
          this.terrain.rebuilding ||
          this.crossfade.active ||
          this.incoming !== null,
        this.renderScale,
      )
      if (verdict) {
        this.renderScale += verdict === 'raise' ? -1 : 1
        this.renderer.setPixelRatio(
          this.pixelRatio(graphicsBudget(this.renderer, this.settings.quality)),
        )
      }
    }
    this.lastTime = time
    this.pollController()
    const controls = this.manualInput()
    const held = inputShape(controls)
    this.inputSteady = held === this.inputHeld ? this.inputSteady + elapsed : 0
    this.inputHeld = held
    let input = controls
    let simulated = 0
    if (
      !this.paused &&
      !this.photo &&
      !this.gridHold &&
      !document.hidden &&
      !this.workshop.session.active &&
      (!this.controlsBlocked || !this.started || this.assistance === 'full')
    ) {
      simulated =
        this.simulation.step *
        this.simulation.advance(elapsed, (step) => {
          const body = this.physics
          const held = this.held
          held.x = body.x
          held.y = body.y
          held.s = body.s
          held.yaw = body.yaw
          held.pitch = body.pitch
          held.roll = body.roll
          const automatic =
            this.started && this.assistance === 'full' && this.settings.cruiseSpeed > 0
              ? this.pilot.drive(body, step)
              : this.physics.autoInput(
                  this.started
                    ? automaticTarget(
                        this.assistance,
                        this.settings.cruiseSpeed,
                        this.settings.vehicle,
                        this.settings.engine,
                      )
                    : 10,
                  body.drivingOffset,
                )
          const manual = this.manualInput()
          input = !this.started
            ? automatic
            : resolveInput(
                steers(this.assistance)
                  ? manual
                  : this.handover.blend(manual, automatic, this.physics.speed, step),
                automatic,
                this.assistance,
                this.settings.onePedal,
              )
          if (this.assistance === 'full' || this.assistance === 'speed') this.neutral = false
          if (this.stickDriven()) {
            input = { ...input, manual: true, shift: Math.sign(this.shiftQueue) }
            this.shiftQueue -= Math.sign(this.shiftQueue)
          } else this.shiftQueue = 0
          if (this.neutral && this.started) input = { ...input, neutral: true }
          this.physics.update(step, input, this.settings)
          this.traffic?.collide(this.physics, bodyFootprint(this.settings))
          for (const rival of this.rivals.values())
            rival.collide(this.physics, bodyFootprint(this.settings))
          body.wall = this.frontier.reach(body.s)
          if (body.walled && !this.closureTold) {
            this.closureTold = true
            this.onClosure?.()
          }
        })
      if (this.pilot.rescues !== this.towed) {
        this.towed = this.pilot.rescues
        this.view.center()
        this.view.snap()
      }
    }
    this.idle = idleTime(
      this.idle,
      Math.min(elapsed, 0.25),
      this.started &&
        !this.paused &&
        !this.photo &&
        !this.controlsBlocked &&
        !this.workshop.session.active &&
        this.assistance !== 'full' &&
        untouched(controls),
    )
    if (this.idle > away.idle) this.rest()
    if (this.started && !this.paused && !this.photo && !document.hidden) this.advanceSky(dt)
    if (this.cinema && !this.ultra) {
      const simplifying =
        this.cinemaBlocked && this.framePace > governorPlan.frame * governorPlan.crawling
      const transition = simplifying
        ? THREE.MathUtils.smoothstep(this.strainGauge.strain, 0.35, cinemaRelief.patience - 0.15)
        : 0
      this.cinema.finish = damp(this.cinema.finish, 1 - transition, 5, dt)
      if (this.scene.fog instanceof THREE.FogExp2) {
        const horizon = Math.max(this.skyDensity, fogHiding(easyOpenLayout.reach))
        this.scene.fog.density = THREE.MathUtils.lerp(horizon, this.skyDensity, this.cinema.finish)
      }
    }
    const p = this.present()
    this.follow(p.s)
    this.water.update(p.x, p.s, time / 1000)
    positionVehicle(this.car, p, this.settings.vehicle, dt, p.forwardLoad)
    this.trailTyres(dt, time / 1000)
    this.breakFences(dt, time / 1000)
    const footprint = bodyFootprint(this.settings)
    const grounded = p.suspension.wheels.filter((wheel) => wheel.contact).length
    const paved = p.suspension.wheels.filter((wheel) => wheel.onRoad).length
    this.groundShare = damp(
      this.groundShare,
      paved / Math.max(1, p.suspension.wheels.length),
      2,
      dt,
    )
    bounceTint(this.ambient.groundColor, this.groundField, this.groundShare, this.groundLevel)
    const outline = this.contact.geometry.getAttribute('position')
    const patch = contactPatch(this.world, p, footprint, outline.array as Float32Array)
    this.contact.position.z = -p.s
    let count = 0
    for (const wheel of p.suspension.wheels) {
      if (!wheel.contact || wheel.load <= 0) continue
      const tire = p.suspension.dimensions(wheel.front)
      const width = p.suspension.tread(wheel.front)
      const radius = tire?.radius ?? p.suspension.metrics.wheelRadius
      layShade(
        this.wheelMatrix,
        {
          x: wheel.x,
          s: wheel.s,
          y: wheel.ground - restingShade.lift + 0.012,
          slopeX: wheel.slopeX,
          slopeS: wheel.slopeS,
          yaw: p.yaw + wheel.steering,
        },
        width * tyreShade.width,
        radius * tyreShade.length,
        p.s,
      )
      this.wheelShade.setMatrixAt(count++, this.wheelMatrix)
    }
    this.wheelShade.count = count
    this.wheelShade.instanceMatrix.needsUpdate = true
    outline.needsUpdate = true
    this.contact.material.opacity =
      (contactShade.opacity * patch.strength * grounded) / Math.max(1, p.suspension.wheels.length)
    const settling = this.arrival < vehicleArrival.duration
    this.arrival += Math.min(elapsed, 0.25)
    if (settling) {
      const pose = arrivalPose(this.arrival)
      this.car.group.position.y += pose.lift
      this.car.group.scale.setScalar(pose.scale)
    }
    const braking = input.brake > 0 || input.regenBrake > 0
    const lamps = this.lampLevel
    this.car.update(
      p.suspension.wheels,
      braking,
      lamps > 0.05,
      p.speed,
      p.gearbox.rpm,
      p.gearbox.neutral ? 0 : p.gearbox.gear,
      dt,
    )
    this.discGlow.update(
      this.car.wheels,
      p.suspension.wheels,
      p.brakeHeat,
      this.settings.vehicle,
      () => fitCar(this.settings).brakes,
    )
    this.calipers.update(
      this.car.wheels,
      p.suspension.wheels,
      !this.software && restyles(this.settings.vehicle),
      () => fitCar(this.settings).brakes,
      this.settings,
    )
    const garaged = this.workshop.update(
      this.paused ? 0 : Math.min(elapsed, 0.25),
      p.s,
      clamp(lamps, 0, 1),
      this.car,
      (x, z, yaw, speed) => {
        const physics = this.physics
        physics.reset(-z)
        physics.x = x
        physics.yaw = yaw
        physics.speed = speed
        physics.gearbox.gear = 1
        physics.suspension.reset(physics)
        this.neutral = false
        this.held.x = x
        this.held.s = -z
        this.held.yaw = yaw
        this.held.y = physics.y
        this.handEye.copy(this.camera.position)
        this.handLook.copy(this.workshop.session.look)
        this.handLook.z -= originAlong()
        this.departing = 0
        this.view.center()
        this.view.snap()
      },
    )
    this.workshop.drive(
      this.paused || this.photo ? 0 : dt,
      input,
      this.started && !this.paused && !this.photo && !garaged,
    )
    const beams = (this.headlights[0]?.intensity ?? 0) / (headBeam.intensity * 1.4)
    this.spill.intensity = beams * 2.4
    const stop = this.car.brakeGlow ?? (braking ? 1 : 0)
    for (const light of this.tailGlow) light.intensity = beams * (0.36 + 1.19 * stop)
    this.lightBay(garaged ? this.workshop.session.light : 0)
    this.contact.visible = !garaged
    const tail = lamps * 0.4 + stop * (0.5 + lamps * 0.1)
    this.lamps.update(
      lamps,
      tail,
      this.beamHaze,
      p.y,
      this.canvas.height,
      this.settings.camera !== 'cockpit' || this.photo,
      this.assistance === 'full' && Math.floor(performance.now() / 380) % 2 === 0
        ? this.pilot.overtake.indicator
        : 0,
    )
    const retro = this.terrain.roadSurface.marking.lamp
    retro.origin.value.copy(this.lampFront).applyMatrix4(this.car.group.matrixWorld)
    retro.aim.value.set(0, 0, -1).transformDirection(this.car.group.matrixWorld)
    retro.rise.value.set(0, 1, 0).transformDirection(this.car.group.matrixWorld)
    retro.level.value = garaged
      ? 0
      : this.headlights.reduce((sum, light) => sum + light.intensity, 0)
    if (this.effects) {
      const light = this.effects.particles.light
      const group = this.car.group
      light.lampOrigin.value.copy(this.lampFront).applyMatrix4(group.matrixWorld)
      light.lampAim.value.set(0, -0.05, -1).transformDirection(group.matrixWorld)
      light.lampLevel.value = lamps * 3
      light.tailOrigin.value.copy(this.lampBack).applyMatrix4(group.matrixWorld)
      light.tailAcross.value
        .set(1, 0, 0)
        .transformDirection(group.matrixWorld)
        .multiplyScalar(this.lampSpread)
      light.tailLevel.value = tail * 1.6
    }
    const cameraMode = this.photo ? 'chase' : this.started ? this.settings.camera : 'cinematic'
    this.car.setExteriorVisible(cameraMode !== 'cockpit' || garaged)
    this.car.setRiderVisible?.(cameraMode !== 'bonnet' || garaged)
    this.seated.update(
      this.car.group,
      this.settings,
      !this.software && !garaged && cameraMode !== 'cockpit' && cameraMode !== 'bonnet',
      p.steering,
      braking,
      dt,
    )
    this.horizon.trace((x: number, s: number) => this.world.height(x, s), p.x, p.y, p.s)
    this.skyWatch += Math.min(elapsed, 0.25)
    if (this.skyWatch >= skyCover.every) {
      this.skyWatch = 0
      this.canopyOver = this.terrain.shadeAt(p.x, p.s)
    }
    this.skyOpen = damp(
      this.skyOpen,
      skyVisibility(horizonOpening(), this.canopyOver),
      skyCover.ease,
      Math.min(elapsed, 0.25),
    )
    const live = this.mirror?.ready === true
    this.car.body.envMapIntensity = live
      ? paintFinish.live
      : (cameraMode === 'cockpit' ? paintFinish.bonnet : paintFinish.chase) *
        this.atmosphere.level *
        (1 - skyCover.dim * (1 - this.skyOpen))
    skyline.strength.value =
      (live ? paintFinish.liveSkyline : cameraMode === 'cockpit' ? 0.3 : 0.38) * this.skyOpen
    this.view.motion = this.settings.motion === 'calm' ? 0 : 1
    this.view.controllerLook(this.controllerLook, cameraMode, dt)
    this.view.impact = p.impact
    this.view.roughness = roadShake.wear[this.settings.roadWear]
    this.view.frozen = this.paused || this.photo
    const handing = !garaged && this.departing < 1
    if (handing) {
      this.camera.position.copy(this.chaseEye)
      this.camera.quaternion.copy(this.chaseTurn)
    }
    this.view.mount = this.car.group
    if (cameraMode === 'bonnet') this.view.hood = this.hood.measure(this.car, this.settings.vehicle)
    this.view.update(p, this.world, cameraMode, dt)
    if (garaged) {
      const along = originAlong()
      this.camera.position.copy(this.workshop.session.camera)
      this.camera.position.z -= along
      this.camera.lookAt(
        this.blendLook.copy(this.workshop.session.look).setZ(this.workshop.session.look.z - along),
      )
      const session = this.workshop.session
      if (session.cuts !== this.garageCuts) this.garageFov = session.fov
      this.garageCuts = session.cuts
      this.garageFov = damp(this.garageFov || this.camera.fov, session.fov, 6, dt)
      this.camera.fov = this.garageFov
      this.camera.updateProjectionMatrix()
    } else {
      this.garageFov = 0
      if (handing) {
        this.chaseEye.copy(this.camera.position)
        this.chaseTurn.copy(this.camera.quaternion)
        this.departing = Math.min(1, this.departing + dt / garageFraming.handover)
        const mix = this.departing * this.departing * (3 - 2 * this.departing)
        this.camera.position.lerpVectors(this.handEye, this.chaseEye, mix)
        this.camera.lookAt(this.blendLook.lerpVectors(this.handLook, this.view.target, mix))
        this.blendTurn.copy(this.camera.quaternion)
        this.camera.quaternion.slerpQuaternions(this.blendTurn, this.chaseTurn, mix)
      }
    }
    this.frameAround(garaged, dt)
    if (!this.paused && !this.photo) this.lifeClock += dt
    if (this.life) {
      const driver = this.driver
      driver.x = p.x
      driver.y = p.y
      driver.s = p.s
      driver.yaw = p.yaw
      driver.speed = Math.abs(this.lastPace) > Math.abs(p.speed) ? this.lastPace : p.speed
      this.lastPace = p.speed
      driver.halfWidth = footprint.halfWidth
      driver.front = footprint.front
      driver.rear = footprint.rear
      this.life.wall = this.physics.wall
      this.life.update(
        this.settings,
        driver,
        this.lifeClock,
        !this.dark,
        this.settings.weather !== 'storm',
        this.audio.hornHeld && this.started && !this.paused,
      )
      for (const knock of this.life.knocks) {
        const weight = heft[knock.kind]
        if (!bulky(knock.kind)) this.physics.speed *= 1 - weight * 0.6
        else {
          const kept = Math.abs(driver.speed) * Math.max(0.2, 1 - weight * reactionLayout.carry)
          if (Math.abs(this.physics.speed) < kept)
            this.physics.speed = kept * (Math.sign(driver.speed) || 1)
        }
        this.physics.impact = Math.max(this.physics.impact, Math.min(1, 0.3 + weight * 1.6))
        this.audio.thud(knock.distance, Math.min(1, weight * 3))
        if (knock.kind === 'person')
          this.audio.cry(
            knock.voice,
            true,
            knock.distance,
            0,
            carFrame(driver, knock.x, knock.s),
            driver.speed,
          )
        this.lifeAlarm = this.lifeClock
      }
      for (const kind of this.terrain.brush(driver)) {
        this.physics.speed *= kind === 'post' ? 0.985 : 0.95
        this.physics.impact = Math.max(this.physics.impact, kind === 'post' ? 0.25 : 0.18)
        this.audio.brushed(kind === 'post')
      }
      const panicked = this.lifeClock - this.lifeAlarm < 0.6
      for (const [index, startled] of this.life.startled.slice(0, 4).entries())
        this.audio.cry(
          startled.voice,
          panicked,
          startled.distance,
          0.12 + index * (0.14 + Math.random() * 0.2),
          carFrame(driver, startled.x, startled.s),
          driver.speed,
        )
    }
    this.driveTraffic(p, footprint, garaged, simulated)
    this.travel.set(-Math.sin(p.yaw) * p.speed, 0, -Math.cos(p.yaw) * p.speed)
    this.precipitation.update(this.camera, this.canvas.height, time / 1000, this.travel, this.world)
    const grime = this.workshop.grime
    grime.rain.value =
      this.workshop.session.active || this.settings.quality === 'low' ? 0 : this.rainfall
    grime.clock.value = (time / 1000) % (wiperLayout.period * 600)
    if (this.effects) {
      const light = this.effects.particles.light
      light.drift.value.copy(this.travel)
      light.pixel.value = this.precipitation.pixel.value
      this.effects.particles.soften(this.renderer, (this.ultra ?? this.cinema)?.scene)
    }
    this.terrain.update(p.s, time / 1000, -this.camera.position.z, p.x)
    this.sky.position.copy(this.camera.position)
    if (this.sky.material.uniforms.time) this.sky.material.uniforms.time.value = time / 1000
    this.aimSun(p.x, p.y, -p.s - 15)
    this.audio.update(
      p,
      input,
      this.settings,
      this.paused || this.photo || !this.started,
      dt,
      this.dayClock,
    )
    this.audio.traffic(
      this.paused || this.photo || garaged ? quietRoad : (this.traffic?.voices ?? quietRoad),
    )
    this.audio.wildlife(
      p,
      this.paused || this.photo || garaged || !this.started,
      this.life?.placed ?? noCallers,
      this.terrain.birds?.airborne ?? noFlyers,
    )
    this.closure.update(this.physics.wall, p, time / 1000)
    this.minimap.wall = this.physics.wall
    if (this.started) this.minimap.update(p)
    for (const rival of this.rivals.values()) rival.update(dt)
    this.onFrame?.(dt, simulated)
    this.car.group.updateMatrixWorld()
    this.workshop.frame(this.car)
    if (!this.compiling) this.drawScene()
    this.crossfade.rendered()
    if (!this.rendered) {
      this.canvas.style.visibility = ''
      this.cast?.expect(castKinds(this.settings))
    }
    this.rendered = true
    this.requestTraffic()
    if (!this.lastTelemetry || time - this.lastTelemetry > 100) {
      this.emitState()
      this.lastTelemetry = time
    }
  }
  driveTraffic(
    p: CarPhysics,
    footprint: { halfWidth: number; front: number; rear: number },
    garaged: boolean,
    dt: number,
  ) {
    const traffic = this.traffic
    if (!traffic) return
    const driver = this.trafficDriver
    driver.x = p.x
    driver.s = p.s
    driver.yaw = p.yaw
    driver.speed = p.speed
    driver.halfWidth = footprint.halfWidth
    driver.front = footprint.front
    driver.rear = footprint.rear
    traffic.update(
      {
        dt: this.paused || this.photo ? 0 : dt,
        clock: this.dayClock,
        player: driver,
        eye: this.camera.position,
        wall: this.physics.wall,
        lamps: clamp(this.lampLevel, 0, 1),
        haze: this.beamHaze,
        fog: this.scene.fog instanceof THREE.FogExp2 ? this.scene.fog.density : 0,
        height: this.canvas.height,
        wet: this.world.film.wetness > 0.3,
      },
      !garaged && !this.workshop.session.active,
    )
  }
  requestTraffic() {
    const traffic = this.traffic
    if (!traffic || traffic.requested) return
    if (this.settings.traffic === 'off' && this.settings.life === 'none') return
    void traffic
      .load()
      .then(() => {
        if (this.disposed) return
        const group = traffic.group
        group.visible = true
        const compiled = this.renderer.compileAsync(group, this.camera, this.scene)
        group.visible = false
        return compiled.then(() => {
          if (!this.disposed) traffic.reveal()
        })
      })
      .catch(() => {})
  }
  aimSun(x: number, y: number, z: number) {
    const reach = this.sunReach.set(sunOffset.x, this.sunHeight, sunOffset.z + 15)
    const toward = this.sunToward.copy(reach).normalize()
    const across = this.sunAcross.set(toward.z, 0, -toward.x).normalize()
    const upward = this.sunUpward.crossVectors(toward, across)
    const shadow = this.sun.shadow
    const texel = (shadow.camera.right - shadow.camera.left) / shadow.mapSize.x
    z += 15 - Math.min(15, shadow.camera.right * 0.32)
    const centre = this.sun.target.position.set(x, y, z)
    const along = centre.dot(toward)
    const sideways = Math.round(centre.dot(across) / texel) * texel
    const raised = Math.round(centre.dot(upward) / texel) * texel
    centre
      .copy(toward)
      .multiplyScalar(along)
      .addScaledVector(across, sideways)
      .addScaledVector(upward, raised)
    this.sun.position.copy(centre).add(reach)
  }
  present() {
    const body = this.physics
    const held = this.held
    this.shown ??= Object.create(body) as CarPhysics
    const shown = this.shown
    if (Object.getPrototypeOf(shown) !== body) Object.setPrototypeOf(shown, body)
    const jumped = Math.abs(body.s - held.s) > 4 || Math.abs(body.x - held.x) > 4
    const blend = jumped ? 1 : clamp(this.simulation.accumulator / this.simulation.step, 0, 1)
    shown.x = held.x + (body.x - held.x) * blend
    shown.y = held.y + (body.y - held.y) * blend
    shown.s = held.s + (body.s - held.s) * blend
    shown.yaw = held.yaw + angleDifference(body.yaw, held.yaw) * blend
    shown.pitch = held.pitch + (body.pitch - held.pitch) * blend
    shown.roll = held.roll + (body.roll - held.roll) * blend
    return shown
  }
  mirrorScene() {
    const mirror = this.mirror
    this.water.reflect(null)
    if (!mirror || this.software || this.settings.quality === 'low') return
    const unlit = (group: THREE.Object3D) =>
      group.children.filter((part) => !(part instanceof THREE.Light))
    const hidden: THREE.Object3D[] = [...unlit(this.car.group), ...this.terrain.grassCover()]
    if (this.incoming) hidden.push(...unlit(this.incoming.group))
    if (this.effects) hidden.push(this.effects.particles.mesh)
    if (this.life) hidden.push(this.life.group)
    if (this.traffic) hidden.push(this.traffic.group)
    if (this.cast) hidden.push(this.cast.group)
    const centre = this.mirrorCentre.copy(this.car.group.position)
    centre.z += originAlong()
    mirror.update(
      this.renderer,
      this.scene,
      centre,
      hidden,
      this.ultra ? 1 : this.cinemaBlocked ? 6 : 2 + this.renderScale,
    )
    if (mirror.ready) this.water.reflect(mirror.texture)
    if (mirror.ready && !this.mirrored) {
      this.mirrored = true
      this.reflect(this.car.group, this.scene.environment)
    }
  }
  drawScene() {
    const eye = this.camera.position.z
    this.camera.position.z = eye + originAlong()
    this.mirrorScene()
    const pipeline = this.ultra ?? this.cinema
    if (pipeline) {
      const air = pipeline.air
      air.sunDirection.copy(this.sun.position).sub(this.sun.target.position).normalize()
      air.sunColor.copy(this.sun.color).multiplyScalar(this.sun.intensity * 0.14)
      if (this.scene.fog instanceof THREE.FogExp2) {
        air.hazeColor.copy(this.scene.fog.color)
        air.scatter.fromArray(scatterFor(this.scene.fog.density))
      }
      const footprint = bodyFootprint(this.settings)
      pipeline.shutter.track(
        this.car.group,
        originAlong(),
        footprint.halfWidth + 0.12,
        footprint.front + 0.42,
        footprint.rear + 0.42,
        this.settings.vehicle === 'bus' ? 3 : 2,
        this.physics.suspension,
      )
      pipeline.rush =
        this.started &&
        this.view.motion &&
        !this.photo &&
        !this.paused &&
        !this.workshop.session.active
          ? clamp(cinemaLook.shutterOpen / Math.max(0.008, this.framePace), 0.12, 0.7)
          : 0
      pipeline.lensRain =
        this.wetRoad && this.view.motion
          ? this.settings.camera === 'cockpit'
            ? 1
            : this.settings.camera === 'bonnet'
              ? 0.7
              : 0.35
          : 0
      pipeline.lensTime = this.dayClock
      if (this.ultra) this.gpuClock?.begin()
      pipeline.render(this.scene, this.camera)
      this.gpuClock?.end()
    } else this.renderer.render(this.scene, this.camera)
    this.camera.position.z = eye
    this.antialiasing?.render(this.renderer)
  }
  screenshot() {
    const link = document.createElement('a')
    link.download = 'slow-voyage.png'
    link.href = this.canvas.toDataURL('image/png')
    link.click()
  }
  dispose() {
    this.disposed = true
    this.prefetch?.stop()
    originSteps.value = 0
    cancelAnimationFrame(this.frame)
    window.removeEventListener('resize', this.resize)
    window.removeEventListener('keydown', this.keyDown)
    window.removeEventListener('keyup', this.keyUp)
    window.removeEventListener('blur', this.leave)
    document.removeEventListener('visibilitychange', this.visibility)
    this.canvas.removeEventListener('pointermove', this.pointerMove)
    this.canvas.removeEventListener('pointerdown', this.pointerDown)
    this.canvas.removeEventListener('pointerup', this.pointerUp)
    this.canvas.removeEventListener('pointercancel', this.pointerCancel)
    this.canvas.removeEventListener('pointerleave', this.pointerLeave)
    this.canvas.removeEventListener('contextmenu', this.contextMenu)
    this.canvas.removeEventListener('wheel', this.cameraWheel)
    this.canvas.removeEventListener('dblclick', this.cameraCenter)
    this.canvas.removeEventListener('lostpointercapture', this.pointerCancel)
    this.terrain.dispose()
    this.closure.dispose()
    this.water.dispose()
    this.precipitation.dispose()
    this.life?.dispose()
    this.traffic?.dispose()
    this.cast?.dispose()
    this.atmosphere.dispose()
    this.seated.dispose()
    this.car.dispose()
    this.incoming?.dispose()
    this.bikeLooks?.dispose()
    this.cockpitLooks?.dispose()
    this.effects?.dispose()
    this.workshop.dispose()
    this.lamps.dispose()
    this.wake?.dispose()
    this.debris.dispose()
    this.skids.dispose()
    this.discGlow.dispose()
    this.calipers.dispose()
    this.contact.geometry.dispose()
    this.wheelShade.geometry.dispose()
    this.wheelShade.material.dispose()
    this.wheelShade.dispose()
    this.contact.material.map?.dispose()
    this.contact.material.dispose()
    for (const light of this.headlights) light.dispose()
    this.spill.dispose()
    for (const light of this.tailGlow) light.dispose()
    this.sky.geometry.dispose()
    this.sky.material.dispose()
    this.sun.shadow.dispose()
    this.audio.dispose()
    this.antialiasing?.dispose()
    this.cinema?.dispose()
    this.mirror?.dispose()
    this.ultra?.dispose()
    this.retired?.dispose()
    this.gpuClock?.dispose()
    this.crossfade.dispose()
    this.renderer.dispose()
  }
}
