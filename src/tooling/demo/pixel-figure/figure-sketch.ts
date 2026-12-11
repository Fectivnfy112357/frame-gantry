import { figureRig } from '../../../../packages/engine/authoring/src/figure/rig.ts'
import { figureIk } from '../../../../packages/engine/authoring/src/figure/kinematics.ts'
import { formOffset } from '../../../../packages/engine/authoring/src/geometry/offset.ts'
import { pathAt, pathSpline } from '../../../../packages/engine/authoring/src/geometry/spline.ts'
import type { PathCmd } from '../../../../packages/engine/authoring/src/geometry/path.ts'
import { drawPixelScene, materialLight, widthScale, type ColorAdjustment, type Part, type WidthProfile } from '../pixel-paint/drawing.ts'
import { pixelShapes } from '../pixel-paint/shapes.ts'

type Joint = 'head' | 'crown' | 'neck' | 'chest' | 'hip' | 'collar' | 'waist' | 'skirt-hem' | 'chin'
  | 'face' | 'tie-tip' | `temple-${Side}` | `eye-${Side}` | `shoulder-${Side}`
  | `elbow-${Side}` | `hand-${Side}` | `thigh-${Side}` | `knee-${Side}`
  | `sleeve-top-${Side}` | `stocking-top-${Side}`
  | `ankle-${Side}` | `floor-${Side}` | `tress-${Side}` | `tress-sweep-${Side}` | `tress-turn-${Side}`
  | `heel-${Side}` | `toe-${Side}`
  | 'mouth'
type Side = 'left' | 'right'
type Point = { x: number; y: number }
type RibbonAttachment = { ribbon: string; along: number; side: 'left' | 'right' }
type Landmark = Joint | { from: Joint; to: Joint; fraction: number; extrapolate?: true; across?: number } | RibbonAttachment
type FrameScale = { width?: number; height?: number }
type Placement = { kind: 'frame'; at: Landmark; width: Width; height: Width; scale?: FrameScale; axisFrom?: Joint;
  opening?: { through: readonly Landmark[]; roundness: number } }
  | { kind: 'span'; from: Landmark; to: Landmark; width: Width; overlap: 'none' | 'join'; breadth?: number;
    profile?: WidthProfile; extent?: Range }
  | { kind: 'ribbon'; through: readonly Landmark[]; width: Width; profile: RibbonProfile; edges?: RibbonEdges;
    fork?: RibbonFork; spacing?: 'arc'; tipBend?: number; cutout?: { along: Range; across: BandAcross };
    guideWidths?: readonly { left: number; right: number }[]; tension?: number; segmentBows?: readonly number[] }
  | { kind: 'band'; on: string; along: Range; across: BandAcross; extend?: true }
  | { kind: 'panel'; on: string; along: Range; lane: 'left' | 'center' | 'right'; breadth: number }
  | { kind: 'panel-strip'; on: string; along: Range; from: Range; to: Range }
  | { kind: 'region'; through: readonly Landmark[]; roundness: number }
type Range = readonly [number, number]
type BandAcross = Range | { start: Range; middle: Range; end: Range }
  | { sections: readonly [Range, Range, Range, Range, Range] }
type RibbonEdges = { left: WidthProfile; right: WidthProfile }
type RibbonProfile = 'flowing' | 'tapered' | 'open-ended'
type RibbonFork = { depth: number; spread: number }
type Width = keyof typeof widths
type OutlineSides = { top?: number; right?: number; bottom?: number; left?: number }
const widths = { detail: .018, finger: .028, narrow: .045, limb: .067, sleeve: .105, face: .121,
  head: .142, torso: .167, skirt: .201, flowing: .232 } as const

type Piece = Omit<Part, 'parent' | 'offset' | 'at' | 'size' | 'rotation' | 'resolvedPath' | 'resolvedCutout' | 'shape' |
  'widthProfile' | 'materialCoordinates'> & (
  { placement: Extract<Placement, { kind: 'frame' | 'span' | 'panel' }>; shape: Part['shape'] }
  | { placement: Extract<Placement, { kind: 'ribbon' }>; shape?: never; materialFlow?: 'along-ribbon' }
  | { placement: Extract<Placement, { kind: 'band' }>; shape?: never; materialFlow?: 'along-ribbon' }
  | { placement: Extract<Placement, { kind: 'region' | 'panel-strip' }>; shape?: never }
)
type Gesture = 'rest' | 'touch-collar' | 'wave'
type ArmGuide = { gesture: Gesture; reach?: number; flare?: number; sleeve?: number }
interface Pose {
  weightShift?: number
  shoulderTilt?: number
  footSpread?: number
  kneeSpread?: number
  headTilt?: number
  faceTilt?: number
  headTurn?: number
  gazeHeight?: number
  footTurn?: number
  legs?: Partial<Record<Side, { kneeSpread?: number; footSpread?: number; kneeHeight?: number; landing?: number }>>
}
interface Draping {
  sweep?: number
  swing?: number
  drop?: number
  curl?: number
  tipDrop?: number
}

