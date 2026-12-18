/**
 * 声明与解算侧的结构记录。
 *
 * 只把「作者声明了什么」与「引擎能解算出什么」分栏写进内部记录，**不从像素补真值**：
 *  - 实体/表象来自装配声明（S2）：未声明为实体的实例记「未声明」，不是「没有对象」；
 *  - 相机位姿只在有可求解的相机计划时才算（S3）；只有镜绑定没有计划时是「已声明未证实」；
 *  - 操作延迟里 trigger->state 可算，trigger->首次可见没有合成见证就只能是「已声明未证实」（S4）；
 *  - 字号只记声明值（S6）：投影后尺寸要排版结果，没跑排版就是 null。
 */
import { assemblyDigest, canonicalPaths, digestOf } from '@framegantry/schema'
import type { AssemblyDoc, RenderPlan } from '@framegantry/schema'
import {
  STRUCTURE_RECORD_VERSION,
  confirmed,
  declaredUnconfirmed,
  emptyStructureRecord,
  mergeCameraTrack,
  mergeOperations,
  notApplicable,
  undeclared,
  withConflicts
} from '@framegantry/schema/internal'
import type {
  CameraFrameFact,
  CameraSpeedFact,
  CameraTrackValue,
  EntityTableValue,
  FontSizeFact,
  OperationLatency,
  StructureAppearance,
  StructureConflict,
  StructureEntity,
  StructureRecord
} from '@framegantry/schema/internal'
import { bindCameraPlan } from '@framegantry/authoring/internal'
import type { CameraPlan } from '@framegantry/authoring'
import type { AssemblyInterpretation } from './assembly.ts'

/** 与 cameraSolve 的返回值同形，只取记录需要的字段（不另造相机轨）。 */
export type SolvableCameraPlan = CameraPlan

export interface DeclaredStructureInput {
  plan: RenderPlan
  /** 装配声明。未提供时保留 null。 */
  assembly?: AssemblyDoc | null
  interpretation?: AssemblyInterpretation | null
  /** 可求解的相机计划（装配图只带镜绑定，相机轨在 authoring 侧）。 */
  cameraPlan?: SolvableCameraPlan | null
  /** 已准备的计划轨；结构记录与宿主共用同一解，但解算记录不是出片见证。 */
  preparedCameraPlan?: CameraTrackValue
  /** 由镜绑定 + 尺度参照解出的逐帧位姿（`shot-camera.ts`）；优先级在 cameraPlan 之后。 */
  shotTrack?: CameraTrackValue | null
  /** 参与本次编译的排版文档（TypeDoc）；没有就是没有，不合成一个默认字号。 */
  typeDocs?: Array<{ id: string; size: number }> | null
  /** 声明硬切帧（来自 plan.cuts）。 */
  cutFrames?: number[]
}

function stageOf(
  interpretation: AssemblyInterpretation | null | undefined,
  declaredPath: string
): StructureAppearance['stage'] {
  const hit = interpretation?.components.find((c) => c.declaredPath === declaredPath)
  return (hit?.stage as StructureAppearance['stage'] | undefined) ?? 'unknown'
}

function entitiesOf(i: DeclaredStructureInput): StructureRecord['entities'] {
  const doc = i.assembly
  if (!doc) {
    return undeclared('生产 Project 路径没有装配声明；实体表只能由装配声明给出，不从像素或素材名推断')
  }
  const canonical = canonicalPaths(doc)
  const planByInstance = new Map(i.plan.components.map((c) => [c.instancePath, c]))
  const declaredEntities = doc.entities ?? []
  if (declaredEntities.length === 0) {
    // 有装配图但没有实体声明：去重实体数是「未声明」，不是 0。
    const unclaimed = i.plan.components.map((c) => c.instancePath)
    return declaredUnconfirmed(
      'instance',
      '装配图没有 entities 声明：全片去重实体数未声明（0 个实体声明不等于 0 个对象）',
      { entities: [], dedupCount: null, unclaimedInstances: unclaimed, assetInternalObjectCount: null }
    )
  }
  const claimed = new Set<string>()
  const entities: StructureEntity[] = []
  for (const e of declaredEntities) {
    // 一实体多表象：instance 与 additionalInstances 共同构成该实体的表象集合，
    // 每条表象各自带实例/组件/阶段/帧窗，身份仍是同一个 entityId。
    const appearances: StructureAppearance[] = []
    for (const declared of [e.instance, ...(e.additionalInstances ?? [])]) {
      const canonicalPath = canonical.get(declared) ?? declared
      if (appearances.some((a) => a.instancePath === canonicalPath)) continue
      const planComponent = planByInstance.get(canonicalPath)
      if (!planComponent) continue
      claimed.add(canonicalPath)
      appearances.push({
        instancePath: canonicalPath,
        componentId: planComponent.id,
        componentVersion: planComponent.version,
        stage: stageOf(i.interpretation, declared),
        startFrame: planComponent.startFrame,
        endFrame: planComponent.endFrame
      })
    }
    if (appearances.length === 0) continue
    entities.push({ entityId: e.name, appearances })
  }
  const unclaimed = i.plan.components.map((c) => c.instancePath).filter((p) => !claimed.has(p))
  const value: EntityTableValue = {
    entities,
    dedupCount: entities.length,
    unclaimedInstances: unclaimed,
    // 素材内部对象数：没有可核查的实体目录时是未知。受管对象数不能标成全片真实数。
    assetInternalObjectCount: null
  }
  return confirmed('declaration', 'entity', value)
}

