import { prepareSubjectFocus } from './subject-focus.ts'
import { registerWorldSources } from './world-sources.ts'
import { compileWorld, compiledWorld, type WorldDefinition } from './world-definition.ts'
import { compileEffects, compiledEffects, type ShotEffects } from './shot-effects.ts'
import { shotExposureIntents } from './shot-exposure.ts'
import { exposureResponseSource } from './exposure-page.ts'
import type { LocalMediaLayer } from './local-media.ts'
import { refuseQuality, parseQuality, checkBudget, type ProjectQuality } from '@framegantry/schema'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  ASSEMBLY_L2_BUDGET_MS_MAX,
  ASSEMBLY_VERSION,
  AssemblyRefusal,
  SURFACE_ATOM_BY_STAGE,
  assemblyDigest,
  canonicalPaths,
  digestOf,
  DEFAULT_THRESHOLDS,
  defaultTotalTimeoutMs,
  parseAssembly,
  readCaptureCredential
} from '@framegantry/schema'
import { attachStructureRecord } from '@framegantry/schema/internal'
import type {
  AssemblyDoc,
  AssemblyFault,
  AssemblyNode,
  AssemblyStage,
  BuildArtifact,
  ComponentManifest,
  RenderPlan,
  ResolvedTheme,
  Theme,
  TimelineNode
} from '@framegantry/schema'
import {
  ComponentIndex,
  inputViolation,
  resolveComposition,
  resolveAssembly,
  resolveWorldOwners
} from '@framegantry/registry'
import type { AssemblyResolution, ResolvedComposition } from '@framegantry/registry'
import { compilePlan, type CompileSideChannel } from './index.ts'
import { orderReferences } from './bindings.ts'
import { checkResultDeclarations } from './result-declarations.ts'
import { resolveTheme } from './theme-resolve.ts'
import { buildDeclaredStructure, solveCameraTrack } from './structure-record.ts'
import type { SolvableCameraPlan } from './structure-record.ts'
import { hostPathTrack, requireEquivalentCameraSources, solveShotTrack } from './shot-camera.ts'
import type { ObservedShotFraming } from '@framegantry/scene3d/internal'
import { bindResponses, sampleResponses, type ResponseTrack } from './response-track.ts'
import { resolveScale } from '@framegantry/authoring/internal'

/**
 * 装配解释器：唯一一份把声明翻成引擎输入的地方。
 *
 * 它先校验所有可达结构臂，再让运行值只在已定的类型/范围里选臂或填值：
 *  - 阶段臂：声明的 stage 必须落在清单声明的模态/能力允许的臂里，不静默换臂；
 *  - 槽位臂：槽位键必须是清单 inputs 里声明过的，值按 InputSpec 的类型/范围校验；
 *  - 求解臂：L1 必须带误差界，L2 必须带不超上限的预算（超预算拒绝、不降级）；
 *  - //结构臂：引用必须落到真实实例路径，因果顺序与镜内响应可判。
 */

export interface InterpretedComponent {
  declaredPath: string
  instancePath: string
  id: string
  version: string
  stage: AssemblyStage
  atom: string
  rootKind: string
}

export interface AssemblyInterpretation {
  components: InterpretedComponent[]
  atoms: Array<{ stage: string; atom: string; instancePath: string }>
  stages: Record<string, { stage: string; rootKind: string }>
  solveRequirements: Array<{
    instancePath: string
    declaredPath: string
    pointer: string
    solve: NonNullable<AssemblyNode['solve']>
  }>
}

/** 模态 -> 允许的阶段臂。mixed 允许全部，但能力旗标仍要齐（见下）。 */
const STAGES_BY_MODALITY: Record<string, AssemblyStage[]> = {
  dom: ['dom'],
  pixi: ['pixi', 'raster'],
  three: ['three'],
  mixed: ['dom', 'pixi', 'three', 'raster']
}

/**
 * 阶段需要的能力旗标。缺旗标的阶段不能进建议臂：改了它还是会被同一条规则再拒一次，
 * 「建议臂自指」就是这样来的（回执第 1 条）。
 */
function stageCapabilityFlag(stage: AssemblyStage): 'requiresThree' | 'requiresPixi' | null {
  if (stage === 'three') return 'requiresThree'
  if (stage === 'pixi' || stage === 'raster') return 'requiresPixi'
  return null
}

/**
 * 建议臂 = 清单能力旗标齐、且**不是当前被拒的那一档**的阶段。
 * 只改建议文案：准入判定、错误码与退出码都不动。
 */
function suggestedStages(manifest: ComponentManifest, allowed: readonly string[], rejected: string): string[] {
  // 建议臂必须自己也能通过：mixed 模态允许 three，但没声明 capabilities.requiresThree 的组件
  // 改到 three 仍会被同一条能力判据拒——把 three 建议回去就是自指。
  return allowed.filter((stage) => {
    if (stage === rejected) return false
    const flag = stageCapabilityFlag(stage as AssemblyStage)
    return flag ? manifest.capabilities[flag] === true : true
  })
}
function stageError(
  node: AssemblyNode,
  pointer: string,
  what: string,
  why: string,
  alternatives: string[]
): AssemblyFault {
  return {
    code: 'E_ASM_STAGE_MISMATCH',
    pointer: pointer + '/stage',
    stage: 'bind',
    componentId: node.component.id,
    componentVersion: node.component.version,
    what,
    why,
    alternatives
  }
}

