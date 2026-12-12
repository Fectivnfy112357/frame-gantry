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
  /** 自发光强度（材质档响应，0..1）：与 s 同向，供组件把「速度/高度」落到材质上。 */
  materialEmissive: number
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
    materialEmissive: s,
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

export interface ResponseRealizationSample {
  /** 声明里的 cap（同一曲线、同一 gain、同一 binds）。 */
  cap: number
  /** 实测尾迹像素长度（同一帧、同一量法）。 */
  trailPx: number
  /** 该帧画面摘要；两臂相同即「声明改了、画面没变」。 */
  frameDigest?: string
}

export interface ResponseRealizationResult {
  ok: boolean
  code: 'E_RESPONSE_DECLARATION_NOT_SWEPT' | 'E_RESPONSE_UNCHANGED' | 'E_RESPONSE_NOT_REALIZED' | null
  detail: string
}

/**
 * 声明兑现审计：声明的 cap 必须真的改画面，而且画面长度要落在声明算出的像素上。
 *
 * 判据（按顺序）：
 *  - 少于两个 cap 不同的样本 → E_RESPONSE_DECLARATION_NOT_SWEPT（没扫到声明，不是通过）；
 *  - 两臂画面摘要相同、或尾迹像素极差 <= 1 px → E_RESPONSE_UNCHANGED（声明改了、画面没变）；
 *  - 实测长度与「cap × 像素/单位」相差超过容差 → E_RESPONSE_NOT_REALIZED（画面与声明不符）；
 *  - 否则通过，detail 记每臂的声明期望值与实测值。
 *
 * 它只吃实测读数，不读像素、不重渲：渲染与量法由调用方负责，这里只判「声明与观测是否同一事实」。
 */
export function auditResponseRealization(input: {
  pxPerUnit: number
  samples: readonly ResponseRealizationSample[]
  tolerancePct?: number
}): ResponseRealizationResult {
  const pxPerUnit = input && input.pxPerUnit
  if (typeof pxPerUnit !== 'number' || !Number.isFinite(pxPerUnit) || pxPerUnit <= 0) {
    throw new Error('E_RESPONSE_AUDIT_SCALE: /pxPerUnit must be a finite positive number')
  }
  const tolerance = input.tolerancePct === undefined ? 0.15 : input.tolerancePct
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error('E_RESPONSE_AUDIT_TOLERANCE: /tolerancePct must be a finite positive number')
  }
  const samples = Array.isArray(input.samples) ? input.samples : []
  if (samples.length < 2) {
    return {
      ok: false,
      code: 'E_RESPONSE_DECLARATION_NOT_SWEPT',
      detail: 'need at least two samples with different declared caps'
    }
  }
  for (const s of samples) {
    if (!s || typeof s.cap !== 'number' || !Number.isFinite(s.cap) || s.cap <= 0) {
      throw new Error('E_RESPONSE_AUDIT_CAP: every sample needs a finite positive cap')
    }
    if (typeof s.trailPx !== 'number' || !Number.isFinite(s.trailPx) || s.trailPx < 0) {
      throw new Error('E_RESPONSE_AUDIT_TRAIL: every sample needs a finite non-negative trailPx')
    }
  }
  const caps = samples.map((s) => s.cap)
  if (Math.max(...caps) - Math.min(...caps) <= 1e-9) {
    return {
      ok: false,
      code: 'E_RESPONSE_DECLARATION_NOT_SWEPT',
      detail: 'declared caps do not sweep'
    }
  }
  const digests = samples.map((s) => s.frameDigest).filter((d): d is string => typeof d === 'string')
  if (digests.length === samples.length && new Set(digests).size === 1) {
    return {
      ok: false,
      code: 'E_RESPONSE_UNCHANGED',
      detail: 'the declared cap changed but every sample frame is identical (' + digests[0] + ')'
    }
  }
  const trails = samples.map((s) => s.trailPx)
  if (Math.max(...trails) - Math.min(...trails) <= 1) {
    return {
      ok: false,
      code: 'E_RESPONSE_UNCHANGED',
      detail: 'the declared cap changed but the measured trail length is constant'
    }
  }
  const rows: string[] = []
  for (const s of samples) {
    const expected = s.cap * pxPerUnit
    const delta = Math.abs(s.trailPx - expected) / Math.max(1e-9, expected)
    rows.push('cap=' + s.cap + ' expected=' + expected.toFixed(2) + 'px measured=' + s.trailPx + 'px')
    if (delta > tolerance) {
      return {
        ok: false,
        code: 'E_RESPONSE_NOT_REALIZED',
        detail:
          'cap=' +
          s.cap +
          ' declares ' +
          expected.toFixed(2) +
          'px at ' +
          pxPerUnit +
          ' px/unit, measured ' +
          s.trailPx +
          'px (' +
          (delta * 100).toFixed(1) +
          '% off)'
      }
    }
  }
  return { ok: true, code: null, detail: rows.join('; ') }
}

export interface ResponseBindingSample {
  /** 声明绑定的量（`binds` 的取值）。 */
  value: number
  /** 实测尾迹像素长度（同一帧、同一量法）。 */
  trailPx: number
}

