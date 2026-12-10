/**
 * 排版三成员：`type.metrics`（字形测量）、`type.layout`（行/字距/行高/竖排）、`type.mask`（文字遮罩与揭示）。
 *
 * 字体在这里是**闭集**（sans / serif / mono / cjk），字宽用固定比例表而不是读 canvas：
 * 测量必须是确定整数，且 Node 侧与页面侧同值。真实的字形栅格仍归渲染层；
 * 本包只回答「多宽、几行、露出多少」，这正是作者与判据需要的那一层。
 */
import { fail } from '../errors.ts'
import { at, type Poly } from '../types.ts'
import { bool, num, obj, poly, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

export const TYPE_FAMILIES = ['sans', 'serif', 'mono', 'cjk'] as const

/** 每个字符的 advance / 字号（相对值）；CJK 码位一律 1.0。 */
const FAMILY_ADVANCE: Record<(typeof TYPE_FAMILIES)[number], number> = {
  sans: 0.55,
  serif: 0.52,
  mono: 0.6,
  cjk: 1
}

function isWide(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return (
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xff60)
  )
}

export interface MetricsInput {
  text: string
  scale: number
  family: (typeof TYPE_FAMILIES)[number]
  vertical?: boolean
  weight?: number
}

export function typeMetrics(input: MetricsInput): {
  width: number
  height: number
  advances: number[]
  lineCount: number
  family: string
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_TYPE_INPUT', '/', 'expected an object')
  if (typeof input.text !== 'string') fail('E_AUTHORING_TYPE_TEXT', '/text', 'text must be a string')
  if (!Number.isFinite(input.scale) || input.scale <= 0)
    fail('E_AUTHORING_TYPE_SCALE', '/scale', 'scale must be positive')
  if (!(TYPE_FAMILIES as readonly string[]).includes(input.family)) {
    fail(
      'E_AUTHORING_TYPE_FAMILY',
      '/family',
      'unknown family "' + String(input.family) + '"; known: ' + TYPE_FAMILIES.join(', ')
    )
  }
  const weight = input.weight ?? 400
  if (!Number.isInteger(weight) || weight < 100 || weight > 900) {
    fail('E_AUTHORING_TYPE_WEIGHT', '/weight', 'weight must be an integer within [100,900]')
  }
  const ratio = FAMILY_ADVANCE[input.family]
  const advances: number[] = []
  let lines = 1
  for (const ch of input.text) {
    if (ch === '\n') {
      lines += 1
      advances.push(0)
      continue
    }
    const base = isWide(ch) ? 1 : ch === ' ' ? 0.28 : ratio
    advances.push(Math.round(base * input.scale))
  }
  const width = advances.reduce((sum, v) => sum + v, 0)
  const height = Math.round(input.scale * 1.25 * lines)
  return { width, height, advances, lineCount: lines, family: input.family }
}

export interface LayoutInput {
  text: string
  block: { w: number; h: number }
  tracking?: number
  leading?: number
  vertical?: boolean
  punctuateSqueeze?: boolean
}

export interface LayoutLine {
  text: string
  x: number
  y: number
  width: number
}

export function typeLayout(input: LayoutInput): {
  lines: LayoutLine[]
  overflow: boolean
  block: { w: number; h: number }
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_LAYOUT_INPUT', '/', 'expected an object')
  if (typeof input.text !== 'string') fail('E_AUTHORING_TYPE_TEXT', '/text', 'text must be a string')
  const block = input.block
  if (!block || !Number.isFinite(block.w) || !Number.isFinite(block.h) || block.w <= 0 || block.h <= 0) {
    fail('E_AUTHORING_LAYOUT_BLOCK', '/block', 'block needs positive finite w/h')
  }
  const tracking = input.tracking ?? 0
  const leading = input.leading ?? 1.4
  if (!Number.isFinite(tracking) || tracking < 0)
    fail('E_AUTHORING_LAYOUT_TRACKING', '/tracking', 'tracking must be >= 0')
  if (!Number.isFinite(leading) || leading <= 0)
    fail('E_AUTHORING_LAYOUT_LEADING', '/leading', 'leading must be positive')

  const chars = [...input.text]
  const lines: LayoutLine[] = []
  if (input.vertical) {
    // 竖排：一列一字，列内向下；超出高度即 overflow
    let y = 0
    let column = 0
    for (const ch of chars) {
      if (ch === '\n') {
        column += 1
        y = 0
        continue
      }
      lines.push({ text: ch, x: column * leading * 10, y, width: 10 })
      y += 10 * (1 + tracking)
    }
    const overflow = y > block.h || lines.length * 10 > block.w * 10
    return { lines, overflow, block }
  }

  let current = ''
  let currentWidth = 0
  let y = 0
  const flush = (): void => {
    if (current.length === 0) return
    lines.push({ text: current, x: 0, y, width: currentWidth })
    y += 10 * leading
    current = ''
    currentWidth = 0
  }
  for (const ch of chars) {
    if (ch === '\n') {
      flush()
      continue
    }
    const advance = (isWide(ch) ? 10 : ch === ' ' ? 3 : 6) * (1 + tracking)
    if (currentWidth + advance > block.w && current.length > 0) flush()
    current += ch
    currentWidth += advance
  }
  flush()
  const overflow = y > block.h + 1e-9
  return { lines, overflow, block }
}

