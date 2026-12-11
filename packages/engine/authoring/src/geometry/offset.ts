/**
 * `form.offset`：外扩/内缩（描边轮廓、粗化、去重叠）与**带宽轮廓**（ribbon）。
 *
 * K-1 的 G-2 合并（§7.2）：`cel.outline` 与 `form.offset` 是**同一份数据 + 同一套外扩数学**
 * ——描边层就是「外扩一次再减一次」，所以这里只实现一次外扩，`cel.outline` 在 shading 侧调用它。
 *
 * ribbon 分支是 N1「细条 / 发丝」的形状侧：给定脊线与每点半宽，产出带宽多边形。
 * 平头（butt）端帽下，带面积有闭式：直脊线长度 L、宽度线性 w0→w1 时面积 = (w0+w1)·L
 * ——测试拿这个式子对账，不靠「看起来像」。
 */
import { fail } from '../errors.ts'
import { at, ensureCCW, signedArea, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, poly, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import { polylineLength } from './geom.ts'

export type OffsetJoin = 'miter' | 'round' | 'bevel'

export interface OffsetInput {
  path: Poly
  delta?: number
  join?: OffsetJoin
  miterLimit?: number
  widths?: number[]
  /** stroke 模式：线宽 + 颜色角色（描边层）。与 delta 同属一份外扩数学，不另立成员。 */
  width?: number
  role?: string
}

export interface OffsetResult {
  mode: 'offset' | 'ribbon' | 'stroke'
  polygons: Poly[]
  meta: { arcLength: number; area: number; widths?: number[]; role?: string }
}

const ROUND_STEPS = 6

function edgeNormal(a: Pt, b: Pt): { nx: number; ny: number; L: number } {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const L = Math.hypot(dx, dy)
  if (L < 1e-12) fail('E_AUTHORING_OFFSET_DEGENERATE', '/path', 'consecutive points coincide')
  // 逆时针环的外法向
  return { nx: dy / L, ny: -dx / L, L }
}

function offsetRing(poly: Poly, delta: number, join: OffsetJoin, miterLimit: number): Poly {
  const ring = ensureCCW(poly)
  const n = ring.length
  const normals = ring.map((a, i) => {
    const b = at(ring, (i + 1) % n)
    const { nx, ny } = edgeNormal(a, b)
    return { x: nx, y: ny }
  })
  const out: Poly = []
  for (let i = 0; i < n; i++) {
    const p = at(ring, i)
    const nPrev = at(normals, (i - 1 + n) % n)
    const nCur = at(normals, i)
    const cos = nPrev.x * nCur.x + nPrev.y * nCur.y
    if (1 + cos < 1e-9) fail('E_AUTHORING_OFFSET_SPIKE', '/path/' + i, 'join angle is ~180°, offset is undefined')
    const ratio = 1 / (1 + cos)
    if (ratio > miterLimit) {
      if (join === 'bevel') {
        out.push({ x: p.x + nPrev.x * delta, y: p.y + nPrev.y * delta })
        out.push({ x: p.x + nCur.x * delta, y: p.y + nCur.y * delta })
        continue
      }
      if (join === 'round') {
        const a0 = Math.atan2(nPrev.y, nPrev.x)
        let a1 = Math.atan2(nCur.y, nCur.x)
        while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI
        while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI
        for (let k = 0; k <= ROUND_STEPS; k++) {
          const a = a0 + ((a1 - a0) * k) / ROUND_STEPS
          out.push({ x: p.x + Math.cos(a) * Math.abs(delta), y: p.y + Math.sin(a) * Math.abs(delta) })
        }
        continue
      }
      // miter 超限：退回 bevel（不静默把尖角拉长）
      out.push({ x: p.x + nPrev.x * delta, y: p.y + nPrev.y * delta })
      out.push({ x: p.x + nCur.x * delta, y: p.y + nCur.y * delta })
      continue
    }
    out.push({ x: p.x + (nPrev.x + nCur.x) * delta * ratio, y: p.y + (nPrev.y + nCur.y) * delta * ratio })
  }
  return out
}

function ribbon(centerline: Poly, widths: number[]): Poly {
  if (centerline.length < 2) fail('E_AUTHORING_OFFSET_INPUT', '/path', 'ribbon needs at least 2 centerline points')
  if (widths.length !== centerline.length) {
    fail(
      'E_AUTHORING_OFFSET_PROFILE',
      '/widths',
      'widths length ' + widths.length + ' must equal points ' + centerline.length
    )
  }
  widths.forEach((w, i) => {
    if (!Number.isFinite(w) || w <= 0)
      fail('E_AUTHORING_OFFSET_PROFILE', '/widths/' + i, 'half-width must be a positive finite number')
  })
  const n = centerline.length
  const normals: Array<{ x: number; y: number }> = []
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? edgeNormal(at(centerline, i - 1), at(centerline, i)) : null
    const next = i < n - 1 ? edgeNormal(at(centerline, i), at(centerline, i + 1)) : null
    const source = prev && next ? { nx: (prev.nx + next.nx) / 2, ny: (prev.ny + next.ny) / 2 } : (prev ?? next)
    const item = source as { nx: number; ny: number }
    const L = Math.hypot(item.nx, item.ny) || 1
    // 左法向（-dy, dx）；edgeNormal 给的是右法向，取反
    normals.push({ x: -item.nx / L, y: -item.ny / L })
  }
  const left: Poly = []
  const right: Poly = []
  for (let i = 0; i < n; i++) {
    const p = at(centerline, i)
    const nrm = at(normals, i)
    const w = at(widths, i)
    left.push({ x: p.x + nrm.x * w, y: p.y + nrm.y * w })
    right.push({ x: p.x - nrm.x * w, y: p.y - nrm.y * w })
  }
  return [...left, ...right.slice().reverse()]
}