/**
 * 操作节：声明的操作链。同 id 两次声明且值不同 → 记冲突、该节降级为「已声明未证实」，
 * **不择一补值**；同 id 同值 → 去重。归并口径见 schema 内部结构记录的 R5。
 */
function operationsOf(i: DeclaredStructureInput): {
  fact: StructureRecord['operations']
  conflicts: StructureConflict[]
} {
  const doc = i.assembly
  if (!doc) {
    return { fact: undeclared('生产 Project 路径没有操作链声明（trigger/source/state/visible）'), conflicts: [] }
  }
  const ops = doc.operations ?? []
  if (ops.length === 0) return { fact: undeclared('装配图没有 operations 声明'), conflicts: [] }
  const out: OperationLatency[] = ops.map((op) => {
    const intermediateFrame = op.intermediate?.frame ?? null
    return {
      id: op.id,
      triggerFrame: op.trigger.frame,
      stateFrame: op.state.frame,
      intermediateFrame,
      visiblePaths: op.visible,
      delayToStateFrames: op.state.frame - op.trigger.frame,
      firstVisible: declaredUnconfirmed(
        'frame',
        '没有合成见证：引擎不凭边框、深度或少量子采样判首次可见；完全遮挡、半透明与不完整曝光窗都不算可见',
        { frames: op.state.frame - op.trigger.frame, frame: op.state.frame }
      )
    }
  })
  const first = new Map<string, OperationLatency>()
  const again: OperationLatency[] = []
  for (const op of out) {
    if (first.has(op.id)) again.push(op)
    else first.set(op.id, op)
  }
  const merged = mergeOperations([...first.values()], again)
  return { fact: confirmed('declaration', 'operation', merged.value), conflicts: merged.conflicts }
}

/** 逐帧相机位姿与速度。跨镜/硬切断开差分；单位是声明坐标系单位/秒。 */
export function solveCameraTrack(p: {
  cameraPlan: SolvableCameraPlan
  durationFrames: number
  fps: number
  cutFrames: number[]
}): CameraTrackValue {
  const frames: CameraFrameFact[] = []
  const speeds: CameraSpeedFact[] = []
  const cutBreaks = new Set<number>()
  for (const f of p.cutFrames) if (f > 0 && f < p.durationFrames) cutBreaks.add(f)
  const fovChanges: number[] = []
  let prev: {
    frame: number
    shot: number
    position: [number, number, number]
    dir: [number, number, number]
    fov: number
  } | null = null
  const cameraAt = bindCameraPlan(p.cameraPlan)
  for (let frame = 0; frame < p.durationFrames; frame++) {
    const s = cameraAt(frame)
    const target = s.target
    const dir: [number, number, number] = [
      target[0] - s.position[0],
      target[1] - s.position[1],
      target[2] - s.position[2]
    ]
    frames.push({
      frame,
      shot: s.shot,
      position: [...s.position] as [number, number, number],
      target: [...target] as [number, number, number],
      fov: s.fov
    })
    if (prev && prev.fov !== s.fov) fovChanges.push(frame)
    if (prev) {
      if (prev.shot !== s.shot || p.cutFrames.includes(frame)) {
        // 换镜与**同镜内的声明硬切**都不做差分（硬切不是速度峰）。该帧读数直接缺席，不写 0。
        cutBreaks.add(frame)
      } else {
        const dx = s.position[0] - prev.position[0]
        const dy = s.position[1] - prev.position[1]
        const dz = s.position[2] - prev.position[2]
        const linear = Math.hypot(dx, dy, dz) * p.fps
        const dot = dir[0] * prev.dir[0] + dir[1] * prev.dir[1] + dir[2] * prev.dir[2]
        const na = Math.hypot(dir[0], dir[1], dir[2])
        const nb = Math.hypot(prev.dir[0], prev.dir[1], prev.dir[2])
        const cos = na > 0 && nb > 0 ? Math.min(1, Math.max(-1, dot / (na * nb))) : 1
        const angularDeg = ((Math.acos(cos) * 180) / Math.PI) * p.fps
        speeds.push({ frame, shot: s.shot, linear, angularDeg })
      }
    }
    prev = { frame, shot: s.shot, position: [...s.position] as [number, number, number], dir, fov: s.fov }
  }
  return {
    unit: 'declared-scene-unit',
    frames,
    speeds,
    cutBreaks: [...cutBreaks].sort((a, b) => a - b),
    fovChanges
  }
}