export interface FigureSketch {
  cols: number
  rows: number
  pitch: number
  edgeSampling?: 'hard' | 'area'
  coveragePhase?: 'grid' | 'center'
  colorLighting?: Parameters<typeof drawPixelScene>[0]['colorLighting']
  proportion: 'tall' | 'compact'
  bodyRatios?: { head?: number; shoulders?: number; legs?: number }
  fill?: number
  groundMargin?: number
  stance: 'relaxed' | 'balanced'
  hands: Record<Side, Gesture | ArmGuide>
  pose?: Pose
  draping?: Partial<Record<Side, Draping>>
  pieces: Piece[]
  palette?: 'stage' | 'graphite'
  paletteShift?: ColorAdjustment
  stockingTop?: Partial<Record<Side, number>>
}

export const figureSketchTools = {
  ...pixelShapes,
  materialLight,
  panelStrip: (on: string, along: Range, from: Range, to: Range = from):
    Extract<Placement, { kind: 'panel-strip' }> => ({ kind: 'panel-strip', on, along, from, to }),
  attach: (ribbon: string, options: Omit<RibbonAttachment, 'ribbon'>): RibbonAttachment =>
    ({ ribbon, ...options }),
  beside: (from: Joint, to: Joint, along: number, across: number): Landmark =>
    ({ from, to, fraction: along, across }),
  silhouette: ({ top = 0, right = 0, bottom = 0, left = 0 }: OutlineSides): NonNullable<Part['contour']> =>
    ({ radius: [0, 0, 0, 0], detail: [right, bottom, left, top] }),
  frame: (at: Landmark, width: Width, height = width): Extract<Placement, { kind: 'frame' }> =>
    ({ kind: 'frame', at, width, height }),
  resizeFrame: (placement: Extract<Placement, { kind: 'frame' }>, scale: FrameScale): Extract<Placement, { kind: 'frame' }> =>
    ({ ...placement, scale }),
  orientFrame: (placement: Extract<Placement, { kind: 'frame' }>, axisFrom: Joint): Extract<Placement, { kind: 'frame' }> =>
    ({ ...placement, axisFrom }),
  span: (from: Landmark, to: Landmark, width: Width, overlap: 'none' | 'join' = 'join',
    breadth = 1, profile?: WidthProfile): Extract<Placement, { kind: 'span' }> =>
    ({ kind: 'span', from, to, width, overlap, breadth, profile }),
  cover: (placement: Extract<Placement, { kind: 'span' }>, extent: Range): Extract<Placement, { kind: 'span' }> =>
    ({ ...placement, extent }),
  ribbon: (through: readonly Landmark[], width: Width, profile: RibbonProfile,
    edges?: RibbonEdges, fork?: RibbonFork): Extract<Placement, { kind: 'ribbon' }> =>
    ({ kind: 'ribbon', through, width, profile, edges, fork }),
  spaceRibbonByLength: (placement: Extract<Placement, { kind: 'ribbon' }>): Extract<Placement, { kind: 'ribbon' }> =>
    ({ ...placement, spacing: 'arc' }),
  pinRibbonWidths: (placement: Extract<Placement, { kind: 'ribbon' }>,
    guideWidths: readonly { left: number; right: number }[]): Extract<Placement, { kind: 'ribbon' }> =>
    ({ ...placement, guideWidths }),
  bendRibbonTip: (placement: Extract<Placement, { kind: 'ribbon' }>,
    amount: number): Extract<Placement, { kind: 'ribbon' }> => ({ ...placement, tipBend: amount }),
  bowRibbonSegments: (placement: Extract<Placement, { kind: 'ribbon' }>,
    amounts: readonly number[]): Extract<Placement, { kind: 'ribbon' }> => ({ ...placement, segmentBows: amounts }),
  shapeRibbonBends: (placement: Extract<Placement, { kind: 'ribbon' }>,
    tension: number): Extract<Placement, { kind: 'ribbon' }> => ({ ...placement, tension }),
  cutRibbon: (placement: Extract<Placement, { kind: 'ribbon' }>, along: Range, across: BandAcross):
    Extract<Placement, { kind: 'ribbon' }> => ({ ...placement, cutout: { along, across } }),
  band: (on: string, along: Range, across: BandAcross): Extract<Placement, { kind: 'band' }> =>
    ({ kind: 'band', on, along, across }),
  fringe: (on: string, along: Range, across: BandAcross): Extract<Placement, { kind: 'band' }> =>
    ({ kind: 'band', on, along, across, extend: true }),
  panel: (on: string, along: Range, lane: 'left' | 'center' | 'right',
    breadth: number): Extract<Placement, { kind: 'panel' }> =>
    ({ kind: 'panel', on, along, lane, breadth }),
  between: (from: Joint, to: Joint, fraction: number): Landmark => ({ from, to, fraction }),
  beyond: (from: Joint, to: Joint, extension: number): Landmark =>
    ({ from, to, fraction: 1 + extension, extrapolate: true }),
  region: (through: readonly Landmark[], roundness = 0): Extract<Placement, { kind: 'region' }> =>
    ({ kind: 'region', through, roundness }),
  openFrame: (placement: Extract<Placement, { kind: 'frame' }>,
    opening: Extract<Placement, { kind: 'region' }>): Extract<Placement, { kind: 'frame' }> =>
    ({ ...placement, opening }),
}

function mixPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function polygonPath(polygon: Point[]): PathCmd[] {
  const commands: PathCmd[] = polygon.map(({ x, y }, index) => [index === 0 ? 'M' : 'L', x, y])
  commands.push(['Z'])
  return commands
}