export function formOffset(input: OffsetInput): OffsetResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_OFFSET_INPUT', '/', 'expected an object')
  const path = input.path
  if (!Array.isArray(path) || path.length < 2) fail('E_AUTHORING_OFFSET_INPUT', '/path', 'expected at least 2 points')
  const hasWidths = Array.isArray(input.widths)
  const hasDelta = input.delta !== undefined
  const hasStroke = input.width !== undefined
  const modes = [hasWidths, hasDelta, hasStroke].filter(Boolean).length
  if (modes !== 1) fail('E_AUTHORING_OFFSET_INPUT', '/', 'give exactly one of delta | widths | width(+role)')

  if (hasStroke) {
    const width = input.width as number
    if (!Number.isFinite(width) || width <= 0)
      fail('E_AUTHORING_OFFSET_WIDTH', '/width', 'stroke width must be positive')
    if (typeof input.role !== 'string' || input.role.length === 0) {
      fail('E_AUTHORING_OFFSET_ROLE', '/role', 'stroke mode needs a color role (token name)')
    }
    if (path.length < 3) fail('E_AUTHORING_OFFSET_INPUT', '/path', 'stroke needs a ring with at least 3 points')
    const join = input.join ?? 'miter'
    const miterLimit = input.miterLimit ?? 4
    const outer = offsetRing(path, width / 2, join, miterLimit)
    const inner = offsetRing(path, -width / 2, join, miterLimit)
    // 环：even-odd 下外环 + 内环（方向相反）就是线宽一致的描边
    const ring = [outer, inner.slice().reverse()]
    const area = Math.abs(signedArea(outer)) - Math.abs(signedArea(inner))
    return { mode: 'stroke', polygons: ring, meta: { arcLength: polylineLength(path, true), area, role: input.role } }
  }

  if (hasWidths) {
    const widths = input.widths as number[]
    const poly = ribbon(path, widths)
    return {
      mode: 'ribbon',
      polygons: [poly],
      meta: { arcLength: polylineLength(path), area: Math.abs(signedArea(poly)), widths: [...widths] }
    }
  }

  const delta = input.delta as number
  if (!Number.isFinite(delta) || delta === 0)
    fail('E_AUTHORING_OFFSET_DELTA', '/delta', 'delta must be a non-zero finite number')
  const join = input.join ?? 'miter'
  if (join !== 'miter' && join !== 'round' && join !== 'bevel') {
    fail('E_AUTHORING_OFFSET_JOIN', '/join', 'join must be miter | round | bevel')
  }
  const miterLimit = input.miterLimit ?? 4
  if (!Number.isFinite(miterLimit) || miterLimit < 1)
    fail('E_AUTHORING_OFFSET_MITER', '/miterLimit', 'miterLimit must be >= 1')
  if (path.length < 3) fail('E_AUTHORING_OFFSET_INPUT', '/path', 'offset needs a ring with at least 3 points')

  const out = offsetRing(path, delta, join, miterLimit)
  return {
    mode: 'offset',
    polygons: [out],
    meta: { arcLength: polylineLength(path, true), area: Math.abs(signedArea(out)) }
  }
}

