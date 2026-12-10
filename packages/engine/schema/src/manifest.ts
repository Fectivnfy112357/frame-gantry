import { z } from 'zod'

export type Granularity = 'atom' | 'asset' | 'effect' | 'shot' | 'segment' | 'layout' | 'dataviz' | 'hud'
export const GRANULARITIES: ReadonlyArray<Granularity> = [
  'atom',
  'asset',
  'effect',
  'shot',
  'segment',
  'layout',
  'dataviz',
  'hud'
]
export type Modality = 'dom' | 'pixi' | 'three' | 'mixed'

export type InputType = 'text' | 'number' | 'series' | 'color-role' | 'enum' | 'asset-ref' | 'component-ref'

export interface InputSpec {
  name: string
  type: InputType
  required: boolean
  maxLength?: number // text：按 Unicode 码点计（§4.3 G2）
  maxItems?: number // series / array
  range?: [number, number]
  enum?: string[]
}

export interface ChildrenSpec {
  allowedGranularity: Granularity[]
  min?: number
  max?: number
}

export interface ThemeTokensSpec {
  consumes: string[]
  optional?: string[]
}

/**
 * 资产类型（§10.3）：封闭枚举。
 * 「场景」与「模型描述」不是贴图也不是模型文件；没有类型，编译器只能靠扩展名猜加载方式，
 * 门禁也只能靠扩展名判合法性。类型进比较集（它影响加载器选择，进而影响画面）。
 */
export type AssetKind =
  | 'model'
  | 'scene'
  | 'model-doc'
  | 'texture'
  | 'environment'
  | 'font'
  | 'animation'
  | 'audio'
  | 'character'
  | 'timeline'
  | 'camera-plan'
  | 'palette'
  | 'other'

/**
 * assets[].kind 这个**字段**是在哪个清单版本引入的（§10.3 的「旧版本清单声明新类型 → 拒绝」）。
 * 判据在 G4（COMP-VERSION-NEWTYPE）：manifestVersion 低于该字段的引入版本却出现 kind → 阻断，
 * 不能静默当 other。版本号只有这一处，迁移说明与门禁都从这里取。
 */
export const ASSET_KIND_SINCE = '1.1.0'

/**
 * 每个 kind 取值自己的引入版本——栅栏必须**按取值**判，不能一刀切到最新版本：
 * 1.2.0 只是新增了四个 kind，把 1.1.0 清单声明 `model` 也一起判红，
 * 等于用「加了新类型」的名义改了旧判据（11 枚已入库组件会全红）。
 * 新增 kind 时只加一行，不动上面那个字段级常量。
 */
export const ASSET_KIND_INTRODUCED: Readonly<Record<AssetKind, string>> = {
  model: '1.1.0',
  scene: '1.1.0',
  'model-doc': '1.1.0',
  texture: '1.1.0',
  environment: '1.1.0',
  font: '1.1.0',
  animation: '1.1.0',
  audio: '1.1.0',
  character: '1.2.0',
  timeline: '1.2.0',
  'camera-plan': '1.2.0',
  palette: '1.2.0',
  other: '1.1.0'
}

/** 某 kind 最早可在哪个清单版本出现（G4 取它判栅栏）。 */
export function assetKindSince(kind: AssetKind): string {
  return ASSET_KIND_INTRODUCED[kind] ?? ASSET_KIND_SINCE
}

export const ASSET_KINDS: ReadonlyArray<AssetKind> = [
  'model',
  'scene',
  'model-doc',
  'texture',
  'environment',
  'font',
  'animation',
  'audio',
  'character',
  'timeline',
  'camera-plan',
  'palette',
  'other'
]

export interface AssetSpec {
  path: string
  sha256: string
  bytes: number
  required: boolean
  kind: AssetKind
}

export interface LicenseSpec {
  source: string
  license: string
  redistributable: boolean
}

export interface TimingSpec {
  durationFrames?: number
  cutPointsDeclared?: number[]
  ease?: string[]
}

export interface RandomnessSpec {
  usesSeed: boolean
  notes?: string
}

/** §2.4 expect.kind 的五种判别式。ramp/palette 判据已定但未实现 → needs-threshold。 */
export type ExpectKind =
  | { kind: 'solid'; token: string }
  | { kind: 'ramp'; from: string; to: string }
  | { kind: 'palette'; tokens: string[]; maxOutOfPalette?: number }
  | { kind: 'effect' }
  | { kind: 'notJudged'; reason: string }

export interface SampleRegion {
  id: string
  frames: 'all' | number[]
  rect: { x: number; y: number; width: number; height: number }
  expect: ExpectKind
}

export interface ColorDeviation {
  sampleRegions: SampleRegion[]
  /** 〔建议默认·D3〕0–255 整数；null = 未裁决 → needs-threshold（仅 solid 可用默认值） */
  maxDelta?: number | null
  space?: 'srgb'
  metric?: 'maxChannelDelta'
}

