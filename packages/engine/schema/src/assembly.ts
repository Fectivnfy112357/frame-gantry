import { z } from 'zod'
import { RefuseError } from './internal/errors.ts'
import { digestOf } from './digest.ts'
import { resultRefSchema, type ResultRef } from './results.ts'

/**
 * 装配契约：独立版本线，不并入 Project / manifest / RenderPlan 三条已冻结契约。
 *
 * 装配图声明表面归属、实体和相机绑定。编译器据此构建渲染计划。装配版本与计划版本分别校验。
 *
 * 三条硬规矩落在本文件里：
 *  1 严格数据入口：未知字段、未知版本、禁绑定的键一律拒绝，不回落、不猜；
 *  2 有界：节点数/深度/孩子数/操作数/实体数/相机镜数全部有上限，重复不吞；
 *  3 声明期定臂：阶段（表面托管）、求解级别、槽位键与值域都在声明期校验，
 *    运行值只能在这些臂里取值，不能让运行期再决定结构。
 */

/** 装配契约版本。不匹配即拒绝；没有「按旧版本尽力解析」这条路径。 */
export const ASSEMBLY_VERSION = 'qpa/1.1.0'

/** 装配契约的名字（写进凭据，便于区分「生产 compile」与「候选装配」两种来源）。 */
export const ASSEMBLY_CONTRACT = 'assembly'

/** 与 authoring/levels.ts 的 SolveLevel 同一封闭集；两边相等由 UT 交叉核对。 */
export const ASSEMBLY_SOLVE_LEVELS = ['L0', 'L1', 'L2'] as const
export type AssemblySolveLevel = (typeof ASSEMBLY_SOLVE_LEVELS)[number]

/** L2 烘焙的每帧预算上限（毫秒）。超预算在声明期拒绝，不在渲染期降级。 */
export const ASSEMBLY_L2_BUDGET_MS_MAX = 16

export const ASSEMBLY_LIMITS = {
  maxNodes: 64,
  maxDepth: 4,
  maxChildren: 8,
  maxOperations: 24,
  maxEntities: 32,
  maxCameraShots: 16,
  maxPathLength: 160,
  maxSlotKeys: 32,
  maxRootExtras: 4
} as const

/** 表面托管阶段：封闭四值。每个阶段只有一枚受信引擎原子持局部表面。 */
export const ASSEMBLY_STAGES = ['dom', 'pixi', 'three', 'raster'] as const
export type AssemblyStage = (typeof ASSEMBLY_STAGES)[number]

/**
 * 阶段 -> 持表面的受信引擎原子（唯一产源）。
 * 声明只能选阶段，不能选/传表面句柄：组件拿不到 el / Canvas / 原生句柄 / raw。
 */
export const SURFACE_ATOM_BY_STAGE: Readonly<Record<AssemblyStage, string>> = {
  dom: 'dom.surface',
  pixi: 'pixi.surface',
  three: 'three.surface',
  raster: 'raster.surface'
}

/** 受信原子全集（由阶段表派生，不另抄一份）。 */
export const ASSEMBLY_ATOMS: ReadonlyArray<string> = ASSEMBLY_STAGES.map((s) => SURFACE_ATOM_BY_STAGE[s])

/**
 * 禁止在装配图里出现的键（任意层级，按 key 名判）。
 * 这些键分别对应：动态能力名、可执行依赖、宿主页/loader、传递模块、外部 vendor，
 * 以及把宿主原始画布交给作者（el/canvas/handle/raw）。
 */
export const ASSEMBLY_FORBIDDEN_KEYS: ReadonlyArray<string> = [
  'capabilities',
  'module',
  'modules',
  'vendor',
  'vendors',
  'page',
  'pages',
  'loader',
  'require',
  'imports',
  'primitive',
  'primitives',
  'primitiveModules',
  'script',
  'scripts',
  'html',
  'raw',
  'el',
  'element',
  'canvas',
  'handle',
  'selector',
  'hook',
  'eval',
  'spawn',
  'exec',
  'bin',
  'entry',
  'componentRoots'
]

export interface AssemblyFault {
  /** E_ASM_* 具名错误（不是门号、不是退出码）。 */
  code: string
  /** 声明内指针（JSON Pointer 风格），如 '/components/1/component/version'。 */
  pointer: string
  /** 失败发生在哪一段：形状 / 解析 / 绑定 / 结构 / 表面 / 凭据。 */
  stage: 'shape' | 'resolve' | 'bind' | 'structure' | 'surface' | 'credential'
  componentId?: string
  componentVersion?: string
  what: string
  why: string
  alternatives: string[]
}

