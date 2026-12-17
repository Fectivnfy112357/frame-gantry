/** 只消费字体整形结果；此层不再估算字宽或生成字形。 */
import { fail } from '../errors.ts'
import { at, type Poly } from '../types.ts'
import { arr, bool, num, obj, spec, str, type MemberSpec } from '../spec.ts'
import type { GlyphOutline, GlyphRun } from './glyphs.ts'
import { filledArea } from '../geometry/filled-area.ts'

function readRun(input: { run: GlyphRun }): GlyphRun {
  const run = input?.run
  if (!run?.fontAssetId || !Array.isArray(run.lines))
    fail('E_AUTHORING_FONT_MISSING', '/run', 'expected the shaped run of an explicit font asset')
  return run
}

function bounds(run: GlyphRun) {
  let width = 0,
    height = 0
  for (const { box } of run.lines) {
    width = Math.max(width, box.x + box.w)
    height = Math.max(height, box.y + box.h)
  }
  return { width, height }
}

export function typeMetrics(input: { run: GlyphRun }) {
  const run = readRun(input)
  return {
    ...bounds(run),
    advances: run.lines.flatMap(({ glyphs }) => glyphs.map(({ advance }) => advance)),
    lineCount: run.lines.length,
    fontAssetId: run.fontAssetId
  }
}

export function typeLayout(input: { run: GlyphRun; block: { w: number; h: number } }) {
  const run = readRun(input)
  const block = input.block
  if (!block || !Number.isFinite(block.w) || !Number.isFinite(block.h) || block.w <= 0 || block.h <= 0)
    fail('E_AUTHORING_LAYOUT_BLOCK', '/block', 'block needs positive finite w/h')
  const { width, height } = bounds(run)
  return { lines: run.lines, overflow: run.overflow || width > block.w || height > block.h, block }
}

/** 裁掉揭示边界右侧；所有轮廓按原填充方向计算。 */
function clipRight(poly: Poly, cut: number): Poly {
  const out: Poly = []
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    const aIn = a.x <= cut
    const bIn = b.x <= cut
    if (aIn) out.push(a)
    if (aIn !== bIn) out.push({ x: cut, y: a.y + ((b.y - a.y) * (cut - a.x)) / (b.x - a.x) })
  }
  return out
}

export function typeMask(input: { outlines: readonly GlyphOutline[]; progress: number }) {
  if (
    !Array.isArray(input?.outlines) ||
    input.outlines.some((o) => !o || o.units !== 'design' || o.fillRule !== 'nonzero' || !Array.isArray(o.contours))
  )
    fail('E_AUTHORING_TYPE_MASK_INPUT', '/outlines', 'expected design-space outlines from the shaped font')
  const { progress } = input
  if (!Number.isFinite(progress) || progress < 0 || progress > 1)
    fail('E_AUTHORING_TYPE_PROGRESS', '/progress', 'progress must be within [0,1]')

  let left = Infinity,
    right = -Infinity
  const glyphs: Poly[][] = input.outlines.map((outline: GlyphOutline) =>
    outline.contours.map((ring) => {
      if (ring.closed !== true || ring.points.length < 3)
        fail('E_AUTHORING_TYPE_MASK_INPUT', '/outlines', 'expected closed rings')
      return ring.points.map(([x, y]) => {
        if (!Number.isFinite(x) || !Number.isFinite(y))
          fail('E_AUTHORING_TYPE_MASK_INPUT', '/outlines', 'non-finite point')
        left = Math.min(left, x)
        right = Math.max(right, x)
        return { x, y }
      })
    })
  )
  const cut = left + (right - left) * progress
  const areaOf = (perGlyph: Poly[][]) => {
    // Glyphs are separate paint operations; sum their own painted areas, not
    // global winding (overlapping glyphs must not cancel each other).
    const area = perGlyph.reduce(
      (total, rings) =>
        total +
        filledArea(
          rings.map((ring) => ring.map(({ x, y }) => [x, y])),
          'nonzero'
        ),
      0
    )
    if (!Number.isFinite(area))
      fail('E_AUTHORING_TYPE_MASK_INPUT', '/outlines', 'filled area is not representable in design coordinates')
    return area
  }
  const revealed =
    progress <= 0
      ? []
      : progress >= 1
        ? glyphs
        : glyphs.map((rings) => rings.map((ring) => clipRight(ring, cut)).filter((ring) => ring.length >= 3))
  const fullArea = areaOf(glyphs)
  return { progress, revealed: revealed.flat(), area: revealed === glyphs ? fullArea : areaOf(revealed), fullArea }
}

const point = arr(num(), { minItems: 2, maxItems: 2 })
const rect = obj({ x: num(), y: num(), w: num(), h: num() }, ['x', 'y', 'w', 'h'])
const cluster = obj({ start: num(), end: num() }, ['start', 'end'])
const placement = obj(
  {
    gid: num(),
    cluster,
    origin: point,
    advance: num(),
    transform: arr(num(), { minItems: 6, maxItems: 6 })
  },
  ['gid', 'cluster', 'origin', 'advance', 'transform']
)
const glyphRun = obj(
  {
    fontAssetId: str(),
    fontDigest: str(),
    direction: str(['horizontal', 'vertical']),
    fontSize: num(),
    tracking: num(),
    leading: num(),
    baseline: num(),
    lines: arr(obj({ box: rect, glyphs: arr(placement) }, ['box', 'glyphs'])),
    overflow: bool()
  },
  ['fontAssetId', 'fontDigest', 'direction', 'fontSize', 'tracking', 'leading', 'baseline', 'lines', 'overflow']
)
const glyphOutline = obj(
  {
    gid: num(),
    units: str(['design']),
    fillRule: str(['nonzero']),
    contours: arr(
      obj(
        {
          points: arr(point, { minItems: 3 }),
          closed: bool(),
          orientation: { type: 'number', enum: [-1, 1] }
        },
        ['points', 'closed', 'orientation']
      )
    )
  },
  ['gid', 'units', 'fillRule', 'contours']
)

export const METRICS_SPEC: MemberSpec = spec({
  name: 'type.metrics',
  dir: 'typography',
  summary: '从已整形的字体结果读取实际尺寸、推进量和行数，不估算字宽',
  level: 'L1',
  params: obj({ run: glyphRun }, ['run']),
  defaults: {},
  errors: ['E_AUTHORING_FONT_MISSING'],
  since: '0.1.0'
})

export const LAYOUT_SPEC: MemberSpec = spec({
  name: 'type.layout',
  dir: 'typography',
  summary: '读取已整形的行盒与字形位置并核对画幅，溢出时显式报告',
  level: 'L1',
  params: obj({ run: glyphRun, block: obj({ w: num({ minimum: 0 }), h: num({ minimum: 0 }) }, ['w', 'h']) }, [
    'run',
    'block'
  ]),
  defaults: {},
  errors: ['E_AUTHORING_FONT_MISSING', 'E_AUTHORING_LAYOUT_BLOCK'],
  since: '0.1.0'
})

export const MASK_SPEC: MemberSpec = spec({
  name: 'type.mask',
  dir: 'typography',
  summary: '基于字体轮廓裁切揭示范围，分别记录露出面积和完整面积',
  level: 'L1',
  params: obj({ outlines: arr(glyphOutline), progress: num({ minimum: 0, maximum: 1 }) }, ['outlines', 'progress']),
  defaults: {},
  errors: ['E_AUTHORING_TYPE_MASK_INPUT', 'E_AUTHORING_TYPE_PROGRESS'],
  since: '0.1.0'
})
