/**
 * 内部结构记录。
 *
 * 它回答的问题只有一个：**引擎在这次渲染里，实际知道什么结构，知道到什么粒度。**
 *
 * 它不是：公开 sidecar、现行 fingerprint、捕获凭据、门禁证据或 契约版本／交付证据 的替代。
 *  - 记录只随构建产物产生，唯一的生产消费者是**按需体检**；默认创作流程不读、不提示、不排序。
 *  - 记录可以引用捕获凭据的 digest，但**不能**反向授权或改写凭据；缺记录不影响凭据成立。
 *  - 记录里的「已证实」必须带来源与粒度；拿不到见证的事实写「已声明未证实」或「未声明」，
 *    **未知一律 null，不填 0**（0 是「观测到零次」，与「没有观测」是两个事实）。
 *
 * 四栏（S7）：
 *   confirmed            已证实 —— 有来源与粒度
 *   declared-unconfirmed 已声明但未证实 —— 有声明，缺合成/外部见证
 *   undeclared           未声明 —— 作者没声明，引擎不猜
 *   not-applicable       不适用 —— 该字段对这条链没有意义（如无相机轨的平面片）
 *
 * 归并口径（〔R5〕）：按「实例/实体 ID + 绝对帧」归并。同帧重复且一致可去重；
 * 不一致**不得择一补值**，原样记冲突并把该字段降级为「已声明未证实」。
 */
import { digestOf } from '../digest.ts'
export {
  issueDeliveryChecks,
  hasIssuedDeliveryChecks,
  issueRevisionChecks,
  hasIssuedRevisionChecks,
  type DeliveryChecks,
  type RevisionChecks
} from './evidence.ts'

/** 记录版本。与 fingerprint、捕获凭据、装配契约各自独立记版。 */
export const STRUCTURE_RECORD_VERSION = 'qps/1.0.0'

export type FactStatus = 'confirmed' | 'declared-unconfirmed' | 'undeclared' | 'not-applicable'

/** 事实来源。顺序即强弱：composition > solve > declaration > external（外部来源单独标）。 */
export type FactSource = 'declaration' | 'solve' | 'composition' | 'external'

/**
 * 一条事实。value 只在 confirmed 时保证可信；declared-unconfirmed 时它是「声明值」，
 * 不是观测值，读的人必须按 status 决定要不要用。
 */
export interface Fact<T> {
  status: FactStatus
  /** 未证实/未声明/不适用时为 null。 */
  source: FactSource | null
  /** 粒度，如 'instance' / 'frame' / 'film'；null = 没有可用粒度。 */
  granularity: string | null
  value: T | null
  /** status !== 'confirmed' 时必须给原因；confirmed 时可为 null。 */
  reason: string | null
}

export function confirmed<T>(source: FactSource, granularity: string, value: T): Fact<T> {
  return { status: 'confirmed', source, granularity, value, reason: null }
}

export function declaredUnconfirmed<T>(granularity: string | null, reason: string, value: T | null = null): Fact<T> {
  return { status: 'declared-unconfirmed', source: 'declaration', granularity, value, reason }
}

export function undeclared<T>(reason: string): Fact<T> {
  return { status: 'undeclared', source: null, granularity: null, value: null, reason }
}

export function notApplicable<T>(reason: string): Fact<T> {
  return { status: 'not-applicable', source: null, granularity: null, value: null, reason }
}

/** 冲突：同一键在两份记录里给了不同的值。不择一、不平均、不取最后写入。 */
export interface StructureConflict {
  /** 归并键，如 'camera/42' 或 'operation/op-1/stateFrame'。 */
  key: string
  /** 谁先给的（来源标记）。 */
  left: { source: FactSource | null; digest: string }
  right: { source: FactSource | null; digest: string }
}

export interface StructureAppearance {
  instancePath: string
  componentId: string
  componentVersion: string
  stage: 'dom' | 'pixi' | 'three' | 'raster' | 'unknown'
  startFrame: number
  endFrame: number
}

export interface StructureEntity {
  /** 作者声明的语义实体 ID（不是像素身份、不是组件 ID、不是素材名）。 */
  entityId: string
  /** 该实体在全片出现过的实例与有效区间。 */
  appearances: StructureAppearance[]
}

