/**
 * 逐帧独立运动模糊的曝光窗默认关闭，仅接受显式授权。
 *
 * 曝光约束：
 *  - 曝光窗、采样步长、快门相位锁在**全片绝对帧时**与同一条轨上；
 *  - 工作分片/局部导出边界**不裁窗**；只有镜头端点、硬切、已声明停点按语义裁窗并归一；
 *  - 不读上帧结果、不积历史、不借下一镜像素；
 *  - 采样是 (frame, fps, shutter, shot) 的纯函数：独立 seek 与顺序渲染同帧必须同值。
 */
export const MOTION_BLUR_DEFAULT_ENABLED = false

export class ExposureError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(code + ': ' + message)
    this.name = 'ExposureError'
    this.code = code
  }
}

/** 未获授权的请求直接拒绝，避免静默关闭效果。 */
export function assertMotionBlurAllowed(authorized: boolean): void {
  if (authorized !== true)
    throw new ExposureError(
      'E_MOTION_BLUR_NOT_AUTHORIZED',
      'per-frame motion blur requires explicit authorization (authorized: true)'
    )
}

export interface ShotBounds {
  /** 镜头起点（绝对帧时，可为小数） */
  start: number
  /** 镜头终点（绝对帧时） */
  end: number
  /** 已声明的停点（绝对帧时）：只有这些时刻按语义裁窗 */
  stops?: readonly number[]
}

export interface ExposureRequest {
  /** 当前帧（绝对帧时；整数帧号，小数表示子帧） */
  frame: number
  fps: number
  /** 快门占总帧时的比例：180° = 0.5 */
  shutter: number
  shot: ShotBounds
}

export interface ResolvedWindow {
  /** 实际采样区间（绝对帧时） */
  start: number
  end: number
  /** 未裁窗的名义区间（证据：裁了多少要能看见） */
  nominal: { start: number; end: number }
  clampedBy: 'none' | 'shot-start' | 'shot-end' | 'stop'
  stop?: number
  /** 区间退化到 0 时退回「当前时刻单样本」 */
  degenerate: boolean
}