/** 阶段臂：声明的阶段必须是清单允许的那一档；能力旗标必须与阶段一致。 */
export function checkStageArm(node: AssemblyNode, manifest: ComponentManifest, pointer: string): AssemblyFault[] {
  const faults: AssemblyFault[] = []
  const allowed = STAGES_BY_MODALITY[manifest.modality] ?? []
  if (!allowed.includes(node.stage)) {
    const usable = suggestedStages(manifest, allowed, node.stage)
    faults.push(
      stageError(
        node,
        pointer,
        '组件 ' +
          node.component.id +
          '@' +
          node.component.version +
          ' 的模态是 ' +
          manifest.modality +
          '，不接受阶段 ' +
          node.stage,
        '阶段决定谁持哪一层表面；不对齐等于让组件在错误的层上画（不静默换阶段）',
        ['把 stage 改成 ' + (usable.length > 0 ? usable.join(' / ') : '该组件支持的阶段')]
      )
    )
  }
  if ((node.stage === 'pixi' || node.stage === 'raster') && manifest.capabilities.requiresPixi !== true) {
    const usable = suggestedStages(manifest, allowed, node.stage)
    faults.push(
      stageError(
        node,
        pointer,
        '阶段 ' + node.stage + ' 需要 capabilities.requiresPixi=true，而 ' + node.component.id + ' 没有',
        'pixi/raster 表面由 pixi vendor 提供；清单没声明就被注入，等于编译期猜能力',
        ['在清单里声明 requiresPixi' + (usable.length > 0 ? '，或把 stage 改成 ' + usable.join(' / ') : '')]
      )
    )
  }
  if (node.stage === 'three' && manifest.capabilities.requiresThree !== true) {
    const usable = suggestedStages(manifest, allowed, node.stage)
    faults.push(
      stageError(
        node,
        pointer,
        '阶段 three 需要 capabilities.requiresThree=true，而 ' + node.component.id + ' 没有',
        'three 表面由 three vendor 提供；清单没声明就被注入，等于编译期猜能力',
        ['在清单里声明 requiresThree' + (usable.length > 0 ? '，或把 stage 改成 ' + usable.join(' / ') : '')]
      )
    )
  }
  return faults
}

/** 槽位臂：键必须在 inputs 里；值按 InputSpec 的类型/范围校验（运行期不再决定形状）。 */
export function checkSlotArm(node: AssemblyNode, manifest: ComponentManifest, pointer: string): AssemblyFault[] {
  const faults: AssemblyFault[] = []
  const slots = node.slots ?? {}
  const specs = new Map(manifest.inputs.map((s) => [s.name, s]))
  const fail = (at: string, code: string, what: string, why: string, alternatives: string[]) =>
    faults.push({
      code,
      pointer: at,
      stage: 'bind',
      componentId: node.component.id,
      componentVersion: node.component.version,
      what,
      why,
      alternatives
    })
  for (const key of Object.keys(slots)) {
    if (!specs.has(key)) {
      fail(
        pointer + '/slots/' + key,
        'E_ASM_SLOT_UNKNOWN',
        '槽位 ' + key + ' 不在 ' + node.component.id + ' 的清单 inputs 里',
        '未声明的槽位写了也不生效；静默忽略会让作者以为改到了画面',
        ['改成清单里的 ' + (manifest.inputs.map((s) => s.name).join(' / ') || '(该组件无 inputs)')]
      )
    }
  }
  for (const spec of manifest.inputs) {
    const issue = inputViolation(spec, slots[spec.name])
    if (!issue) continue
    const code = {
      REQUIRED: 'E_ASM_SLOT_MISSING',
      TYPE: 'E_ASM_SLOT_TYPE',
      ENUM: 'E_ASM_SLOT_ENUM',
      RANGE: 'E_ASM_SLOT_RANGE',
      MAXLEN: 'E_ASM_SLOT_RANGE',
      MAXITEMS: 'E_ASM_SLOT_RANGE'
    }[issue.reason]
    fail(pointer + '/slots/' + spec.name, code, spec.name + ' ' + issue.message, '槽位必须满足组件清单的输入约束', [
      issue.hint
    ])
  }
  return faults
}

/** 求解臂：L1 带误差界，L2 带不超上限的预算；超预算拒绝而不是降级。 */
export function checkSolveArm(node: AssemblyNode, pointer: string): AssemblyFault[] {
  if (!node.solve) return []
  const { level, errorBound, budgetMs } = node.solve
  const faults: AssemblyFault[] = []
  if (level === 'L1' && errorBound === undefined) {
    faults.push({
      code: 'E_ASM_SOLVE_UNBOUNDED',
      pointer: pointer + '/solve/errorBound',
      stage: 'bind',
      componentId: node.component.id,
      componentVersion: node.component.version,
      what: 'L1 求解缺 errorBound',
      why: 'L1 是近似解；没有误差界就无法判近似到什么程度，等于无限误差',
      alternatives: ['写 errorBound（0 < x <= 1）']
    })
  }
  if (level === 'L2' && budgetMs === undefined) {
    faults.push({
      code: 'E_ASM_SOLVE_BUDGET',
      pointer: pointer + '/solve/budgetMs',
      stage: 'bind',
      componentId: node.component.id,
      componentVersion: node.component.version,
      what: 'L2 烘焙缺 budgetMs',
      why: 'L2 的预算必须显式；缺省值会让烘焙多久变成渲染期才知道的事',
      alternatives: ['写 budgetMs（<= ' + ASSEMBLY_L2_BUDGET_MS_MAX + '）']
    })
  } else if (level === 'L2' && budgetMs !== undefined && budgetMs > ASSEMBLY_L2_BUDGET_MS_MAX) {
    faults.push({
      code: 'E_ASM_SOLVE_BUDGET',
      pointer: pointer + '/solve/budgetMs',
      stage: 'bind',
      componentId: node.component.id,
      componentVersion: node.component.version,
      what: 'L2 预算 ' + budgetMs + 'ms 超过上限 ' + ASSEMBLY_L2_BUDGET_MS_MAX + 'ms',
      why: '超预算在声明期拒绝，不在渲染期悄悄降级（降级会让烘焙过的画面与声明不符）',
      alternatives: ['把 budgetMs 调到上限以内，或改用 L1 并给误差界']
    })
  }
  if (level === 'L0' && (errorBound !== undefined || budgetMs !== undefined)) {
    faults.push({
      code: 'E_ASM_SOLVE_OVERSPEC',
      pointer: pointer + '/solve',
      stage: 'bind',
      componentId: node.component.id,
      componentVersion: node.component.version,
      what: 'L0 不接受 errorBound / budgetMs',
      why: 'L0 是精确解；挂误差界或预算说明声明与实际不一致',
      alternatives: ['删掉这两个字段，或改成 L1/L2 并补齐对应字段']
    })
  }
  return faults
}

function refExists(paths: Map<string, string>, path: string): boolean {
  return paths.has(path)
}