function regionPath(points: Point[], roundness: number): PathCmd[] {
  if (points.length < 3 || !(roundness >= 0 && roundness <= .45)) {
    throw new Error('A region needs at least three landmarks and roundness within [0, .45]')
  }
  if (roundness === 0) return polygonPath(points)
  const commands: PathCmd[] = []
  for (const [i, corner] of points.entries()) {
    const from = mixPoint(corner, points[(i + points.length - 1) % points.length], roundness)
    const to = mixPoint(corner, points[(i + 1) % points.length], roundness)
    commands.push([i === 0 ? 'M' : 'L', from.x, from.y], ['Q', corner.x, corner.y, to.x, to.y])
  }
  return [...commands, ['Z']]
}

function ribbonCoordinates(polygon: Point[]): NonNullable<Part['materialCoordinates']> {
  const left = polygon.slice(0, polygon.length / 2)
  const right = polygon.slice(left.length).reverse()
  const centers = left.map((point, i) => mixPoint(point, right[i], .5))
  return (x, y) => {
    let best = Infinity
    let along = 0
    let across = .5
    for (let i = 0; i < centers.length - 1; i++) {
      const a = centers[i]
      const b = centers[i + 1]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / Math.max(1e-9, dx * dx + dy * dy)))
      const center = mixPoint(a, b, t)
      const distance = (x - center.x) ** 2 + (y - center.y) ** 2
      if (distance >= best) continue
      best = distance
      const start = mixPoint(left[i], left[i + 1], t)
      const end = mixPoint(right[i], right[i + 1], t)
      const wx = end.x - start.x
      const wy = end.y - start.y
      across = Math.max(0, Math.min(1, ((x - start.x) * wx + (y - start.y) * wy) / Math.max(1e-9, wx * wx + wy * wy)))
      along = (i + t) / (centers.length - 1)
    }
    return [across, along]
  }
}

function splitTip(polygon: Point[], { depth, spread }: RibbonFork): Point[] {
  if (!(depth > 0 && depth <= .5 && spread > 0 && spread <= 1)) {
    throw new Error('Ribbon fork requires depth within (0, .5] and spread within (0, 1]')
  }
  const half = polygon.length / 2
  const root = (half - 1) * (1 - depth)
  const i = Math.floor(root)
  const left = mixPoint(polygon[i], polygon[i + 1], root - i)
  const right = mixPoint(polygon[polygon.length - 1 - i], polygon[polygon.length - 2 - i], root - i)
  const notch = mixPoint(left, right, .5)
  const maxOffset = Math.hypot(right.x - left.x, right.y - left.y) * spread / 2
  const outsideLeft = polygon.slice(0, i + 1)
  const outsideRight = polygon.slice(polygon.length - 1 - i).reverse()
  const insideLeft = [notch]
  const insideRight = [notch]
  // 两条分支共享原来的弯曲路径。沿每个截面逐渐打开缺口，末端各自收尖。
  for (let station = i + 1; station < half; station++) {
    const a = polygon[station]
    const b = polygon[polygon.length - 1 - station]
    const width = Math.hypot(b.x - a.x, b.y - a.y)
    const t = (station - root) / (half - 1 - root)
    const opening = maxOffset * t / Math.max(width, 1e-9)
    outsideLeft.push(mixPoint(a, b, -opening))
    outsideRight.push(mixPoint(a, b, 1 + opening))
    if (station < half - 1) {
      insideLeft.push(mixPoint(a, b, .5 * (1 - t) - opening))
      insideRight.push(mixPoint(a, b, .5 * (1 + t) + opening))
    }
  }
  return [...outsideLeft, ...insideLeft.reverse(), ...insideRight.slice(1), ...outsideRight.reverse()]
}

function bandPolygon(polygon: Point[], along: Range, across: BandAcross, extend = false): Point[] {
  if ('sections' in across && across.sections.length !== 5) {
    throw new Error('A segmented band needs five cross-sections')
  }
  const crossSections = 'sections' in across ? across.sections : 'start' in across
    ? [across.start, across.middle, across.end] as const
    : [across, across, across] as const
  if (!(along[0] >= 0 && along[0] < along[1] && along[1] <= 1)) {
    throw new Error('Band length interval must increase within [0, 1]')
  }
  const [min, max] = extend ? [-.75, 1.75] : [0, 1]
  for (const [start, end] of crossSections) {
    if (!(start >= min && start < end && end <= max)) throw new Error('Band width is outside its permitted range')
  }
  const last = polygon.length / 2 - 1
  const [start, end] = along.map((t) => t * last)
  const stations = [start]
  for (let i = Math.floor(start) + 1; i < end; i++) stations.push(i)
  if (stations.length === 1) stations.push((start + end) / 2)
  if ('sections' in across) {
    for (const fraction of [.25, .5, .75]) {
      const station = start + (end - start) * fraction
      if (!stations.includes(station)) stations.push(station)
    }
    stations.sort((a, b) => a - b)
  }
  stations.push(end)
  const [first, second, third, fourth, fifth] = crossSections
  const profile = (edge: 0 | 1): WidthProfile => fourth && fifth
    ? [first[edge], second[edge], third[edge], fourth[edge], fifth[edge]]
    : [first[edge], second[edge], third[edge]]
  const left = profile(0)
  const right = profile(1)
  const sections = stations.map((station) => {
    const i = Math.min(Math.floor(station), last - 1)
    const a = mixPoint(polygon[i], polygon[i + 1], station - i)
    const b = mixPoint(polygon[polygon.length - 1 - i], polygon[polygon.length - 2 - i], station - i)
    const t = (station - start) / (end - start)
    const taper = Math.min(1, t * 8, (1 - t) * 8)
    const lower = widthScale(left, t)
    const upper = widthScale(right, t)
    const middle = (lower + upper) / 2
    const half = (upper - lower) * taper / 2
    return [mixPoint(a, b, middle - half), mixPoint(a, b, middle + half)]
  })
  return [...sections.map(([left]) => left), ...sections.reverse().map(([, right]) => right)]
}

