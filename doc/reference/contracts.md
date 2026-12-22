# 组件清单与编译契约

共享世界作为 `compileAssembly` 的可选参数传入。[世界与播放](../guides/world.md)列出字段、调用阶段、单位、错误行为和读取方法。同一指南还说明三维场、点集、造型与局部修订的组件入口。[核验参照](../quality/evidence.md#世界运行的可选核验)由调用方按执行阶段传入。

调用方将 [装配文档](../../packages/engine/schema/src/assembly.ts) 交给私有工作区包 `@framegantry/compiler` 的 `compileAssembly`，并提供资产及组件来源。这里描述引擎如何把装配解析成可检查的项目与渲染计划。下列接口列出字段形状，类型定义与运行时约束见 [schema 源码](../../packages/engine/schema/src/index.ts)。

静帧设计由 [二维静帧接口](../../packages/engine/authoring/src/geometry/illustration.ts) 接收，不新增装配字段或组件类型。组件挂载时可把已声明的槽位值传给二维部件求解器，逐帧查询不暴露该求解器。

静帧的采样策略、构图、姿态和种子属于 `IllustrationDesign`。它们不写入冻结的 Project、RenderPlan 或 manifest。捕获期间宿主报告的挂载、就绪与绘制失败通过调用异常传播，错误传播见 [捕获执行](../../packages/engine/runtime/src/index.ts)。

Three 的 [镜头配置](../../packages/engine/scene3d/src/direction.ts) 在组件挂载期读取。挂载和逐帧上下文中的 `frames` 均为 `endFrame - startFrame`，不含结束帧。镜头参数留在组件内部，复用装配的主题、时钟和种子。装配尺度镜的独立位置、方向锁和裁剪许可由[装配编译器](../../packages/engine/compiler/src/assembly.ts)解释；它们不改变 ScreenProjection 的结果形状。 镜头的可选主体焦点列表使用既有 ResultRef，全部在同一活动 Three 画布内读该次主绘制已确认的 ScreenProjection 及其绑定网格的同秒世界范围；有限范围采样无法证明时返回未知，不增加结果字段。 SceneDoc 轨道只允许在当前文档用 `curveId` 寻址 `curves`，不向装配或结果协议新增引用类型；内联轨道与引用互斥，曲线自己的形状不会被镜头覆写。

同一输出同时声明尺度机位和独立计划机位时，只有能证明同一实际视角的声明才合并成一次提交；相冲突时同时指出两个来源，不按声明顺序择一。Three 焦点切换记录在所有画布及最终合成成功后才提交。同镜头失败帧不成为下一帧的历史，重试仍可读取符合条件的上一成功帧；取证不写记录，同步重入拒绝。原生宿主的 `__framegantrySubmitFocusedFrame(frame)` 可显式要求同镜、同一挂载中已成功呈现的相邻前驱；缺样在绘制前报告所需的半开帧区间，硬切首帧从新记录开始。此接口不会在活动画布内重放前缀，也不提供跨段像素历史。[独立跟焦取帧](../../packages/engine/runtime/src/probe.ts) 可在首个源时钟从作品第 0 帧开始且没有跨过硬切时，对同一已接纳产物在新浏览器环境显式回放 `[0,目标帧)`，只返回目标 PNG 和同源跟焦记录。调用方指定帧数上限和超时；这一入口不改变普通捕获，也不向活动页导入历史。

原生场景可选声明 [SceneDoc 水域固定中心旋转或有限平移](../../packages/engine/scene3d/src/scene-doc.ts)。运动接触与水域查询共享实例源秒；静止点交付既有 DomainContact 形状，装配和跨实例引用不变。

[三维天气挂载](../../packages/engine/scene3d/src/environment/mounted-weather.ts)不需要水域。既有 `precipitation(input, ground, roofs)` 仍使用竖直雨和显式挂载的静止遮蔽物；可选第四参数 `{ wind, nozzle }` 把有界风场及真实喷口接到同一落点查询。降水在发射时采样水平风速，寿命内沿所得速度求交；不是随着雨滴移动积分阵风，也不生成水体接触。声明喷口时，发射中心改用其世界位置，初速方向取其向下的局部向量经实际世界变换后的单位方向。锚点离开当前场景或固定喷口变换改变时拒绝采样。 `environment.flow(input, nozzle)` 复用相同的喷口定位，但按流发射器独立演化。 `environment.canopy({ root, crown, wind })` 在实际树冠锚点读取弯曲参数，返回根与冠的位置，不代替几何域变形或挪动树根。均使用源秒，不改装配字段。

SceneDoc 的地表 `material.bands` 按当前可见三角面的内插高度和美术坡度，在原生材质中求各色带的三角形权重，再在线性色彩空间归一混色。颜色不会反写地表高度、碰撞或接触法线。完整网格与显示瓦片共用该材质；如果粗化无法证明不出现无权重的区域，就保留原始细分。挂载时按色带高度边界裁定三角面的实际坡度；恰在带端点时，该带权重为零。无法证明覆盖的三角面和不能用原生精度表达的范围会被拒绝；显式拼缝还要比较实际色带配置和边缘插值坐标。不增加材质图片、UV 或装配字段。

SceneDoc 首个日光可显式声明开口及受光矩形，方向由环境太阳提供。仅约束该日光的影子生产，不新增装配字段；见[引擎源码](../../packages/engine/scene3d/src/direction.ts)。

可选棚拍布光由组件绑定本挂载的刚性主体。实际主视图和绘制范围决定主／补／轮廓光，主视图和反射共用本帧描述。灯位范围无解不会退回固定位置。引擎内置的分带着色只改颜色，仍能照亮原材质、原分带属性绑定的刚性地形；自定义位置着色器不准入。它不改变装配或日光声明；见[引擎源码](../../packages/engine/scene3d/src/direction.ts)。

箱体支撑范围可在三维组件挂载时通过[步态镜头参数](../../packages/engine/scene3d/src/direction.ts)声明，只在本镜头读取选中的已挂载表面；不改变装配、RenderPlan 或跨实例结果契约。

[局部图层效果](../../packages/engine/compiler/src/index.ts)由组件向原生矢量、栅格、Pixi 纹理或 Three 场景合成声明。有序裁剪和模糊只读取当前图层；泛光另需当前挂载显式的发光源。缺来源显式拒绝，装配和跨实例结果不新增字段。

`ModelDoc` 接收已确定的几何节点与变体；`tool`、`params` 不属于模型文档契约，写入会以 `E_MODEL_UNKNOWN_FIELD` 指向该字段。

独立装配机位沿用既有 `camera.plan` 字段；出片适用条件、采样方式与冲突行为见[装配相机路径](../../packages/engine/compiler/src/assembly.ts)。[按已测事实挑选相机](../../packages/engine/compiler/src/assembly.ts)只输出既有相机计划，不改装配契约。 镜头的全幅曝光和具名 Three 图层／可选矩形曝光互斥，输入属于镜头，唯一颜色写入属于宿主合成；见[装配相机路径](../../packages/engine/compiler/src/assembly.ts)。

机位选择使用现有操作的必看声明、已绑定投影和实际绘制证据补选未锁定方向。作者锁定机位也要证明必看对象；缺席、遮挡或不能证明时拒绝捕获。详见[按已测事实挑选相机](../../packages/engine/compiler/src/assembly.ts)。仍不修改装配格式、硬切范围或运行时片段契约。

二维部件图案通过已有清单槽装配。其轮廓、表面带、可选浮雕采样框架与接触来源只在组件挂载时计算；共享承托面模式在同一个组件内统一正交投影，并按栅格样本的深度合成，不跨组件，不新增 Project、RenderPlan 或组件清单字段。见[引擎源码](../../packages/engine/authoring/src/geometry/illustration.ts)。

二维部件以 `series` 接收标量或双侧半宽剖面、排布变化和纹带。共享组的 `attach` 只可引用前面的组，引用按实际实例数展开，隐藏组也计入预算。该关系仅在同一组件内部有效，不产生跨实例的结果引用。

同一类槽还可接收中轴偏移、角区变化与材质层。中轴与单一弯曲量互斥。角区只引用共享曲面的独立组。材质层依赖浮雕截面，颜色经主题解析，输入不接收回调、最终轮廓或像素数组。

附着根位置按父件实际截面插值，方向在相邻节点切向之间插值。该计算在曲面投影之前完成，组的引用关系和实例预算不变。

共享起伏沿用 `series` 槽，色层内的周期项只接受有界数值。几何与材质通过内部逆投影导数传递局部尺度，不向装配开放采样回调。无效频率、投影翻折和超额细分在挂载时拒绝。

Three 组件挂载期的群体入口为 `ctx.scene3d.character.crowd(actors)`。显式 `label` 在群体内唯一；重复时报 `E_CHARACTER_CROWD_ID`。角色根和关节由已绑定计算写入，镜头只读实际采用的末端；Assembly 无新字段。

二维部件求解器的可选 `linkages` 沿用 `series` 槽。共享目标先在承托坐标内解出两段和可选的定向末段，再由组的 `link` 选段。求解仅在同一组件挂载期间有效，不能向外传递关节结果。具体限制见[接触点绑定](../../packages/engine/authoring/src/geometry/part-surface.ts)。

`localPreviewInstance` 是引擎编译选项，不写入装配、项目或渲染计划。它只额外返回 `localPreviewEntry`，不会替换成片的 `artifact.entry`。见[引擎源码](../../packages/engine/compiler/src/index.ts)。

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

`results@0.4.0` 的数据形状由 [results.ts](../../packages/engine/schema/src/results.ts) 定义。跨实例引用只含 `instancePath`、`objectId` 与 `resultName`；组件实例的可选 `resultRefs` 用消费方名称映射这些引用。同实例对象仍在镜头内绑定。绑定和采样的可用性不由声明本身保证。

## 本地媒体编译选项

`compileAssembly` 的一次性 `mediaLayer` 只绑定已声明实例与现有清单资产，沿用装配起止和捕获凭据，不进入 Project、Assembly 或 RenderPlan 的冻结字段。支持范围、参数及错误行为见[离线本地视频平面](../../packages/engine/compiler/src/assembly.ts)。成片编码用同一绝对时钟算帧、样本及区间，静态图层不代替实际解码验证。

## 版本变更

`npm run spec:sync` 对照本文和 schema，双向检查上述四组字段名。它不比较字段类型或行为。运行时校验、[冻结快照](../../packages/engine/schema/contracts) 和 [版本说明](releases.md) 分别约束取值、版本与重新生成方式。清单和计划遇到未知版本直接拒绝。

[返回文档目录](../README.md)
