import type { RenderPlan } from '@framegantry/schema'

/**
 * 帧区间与分段。
 *
 * 口径：区间的 `end` **含末帧**（`{start:0,end:179}` = 180 帧）。人类与 ffmpeg 的
 * `--end` 都是「秒」，这里是帧，转换只在 `argv.ts` 一处发生。
 */
export interface FrameRange {
  start: number
  end: number
}

export interface SegmentPlanEntry {
  index: number
  start: number
  end: number
  frames: number
  /** 由帧数预算切出来的技术切点（不是故事切点）：不进切点对齐判据 */
  technical?: true
}

export interface SegmentPlanOptions {
  /** 允许不覆盖整片（`--range` 的单段渲染）；不给则要求首尾相接铺满 */
  partial?: boolean
  /** alpha 帧数预算：单段超过它就在预算处切一段 */
  frameBudget?: number
}

export class SegmentError extends Error {
  code: string
  detail: Record<string, unknown>
  constructor(code: string, detail: Record<string, unknown> = {}) {
    super(code + (detail.message ? ': ' + String(detail.message) : ''))
    this.name = 'SegmentError'
    this.code = code
    this.detail = detail
  }
}

/**
 * ``--range`` 的四种写法：`12`（单帧）/ `a:b` / `a:`（到片尾）/ `:`（整片）。
 * 非法值直接报错，不静默截断——截断会把「我写错了」变成「渲了别的区间」。
 */
export function parseFrameRange(text: string, durationFrames: number): FrameRange {
  const raw = text.trim()
  if (raw === '') throw new SegmentError('E_SEGMENT_RANGE', { message: 'empty range' })
  if (raw === ':') return { start: 0, end: durationFrames - 1 }
  if (!raw.includes(':')) {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < 0 || n > durationFrames - 1)
      throw new SegmentError('E_SEGMENT_RANGE', { message: raw + ' is not a frame in 0..' + (durationFrames - 1) })
    return { start: n, end: n }
  }
  const [a, b] = raw.split(':')
  const start = a === '' || a === undefined ? 0 : Number(a)
  const end = b === '' || b === undefined ? durationFrames - 1 : Number(b)
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < 0)
    throw new SegmentError('E_SEGMENT_RANGE', { message: raw + ' is not a frame range' })
  if (start > end) throw new SegmentError('E_SEGMENT_RANGE', { message: raw + ': start > end' })
  if (end > durationFrames - 1)
    throw new SegmentError('E_SEGMENT_RANGE', { message: raw + ': end beyond durationFrames-1' })
  return { start, end }
}

/**
 * 允许的切点集合：段落边界（组件起止）∪ 已声明切点（hard 帧）∪ 转场中点（dissolve）。
 * 这是「切点必须落段落边界或转场中点」的唯一判据来源。
 */
export function allowedCutFrames(plan: RenderPlan): number[] {
  const out = new Set<number>()
  for (const c of plan.components) {
    if (c.startFrame > 0 && c.startFrame < plan.durationFrames) out.add(c.startFrame)
    if (c.endFrame + 1 > 0 && c.endFrame + 1 < plan.durationFrames) out.add(c.endFrame + 1)
  }
  for (const cut of plan.cuts) {
    if (cut.frame > 0 && cut.frame < plan.durationFrames) out.add(cut.frame)
    if (cut.kind === 'dissolve' && typeof cut.endFrame === 'number') {
      const mid = Math.floor((cut.frame + cut.endFrame) / 2)
      if (mid > 0 && mid < plan.durationFrames) out.add(mid)
    }
  }
  return [...out].sort((a, b) => a - b)
}

function nearest(candidates: readonly number[], frame: number, count: number): number[] {
  return [...candidates].sort((a, b) => Math.abs(a - frame) - Math.abs(b - frame) || a - b).slice(0, count)
}

/**
 * 分段计划。三段校验按序：区间合法 → 覆盖关系（有序、不重叠、不留缺口）→ 切点对齐。
 * 对齐只判**用户声明的切点**；预算切出来的技术切点不参与（它由帧数决定，不是故事切点）。
 */