function figureAnchors({ cols, rows, proportion, bodyRatios, stance, hands, pose, draping, stockingTop, fill = .955,
  groundMargin = .013 }: FigureSketch) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 16 || rows < 16) {
    throw new Error('Figure canvas requires integer columns and rows of at least 16')
  }
  if (!(fill > 0 && fill <= 1)) throw new Error('Figure fill must be within (0, 1]')
  if (!(groundMargin >= 0 && groundMargin < 1)) throw new Error('Figure ground margin must be within [0, 1)')
  const height = rows * fill
  const { head: headSize = 1, shoulders: shoulderSize = 1, legs: legSize = 1 } = bodyRatios ?? {}
  if ([headSize, shoulderSize, legSize].some((value) => !Number.isFinite(value) || value < .75 || value > 1.25)) {
    throw new Error('Body ratio multipliers must be finite and within [.75, 1.25]')
  }
  const rig = figureRig({ proportions: { height, headRatio: (proportion === 'tall' ? .146 : .20) * headSize,
    shoulderRatio: (proportion === 'tall' ? .155 : .175) * shoulderSize,
    legRatio: (proportion === 'tall' ? .564 : .43) * legSize } })
  const floor = rows * (1 - groundMargin)
  const relaxed = stance === 'relaxed'
  const { weightShift = 0, shoulderTilt = 0, footSpread = 0, kneeSpread = 0,
    headTilt = 0, faceTilt = headTilt, headTurn = 0, gazeHeight = 0, footTurn = 0 } = pose ?? {}
  if ([weightShift, shoulderTilt, footSpread, kneeSpread, headTilt, faceTilt, headTurn, gazeHeight, footTurn]
    .some((value) => !Number.isFinite(value) || Math.abs(value) > 1)) {
    throw new Error('Figure pose controls must be finite and within [-1, 1]')
  }
  const translate = (name: string): Point => {
    const base = rig.joints[name]
    const sway = relaxed ? .014 * base.y - .068 * height * Math.sin(Math.PI * base.y / height) : 0
    return { x: cols * .50 + base.x + sway + .068 * height * weightShift * Math.sin(Math.PI * base.y / height),
      y: floor - base.y }
  }
  const head = translate('head')
  const headSpace = (tilt: number) => {
    const angle = tilt * Math.PI / 6
    const cosine = Math.cos(angle)
    const sine = Math.sin(angle)
    return (x: number, y: number): Point => ({
      x: head.x + height * headSize * (x * cosine - y * sine),
      y: head.y + height * headSize * (x * sine + y * cosine)
    })
  }
  const localHead = headSpace(headTilt)
  const localFace = headSpace(faceTilt)
  const faceTurn = .023 * headTurn
  const neck = translate('neck')
  const chest = translate('chest')
  const hip = translate('hip')
  const body: Partial<Record<Joint, Point>> = {
    head, neck, chest, hip, crown: localHead(0, -.075),
    face: localFace(faceTurn * .6, .015),
    mouth: localFace(.011 + faceTurn, .055),
    chin: localFace(faceTurn * .6, .075),
    collar: { x: neck.x, y: neck.y + .028 * height },
    waist: { x: hip.x - .011 * height, y: hip.y - .075 * height },
    'skirt-hem': { x: hip.x, y: hip.y + .055 * height },
    'tie-tip': { x: hip.x - .034 * height, y: hip.y - .122 * height }
  }
  const along = (start: Point, end: Point, t: number): Point =>
    ({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t })
  for (const side of ['left', 'right'] as const) {
    const d = side === 'left' ? -1 : 1
    const suffix = side === 'left' ? 'L' : 'R'
    const shoulder = translate('shoulder' + suffix)
    shoulder.y += d * .034 * height * shoulderTilt
    const ankle = translate('foot' + suffix)
    const sideFootSpread = pose?.legs?.[side]?.footSpread ?? footSpread
    const sideKneeSpread = pose?.legs?.[side]?.kneeSpread ?? kneeSpread
    const kneeHeight = pose?.legs?.[side]?.kneeHeight ?? 0
    const landing = pose?.legs?.[side]?.landing ?? 0
    if (![sideFootSpread, sideKneeSpread, kneeHeight, landing].every((value) => Number.isFinite(value) && Math.abs(value) <= 1)) {
      throw new Error('Leg pose controls must be finite and within [-1, 1]: ' + side)
    }
    ankle.x += ((relaxed ? (side === 'right' ? .041 : .038) : .008) + .041 * sideFootSpread) * height * d
    ankle.y -= .061 * height
    const thigh = { x: hip.x + .047 * height * d, y: hip.y }
    const knee = translate('knee' + suffix)
    knee.y -= .045 * height * kneeHeight
    knee.x += ((relaxed && side === 'right' ? .028 : 0) + d * .036 * sideKneeSpread) * height
    const handGuide = hands[side]
    const { gesture, reach: reachBias = 0, flare = 0, sleeve = .47 } = typeof handGuide === 'string'
      ? { gesture: handGuide }
      : handGuide
    if (![reachBias, flare].every((value) => Number.isFinite(value) && Math.abs(value) <= 1)
      || !(sleeve > 0 && sleeve < 1)) {
      throw new Error('Arm reach and flare must be within [-1, 1], sleeve within (0, 1): ' + side)
    }
    const target = gesture === 'touch-collar' ? { x: neck.x + .041 * height * d, y: neck.y + .067 * height }
      : gesture === 'wave' ? { x: shoulder.x + d * .149 * height, y: shoulder.y - .085 * height }
        : { x: shoulder.x + d * .036 * height, y: shoulder.y + .346 * height }
    const root: [number, number] = [shoulder.x, shoulder.y]
    const dx = (target.x - shoulder.x) * (1 + .30 * reachBias) + .06 * height * d * flare
    const dy = (target.y - shoulder.y) * (1 + .30 * reachBias)
    const distance = Math.hypot(dx, dy)
    // 投影到前视画面后，朝镜头弯起的手臂显示得更短。
    const lengths: [number, number] = gesture === 'touch-collar' ? [.137 * height, .133 * height]
      : [.179 * height, .174 * height]
    const reach = Math.min(1, (lengths[0] + lengths[1]) / distance)
    const hand: Point = { x: shoulder.x + dx * reach, y: shoulder.y + dy * reach }
    const { mid } = figureIk({ root, target: [hand.x, hand.y], lengths,
      poleHint: [shoulder.x + .3 * height * d, shoulder.y + .16 * height] })
    body[`temple-${side}`] = localHead(.065 * d, -.047)
    body[`eye-${side}`] = localFace(.027 * d * (1 - .25 * Math.abs(headTurn)) + faceTurn, .019 - .013 * gazeHeight)
    body[`shoulder-${side}`] = shoulder
    body[`elbow-${side}`] = mid
    body[`sleeve-top-${side}`] = along(shoulder, mid, sleeve)
    body[`hand-${side}`] = hand
    body[`thigh-${side}`] = thigh
    body[`knee-${side}`] = knee
    const sockStart = stockingTop?.[side] ?? .44
    if (!(sockStart > 0 && sockStart < 1)) throw new Error('Stocking top must be within (0, 1): ' + side)
    body[`stocking-top-${side}`] = along(thigh, knee, sockStart)
    body[`ankle-${side}`] = ankle
    const landingX = ankle.x + .065 * height * landing * d
    body[`floor-${side}`] = { x: landingX + .013 * height * d, y: floor - .017 * height }
    body[`heel-${side}`] = { x: landingX - .011 * height * d, y: floor - .022 * height }
    body[`toe-${side}`] = {
      x: landingX + (.025 + .025 * footTurn) * height * d,
      y: floor - (.014 - .008 * footTurn) * height
    }
    const { sweep = 0, swing = 0, drop = 0, curl = 0, tipDrop = 0 } = draping?.[side] ?? {}
    if ([sweep, swing, drop, curl, tipDrop].some((value) => !Number.isFinite(value) || Math.abs(value) > 1)) {
      throw new Error('Draping controls must be finite and within [-1, 1]: ' + side)
    }
    body[`tress-sweep-${side}`] = {
      x: cols * .50 + cols * ((relaxed && side === 'left' ? .26 : .30) + .12 * sweep) * d,
      y: hip.y + (.055 + .13 * drop) * height
    }
    body[`tress-turn-${side}`] = {
      x: cols * .50 + cols * ((relaxed && side === 'left' ? .31 : .265) + .12 * swing) * d,
      y: floor - (.22 - .07 * drop) * height
    }
    body[`tress-${side}`] = {
      x: cols * .50 + cols * (.40 + .10 * curl) * d, y: floor - (.13 - .08 * drop - .13 * tipDrop) * height
    }
  }
  return { anchors: body as Record<Joint, Point>, height }
}

