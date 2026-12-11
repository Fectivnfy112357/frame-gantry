import { figureRig } from '../../../../packages/engine/authoring/src/figure/rig.ts'
import { figureIk } from '../../../../packages/engine/authoring/src/figure/kinematics.ts'
import { drawPixelScene, type ColorAdjustment, type Part } from '../pixel-paint/drawing.ts'
import { pixelShapes } from '../pixel-paint/shapes.ts'

type Joint = 'head' | 'neck' | 'chest' | 'hip' | 'collar' | 'waist' | 'skirt-hem' | 'chin'
  | 'face' | 'tie-tip' | `temple-${Side}` | `eye-${Side}` | `shoulder-${Side}`
  | `elbow-${Side}` | `hand-${Side}` | `thigh-${Side}` | `knee-${Side}`
  | `sleeve-top-${Side}` | `stocking-top-${Side}`
  | `ankle-${Side}` | `floor-${Side}` | `tress-${Side}` | 'mouth'
type Side = 'left' | 'right'
type Point = { x: number; y: number }
type Placement = { kind: 'frame'; at: Joint; width: Width; height: Width }
  | { kind: 'span'; from: Joint; to: Joint; width: Width; overlap: 'none' | 'join' }
type Width = keyof typeof widths
const widths = { detail: .018, finger: .028, narrow: .045, limb: .067, sleeve: .105, face: .121,
  head: .142, torso: .167, skirt: .201, flowing: .232 } as const

type Piece = Omit<Part, 'parent' | 'offset' | 'at' | 'size' | 'rotation'> & { placement: Placement }
type Gesture = 'rest' | 'touch-collar' | 'wave'

export interface FigureSketch {
  cols: number
  rows: number
  pitch: number
  proportion: 'tall' | 'compact'
  stance: 'relaxed' | 'balanced'
  hands: Record<Side, Gesture>
  pieces: Piece[]
  palette?: 'stage' | 'graphite'
}

export const figureSketchTools = {
  ...pixelShapes,
  frame: (at: Joint, width: Width, height = width): Placement => ({ kind: 'frame', at, width, height }),
  span: (from: Joint, to: Joint, width: Width, overlap: 'none' | 'join' = 'join'): Placement =>
    ({ kind: 'span', from, to, width, overlap })
}

function figureAnchors({ cols, rows, proportion, stance, hands }: FigureSketch) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 16 || rows < 16) {
    throw new Error('Figure canvas requires integer columns and rows of at least 16')
  }
  const height = rows * .955
  const rig = figureRig({ proportions: { height, headRatio: proportion === 'tall' ? .146 : .20,
    shoulderRatio: proportion === 'tall' ? .155 : .175, legRatio: proportion === 'tall' ? .564 : .43 } })
  const floor = rows * .987
  const relaxed = stance === 'relaxed'
  const translate = (name: string): Point => {
    const base = rig.joints[name]
    const sway = relaxed ? .014 * base.y - .068 * height * Math.sin(Math.PI * base.y / height) : 0
    return { x: cols * .50 + base.x + sway, y: floor - base.y }
  }
  const head = translate('head')
  const neck = translate('neck')
  const chest = translate('chest')
  const hip = translate('hip')
  const body: Partial<Record<Joint, Point>> = {
    head, neck, chest, hip,
    face: { x: head.x, y: head.y + .015 * height },
    mouth: { x: head.x + .011 * height, y: head.y + .055 * height },
    chin: { x: head.x, y: head.y + .075 * height },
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
    const ankle = translate('foot' + suffix)
    ankle.x += (relaxed ? (side === 'right' ? .041 : .038) : .008) * height * d
    ankle.y -= .061 * height
    const thigh = { x: hip.x + .047 * height * d, y: hip.y }
    const knee = translate('knee' + suffix)
    knee.x += (relaxed && side === 'right' ? .028 : 0) * height
    const gesture = hands[side]
    const target = gesture === 'touch-collar' ? { x: neck.x + .041 * height * d, y: neck.y + .067 * height }
      : gesture === 'wave' ? { x: shoulder.x + d * .149 * height, y: shoulder.y - .085 * height }
        : { x: shoulder.x + d * .042 * height, y: shoulder.y + .323 * height }
    const root: [number, number] = [shoulder.x, shoulder.y]
    const dx = target.x - shoulder.x
    const dy = target.y - shoulder.y
    const distance = Math.hypot(dx, dy)
    const reach = Math.min(1, (.17 + .16) * height / distance)
    const hand: Point = { x: shoulder.x + dx * reach, y: shoulder.y + dy * reach }
    const { mid } = figureIk({ root, target: [hand.x, hand.y], lengths: [.17 * height, .16 * height],
      poleHint: [shoulder.x + .3 * height * d, shoulder.y + .16 * height] })
    body[`temple-${side}`] = { x: head.x + .065 * height * d, y: head.y - .047 * height }
    body[`eye-${side}`] = { x: head.x + .027 * height * d, y: head.y + .019 * height }
    body[`shoulder-${side}`] = shoulder
    body[`elbow-${side}`] = mid
    body[`sleeve-top-${side}`] = along(shoulder, mid, .47)
    body[`hand-${side}`] = hand
    body[`thigh-${side}`] = thigh
    body[`knee-${side}`] = knee
    body[`stocking-top-${side}`] = along(thigh, knee, .44)
    body[`ankle-${side}`] = ankle
    body[`floor-${side}`] = { x: ankle.x + .013 * height * d, y: floor - .017 * height }
    body[`tress-${side}`] = { x: cols * .50 + cols * .35 * d, y: floor - .14 * height }
  }
  return { anchors: body as Record<Joint, Point>, height }
}

export function compileFigureSketch(sketch: FigureSketch) {
  const { anchors, height } = figureAnchors(sketch)
  const parts: Part[] = sketch.pieces.map(({ placement, ...part }) => {
    const width = widths[placement.width] * height
    if (placement.kind === 'frame') {
      const at = anchors[placement.at]
      return { ...part, size: [width / sketch.cols, widths[placement.height] * height / sketch.rows],
        offset: [at.x / sketch.cols - .5, at.y / sketch.rows - .5], coverageSamples: 4 }
    }
    const from = anchors[placement.from]
    const to = anchors[placement.to]
    const dx = to.x - from.x
    const dy = to.y - from.y
    const length = Math.hypot(dx, dy) + (placement.overlap === 'join' ? width * .28 : 0)
    return { ...part, size: [width / sketch.cols, length / sketch.rows],
      offset: [(from.x + to.x) / (2 * sketch.cols) - .5, (from.y + to.y) / (2 * sketch.rows) - .5],
      rotation: -Math.atan2(dx, dy) * 180 / Math.PI, coverageSamples: 4 }
  })
  const colorAdjustment: ColorAdjustment = sketch.palette === 'stage'
    ? { cyan: [-19, .18, .045], ink: [-19, -.12, -.095], linen: [-105, -.01, -.09], blue: [-18, -.01, -.02] }
    : { cyan: [17, -.25, -.06], ink: [0, -.20, -.025], linen: [0, -.06, -.045] }
  return { cells: sketch.cols, rows: sketch.rows, pitch: sketch.pitch, background: '#ffffff', grid: false,
    parts, colorAdjustment }
}

export function renderFigureSketch(sketch: FigureSketch) {
  return drawPixelScene(compileFigureSketch(sketch))
}
