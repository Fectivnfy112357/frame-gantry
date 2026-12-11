import { fail } from '../errors.ts'
import { at, type Pt, type Poly } from '../types.ts'
import { pathAt, pathSpline } from '../geometry/spline.ts'

type Interval = readonly [number, number]
type Anchor =
  string | { from: string; to: string; at: number; across?: number } | { ribbon: string; at: number; across?: number }

export interface RibbonScene {
  anchors: Readonly<Record<string, Pt>>
  pieces: readonly (
    | { id: string; through: readonly Anchor[]; widths: readonly Interval[]; bend?: number }
    | { id: string; ribbon: string; along?: Interval; across: Interval }
    | { id: string; region: readonly Anchor[] }
  )[]
}

interface Ribbon {
  axis: Poly
  widths: readonly Interval[]
}

function range(pair: Interval, label: string): void {
  if (!(pair[0] >= 0 && pair[0] < pair[1] && pair[1] <= 1)) {
    fail('E_AUTHORING_RIBBON_RANGE', label, 'interval must increase within [0, 1]')
  }
}

function cross(ribbon: Ribbon, s: number) {
  const p = pathAt({ points: ribbon.axis, s })
  const index = s * (ribbon.widths.length - 1)
  const lower = Math.min(Math.floor(index), ribbon.widths.length - 2)
  const from = at(ribbon.widths, lower)
  const to = at(ribbon.widths, lower + 1)
  const t = index - lower
  const width = (side: 0 | 1) => from[side] + (to[side] - from[side]) * t
  const point = (across: number): Pt => {
    const lateral = -width(0) + across * (width(0) + width(1))
    return { x: p.position.x + p.tangent.y * lateral, y: p.position.y - p.tangent.x * lateral }
  }
  return point
}

/** 装配按声明顺序进行，分支与色带引用先声明的截面。输出为栅格层可消费的轮廓。 */
export function solveRibbons(scene: RibbonScene): Array<{ id: string; contour: Poly; clipTo?: string }> {
  const ribbons = new Map<string, Ribbon>()
  const ids = new Set<string>()
  const getRibbon = (id: string): Ribbon => {
    const parent = ribbons.get(id)
    if (!parent) fail('E_AUTHORING_RIBBON_REFERENCE', '/pieces', 'unknown earlier ribbon ' + id)
    return parent
  }
  const named = (name: string): Pt => {
    const point = Object.hasOwn(scene.anchors, name) ? scene.anchors[name] : undefined
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y))
      fail('E_AUTHORING_RIBBON_REFERENCE', '/anchors', 'missing or invalid anchor ' + name)
    return point
  }
  const resolve = (anchor: Anchor): Pt => {
    if (typeof anchor === 'string') return named(anchor)
    const lateral = anchor.across ?? ('ribbon' in anchor ? 0.5 : 0)
    if (!(anchor.at >= 0 && anchor.at <= 1 && lateral >= -1 && lateral <= 1))
      fail('E_AUTHORING_RIBBON_RANGE', '/pieces', 'anchor fractions outside supported range')
    if ('ribbon' in anchor) {
      if (lateral < 0)
        fail('E_AUTHORING_RIBBON_RANGE', '/pieces', 'ribbon cross-section fraction must be within [0, 1]')
      return cross(getRibbon(anchor.ribbon), anchor.at)(lateral)
    }
    const a = named(anchor.from)
    const b = named(anchor.to)
    return {
      x: a.x + (b.x - a.x) * anchor.at - (b.y - a.y) * lateral,
      y: a.y + (b.y - a.y) * anchor.at + (b.x - a.x) * lateral
    }
  }
  return scene.pieces.map((piece) => {
    if (!piece.id || ids.has(piece.id))
      fail('E_AUTHORING_RIBBON_REFERENCE', '/pieces', 'piece IDs must be unique and nonempty')
    ids.add(piece.id)
    if ('region' in piece) {
      if (piece.region.length < 3) fail('E_AUTHORING_RIBBON_INPUT', '/pieces', 'region requires three anchors')
      return { id: piece.id, contour: piece.region.map(resolve) }
    }
    if ('ribbon' in piece) {
      const ribbon = getRibbon(piece.ribbon)
      const along = piece.along ?? [0, 1]
      range(along, '/along')
      range(piece.across, '/across')
      const sections = Array.from({ length: 33 }, (_, i) => cross(ribbon, along[0] + ((along[1] - along[0]) * i) / 32))
      const contour = [...sections.map((s) => s(piece.across[0])), ...sections.reverse().map((s) => s(piece.across[1]))]
      return { id: piece.id, contour, clipTo: piece.ribbon }
    }
    if (
      piece.through.length < 2 ||
      piece.through.length > 32 ||
      piece.widths.length < 2 ||
      piece.widths.length > 32 ||
      piece.widths.some((pair) => pair.length !== 2 || pair.some((width) => !Number.isFinite(width) || width <= 0))
    ) {
      fail('E_AUTHORING_RIBBON_INPUT', '/pieces', 'ribbon requires 2–32 anchors and positive half-width pairs')
    }
    if (piece.bend !== undefined && !(piece.bend >= 0 && piece.bend <= 1))
      fail('E_AUTHORING_RIBBON_RANGE', '/bend', 'bend must be within [0, 1]')
    const points = piece.through.map(resolve)
    if (points.some((point, i) => i > 0 && point.x === at(points, i - 1).x && point.y === at(points, i - 1).y))
      fail('E_AUTHORING_RIBBON_INPUT', '/through', 'consecutive ribbon anchors must differ')
    const axis = pathSpline({ points, tension: piece.bend, segments: 12 }).points
    const ribbon = { axis, widths: piece.widths }
    const sections = Array.from({ length: 33 }, (_, i) => cross(ribbon, i / 32))
    ribbons.set(piece.id, ribbon)
    return {
      id: piece.id,
      contour: [...sections.map((point) => point(0)), ...sections.reverse().map((point) => point(1))]
    }
  })
}