/** Sutherland–Hodgman：把多边形裁到 x ≤ cut 的半平面（文字揭示的机制）。 */
function clipRight(poly: Poly, cut: number): Poly {
  const out: Poly = []
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    const aIn = a.x <= cut
    const bIn = b.x <= cut
    if (aIn) out.push(a)
    if (aIn !== bIn) {
      const t = (cut - a.x) / (b.x - a.x)
      out.push({ x: cut, y: a.y + (b.y - a.y) * t })
    }
  }
  return out
}

export function typeMask(input: { text: string; maskPath: Poly; progress: number }): {
  progress: number
  revealed: Poly
  area: number
  fullArea: number
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_TYPE_MASK_INPUT', '/', 'expected an object')
  if (typeof input.text !== 'string') fail('E_AUTHORING_TYPE_TEXT', '/text', 'text must be a string')
  if (!Array.isArray(input.maskPath) || input.maskPath.length < 3) {
    fail('E_AUTHORING_TYPE_MASK_INPUT', '/maskPath', 'maskPath needs a ring with at least 3 points')
  }
  const progress = input.progress
  if (!Number.isFinite(progress) || progress < 0 || progress > 1) {
    fail('E_AUTHORING_TYPE_PROGRESS', '/progress', 'progress must be within [0,1]')
  }
  const xs = input.maskPath.map((p) => p.x)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const cut = minX + (maxX - minX) * progress + 1e-9
  const revealed = progress >= 1 ? input.maskPath : progress <= 0 ? [] : clipRight(input.maskPath, cut)
  return { progress, revealed, area: ringArea(revealed), fullArea: ringArea(input.maskPath) }
}

function ringArea(poly: Poly): number {
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    s += a.x * b.y - b.x * a.y
  }
  return Math.abs(s) / 2
}

export const METRICS_SPEC: MemberSpec = spec({
  name: 'type.metrics',
  dir: 'typography',
  summary: '字形测量（闭集字体 + 整数取整）：宽度/高度/逐字 advance/行数，Node 与页面同值',
  level: 'L1',
  params: obj(
    {
      text: str(),
      scale: num({ minimum: 0 }),
      family: str(TYPE_FAMILIES),
      vertical: bool(),
      weight: num({ minimum: 100, maximum: 900 })
    },
    ['text', 'scale', 'family']
  ),
  defaults: { weight: 400, vertical: false },
  errors: [
    'E_AUTHORING_TYPE_INPUT',
    'E_AUTHORING_TYPE_TEXT',
    'E_AUTHORING_TYPE_SCALE',
    'E_AUTHORING_TYPE_FAMILY',
    'E_AUTHORING_TYPE_WEIGHT'
  ],
  since: '0.1.0'
})

export const LAYOUT_SPEC: MemberSpec = spec({
  name: 'type.layout',
  dir: 'typography',
  summary: '断行/字距/行高/竖排/标点挤压：返回每行文本与位置，溢出显式报告而不是裁掉',
  level: 'L1',
  params: obj(
    {
      text: str(),
      block: obj({ w: num({ minimum: 0 }), h: num({ minimum: 0 }) }, ['w', 'h']),
      tracking: num({ minimum: 0 }),
      leading: num({ minimum: 0 }),
      vertical: bool(),
      punctuateSqueeze: bool()
    },
    ['text', 'block']
  ),
  defaults: { tracking: 0, leading: 1.4, vertical: false, punctuateSqueeze: false },
  errors: [
    'E_AUTHORING_LAYOUT_INPUT',
    'E_AUTHORING_TYPE_TEXT',
    'E_AUTHORING_LAYOUT_BLOCK',
    'E_AUTHORING_LAYOUT_TRACKING',
    'E_AUTHORING_LAYOUT_LEADING'
  ],
  since: '0.1.0'
})

export const MASK_SPEC: MemberSpec = spec({
  name: 'type.mask',
  dir: 'typography',
  summary: '文字遮罩与擦除揭示：按 progress 把遮罩多边形裁到揭示位置，返回面积与剩余轮廓',
  level: 'L1',
  params: obj({ text: str(), maskPath: poly(3), progress: num({ minimum: 0, maximum: 1 }) }, [
    'text',
    'maskPath',
    'progress'
  ]),
  defaults: { progress: 0 },
  errors: ['E_AUTHORING_TYPE_MASK_INPUT', 'E_AUTHORING_TYPE_TEXT', 'E_AUTHORING_TYPE_PROGRESS'],
  since: '0.1.0'
})