/**
 * 装配拒绝：继承 RefuseError，因此 CLI 的既有映射（F3 -> 退出码 11）原样生效。
 * 刻意不叫 code：CLI 有一条 (e.code ?? '').startsWith('E_') -> 20 的用法错误分支，
 * 给这个错误挂 code 会把它降级成「打错旗标」，与「图不可解释」不是一类。
 */
export class AssemblyRefusal extends RefuseError {
  readonly fault: AssemblyFault
  /** 本次拒绝的全部失败（first 只是其中第一条，便于 CLI 打印与定位）。 */
  readonly faults: AssemblyFault[]
  constructor(fault: AssemblyFault, faults?: AssemblyFault[]) {
    super(fault.code, {
      what: fault.what + ' @' + fault.pointer,
      why:
        fault.why +
        ' [stage=' +
        fault.stage +
        (fault.componentId ? ' component=' + fault.componentId + '@' + String(fault.componentVersion ?? '') : '') +
        ']',
      alternatives: fault.alternatives
    })
    this.name = 'AssemblyRefusal'
    this.fault = fault
    this.faults = faults && faults.length > 0 ? faults : [fault]
  }
}

const stageSchema = z.enum(ASSEMBLY_STAGES)
const pathSchema = z.string().min(1).max(ASSEMBLY_LIMITS.maxPathLength)
const componentRefSchema = z.strictObject({
  id: z.string().min(1).max(120),
  version: z.string().min(1).max(40)
})

export interface AssemblyNode {
  path: string
  component: { id: string; version: string }
  stage: AssemblyStage
  slots?: Record<string, unknown>
  resultRefs?: Record<string, ResultRef>
  rect?: { x: number; y: number; w: number; h: number }
  solve?: { level: AssemblySolveLevel; errorBound?: number; budgetMs?: number }
  startFrame?: number
  durationFrames?: number
  children?: AssemblyNode[]
}

export const assemblyNodeSchema: z.ZodType<AssemblyNode> = z.lazy(() =>
  z.strictObject({
    path: pathSchema,
    component: componentRefSchema,
    stage: stageSchema,
    slots: z.record(z.string().max(60), z.any()).optional(),
    resultRefs: z.record(z.string().min(1), resultRefSchema).optional(),
    rect: z
      .strictObject({
        x: z.number(),
        y: z.number(),
        w: z.number().positive(),
        h: z.number().positive()
      })
      .optional(),
    solve: z
      .strictObject({
        level: z.enum(ASSEMBLY_SOLVE_LEVELS),
        errorBound: z.number().gt(0).lte(1).optional(),
        budgetMs: z.number().int().positive().max(1000).optional()
      })
      .optional(),
    startFrame: z.number().int().nonnegative().optional(),
    durationFrames: z.number().int().positive().optional(),
    children: z.array(assemblyNodeSchema).max(ASSEMBLY_LIMITS.maxChildren).optional()
  })
)

/** 操作触发 -> 源/中间 -> 状态/结果，以及可见件。 */
export interface AssemblyOperation {
  id: string
  trigger: { frame: number; untilFrame?: number }
  source: { path: string; frame?: number }
  intermediate?: { path: string; frame?: number }
  state: { path: string; frame: number }
  visible: string[]
}

const operationSchema = z.strictObject({
  id: z.string().min(1).max(60),
  trigger: z.strictObject({
    frame: z.number().int().nonnegative(),
    untilFrame: z.number().int().nonnegative().optional()
  }),
  source: z.strictObject({ path: pathSchema, frame: z.number().int().nonnegative().optional() }),
  intermediate: z.strictObject({ path: pathSchema, frame: z.number().int().nonnegative().optional() }).optional(),
  state: z.strictObject({ path: pathSchema, frame: z.number().int().nonnegative() }),
  visible: z.array(pathSchema).min(1).max(8)
})

/** 实体/表象。instance 必须指向真实存在的实例路径（不另造实例树）。 */
export interface AssemblyEntity {
  name: string
  instance: string
  /**
   * 同一实体的其它表象实例（跨镜/跨段复用同一身份）。
   *
   * 加性字段：只承载身份，不承载外观 token —— 外观仍绑 `instance`，额外表象的
   * 分量/阶段由装配树本身决定。写入后每条必须指向真实实例、互不重复，且同一实例
   * 不得被两个实体认领（同名不同实体仍然拒绝，不做合并）。
   */
  additionalInstances?: string[]
  appearance: { tokens?: string[]; variant?: string }
}