export function planSegments(
  plan: RenderPlan,
  ranges?: readonly FrameRange[],
  opts: SegmentPlanOptions = {}
): SegmentPlanEntry[] {
  const duration = plan.durationFrames
  const declared: FrameRange[] =
    ranges && ranges.length > 0 ? ranges.map((r) => ({ ...r })) : [{ start: 0, end: duration - 1 }]

  for (const r of declared) {
    if (!Number.isInteger(r.start) || !Number.isInteger(r.end))
      throw new SegmentError('E_SEGMENT_RANGE', { message: JSON.stringify(r) + ' is not integral' })
    if (r.start < 0 || r.end < 0 || r.start > r.end || r.end > duration - 1)
      throw new SegmentError('E_SEGMENT_RANGE', {
        message: JSON.stringify(r) + ' outside 0..' + (duration - 1)
      })
  }

  if (!opts.partial) {
    for (let i = 1; i < declared.length; i++) {
      const prev = declared[i - 1] as FrameRange
      const cur = declared[i] as FrameRange
      if (cur.start <= prev.end)
        throw new SegmentError('E_SEGMENT_OVERLAP', {
          message: JSON.stringify(prev) + ' overlaps ' + JSON.stringify(cur)
        })
      if (cur.start !== prev.end + 1)
        throw new SegmentError('E_SEGMENT_GAP', { message: 'gap between ' + prev.end + ' and ' + cur.start })
    }
    const first = declared[0] as FrameRange
    const last = declared[declared.length - 1] as FrameRange
    if (first.start !== 0 || last.end !== duration - 1)
      throw new SegmentError('E_SEGMENT_GAP', {
        message: 'segments must cover 0..' + (duration - 1) + ', got ' + first.start + '..' + last.end
      })
  }

  const allowed = allowedCutFrames(plan)
  for (let i = 1; i < declared.length; i++) {
    const start = (declared[i] as FrameRange).start
    if (!allowed.includes(start))
      throw new SegmentError('E_SEGMENT_CUT_UNALIGNED', {
        message: 'cut at frame ' + start + ' is neither a segment boundary nor a transition midpoint',
        nearest: nearest(allowed, start, 3)
      })
  }
  if (opts.partial && declared.length === 1 && (declared[0] as FrameRange).start > 0) {
    const start = (declared[0] as FrameRange).start
    if (!allowed.includes(start))
      throw new SegmentError('E_SEGMENT_CUT_UNALIGNED', {
        message: 'range starts at frame ' + start + ' which is neither a segment boundary nor a transition midpoint',
        nearest: nearest(allowed, start, 3)
      })
  }

  const out: SegmentPlanEntry[] = []
  const push = (start: number, end: number, technical?: true) => {
    out.push({
      index: out.length,
      start,
      end,
      frames: end - start + 1,
      ...(technical ? { technical } : {})
    })
  }
  if (opts.frameBudget !== undefined && opts.frameBudget > 0 && !Number.isSafeInteger(opts.frameBudget))
    throw new SegmentError('E_SEGMENT_RANGE', { message: 'frameBudget must be an integer' })
  const budget = opts.frameBudget !== undefined && opts.frameBudget > 0 ? opts.frameBudget : null
  for (const r of declared) {
    if (budget === null) {
      push(r.start, r.end)
      continue
    }
    let cursor = r.start
    while (cursor <= r.end) {
      const sliceEnd = Math.min(r.end, cursor + budget - 1)
      push(cursor, sliceEnd, cursor === r.start ? undefined : true)
      cursor = sliceEnd + 1
    }
  }
  return out
}

export const STALL_GAP_MIN_MS = 45_000
export const STALL_GAP_MAX_MS = 600_000
/** 保守捕获倍率：没有同后端实测中位数时用它 */
export const DEFAULT_CAPTURE_FACTOR = 10

export interface StallGapDerivation {
  stallGapMs: number
  inputs: { segmentFrames: number; fps: number; captureFactor: number; rawMs: number }
}

/**
 * `--stall-gap` 的默认值推导：
 * `clamp(段帧数 ÷ fps × 捕获倍率, 45s, 600s)`。
 *
 * 为什么按**段**而不是按片：单次渲染活不过约 45s 是宿主的单次渲染上限，长片靠分段续命；
 * 按整片推导会让「段数越多，阈值越大」，把误杀藏起来。倍率是待标定值，
 * 这里只给保守 10×，并把它回传给报告（推导输入可复核）。
 */
export function deriveStallGapMs(input: {
  segmentFrames: number
  fps: number
  captureFactor?: number
}): StallGapDerivation {
  const captureFactor = input.captureFactor ?? DEFAULT_CAPTURE_FACTOR
  const rawMs = (input.segmentFrames / input.fps) * captureFactor * 1000
  const stallGapMs = Math.min(STALL_GAP_MAX_MS, Math.max(STALL_GAP_MIN_MS, Math.round(rawMs)))
  return { stallGapMs, inputs: { segmentFrames: input.segmentFrames, fps: input.fps, captureFactor, rawMs } }
}

export interface SegmentsJsonEntry {
  index: number
  startFrame: number
  endFrame: number
  frames: number
  dir: string
  technical?: true
  /** kill 后续渲的依据：段内首末帧的 sha256 */
  firstSha256?: string
  lastSha256?: string
  encoded?: string
}

export interface SegmentsJson {
  version: 1
  fps: number
  durationFrames: number
  captureBackend: 'alpha' | 'opaque'
  frameBudget: number | null
  stallGapMs: number
  stallGapSource: 'explicit' | 'derived' | 'policy-default'
  segments: SegmentsJsonEntry[]
}

export function segmentsJsonPath(outDir: string): string {
  return outDir + '/segments.json'
}