export interface ResponseBindingAuditResult {
  ok: boolean
  code: 'E_RESPONSE_BINDING_NOT_SWEPT' | 'E_RESPONSE_TRAIL_FORGED' | 'E_RESPONSE_TRAIL_NOT_REALIZED' | null
  detail: string
}

/**
 * 声明绑定审计（A03 的「伪拖影」判据）：实测长度必须落在**声明曲线**算出的像素上。
 *
 * 与 `auditResponseRealization` 的分工：后者只比 cap 与帧摘要，分不开「封顶饱和」与「恒定尾迹」；
 * 这里把 gain/kind 一起算进期望值，并且**必须至少有一个样本在封顶以下**——
 *  - 全部样本都在封顶以上 → `E_RESPONSE_BINDING_NOT_SWEPT`（饱和读数分不出合法封顶与伪造尾迹，不是通过）；
 *  - 封顶以下的样本偏离期望 → `E_RESPONSE_TRAIL_FORGED`（画了尾迹但不随声明绑定变化）；
 *  - 封顶以上的样本偏离 cap → `E_RESPONSE_TRAIL_NOT_REALIZED`（连封顶长度都对不上）；
 *  - 否则通过。合法封顶饱和（封顶以下样本正常、封顶以上都在 cap）会通过，不被误拒。
 *
 * 只吃实测读数，不重渲；像素与单位由调用方按同一机位给出。
 */
export function auditResponseBinding(input: {
  curve: ResponseCurve
  pxPerUnit: number
  samples: readonly ResponseBindingSample[]
  tolerancePct?: number
}): ResponseBindingAuditResult {
  const curve = input && input.curve
  if (!curve || (curve.kind !== 'linear' && curve.kind !== 'ease' && curve.kind !== 'expo')) {
    throw new Error('E_RESPONSE_AUDIT_CURVE: /curve/kind must be linear, ease or expo')
  }
  if (!Number.isFinite(curve.gain) || curve.gain <= 0)
    throw new Error('E_RESPONSE_AUDIT_GAIN: /curve/gain must be positive')
  if (!Number.isFinite(curve.cap) || curve.cap <= 0)
    throw new Error('E_RESPONSE_AUDIT_CAP: /curve/cap must be positive')
  const pxPerUnit = input.pxPerUnit
  if (typeof pxPerUnit !== 'number' || !Number.isFinite(pxPerUnit) || pxPerUnit <= 0) {
    throw new Error('E_RESPONSE_AUDIT_SCALE: /pxPerUnit must be a finite positive number')
  }
  const tolerance = input.tolerancePct === undefined ? 0.15 : input.tolerancePct
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error('E_RESPONSE_AUDIT_TOLERANCE: /tolerancePct must be a finite positive number')
  }
  const samples = Array.isArray(input.samples) ? input.samples : []
  if (samples.length < 2) {
    return { ok: false, code: 'E_RESPONSE_BINDING_NOT_SWEPT', detail: 'need at least two samples' }
  }
  for (const s of samples) {
    if (!s || typeof s.value !== 'number' || !Number.isFinite(s.value) || s.value < 0) {
      throw new Error('E_RESPONSE_AUDIT_VALUE: every sample needs a finite non-negative value')
    }
    if (typeof s.trailPx !== 'number' || !Number.isFinite(s.trailPx) || s.trailPx < 0) {
      throw new Error('E_RESPONSE_AUDIT_TRAIL: every sample needs a finite non-negative trailPx')
    }
  }
  const values = samples.map((s) => s.value)
  const spread = Math.max(...values) - Math.min(...values)
  if (spread / Math.max(1, Math.max(...values)) <= 1e-2) {
    return { ok: false, code: 'E_RESPONSE_BINDING_NOT_SWEPT', detail: 'bound value does not sweep' }
  }
  const rows: string[] = []
  const mismatches: Array<{ subCap: boolean; text: string }> = []
  let subCapMeasurable = 0
  for (const s of samples) {
    const x = Math.min(1, s.value / curve.gain)
    const expected = curve.cap * shape(curve.kind, x) * pxPerUnit
    const subCap = x < 1 - 1e-9
    if (subCap && expected >= 2) subCapMeasurable += 1
    rows.push(
      'value=' + s.value + ' x=' + x.toFixed(3) + ' expected=' + expected.toFixed(2) + 'px measured=' + s.trailPx + 'px'
    )
    if (Math.abs(s.trailPx - expected) / Math.max(1, expected) > tolerance) {
      mismatches.push({ subCap, text: rows[rows.length - 1] as string })
    }
  }
  if (subCapMeasurable === 0) {
    return {
      ok: false,
      code: 'E_RESPONSE_BINDING_NOT_SWEPT',
      detail:
        'no measurable sample below the declared cap; a saturated reading cannot tell a forged trail from a legit cap'
    }
  }
  if (mismatches.length > 0) {
    const first = mismatches[0] as { subCap: boolean; text: string }
    return {
      ok: false,
      code: first.subCap ? 'E_RESPONSE_TRAIL_FORGED' : 'E_RESPONSE_TRAIL_NOT_REALIZED',
      detail: first.text + ' (tolerance ' + (tolerance * 100).toFixed(0) + '%)'
    }
  }
  return { ok: true, code: null, detail: rows.join('; ') }
}