const entitySchema = z.strictObject({
  name: z.string().min(1).max(60),
  instance: pathSchema,
  additionalInstances: z.array(pathSchema).max(ASSEMBLY_LIMITS.maxEntities).optional(),
  appearance: z
    .strictObject({
      tokens: z.array(z.string().min(1).max(80)).max(32).optional(),
      variant: z.string().min(1).max(60).optional()
    })
    .optional()
    .default({})
})

/** 相机轨（镜）——主体、参照、材质/效果响应，同一空间与时间。不另造第二相机轨。 */
export interface AssemblyCameraShot {
  from: number
  to: number
  subject: string
  reference: { instance?: string; stage?: AssemblyStage }
  response?: {
    stage: AssemblyStage
    from: number
    to: number
    /** 响应曲线（加性）：速度/高度 → 材质与尾迹。缺省时按声明区间静态生效。 */
    curve?: { kind: 'linear' | 'ease' | 'expo'; gain: number; cap: number }
    /** 响应绑定的物理量（加性）：缺省为速度。 */
    binds?: 'speed' | 'height'
    /**
     * 绑定量取自主体实例的哪一个数值输入（加性）：缺省等于 binds。
     * 名称不同（例如 binds=height 而输入叫 altitude）时必须写，否则按缺省找不到槽位而拒绝。
     */
    source?: string
  }
  /**
   * 尺度参照（加性）：主体与参照物的已知物理高度 + 目标取景比例。
   *
   * 有它才解得出机位距离与「一单位对应多少像素」；没有它就是「无参照」，
   * 声明了 response 却没有 scale 会被 `E_ASM_R4_SCALE_MISSING` 拒绝。
   */
  scale?: {
    subjectHeight: number
    referenceHeight: number
    unit: 'meter' | 'scene-unit'
    /** 主体高度占画幅高度的比例（0,1]；缺省 0.6。 */
    framing?: number
    /** Maximum lost fraction of either projected extent; omitted forbids screen crop. */
    maxCrop?: number
  }
  /** 机位方向（加性，度）：给了 scale 才用得上；缺省 azimuth 25 / elevation 8 / fov 35。 */
  view?: {
    azimuth?: number
    elevation?: number
    fov?: number
    roll?: number
    lock?: { position?: [number, number, number]; direction?: [number, number, number] }
  }
  /** Positive linear scene exposure gain before tone mapping. Omitted and 1 are neutral. */
  exposureGain?: number
  /** One named Three instance, optionally limited to a local top-left pixel rectangle. */
  layerExposure?: { instance: string; gain: number; region?: { x: number; y: number; w: number; h: number } }
}

/**
 * 独立相机计划（declared-scene-unit，加性）：与镜绑定解算轨同一语义、同一单位。
 *
 * 为什么单位写死：两来源只有在「绝对帧上的相机位姿」且单位相同才可归并；
 * 米制的 CameraDoc 不在本字段的接受范围内（跨单位比较一律拒绝）。
 */
export interface AssemblyCameraPlanShot {
  span: [number, number]
  rig: 'dolly' | 'pan' | 'tilt' | 'track' | 'crane' | 'orbit' | 'handheld'
  path?: { points: Array<[number, number, number]>; tension?: number; closed?: boolean }
  from?: number
  to?: number
  ease?: string
  lookAt?: { kind: 'point' | 'entity' | 'layer'; at: [number, number, number] }
  dof?: { focus: number; aperture: number; range: number } | { subjects: ResultRef[]; aperture: number; range: number }
}

export interface AssemblyCameraPlan {
  id: string
  unit: 'declared-scene-unit'
  shots: AssemblyCameraPlanShot[]
  matches?: Array<{ after: number; mode: 'same-axis' | 'reverse' | 'cross' }>
}

const vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])

