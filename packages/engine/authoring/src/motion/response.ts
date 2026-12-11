/**
 * R4 响应式反馈（A03）：速度/高度 → 材质与尾迹的曲线、封顶与切镜断点。
 *
 * 判据先写定：
 *  - 归一化 x = clamp(值 / gain, 0, 1)，曲线只认 linear / ease（smoothstep）/ expo（1-e^-3x）三种；
 *  - 尾迹长度封顶在 cap，任何输入都不超过它；
 *  - 切镜断点（cuts）之后重新起算，断点两侧的响应不跨镜平均；
 *  - 尾迹必须与绑定量一起变化：速度变了尾迹长度不变就是「伪拖影」，审计拒绝。
 */
export type ResponseCurveKind = 'linear' | 'ease' | 'expo'

export interface ResponseCurve {
  kind: ResponseCurveKind
  gain: number
  cap: number
}

export interface ResponseInput {
  curve: ResponseCurve
  binds: 'speed' | 'height'
  frame: number
  speed: number
  height: number
  cuts?: readonly number[]
}

export interface ResponseValue {
  frame: number
  binds: 'speed' | 'height'
  x: number
  trailLength: number
  trailOpacity: number
  roughnessDelta: number
  cutResetFrame: number | null
}

function shape(kind: ResponseCurveKind, x: number): number {
  if (kind === 'ease') return x * x * (3 - 2 * x)
  if (kind === 'expo') return 1 - Math.exp(-3 * x)
  return x
}

export function resolveResponse(input: ResponseInput): ResponseValue {
  if (!input || typeof input !== 'object') throw new Error('E_RESPONSE_INPUT: must be an object')
  const { curve, binds, frame, speed, height } = input
  if (!curve || (curve.kind !== 'linear' && curve.kind !== 'ease' && curve.kind !== 'expo')) {
    throw new Error('E_RESPONSE_CURVE: /curve/kind must be linear, ease or expo')
  }
  if (!Number.isFinite(curve.gain) || curve.gain <= 0) throw new Error('E_RESPONSE_GAIN: /curve/gain must be positive')
  if (!Number.isFinite(curve.cap) || curve.cap <= 0) throw new Error('E_RESPONSE_CAP: /curve/cap must be positive')
  if (binds !== 'speed' && binds !== 'height') throw new Error('E_RESPONSE_BINDS: /binds must be speed or height')
  if (!Number.isInteger(frame) || frame < 0) throw new Error('E_RESPONSE_FRAME: /frame must be a non-negative integer')
  const raw = binds === 'height' ? height : speed
  if (!Number.isFinite(raw) || raw < 0) throw new Error('E_RESPONSE_VALUE: bound value must be finite and >= 0')
  const cutResetFrame = (input.cuts ?? []).filter((f) => f <= frame).reduce((best, f) => (f > best ? f : best), -1)
  const x = Math.min(1, raw / curve.gain)
  const s = shape(curve.kind, x)
  return {
    frame,
    binds,
    x,
    trailLength: curve.cap * s,
    trailOpacity: 0.2 + 0.7 * s,
    roughnessDelta: -0.3 * s,
    cutResetFrame: cutResetFrame >= 0 ? cutResetFrame : null
  }
}

export interface TrailAuditSample {
  frame: number
  value: number
  trailPx: number
}

export interface TrailAuditResult {
  ok: boolean
  code: 'E_RESPONSE_TRAIL_NOT_BOUND' | 'E_RESPONSE_TRAIL_NO_SWEEP' | null
  detail: string
}

/**
 * 尾迹审计：绑定量变了、尾迹长度必须跟着变。
 *  - 绑定量没有跨度（极差 / 量级 <= 1%）→ E_RESPONSE_TRAIL_NO_SWEEP（没扫到，不是通过）；
 *  - 跨度够但尾迹像素长度全一样（极差 <= 1 px）→ E_RESPONSE_TRAIL_NOT_BOUND（伪拖影）；
 *  - 否则按绑定量排序后要求线性相关 >= 0.9。
 */
export function auditTrailBinding(samples: readonly TrailAuditSample[]): TrailAuditResult {
  if (!Array.isArray(samples) || samples.length < 2) {
    return { ok: false, code: 'E_RESPONSE_TRAIL_NO_SWEEP', detail: 'need at least two samples' }
  }
  const ordered = [...samples].sort((a, b) => a.value - b.value)
  const values = ordered.map((s) => s.value)
  const trails = ordered.map((s) => s.trailPx)
  const valueSpread = Math.max(...values) - Math.min(...values)
  const valueScale = Math.max(1e-9, Math.max(...values.map((v) => Math.abs(v))))
  if (valueSpread / valueScale <= 1e-2) {
    return { ok: false, code: 'E_RESPONSE_TRAIL_NO_SWEEP', detail: 'bound value does not sweep' }
  }
  const trailSpread = Math.max(...trails) - Math.min(...trails)
  if (trailSpread <= 1) {
    return {
      ok: false,
      code: 'E_RESPONSE_TRAIL_NOT_BOUND',
      detail: 'trail length is constant while the bound value sweeps'
    }
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const mv = mean(values)
  const mt = mean(trails)
  let num = 0
  let dv = 0
  let dt = 0
  for (let i = 0; i < ordered.length; i++) {
    num += (values[i] - mv) * (trails[i] - mt)
    dv += (values[i] - mv) ** 2
    dt += (trails[i] - mt) ** 2
  }
  const r = dv === 0 || dt === 0 ? 0 : num / Math.sqrt(dv * dt)
  if (!(r >= 0.9)) {
    return {
      ok: false,
      code: 'E_RESPONSE_TRAIL_NOT_BOUND',
      detail: 'trail does not track the bound value (r=' + r.toFixed(3) + ')'
    }
  }
  return { ok: true, code: null, detail: 'r=' + r.toFixed(3) }
}