/** //结构臂 + 原子归属。纯函数：不读盘、不编译，只用解析结果与声明。 */
export function interpretAssembly(
  doc: AssemblyDoc,
  resolved: AssemblyResolution
): { faults: AssemblyFault[]; responses: ResponseTrack['shots']; interpretation: AssemblyInterpretation } {
  const faults: AssemblyFault[] = []
  const canonical = canonicalPaths(doc)
  const nodes = new Map<string, { node: AssemblyNode; pointer: string }>()
  const walkNodes = (list: AssemblyNode[], pointer: string) => {
    list.forEach((node, i) => {
      nodes.set(node.path, { node, pointer: pointer + '/' + i })
      if (node.children) walkNodes(node.children, pointer + '/' + i + '/children')
    })
  }
  walkNodes(doc.components, '/components')

  const components: InterpretedComponent[] = []
  const solveRequirements: AssemblyInterpretation['solveRequirements'] = []
  for (const c of resolved.components) {
    const entry = nodes.get(c.declaredPath)
    if (!entry) continue
    faults.push(...checkStageArm(entry.node, c.manifest, entry.pointer))
    faults.push(...checkSlotArm(entry.node, c.manifest, entry.pointer))
    faults.push(...checkSolveArm(entry.node, entry.pointer))
    if (entry.node.solve)
      solveRequirements.push({
        instancePath: c.instancePath,
        declaredPath: c.declaredPath,
        pointer: entry.pointer + '/solve',
        solve: { ...entry.node.solve }
      })
    components.push({
      declaredPath: c.declaredPath,
      instancePath: c.instancePath,
      id: c.id,
      version: c.version,
      stage: c.stage as AssemblyStage,
      atom: SURFACE_ATOM_BY_STAGE[c.stage as AssemblyStage] ?? '',
      rootKind: c.rootKind
    })
  }

  // 原子：每个被用到的阶段恰好一枚受信原子；持表面的实例取该阶段下路径最小的那个（可复现）
  const byStage = new Map<string, string[]>()
  for (const c of components) {
    const list = byStage.get(c.stage) ?? []
    list.push(c.instancePath)
    byStage.set(c.stage, list)
  }
  const atoms = [...byStage.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([stage, paths]) => ({
      stage,
      atom: SURFACE_ATOM_BY_STAGE[stage as AssemblyStage] ?? '',
      instancePath: [...paths].sort()[0] as string
    }))

  const duration = doc.composition.durationFrames

  // 操作触发 -> 源/中间 -> 状态/结果
  const seenOps = new Set<string>()
  ;(doc.operations ?? []).forEach((op, i) => {
    const base = '/operations/' + i
    if (seenOps.has(op.id)) {
      faults.push({
        code: 'E_ASM_R1_ID_DUPLICATE',
        pointer: base + '/id',
        stage: 'structure',
        what: '操作 id 重复：' + op.id,
        why: '操作 id 是回执里定位一次操作的地址；重复后无法分辨是哪一次',
        alternatives: ['给其中一个换 id']
      })
    }
    seenOps.add(op.id)
    if (op.trigger.untilFrame !== undefined && op.trigger.untilFrame < op.trigger.frame) {
      faults.push({
        code: 'E_ASM_R1_TRIGGER_RANGE',
        pointer: base + '/trigger/untilFrame',
        stage: 'structure',
        what: '触发区间反向：untilFrame < frame',
        why: '触发窗口为空时这次操作的果无法落在任何帧上',
        alternatives: ['让 untilFrame >= frame，或删掉 untilFrame']
      })
    }
    const refs: Array<[string, string]> = [
      ['source', op.source.path],
      ['state', op.state.path],
      ...(op.intermediate ? ([['intermediate', op.intermediate.path]] as Array<[string, string]>) : []),
      ...op.visible.map((p, k) => ['visible/' + k, p] as [string, string])
    ]
    for (const [role, path] of refs) {
      if (!refExists(canonical, path)) {
        faults.push({
          code: 'E_ASM_R1_UNKNOWN_REF',
          pointer: base + '/' + role,
          stage: 'structure',
          what: 'R1 引用了不存在的实例路径 ' + path,
          why: '操作的源/中间/结果/可见件必须是真实实例；缺存在性就是缺证据，不能留空过',
          alternatives: ['改成装配树里真实存在的实例 id']
        })
      }
    }
    const sourceFrame = op.source.frame ?? op.trigger.frame
    const intermediateFrame = op.intermediate?.frame ?? sourceFrame
    if (sourceFrame < op.trigger.frame || intermediateFrame < sourceFrame || op.state.frame < intermediateFrame) {
      faults.push({
        code: 'E_ASM_R1_CAUSE_AFTER_EFFECT',
        pointer: base + '/state/frame',
        stage: 'structure',
        what:
          '因果顺序反了：trigger=' +
          op.trigger.frame +
          ' source=' +
          sourceFrame +
          ' intermediate=' +
          intermediateFrame +
          ' state=' +
          op.state.frame,
        why: '状态（果）不能早于源与中间态；把果写在因之前等于声明了一个无从发生的操作',
        alternatives: ['让 trigger <= source <= intermediate <= state']
      })
    }
    if (op.state.frame >= duration) {
      faults.push({
        code: 'E_ASM_R1_FRAME_RANGE',
        pointer: base + '/state/frame',
        stage: 'structure',
        what: '结果帧 ' + op.state.frame + ' 超出合成帧数 ' + duration,
        why: '落在合成区间外的结果永远不会被捕获到',
        alternatives: ['把 state.frame 放到 0..' + (duration - 1) + ' 内']
      })
    }
  })

  // 实体/表象
  const entityNames = new Map<string, string>()
  ;(doc.entities ?? []).forEach((entity, i) => {
    const base = '/entities/' + i
    const previous = entityNames.get(entity.name)
    if (previous !== undefined) {
      faults.push({
        code: 'E_ASM_R2_ENTITY_DUPLICATE',
        pointer: base + '/name',
        stage: 'structure',
        what: '实体名 ' + entity.name + ' 同时绑定到 ' + previous + ' 与 ' + entity.instance,
        why: '同名不同实体时，后续引用会指向哪一个变成猜测（跨镜身份必须唯一）',
        alternatives: ['给其中一个换名，或让它们指向同一个实例路径']
      })
    }
    entityNames.set(entity.name, entity.instance)
    if (!refExists(canonical, entity.instance)) {
      faults.push({
        code: 'E_ASM_R2_UNBOUND',
        pointer: base + '/instance',
        stage: 'structure',
        what: '实体 ' + entity.name + ' 绑定到不存在的实例 ' + entity.instance,
        why: '实体/表象必须挂在既有实例路径上（不另造实例树）',
        alternatives: ['改成装配树里真实存在的实例 id']
      })
    }
    const node = nodes.get(entity.instance)?.node
    const component = node ? resolved.components.find((c) => c.declaredPath === node.path) : undefined
    const consumes = component?.manifest.themeTokens.consumes ?? []
    for (const [k, token] of (entity.appearance.tokens ?? []).entries()) {
      if (consumes.length > 0 && !consumes.includes(token)) {
        faults.push({
          code: 'E_ASM_R2_TOKEN_UNKNOWN',
          pointer: base + '/appearance/tokens/' + k,
          stage: 'structure',
          what: '实体 ' + entity.name + ' 的外观 token ' + token + ' 不在该组件消费集里',
          why: '表象只能由组件真正消费的 token 决定；写一个没人读的 token 是假表象',
          alternatives: ['改成 ' + (consumes.join(' / ') || '(该组件不消费 token)')]
        })
      }
    }
  })

  // 一实体多表象（加性，第二遍）：先把所有主 instance 登记完，再看额外表象——
  // 结果与实体声明顺序无关。主 instance 之间仍按旧行为允许共享（旧代码没有这条
  // 判据，加性扩展不在那里收紧）；额外表象是新增面，必须不与任何实体的既有实例相撞。
  const instanceOwners = new Map<string, string>()
  for (const entity of doc.entities ?? []) {
    if (!instanceOwners.has(entity.instance)) instanceOwners.set(entity.instance, entity.name)
  }
  ;(doc.entities ?? []).forEach((entity, i) => {
    const base = '/entities/' + i
    const seenClaims = new Set<string>([entity.instance])
    ;(entity.additionalInstances ?? []).forEach((claim, k) => {
      const pointer = base + '/additionalInstances/' + k
      if (seenClaims.has(claim)) {
        faults.push({
          code: 'E_ASM_R2_APPEARANCE_DUPLICATE',
          pointer,
          stage: 'structure',
          what: '实体 ' + entity.name + ' 把实例 ' + claim + ' 重复写成本实体的表象',
          why: '同一实例在一个实体声明里出现两次，分不清是笔误还是两条表象',
          alternatives: ['删掉重复的一条']
        })
        return
      }
      seenClaims.add(claim)
      if (!refExists(canonical, claim)) {
        faults.push({
          code: 'E_ASM_R2_UNBOUND',
          pointer,
          stage: 'structure',
          what: '实体 ' + entity.name + ' 的额外表象绑到不存在的实例 ' + claim,
          why: '额外表象也必须是既有实例路径（不另造实例树）',
          alternatives: ['改成装配树里真实存在的实例 id，或删掉这一条']
        })
        return
      }
      const owner = instanceOwners.get(claim)
      if (owner !== undefined && owner !== entity.name) {
        faults.push({
          code: 'E_ASM_R2_INSTANCE_CLAIMED',
          pointer,
          stage: 'structure',
          what: '实例 ' + claim + ' 已被实体 ' + owner + ' 认领，不能再作为 ' + entity.name + ' 的额外表象',
          why: '一个实例只能属于一个实体；额外表象是新增面，不能抢既有实例',
          alternatives: ['让 ' + entity.name + ' 改绑自己的实例，或把它并进 ' + owner]
        })
        return
      }
      instanceOwners.set(claim, entity.name)
    })
  })

  // 相机轨（镜）
  const stagesUsed = new Set(components.map((c) => c.stage))
  const shots = doc.camera?.shots ?? []
  for (const [i, shot] of shots.entries()) {
    const base = '/camera/shots/' + i
    if (shot.to <= shot.from) {
      faults.push({
        code: 'E_ASM_R3_SHOT_RANGE',
        pointer: base + '/to',
        stage: 'structure',
        what: '镜区间为空：from=' + shot.from + ' to=' + shot.to,
        why: '空镜头没有可捕获的时间窗',
        alternatives: ['让 to > from']
      })
    }
    if (shot.to >= duration) {
      faults.push({
        code: 'E_ASM_R3_SHOT_RANGE',
        pointer: base + '/to',
        stage: 'structure',
        what: '镜区间超出合成帧数：to=' + shot.to + ' duration=' + duration,
        why: '超出合成区间的镜头永远捕获不到',
        alternatives: ['把 to 放到 0..' + (duration - 1) + ' 内']
      })
    }
    if (!refExists(canonical, shot.subject)) {
      faults.push({
        code: 'E_ASM_R3_SUBJECT_UNKNOWN',
        pointer: base + '/subject',
        stage: 'structure',
        what: '镜头主体 ' + shot.subject + ' 不是真实实例',
        why: '主体缺失时运镜没有对象；不允许用泛光或默认主体顶替',
        alternatives: ['改成装配树里真实存在的实例 id']
      })
    }
    const hasInstance = shot.reference.instance !== undefined && refExists(canonical, shot.reference.instance)
    const hasStage = shot.reference.stage !== undefined && stagesUsed.has(shot.reference.stage)
    if (!hasInstance && !hasStage) {
      faults.push({
        code: 'E_ASM_R3_REFERENCE_UNKNOWN',
        pointer: base + '/reference',
        stage: 'structure',
        what: '镜头参照既不是真实实例也不是已用阶段',
        why: '参照缺存在性时，尺度与运动响应无从判定',
        alternatives: ['写一个真实实例路径，或写一个已用阶段（' + [...stagesUsed].join(' / ') + '）']
      })
    }
    if (shot.response) {
      const r = shot.response
      if (r.to <= r.from) {
        faults.push({
          code: 'E_ASM_R3_SHOT_RANGE',
          pointer: base + '/response/to',
          stage: 'structure',
          what: '效果响应区间为空：from=' + r.from + ' to=' + r.to,
          why: '空响应区间的材质/效果不会发生',
          alternatives: ['让 to > from']
        })
      }
      if (!stagesUsed.has(r.stage)) {
        faults.push({
          code: 'E_ASM_R3_RESPONSE_STAGE_UNKNOWN',
          pointer: base + '/response/stage',
          stage: 'structure',
          what: '效果响应指向未使用的阶段 ' + r.stage,
          why: '没有组件在该阶段绘制时，响应落在空表面上',
          alternatives: ['改成 ' + [...stagesUsed].join(' / ')]
        })
      }
      const insideShot = r.from >= shot.from && r.to <= shot.to
      if (!insideShot) {
        faults.push({
          code: 'E_ASM_R3_RESPONSE_ACROSS_CUT',
          pointer: base + '/response',
          stage: 'structure',
          what: '效果响应 [' + r.from + ',' + r.to + '] 跨越镜头 [' + shot.from + ',' + shot.to + '] 的硬切',
          why: '硬切与速度/材质反馈必须分开声明：跨切的响应在切点前后是两段不同的事实',
          alternatives: ['把响应拆成镜内两段，或把镜头边界调到响应之外']
        })
      }
    }
  }
  for (let i = 1; i < shots.length; i += 1) {
    const prev = shots[i - 1] as { from: number; to: number }
    const curr = shots[i] as { from: number; to: number }
    if (curr.from <= prev.to) {
      faults.push({
        code: 'E_ASM_R3_SHOT_ORDER',
        pointer: '/camera/shots/' + i + '/from',
        stage: 'structure',
        what: '镜头重叠或未按时间排序：' + curr.from + ' <= 前一镜的 ' + prev.to,
        why: '同一时刻只能有一个相机事实；重叠等于两条互相矛盾的相机轨',
        alternatives: ['按时间排序并让后一镜 from > 前一镜 to']
      })
    }
  }

  // 尺度参照与响应式反馈（加性）。声明了响应却没有参照物 → 拒绝；参照物给不成数 → 拒绝。
  shots.forEach((shot, i) => {
    const base = '/camera/shots/' + i
    // 只有声明了**绑定曲线**（速度/高度 → 材质/尾迹）才需要尺度参照；
    // 旧图的 response 只是效果区间，没有绑定，保持原样可通过（已签件不动）。
    if ((shot.view?.lock || shot.scale?.maxCrop !== undefined) && (!shot.scale || doc.camera?.plan)) {
      faults.push({
        code: 'E_DOMAIN_CAMERA_LOCK_VS_FRAMING',
        pointer: base + (shot.view?.lock ? '/view/lock' : '/scale/maxCrop'),
        stage: 'structure',
        what: 'Position/direction locks and crop require a shot scale and cannot be combined with a separate camera plan',
        why: 'The locked shot must be the sole camera owner',
        alternatives: ['Supply shot.scale and remove the competing camera.plan']
      })
    }
    if (shot.response?.curve && !shot.scale) {
      faults.push({
        code: 'E_ASM_R4_SCALE_MISSING',
        pointer: base + '/scale',
        stage: 'structure',
        what: '镜头 [' + shot.from + ',' + shot.to + '] 声明了速度/高度绑定曲线，却没有尺度参照',
        why: '没有已知高度就没有距离与像素比例：速度/高度绑定的材质与尾迹无从核对，等同「看起来像」',
        alternatives: ['补 scale.subjectHeight / referenceHeight / unit，或删掉 response']
      })
    }
    if (shot.scale) {
      try {
        resolveScale(shot.scale, { fov: shot.view?.fov ?? 35, frameHeightPx: 1080 })
      } catch (err) {
        faults.push({
          code: 'E_ASM_R4_SCALE_INVALID',
          pointer: base + '/scale',
          stage: 'structure',
          what: '尺度参照解不出来：' + String((err as Error)?.message ?? err),
          why: '高度/取景比例/单位必须给出可解的值；解不出就不拿默认值冒充',
          alternatives: ['给正的高度、6 位小数内的取景比例（0,1]，unit 取 meter 或 scene-unit']
        })
      }
    }
  })

  // 响应绑定必须落到主体声明的数值输入上（声明了 curve 却没有可取的量 → 拒绝）。
  const bindings = bindResponses(doc)
  faults.push(...bindings.faults)

  const stages: Record<string, { stage: string; rootKind: string }> = {}
  for (const c of components) stages[c.id + '@' + c.version] = { stage: c.stage, rootKind: c.rootKind }
  return { faults, responses: bindings.declared, interpretation: { components, atoms, stages, solveRequirements } }
}