const cameraPlanSchema = z.strictObject({
  id: z.string().min(1).max(80),
  unit: z.literal('declared-scene-unit'),
  shots: z
    .array(
      z.strictObject({
        span: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
        rig: z.enum(['dolly', 'pan', 'tilt', 'track', 'crane', 'orbit', 'handheld']),
        path: z
          .strictObject({
            points: z.array(vec3Schema).min(2),
            tension: z.number().optional(),
            closed: z.boolean().optional()
          })
          .optional(),
        from: z.number().finite().optional(),
        to: z.number().finite().optional(),
        ease: z.string().min(1).max(40).optional(),
        lookAt: z.strictObject({ kind: z.enum(['point', 'entity', 'layer']), at: vec3Schema }).optional(),
        dof: z
          .union([
            z.strictObject({ focus: z.number(), aperture: z.number(), range: z.number() }),
            z.strictObject({
              subjects: z.array(resultRefSchema).min(1).max(ASSEMBLY_LIMITS.maxEntities),
              aperture: z.number().positive(),
              range: z.number().positive()
            })
          ])
          .optional()
      })
    )
    .min(1)
    .max(ASSEMBLY_LIMITS.maxCameraShots),
  matches: z
    .array(
      z.strictObject({
        after: z.number().int().nonnegative(),
        mode: z.enum(['same-axis', 'reverse', 'cross'])
      })
    )
    .optional()
})

function shotExposureConflict(
  shot: { from: number; to: number },
  local: NonNullable<AssemblyCameraShot['layerExposure']>
) {
  const prefix = 'shot[' + shot.from + ',' + shot.to + ']'
  return (
    'E_SHOT_EXPOSURE_OVERLAP: conflicting scene-linear writers ' +
    prefix +
    '.exposureGain (scope:scene, all active Three instances) and ' +
    prefix +
    '.layerExposure (scope:' +
    (local.region ? 'region' : 'layer') +
    ', instance:' +
    local.instance +
    ')'
  )
}

const exposureGainSchema = z
  .number()
  .finite()
  .positive()
  .refine(
    (gain) => Number.isFinite(Math.fround(gain)) && Math.fround(gain) >= 2 ** -126,
    'exposure gain must be representable as a normal finite GPU float'
  )

const layerExposureSchema = z.strictObject({
  instance: pathSchema,
  gain: exposureGainSchema,
  region: z
    .strictObject({
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      w: z.number().int().positive(),
      h: z.number().int().positive()
    })
    .optional()
})

const cameraShotSchema = z
  .strictObject({
    exposureGain: exposureGainSchema.optional(),
    layerExposure: layerExposureSchema.optional(),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    subject: pathSchema,
    reference: z.strictObject({
      instance: pathSchema.optional(),
      stage: stageSchema.optional()
    }),
    response: z
      .strictObject({
        stage: stageSchema,
        from: z.number().int().nonnegative(),
        to: z.number().int().nonnegative(),
        curve: z
          .strictObject({
            kind: z.enum(['linear', 'ease', 'expo']),
            gain: z.number().positive(),
            cap: z.number().positive()
          })
          .optional(),
        binds: z.enum(['speed', 'height']).optional(),
        source: z.string().min(1).max(60).optional()
      })
      .optional(),
    scale: z
      .strictObject({
        subjectHeight: z.number().positive(),
        referenceHeight: z.number().positive(),
        unit: z.enum(['meter', 'scene-unit']),
        framing: z.number().gt(0).lte(1).optional(),
        maxCrop: z.number().gte(0).lt(1).optional()
      })
      .optional(),
    view: z
      .strictObject({
        azimuth: z.number().finite().optional(),
        elevation: z.number().finite().optional(),
        fov: z.number().gt(0).lt(180).optional(),
        roll: z.number().finite().optional(),
        lock: z
          .strictObject({
            position: vec3Schema.optional(),
            direction: vec3Schema
              .refine(
                (v) => Number.isFinite(Math.hypot(...v)) && Math.hypot(...v) > 0,
                'direction must have a finite positive length'
              )
              .optional()
          })
          .refine((v) => v.position !== undefined || v.direction !== undefined, 'expected a position or direction lock')
          .optional()
      })
      .optional()
  })
  .superRefine((shot, ctx) => {
    if (shot.exposureGain === undefined || shot.layerExposure === undefined) return
    ctx.addIssue({
      code: 'custom',
      path: ['layerExposure'],
      message: shotExposureConflict(shot, shot.layerExposure)
    })
  })