/**
 * 声明的硬切与解算断点在记录里取**并集**：两者不是互斥事实——换镜断点只有解算知道，
 * 同镜内的声明硬切只有声明面知道。`cameraPlan` 路径（solveCameraTrack）本来就把
 * cutFrames 并进 cutBreaks 并跳过该帧差分；镜绑定路径以前只留解算断点，同一个声明在
 * 两条来源下会得到不同的记录。这里对齐同一口径：被硬切断开的那一帧不保留速度读数
 *（缺席，不写 0）。cutFrames 为空时原样返回，行为逐字不变。
 */
function withDeclaredCuts(
  track: CameraTrackValue,
  cutFrames: readonly number[],
  durationFrames: number
): CameraTrackValue {
  const cuts = new Set<number>()
  for (const f of cutFrames) if (f > 0 && f < durationFrames) cuts.add(f)
  if (cuts.size === 0) return track
  return {
    ...track,
    speeds: track.speeds.filter((s) => !cuts.has(s.frame)),
    cutBreaks: [...new Set([...track.cutBreaks, ...cuts])].sort((a, b) => a - b)
  }
}

/**
 * 相机节：可能有**两个**来源——声明的相机计划（rig/spline）与镜绑定解出的轨。
 * 两个来源都是「相机在绝对帧上的位姿」，按 R5 归并：一致去重，不一致记冲突且不择一。
 */
function cameraOf(i: DeclaredStructureInput): { fact: StructureRecord['camera']; conflicts: StructureConflict[] } {
  const cutFrames = i.cutFrames ?? []
  if (i.cameraPlan) {
    const solved =
      i.preparedCameraPlan ??
      solveCameraTrack({
        cameraPlan: i.cameraPlan,
        durationFrames: i.plan.durationFrames,
        fps: i.plan.fps,
        cutFrames
      })
    if (i.shotTrack) {
      // 两侧都先并入声明硬切：否则合并会把「被硬切断开那一帧」的速度从另一侧带回来。
      const merged = mergeCameraTrack(solved, withDeclaredCuts(i.shotTrack, cutFrames, i.plan.durationFrames))
      return { fact: confirmed('solve', 'frame', merged.value), conflicts: merged.conflicts }
    }
    return { fact: confirmed('solve', 'frame', solved), conflicts: [] }
  }
  if (i.shotTrack) {
    // 声明硬切与解算断点取并集（与 cameraPlan 路径同口径）；没有声明硬切时原样返回。
    return {
      fact: confirmed('solve', 'frame', withDeclaredCuts(i.shotTrack, cutFrames, i.plan.durationFrames)),
      conflicts: []
    }
  }
  const shots = i.assembly?.camera?.shots ?? []
  if (shots.length > 0) {
    return {
      fact: declaredUnconfirmed(
        'shot',
        '装配图只有镜绑定（from/to/subject/reference），没有可求解的相机计划（rig/spline）；不凭画面光流造轨',
        { unit: 'declared-scene-unit', frames: [], speeds: [], cutBreaks: cutFrames.slice(), fovChanges: [] }
      ),
      conflicts: []
    }
  }
  return { fact: notApplicable('没有相机声明：这是平面片，或作者没有提交相机轨'), conflicts: [] }
}

function fontsOf(i: DeclaredStructureInput): StructureRecord['fonts'] {
  const docs = i.typeDocs ?? []
  if (docs.length === 0) {
    return undeclared('装配/项目声明面没有字号字段，本次编译没有纳入 TypeDoc；不合成默认字号当已声明')
  }
  const facts: FontSizeFact[] = docs.map((d) => ({
    node: d.id,
    declared: { value: d.size, unit: 'unspecified' },
    // 解析值来自主题解析，本次编译没有把 TypeDoc 送进主题；不拿声明值冒充解析值。
    resolved: null,
    projectedPx: null
  }))
  return confirmed('declaration', 'node', facts)
}

/**
 * 生成声明/解算侧记录。render/output 两节留给 runtime 与 postprocess 填：
 * 它们没跑过就是 undeclared，不是「没有帧」。
 */
export function buildDeclaredStructure(i: DeclaredStructureInput): StructureRecord {
  let record = emptyStructureRecord({
    planDigest: digestOf(i.plan),
    assemblyDigest: i.assembly ? assemblyDigest(i.assembly) : null
  })
  record.entities = entitiesOf(i)
  const camera = cameraOf(i)
  const operations = operationsOf(i)
  record.camera = camera.fact
  record.operations = operations.fact
  record.fonts = fontsOf(i)
  record.subtitles = undeclared('候选声明面没有字幕轨（cue/anchor/layout/坐标系）；不把画面内 UI 或外来烧录字当字幕轨')
  // 冲突必须**落进记录**并把该节降级：只返回 conflicts 不落盘，读记录的人看不到降级发生过。
  if (camera.conflicts.length > 0) record = withConflicts(record, camera.conflicts, 'camera')
  if (operations.conflicts.length > 0) record = withConflicts(record, operations.conflicts, 'operations')
  return record
}

export { STRUCTURE_RECORD_VERSION }
