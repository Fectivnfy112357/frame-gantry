# FrameGantry 引擎架构设计

本页是引擎的统一架构说明，维护阶段边界、数据归属、执行顺序和模块依赖。接入工程请读[客户端 API 调用手册](../reference/client-api.md)，字段与版本查[编译与装配契约](../reference/contracts.md)，核验结论查[证据来源](../quality/evidence.md)。

## 从工程到媒体

调用方提供装配、外部组件、主题、资产与镜头意图，选择输出范围并决定是否交付。引擎验证输入、准备计算、组织视图，按明确时刻绘制并记录可核查的结果。仓库的 [VEYRA](../../examples/veyra) 是一个调用方。品牌、音箱轮廓、分镜和配乐留在示例中，通用实体造型、运动、摄影和光照在引擎中复用。

```mermaid
flowchart TD
  A["工程数据 + 组件源码"] --> B["schema 校验 → registry 解析"]
  B --> C["compiler 编译装配、依赖和资产"]
  C --> D["RenderPlan + BuildArtifact"]
  D --> E["runtime 组织捕获"]
  E --> F["浏览器宿主挂载、准备、按时刻取样"]
  F --> G["世界源 → 读者 → 视图提交"]
  F --> H["独立二维与三维实例"]
  G --> I["适配器绘制与页面合成"]
  H --> I
  I --> J["帧、运行记录、日志与音轨安排"]
  J --> K["postprocess 合成、混音与编码"]
  J --> L["运行查询和独立核验"]
  K --> L
  L --> M["validator 分析 / gates 判定 / 调用方验收"]
```

这是数据流。世界、分层、曝光与交付核验按需启用，检查可在各自证据就绪时执行。包间静态引用另受[依赖检查配置](../../.dependency-cruiser.cjs)约束。

| 阶段 | 输入、提交点与失败边界 |
|---|---|
| [解析](../../packages/engine/registry/src/assembly-resolve.ts) | 按组件 ID、版本与根定位定义，将装配路径映射为实例路径。版本不符、根冲突或未获准的夹具在这里拒绝 |
| [编译](../../packages/engine/compiler/src/assembly.ts) | `compileAssembly` 检查阶段、槽、时间窗、求解要求和引用，生成宿主页和计划。凭据关联本次编译结果，不能从 HTML、摘要或序列化副本恢复授权 |
| [挂载与准备](../../packages/engine/compiler/src/host-template.ts) | 每个实例有独立状态、根元素、资源与局部时钟。挂载可异步，准备完成后封存生产者并核对引用。未就绪或声明与实际绑定不符时停止 |
| [捕获](../../packages/engine/runtime/src/render-segments.ts) | `renderArtifact` 接收配对的产物、计划与捕获参数，组织整段、分段、分层或曝光。底层 [renderFrames](../../packages/engine/runtime/src/index.ts) 负责一次宿主取帧。进程退出、帧连续和内容正确分别核对 |
| [后期](../../packages/engine/postprocess/src/index.ts) | 调用方显式交给 `postprocess` 帧序列、帧率、音频、编码规格和目标。按绝对时间对齐采样与流，保留媒体探测结果 |
| [分析](../../packages/engine/validator/src/index.ts)与[检查](../../packages/engine/gates/src/index.ts) | 从实际输入、帧、媒体及运行记录形成证据。声明、准备、实际读取、像素可见和最终接纳各有判据，检查不改写源帧 |

## 模块与依赖

依赖可分为三类。`schema` 和 `det` 负责稳定数据与时钟。`authoring`、`game`、`raster` 和 `scene3d` 提供计算与绘制能力。其余包把这些能力接入具体工程和执行环境。浏览器场景仅通过宿主给当前实例的上下文接触后端，Node 调用方在各阶段之间显式传值。

`packages/engine/*` 是唯一工作区包根。下表与磁盘上的包双向核对；可调用入口以各 `package.json` 的 `exports` 与代码为准。标为 `internal` 的导出供引擎内部受控跨包调用，不是对外稳定 API。