/**
 * 实体/表象表（S2）。
 *
 * 「全片去重实体数」按作者声明的语义实体计：两镜同实体计 1，两个同名不同实体在声明期就被拒
 * （装配契约 E_ASM_R2_ENTITY_DUPLICATE），所以这里不会出现同名歧义。
 * 未声明为任何实体的实例列在 unclaimedInstances：它是「未声明」，不是「没有对象」。
 */
export interface EntityTableValue {
  entities: StructureEntity[]
  /** 没有实体声明时是 null（未知），不是 0。 */
  dedupCount: number | null
  unclaimedInstances: string[]
  /** 素材内部对象数：没有可核查的实体目录时是未知，不把受管对象数标成全片真实数。 */
  assetInternalObjectCount: number | null
}

export interface CameraFrameFact {
  frame: number
  /** 镜序号（声明顺序）；硬切/换镜不跨镜差分。 */
  shot: number
  position: [number, number, number]
  target: [number, number, number]
  fov: number
}

export interface CameraSpeedFact {
  frame: number
  shot: number
  /** 声明坐标系下的单位/秒（camera unit per second）。 */
  linear: number
  /** 角度/秒。 */
  angularDeg: number
}

/**
 * 相机位姿与速度（S3）。单位写死为「声明坐标系单位/秒」，不换算成米也不换算成像素。
 * cutBreaks 是差分被断开的位置：硬切不做差分，不把抖动/焦距变化折算成平移。
 */
export interface CameraTrackValue {
  unit: 'declared-scene-unit'
  frames: CameraFrameFact[]
  speeds: CameraSpeedFact[]
  /** 差分断开处（帧号）：镜界与声明硬切。 */
  cutBreaks: number[]
  fovChanges: number[]
}

/**
 * 操作到结果（S4）。两种延迟分开报：
 *  - trigger -> state：声明/解算可算（帧数）；
 *  - trigger -> 首次可见：需要合成见证，缺见证时 status 就是 declared-unconfirmed。
 * 都不冒充应用后端耗时。
 */
/** 合成期可见性见证的一帧读数：整帧 RGB24 逐像素差。 */
export interface VisibilityFrameFact {
  frame: number
  changedPixels: number
  totalPixels: number
}

/**
 * 合成期可见性见证。
 *
 * 判定的唯一来源是「同一帧、有这条实例 vs 这条实例不参与」两张画面的整帧逐像素差：
 * 差为 0 = 这一帧没有它的像素进入最终画面（完全遮没／未进入／半透明但透不出来，本见证区分不开，
 * 报告里如实并列）；差大于 0 = 它有像素进入了画面。不凭边框、深度或少量子采样判首次可见。
 */
export interface VisibilityWitnessFact {
  /** 目标实例的声明路径（与 operations[].visible 同一写法）。 */
  instancePath: string
  method: 'full-frame-exact-diff'
  /** 见证实现版本（`qpv/1.0.0` 起）。 */
  version: string
  frames: VisibilityFrameFact[]
}

export interface OperationLatency {
  id: string
  triggerFrame: number
  stateFrame: number
  intermediateFrame: number | null
  visiblePaths: string[]
  delayToStateFrames: number
  firstVisible: Fact<{
    frames: number
    frame: number
    /** 有合成期见证时给：见证方法与首个有像素贡献的绝对帧。 */
    witness?: {
      method: 'full-frame-exact-diff'
      instancePath: string
      firstVisibleFrame: number
      checkedFrames: number
      changedPixels: number
    }
  }>
}

/** 字幕轨（S5）。候选声明面没有字幕轨时是 undeclared，不是「没有字幕」。 */
export interface SubtitleCue {
  trackId: string
  startFrame: number
  endFrame: number
  anchor: { x: number; y: number; frame: 'composition' | 'design' }
  projectedBox: { x: number; y: number; w: number; h: number } | null
}

/** 原始字号（S6）：声明值/解析值分开存，保留变换前字号，不拿 OCR 字框反推。 */
export interface FontSizeFact {
  node: string
  declared: { value: number; unit: 'px' | 'pt' | 'em' | 'token' | 'unspecified' } | null
  resolved: number | null
  /** 投影后尺寸只有拿到排版结果才是数值；否则 null。 */
  projectedPx: number | null
}

