import * as THREE from 'three'
import { bodyFootprint } from './car-bodies'
import { dressVehicle } from './coachwork'
import type { Footprint } from './collision'
import { layShade, underbodyShadows } from './contact-shadow'
import { type MapPose, mapOffset, minimapLayout } from './minimap'
import { createVehicleModel, positionVehicle, type VehicleModel } from './model'
import { finishPaint } from './paint'
import { roadLayout } from './road'
import { decodeSettings } from './settings'
import type { WheelState } from './suspension'
import type { TrafficBody } from './traffic'
import { angleDifference, clamp, damp, type Settings, type World } from './world'

export const lookKeys = [
  'vehicle',
  'engine',
  'engineCar',
  'engineView',
  'supercarModel',
  'bike',
  'rightHandDrive',
  'color',
  'wheelStyle',
  'rimFinish',
] as const
export type Look = Pick<Settings, (typeof lookKeys)[number]>

export function lookOf(settings: Settings): Look {
  return Object.fromEntries(lookKeys.map((key) => [key, settings[key]])) as Look
}

export function sameLook(a: Look, b: Look) {
  return lookKeys.every((key) => a[key] === b[key])
}

export function cleanLook(value: unknown): Look {
  return lookOf(decodeSettings(value))
}

const head = 9

export function encodePose(
  body: {
    x: number
    y: number
    s: number
    yaw: number
    pitch: number
    roll: number
    speed: number
    yawRate: number
    suspension: { wheels: readonly WheelState[] }
  },
  braking: boolean,
) {
  const out = [
    body.x,
    body.y,
    body.s,
    body.yaw,
    body.pitch,
    body.roll,
    body.speed,
    body.yawRate,
    braking ? 1 : 0,
  ]
  for (const wheel of body.suspension.wheels) out.push(wheel.offset, wheel.steering)
  return out.map((value) => Math.round(value * 1000) / 1000)
}

export function decodePose(value: unknown) {
  if (!Array.isArray(value) || value.length < head || value.length > head + 16) return null
  if (!value.every((n) => typeof n === 'number' && Math.abs(n) < 1e6)) return null
  return value as number[]
}

export function blendPose(held: number[] | null, now: number[], blend: number) {
  if (!held || blend >= 1) return now
  return now.map((value, index) => {
    if (index > 5) return value
    const from = held[index] ?? value
    if (index === 3) return from + angleDifference(value, from) * blend
    return from + (value - from) * blend
  })
}

export function rivalSpot(pose: MapPose, x: number, s: number) {
  const { radius, range, carDrop } = minimapLayout
  const zoom = radius / range
  const offset = mapOffset(pose, x, s)
  const spot = { x: offset.right * zoom, y: radius * carDrop - offset.forward * zoom }
  const edge = radius - 7
  const far = Math.hypot(spot.x, spot.y)
  if (far <= edge) return { ...spot, pinned: false }
  return { x: (spot.x * edge) / far, y: (spot.y * edge) / far, pinned: true }
}

function nameTag(name: string, fixed = true) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    context.fillStyle = 'rgba(12, 16, 20, 0.72)'
    context.beginPath()
    context.roundRect(8, 8, 240, 48, 24)
    context.fill()
    context.fillStyle = '#ffffff'
    context.font = '600 28px Manrope, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(name.slice(0, 14), 128, 33)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      depthTest: false,
      transparent: true,
      fog: false,
      sizeAttenuation: !fixed,
    }),
  )
  if (fixed) sprite.scale.set(0.1, 0.025, 1)
  else sprite.scale.set(2.4, 0.6, 1)
  sprite.renderOrder = 10
  return sprite
}

const restitution = 0.2

interface Box {
  x: number
  s: number
  yaw: number
}

export function overlap(a: Box, fa: Footprint, b: Box, fb: Footprint) {
  if (Math.abs(a.s - b.s) > 12) return null
  const lengthA = (fa.front + fa.rear) / 2
  const centreA = (fa.front - fa.rear) / 2
  const lengthB = (fb.front + fb.rear) / 2
  const centreB = (fb.front - fb.rear) / 2
  const forwardA = [-Math.sin(a.yaw), Math.cos(a.yaw)] as const
  const sideA = [Math.cos(a.yaw), Math.sin(a.yaw)] as const
  const forwardB = [-Math.sin(b.yaw), Math.cos(b.yaw)] as const
  const sideB = [Math.cos(b.yaw), Math.sin(b.yaw)] as const
  const dx = a.x + forwardA[0] * centreA - (b.x + forwardB[0] * centreB)
  const ds = a.s + forwardA[1] * centreA - (b.s + forwardB[1] * centreB)
  let depth = Number.POSITIVE_INFINITY
  let normalX = 0
  let normalS = 0
  for (const axis of [forwardA, sideA, forwardB, sideB]) {
    const project = (direction: readonly [number, number], extent: number) =>
      Math.abs(direction[0] * axis[0] + direction[1] * axis[1]) * extent
    const reachA = project(forwardA, lengthA) + project(sideA, fa.halfWidth)
    const reachB = project(forwardB, lengthB) + project(sideB, fb.halfWidth)
    const separation = dx * axis[0] + ds * axis[1]
    const gap = reachA + reachB - Math.abs(separation)
    if (gap <= 0) return null
    if (gap < depth) {
      depth = gap
      const sign = separation < 0 ? -1 : 1
      normalX = axis[0] * sign
      normalS = axis[1] * sign
    }
  }
  return { normalX, normalS, depth }
}