export interface AssemblyDoc {
  assemblyVersion: typeof ASSEMBLY_VERSION
  composition: {
    id: string
    width: number
    height: number
    fps: number
    durationFrames: number
    seed: number
    renderMode?: 'standard' | 'no-3d'
    encode?: Record<string, unknown>
  }
  theme: { base: string; overrides?: Record<string, string | { value: string; reason: string }> }
  roots?: { extras?: string[] }
  components: AssemblyNode[]
  operations?: AssemblyOperation[]
  entities?: AssemblyEntity[]
  camera?: { shots: AssemblyCameraShot[]; plan?: AssemblyCameraPlan }
}

export const assemblyDocSchema = z.strictObject({
  assemblyVersion: z.string().min(1).max(40),
  composition: z.strictObject({
    id: z.string().min(1).max(120),
    width: z.number().int().positive().max(16384),
    height: z.number().int().positive().max(16384),
    fps: z.number().int().positive().max(240),
    durationFrames: z.number().int().positive().max(1000000),
    seed: z.number().int(),
    renderMode: z.enum(['standard', 'no-3d']).optional(),
    encode: z.record(z.string(), z.any()).optional()
  }),
  theme: z.strictObject({
    base: z.string().min(1).max(80),
    overrides: z
      .record(
        z.string(),
        z.union([z.string(), z.strictObject({ value: z.string(), reason: z.string().trim().min(1) })])
      )
      .optional()
  }),
  roots: z
    .strictObject({
      extras: z.array(z.string().min(1).max(400)).max(ASSEMBLY_LIMITS.maxRootExtras).optional()
    })
    .optional(),
  components: z.array(assemblyNodeSchema).min(1).max(ASSEMBLY_LIMITS.maxNodes),
  operations: z.array(operationSchema).max(ASSEMBLY_LIMITS.maxOperations).optional(),
  entities: z.array(entitySchema).max(ASSEMBLY_LIMITS.maxEntities).optional(),
  camera: z
    .strictObject({
      shots: z.array(cameraShotSchema).min(1).max(ASSEMBLY_LIMITS.maxCameraShots),
      plan: cameraPlanSchema.optional()
    })
    .optional()
})

const FORBIDDEN = new Set(ASSEMBLY_FORBIDDEN_KEYS.map((k) => k.toLowerCase()))

/** 任意层级的键名扫描：禁绑定键一律拒绝（按 key，不按值猜意图）。 */
function scanForbiddenKeys(value: unknown, pointer: string, out: AssemblyFault[]): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => scanForbiddenKeys(v, pointer + '/' + i, out))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const child = pointer + '/' + k
    if (FORBIDDEN.has(k.toLowerCase())) {
      out.push({
        code: 'E_ASM_BINDING_FORBIDDEN',
        pointer: child,
        stage: 'surface',
        what: '装配图不得绑定 ' + JSON.stringify(k),
        why:
          '候选装配只允许受信引擎原子按阶段持局部表面；动态能力名、可执行依赖、宿主页/loader、传递模块、' +
          '外部 vendor 与原始句柄都不进声明面',
        alternatives: [
          '删掉该键，改写在受支持的阶段字段 stage 上（' + ASSEMBLY_STAGES.join(' / ') + '）',
          '需要新绘制能力时在引擎中实现通用绘制原子，不在装配图里声明'
        ]
      })
    }
    scanForbiddenKeys(v, child, out)
  }
}

export type AssemblyParseResult = { ok: true; doc: AssemblyDoc } | { ok: false; faults: AssemblyFault[] }

/** 只取失败码（用例断言用；不吞掉 faults 本体）。 */
export function assemblyFaultCodes(result: AssemblyParseResult | AssemblyFault[]): string[] {
  const faults = Array.isArray(result) ? result : result.ok ? [] : result.faults
  return faults.map((f) => f.code)
}

