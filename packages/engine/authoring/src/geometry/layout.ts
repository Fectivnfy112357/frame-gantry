import { fail } from '../errors.ts'

export type Box2D = { x: number; y: number; w: number; h: number }
export type RegionRequest = {
  id: string
  w: number
  h: number
  inset: number
  priority: number
  align: 'start' | 'center' | 'end'
}
export interface LayoutSolution {
  regions: Array<{ id: string; box: Box2D; inset: number; priority: number; align: RegionRequest['align'] }>
  overflow: Array<{ id: string; axis: 'x' | 'y'; needed: number; available: number }>
}
const reject = (detail: string): never => fail('E_DOMAIN_2D_LAYOUT_INPUT', '/layout', detail)
const ordered = (a: RegionRequest, b: RegionRequest) =>
  b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export function solveLayout(input: {
  container: Box2D
  margin: number
  gap: number
  items: readonly RegionRequest[]
  flow?: 'x' | 'y'
}): LayoutSolution {
  const { container: c, margin, gap, items, flow = c.w >= c.h ? 'x' : 'y' } = input
  if (
    ![c.x, c.y, c.w, c.h, margin, gap].every(Number.isFinite) ||
    c.w <= 0 ||
    c.h <= 0 ||
    margin < 0 ||
    gap < 0 ||
    (flow !== 'x' && flow !== 'y')
  )
    reject('invalid container or spacing')
  const regions: LayoutSolution['regions'] = []
  const overflow: LayoutSolution['overflow'] = []
  const ids = new Set<string>()
  const available = { x: Math.max(0, c.w - 2 * margin), y: Math.max(0, c.h - 2 * margin) }
  const cross = flow === 'x' ? 'y' : 'x'
  let cursor = 0
  for (const item of [...items].sort(ordered)) {
    const { id, w, h, inset, priority, align } = item
    if (
      !id.trim() ||
      ids.has(id) ||
      ![w, h, inset, priority].every(Number.isFinite) ||
      w < 0 ||
      h < 0 ||
      inset < 0 ||
      !['start', 'center', 'end'].includes(align)
    )
      reject('invalid or duplicate region: ' + id)
    ids.add(id)
    const needs = { x: w + 2 * inset, y: h + 2 * inset }
    const offset = cursor + (regions.length ? gap : 0)
    const remaining = Math.max(0, available[flow] - offset)
    if (needs[cross] > available[cross] || needs[flow] > remaining) {
      if (needs[cross] > available[cross])
        overflow.push({ id, axis: cross, needed: needs[cross], available: available[cross] })
      if (needs[flow] > remaining) overflow.push({ id, axis: flow, needed: needs[flow], available: remaining })
      continue
    }
    const slack = available[cross] - needs[cross]
    const offCross = align === 'end' ? slack : align === 'center' ? slack / 2 : 0
    regions.push({
      id,
      inset,
      priority,
      align,
      box: {
        x: c.x + margin + inset + (flow === 'x' ? offset : offCross),
        y: c.y + margin + inset + (flow === 'y' ? offset : offCross),
        w,
        h
      }
    })
    cursor = offset + needs[flow]
  }
  return { regions, overflow }
}