/** 合成时刻：绝对帧与分片映射。 */
export interface RenderCompositionValue {
  segments: Array<{ index: number; startFrame: number; endFrame: number; frames: number; dir: string }>
  /** 渲染出的绝对帧跨度（可能不连续：分片/局部导出）。 */
  renderedRanges: Array<{ startFrame: number; endFrame: number }>
  /** 捕获凭据摘要（只引用，不授权）；没有凭据时为 null。 */
  captureCredentialDigest: string | null
  /** 帧率与总帧数：记录时基的另一半。 */
  fps: number
  durationFrames: number
}

/** 输出摘要与裁剪/PTS 对账（postprocess 段）。 */
export interface OutputSummaryValue {
  /** 最终成片/帧序列摘要。哈希只证明绑定字节，不证明来源。 */
  mediaDigest: string | null
  mediaBytes: number | null
  fps: number
  /** 解码后真实帧数与容器自报分开。 */
  decodedFrameCount: number | null
  containerFrameCount: number | null
  durationSec: number | null
  pts: {
    count: number
    firstSec: number
    lastSec: number
    /** 相邻间隔是否等距（可变帧率时为 false）。 */
    uniform: boolean
    minStepSec: number | null
    maxStepSec: number | null
  } | null
  /** 裁剪对账：声明输出尺寸 vs 实际解码尺寸。 */
  crop: {
    declared: [number, number] | null
    actual: [number, number] | null
    status: 'match' | 'mismatch' | 'unknown'
    note: string | null
  }
}

/**
 * 记录本体。sections 里每个字段都要能给四栏之一；缺证只写 reason。
 */
export interface StructureRecord {
  recordVersion: string
  /** 生成时刻只用于排查，不参与任何比较。 */
  generatedAt: string
  planDigest: string
  assemblyDigest: string | null
  /** 与哪一份成片绑定（postprocess 段填）。 */
  outputDigest: string | null
  entities: Fact<EntityTableValue>
  camera: Fact<CameraTrackValue>
  operations: Fact<OperationLatency[]>
  subtitles: Fact<SubtitleCue[] | null>
  fonts: Fact<FontSizeFact[]>
  render: Fact<RenderCompositionValue>
  output: Fact<OutputSummaryValue>
  conflicts: StructureConflict[]
}

export function emptyStructureRecord(p: { planDigest: string; assemblyDigest?: string | null }): StructureRecord {
  return {
    recordVersion: STRUCTURE_RECORD_VERSION,
    generatedAt: new Date().toISOString(),
    planDigest: p.planDigest,
    assemblyDigest: p.assemblyDigest ?? null,
    outputDigest: null,
    entities: undeclared('尚未从声明/解算生成实体表'),
    camera: notApplicable('尚未判定是否存在相机轨'),
    operations: undeclared('尚未从声明生成操作链'),
    subtitles: undeclared('候选声明面没有字幕轨字段'),
    fonts: undeclared('尚未从排版声明生成字号事实'),
    render: undeclared('尚未合成'),
    output: undeclared('尚未产出成片'),
    conflicts: []
  }
}

/** 键：用于归并去重的稳定标识（不含时间戳、不含生成顺序）。 */
function keyOf(scope: string, id: string | number): string {
  return scope + '/' + String(id)
}

function sameValue(a: unknown, b: unknown): boolean {
  return digestOf(a) === digestOf(b)
}

/**
 * 按「实例/实体 ID + 绝对帧」归并相机帧与速度。
 * 一致 → 去重；不一致 → 记冲突，并把该节降级为已声明未证实（不择一）。
 */