function clampTo(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/**
 * 解算本帧曝光窗。只接受**镜头语义**边界（起点/终点/停点）：
 * 分片边界不是参数，因此不可能被当成裁窗理由——这是「分片不裁窗」的结构保证。
 */
export function resolveExposureWindow(r: ExposureRequest): ResolvedWindow {
  if (!Number.isFinite(r.frame)) throw new ExposureError('E_EXPOSURE_FRAME', 'frame must be finite')
  if (!Number.isFinite(r.fps) || r.fps <= 0) throw new ExposureError('E_EXPOSURE_FPS', 'fps must be > 0')
  if (!Number.isFinite(r.shutter) || r.shutter <= 0 || r.shutter > 1)
    throw new ExposureError('E_EXPOSURE_SHUTTER', 'shutter must be within (0,1] of one frame, got ' + r.shutter)
  const half = r.shutter / 2
  const nominalStart = r.frame - half
  const nominalEnd = r.frame + half
  let start = nominalStart
  let end = nominalEnd
  let clampedBy: ResolvedWindow['clampedBy'] = 'none'
  let stop: number | undefined
  if (start < r.shot.start) {
    start = r.shot.start
    clampedBy = 'shot-start'
  }
  if (end > r.shot.end) {
    end = r.shot.end
    clampedBy = 'shot-end'
  }
  // 停点裁窗：窗口跨过已声明停点时，从停点处截断（不把停点前后的姿态混进同一帧）
  for (const s of [...(r.shot.stops ?? [])].sort((a, b) => a - b)) {
    if (start < s && s < end) {
      if (s < r.frame) start = s
      else end = s
      clampedBy = 'stop'
      stop = s
    }
  }
  const degenerate = end <= start
  return {
    start: degenerate ? r.frame : start,
    end: degenerate ? r.frame : end,
    nominal: { start: nominalStart, end: nominalEnd },
    clampedBy,
    ...(stop !== undefined ? { stop } : {}),
    degenerate
  }
}

export interface ExposureSample {
  /** 绝对帧时 */
  time: number
  /** 归一化权重（固定步长中点采样，权重和为 1） */
  weight: number
}

/** 固定步长、固定相位：第 i 个样本取区间内 (i+0.5)/count 处，不做抖动。 */
export function exposureSamples(w: ResolvedWindow, count: number): ExposureSample[] {
  if (!Number.isInteger(count) || count < 1) throw new ExposureError('E_EXPOSURE_SAMPLES', 'count must be >= 1')
  if (w.end <= w.start) return [{ time: w.start, weight: 1 }]
  const out: ExposureSample[] = []
  for (let i = 0; i < count; i++)
    out.push({ time: w.start + ((i + 0.5) / count) * (w.end - w.start), weight: 1 / count })
  return out
}

/**
 * 线性光里按权重累加**预乘**样本。样本顺序不影响结果（浮点加法的顺序误差 < 1e-12）。
 * 注意：这里只做「同一曝光窗内的平均」，不读上一帧、不积历史。
 */
export function accumulatePremultiplied(frames: readonly Float64Array[], weights: readonly number[]): Float64Array {
  if (frames.length === 0) throw new ExposureError('E_EXPOSURE_EMPTY', 'at least one sample is required')
  if (frames.length !== weights.length)
    throw new ExposureError('E_EXPOSURE_WEIGHTS', 'frames and weights must have the same length')
  const out = new Float64Array(frames[0]!.length)
  for (let i = 0; i < frames.length; i++) addPremultipliedSample(out, frames[i]!, weights[i]!)
  return out
}

/** Add one composed frame so a host can release samples before reading the next. */
function addPremultipliedSample(out: Float64Array, frame: Float64Array, weight: number): void {
  if (frame.length !== out.length) throw new ExposureError('E_EXPOSURE_SHAPE', 'sample shapes differ')
  for (let k = 0; k < out.length; k++) out[k] = out[k]! + frame[k]! * weight
}

/**
 * 曝光窗 → **可交给内部渲染边界的采样计划**。
 *
 * 它只做一件可独立的事：把「这一帧要采哪几个绝对时刻、各占多少权重」算成计划，
 * 交给内部边界去逐时刻渲染并累加（累加用 `accumulatePremultiplied`）。
 * 三条硬约束：
 *  - **不伪造整数帧**：采样时刻是小数的，这里既不四舍五入、也不按整数帧复制样本；
 *    真实渲染端必须能接受小数时刻，否则应当失败，而不是悄悄渲同一帧 N 次。
 *  - **默认关闭**：没拿到授权时 `assertMotionBlurAllowed` 直接拒绝，不存在「装上就开」的路径。
 *  - **不读历史**：计划只由 (frame, fps, shutter, shot) 决定，与渲染顺序无关。
 */
export interface ExposureCapturePlan {
  frame: number
  /** 采样时刻（绝对帧时，可为小数）：内部边界按它驱动渲染 */
  times: number[]
  /** 与 times 一一对应的归一化权重 */
  weights: number[]
  /** 解算出的窗口（证据：裁了多少、被谁裁，都要能看见） */
  window: ResolvedWindow
  /** 采样数：预算由调用方给，这里不自造默认值 */
  samples: number
}

export function exposureCapturePlan(
  request: ExposureRequest,
  samples: number,
  authorized: boolean,
  scale = 1
): ExposureCapturePlan {
  assertMotionBlurAllowed(authorized)
  const base = resolveExposureWindow(request)
  if (!Number.isFinite(scale) || scale < 0 || scale > 1) throw new ExposureError('E_EXPOSURE_SHUTTER', 'invalid scale')
  const window =
    scale === 1
      ? base
      : scale === 0
        ? { ...base, start: request.frame, end: request.frame, degenerate: true }
        : resolveExposureWindow({ ...request, shutter: request.shutter * scale })
  const points = exposureSamples(window, samples)
  const times = points.map((p) => p.time)
  // Render each representable instant once; formatting for diagnostics does not define time identity.
  for (const t of times)
    if (!Number.isFinite(t) || t < window.start || t > window.end)
      throw new ExposureError('E_EXPOSURE_SAMPLE_OUTSIDE', 'sample at ' + t + ' is outside the resolved window')
  if (new Set(times).size !== times.length)
    throw new ExposureError('E_EXPOSURE_DEGENERATE_PLAN', 'sample instants cannot be distinguished at this frame scale')
  return { frame: request.frame, times, weights: points.map((p) => p.weight), window, samples }
}

/** 覆盖率参考（解析真值）：匀速目标在曝光窗内扫过的区间与像素区间的重叠占总扫过长度的比例。 */
export function analyticCoverage(u: number, x0: number, speed: number, duration: number, width: number): number {
  const travel = speed * duration
  if (travel <= 0) return u >= x0 && u < x0 + width ? 1 : 0
  const lo = Math.max(x0, u - width)
  const hi = Math.min(x0 + travel, u)
  return clampTo((hi - lo) / travel, 0, 1)
}
