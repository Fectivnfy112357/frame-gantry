import { createCurveQuery, routeSamples } from '../geometry/route.ts'
import { ModelDocError, type Vec3 } from '../model-doc.ts'
import { platformLayout, type Axis, type DeckEdge } from './layout.ts'
import type { createStaging } from '../staging.ts'
import { stairParts } from './parts.ts'

export interface Platform {
  objectId: string
  center: Vec3
  size: [number, number]
  base: number
  axis: Axis
  rails?: { id: string; edge: DeckEdge; from: number; to: number; height: number }[]
  chute?: { start: Vec3; end: Vec3; width: number }
  stairs?: [Vec3, Vec3, number, number][]
}
export function platform(
  T: any,
  frame: ReturnType<ReturnType<typeof createStaging>['structure']>,
  spec: Platform,
  boards: any[],
  metal: any
) {
  const { box, beam, rail } = frame
  const { objectId, center, size, base } = spec
  const y = center[1]
  if (!Number.isFinite(base) || base + 0.08 >= y)
    throw new ModelDocError('E_PLATFORM', '/base', 'expected base below deck')
  const layout = platformLayout(objectId, center, size, spec.axis)
  const { length, width, point } = layout
  if (typeof objectId !== 'string' || !objectId.trim())
    throw new ModelDocError('E_PLATFORM_ID', '/objectId', 'expected a stable platform identity')
  const names = new Set<string>()
  const rails = (spec.rails ?? []).map(({ id, edge, from, to, height }, i) => {
    if (typeof id !== 'string' || !id.trim() || names.has(id))
      throw new ModelDocError('E_PLATFORM_ID', '/rails/' + i + '/id', 'expected unique rail identity on this platform')
    names.add(id)
    if (from === to) throw new ModelDocError('E_PLATFORM_RAIL', '/rails/' + i, 'rail endpoints must differ')
    // Length-prefix avoids collisions for arbitrary authored object and rail IDs.
    const address = objectId.length + ':' + objectId + '/' + id
    const direction = to < from ? -1 : 1
    return {
      id,
      height,
      first: layout.railGrip(address + ':start', from, height, edge, direction),
      last: layout.railGrip(address + ':end', to, height, edge, direction)
    }
  })
  if (boards.length < 2 || !boards.every(Boolean) || !metal)
    throw new ModelDocError('E_PLATFORM_MATERIAL', '/materials', 'expected deck and support finishes')
  if (spec.chute) {
    const { start, end, width } = spec.chute
    if (
      !(width > 0 && Number.isFinite(width)) ||
      start.length !== 3 ||
      end.length !== 3 ||
      ![...start, ...end].every(Number.isFinite) ||
      end[1] >= start[1] ||
      !Number.isFinite(end[0] - start[0]) ||
      !Number.isFinite(end[2] - start[2]) ||
      (end[0] === start[0] && end[2] === start[2])
    )
      throw new ModelDocError('E_CHUTE', '/chute', 'expected descending run with horizontal extent and positive width')
  }
  const bays = Math.ceil(length / 1.55)
  const stride = length / bays
  const slats = Math.ceil(width / 0.18)
  if (![bays, slats, Math.ceil(length / 3.6) * slats].every(Number.isSafeInteger))
    throw new ModelDocError('E_PLATFORM', '/size', 'deck subdivision is unrepresentable')
  // Verify all authored stairs before mutating the shared structure's meshes or identity table.
  const authoredStairs = (spec.stairs ?? []).map(([a, b, width, count]) => ({
    a,
    b,
    width,
    steps: stairParts(a, b, width, count)
  }))
  if (!frame.claimObject(objectId))
    throw new ModelDocError('E_PLATFORM_ID', '/objectId', 'platform identity is already used in this structure')
  const anchors = rails.flatMap(({ first, last }) => [first, last])
  for (let i = 0; i < slats; i++) {
    const v = width * ((i + 0.5) / slats - 0.5)
    // 长栈道错缝铺板，每片独立使用 UV，避免木纹在全长上被拉伸。
    const pieces = Math.ceil(length / 3.6)
    const offset = (i % 3) * 0.3
    const route = routeSamples([point(-length / 2, y - 0.04, v), point(length / 2, y - 0.04, v)], length / pieces)
    const intervals = route.length - 1
    const at = (ratio: number): Vec3 => {
      const k = Math.min(intervals - 1, Math.floor(ratio * intervals))
      const fraction = ratio * intervals - k
      return route[k]!.map((n, axis) => n + (route[k + 1]![axis]! - n) * fraction) as Vec3
    }
    for (let j = 0; j <= pieces; j++) {
      const a = Math.max(0, j - offset) / pieces,
        b = Math.min(1, (j + 1 - offset) / pieces)
      if (b <= a) continue
      beam(at(a), at(b), [0.08, (width / slats) * 0.97], boards[(i * 7 + j * 3) % boards.length])
    }
  }
  for (const sign of [-1, 1]) {
    const edge = sign * width * 0.44
    for (let i = 0; i <= bays; i++) {
      const u = i * stride - length / 2
      box(point(u, y - 0.14, sign * width * 0.485), [0.09, 0.07, 0.09], metal)
      box(point(u, (base + y) / 2 - 0.04, edge), [0.12, y - base - 0.08, 0.12], boards[0])
      if (i === bays) continue
      beam(point(u, base, edge), point(u + stride, y - 0.14, edge), [0.075, 0.09], boards[1])
      if (y - base > 1) beam(point(u + stride, base, edge), point(u, y - 0.14, edge), [0.075, 0.09], boards[1])
    }
    for (let j = 0; j < (y - base > 2 ? 1 : 4) && 0.25 + j * 0.27 < y - base; j++) {
      const h = y - 0.18 - j * 0.27
      beam(
        point(-length / 2, h, edge * 0.97),
        point(length / 2, h, edge * 0.97),
        [0.14, 0.08],
        boards[j % boards.length]
      )
    }
  }
  for (const { first, last, height } of rails) {
    const place = (v: Vec3): Vec3 => [center[0] + v[0], y, center[2] + v[2]]
    const p = place(first.localPosition),
      q = place(last.localPosition)
    rail([p, q], height, 1.15, 0.04, metal)
    for (const r of [0.38, 0.69]) {
      const h = y + r * height
      beam([p[0], h, p[2]], [q[0], h, q[2]], [0.025, 0.025], metal)
    }
  }
  if (spec.chute) {
    const { start, end, width } = spec.chute
    const angle = Math.atan2(end[2] - start[2], end[0] - start[0])
    const side = (p: Vec3, d: number, h: number): Vec3 => [
      p[0] - d * Math.sin(angle),
      p[1] + h,
      p[2] + d * Math.cos(angle)
    ]
    // 用坡道两侧截面铺板，横截面保持水平。
    const pieces = Math.ceil(width / 0.14)
    for (let i = 0; i < pieces; i++) {
      const offset = width * ((i + 0.5) / pieces - 0.5)
      beam(side(start, offset, 0), side(end, offset, 0), [0.13, 0.13], boards[i % boards.length])
    }
    for (const n of [-1, 1]) {
      const offset = (n * width) / 2
      for (const h of [0, 0.12, 0.24]) beam(side(start, offset, h), side(end, offset, h), [0.13, 0.13], boards[0])
      beam(side(start, offset, 0.32), side(end, offset, 0.32), [0.04, 0.04], metal)
    }
  }
  for (const { a, b, width, steps } of authoredStairs) {
    for (const { position, size, yaw } of steps) box(position, size, boards[0]).rotation.y = yaw
    const angle = Math.atan2(b[2] - a[2], b[0] - a[0])
    for (const sign of [-1, 1]) {
      const side = ([x, h, z]: Vec3): Vec3 => [
        x - sign * width * 0.49 * Math.sin(angle),
        h - 0.09,
        z + sign * width * 0.49 * Math.cos(angle)
      ]
      beam(side(a), side(b), [0.18, 0.08], boards[1])
      if (Math.abs(a[1] - b[1]) > 2) rail([side(a), side(b)], 1, 1, 0.042, metal)
    }
  }
  return {
    anchors,
    rails: rails.map(({ id, first, last }) => ({
      id,
      objectId,
      query: (worldMatrixAt: (seconds: number) => any) =>
        createCurveQuery(T, [first.localPosition, last.localPosition], worldMatrixAt)
    }))
  }
}