/** 形状阶段：版本、禁绑定键、严格字段、上限。不解析组件、不读磁盘。 */
export function parseAssembly(input: unknown): AssemblyParseResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      faults: [
        {
          code: 'E_ASM_SHAPE',
          pointer: '/',
          stage: 'shape',
          what: '装配输入必须是对象',
          why: '顶层不是对象时无法区分装配图与其它输入形状',
          alternatives: ['给一份含 assemblyVersion / composition / theme / components 的对象']
        }
      ]
    }
  }
  const raw = input as Record<string, unknown>
  const version = raw.assemblyVersion
  if (typeof version !== 'string' || version.length === 0) {
    return {
      ok: false,
      faults: [
        {
          code: 'E_ASM_VERSION_MISSING',
          pointer: '/assemblyVersion',
          stage: 'shape',
          what: '缺少 assemblyVersion',
          why: '装配契约独立记版；没有版本号的输入不能按任何版本解释（不做无版本猜测）',
          alternatives: ['写 assemblyVersion: ' + JSON.stringify(ASSEMBLY_VERSION)]
        }
      ]
    }
  }
  if (version !== ASSEMBLY_VERSION) {
    return {
      ok: false,
      faults: [
        {
          code: 'E_ASM_VERSION_UNSUPPORTED',
          pointer: '/assemblyVersion',
          stage: 'shape',
          what: '不支持的装配版本 ' + version,
          why: '候选装配只解释 ' + ASSEMBLY_VERSION + '；不做向旧版本的回落解析',
          alternatives: ['把 assemblyVersion 改成 ' + ASSEMBLY_VERSION, '按新版本另立契约版本与迁移（不自动改写输入）']
        }
      ]
    }
  }
  const faults: AssemblyFault[] = []
  scanForbiddenKeys(raw, '', faults)
  if (faults.length > 0) return { ok: false, faults }

  const parsed = assemblyDocSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      faults: parsed.error.issues.map((issue) => ({
        code: 'E_ASM_FIELD',
        pointer: '/' + issue.path.map((x) => String(x)).join('/'),
        stage: 'shape' as const,
        what: issue.message,
        why: '装配契约是闭集：未知字段、越界数值、缺失必填都拒绝（不静默忽略）',
        alternatives: ['按 assemblyDocSchema 的字段集合改写该处']
      }))
    }
  }
  const doc = parsed.data as unknown as AssemblyDoc
  const bound = checkBounds(doc)
  if (bound.length > 0) return { ok: false, faults: bound }
  return { ok: true, doc }
}

/** 树的有界性：节点总数、深度、同层重复 path。 */
export function checkBounds(doc: AssemblyDoc): AssemblyFault[] {
  const faults: AssemblyFault[] = []
  let count = 0
  const walk = (nodes: AssemblyNode[], depth: number, pointer: string, seen: Set<string>) => {
    if (depth > ASSEMBLY_LIMITS.maxDepth) {
      faults.push({
        code: 'E_ASM_DEPTH',
        pointer,
        stage: 'shape',
        what: '装配树深度超过 ' + ASSEMBLY_LIMITS.maxDepth,
        why: '深度不受控时实例路径与遮挡关系无法有界推演',
        alternatives: ['拍平成同级镜头，或按新的上限裁决后改契约']
      })
      return
    }
    nodes.forEach((node, i) => {
      count += 1
      const at = pointer + '/' + i
      if (count > ASSEMBLY_LIMITS.maxNodes) {
        faults.push({
          code: 'E_ASM_NODE_BUDGET',
          pointer: at,
          stage: 'shape',
          what: '节点数超过 ' + ASSEMBLY_LIMITS.maxNodes,
          why: '装配节点数必须有界，否则编译成本与实例路径无法预算',
          alternatives: ['拆成多份装配图，或按新上限裁决']
        })
        return
      }
      const key = depth + '|' + node.path
      if (seen.has(key)) {
        faults.push({
          code: 'E_ASM_PATH_DUPLICATE',
          pointer: at + '/path',
          stage: 'shape',
          componentId: node.component.id,
          componentVersion: node.component.version,
          what: '同一层出现重复实例路径 ' + node.path,
          why: '实例路径是实体/操作/相机引用的唯一地址；重复会让「同一个名字指向哪个实例」变成猜测',
          alternatives: ['给其中一个改名（实例 id 在树里唯一）']
        })
      }
      seen.add(key)
      if (node.children) walk(node.children, depth + 1, at + '/children', seen)
    })
  }
  walk(doc.components, 1, '/components', new Set())
  return faults
}

/**
 * 声明的规范化摘要：整份装配图的身份。写进凭据，供 记录引用；
 * 反向不成立——记录不能授权或改写凭据。
 */
export function assemblyDigest(doc: AssemblyDoc): string {
  return digestOf(doc)
}

/** 把声明的实例路径按树的位置展开成规范路径（与 registry 的 instancePath 同一条规则）。 */
export function canonicalPaths(doc: AssemblyDoc): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (nodes: AssemblyNode[], parent: string | null) => {
    nodes.forEach((node, i) => {
      const path = parent === null ? node.path : parent + '/children[' + i + ']'
      out.set(node.path, path)
      if (node.children) walk(node.children, path)
    })
  }
  walk(doc.components, null)
  return out
}
