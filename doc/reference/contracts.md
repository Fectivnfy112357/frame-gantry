# 组件清单与编译契约

调用方将 [装配文档](../../packages/engine/schema/src/assembly.ts) 交给私有工作区包 `@framegantry/compiler` 的 `compileAssembly`，并提供资产及组件来源。这里描述引擎如何把装配解析成可检查的项目与渲染计划。下列接口列出字段形状，类型定义与运行时约束见 [schema 源码](../../packages/engine/schema/src/index.ts)。

客户端先读[调用手册](client-api.md)。本文区分持久化输入、一次编译的选项、挂载时的绑定以及后续检查器读取的结构。字段表由 `npm run spec:sync` 对照源码。

## 装配输入

`compileAssembly(assembly, options)` 的第一参按 [AssemblyDoc](../../packages/engine/schema/src/assembly.ts) 严格解析。当前 `assemblyVersion` 为 `qpa/1.1.0`。未知字段和版本拒绝，不能把 `ProjectInput` 或旧计划直接传给编译器。

| 装配字段 | 责任与引用 |
|---|---|
| `composition` | `id,width,height,fps,durationFrames,seed` 定义画幅、工程时钟与种子。宽高为 1–16384 的整数，帧率为 1–240 的整数，时长为 1–1000000 的整数帧，种子为整数。可选 `renderMode,encode` |
| `theme` | `base` 和可选 `overrides`。实际主题数据在编译第二参传入 |
| `components` | 由 `path,component,stage` 等构成的实例树。槽位、矩形、时间、求解与跨实例结果引用由各节点声明 |
| `roots.extras` | 项目内的额外根，按[外部组件规则](../guides/components.md)解析 |
| `operations` | 指向实际实例的操作关系和可见性要求 |
| `entities` | `name,instance` 标识实体及主实例。`additionalInstances` 声明同一实体的其他表象，不能代替世界读取授权 |
| `camera` | `shots` 与可选 `plan`。尺度、机位锁、响应、曝光增益和焦点在各自镜头下表达 |

嵌套节点的声明路径与实际路径可能不同。[`canonicalPaths`](../../packages/engine/schema/src/assembly.ts)保留顶层 `path`，子节点采用 `父路径/children[序号]`，序号从 0 开始。`world` 端点的 `instance` 用声明路径，`resultRefs` 的 `instancePath` 和运行查询用实际路径。可从 `compiled.interpretation.components` 对照两者。

`solve` 可省略。若声明 `L1`，必须提供 `0 < errorBound ≤ 1`。若声明 `L2`，`budgetMs` 必须是正整数且不能超过 `ASSEMBLY_L2_BUDGET_MS_MAX`（当前为 16）。缺失或超限分别检查 `E_ASM_SOLVE_UNBOUNDED`、`E_ASM_SOLVE_BUDGET`。通过[编译检查](../../packages/engine/compiler/src/assembly.ts)后，挂载阶段仍会核对实际求解输出。

## 一次编译和挂载的输入