export interface AcceptanceSpec {
  maxStillFrames?: number
  blackFrameAllowed?: boolean
  colorDeviation?: ColorDeviation
  readyTimeoutMs?: number
}

/**
 * 设计尺寸与缩放锚点（manifest 1.2.0 新增，§10.3 的「16 → 18」第一项）。
 * 现有组件按 320×240 绝对像素排版；声明设计尺寸后，编译期按
 * `compositionWidth / designWidth` 注入缩放（消费实现在 P2/P4，本版只落契约）。
 * 缺省 {320,240,'top-left'}：与今天「从左上角按绝对像素排」的行为逐位一致。
 */
export type LayoutOrigin = 'top-left' | 'center'

export interface LayoutSpec {
  designWidth: number
  designHeight: number
  origin: LayoutOrigin
}

/**
 * 命名槽（manifest 1.2.0 新增，§10.3 的「16 → 18」第二项；设计稿 §5.8）。
 * 与 `children` 的分工是硬边界：槽是**命名引用**，不能创建实例、没有父子关系、
 * 不参与深度计算；一个槽在同一份文档里被且仅被一条轨道绑定。
 */
export interface SlotSpec {
  name: string
  /** 可被绑定的实例粒度闭集（不是组件 id 通配——槽不接受「随便什么都行」）。 */
  accepts: Granularity[]
  required: boolean
}

export interface DrawContract {
  perFrameRender: boolean
  awaitReady: boolean
  deterministic: boolean
}

export interface Capabilities {
  requiresWebGL: boolean
  requiresThree: boolean
  requiresPixi: boolean
  perFrameRender: boolean
  // 明确不含 requiresWebGpu：schema 层直接拒绝该字段（H1 保持 WebGL）
}

export type FailureHints = Record<string, string>

/**
 * 组件契约 18 字段（架构 §5.2 表 + 1.2.0 的 layout/slots，逐行对应）。
 * G25 的消费方表按此逐项核对；必填集合见 `MANIFEST_OPTIONAL_FIELDS`。
 */
export interface ComponentManifest {
  manifestVersion: string
  id: string
  version: string
  granularity: Granularity
  modality: Modality
  inputs: InputSpec[]
  children: ChildrenSpec | null
  themeTokens: ThemeTokensSpec
  assets: AssetSpec[]
  /** §10.1：许可字段改为可选（null = 未登记来源），只作留痕，不再参与任何准入裁决 */
  license: LicenseSpec | null
  timing: TimingSpec
  randomness: RandomnessSpec
  acceptance: AcceptanceSpec
  capabilities: Capabilities
  drawContract: DrawContract
  failureHints: FailureHints
  /** 1.2.0 新增，可选：缺省 320×240 + top-left（迁移补值并记 warn）。 */
  layout?: LayoutSpec
  /** 1.2.0 新增，可选：缺省空集（迁移补空集并记 warn）。 */
  slots?: SlotSpec[]
}

export const MANIFEST_FIELDS: ReadonlyArray<keyof ComponentManifest> = [
  'manifestVersion',
  'id',
  'version',
  'granularity',
  'modality',
  'inputs',
  'children',
  'themeTokens',
  'assets',
  'license',
  'timing',
  'randomness',
  'acceptance',
  'capabilities',
  'drawContract',
  'failureHints',
  'layout',
  'slots'
]

/**
 * 18 字段里哪两个是**可选**的。分开写而不是把必填集合当成全部字段：
 * 1.1.0 的 52 枚组件没有这两个字段，若一并按必填核，G4①/G25① 会全红——
 * 那是把「加字段」误做成「强制迁移所有存量清单」。
 */
export const MANIFEST_OPTIONAL_FIELDS: ReadonlyArray<keyof ComponentManifest> = ['layout', 'slots']

export const expectKindSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('solid'), token: z.string().min(1) }),
  z.strictObject({ kind: z.literal('ramp'), from: z.string().min(1), to: z.string().min(1) }),
  z.strictObject({
    kind: z.literal('palette'),
    tokens: z.array(z.string()).min(1),
    maxOutOfPalette: z.number().optional()
  }),
  z.strictObject({ kind: z.literal('effect') }),
  z.strictObject({ kind: z.literal('notJudged'), reason: z.string().min(1) })
])

const sampleRegionSchema = z.strictObject({
  id: z.string().min(1),
  frames: z.union([z.literal('all'), z.array(z.number().int())]),
  rect: z.strictObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  expect: expectKindSchema
})

/** 设计尺寸：正整数像素 + 严格三键（迁移与门禁共用这一份形态）。 */
export const layoutSchema = z.strictObject({
  designWidth: z.number().int().positive(),
  designHeight: z.number().int().positive(),
  origin: z.enum(['top-left', 'center'])
})