export { prepareDeclaredSolvers } from './domain-solve.ts'

function nodeToTimeline(node: AssemblyNode): TimelineNode {
  return {
    id: node.path,
    component: { id: node.component.id, version: node.component.version },
    ...(node.slots ? { slots: node.slots as TimelineNode['slots'] } : {}),
    ...(node.resultRefs ? { resultRefs: node.resultRefs } : {}),
    ...(node.startFrame !== undefined ? { startFrame: node.startFrame } : {}),
    ...(node.durationFrames !== undefined ? { durationFrames: node.durationFrames } : {}),
    ...(node.rect ? { rect: node.rect } : {}),
    ...(node.children ? { children: node.children.map(nodeToTimeline) } : {})
  }
}

/** 抛第一个失败，但把全部失败挂在错误上（回执与测试要能看全）。 */
export function throwAssemblyFaults(faults: AssemblyFault[]): never {
  const first = faults[0] as AssemblyFault
  throw new AssemblyRefusal(first, faults)
}

export interface AssemblyCompileOptions {
  /** 仅为启用射线反射的工程打包 BVH 模块。 */
  rayReflections?: boolean
  shotEffects?: ShotEffects
  world?: WorldDefinition
  /** One offline, explicitly planar local footage layer; not persisted into Assembly JSON. */
  mediaLayer?: LocalMediaLayer
  /** Emit an independent local-only preview for a supported sprite or race instance. */
  localPreviewInstance?: string
  quality?: ProjectQuality
  root: string
  outDir: string
  /** 随包组件库根（安装态）；项目根优先覆盖它 */
  packagedComponentRoot?: string
  /** 引擎源码根（bundle 时解析 workspace 包）；缺省使用安装包根 */
  toolchainRoot?: string
  theme: Theme | null
  themeId: string
  themeFonts?: Array<{ family: string; src: string; weight?: string; style?: string }>
  /** 只有隔离测试才允许命中夹具根 */
  allowFixtureRoot?: boolean
  subframe?: boolean
  /** Explicit DOM instance paths painted once at output time, outside shutter integration. */
  displayReferenceInstances?: readonly string[]
  /** 仅缩短独立 DOM 实例的曝光采样偏移，不改变整片时钟。 */
  instanceShutter?: Readonly<Record<string, number>>
}