| 入口 | 数据边界 |
|---|---|
| [`options.world`](../guides/world.md#编译共享数据) | 表面、源、播放及声音。`readWorldManifest` 只读编译绑定，实际观察另按[运行核验](../quality/evidence.md#世界运行的可选核验)提交 |
| [`options.shotEffects`](../rendering/capture.md#用实际物体控制摄影机) | 视图、灯轨、转场、快门和预算。`cuts` 中的效果不能代替装配的硬切声明 |
| [`options.quality`](thresholds.md) | 工程约束，超限或无效由 `E_QUALITY` 报告。还需分别核对成片读数 |
| `options.localPreviewInstance` | 受支持的预览实例额外生成 `localPreviewEntry`，保留成片的 `artifact.entry` |
| [`options.mediaLayer`](#本地媒体编译选项) | 单个离线视频平面，按本次编译绑定 DOM 实例 |
| [二维部件](../authoring/illustration.md) | 将槽值传给挂载期求解器。`IllustrationDesign` 描述采样、构图、姿态和种子。部件、关节和采样回调不进入跨实例协议 |
| [三维模型和场景](../authoring/models.md) | 几何、人物、水域、地表、天气与灯光各按领域输入绑定。`ModelDoc` 不接收 `tool` 或 `params` |
| [局部原生效果](../rendering/compositing.md#局部原生图层效果) | 绑定本实例的可归属输出，泛光需实际发光源 |

### 镜头与焦点的冲突处理

挂载期与绘制期的 `frames` 同为实例的 `endFrame - startFrame`。装配的尺度机位和独立 `camera.plan` 必须能证明同一实际视角，冲突时报告两处来源。独立计划单位为 `declared-scene-unit`。镜头 `exposureGain` 和 `layerExposure` 互斥。后者指定 Three 实例、增益和可选矩形。主体焦点通过 `ResultRef` 绑定本次主绘制采用的投影和同秒范围。机位锁仍须满足必看对象的可见性要求。见[装配编译器](../../packages/engine/compiler/src/assembly.ts)。

焦点切换在画布与合成均成功后提交。失败帧和取证不写历史，同步重入拒绝。宿主严格提交要求同镜头、同挂载的相邻前驱，缺样报告所需半开区间，硬切首帧重新开始。[`captureIsolatedFocusFrame(artifact,plan,{frame,prefix,maxPrefixFrames,timeoutMs})`](../../packages/engine/runtime/src/probe.ts) 在独立环境回放 `[0,frame)`，适用于从工程帧 0 开始且未跨硬切的前缀。只返回目标帧和跟焦记录，不向活动页面导入历史。

## 组件清单字段

每个组件目录中的 `manifest.json` 应符合 [清单定义](../../packages/engine/schema/src/manifest.ts)。除标注可选的字段外，其余字段都必须提供。可空字段的 `null` 与缺失有不同含义。

| 字段 | 用途 |
|---|---|
| `manifestVersion` | 只接受当前清单版本 `1.2.0`。 |
| `id` | 组件标识。解析按清单 ID 查找，目录命名建议与名称部分一致。 |
| `version` | 组件内容版本。先按 ID 选定定义，再核对精确版本。同根放两份同 ID 清单会冲突。 |
| `granularity` | 组件在装配树中的粒度，限制可以嵌套的节点。 |
| `modality` | 渲染模态，用于选择适配器。 |
| `capabilities` | 所需图形能力和逐帧渲染要求。 |
| `inputs` | 每项需 `name,type,required`。可选 `maxLength,maxItems,range,enum`。未声明默认值字段。 |
| `children` | 允许的直接子节点类型和数量。没有子节点时可传 `null`。 |
| `themeTokens` | 需要从主题解析的外观令牌。 |
| `assets` | 每项声明相对路径、摘要、字节数和资产类型等信息。 |
| `license` | 字段必填，可用 `null` 表示未登记。记录来源和许可，使用权由调用方核对。 |
| `timing` | 建议时长与允许的缓动。实例时长由装配确定。 |
| `randomness` | 随机性声明，须与执行时的种子读取记录相符。 |
| `acceptance` | 静帧、颜色采样区域等可检查约束。 |
| `failureHints` | 供诊断消息使用的组件级修复提示。 |
| `drawContract` | 就绪、确定性与逐帧绘制约定。 |
| `layout` | 可选的布局信息。 |
| `slots` | 可选的内容槽描述。 |

## 清单字段的使用方式

[字段消费表](../../packages/engine/registry/src/consumers.ts) 把清单字段对应到使用它的编译、运行和审计逻辑。组件的内容版本与清单格式版本分别演进。所有资产逐项声明 `kind`，读取时不推断种类。

## 项目输入

`ProjectInput` 是检查器读取的内部结构。装配输入由编译入口解析，调用方不应把装配文档与内部 `ProjectInput` 混用。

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

`ProjectInput.audio[].sampleRate` 是可省略的终片编码目标。填写时只允许 48000 Hz。输入音频文件可使用其他采样率，编码阶段统一重采样。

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
  resultRefs?: Record<string, ResultRef>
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

## 共享结果

`results@0.4.0` 的数据形状由 [results.ts](../../packages/engine/schema/src/results.ts) 定义。跨实例引用只含 `instancePath`、`objectId` 与 `resultName`；组件实例的可选 `resultRefs` 用消费方名称映射这些引用。同实例对象仍在镜头内绑定。宿主的 `ctx.results.bind` 只接受 `attachPoint/local` 或 `screenProjection/screen`。其他结果类型在各自领域内使用。具体声明、发布与读取见[绑定示例](client-api.md#共享运动与跨实例结果)。

## 本地媒体编译选项

[LocalMediaLayer](../../packages/engine/compiler/src/local-media.ts) 接收 `{instancePath,video,mask,sourceStartFrame?,rect?}`。目标必须是没有设计空间变换的 DOM 实例。视频为同一清单声明的 `other` 类型 MP4，遮罩为 `texture` 类型 PNG，必须有显式 alpha 且尺寸与视频一致。视频与工程使用相同的整数帧率。`sourceStartFrame` 默认 0，源窗需覆盖实例时长。`rect` 相对实例物理输出矩形且不得越界。与子帧、本地预览和非空显示参考列表互斥，失败报 `E_MEDIA_LAYER`。

## 版本变更

`npm run spec:sync` 对照本文和 schema，双向检查上述四组字段名。它不比较字段类型或行为。运行时校验、[冻结快照](../../packages/engine/schema/contracts) 和 [版本说明](releases.md) 分别约束取值、版本与重新生成方式。清单和计划遇到未知版本直接拒绝。

[返回文档目录](../README.md)