export function compileFigureSketch(sketch: FigureSketch) {
  const { anchors, height } = figureAnchors(sketch)
  const attachments = new Map<string, (landmark: RibbonAttachment) => { point: Point; width: number }>()
  const attached = (landmark: RibbonAttachment) => {
    const locate = attachments.get(landmark.ribbon)
    if (!locate) throw new Error('Attachment requires an earlier uncut ribbon: ' + landmark.ribbon)
    if (!(landmark.along > 0 && landmark.along < 1) || !['left', 'right'].includes(landmark.side)) {
      throw new Error('Attachment requires an interior arc fraction and a side')
    }
    return locate(landmark)
  }
  const resolve = (landmark: Landmark): Point => {
    if (typeof landmark === 'string') return anchors[landmark]
    if ('ribbon' in landmark) return attached(landmark).point
    const [min, max] = landmark.extrapolate ? [1, 2] : [0, 1]
    if (!(landmark.fraction >= min && landmark.fraction <= max)) {
      throw new Error('Landmark fraction is outside its permitted range')
    }
    const from = anchors[landmark.from]
    const to = anchors[landmark.to]
    const point = mixPoint(from, to, landmark.fraction)
    const across = landmark.across ?? 0
    if (!Number.isFinite(across) || Math.abs(across) > 1) {
      throw new Error('Landmark lateral fraction must be within [-1, 1]')
    }
    return { x: point.x - (to.y - from.y) * across, y: point.y + (to.x - from.x) * across }
  }
  const ribbons = new Map<string, Point[]>()
  const spans = new Map<string, { center: Point; angle: number; width: number; length: number; profile?: WidthProfile }>()
  const parts: Part[] = sketch.pieces.map(({ placement, ...part }) => {
    if (placement.kind === 'region') {
      const points = placement.through.map(resolve)
      return { ...part, shape: 'oval', size: [1, 1], coverageSamples: 4,
        resolvedPath: regionPath(points, placement.roundness) }
    }
    if (placement.kind === 'panel-strip') {
      const span = spans.get(placement.on)
      if (!span) throw new Error('A panel strip requires an earlier unclipped span: ' + part.id)
      const [start, end] = placement.along
      if (!(start >= 0 && start < end && end <= 1) || [placement.from, placement.to].some(([left, right]) =>
        !(left >= 0 && left < right && right <= 1))) {
        throw new Error('Panel strip intervals must increase within [0, 1]: ' + part.id)
      }
      const cos = Math.cos(span.angle)
      const sin = Math.sin(span.angle)
      const sections = Array.from({ length: 9 }, (_, i) => {
        const fraction = i / 8
        const t = start + (end - start) * fraction
        const width = span.width * (span.profile ? widthScale(span.profile, t) : 1)
        const dy = (t - .5) * span.length
        return placement.from.map((edge, j) => {
          const dx = (edge + (placement.to[j] - edge) * fraction - .5) * width
          return { x: span.center.x + dx * cos - dy * sin, y: span.center.y + dx * sin + dy * cos }
        })
      })
      const polygon = [...sections.map(([left]) => left), ...sections.reverse().map(([, right]) => right)]
      return { ...part, shape: 'oval', size: [1, 1], coverageSamples: 4, clipTo: placement.on,
        resolvedPath: polygonPath(polygon) }
    }
    if (placement.kind === 'panel') {
      const span = spans.get(placement.on)
      if (!span || !part.shape) throw new Error('A panel requires a shape and an earlier unclipped span: ' + part.id)
      const [start, end] = placement.along
      if (!(start >= 0 && start < end && end <= 1 && placement.breadth > 0 && placement.breadth <= 1)) {
        throw new Error('Panel range and breadth must fit within the parent span: ' + part.id)
      }
      const t = (start + end) / 2
      const panelWidth = span.width * (span.profile ? widthScale(span.profile, t) : 1)
      const lane = placement.lane === 'left' ? -1 : placement.lane === 'right' ? 1 : 0
      const dx = lane * panelWidth * (1 - placement.breadth) * .32
      const dy = (t - .5) * span.length
      const x = span.center.x + dx * Math.cos(span.angle) - dy * Math.sin(span.angle)
      const y = span.center.y + dx * Math.sin(span.angle) + dy * Math.cos(span.angle)
      return { ...part, shape: part.shape, clipTo: placement.on, coverageSamples: 4,
        rotation: span.angle * 180 / Math.PI,
        size: [placement.breadth * panelWidth / sketch.cols, (end - start) * span.length / sketch.rows],
        offset: [x / sketch.cols - .5, y / sketch.rows - .5] }
    }
    if (placement.kind === 'band') {
      const parent = ribbons.get(placement.on)
      if (!parent) throw new Error('A band requires an earlier unclipped ribbon: ' + placement.on)
      return { ...part, shape: 'oval', size: [1, 1], coverageSamples: 4,
        ...('materialFlow' in part && part.materialFlow === 'along-ribbon'
          ? { materialCoordinates: ribbonCoordinates(parent) } : {}),
        clipTo: placement.extend ? part.clipTo : placement.on,
        resolvedPath: polygonPath(bandPolygon(parent, placement.along, placement.across, placement.extend)) }
    }
    const width = widths[placement.width] * height
    if (placement.kind === 'ribbon') {
      const guide = placement.through.map(resolve)
      const firstLandmark = placement.through[0]
      const root = typeof firstLandmark === 'object' && 'ribbon' in firstLandmark ? attached(firstLandmark) : undefined
      const bend = placement.tipBend ?? 0
      if (!Number.isFinite(bend) || Math.abs(bend) > 1) {
        throw new Error('Ribbon tip bend must be within [-1, 1]: ' + part.id)
      }
      const segments = 10
      const spline = pathSpline({ points: guide, segments, tension: placement.tension })
      const bows = placement.segmentBows
      if (bows && (bows.length !== guide.length - 1 || Array.from(bows).some((amount) =>
        !Number.isFinite(amount) || Math.abs(amount) > 1))) {
        throw new Error('Ribbon requires one bow within [-1, 1] per segment: ' + part.id)
      }
      for (let section = 0; section < guide.length - 1; section++) {
        const bow = (bows?.[section] ?? 0) + (section === guide.length - 2 ? bend : 0)
        if (!bow) continue
        const start = guide[section]
        const tip = guide[section + 1]
        const first = section * segments
        // 位移和导数在两端都为零，保留原样条的连接方向。
        for (let index = 1; index < segments; index++) {
          const amount = .55 * bow * Math.sin(Math.PI * index / segments) ** 2
          const point = spline.points[first + index]
          spline.points[first + index] = {
            x: point.x - (tip.y - start.y) * amount, y: point.y + (tip.x - start.x) * amount
          }
        }
      }
      const points = placement.spacing === 'arc'
        ? spline.points.map((_, i, samples) => pathAt({ points: spline.points, s: i / (samples.length - 1) }).position)
        : spline.points
      const widths = points.map((_, index) => {
        const t = index / (points.length - 1)
        const shape = placement.profile === 'open-ended' ? 1 : placement.profile === 'flowing'
          ? Math.sin(Math.PI * t) ** .73 * (.35 + .80 * t)
          : Math.sin(Math.PI * t) ** 1.4 * (1 - .42 * t)
        const halfWidth = Math.max(.07, .5 * width * shape)
        if (!root) return halfWidth
        const join = Math.max(0, 1 - t * 4)
        return halfWidth * (1 - join) + Math.min(root.width, .5 * width) * join
      })
      const outline = (profile?: WidthProfile) => formOffset({ path: points,
        widths: profile ? widths.map((w, i) => Math.max(.07, w * widthScale(profile, i / (points.length - 1))))
          : widths }).polygons[0]
      if (placement.edges && [placement.edges.left, placement.edges.right].some((profile) =>
        ![3, 5].includes(profile.length) || profile.some((scale) => !Number.isFinite(scale) || scale < 0))) {
        throw new Error('Each ribbon edge needs three or five finite, non-negative width scales: ' + part.id)
      }
      const guideWidths = placement.guideWidths
      if (guideWidths && (guideWidths.length !== guide.length || guideWidths.some(({ left, right }) =>
        !Number.isFinite(left) || left < 0 || !Number.isFinite(right) || right < 0))) {
        throw new Error('Ribbon requires two non-negative widths per landmark: ' + part.id)
      }
      const stations = [0]
      if (guideWidths && placement.spacing === 'arc') {
        let distance = 0
        for (let i = 1; i < spline.points.length; i++) {
          const from = spline.points[i - 1]
          const to = spline.points[i]
          distance += Math.hypot(to.x - from.x, to.y - from.y)
          if (i % segments === 0) stations.push(distance)
        }
        for (let i = 1; i < stations.length; i++) stations[i] /= distance
      } else if (guideWidths) {
        for (let i = 1; i < guide.length; i++) stations.push(i / (guide.length - 1))
      }
      const pinnedOutline = (side: Side, controls: NonNullable<typeof guideWidths>) => formOffset({ path: points, widths: widths.map((w, i) => {
        const t = i / (points.length - 1)
        const next = stations.findIndex((station) => station >= t && station > 0)
        const from = Math.max(1, next) - 1
        const fraction = (t - stations[from]) / (stations[from + 1] - stations[from])
        const scale = controls[from][side] + (controls[from + 1][side] - controls[from][side]) * fraction
        return Math.max(.07, w * scale)
      }) }).polygons[0]
      const polygon = guideWidths
        ? [...pinnedOutline('left', guideWidths).slice(0, points.length),
            ...pinnedOutline('right', guideWidths).slice(points.length)]
        : placement.edges
        ? [...outline(placement.edges.left).slice(0, points.length), ...outline(placement.edges.right).slice(points.length)]
        : outline()
      if (!part.clipTo) ribbons.set(part.id, polygon)
      if (!part.clipTo && !placement.cutout && !placement.fork) {
        const axis = spline.points
        const distance = [0]
        for (let i = 1; i < axis.length; i++) {
          distance.push(distance[i - 1] + Math.hypot(axis[i].x - axis[i - 1].x, axis[i].y - axis[i - 1].y))
        }
        attachments.set(part.id, ({ along, side }) => {
          const target = along * distance[distance.length - 1]
          const next = distance.findIndex((value) => value > target)
          if (next < 1) throw new Error('Cannot attach to a ribbon with no length: ' + part.id)
          const t = (target - distance[next - 1]) / (distance[next] - distance[next - 1])
          const center = mixPoint(axis[next - 1], axis[next], t)
          const station = placement.spacing === 'arc' ? along * (points.length - 1) : next - 1 + t
          const index = Math.min(points.length - 2, Math.floor(station))
          const edgeIndex = side === 'left' ? index : polygon.length - 1 - index
          const neighbor = side === 'left' ? edgeIndex + 1 : edgeIndex - 1
          const edge = mixPoint(polygon[edgeIndex], polygon[neighbor], station - index)
          return { point: mixPoint(center, edge, .55), width: Math.hypot(edge.x - center.x, edge.y - center.y) }
        })
      }
      return { ...part, shape: 'oval', size: [1, 1], coverageSamples: 4,
        ...(root && typeof firstLandmark === 'object' && 'ribbon' in firstLandmark &&
          !part.clipTo && !placement.cutout && (part.opacity ?? 1) === 1 && !part.feather
          ? { joinsOutlineWith: firstLandmark.ribbon } : {}),
        ...(placement.cutout ? { resolvedCutout: polygonPath(bandPolygon(polygon,
          placement.cutout.along, placement.cutout.across)) } : {}),
        ...('materialFlow' in part && part.materialFlow === 'along-ribbon' ? { materialCoordinates: ribbonCoordinates(polygon) } : {}),
        resolvedPath: polygonPath(placement.fork ? splitTip(polygon, placement.fork) : polygon) }
    }
    if (!part.shape) throw new Error('A frame or span requires a shape: ' + part.id)
    if (placement.kind === 'frame') {
      const at = resolve(placement.at)
      const origin = placement.axisFrom ? anchors[placement.axisFrom] : undefined
      const primary = typeof placement.at === 'string' ? placement.at : 'from' in placement.at ? placement.at.from : ''
      const onHead = /^(head|crown|face|chin|mouth|temple-|eye-)/.test(primary)
      const onFace = /^(face|chin|mouth|eye-)/.test(primary)
      const headTilt = sketch.pose?.headTilt ?? 0
      const tilt = onFace ? sketch.pose?.faceTilt ?? headTilt : onHead ? headTilt : 0
      const scale = onHead ? sketch.bodyRatios?.head ?? 1 : 1
      const { width: across = 1, height: along = 1 } = placement.scale ?? {}
      if (![across, along].every((value) => Number.isFinite(value) && value > 0)) {
        throw new Error('Frame scale must be positive and finite: ' + part.id)
      }
      return { ...part, shape: part.shape,
        ...(placement.opening ? { resolvedCutout: regionPath(
          placement.opening.through.map(resolve), placement.opening.roundness) } : {}),
        size: [width * scale * across / sketch.cols, widths[placement.height] * height * scale * along / sketch.rows],
        offset: [at.x / sketch.cols - .5, at.y / sketch.rows - .5], coverageSamples: 4,
        rotation: origin ? Math.atan2(at.y - origin.y, at.x - origin.x) * 180 / Math.PI
          : tilt * 30 }
    }
    const [start, end] = placement.extent ?? [0, 1]
    if (!(start >= -.5 && start < end && end <= 1.5)) {
      throw new Error('Span extent must increase within [-.5, 1.5]: ' + part.id)
    }
    const first = resolve(placement.from)
    const last = resolve(placement.to)
    const from = start === 0 ? first : mixPoint(first, last, start)
    const to = end === 1 ? last : mixPoint(first, last, end)
    const dx = to.x - from.x
    const dy = to.y - from.y
    const breadth = placement.breadth ?? 1
    if (!Number.isFinite(breadth) || breadth <= 0) throw new Error('Span breadth must be positive and finite: ' + part.id)
    if (placement.profile && (![3, 5].includes(placement.profile.length)
      || placement.profile.some((value) => !Number.isFinite(value) || value <= 0))) {
      throw new Error('A span profile needs three or five finite, positive width scales: ' + part.id)
    }
    const length = Math.hypot(dx, dy) + (placement.overlap === 'join' ? width * breadth * .28 : 0)
    if (!part.clipTo) spans.set(part.id, { center: mixPoint(from, to, .5), angle: -Math.atan2(dx, dy),
      width: width * breadth, length, profile: placement.profile })
    return { ...part, shape: part.shape, size: [width * breadth / sketch.cols, length / sketch.rows],
      offset: [(from.x + to.x) / (2 * sketch.cols) - .5, (from.y + to.y) / (2 * sketch.rows) - .5],
      rotation: -Math.atan2(dx, dy) * 180 / Math.PI, coverageSamples: 4, widthProfile: placement.profile }
  })
  const colorAdjustment: ColorAdjustment = sketch.palette === 'stage'
    ? { cyan: [-19, .18, .045], ink: [-19, -.12, -.095], linen: [-105, -.01, -.09], blue: [-18, -.01, -.02] }
    : { cyan: [17, -.25, -.06], ink: [0, -.20, -.025], linen: [0, -.06, -.045] }
  for (const role of Object.keys(sketch.paletteShift ?? {}) as (keyof ColorAdjustment)[]) {
    const shift = sketch.paletteShift?.[role]
    if (!shift) continue
    if (shift.some((value, index) => !Number.isFinite(value) || Math.abs(value) > (index === 0 ? 180 : 1))) {
      throw new Error('Palette role shifts must be finite and fit the HSL component ranges: ' + role)
    }
    const [hue, saturation, lightness] = colorAdjustment[role] ?? [0, 0, 0]
    colorAdjustment[role] = [hue + shift[0], saturation + shift[1], lightness + shift[2]]
  }
  return { cells: sketch.cols, rows: sketch.rows, pitch: sketch.pitch, background: '#ffffff', grid: false,
    parts: sketch.colorLighting ? parts.map((part): Part => ({ ...part, materialSampling: 'area' })) : parts,
    colorAdjustment, edgeSampling: sketch.edgeSampling, coveragePhase: sketch.coveragePhase,
    continuousColor: Boolean(sketch.colorLighting), colorLighting: sketch.colorLighting }
}

export function renderFigureSketch(sketch: FigureSketch) {
  return drawPixelScene(compileFigureSketch(sketch))
}