const observeCamera = Symbol('observe-adopted-camera')
const directedCuts = Symbol('use-adopted-camera-cuts')
const observedFraming = Symbol('observed-camera-subject-framing')
const cameraFraming = new WeakMap<AssemblyCompileResult, ObservedShotFraming>()
const compiledCaptureOrigins = new WeakMap<
  NonNullable<ReturnType<typeof readCaptureCredential>>,
  AssemblyCompileResult
>()
const assemblyInputs = new WeakMap<
  AssemblyCompileResult,
  {
    doc: AssemblyDoc
    options: AssemblyCompileOptions
    resultInputs: ReturnType<typeof checkResultDeclarations>['byInstance']
  }
>()

/** Internal candidate compilation; normal capture and project JSON never carry the witness switch. */
export function compileCameraWitness(input: unknown, opts: AssemblyCompileOptions, framing?: ObservedShotFraming) {
  const bound = { ...opts, [observeCamera]: true, [observedFraming]: framing }
  return compileAssembly(input, bound)
}

/** A public capture must recover the same admitted compile, not infer intent from a RenderPlan. */
export function readCompiledCaptureOrigin(artifact: BuildArtifact) {
  const credential = readCaptureCredential(artifact)
  return credential && compiledCaptureOrigins.get(credential)
}

