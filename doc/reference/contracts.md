# 组件清单与编译契约

调用方向 SDK 提交 [装配文档](../../packages/sdk/api/docs/assembly-sdk.md)。这里描述引擎如何把装配解析成可检查的项目与渲染计划。下列接口列出字段形状，类型定义与运行时约束见 [schema 源码](../../packages/engine/schema/src/index.ts)。

静帧设计由 [二维静帧接口](../../packages/sdk/api/docs/assembly-sdk.md#生成二维部件静帧) 接收，不新增装配字段或组件类型。组件挂载时可把已声明的槽位值传给二维部件求解器，逐帧查询不暴露该求解器。

组件可[核对队形路径的最小间距](../../packages/sdk/api/docs/assembly-sdk.md#核对队形路径的间距)，只读取同一次挂载中的队形采样，不增加装配字段或跨实例结果。

`describe().namespaces[].examples` 列出相对仓库根或安装包根的示例目录。打包时按目录复制示例，连杆参数与装配文档分开提供。

静帧的采样策略、构图、姿态和种子属于 `IllustrationDesign`。它们不写入冻结的 Project、RenderPlan 或 manifest。捕获期间宿主报告的挂载、就绪与绘制失败通过调用异常传播，错误字段见同一手册。

Three 的 [镜头配置](../../packages/sdk/api/docs/assembly-sdk.md#按镜头声明三维场景) 在组件挂载期读取。挂载和逐帧上下文中的 `frames` 均为 `endFrame - startFrame`，不含结束帧。镜头参数留在组件内部，复用装配的主题、时钟和种子。装配尺度镜的独立位置、方向锁和裁剪许可由[装配 SDK](../../packages/sdk/api/docs/assembly-sdk.md#装配相机路径)解释；它们不改变 ScreenProjection 的结果形状。 镜头的可选主体焦点列表使用既有 ResultRef，全部在同一活动 Three 画布内读该次主绘制已确认的 ScreenProjection 及其绑定网格的同秒世界范围；有限范围采样无法证明时返回未知，不增加结果字段。 SceneDoc 轨道只允许在当前文档用 `curveId` 寻址 `curves`，不向装配或结果协议新增引用类型；内联轨道与引用互斥，曲线自己的形状不会被镜头覆写。

组件可选声明 [SceneDoc 水域固定中心旋转](../../packages/sdk/api/docs/assembly-sdk.md#查询场景运算)。运动接触与水域查询共享实例源秒；静止点交付既有 DomainContact 形状，装配和跨实例引用不变。

SceneDoc 首个日光可显式声明开口及受光矩形，方向由环境太阳提供。仅约束该日光的影子生产，不新增装配字段；见[随包手册](../../packages/sdk/api/docs/assembly-sdk.md#按镜头声明三维场景)。

可选棚拍布光由组件绑定本挂载的刚性主体。实际主视图和绘制范围决定主／补／轮廓光，主视图和反射共用本帧描述。灯位范围无解不会退回固定位置。它不改变装配或日光声明；见[随包手册](../../packages/sdk/api/docs/assembly-sdk.md#按镜头声明三维场景)。

箱体支撑范围可在三维组件挂载时通过[步态镜头参数](../../packages/sdk/api/docs/assembly-sdk.md#按镜头声明三维场景)声明，只在本镜头读取选中的已挂载表面；不改变装配、RenderPlan 或跨实例结果契约。

[局部图层效果](../../packages/sdk/api/docs/assembly-sdk.md#局部图层效果)由组件向原生矢量、栅格、Pixi 纹理或 Three 场景合成声明。有序裁剪和模糊只读取当前图层；泛光另需当前挂载显式的发光源。缺来源显式拒绝，装配和跨实例结果不新增字段。

`ModelDoc` 接收已确定的几何节点与变体；`tool`、`params` 不属于模型文档契约，写入会以 `E_MODEL_UNKNOWN_FIELD` 指向该字段。

独立装配机位沿用既有 `camera.plan` 字段；出片适用条件、采样方式与冲突行为见[装配相机路径](../../packages/sdk/api/docs/assembly-sdk.md#装配相机路径)。[按已测事实挑选相机](../../packages/sdk/api/docs/assembly-sdk.md#按已测事实挑选相机)只输出既有相机计划，不改装配契约。 镜头的全幅曝光和具名 Three 图层／可选矩形曝光互斥，输入属于镜头，唯一颜色写入属于宿主合成；见[装配相机路径](../../packages/sdk/api/docs/assembly-sdk.md#装配相机路径)。

离线 SDK 可用现有操作的必看声明、已绑定投影和实际绘制证据补选未锁定方向。作者锁定机位也要证明必看对象；缺席、遮挡或不能证明时拒绝捕获。详见[按已测事实挑选相机](../../packages/sdk/api/docs/assembly-sdk.md#按已测事实挑选相机)。仍不修改装配格式、硬切范围或运行时片段契约。 现有 SDK 运行入口可根据可复核的旧出片收据显式短改一句旁白；无源、越锁或接缝失证不发布。

二维部件图案通过已有清单槽装配。其轮廓、表面带、可选浮雕采样框架与接触来源只在组件挂载时计算；共享承托面模式在同一个组件内统一正交投影，并按栅格样本的深度合成，不跨组件，不新增 Project、RenderPlan 或组件清单字段。见[随包手册](../../packages/sdk/api/docs/assembly-sdk.md#装配二维部件图案)。

二维部件以 `series` 接收标量或双侧半宽剖面、排布变化和纹带。共享组的 `attach` 只可引用前面的组，引用按实际实例数展开，隐藏组也计入预算。该关系仅在同一组件内部有效，不产生跨实例的结果引用。

同一类槽还可接收中轴偏移、角区变化与材质层。中轴与单一弯曲量互斥。角区只引用共享曲面的独立组。材质层依赖浮雕截面，颜色经主题解析，输入不接收回调、最终轮廓或像素数组。

附着根位置按父件实际截面插值，方向在相邻节点切向之间插值。该计算在曲面投影之前完成，组的引用关系和实例预算不变。

共享起伏沿用 `series` 槽，色层内的周期项只接受有界数值。几何与材质通过内部逆投影导数传递局部尺度，不向装配开放采样回调。无效频率、投影翻折和超额细分在挂载时拒绝。

Three 组件挂载期的群体入口为 `ctx.scene3d.character.crowd(actors)`。显式 `label` 在群体内唯一；重复时报 `E_CHARACTER_CROWD_ID`。角色根和关节由已绑定计算写入，镜头只读实际采用的末端；Assembly 无新字段。

`atom.part-pattern` 的可选 `linkages` 沿用 `series` 槽。共享目标先在承托坐标内解出两段和可选的定向末段，再由组的 `link` 选段。求解仅在同一组件挂载期间有效，不能向外传递关节结果。具体限制见[接触点绑定](../../packages/sdk/api/docs/assembly-sdk.md#让关节部件跟随接触点)。

`localPreviewInstance` 是 SDK 编译选项，不写入装配、项目或渲染计划。它只额外返回 `localPreviewEntry`，不会替换成片的 `artifact.entry`。见[随包手册](../../packages/sdk/api/docs/assembly-sdk.md#本地交互预览)。

## 组件清单字段

每个组件目录中的 `manifest.json` 都按 [清单定义](../../packages/engine/schema/src/manifest.ts) 校验。除标注可选的字段外，其余字段都必须提供。可空字段的 `null` 与缺失有不同含义。

| 字段 | 用途 |
|---|---|
| `manifestVersion` | 只接受当前清单版本 `1.2.0`。 |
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

[字段消费表](../../packages/engine/registry/src/consumers.ts) 把清单字段对应到使用它的编译、运行和审计逻辑。组件的内容版本与清单格式版本分别演进。所有资产逐项声明 `kind`，读取时不推断种类。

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

`results@0.4.0` 的数据形状由 [results.ts](../../packages/engine/schema/src/results.ts) 定义。跨实例引用只含 `instancePath`、`objectId` 与 `resultName`；组件实例的可选 `resultRefs` 用消费方名称映射这些引用。同实例对象仍在镜头内绑定。绑定和采样的可用性不由声明本身保证。

## SDK 本地媒体

`compileAssembly` 的一次性 `mediaLayer` 只绑定已声明实例与现有清单资产，沿用装配起止和捕获凭据，不进入 Project、Assembly 或 RenderPlan 的冻结字段。支持范围、参数及错误行为见[离线本地视频平面](../../packages/sdk/api/docs/assembly-sdk.md#离线本地视频平面)。成片编码用同一绝对时钟算帧、样本及区间，静态图层不代替实际解码验证。

## 版本变更

`npm run spec:sync` 对照本文和 schema，双向检查上述四组字段名。它不比较字段类型或行为。运行时校验、[冻结快照](../../packages/engine/schema/contracts) 和 [版本说明](releases.md) 分别约束取值、版本与重新生成方式。清单和计划遇到未知版本直接拒绝。

[返回文档目录](../README.md)