function velocityOf(body: TrafficBody) {
  return [
    -Math.sin(body.yaw) * body.speed + Math.cos(body.yaw) * body.lateralSpeed,
    Math.cos(body.yaw) * body.speed + Math.sin(body.yaw) * body.lateralSpeed,
  ] as const
}

function setVelocity(body: TrafficBody, x: number, s: number) {
  body.speed = -Math.sin(body.yaw) * x + Math.cos(body.yaw) * s
  body.lateralSpeed = Math.cos(body.yaw) * x + Math.sin(body.yaw) * s
}

function struck(body: TrafficBody, strength: number) {
  body.impact = Math.max(body.impact, clamp(strength / 8, 0, 1))
  if (strength <= 0.8) return
  body.hits++
  body.hitStrength = clamp(strength / 10, 0, 1)
  body.hitMaterial = 'car'
  body.hitMass = 1500
  body.hitBroke = false
}

export function clash(a: TrafficBody, fa: Footprint, b: TrafficBody, fb: Footprint) {
  const hit = overlap(a, fa, b, fb)
  if (!hit) return false
  const push = hit.depth / 2 + 0.001
  a.x += hit.normalX * push
  a.s += hit.normalS * push
  b.x -= hit.normalX * push
  b.s -= hit.normalS * push
  const [ax, as] = velocityOf(a)
  const [bx, bs] = velocityOf(b)
  const approach = (ax - bx) * hit.normalX + (as - bs) * hit.normalS
  if (approach >= 0) return true
  const kick = -(1 + restitution) * approach * 0.5
  setVelocity(a, ax + hit.normalX * kick, as + hit.normalS * kick)
  setVelocity(b, bx - hit.normalX * kick, bs - hit.normalS * kick)
  struck(a, -approach)
  struck(b, -approach)
  return true
}

export class RivalCar {
  model: VehicleModel
  tag: THREE.Sprite
  footprint: Footprint
  target: number[] | null = null
  age = 0
  shown = { x: 0, y: 0, s: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, yawRate: 0 }
  wheels: WheelState[] = []
  placed = false
  local = false
  shade = underbodyShadows(1)
  private lie = new THREE.Matrix4()

  constructor(
    readonly scene: THREE.Object3D,
    base: Settings,
    readonly look: Look,
    name: string,
    software: boolean,
    reflect: (group: THREE.Object3D) => void,
    readonly world: World,
  ) {
    const settings = { ...base, ...look }
    this.footprint = bodyFootprint(settings)
    this.model = createVehicleModel(settings, software)
    finishPaint(this.model.body, look.color)
    if (!software)
      dressVehicle(this.model, settings, () => {
        finishPaint(this.model.body, look.color)
        reflect(this.model.group)
      })
    this.tag = nameTag(name)
    this.model.group.add(this.tag)
    this.tag.position.set(0, 2.4, 0)
    this.model.group.visible = false
    this.shade.visible = false
    scene.add(this.model.group, this.shade)
    reflect(this.model.group)
  }

  setPose(pose: number[]) {
    this.target = pose
    this.age = 0
    const count = (pose.length - head) / 2
    while (this.wheels.length < count)
      this.wheels.push({
        front: this.wheels.length < 2,
        offset: 0,
        steering: 0,
        rotation: 0,
      } as WheelState)
    this.wheels.length = count
  }