export function mergeCameraTrack(
  left: CameraTrackValue,
  right: CameraTrackValue
): { value: CameraTrackValue; conflicts: StructureConflict[]; degraded: boolean } {
  const conflicts: StructureConflict[] = []
  const frames = new Map<number, CameraFrameFact>()
  const speeds = new Map<number, CameraSpeedFact>()
  for (const src of [left, right]) {
    for (const f of src.frames) {
      const prev = frames.get(f.frame)
      if (!prev) frames.set(f.frame, f)
      else if (!sameValue(prev, f)) {
        conflicts.push({
          key: keyOf('camera', f.frame),
          left: { source: 'solve', digest: digestOf(prev) },
          right: { source: 'solve', digest: digestOf(f) }
        })
      }
    }
    for (const s of src.speeds) {
      const prev = speeds.get(s.frame)
      if (!prev) speeds.set(s.frame, s)
      else if (!sameValue(prev, s)) {
        conflicts.push({
          key: keyOf('camera-speed', s.frame),
          left: { source: 'solve', digest: digestOf(prev) },
          right: { source: 'solve', digest: digestOf(s) }
        })
      }
    }
  }
  const byFrame = (a: { frame: number }, b: { frame: number }) => a.frame - b.frame
  return {
    value: {
      unit: 'declared-scene-unit',
      frames: [...frames.values()].sort(byFrame),
      speeds: [...speeds.values()].sort(byFrame),
      cutBreaks: [...new Set([...left.cutBreaks, ...right.cutBreaks])].sort((a, b) => a - b),
      fovChanges: [...new Set([...left.fovChanges, ...right.fovChanges])].sort((a, b) => a - b)
    },
    conflicts,
    degraded: conflicts.length > 0
  }
}