/** 命名槽：name 唯一性由编译期校验（zod 不判跨项），形态在此收口。 */
export const slotSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  accepts: z.array(z.enum(GRANULARITIES as unknown as [Granularity, ...Granularity[]])).min(1),
  required: z.boolean()
})

export const manifestSchema = z.strictObject({
  manifestVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  id: z.string().min(1),
  version: z.string().min(1),
  granularity: z.enum(GRANULARITIES as unknown as [Granularity, ...Granularity[]]),
  modality: z.enum(['dom', 'pixi', 'three', 'mixed']),
  inputs: z.array(
    z.strictObject({
      name: z.string().min(1),
      type: z.enum(['text', 'number', 'series', 'color-role', 'enum', 'asset-ref', 'component-ref']),
      required: z.boolean(),
      maxLength: z.number().int().positive().optional(),
      maxItems: z.number().int().positive().optional(),
      range: z.tuple([z.number(), z.number()]).optional(),
      enum: z.array(z.string()).optional()
    })
  ),
  children: z
    .strictObject({
      allowedGranularity: z.array(z.enum(GRANULARITIES as unknown as [Granularity, ...Granularity[]])),
      min: z.number().int().optional(),
      max: z.number().int().optional()
    })
    .nullable(),
  themeTokens: z.strictObject({ consumes: z.array(z.string()), optional: z.array(z.string()).optional() }),
  assets: z.array(
    z.strictObject({
      path: z.string().min(1),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      bytes: z.number().int().nonnegative(),
      required: z.boolean(),
      kind: z.enum(ASSET_KINDS as unknown as [AssetKind, ...AssetKind[]])
    })
  ),
  license: z
    .strictObject({ source: z.string().min(1), license: z.string().min(1), redistributable: z.boolean() })
    .nullable(),
  timing: z.strictObject({
    durationFrames: z.number().int().positive().optional(),
    cutPointsDeclared: z.array(z.number().int()).optional(),
    ease: z.array(z.string()).optional()
  }),
  randomness: z.strictObject({ usesSeed: z.boolean(), notes: z.string().optional() }),
  acceptance: z.strictObject({
    maxStillFrames: z.number().int().nonnegative().optional(),
    blackFrameAllowed: z.boolean().optional(),
    colorDeviation: z
      .strictObject({
        sampleRegions: z.array(sampleRegionSchema),
        maxDelta: z.number().nullable().optional(),
        space: z.literal('srgb').optional(),
        metric: z.literal('maxChannelDelta').optional()
      })
      .optional(),
    readyTimeoutMs: z.number().int().positive().optional()
  }),
  capabilities: z.strictObject({
    requiresWebGL: z.boolean(),
    requiresThree: z.boolean(),
    requiresPixi: z.boolean(),
    perFrameRender: z.boolean()
  }),
  drawContract: z.strictObject({ perFrameRender: z.boolean(), awaitReady: z.boolean(), deterministic: z.boolean() }),
  failureHints: z.record(z.string(), z.string()),
  layout: layoutSchema.optional(),
  slots: z.array(slotSchema).optional()
})

/**
 * §10.3 的显式迁移：旧清单没有 kind → 按扩展名与内容嗅探推断一次并写回。
 * 推断不了的落 other；推断结果进指纹（kind 在比较集里）。
 * 这不是「事到临头的尽力解析」：只在迁移步骤里调用，正常加载读到的清单必须自带 kind。
 *
 * 1.2.0 起：**四个新 kind（character/timeline/camera-plan/palette）永不由此推断**——
 * 它们是作者显式声明的资产文档类型，猜出来的「资产身份」会让指纹与门禁都建立在一个假值上。
 */
export function inferAssetKind(path: string, content?: string): AssetKind {
  const lower = path.toLowerCase()
  if (/\.(glb|gltf)$/.test(lower)) return 'model'
  if (/\.(hdr|exr)$/.test(lower)) return 'environment'
  if (/\.(png|jpe?g|webp|avif|ktx2?|basis|bmp|tga)$/.test(lower)) return 'texture'
  if (/\.(woff2?|ttf|otf)$/.test(lower)) return 'font'
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(lower)) return 'audio'
  if (/\.(anim|clip)\.json$/.test(lower)) return 'animation'
  if (/\.json$/.test(lower)) {
    if (!content) return 'other'
    try {
      const v = JSON.parse(content) as Record<string, unknown>
      if (Array.isArray(v.nodes) && v.materials !== undefined) return 'model-doc'
      if (v.terrain !== undefined || v.sky !== undefined || v.entities !== undefined || v.water !== undefined)
        return 'scene'
      return 'other'
    } catch {
      return 'other'
    }
  }
  return 'other'
}

export type ComponentManifestSet = Map<string, ComponentManifest>
export const manifestKey = (id: string, version: string) => id + '@' + version