/** Original admitted declaration and compiler settings for the SDK's offline camera preparation. */
export function readCameraPlanningInput(compiled: AssemblyCompileResult) {
  const input = assemblyInputs.get(compiled)
  return input && structuredClone(input)
}

/** Only a chosen, observed track can promote new camera changes into capture cuts. */
export function compileDirectedAssembly(input: unknown, opts: AssemblyCompileOptions, framing?: ObservedShotFraming) {
  const bound = { ...opts, [directedCuts]: true, [observedFraming]: framing }
  return compileAssembly(input, bound)
}

export function readAdoptedFraming(compiled: AssemblyCompileResult): ObservedShotFraming | undefined {
  const framing = cameraFraming.get(compiled)
  return framing && structuredClone(framing)
}

export interface AssemblyCompileResult extends CompileSideChannel {
  fontFamilies: string[]
  quality: ProjectQuality
  timeline: TimelineNode[]
  root: string
  toolchainRoot: string
  packagedComponentRoot: string
  outDir: string
  doc: AssemblyDoc
  interpretation: AssemblyInterpretation
  resolution: AssemblyResolution
  plan: RenderPlan
  resolved: ResolvedComposition
  artifact: BuildArtifact
  /** 记录引用这个摘要（单向：记录不能授权或改写凭据） */
  credentialDigest: string
}

/**
 * 装配编译：解析 -> 解释 -> 生产 resolver -> 编译 -> 封存凭据。
 *
 * 关键点：plan 与实例由 resolveComposition（生产 resolver）产出，这里不另造解析器；
 * 解释器只做「声明是否可解释」的判定与原子归属，二者用一致性断言绑在一起。
 */