/** 操作链归并：同 id 同值去重，不同值记冲突。 */
export function mergeOperations(
  left: OperationLatency[],
  right: OperationLatency[]
): { value: OperationLatency[]; conflicts: StructureConflict[]; degraded: boolean } {
  const conflicts: StructureConflict[] = []
  const byId = new Map<string, OperationLatency>()
  for (const list of [left, right]) {
    for (const op of list) {
      const prev = byId.get(op.id)
      if (!prev) byId.set(op.id, op)
      else if (!sameValue(prev, op)) {
        conflicts.push({
          key: keyOf('operation', op.id),
          left: { source: 'declaration', digest: digestOf(prev) },
          right: { source: 'declaration', digest: digestOf(op) }
        })
      }
    }
  }
  return {
    value: [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    conflicts,
    degraded: conflicts.length > 0
  }
}

/**
 * 把冲突写进记录，并把**受影响的那一节**降级为「已声明未证实」。
 *
 * 光返回 conflicts 不够：读记录的人只看得到 status，看不到调用方有没有把 conflicts 存下来。
 * 所以降级与落冲突必须一起做，否则「冲突不择一」在记录里看不出来。
 */
export function withConflicts(
  record: StructureRecord,
  conflicts: StructureConflict[],
  section: 'camera' | 'operations'
): StructureRecord {
  if (conflicts.length === 0) return record
  const next: StructureRecord = { ...record, conflicts: [...record.conflicts, ...conflicts] }
  const reason = '合并出现 ' + String(conflicts.length) + ' 处同键不同值：未择一，该节降级'
  // 只把**原本已证实**的节降级。未声明/不适用/已未证实的节本来就没有「因冲突而失去可信度」
  // 这一步；硬改成 declared-unconfirmed 会造出 source=null 的未证实事实，违反 Fact 的不变量。
  const downgrade = <T>(fact: Fact<T>): Fact<T> =>
    fact.status === 'confirmed'
      ? {
          status: 'declared-unconfirmed',
          source: fact.source,
          granularity: fact.granularity,
          value: fact.value,
          reason
        }
      : fact
  if (section === 'camera') next.camera = downgrade(record.camera)
  else next.operations = downgrade(record.operations)
  return next
}

/**
 * 记录摘要：规范化后整体 hash。它只证明「这份记录是这份记录」，
 * 不给任何事实背书，也不与 fingerprint/凭据的摘要混用。
 */
export function structureRecordDigest(record: StructureRecord): string {
  const { generatedAt: _ignored, ...rest } = record
  return digestOf(rest)
}

/** 是否「已证实」。读记录的人一律先看这一列，不按 value 是否存在猜。 */
export function isConfirmed<T>(fact: Fact<T>): boolean {
  return fact.status === 'confirmed'
}

/* ---------------------------------------------------------------- 产物绑定与归一化 */

const RECORD_PROP = 'structureRecord'

/**
 * 把记录挂到构建产物上：**不可枚举**，因此任何 JSON 序列化（run-manifest / fingerprint / 报告）
 * 都不会多出字段。它不是对外契约；runtime 只读它来补合成时刻。
 */
export function attachStructureRecord(artifact: object, record: StructureRecord): void {
  Object.defineProperty(artifact, RECORD_PROP, {
    value: record,
    enumerable: false,
    writable: true,
    configurable: true
  })
}

export function readStructureRecord(artifact: object): StructureRecord | undefined {
  const value = (artifact as Record<string, unknown>)[RECORD_PROP]
  if (!value || typeof value !== 'object') return undefined
  const record = value as StructureRecord
  return record.recordVersion === STRUCTURE_RECORD_VERSION ? record : undefined
}

/** 合成时刻：runtime 段。segments 与 renderedRanges 都来自真实渲染明细，不推导。 */
export function withRenderFacts(record: StructureRecord, value: RenderCompositionValue): StructureRecord {
  return { ...record, render: confirmed('composition', 'frame', value) }
}

/**
 * 输出摘要：postprocess 段。crop 对账只在两边都有真实尺寸时给 match/mismatch，
 * 缺一边就是 unknown —— 「未知」不写成「不匹配」。
 */
export function withOutputFacts(record: StructureRecord, value: OutputSummaryValue): StructureRecord {
  const next: StructureRecord = { ...record, output: confirmed('composition', 'film', value) }
  if (value.mediaDigest) next.outputDigest = value.mediaDigest
  return next
}

/**
 * 把合成期可见性见证套到操作链的 `firstVisible` 上。
 *
 * 规则（先写定、再看读数）：
 *  1 见证只对 `operations[].visible` 里列出的路径生效；没有该路径的见证不参与；
 *  2 窗口取 trigger..state 的**每一帧**；缺任何一帧就是「不完整曝光窗」，不作首次可见判定；
 *  3 同一实例的多次见证按帧号合并：同帧同值去重，同帧不同值不择一（保留未证实并写原因）；
 *  4 全窗口差为 0 → 不确认，并写明「完全遮没／未进入画面」本见证区分不开；
 *  5 首个差 > 0 的帧就是首次可见，来源记 `composition`、粒度 `frame`，并留下见证方法与覆盖帧数。
 *
 * 纯函数：不改入参，返回新记录；拿不到完整见证时原样保留 `declared-unconfirmed`。
 */
export function applyVisibilityWitness(
  record: StructureRecord,
  witnesses: readonly VisibilityWitnessFact[]
): StructureRecord {
  const ops = record.operations
  if (ops.status !== 'confirmed' || !Array.isArray(ops.value)) return record
  const conflicts: StructureConflict[] = []
  const next = ops.value.map((op) => {
    const window: number[] = []
    for (let frame = op.triggerFrame; frame <= op.stateFrame; frame++) window.push(frame)
    const candidates = witnesses.filter((w) => op.visiblePaths.includes(w.instancePath))
    if (candidates.length === 0) return op
    // 一条见证只对它自己那条实例负责：不同实例的读数不能混进同一张表
    // （否则「被遮没的主体」与「盖在上面的层」会在同一帧互相冲突）。
    const byInstance = new Map<string, Map<number, { changedPixels: number; totalPixels: number }>>()
    let conflictFrame: number | null = null
    for (const witness of candidates) {
      const readings = byInstance.get(witness.instancePath) ?? new Map()
      byInstance.set(witness.instancePath, readings)
      for (const fact of witness.frames) {
        if (fact.frame < op.triggerFrame || fact.frame > op.stateFrame) continue
        const seen = readings.get(fact.frame)
        if (seen && (seen.changedPixels !== fact.changedPixels || seen.totalPixels !== fact.totalPixels)) {
          conflicts.push({
            key: keyOf('operation', op.id) + '/visible/' + witness.instancePath + '/' + fact.frame,
            left: { source: 'composition', digest: digestOf(seen) },
            right: {
              source: 'composition',
              digest: digestOf({ changedPixels: fact.changedPixels, totalPixels: fact.totalPixels })
            }
          })
          conflictFrame ??= fact.frame
          continue
        }
        readings.set(fact.frame, { changedPixels: fact.changedPixels, totalPixels: fact.totalPixels })
      }
    }
    if (conflictFrame !== null) {
      return {
        ...op,
        firstVisible: declaredUnconfirmed(
          'frame',
          '同一实例的见证在同一帧（' + conflictFrame + '）给出不同读数：不择一补值，首次可见保留未证实',
          { frames: op.delayToStateFrames, frame: op.stateFrame }
        )
      }
    }
    let bestCovered = 0
    const complete: Array<{ instancePath: string; readings: Map<number, { changedPixels: number }> }> = []
    for (const [instancePath, readings] of byInstance) {
      const covered = window.filter((frame) => readings.has(frame)).length
      bestCovered = Math.max(bestCovered, covered)
      if (covered === window.length) complete.push({ instancePath, readings })
    }
    if (complete.length === 0) {
      return {
        ...op,
        firstVisible: declaredUnconfirmed(
          'frame',
          '见证最多只覆盖 ' + bestCovered + '/' + window.length + ' 帧：不完整曝光窗不作首次可见判定',
          { frames: op.delayToStateFrames, frame: op.stateFrame }
        )
      }
    }
    const observable = complete
      .map((entry) => ({
        instancePath: entry.instancePath,
        frame: window.find((frame) => (entry.readings.get(frame)?.changedPixels ?? 0) > 0)
      }))
      .filter((entry): entry is { instancePath: string; frame: number } => entry.frame !== undefined)
      .sort((a, b) => a.frame - b.frame)
    if (observable.length === 0) {
      return {
        ...op,
        firstVisible: declaredUnconfirmed(
          'frame',
          '合成期见证（整帧逐像素差）在 trigger..state 每一帧都为 0：该实体在这个窗口里没有像素进入最终画面' +
            '（完全遮没、未进入画面、或半透明到透不出来，本见证区分不开）',
          { frames: op.delayToStateFrames, frame: op.stateFrame }
        )
      }
    }
    const hit = observable[0]!
    return {
      ...op,
      firstVisible: confirmed('composition', 'frame', {
        frames: op.delayToStateFrames,
        frame: op.stateFrame,
        witness: {
          method: 'full-frame-exact-diff',
          instancePath: hit.instancePath,
          firstVisibleFrame: hit.frame,
          checkedFrames: window.length,
          changedPixels: byInstance.get(hit.instancePath)!.get(hit.frame)!.changedPixels
        }
      })
    }
  })
  return withConflicts({ ...record, operations: confirmed('declaration', 'operation', next) }, conflicts, 'operations')
}

/**
 * 读回校验：只认本。版本不符 → null（不做「按旧版本尽力解析」）。
 * 这里只校验承载结构，不重算任何事实：读的人按 status 决定用不用。
 */
export function parseStructureRecord(json: unknown): StructureRecord | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const r = json as Partial<StructureRecord>
  if (r.recordVersion !== STRUCTURE_RECORD_VERSION) return null
  if (typeof r.planDigest !== 'string') return null
  for (const key of ['entities', 'camera', 'operations', 'subtitles', 'fonts', 'render', 'output'] as const) {
    const fact = r[key] as Fact<unknown> | undefined
    if (!fact || typeof fact !== 'object' || typeof fact.status !== 'string') return null
    if (!['confirmed', 'declared-unconfirmed', 'undeclared', 'not-applicable'].includes(fact.status)) return null
  }
  return r as StructureRecord
}

/** 内部记录目录：与构建产物同生命周期，但不进任何公开契约。 */
export const STRUCTURE_RECORD_DIR = 'internal'
export const STRUCTURE_RECORD_FILE = 'structure-record.json'

/** 四栏计数（报告用；不参与判定）。 */
export function factStatusCounts(record: StructureRecord): Record<FactStatus, number> {
  const counts: Record<FactStatus, number> = {
    confirmed: 0,
    'declared-unconfirmed': 0,
    undeclared: 0,
    'not-applicable': 0
  }
  for (const fact of [
    record.entities,
    record.camera,
    record.operations,
    record.subtitles,
    record.fonts,
    record.render,
    record.output
  ]) {
    counts[fact.status] += 1
  }
  return counts
}