| 包目录 | 适合修改的内容 |
|---|---|
| `packages/engine/schema` | 装配、清单、计划与结果规格；字段验证和错误形状 |
| `packages/engine/det` | 种子派生、随机序列、时间换算、缓动与数值约定 |
| `packages/engine/authoring` | 二维几何、绘制、字形、排版与作者侧计算 |
| `packages/engine/raster` | 受控像素、采样、调色板、网屏与 PNG |
| `packages/engine/scene3d` | 三维几何、空间查询、人物、环境、光照及装配求解。[路径追踪](../rendering/compositing.md#用路径追踪绘制物理场景)复用 `three-gpu-pathtracer` 0.0.28 的 WebGL 场景生成器、物理积分与降噪材质。编译器按需把它和 Three、`three-mesh-bvh` 打入同一份浏览器模块。[混合反射](../rendering/compositing.md#给光栅场景添加射线反射)用同一份 BVH 模块构建静态三角形索引并在光栅深度测试后查询反射射线 |
| `packages/engine/game` | 固定步仿真、规则、碰撞、轨迹、精灵及输入 |
| `packages/engine/registry` | 调用方的组件根、清单与实例解析；索引与时间归属 |
| `packages/engine/compiler` | 装配编译、资产闭包、页面、浏览器通道和渲染适配器 |
| `packages/engine/runtime` | 浏览器探测、就绪、帧与分段捕获、进度、恢复和只读运行查询 |
| `packages/engine/postprocess` | 合成、调色、音频混合、编码、媒体探测 |
| `packages/engine/validator` | 只读帧分析、颜色与连续性统计、问题归因 |
| `packages/engine/gates` | 检查调度、源证据、输入输出与交付证据判定 |

`runtime` 通过 `postprocess` 包根的媒体时钟和 `selectAudioWindow` 把工程绝对时刻换算成交付样本窗，核验分层合成、输入序列与媒体回执。离线射线复算按需加载 `scene3d` 的归档求交模块。调用方将选片请求交给后期，再把独立核验结论交给运行端。后期不反向读取捕获现场。

`compiler` 从 `det` 取得双向播放时钟，在无需 Three 的宿主中通过 `scene3d` 内部纯值模块准备运动。`scene3d` 复用 `raster` 的场插值和 `game` 的点数上限。`gates` 从 `runtime` 取得已发布记录，委托 `validator` 核对独立参照，交付与修订的签发记录通过 `schema` 内部入口供接纳方核对。

## 实例、结果与世界

| 标识 | 生命周期和使用者 |
|---|---|
| 组件 `id + version`、实例 `instancePath` | 同一组件可挂载多次。每次绑定用实际实例路径，实例活动窗为起始帧到排他结束帧 |
| `instancePath + objectId + resultName` | [结果类型](../../packages/engine/schema/src/results.ts)覆盖多个领域。[跨实例引用](../../packages/engine/compiler/src/bindings.ts)仅开放 `attachPoint/local` 和 `screenProjection/screen`。生产者发布，消费者先绑定后读取 |
| `world.id + object` | 每个共享对象有一个生产端，读取端按实例及键授权。`clip` 标识片段，`playbackId` 区分同一对象的多次播放。机位与播放次数不产生新的物理源 |
| `runId` 与实例、输出采样身份 | [运行档案](../../packages/engine/runtime/src/world-run.ts)记录该次实际采用的结果。查询显式选择运行，换输入重新编译、捕获，不能拿新场景解释旧记录 |

### 共享世界的读写顺序

1. [编译世界](../../packages/engine/compiler/src/world-definition.ts)将装配名称解析为实例地址，核对表面、源窗、播放段、读者交集和声音资产。`world` 与 [shotEffects](../../packages/engine/compiler/src/shot-effects.ts) 是编译选项，保留在调用方工程输入中。
2. [挂载](../../packages/engine/compiler/src/world-mount.ts)登记运动与读者，准备[世界轨迹](../../packages/engine/scene3d/src/motion/world-motion.ts)。表面可表示透过区域、移动支撑或有界水体。只有生产者改变接触事实，水滴、尾流与声音从对应事件派生。
3. [播放映射](../../packages/engine/compiler/src/world-timeline.ts)按输出时刻查源时间。每个读者消费已授权的样本数组。空档无样本，重叠播放分别保留身份。机位晚入场、重复绘制、乱序取帧都不推进源。
4. 宿主采用视图后提供投影与绘制回调。屏幕标注依赖实际主视图，镜面视图独立。可见性要有遮挡证据，只有视锥信息时保留 `unknown`。
5. 页面关闭后用 [queryWorld](../../packages/engine/runtime/src/world-query.ts) 查实际采样。静态射线记录、归档变形面可重算的新射线、[跨运行比较](../../packages/engine/runtime/src/world-comparison.ts)有不同输入要求，详见[共享世界](../guides/world.md)。

### 采用结果和数据依赖

例如滑块从左向右穿过水域，两个机位在不同时刻入场，右侧还有标注。

```mermaid
flowchart LR
  P["生产者的源轨迹"] --> T["源时刻的状态"]
  P --> C["进入和离开事件"]
  B["播放段与输出帧"] --> T
  B --> S["提示音安排"]
  C --> S
  C --> W["水滴和延后生效的尾流"]
  T --> L["左机位"]
  T --> R["右机位"]
  R --> Q["本视口投影"]
  Q --> D["标注读具名结果"]
```

这里有两条独立的依赖链。`world.read` 使两个机位读取同一世界样本，`resultRefs` 使标注依赖右机位实际发布的投影。只移动标注无需修改世界轨迹。修改轨迹需重新求接触、音频提示和投影。静态注册不能证明某一帧已经实际读取，须结合读记录与输出图像验证。

### 四种时间与边界

| 坐标 | 换算或约束 |
|---|---|
| 工程帧 `f`、工程秒 | 帧率由 `plan.fps` 决定，工程秒为 `f / fps`。镜头切点与播放输出区间采用半开窗，捕获的 `range.endFrame` 则包含末帧 |
| 实例局部帧与秒 | 减去本实例起始帧再换算。领域结果采样使用生产者的局部时间，不能用晚入场读者的起点 |
| 源秒与固定步 | 段 `[a,b)` 映射为 `s + (f-a) × rate / fps`，步率由源指定。停顿、倒放和重播的事件策略见[播放规则](../guides/world.md#编译共享数据) |
| 音频样本 | 按绝对时间计算相邻窗口共享的边界，再相减得到长度。交付片段可以从非零工程帧开始 |

例如输出秒窗 `[10,14)` 以半速从源 3 秒播放，到输出 12 秒时，刚开启的右机位局部时间为 0，世界读源 4 秒。倒放 `s = 5 - t` 把输出 `[0,1)` 映射为源 `(4,5]`，不能交换两端后仍按左闭右开选事件。

### 步内事件与对外提交

把触碰、规则生效、向下游发布分开。能改变轨迹的步内接合/释放必须在有效时刻切分状态，不能把生效时间回填到较早触碰；明确只能在下一步生效时，返回两个事实。以半开区间 `[begin,end)` 交付事件，处于边界的事件只归右段。连续穿越不能仅凭步首和步末的内外状态判断，窄区域可能在同一步内被穿过两次。事件身份来自生产者和源事件，不由输出帧数、相机数或采样次序决定。现有实现可从[连续穿越](../../packages/engine/scene3d/src/motion/continuous-crossing.ts)与[接触回放](../../packages/engine/scene3d/src/motion/contact-replay.ts)追踪，具体轨迹是否提供足够步内数据由领域决定。

### 可复算的时间对照

探针 `x(t)=-2+4t` 米穿过水区 `[-0.5,0.5]` 米，在源 0.375 秒进入、0.625 秒离开；若步长是 1/120 秒则为第 45、75 步边界。进入在 24 FPS 为第 9 帧、60 FPS 为第 22.5 帧；若 48 kHz 音频与源同起点，对应样本 18000，不是将 22.5 向上取整后得到的 18400。换成 `[0.01,0.02]` 米，两次穿越在 0.5025、0.505 秒，均处于同一步内。这个算例区分时间映射、连续求交与音频对齐，不代替车辆或水面的实际消费者验证。

## 计算与资源寿命

| 数据或计算 | 所有权与寿命 |
| --- | --- |
| 工程、组件、主题、资源声明 | 由调用方提供；编译端验证并展开计划，不替调用方创作题材或修正输入。 |
| 几何、字形、空间索引、采样表 | 准备阶段构建；保留相关版本，已完成的数据可供多个只读消费者复用。 |
| 状态、轨迹、接触与区间查询 | 状态生产者写入，读者使用已发布帧或覆盖请求时刻的轨迹；读取不得推进仿真。 |
| 候选解、近似、误差 | 由求解器返回明示结果；无可行解、证据不足和超预算不能用默认值伪装成有效结果。 |
| 颜色、深度、临时纹理与绘制历史 | 由宿主或适配器按挂载、目标与视图管理；不进入世界状态和可移植记录。 |

例如车轮、脚与相机都能复用求交算法和空间索引；支撑面选择和可见性判据不能合并。只有样本时刻、射线、候选集合、过滤规则与几何版本均一致，才可共享命中结果。

[调度实现](../../packages/engine/authoring/src/levels.ts)区分 L0 在挂载时构造一次、L1 先准备后同步查询、L2 在挂载准备阶段烘焙后按声明读取。L1 超预算应拒绝；L2 只可使用已准备表与其声明的采样/近似规则，读取时不触发新求解。普通标量计算、三角形插值、着色内运算不需要注册为全局调度节点。复杂约束的内部迭代属于单一求解任务；不能靠组件声明顺序消除跨任务的依赖环。

### 失效传播

下表是判断哪些计算受影响的设计依据。不同执行路径的实际缓存粒度和恢复能力各自受限，不能据此跳过编译凭据或运行核验。

| 改动 | 重算 | 应保留 |
| --- | --- | --- |
| 几何、输入、约束或求解精度 | 依赖该输入的索引、状态或事件 | 与其无关的结果和随机流 |
| 相机、画幅、裁切或反射 | 相应的投影、遮挡和视图资源 | 同一物理状态与接触身份 |
| 采样/播放安排 | 受影响的时间映射与视觉/音频采样 | 未改变的源事件与准备表 |
| 主题或曝光 | 实际使用这些参数的材质、合成和输出 | 独立的几何、状态和事件 |

只有世界接触的生产者可以改变接触事实；成像修改后若该身份变化，应按依赖泄漏排查。缓存持有者需明确版本跨度、淘汰和释放；命中不证明结果仍属于当前挂载。

## 领域求解与组合

`scene3d` 在组件挂载范围内生成参数网格与骨架，管理三维噪声、体积和粒子，并按[渲染图](../rendering/compositing.md#在一个组件内合成多个三维场景)编排同一视图的颜色、深度和阴影。组件定义造型、时序与资源限额。Three 负责网格、着色和绘制。`compiler` 的[采样适配器](../rendering/camera-sampling.md#空间采样与景深)在每个子视图内配对景深与遮蔽。`runtime` 复用曝光计算处理离线样本，客户端保留文件布局与编码选择。

| 领域 | 生产或负责 | 不负责 |
| --- | --- | --- |
| 二维绘制 | 布局、字形度量与轮廓、平面路径与覆盖 | 三维遮挡及相机；题材固定图形与版式 |
| 三维造型与空间 | 空间曲线与局部标架、几何、实际表面查询、锚点 | 选择有效运动、判定最终镜头遮挡 |
| 人物与骨骼动画 | 绑定、骨骼约束、合成姿态、掌心或支撑等附着结果 | 接触的物理真相、题材编排 |
| 运动与物理 | 状态、轨迹、约束、接触和释放事件 | 将输出帧率当作步进；自行决定布光、像素或声音 |
| 水体与自然效果 | 水面与场、风、降水、喷溅与湿润来源 | 根据已渲染像素倒推接触 |
| 摄影机与光照 | 候选机位、投影、遮挡证据、焦点、灯与曝光意图 | 给世界状态打补丁；在渲染器外重复写入相机 |
| 材质与视觉效果 | 表面解释、线性曝光消费、有序后端效果与合成 | 物理表面选择、世界接触与状态记录 |

| 需求 | 当前定位 |
| --- | --- |
| 二维路径、布局与字形 | [authoring/geometry](../../packages/engine/authoring/src/geometry)、[typography](../../packages/engine/authoring/src/typography)；覆盖及成像继续追到 [raster](../../packages/engine/raster/src) 与宿主适配器 |
| 空间结构、表面与命中 | [scene3d/geometry](../../packages/engine/scene3d/src/geometry)、[architecture](../../packages/engine/scene3d/src/architecture)、[scene-doc](../../packages/engine/scene3d/src/scene-doc.ts) |
| 角色、抓取和地面支撑 | [scene3d/character](../../packages/engine/scene3d/src/character) |
| 三维运动与 2D 交互 | [scene3d/motion](../../packages/engine/scene3d/src/motion)、[game](../../packages/engine/game/src) |
| 水、自然与照明 | [scene3d/environment](../../packages/engine/scene3d/src/environment)、[camera](../../packages/engine/scene3d/src/camera)、[lighting](../../packages/engine/scene3d/src/lighting) |
| 材质、视图提交和本地图层/像素 | [scene3d/materials](../../packages/engine/scene3d/src/materials)、[compiler/adapters](../../packages/engine/compiler/src/adapters) |

### 支撑、地形和运动

四边形顶点不决定唯一曲面。以三角网格承载地形时，对角线、有效三角形及变换决定射线交点；双线性高度场可能在同一位置采出不同高度。渲染和支撑要共用**被采用的表面**，不能一边显示三角面、另一边以隐藏高度公式提供物理支撑。[几何实现](../../packages/engine/scene3d/src/geometry)负责给出可审计候选面和命中；不同领域各自选择符合其约束的命中。

用被采用的几何和真实变换检验射线与支撑；坡、坑、桥面重叠时不能靠单一 Y 高度或网格包围盒。验证视觉表面与物理查询是否同源，同一时刻从不同视图仍得同一世界结果；独立变形、非法引用、无命中和重挂载分别有正反证据。

车辆有[固定步和帧读取](../../packages/engine/scene3d/src/motion/vehicle-clock.ts)、[检查点](../../packages/engine/runtime/src/vehicle-checkpoint.ts)和[续演](../../packages/engine/runtime/src/vehicle-continuation.ts)路径。固定步检查点只用于该车辆链路，不能据此推断逐轮着地或任意领域的续演能力。

### 人物动作怎样自由组合

用正交的关系表达动作：移动根、局部姿态、看向目标、手握约束、脚下支撑各有所有者。不能把「边走边看／边游边抓」逐条注册成固定动作。求解先声明约束和各自的范围，再裁定冲突；不满足残差或缺少实际绑定时报告原因。已可定位地形步态、视线、骨骼与单手道具交接，不由此保证任意骨架、多肢协作或完整的人物状态协议。

### 机位、布光与曝光

[环境求解](../../packages/engine/scene3d/src/environment/sky.ts)沿用同一太阳方位与周期场烘焙线性天空全景图。客户端决定环境图和方向灯如何分担直射光。[风化材质](../../packages/engine/scene3d/src/materials/weathered-surface.ts)按独立纹理频率、压痕与水膜生成标准物理贴图。两条渲染路径共享这些输入，客户端负责安排可被反射或透射看到的实体、玻璃和室内空间。

[路径追踪](../../packages/engine/scene3d/src/render/path-integrator.ts)在每次读取时清空颜色积分，按当前视图更新材质、灯光和环境。[几何复用](../../packages/engine/scene3d/src/render/path-geometry.ts)以实际属性、索引、实例变换和共享关系比对最近一次展开的静态网格，变形骨架重新构建加速结构。首表面深度与材质标记为[空间降噪](../../packages/engine/scene3d/src/render/path-denoise.ts)提供边缘约束。[渲染图](../../packages/engine/scene3d/src/render/graph.ts)在输出端处理可选的高光扩散与压缩，宿主统一完成曝光、色调映射与编码。资源开销、缓存失效和传递边界见[物理场景绘制](../rendering/compositing.md#用路径追踪绘制物理场景)。

- [布光求解](../../packages/engine/scene3d/src/lighting/studio.ts)与 [Three 绑定](../../packages/engine/compiler/src/adapters/studio-lighting.ts)分开；外部组件可通过宿主的可选 `studioLighting` 对已采用主体表明主光方向、距离范围和补/轮廓光相对强度。没有声明不改变默认画面；声明空范围、方向无法由实际坐标表达、主体或视图不受支持时拒绝，不能换固定灯位冒充求解。光源与目标由适配器创建和释放。
- [焦点切换](../../packages/engine/compiler/src/adapters/focus-switch.ts)已经在同挂载、同镜头内记录相邻且成功呈现主视图的焦点所有权变化。当前景深仍读当前采用的视图；此记录不是跨镜头、分段或可移植像素历史。

另一路是按时间编排的 [灯轨](../../packages/engine/compiler/src/shot-lamps.ts)。组件登记实例内目标，宿主按镜头区间应用 `studio`、`rim`、`sweep` 或 `shaft`。反射卡、实际光源与体积积分有不同成本和后端条件。具体限制见[物理材质和照明](../guides/render.md#物理材质和照明)。

曝光按相应视图与区域在线性空间应用。快门积分为不同时刻重新求值，遵守切点和预算。空间模糊不产生时间样本。透明图层、非线性处理与积分的顺序影响结果，须按[合成路径](../rendering/compositing.md)选择受支持的组合。

### 材质与本地图层

材料采样/边界与后端效果分开。水面反射改变的是视图与材质，不应改变接触身份。宿主可在 [Three](../../packages/engine/compiler/src/adapters/three-layer-effects.ts)、[Pixi](../../packages/engine/compiler/src/adapters/pixi-layer-effects.ts)、[原生矢量](../../packages/engine/compiler/src/adapters/vector-page.ts)和[光栅](../../packages/engine/compiler/src/adapters/raster-page.ts)对可归属输出施加有序空间效果；链顺序有意义，输入与效果缓冲属于本挂载。当前本机效果链执行裁切、模糊、辉光，具体源须满足各自后端要求；诊断层识别其他声明不等于已实现它们。四种入口并不承诺相同输入能力或可任意互换，不支持的源、读回或焦点/裁切组合要显式拒绝，不能对整画布伪造局部结果。空间效果和[挂载内样本记录](../../packages/engine/compiler/src/adapters/temporal.ts)不是像素历史引擎。通用快门历史、切镜或冷分段的历史重建、任意跨后端滤镜组合均不能据此记为实现。

## 分段、恢复与验收

| 需要恢复的内容 | 依据与限制 |
|---|---|
| 已捕获的帧 | [分段记录](../../packages/engine/runtime/src/segments.ts)核对计划、环境和文件，失效段重新捕获。恢复输出段不改变播放映射 |
| 运动或视觉历史 | 使用对应求解器的检查点或明确的预热策略。前一段末帧图片不能恢复速度、焦点所有权或 GPU 状态 |
| 世界取样和编辑 | 按运行编号读档，核对声明、实际读者、源输入和独立参照。可追溯的单槽修订有独立接纳与撤回条件 |
| 媒体与交付 | [交付核对](../../packages/engine/runtime/src/delivery.ts)区分选中的帧序列、音频样本窗与实际编码。自定义转码要保留自己的处理记录，不能复用原序列证据 |

### 如何检验通用性

区分三种复用：只换输入得到不同题材，证明现有能力可复用；增加外部组件设计但不改核心，证明可组合；需要扩展内核才能表达，说明能力原先有缺口。以两类独立输入作对照：同一运动用不同机位读出一致接触，同一装配路径改变对象与布局仍可构建。不能用复制样例、隐藏辅助层或样片专属补丁替代。

### 测试如何随能力演进

至少核对算法反例、实际生产者与消费者、错误及释放；属于成像的能力还要核对后端的可观察输出。样本要能区分「声明存在但未消费」「读取投影错绑」「缓存过期」「画面看起来像但来自另一条链」。设计对齐、代码质量与运行证据分别记录。代码支持与验收结论不可混用。

## 执行成本与工具链

当前的 CPU 求解与各绘制后端各有职责，不存在可以视为已交付的统一 CPU/GPU 并行求解器。引入新的执行方式之前，先确认可并行的是无共享写入的任务、局部批次、已准备样本或像素块；相邻状态步和有序图层不能任意并行。WebGL 绘制中已提交命令不代表 GPU 完成，也不代表 CPU 可读。连续场、碰撞、声音若要消费 GPU 数据，必须另行证明同步、恢复和资源成本。

优先比较已有工具链与成熟算法；引擎保留语义、单位/坐标变换、所有权、失效条件和错误通道。性能对照计入准备、传输、同步、回读和释放，分别给峰值内存与端到端耗时，不用单独 GPU 核函数计时替代。例：3840×2160 半精度 RGBA 单张约 63.28 MiB，两张颜色加 32 位深度约 158.20 MiB，未含对齐、驱动与传输副本。这是算例，不是预算或后端实测。

外部库提供格式、几何或设备能力，引擎负责时钟、身份、资源拥有权和失败语义。npm 依赖版本以 [锁文件](../../package-lock.json) 为准。

| 任务 | 采用的工具 | 边界 |
|---|---|---|
| 协议与构建 | TypeScript、Zod、esbuild | 验证结构并编译引擎和浏览器产物，不代替真实帧测量 |
| 页面、时间线与捕获 | DOM/CSS/SVG、GSAP、Chrome、HyperFrames、`@puppeteer/browsers` | 按平台定位锁定的浏览器。宿主由明确帧和源秒驱动，硬件捕获按 Windows D3D11、macOS Metal、Linux GL-EGL 核对实际日志 |
| 矢量与字形 | fontkit、polygon-clipping、lineclip、浏览器绘制 | [轮廓运算](../authoring/geometry.md)按引擎环方向交付，字形按各自的填充规则计量 |
| 形状与路径 | d3-polygon、d3-array、d3-contour | [形状准备](../authoring/shape-fields.md)复用单环度量、弧长二分和覆盖率等值线。孔归属、接缝切向、拟合误差和采样坐标由引擎负责 |
| 光斑与画面统计 | d3-polygon、lineclip、d3-array | [光斑](../../packages/engine/scene3d/src/lighting/daylight.ts)用投影凸包裁到接收面，三角形可见性另行核对。[画面分析](../../packages/engine/postprocess/src/pixel-metrics.ts)只将顺序统计交给选择算法，保留分位插值和时长加权规则 |
| 像素 | PixiJS、pixi-filters、`@thi.ng/rasterize`、`@thi.ng/pixel-dither`、pngjs | 复用栅格、纹理与编解码，只读取归属有效的原生输出 |
| 三维 | Three.js、WebGL、three-mesh-bvh、three-bvh-csg | 复用绘制和几何底座；空间绑定、接触、调度、相机和材质有独立引擎语义 |
| 媒体 | ffmpeg、ffprobe | 处理媒体文件并探测音视频流信息 |

### 升级时核对什么

分别检查依赖树、浏览器、后端和媒体工具。[捕获浏览器标识](../../packages/engine/runtime/src/chrome-lock.ts)用于核对捕获环境。带图形、帧数或音频时长要求的改动需要实际观测产物；版本一致或单一检查通过，都不能证明场景等价。

## 包以外的代码

- [契约工具](../../scripts/schema) 生成 JSON Schema 和引擎能力目录，核对文档字段与实现。[文档工具](../../scripts/docs) 检查导航、链接与表格。
- [测试](../../tests) 使用[辅助工具](../../tests/helpers)和[输入夹具](../../tests/fixtures)检查引擎。夹具中的组件定义仅供测试使用。
- `out/` 存放可重建的本地输出，不是另一份源码或文档。

[返回文档目录](../README.md)