export async function compileAssembly(
  input: unknown,
  opts: AssemblyCompileOptions & {
    [observeCamera]?: boolean
    [directedCuts]?: boolean
    [observedFraming]?: ObservedShotFraming
  }
): Promise<AssemblyCompileResult> {
  if (
    opts.mediaLayer !== undefined &&
    (opts.localPreviewInstance !== undefined || opts.subframe || opts.displayReferenceInstances?.length)
  )
    throw new Error(
      'E_MEDIA_LAYER: this planar video consumer is for normal offline capture, not local preview or subframe exposure'
    )
  const parsed = parseAssembly(input)
  if (!parsed.ok) throwAssemblyFaults(parsed.faults)
  const doc = parsed.doc
  const quality = parseQuality(opts.quality === undefined ? {} : opts.quality)
  const toolchainRoot = opts.toolchainRoot ?? fileURLToPath(new URL('../../../../', import.meta.url))
  const packagedComponentRoot = opts.packagedComponentRoot ?? join(toolchainRoot, 'components')
  const index = new ComponentIndex()
  const resolution = resolveAssembly(
    doc,
    {
      root: opts.root,
      packagedComponentRoot,
      ...(opts.allowFixtureRoot ? { allowFixtureRoot: true } : {})
    },
    index
  )
  if (!resolution.ok) throwAssemblyFaults(resolution.faults)
  const interpreted = interpretAssembly(doc, resolution)
  if (interpreted.faults.length > 0) throwAssemblyFaults(interpreted.faults)

  const theme: ResolvedTheme = opts.theme
    ? resolveTheme(opts.theme, doc.theme.overrides ?? {})
    : { id: opts.themeId, tokens: {} }
  const timeline = doc.components.map(nodeToTimeline)
  const resolved = resolveComposition(
    {
      ...doc.composition,
      renderMode: doc.composition.renderMode ?? 'standard',
      timeline,
      thresholds: {
        ...DEFAULT_THRESHOLDS,
        ...(quality.audio
          ? {
              lufs: quality.audio.lufs,
              truePeakDbtp: quality.audio.truePeakDbtp,
              lufsTolerance: quality.audio.toleranceLu
            }
          : {}),
        totalTimeoutMs:
          DEFAULT_THRESHOLDS.totalTimeoutMs ??
          defaultTotalTimeoutMs(doc.composition.durationFrames, doc.composition.fps)
      }
    },
    {
      root: opts.root,
      envDrift: false,
      gates: [],
      ...(resolution.extras.length > 0 ? { componentRoots: resolution.extras } : {}),
      packagedComponentRoot
    },
    index
  )

  const worldOwners = resolveWorldOwners(doc, resolved.instances)
  const world =
    opts.world === undefined ? undefined : compileWorld(opts.world, doc, resolved.instances, resolved.plan, worldOwners)
  const references = resolved.instances.flatMap(({ instancePath, resultRefs }) =>
    Object.entries(resultRefs ?? {}).map(([name, ref]) => ({ instancePath, name, ref }))
  )
  if (references.length) {
    try {
      orderReferences(
        resolved.instances.map((i) => i.instancePath),
        references
      )
    } catch (error) {
      if (!(error instanceof Error)) throw error
      throwAssemblyFaults([
        {
          code: error.message.split(':')[0]!,
          stage: 'bind',
          pointer: '/components',
          what: error.message,
          why: '跨实例引用必须指向可排序的规范实例路径',
          alternatives: ['检查 resultRefs 来源路径并解除循环依赖']
        }
      ])
    }
  }

  const declarations = checkResultDeclarations(resolved)
  if (declarations.faults.length) throwAssemblyFaults(declarations.faults)

  // 一致性断言：解释器认的实例 == 生产 resolver 产出的实例。两条链一旦分叉就不许继续。
  for (const c of interpreted.interpretation.components) {
    const inst = resolved.instances.find((x) => x.instancePath === c.instancePath)
    if (!inst) throw new Error('E_ASM_RESOLVE_DIVERGED: instance ' + c.instancePath + ' missing after resolve')
    if (inst.id !== c.id || inst.version !== c.version)
      throw new Error(
        'E_ASM_RESOLVE_DIVERGED: ' +
          c.instancePath +
          ' resolved to ' +
          inst.id +
          '@' +
          inst.version +
          ', interpreted ' +
          c.id +
          '@' +
          c.version
      )
    const dir = resolved.componentDirs.get(c.id)
    const expected = resolution.components.find((x) => x.id === c.id && x.version === c.version)?.dir
    if (dir !== undefined && expected !== undefined && resolve(dir) !== resolve(expected))
      throw new Error('E_ASM_RESOLVE_DIVERGED: component dir for ' + c.id + ' differs from the interpreted one')
  }

  mkdirSync(join(opts.outDir, 'frames'), { recursive: true })
  // 镜绑定 + 尺度参照 → 逐帧位姿。缺参照时 shotTrack 为 null，行为与之前一致。
  const shotTrack = solveShotTrack(doc, {
    frameHeightPx: resolved.plan.compositionHeight,
    observed: opts[observedFraming]
  })
  // 可选的独立 declared-scene-unit 相机计划（与镜绑定解算轨同语义、同单位）。
  // 两条若竞争同一视图，只能证明等价后合并，否则报告双方并拒绝提交。
  const cameraPlan: SolvableCameraPlan | null = doc.camera?.plan
    ? ({
        id: doc.camera.plan.id,
        shots: doc.camera.plan.shots.map((shot) => {
          const { dof, ...view } = shot
          return dof && 'focus' in dof ? { ...view, dof } : view
        }),
        ...(doc.camera.plan.matches ? { matches: doc.camera.plan.matches } : {})
      } as SolvableCameraPlan)
    : null
  const themeFonts = opts.themeFonts ?? opts.theme?.fonts
  checkBudget(
    quality,
    resolved.instances,
    doc.composition.width * doc.composition.height * doc.composition.durationFrames
  )
  for (const key of Object.keys(quality.colors ?? {})) {
    const region = resolved.instances.flatMap((i) => {
      const id = i.id + '@' + i.version
      return (
        resolved.manifests.get(id)?.acceptance.colorDeviation?.sampleRegions.filter((r) => id + '#' + r.id === key) ??
        []
      )
    })[0]
    if (!region || !['solid', 'ramp', 'palette'].includes(region.expect.kind))
      refuseQuality('unknown color region ' + key)
    if (region.expect.kind === 'ramp' && !quality.colors?.[key]?.axis) refuseQuality('missing ramp axis ' + key)
  }
  const cutFrames = resolved.plan.cuts.filter((c) => c.kind === 'hard').map((c) => c.frame)
  const preparedCameraPlan = cameraPlan
    ? solveCameraTrack({
        cameraPlan,
        durationFrames: resolved.plan.durationFrames,
        fps: resolved.plan.fps,
        cutFrames
      })
    : undefined
  const requestedFocus = doc.camera?.plan?.shots.filter((shot) => shot.dof !== undefined) ?? []
  const subjectFocus = prepareSubjectFocus(doc.camera?.plan, resolved.plan.components, declarations.outputsByInstance)
  let planTrack
  if (doc.camera?.plan && preparedCameraPlan) {
    if (shotTrack && requestedFocus.length)
      throw new Error(
        'E_DOMAIN_CAMERA_TWO_SOURCES: /camera/shots (scale/view) and /camera/plan (' +
          doc.camera.plan.id +
          '): authored focus is not produced by the scale/view track'
      )
    planTrack = hostPathTrack(
      doc.camera.plan,
      shotTrack ? [] : doc.camera.shots,
      preparedCameraPlan,
      resolved.plan.durationFrames
    )
    if (shotTrack) requireEquivalentCameraSources(shotTrack, doc.camera.plan, planTrack)
  }
  // Equivalent declarations share one actual binding submission. The
  // competing plan remains in the sealed authored input, not as a second fact.
  const hostCameraTrack = shotTrack?.hostTrack ?? planTrack
  for (const shot of doc.camera?.shots ?? []) {
    if (!shot.view?.lock && shot.scale?.maxCrop === undefined) continue
    if (
      !resolved.plan.components.some(
        (component) =>
          component.capabilities.requiresThree &&
          Math.max(shot.from, component.startFrame) < Math.min(shot.to + 1, component.endFrame)
      )
    )
      throw new Error(
        'E_DOMAIN_CAMERA_LOCK_VS_FRAMING: shot [' + shot.from + ',' + shot.to + '] has no active Three view'
      )
  }
  const submittedPath = !shotTrack && hostCameraTrack ? cameraPlan : null
  const shotExposure = shotExposureIntents(doc.camera?.shots ?? [], resolved.plan)
  for (const { span } of requestedFocus) {
    const hasView = resolved.plan.components.some(
      (component) =>
        component.capabilities.requiresThree &&
        Math.max(0, component.startFrame, span[0]) < Math.min(resolved.plan.durationFrames, component.endFrame, span[1])
    )
    if (!hasView) throw new Error('E_DOMAIN_CAMERA_FOCUS_PASS: shot [' + span.join(',') + ') has no active Three view')
  }
  if (opts[observeCamera] && !hostCameraTrack)
    throw new Error('E_CAMERA_WITNESS: no camera track was adopted by the normal host')
  // Only cuts from the adopted camera path constrain capture. A diagnostic-only
  // path must not split the actual shutter or create an artificial segment boundary.
  const adoptedCuts =
    submittedPath?.shots.map(({ span }) => span[0]) ??
    (shotTrack && planTrack
      ? [...shotTrack.value.cutBreaks, ...doc.camera!.plan!.shots.map(({ span }) => span[0])]
      : shotTrack && opts[directedCuts]
        ? shotTrack.value.cutBreaks
        : [])
  if (adoptedCuts.length) {
    const outside = (frame: number) => frame <= 0 || frame >= resolved.plan.durationFrames
    const hasThreeAt = (frame: number) =>
      resolved.plan.components.some(
        (component) =>
          component.capabilities.requiresThree && component.startFrame <= frame && frame <= component.endFrame
      )
    const knownCuts = new Set(cutFrames)
    for (const frame of adoptedCuts) {
      if (outside(frame) || knownCuts.has(frame) || !hasThreeAt(frame - 1) || !hasThreeAt(frame)) continue
      resolved.plan.cuts.push({ frame, kind: 'hard' })
      knownCuts.add(frame)
    }
    resolved.plan.cuts.sort((a, b) => a.frame - b.frame)
  }
  const responseTrack = sampleResponses(interpreted.responses, resolved.plan.fps)
  const side: CompileSideChannel = {
    bundleInputs: {},
    ...(interpreted.responses.length
      ? { [exposureResponseSource]: { shots: interpreted.responses, fps: resolved.plan.fps } }
      : {})
  }
  const artifact = await compilePlan(
    resolved.plan,
    resolved.instances,
    resolved.manifests,
    {
      quality,
      outDir: opts.outDir,
      repoRoot: opts.root,
      rayReflections: opts.rayReflections,
      toolchainRoot,
      componentDirs: resolved.componentDirs,
      theme,
      themeId: opts.themeId,
      ...(themeFonts ? { themeFonts } : {}),
      assembly: {
        version: ASSEMBLY_VERSION,
        digest: assemblyDigest(doc),
        roots: resolution.roots as Array<{
          kind: 'project' | 'packaged' | 'extra' | 'fixture' | 'unknown'
          path: string
        }>,
        stages: interpreted.interpretation.stages,
        atoms: interpreted.interpretation.atoms
      },
      ...(hostCameraTrack ? { cameraTrack: hostCameraTrack } : {}),
      ...(subjectFocus.length ? { subjectFocus } : {}),
      ...(shotExposure.length ? { shotExposure } : {}),
      ...(submittedPath ? { cameraPath: submittedPath } : {}),
      ...(responseTrack ? { responseTrack: responseTrack.byInstance } : {}),
      solveRequirements: interpreted.interpretation.solveRequirements,
      resultInputs: declarations.byInstance,
      worldOwners,
      [compiledWorld]: world,
      [compiledEffects]:
        opts.shotEffects === undefined
          ? undefined
          : compileEffects(opts.shotEffects, doc, resolved.plan, {
              camera: !!hostCameraTrack || !!subjectFocus.length,
              subframe: opts.subframe,
              instanceShutter: opts.instanceShutter
            }),
      subframe: opts.subframe,
      localPreviewInstance: opts.localPreviewInstance,
      mediaLayer: opts.mediaLayer,
      cameraWitness: opts[observeCamera],
      displayReferenceInstances: opts.displayReferenceInstances,
      instanceShutter: opts.instanceShutter
    },
    side
  )
  for (const c of resolved.plan.components) {
    const entry = artifact.componentClosure.find((e) => e.id === c.id && e.version === c.version)
    if (entry) c.moduleDigest = entry.moduleDigest
  }
  artifact.planDigest = digestOf(resolved.plan)
  if (world) registerWorldSources(artifact, doc, resolved.plan, world, resolved.manifests)

  const credential = readCaptureCredential(artifact)
  if (!credential) throw new Error('E_CAPTURE_CREDENTIAL_ABSENT: compilePlan did not seal a credential')

  // 声明/解算侧记录。私有、不枚举、不参与任何现行契约；
  // render/output 两节此时还是 undeclared，等 runtime 与 postprocess 各自补水。
  attachStructureRecord(
    artifact,
    buildDeclaredStructure({
      plan: resolved.plan,
      assembly: doc,
      interpretation: interpreted.interpretation,
      cutFrames: resolved.plan.cuts.filter(({ kind }) => kind === 'hard').map(({ frame }) => frame),
      ...(shotTrack ? { shotTrack: shotTrack.value } : {}),
      ...(cameraPlan && !shotTrack ? { cameraPlan, preparedCameraPlan } : {})
    })
  )

  const compiled = {
    doc,
    ...side,
    fontFamilies: [...new Set(themeFonts?.map((f) => f.family))],
    quality,
    timeline,
    root: opts.root,
    outDir: opts.outDir,
    toolchainRoot,
    packagedComponentRoot,
    interpretation: interpreted.interpretation,
    resolution,
    plan: resolved.plan,
    resolved,
    artifact,
    credentialDigest: credential.digest
  }
  const { [observeCamera]: witness, [directedCuts]: adopted, [observedFraming]: framing, ...settings } = opts
  if (adopted && framing) cameraFraming.set(compiled, structuredClone(framing))
  if (!witness && !adopted && doc.camera) {
    assemblyInputs.set(compiled, structuredClone({ doc, options: settings, resultInputs: declarations.byInstance }))
    compiledCaptureOrigins.set(credential, compiled)
  }
  return compiled
}
