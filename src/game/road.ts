export const roadLayout = {
  shoulder: 0.4,
  verge: 0.8,
  surfaceRecess: 0.02,
  railGap: 0.4,
  railHeight: 0.78,
  railSegmentLength: 5,
  edgeWidth: 0.14,
  centerWidth: 0.12,
  dashLength: 3,
  dashPeriod: 12,
  rowSpacing: 1.25,
}

export const roadWidths = ['narrow', 'normal', 'wide'] as const
export type RoadWidth = (typeof roadWidths)[number] | 'race'

export interface Roadway {
  halfWidth: number
  edgeInset: number
  lane: number
  railOffset: number
  widening: number
}

const slimmest = 3

function roadway(halfWidth: number, edgeInset: number, lane: number): Roadway {
  return {
    halfWidth,
    edgeInset,
    lane,
    railOffset: halfWidth + roadLayout.railGap,
    widening: halfWidth - slimmest,
  }
}

export const roadways: Record<RoadWidth, Roadway> = {
  narrow: roadway(slimmest, 0.14, 1.5),
  normal: roadway(4, 0.14, 2),
  wide: roadway(5.5, 1.3, 2.1),
  race: roadway(9, 1.3, 4),
}

export function guardrailAt(
  world: { guardrail(s: number, side: number): boolean },
  s: number,
  side: number,
) {
  const midpoint =
    (Math.floor(s / roadLayout.railSegmentLength) + 0.5) * roadLayout.railSegmentLength
  return world.guardrail(midpoint, side)
}

export interface RoadSample {
  x: number
  y: number
  dx: number
  dy: number
  yaw: number
  bank: number
}

export const roadProfile = {
  crown: 0.025,
  crest: 0.5,
  superelevation: 0.065,
  bankGain: 10,
  bankRun: 15,
  blend: 0.012,
}

export function superelevation(curvature: number) {
  const { superelevation: most, bankGain } = roadProfile
  return most * Math.tanh((curvature * bankGain) / most)
}

function softMax(a: number, b: number) {
  const gap = a - b
  return (a + b + Math.sqrt(gap * gap + roadProfile.blend * roadProfile.blend)) / 2
}

function crossShape(bank: number) {
  const lean = Math.abs(bank)
  const inner = softMax(roadProfile.crown, lean)
  const outer = lean - softMax(0, roadProfile.crown - lean)
  return { tilt: (Math.sign(bank) * (inner + outer)) / 2, tent: (outer - inner) / 2 }
}

export function crossfall(bank: number, distance: number) {
  const { tilt, tent } = crossShape(bank)
  const reach = Math.abs(distance)
  const crest = roadProfile.crest
  return -tilt * distance + tent * (reach - crest + crest * Math.exp(-reach / crest))
}

export function crossGradient(bank: number, distance: number) {
  const { tilt, tent } = crossShape(bank)
  return (
    -tilt + tent * Math.sign(distance) * (1 - Math.exp(-Math.abs(distance) / roadProfile.crest))
  )
}

export const profileColumns = [-2, -1, 0, 1, 2].map((step) => step * roadProfile.crest)

export function profileReach(roadway: Roadway) {
  return roadway.halfWidth + roadLayout.verge
}

export function roadLevel(road: RoadSample, distance: number, roadway: Roadway) {
  const reach = profileReach(roadway)
  return road.y + crossfall(road.bank, Math.max(-reach, Math.min(reach, distance)))
}

export function roadPoint(road: RoadSample, s: number, distance: number) {
  return {
    x: road.x + Math.cos(road.yaw) * distance,
    y: road.y,
    s: s + Math.sin(road.yaw) * distance,
  }
}

export function roadCoordinates(
  world: { road(s: number): RoadSample },
  x: number,
  s: number,
  start?: RoadSample,
) {
  let along = s
  let road = start ?? world.road(along)
  for (let iteration = 0; iteration < 5; iteration++) {
    const correction = ((x - road.x) * road.dx + s - along) / (1 + road.dx * road.dx)
    if (Math.abs(correction) < 0.000001) break
    along += correction
    road = world.road(along)
  }
  return {
    road,
    s: along,
    distance: (x - road.x) * Math.cos(road.yaw) + (s - along) * Math.sin(road.yaw),
  }
}
