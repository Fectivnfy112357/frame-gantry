/**
 * 装配文档的闭包预检（§4.3 C6 的 checkDoc 内核）。
 *
 * 判据只做一件事：**在起浏览器之前**，把「渲染完才会发现」的文档错误变成具名错误 + 指针。
 * 六类：
 *   1 未闭合轮廓      E_DOC_CONTOUR_OPEN
 *   2 色阶超声明      E_DOC_RAMP_LENGTH
 *   3 悬空部件        E_DOC_DANGLING
 *   4 层序重复        E_DOC_LAYER_DUP
 *   5 弧长越界        E_DOC_ARC_LENGTH
 *   6 往返丢字段      E_DOC_ROUNDTRIP
 * 结构错误（字段名写错、类型不对）另归 E_DOC_SHAPE，指针来自 zod 的 issue path。
 */
import type { AuthoringDoc, DocPoint, RasterOpDoc, ShapeDoc, TypeDoc } from './types.ts'
import {
  checkAudioScore,
  checkCameraPlan,
  checkCharacter,
  checkMotion,
  checkPlay,
  checkStage,
  checkTimeline
} from './check-asset.ts'
import { AUTHORING_DOC_KINDS } from './types.ts'
import { authoringDocSchema } from './schemas.ts'

export interface DocIssue {
  /** 具名错误码（E_DOC_*） */
  code: string
  /** JSON 指针：/parts/0/contour，根为 / */
  path: string
  message: string
}

export type DocCheckResult = { ok: true; kind: AuthoringDoc['kind'] } | { ok: false; errors: DocIssue[] }

const DEFAULT_LEVELS = 4
const DEFAULT_TOLERANCE = 0.02
const EPS = 1e-6

function ptr(parts: Array<string | number>): string {
  return parts.length === 0 ? '/' : '/' + parts.join('/')
}

function polylineLength(contour: readonly DocPoint[]): number {
  let sum = 0
  for (let i = 1; i < contour.length; i++) {
    const a = contour[i - 1] as DocPoint
    const b = contour[i] as DocPoint
    sum += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return sum
}

/** 两个值是否「深相等」：用于往返检查（NaN/undefined/函数都会在这里现形）。 */
export function docDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((v, i) => docDeepEqual(v, b[i]))
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a as Record<string, unknown>).sort()
    const kb = Object.keys(b as Record<string, unknown>).sort()
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false
    return ka.every((k) => docDeepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  }
  return false
}

/** 往返丢字段的第一个指针（深比较；找到就返回，找不到返回 null）。 */
export function firstLostField(a: unknown, b: unknown, path: Array<string | number> = []): string | null {
  if (docDeepEqual(a, b)) return null
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return ptr(path)
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return ptr(path)
    const n = Math.max(a.length, b.length)
    for (let i = 0; i < n; i++) {
      const sub = firstLostField(a[i], b[i], [...path, i])
      if (sub) return sub
    }
    return ptr(path)
  }
  const ka = Object.keys(a as Record<string, unknown>)
  const kb = Object.keys(b as Record<string, unknown>)
  for (const k of ka) {
    if (!kb.includes(k)) return ptr([...path, k])
    const sub = firstLostField((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], [...path, k])
    if (sub) return sub
  }
  for (const k of kb) if (!ka.includes(k)) return ptr([...path, k])
  return ptr(path)
}

function checkLayers(
  layers: ReadonlyArray<{ order: number; parts: string[] }>,
  known: ReadonlySet<string>,
  base: Array<string | number>
): DocIssue[] {
  const out: DocIssue[] = []
  const seen = new Set<number>()
  layers.forEach((layer, j) => {
    if (seen.has(layer.order)) {
      out.push({
        code: 'E_DOC_LAYER_DUP',
        path: ptr([...base, j, 'order']),
        message: 'layer order ' + layer.order + ' is declared twice; order must be unique'
      })
    }
    seen.add(layer.order)
    layer.parts.forEach((id, k) => {
      if (!known.has(id)) {
        out.push({
          code: 'E_DOC_DANGLING',
          path: ptr([...base, j, 'parts', k]),
          message: 'layer references unknown part "' + id + '"'
        })
      }
    })
  })
  return out
}

function checkShape(doc: ShapeDoc): DocIssue[] {
  const out: DocIssue[] = []
  const levels = doc.levels ?? DEFAULT_LEVELS
  const tolerance = doc.tolerance ?? DEFAULT_TOLERANCE
  doc.parts.forEach((part, i) => {
    const first = part.contour[0]
    const last = part.contour[part.contour.length - 1]
    if (!first || !last || Math.abs(first.x - last.x) > EPS || Math.abs(first.y - last.y) > EPS) {
      out.push({
        code: 'E_DOC_CONTOUR_OPEN',
        path: ptr(['parts', i, 'contour']),
        message: 'contour must be closed (first point == last point); got ' + JSON.stringify([first, last])
      })
    }
    if (part.tone && part.tone.length > levels) {
      out.push({
        code: 'E_DOC_RAMP_LENGTH',
        path: ptr(['parts', i, 'tone']),
        message: 'tone has ' + part.tone.length + ' steps but levels is ' + levels
      })
    }
    if (part.arcLength !== undefined) {
      const measured = polylineLength(part.contour)
      const rel = Math.abs(measured - part.arcLength) / part.arcLength
      if (rel > tolerance) {
        out.push({
          code: 'E_DOC_ARC_LENGTH',
          path: ptr(['parts', i, 'arcLength']),
          message:
            'declared arcLength ' +
            part.arcLength +
            ' differs from measured ' +
            Number(measured.toFixed(4)) +
            ' by ' +
            (rel * 100).toFixed(2) +
            '% > tolerance ' +
            tolerance
        })
      }
    }
  })
  out.push(...checkLayers(doc.layers, new Set(doc.parts.map((p) => p.id)), ['layers']))
  return out
}

