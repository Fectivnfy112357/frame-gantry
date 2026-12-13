# 组件清单与编译契约

调用方向 SDK 提交 [装配文档](../../packages/sdk/api/docs/assembly-sdk.md)。这里描述引擎如何把装配解析成可检查的项目与渲染计划。下列接口列出字段形状，类型定义与运行时约束见 [schema 源码](../../packages/engine/schema/src/index.ts)。

分段、续渲、捕获预算和混音选项由 [runAssembly](../../packages/sdk/api/docs/assembly-sdk.md) 接收。它们只影响本次执行，原始装配文档和编译计划保持不变。检查使用本次执行的时间预算。

静帧设计由 [人物绘制接口](../../packages/sdk/api/docs/assembly-sdk.md) 接收，不新增装配字段或组件类型。组件挂载时可把已声明的槽位值传给人物求解器，逐帧查询不暴露该求解器。

静帧的采样策略、构图、姿态和种子属于 `IllustrationDesign`。它们不写入冻结的 Project、RenderPlan 或 manifest。捕获期间宿主报告的挂载与就绪失败通过调用异常传播，错误字段见同一手册。

## 组件清单字段

每个组件目录中的 `manifest.json` 都按 [清单定义](../../packages/engine/schema/src/manifest.ts) 校验。除标注可选的字段外，其余字段都必须提供。可空字段的 `null` 与缺失有不同含义。

| 字段 | 用途 |
|---|---|
| `manifestVersion` | 清单格式的语义版本。决定能否使用声明的资产类型。 |
| `id` | 组件标识。名称部分与组件目录名一致。 |
| `version` | 组件内容版本。同一标识的不同版本分别解析。 |
| `granularity` | 组件在装配树中的粒度，限制可以嵌套的节点。 |
| `modality` | 渲染模态，用于选择适配器。 |
| `capabilities` | 所需图形能力和逐帧渲染要求。 |
| `inputs` | 槽位名、类型、约束及可用的默认值。 |
| `children` | 允许的直接子节点类型和数量。 |
| `themeTokens` | 需要从主题解析的外观令牌。 |
| `assets` | 每项声明相对路径、摘要、字节数和资产类型等信息。 |
| `license` | 资产来源和许可信息，供调用方核对使用条件。 |
| `timing` | 建议时长与允许的缓动。实例时长由装配确定。 |
| `randomness` | 随机性声明，须与执行时的种子读取记录相符。 |
| `acceptance` | 静帧、颜色采样区域等可检查约束。 |
| `failureHints` | 供诊断消息使用的组件级修复提示。 |
| `drawContract` | 就绪、确定性与逐帧绘制约定。 |
| `layout` | 可选的布局信息。 |
| `slots` | 可选的内容槽描述。 |

## 清单字段的使用方式

[字段消费表](../../packages/engine/registry/src/consumers.ts) 把清单字段对应到使用它的编译、运行和审计逻辑。组件的内容版本与清单格式版本分别演进。声明新资产类型前应核对 `ASSET_KIND_INTRODUCED`。

## 项目输入

`ProjectInput` 是检查器读取的内部结构。CLI 的 `--assembly` 参数接受装配文档。

```ts
export interface ProjectInput {
  id: string
  fps: number
  width: number
  height: number
  durationFrames: number
  seed: number
  renderMode?: 'standard' | 'no-3d'
  theme: { base: string; overrides?: ThemeOverrides; variants?: Record<string, string> }
  timeline: TimelineNode[]
  audio?: AudioTrack[]
  thresholds?: Partial<Thresholds>
  encode?: Partial<EncodeSpec>
}
```

## 渲染计划

取样、时间归属和出帧都以计划为准。合成尺寸用于页面布局，输出尺寸用于核对 PNG 和媒体流。`durationFrames` 表示总帧数，`cuts` 和 `expectedBlack` 描述允许出现跳变和黑场的时间。

```ts
export interface RenderPlan {
  planVersion: string
  sdkVersion: string
  fps: number
  compositionId: string
  compositionWidth: number
  compositionHeight: number
  outputWidth: number
  outputHeight: number
  reproStrategy: 'self-compare' | 'registered-baseline' | 'none'
  durationFrames: number
  seed: number
  components: PlanComponent[]
  cuts: Cut[]
  expectedBlack: ExpectedBlack[]
  frameAttribution: FrameAttribution
  thresholds: Thresholds
  assets: PlanAsset[]
  envRequirement: EnvRequirement
  renderMode: 'standard' | 'no-3d'
  gates: GateId[]
  encodeSpec: EncodeSpec
  envDrift: boolean
  roundingLog: RoundingLogEntry[]
}
```

## 组件实例

同一个组件可以挂载多次。`instancePath` 区分节点，`instanceSeed` 由项目种子和路径派生。实例时间区间含 `startFrame`，不含 `endFrame`。`manifestDigest` 用于核对声明，`moduleDigest` 用于比对实际加载的模块。

```ts
export interface PlanComponent {
  id: string
  version: string
  granularity: Granularity
  modality: Modality
  startFrame: number
  endFrame: number
  parent: string | null
  instancePath: string
  instanceSeed: number
  themeTokensUsed: string[]
  manifestDigest: string
  moduleDigest: string
  acceptance: AcceptanceSpec
  capabilities: Capabilities
  drawContract: DrawContract
  rect?: { x: number; y: number; w: number; h: number }
  nodeId?: string
}
```

## 版本变更

`npm run spec:sync` 对照本文和 schema，双向检查上述四组字段名。它不比较字段类型或行为。运行时校验、[冻结快照](../../packages/engine/schema/contracts) 和 [迁移记录](../../packages/engine/schema/src/migrations.ts) 分别约束取值、版本和升级路径。没有明确迁移路径时拒绝读取。

[返回文档目录](../README.md)