  update(dt: number, lamps = false) {
    const t = this.target
    if (!t) return
    this.age = Math.min(this.age + dt, 0.35)
    const [x = 0, y = 0, s = 0, yaw = 0, pitch = 0, roll = 0, speed = 0, yawRate = 0, braking = 0] =
      t
    const ahead = this.local ? 0 : speed * this.age
    const goal = { x: x - Math.sin(yaw) * ahead, s: s + Math.cos(yaw) * ahead }
    const shown = this.shown
    const jump = !this.placed || Math.hypot(goal.x - shown.x, goal.s - shown.s) > 25
    const rate = jump || this.local ? 1e6 : 14
    shown.x = damp(shown.x, goal.x, rate, dt)
    shown.s = damp(shown.s, goal.s, rate, dt)
    shown.y = damp(shown.y, y, rate, dt)
    const turn = this.local ? 0 : yawRate * this.age
    shown.yaw += angleDifference(yaw + turn, shown.yaw) * clamp(rate * dt, 0, 1)
    shown.pitch = damp(shown.pitch, pitch, rate, dt)
    shown.roll = damp(shown.roll, roll, rate, dt)
    shown.speed = speed
    shown.yawRate = yawRate
    this.placed = true
    for (let i = 0; i < this.wheels.length; i++) {
      const wheel = this.wheels[i]
      if (!wheel) continue
      wheel.offset = damp(wheel.offset, t[head + i * 2] ?? 0, 18, dt)
      wheel.steering = damp(wheel.steering, t[head + i * 2 + 1] ?? 0, 18, dt)
      wheel.rotation -= (speed * dt) / 0.34
    }
    const vehicle = this.look.vehicle
    positionVehicle(
      this.model,
      { ...shown, verticalSpeed: 0, pitchRate: 0, rollRate: 0, lateralSpeed: 0, steering: 0 },
      vehicle,
      dt,
    )
    this.model.update(this.wheels, braking > 0, lamps, speed, 0, 1, dt)
    this.model.group.visible = true
    const road = this.world.road(shown.s)
    const grade = road.dy / (1 + road.dx * road.dx)
    const { halfWidth, front, rear } = this.footprint
    this.shade.setMatrixAt(
      0,
      layShade(
        this.lie,
        {
          x: shown.x,
          y: shown.y,
          s: shown.s,
          yaw: shown.yaw,
          slopeX: grade * road.dx,
          slopeS: grade,
        },
        halfWidth * 2.1,
        (front + rear) * 1.05,
        0,
      ),
    )
    this.shade.count = 1
    this.shade.instanceMatrix.needsUpdate = true
    this.shade.visible = true
  }

  collide(body: TrafficBody, mine: Footprint) {
    if (!this.placed || this.local) return
    const car = this.shown
    const hit = overlap(body, mine, car, this.footprint)
    if (!hit) return
    body.x += hit.normalX * (hit.depth + 0.001)
    body.s += hit.normalS * (hit.depth + 0.001)
    const forward = [-Math.sin(body.yaw), Math.cos(body.yaw)] as const
    const side = [Math.cos(body.yaw), Math.sin(body.yaw)] as const
    const theirs = [-Math.sin(car.yaw), Math.cos(car.yaw)] as const
    const velocityX = forward[0] * body.speed + side[0] * body.lateralSpeed
    const velocityS = forward[1] * body.speed + side[1] * body.lateralSpeed
    const approach =
      (velocityX - theirs[0] * car.speed) * hit.normalX +
      (velocityS - theirs[1] * car.speed) * hit.normalS
    if (approach >= 0) return
    const kick = -(1 + restitution) * approach * 0.5
    setVelocity(body, velocityX + hit.normalX * kick, velocityS + hit.normalS * kick)
    struck(body, -approach)
  }

  dispose() {
    this.scene.remove(this.model.group, this.shade)
    this.shade.geometry.dispose()
    this.shade.material.map?.dispose()
    this.shade.material.dispose()
    this.shade.dispose()
    this.tag.material.map?.dispose()
    this.tag.material.dispose()
    this.model.dispose()
  }
}

function checkerTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context)
    for (let i = 0; i < 32; i++)
      for (let j = 0; j < 4; j++) {
        context.fillStyle = (i + j) % 2 ? '#111111' : '#f4f4f4'
        context.fillRect(i * 16, j * 16, 16, 16)
      }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function gantry(world: World, s: number, label: string) {
  const road = world.road(s)
  const span = world.roadway.halfWidth + roadLayout.verge + 0.6
  const group = new THREE.Group()
  const post = new THREE.MeshStandardMaterial({ color: '#d8dade', roughness: 0.4, metalness: 0.6 })
  const banner = new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7 })
  const posts = new THREE.CylinderGeometry(0.22, 0.22, 7, 12)
  for (const side of [-1, 1]) {
    const mesh = new THREE.Mesh(posts, post)
    mesh.position.set(side * span, 3.5, 0)
    mesh.castShadow = true
    group.add(mesh)
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.6, 1.4, 0.3), [
    post,
    post,
    post,
    post,
    banner,
    banner,
  ])
  beam.position.y = 6.6
  beam.castShadow = true
  group.add(beam)
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(world.roadway.halfWidth * 2, 1.6),
    new THREE.MeshStandardMaterial({
      map: checkerTexture(),
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    }),
  )
  line.rotation.x = -Math.PI / 2
  line.position.y = 0.05
  line.receiveShadow = true
  group.add(line)
  const tag = nameTag(label, false)
  tag.scale.set(6, 1.5, 1)
  tag.position.y = 8.2
  group.add(tag)
  group.position.set(road.x, road.y, -s)
  group.rotation.y = road.yaw
  return {
    group,
    dispose() {
      group.removeFromParent()
      group.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Sprite) {
          object.geometry.dispose()
          const materials = Array.isArray(object.material) ? object.material : [object.material]
          for (const material of materials) {
            if ('map' in material) (material.map as THREE.Texture | null)?.dispose()
            material.dispose()
          }
        }
      })
    },
  }
}