function checkType(doc: TypeDoc): DocIssue[] {
  const out: DocIssue[] = []
  const levels = doc.levels ?? DEFAULT_LEVELS
  if (doc.ramp && doc.ramp.length > levels) {
    out.push({
      code: 'E_DOC_RAMP_LENGTH',
      path: '/ramp',
      message: 'ramp has ' + doc.ramp.length + ' steps but levels is ' + levels
    })
  }
  return out
}

/** 固定的链序：threshold → quantize → dither/halftone → channel/crt/grain。 */
const OP_RANK: Record<RasterOpDoc['op'], number> = {
  threshold: 10,
  quantize: 20,
  dither: 30,
  halftone: 30,
  'channel-offset': 40,
  crt: 40,
  grain: 40
}

function checkRasterChain(ops: readonly RasterOpDoc[]): DocIssue[] {
  const out: DocIssue[] = []
  let last = 0
  let lastOp = '(none)'
  let hasPalette = false
  ops.forEach((op, i) => {
    const rank = OP_RANK[op.op]
    if (rank < last) {
      out.push({
        code: 'E_DOC_OP_ORDER',
        path: ptr(['ops', i]),
        message:
          '"' +
          op.op +
          '" must not come after "' +
          lastOp +
          '" (fixed order: threshold → quantize → dither → channel/crt/grain)'
      })
    }
    if (op.op === 'quantize') hasPalette = true
    if (op.op === 'dither' && !hasPalette) {
      out.push({
        code: 'E_DOC_OP_ORDER',
        path: ptr(['ops', i]),
        message: 'dither needs a palette; put a quantize op before it'
      })
    }
    last = rank
    lastOp = op.op
  })
  return out
}

/**
 * 六类非法 + 结构错误。返回全部问题（不只第一条）：越早给全，作者越少来回。
 */
export function docIssues(input: unknown): DocIssue[] {
  const parsed = authoringDocSchema.safeParse(input)
  if (!parsed.success) {
    return parsed.error.issues.map((iss) => ({
      code: 'E_DOC_SHAPE',
      path: ptr(iss.path as Array<string | number>),
      message: iss.message
    }))
  }
  const doc = parsed.data as AuthoringDoc
  const out: DocIssue[] = []
  if (doc.kind === 'shape') out.push(...checkShape(doc))
  if (doc.kind === 'figure') {
    const shapes = new Set(doc.shapes)
    doc.parts.forEach((part, i) => {
      if (!shapes.has(part.shape)) {
        out.push({
          code: 'E_DOC_DANGLING',
          path: ptr(['parts', i, 'shape']),
          message: 'part references unknown shape "' + part.shape + '"'
        })
      }
    })
    out.push(...checkLayers(doc.layers, new Set(doc.parts.map((p) => p.id)), ['layers']))
  }
  if (doc.kind === 'type') out.push(...checkType(doc))
  if (doc.kind === 'raster-chain') out.push(...checkRasterChain(doc.ops))
  // 资产文档族（D4）：引号里的语义判据都在 check-asset.ts，本文件只按 kind 分派
  if (doc.kind === 'character') out.push(...checkCharacter(doc))
  if (doc.kind === 'timeline') out.push(...checkTimeline(doc))
  if (doc.kind === 'camera-plan') out.push(...checkCameraPlan(doc))
  if (doc.kind === 'stage') out.push(...checkStage(doc))
  if (doc.kind === 'motion') out.push(...checkMotion(doc))
  if (doc.kind === 'audio-score') out.push(...checkAudioScore(doc))
  if (doc.kind === 'play') out.push(...checkPlay(doc))

  // 往返：JSON 之后必须逐字段相同（NaN/undefined/函数会在这里现形）
  const round = JSON.parse(JSON.stringify(doc)) as unknown
  const lost = firstLostField(doc, round)
  if (lost) {
    out.push({
      code: 'E_DOC_ROUNDTRIP',
      path: lost,
      message: 'field does not survive JSON round-trip (NaN/undefined/function?)'
    })
  }
  return out
}

/** checkDoc 的结论形态：合法返回 kind，不合法返回全部具名错误。 */
export function checkDocResult(input: unknown): DocCheckResult {
  if (typeof input === 'object' && input !== null) {
    const kind = (input as { kind?: unknown }).kind
    if (typeof kind === 'string' && !(AUTHORING_DOC_KINDS as readonly string[]).includes(kind)) {
      return {
        ok: false,
        errors: [{ code: 'E_DOC_KIND', path: '/kind', message: 'unknown doc kind "' + kind + '"' }]
      }
    }
  }
  const errors = docIssues(input)
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, kind: (input as AuthoringDoc).kind }
}