export interface MeasureResult {
  area: number
  perimeter: number
  bbox: { x: number; y: number; w: number; h: number }
  centroid: Pt
}

export function formMeasure(input: { path: Poly }): MeasureResult {
  const poly = input?.path
  if (!Array.isArray(poly) || poly.length < 3)
    fail('E_AUTHORING_MEASURE_INPUT', '/path', 'measure needs at least 3 points')
  const area = signedArea(poly)
  if (Math.abs(area) < 1e-12) fail('E_AUTHORING_MEASURE_DEGENERATE', '/path', 'polygon has zero area')
  let cx = 0
  let cy = 0
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    const cross = a.x * b.y - b.x * a.y
    cx += (a.x + b.x) * cross
    cy += (a.y + b.y) * cross
  }
  cx /= 6 * area
  cy /= 6 * area
  const xs = poly.map((p) => p.x)
  const ys = poly.map((p) => p.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const maxX = Math.max(...xs)
  const maxY = Math.max(...ys)
  return {
    area: Math.abs(area),
    perimeter: polylineLength(poly, true),
    bbox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    centroid: { x: cx, y: cy }
  }
}

export const OFFSET_SPEC: MemberSpec = spec({
  name: 'form.offset',
  dir: 'geometry',
  summary: '外扩/内缩（join 规则、miter 限）+ 带宽轮廓（widths 分支，N1 的形状侧）；cel.outline 复用同一套外扩',
  level: 'L0',
  params: obj(
    {
      path: poly(2),
      delta: num(),
      join: str(['miter', 'round', 'bevel']),
      miterLimit: num({ minimum: 1 }),
      widths: arr(num({ minimum: 0 }), { minItems: 2, description: '每点半宽；给定时走 ribbon' }),
      width: num({ minimum: 0 }),
      role: str()
    },
    ['path'],
    {
      branchGroups: [
        { id: 'offset-mode', relation: 'exactly-one', members: ['delta', 'widths', 'width'] },
        { id: 'stroke-role', relation: 'requires', when: { member: 'width' }, members: ['role'] }
      ]
    }
  ),
  defaults: { join: 'miter', miterLimit: 4 },
  errors: [
    'E_AUTHORING_OFFSET_INPUT',
    'E_AUTHORING_OFFSET_DELTA',
    'E_AUTHORING_OFFSET_JOIN',
    'E_AUTHORING_OFFSET_MITER',
    'E_AUTHORING_OFFSET_PROFILE',
    'E_AUTHORING_OFFSET_DEGENERATE',
    'E_AUTHORING_OFFSET_SPIKE'
  ],
  since: '0.1.0'
})

export const MEASURE_SPEC: MemberSpec = spec({
  name: 'form.measure',
  dir: 'geometry',
  summary: '面积 / 周长 / 包围盒 / 质心——判据的输入（弧长对账、闭包校验共用它的口径）',
  level: 'L0',
  params: obj({ path: poly(3) }, ['path']),
  defaults: {},
  errors: ['E_AUTHORING_MEASURE_INPUT', 'E_AUTHORING_MEASURE_DEGENERATE'],
  since: '0.1.0'
})
