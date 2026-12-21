# 三维造型与空间：表面、结构与查询

| 项 | 内容 |
|---|---|
| 在本套文档中的位置 | 第 3 份，共 8 份。01 基座之后与世界身份任务并行 |
| 依赖 | 第 1 份的 B-C1 时钟与单位、B-C4 六类结果（经 `@framegantry/schema` 的 `results` 导入，A1）、B-C8 资源所有权 |
| 下游 | 04 足底与握点、05 接触与车辆、06 岸线与水面、07 净空与遮挡、08 地表混合 |
| 设计依据 | [领域设计](domain-solvers.md) · [开发总计划](engine-development.md) · [空间查询](engine-development.md#b-有边界的空间查询) |
| 本册状态 | 主线已有基础射线查询。以独立分支的同源地形与索引为候选，完成差量复验及消费方切换。 |

本册回答一个问题：作者说「要一座无钟厂房」「要一条铁路桥」「要一个带开孔的外壳」时，引擎里究竟哪一段代码把它变成可绘制的网格、可查询的表面和可附着的连接点。

排期上它紧跟 01，因为设计把表面与遮挡体放在最前面：运动域要在一张已经存在的面上求穿越（设计 §同一物理规律由谁计算 · L818–L819），摄影要按主体包围范围与地形净空取景（设计 §镜头与照明的通用场景 · L373），材质要按面标识和坡度叠加（设计 §表面与成像的通用场景 · L394）。这三件事在几何侧没有结果之前都无从计算。

## 怎么读这一册

### 三种标记

- 〔设计〕：语义由设计正本固定。引法为 `设计 §章节标题 · L起–L止`，行号对应当前这版 `domain-solvers.md`（1146 行）。
- 〔现状〕：仓库当前实读，给文件路径与符号。设计以 `393cb83` 为基线（L5），现状复核以 `263e0f9` 为准（L445），本册实读的 HEAD 是 `7aa9ac7`。它只说明「这个文件与这个函数存在」，能力成熟度仍按设计的现状判定。
- 〔待定〕：设计未写、开工必须裁定。编号 `T-03-n`，见[第七节](#七待定与未覆盖)，每条写清影响哪一步、谁定。

### 接口形状的口径

设计固定的是语义、写入方与失败口径，不固定标识符。本册给出的 TypeScript 形状是**落地提议**：名字可与实现对齐后调整，以下三项不可改。

1. 语义字段不能少：B-C4 的「最少数据」列就是清单（设计 §可复用的结果与唯一写入方 · L790–L795）。
2. 唯一写入方不能换人（设计 L790，逐行见 L794–L799）。
3. 未命中、拒绝与暂时缺席不能合并成同一个空值（设计 §声明、绑定与采样分别能证明什么 · L761）。

实现时若改了提议名，在该模块顶部注释里写明它对应本册的哪个 `G-` 编号。

### 开工前置

1. **01 的 M0–M2 已落地**：B-C1 时钟、B-C3 身份（实例路径、`nodeId`、对象 ID 三级）、B-C4 的形状（空间锚点、表面命中）。按 2026-12-14 已裁项 A1，这些形状已进 `schema` 的 `results` 契约，本册直接 `import type`，不在 `scene3d` 复制。本册依赖这三项由基座册的依赖表定下（基座册 §八「03 三维造型与空间」那一行），不另立口径。
2. **〔现状〕要重确认**：设计要求「复查时用 `git ls-files` 从当前版本重新枚举」（设计 §扫描口径与证据等级 · L423–L441）。本册每条〔现状〕都要在开工提交上重跑一次，不照抄本册的读数。
3. **B-C8 由本册逐条落**：挂载期建共享几何与必要状态表，采样期只更新变换（设计 §所有领域共用的最小约定 · L879）。本册在 D3、D5 各落一半。
4. **不新增包**：新目录跟随第一个真实消费者创建（设计 §目标目录 · L87）。本册列出的 `scene3d/src/{geometry,terrain,architecture}` 全部落在既有的 `scene3d` 包内。

## 一、范围与分界

### 属于本册

- **表面与遮挡体**：地形高度数据、网格、分块与表面查询（设计 L118、§空间与几何的通用场景 · L247、§三维地形的实现与验收 · L259–L262）。
- **局部坐标、扫掠、阵列、附着与合批**（设计 L117、§二 · L239）。
- **建筑与结构派生**：由柱网和跨度派生梁、桁架、楼层、屋面、楼梯、栏杆与立面（设计 L119、L239）。
- **室内与空间布局**：由围合边界、通道与占地范围求布置、净空与可放置面（设计 L250）。
- **机械装配的静态数据**：零件局部轴、枢轴与连接关系给出的装配变换与限位数据（设计 L252）。
- **产品与零件造型的入口**：模型描述解析与造型（设计 L113、L251）。
- **多层空间查询**：由显式网格与射线求有序交点、面标识与法线（设计 L254）。
- **大场景组织**：按范围分块、实例化、细节层级与查询引用（设计 L255）。

### 不属于本册

- 人物关节、姿态、足底落脚与握点求解（设计 §三 · L277–L283，归 04）。本册只交出支撑面、附着点与曲线。
- 轨迹插值、接触时刻、车辆动力学与机构驱动（设计 §四 · L309–L316，归 05）。本册交出可查询的面与装配数据，不决定何时命中、不驱动行程。
- 水面几何、岸线、波源与水深（设计 §五 · L351–L355，归 06）。本册只交出地形与有限边界。
- 取景、净空决策与遮挡判定（设计 §六 · L372–L374，归 07）。本册交出命中与包围范围，由摄影决定用哪个。
- 材质、纹理权重与地表混合（设计 §七 · L393–L395，归 08）。本册交出几何法线、坡度与面标识。
- 二维高程标注的标签布局（设计 §屏幕标注 · L223、§三维地形的实现与验收 · L262）：归 02 的 `authoring/geometry/labels.ts`；本册只交 `SurfaceHit` 的位置、高度与法线，不算标签位置。
- CSG 依赖升级或替换。设计已把 `three-bvh-csg` 列为已接入并绑定到宿主同一份 Three（设计 §当前技术栈在何处参与计算 · L493、§技术复用清单 · L508），本册只沿用现有适配器与降级语义。

### 与其它册的分界

| 交界 | 本册交出 | 对方负责 | 依据 |
|---|---|---|---|
| 支撑面 | `terrain/query` 的命中记录：面标识、世界点、法线或未命中 | 04 选支撑脚、05 选轮点、07 算净空；**选哪个面不归本册** | 设计 L795、L819、§按需求定位改动入口 · L175 |
| 栏杆与滑动目标 | 有方向的局部曲线 + 附着点 + 物体在该时刻的世界变换 | 04 把目标转到骨架空间并求腕姿与残差；05 决定穿越时刻 | 设计 §作者怎样组合一次交互 · L647、§领域怎样把意图展开为计算 · L665、L279 |
| 结构构件 | 梁、桁架、楼梯、栏杆的几何与连接点 | 05 的机构约束按装配轴与行程限制驱动（门轴、连杆、升降机）；04 不实现这些 | 设计 L252、§运动与约束的通用场景 · L313 |
| 机械装配 | 零件局部轴、枢轴、限位数据（静态） | 05 按驱动与行程求联动变换，反向驱动时不越过限位 | 设计 L252、L313 |
| 地形与水体 | 高度、坡度、有限边界与表面查询 | 06 用同一地形求有效水域、岸线与水深；本册不建水面 | 设计 §自然环境的通用场景 · L351、L259 |
| 地表外观 | 几何法线、坡度、面标识 | 08 决定纹理权重与映射方向；平滑着色法线只供外观 | 设计 L259、L394 |
| 植被与散布 | 稳定实例、根部锚点、排除区判定 | 06 的风场只改弯曲与漂移参数，不改根部锚点 | 设计 L253、§自然环境的通用场景 · L354 |
| 遮挡体与包围范围 | `WorldBounds`、`OccluderQuery`（G-8） | 07 决定取景、跟踪与阴影覆盖；不判可见性三态 | 设计 L415、§镜头与照明的通用场景 · L372–L378 |
| 到达时刻 | `RouteSample`、`RouteQuery`（G-9） | 05 用它排轨迹与车辆；本册不决定加减速 | 设计 §运动的通用场景 · L310 |
| 时间与随机 | 读 B-C1 的局部秒、按 B-C2 派生散布子流 | 01 定义语义；本册不新建游标或第二套时钟 | 设计 L875、L878、L992；01 §四 |

## 二、模块落点与职责

### 目标树里属于本册的路径

| 目标路径 | 现状 | 本册职责 | 依据 |
|---|---|---|---|
| `scene3d/src/geometry/` | 已有 intersections.ts，扩展其余职责 | 局部坐标、扫掠、阵列、合批 | 设计 L117 |
| `scene3d/src/terrain/` | 拟设，目录不存在 | 高度数据、网格、分块、表面查询 | 设计 L118 |
| `scene3d/src/architecture/` | 拟设，目录不存在 | 柱网、梁、楼梯、栏杆、附着面 | 设计 L119 |
| `scene3d/src/model-doc.ts` | 现有，755 行 | 模型描述解析与造型入口，保留 | 设计 L113 |
| `scene3d/src/scene-doc.ts` | 现有·待拆，1182 行 | 解析与构建入口保留；高度、索引、查面迁出 | 设计 L161 |
| `scene3d/src/{architecture,platform,staging,set-pieces,scenery}.ts` | 现有·待拆（486／112／133／82／195 行） | 按几何、结构、批处理拆分；题材常量迁回组件 | 设计 L162 |
| `scene3d/src/motion.ts` | 现有·待拆，168 行 | 本册只取 `beamPose`、`routeSamples` 两个函数（其余归 05、06） | 设计 L160 |

### geometry/ 的职责与落点

设计在 §二 用一句散文给出五项职责（路径扫掠、局部对齐、阵列、附着、批处理，L239），在拆分表与场景表里给出六个具名文件（`alignment.ts`、`route.ts`、`batching.ts`、`assembly.ts`、`scatter.ts`、`intersections.ts`，L160、L162、L252–L254）。扫掠、阵列、附着三项**没有具名文件**，见 T-03-1。

| 职责 | 设计给的落点 | 输入 → 输出 | 失败边界 | 依据 |
|---|---|---|---|---|
| 局部对齐与梁姿态 | `geometry/alignment.ts` | 两端点 + 截面 [宽, 高] + 参考轴 → 变换矩阵 | 零长度、零截面、参考轴与梁轴平行、镜像父级 | 设计 L160、L507 |
| 路径、弧长与断面铺设 | `geometry/route.ts` | 折点序列 + 间距 + 闭合标志 → 等弧长样本、折点保留 | 少于两点、间距非正、总长为零 | 设计 L160、L248、L665 |
| 扫掠 | 待定 T-03-1 | 路径 + 截面轮廓 + 步数 → 几何、长度、逐站局部帧 | 截面零面积、相邻点重复、步数非正 | 设计 L239 |
| 阵列 | 待定 T-03-1 | 源 + 放置矩阵或间距 → 实例 | 放置为空、非有限值 | 设计 L239、L240 |
| 附着点 | 待定 T-03-1 | 对象身份 + 局部连接点 + 朝向 → 指定时刻的世界点、法线、前向 | 同名点重复、附着成环、父级缺失 | 设计 L794、L647、L239 |
| 植被与散布 | `geometry/scatter.ts` | 地表 + 密度 + 间距 + 排除区 + 种子 → 稳定实例与根部锚点、被拒项 | 密度或间距非正、排除区冲突 | 设计 L253 |
| 合批 | `geometry/batching.ts` | 尚未挂载的局部网格数组 → 合批根 | 已挂载、透明、自定义回调、负行列式（保持独立，不报错） | 设计 L240、L255、L508 |
| 机械装配 | `geometry/assembly.ts` | 零件局部轴、枢轴、连接关系 → 装配变换与限位数据 | 轴线不重合、枢轴缺失 | 设计 L252 |
| 多层查询 | `geometry/intersections.ts` | 显式网格 + 射线 → 有序命中 | 空网格、零向量方向 | 设计 L254、L261 |
| BVH 适配 | `geometry/bvh.ts`（本册唯一 `three-mesh-bvh` 入口） | 静态网格 + 同一份索引 → 可查询的 BVH；查询面交给 `terrain/query.ts` 与 `intersections.ts` | 空网格、索引与绘制不一致、同摘要重复建树 | 设计 L240、L508 |

**BVH 的用途边界。** `three-mesh-bvh` 已定为**运行期依赖**（2026-12-14 裁定，见 §七），只在 `geometry/bvh.ts` 出现一次 import；它为**静态网格**建索引，服务 G-5 的有序命中与 G-8 的遮挡体查询。不接管绘制侧拾取（`acceleratedRaycast` 属 07 的取景与拾取面），不用于碰撞响应与行程（05），不进 CSG 与模型布尔（`model-doc` 现有适配器不动），也不替地形决定索引——索引仍以 `terrain/mesh` 交出的、与绘制一致的那一份为准（L819）。动态件不建 BVH，遮挡按 G-8 的显式盒走（L396 的口径）。

**分块归属的一处读法。** 设计 L118 说 `terrain/` 负责「高度数据、网格、分块、表面查询」，L255 又把「按范围分块、实例化并选择细节层级」放在 `geometry/batching.ts`。两条不是同一件事：本册读作**范围切分与载入次序归 batching，单块内的 field／mesh／query 归 terrain**，跨块接缝与查询引用的holder 是 batching。这是本册的读法，不是设计原文；若裁定相反，D5 与 D6 的落点互换，判据不变。

### terrain/ 的三个模块

| 模块 | 输入 | 输出 | 失败边界 | 依据 |
|---|---|---|---|---|
| `terrain/field.ts` | 尺寸、分段、高度尺度、种子 | 高度数组（一份）+ 摘要 | 非正尺寸或分段、非整数种子 | 设计 L161、L259 |
| `terrain/mesh.ts` | 同一份高度数组 + 尺寸 + 分段 | 顶点、索引（a-c-b、b-c-d）、几何法线 | 顶点数不等于 (段数+1)²、高度数组长度不符 | 设计 L161、L260 |
| `terrain/query.ts` | 该份高度数组与索引 + 局部射线或水平位置 | 有序命中（面标识、世界点、法线）或未命中；先判范围 | 越界、零向量、多层共点 | 设计 L247、L261、L819 |

设计对这份数据流有一句硬约束：**保留这条数据流**（L259）。现成的实现把这件事做成了可观测的——[scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 的 `heightFieldOf` 同时给出 `heights`（网格用的那份）与 `heightAt(x,z)`（物理侧该用的那个），[vendor-entry.ts](../../packages/engine/scene3d/src/vendor-entry.ts) 把它传给 [game-doc.ts](../../packages/engine/scene3d/src/game-doc.ts) 的烘焙。拆分只允许改变计算住在哪个文件，不允许出现第二份高度数组或第二次噪声采样。

### architecture/ 的两个模块

| 模块 | 由什么派生 | 输出 | 换场景时的验收 | 依据 |
|---|---|---|---|---|
| `architecture/structure.ts` | 柱网、跨度、层高、支点、剖面折点 | 梁、桁架、楼层、屋面、楼梯、栏杆、立面，以及连接点 | 改柱距与层高后梁端仍相接；镜像或旋转后支点仍相接 | 设计 L239、L249、L1000 |
| `architecture/layout.ts` | 围合边界、通道、占地范围 | 布置、净空、可放置面 | 换窄房间后越界家具可定位 | 设计 L250 |

结构模块的判据写在设计里：「连接点与可见结构共用局部变换，供人物和摄影查询」（L239）。这条决定了结构必须**同时**交出网格与连接点，不能只交网格再让消费者从网格上找位置——那等于让消费者自己猜对象。

### 三个造型入口怎么拆

| 入口 | 本册改什么 | 本册不改什么 | 依据 |
|---|---|---|---|
| `model-doc.ts` | 保留为造型入口；可调造型改由 `geometry/` 接收截面、轴线、阵列间距后产出几何或实例变换，再交给模型构建（L599） | 文档校验、几何摘要、布尔降级语义、token 只写名不写色值 | 设计 L113、L599 |
| `scenery.ts` | `sweep` 进 `geometry/`；`staticGroup` 的合批判据进 `geometry/batching.ts` | `surface`（材质纹理由 08 承接）；`crowd` 直接调了 `performers.groundCast`，属 04 | 设计 L162、L525 |
| `staging.ts` | `structure()` 的 `place`／`box`／`beam`／`rail`／`stairs` 保留为结构工厂，但 `beam` 的姿态从 `motion.ts` 迁入 `geometry/alignment.ts` | `spray`（06）、`polishedFloor`（08）；「静态件一次入组、活动件独立节点」的既有约定保留 | 设计 L162、L525 |

`staging.ts` 是三个入口里混得最厉害的一个：结构、喷溅、地板反射在一个工厂里（设计 L525 点名「静态构件、喷溅、地板反射混在一个工厂」）。拆分口径按设计给的三类归属——几何留在本册，运动与表面响应交出去，**但保留静态组和活动组的差别**（L525）。

## 三、核心契约

设计用 §可复用的结果与唯一写入方 的六行表（L790–L799）钉住结果归属，用 §技术复用清单 的两行（L507–L508）钉住「哪些东西直接复用 Three、哪些要自己生成」。本册把它们展开成九条几何侧契约。**跨册结果形状只有一份**：B-C4 的六类结果、B-C5 的 `DomainContact`、B-C7 的数据部分 `ResultRef` 已按 2026-12-14 已裁项 A1 进 `@framegantry/schema` 的 `results` 契约（`schema/src/results.ts` 与 `contracts/results.json`，随 `SCHEMA_VERSION`／`PLAN_VERSION` 0.4.0）。本册不声明这些形状、也不保留第二份：G-4／G-5／G-8／G-9 从 `@framegantry/schema` 导入数据形状，本地只留函数面（`attachWorldAt`、`SurfaceQuery`、`OccluderQuery`、`RouteQuery`）——A1 的原话是「只进数据形状，函数仍留 03／04／07」。导入的字段都是**冻结字段**：删字段、丢枚举取值、改类型要另走授权并升主版本。`Vec3`／`Quat` 是 `results` 里的只读元组，不是 `THREE.Vector3`／`Quaternion`；Three 的两个类只在与本册几何交互的边界处转换，不作为契约类型（设计 L507、L269）。

### 契约登记表

| 编号 | 契约 | 语义出处 | 唯一写入方 | 形态 |
|---|---|---|---|---|
| G-1 | 局部坐标系与变换所有权 | 设计 L236、L876、L507 | 父节点持有世界变换；本册只产出局部量 | 语义固定，形状提议 |
| G-2 | 扫掠与断面 | 设计 L239、L248、L665 | `geometry` 的扫掠与路径模块 | 语义固定，形状提议 |
| G-3 | 阵列、散布与合批 | 设计 L239、L240、L253、L255 | `geometry` 的阵列／散布／批处理模块 | 语义固定，形状提议 |
| G-4 | 附着点与连接点 | 设计 L794、L647、L239 | 几何或已求解的角色（B-C4 空间锚点） | `AttachPoint` 从 `schema` 导入（A1）；`attachWorldAt` 留 03 |
| G-5 | 表面命中与有序命中 | 设计 L795、L259、L261、L254、L819 | `terrain/query` 与 `geometry/intersections` | `SurfaceHit` 六字段从 `schema` 导入（A1）；`SurfaceQuery` 留 03 |
| G-6 | 静态准备与摘要 | 设计 L771、L878 | 构建该几何的模块 | 设计语义，形状提议 |
| G-7 | 退化与拒绝 | 设计 L241 | 抛出方 | 设计语义；码表待 01 的 D4 裁定，未裁前只要求有码、带指针、可区分 |
| G-8 | 包围范围与遮挡体 | 设计 L236、L415、L240 | `geometry/intersections` 与实体构造 | `WorldBounds` 从 `schema` 导入（A1）；`OccluderQuery` 留 03 |
| G-9 | 路径到达时刻 | 设计 L310、L665 | `geometry/route.ts` | `RouteSample` 从 `schema` 导入（A1）；`RouteQuery` 留 03 |

**跨实例范围。** 现有绑定只允许显式锚点与屏幕投影。G-4 经 `ResultRef` 提供锚点，其余几何、索引与命中留在实例内。屏幕投影由 07 在宿主锁定机位后产生。

### G-1 局部坐标系与变换所有权

**语义**（设计 L236、L876、L507）：

- 作者输入是尺寸、局部轴、路径、截面、重复和连接关系（L236）——不是矩阵，也不是世界坐标。
- 三维以米、Y 向上约定世界空间；各领域声明局部原点、轴、输入单位和变换所有者（L876）。
- 直接复用 Three 的 `Vector3`、`Matrix4`、`Quaternion`、`Box3`、`Plane`；保留 `beamPose` 的平行退化处理与截面约定（L507）。
- 平行参考轴、零长度、父级缩放、镜像和负行列式分别测试（L507）。
- 禁止给所有数学类型再包一层同构对象（L507）。

**落地提议**：

```ts
// 提议名。设计固定的是「局部原点、轴、单位与变换所有者」四项语义（L876）。
export interface LocalAxes {
  origin: Vec3
  x: Vec3 // 单位向量
  y: Vec3
  z: Vec3
}
export function axesOf(matrix: unknown): LocalAxes // 右手系；det < 0 时由 isMirrored 单独暴露，不在 axesOf 里偷偷取反
export function isMirrored(matrix: unknown): boolean // det < 0：镜像父节点
```

**现状锚点**：

- [staging.ts](../../packages/engine/scene3d/src/staging.ts) 的 `beam` 调 [motion.ts](../../packages/engine/scene3d/src/geometry/alignment.ts) 的 `beamPose(T, from, to, section, reference)` 直接产出 `Matrix4`，参考轴缺省 `[0,0,1]`，轴平行时换备选轴（`abs(y.x) < 0.8` 分支）。
- [model-doc.ts](../../packages/engine/scene3d/src/model-doc.ts) 的 `applyTransform` 接受欧拉角 `rotation` 与 `scale`，位置按 `unitScale` 缩放。
- [scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 的地形顶点是**按数组手写**的，注释写明不用 `PlaneGeometry` 加 `rotateX` 是因为后者的 `cos(-π/2)=6.12e-17` 会给 y 叠约 1e-16 的误差，顶点就不再逐位等于高度数组。这是现状里已有的「变换不得改写权威数据」约束，本册沿用。

**禁止**：为 `Vec3`／`Mat4` 造平行类型；把作者输入改成矩阵；在镜像父节点下用取反代替 det 判据。

### G-2 扫掠与断面

**语义**（设计 L239、L248、L665）：

- 用 Three 的向量、矩阵、曲线和几何体解方向与截面（L239）。
- 线性工程要沿中心线求截面、坡度、转弯连接及边缘；急弯、反向、跨块时无扭转或断缝（L248）。
- 弧长是**可承诺的量**：按弧长找到局部曲线中点；非均匀缩放下局部弧长与世界弧长可能不同，要求世界匀速时按变换后的长度求值，不能把两种承诺混用（L665）。

**落地提议**：

```ts
export interface SweepSpec {
  path: Vec3[]                // 至少两点，相邻点不得重复
  profile: [number, number][] // 闭合截面，至少三点
  steps: number
  closed?: boolean
}
export interface SweepResult {
  geometry: unknown
  length: number      // 沿路径的弧长（局部空间）
  frames: LocalAxes[] // 逐站局部帧，供附着点复用
}
export function sweepProfile(spec: SweepSpec): SweepResult
// 实现细节：等弧长取点，供扫描与立柱间距在模块内部使用。
// 批量排布留在模块内，G-9 的 CurveQuery 复用同一弧长表。
export function samplesByArcLength(path: Vec3[], spacing: number, closed?: boolean): Vec3[]
```

**与 G-9 的分工**：本节只管「几何与弧长」，`at(seconds)`／`arrivalAt(arcLength)` 这两个带时刻的查询归 G-9，落点同是 `geometry/route.ts`。一个文件、两个职责：几何侧不读速度计划，时间侧不重算曲线。

**现状锚点**：[scenery.ts](../../packages/engine/scene3d/src/geometry/route.ts) 的 `sweep(path, outline, steps)` 用 `Shape` + `ExtrudeGeometry({ steps, extrudePath: CatmullRomCurve3 })`，注释写明「Three 在连续路径上平行运输截面，避免逐段独立选轴时翻转」；错误码 `E_SWEEP_INPUT`（少于两点、步数非正、相邻点全等）与 `E_SWEEP_SECTION`（截面面积为 0）。[motion.ts](../../packages/engine/scene3d/src/geometry/route.ts) 的 `routeSamples` 按总弧长均分，闭环接头只返回一次。

**禁止**：逐段独立选轴后在结果里修补；用折线弦长代替曲线弧长后宣称等距；把世界弧长与局部弧长的换算藏在调用方。

### G-3 阵列、散布与合批

**语义**（设计 L239、L240、L253、L255）：

- 阵列与批处理归 `geometry`（L239）。
- 按静态、可动、透明和可重复构件选择合批、实例化与裁剪（L240）。
- 植被与散布：按地表、密度、间距与排除区生成**稳定实例和根部锚点**；换分块加载次序时边界无双份实例，树不长在路上（L253）。
- 大场景：按范围分块、实例化并选择细节层级，保留查询引用；镜头穿越分界时检查裂缝、跳变与资源回收（L255）。

**落地提议**：

```ts
export interface Placement { position: Vec3; rotation?: Vec3; scale?: Vec3 }
export function arrayOf(source: unknown, placements: Placement[]): unknown // InstancedMesh 或等价
export interface ScatterSpec {
  surface: unknown                       // G-5 的查询入口，不是一份高度数组
  density: number
  spacing: number
  exclude: { id: string; bounds: unknown }[]
  seed: number                           // B-C2：只在实例内派生，不推进运动游标
}
export function scatterOn(spec: ScatterSpec): {
  matrices: unknown[]
  roots: Vec3[]                          // 根部锚点：风场只改弯曲，不改这里
  rejected: { index: number; reason: string }[]
}
export function batchStatic(meshes: unknown[]): unknown
```

**现状锚点**：[model-doc.ts](../../packages/engine/scene3d/src/model-doc.ts) 的 `instance` 节点（`source`／`count`／`transforms`，且 `count` 必须等于 `transforms.length`）；[set-pieces.ts](../../packages/engine/scene3d/src/set-pieces.ts) 的 `repeat { count, step }`；[scenery.ts](../../packages/engine/scene3d/src/geometry/batching.ts) 的 `staticGroup` 已实现一整套**保持独立**的判据（透明、`transmission > 0`、shader 材质、`onBeforeCompile`／四个渲染与阴影回调被改写、实例化或已合批、有子节点、不可见、材质数组、`drawRange` 被截断、负行列式、形变属性、自定义深度材质），并按材质 uuid 加九项状态分组合批；[staging.ts](../../packages/engine/scene3d/src/staging.ts) 的 `spray` 用 `InstancedMesh` 并把 `frustumCulled` 关掉。

**禁止**：把散布的随机来源接到运动游标（设计 §所有领域共用的最小约定 · L878 与 §改造方法与交付条件 · L992 都点名这条）；为了少几个 draw call 合并透明对象；用「资源数组为空」代替「未创建」（B-C8 的断言口径）。

### G-4 附着点与连接点

**语义**（设计 L794、L647、L239；形状由 01 的 B-C4 定）：

- 空间锚点由几何或已求解的角色提供：对象身份、局部连接点、朝向，以及**对应时刻**的世界变换；明确点、方向与法线的变换差异；附着层级禁止循环（L794）。
- 栏杆一类构件输出「一条有方向的局部曲线及其随时间变化的物体变换」（L647）。
- 连接点与可见结构共用局部变换，供人物和摄影查询（L239）。

**落地提议**（数据形状从 `schema` 导入，函数留 03；与 01 §四 B-C4 的 `attachWorldAt` 逐字一致）：

```ts
// 形状来自冻结契约（A1）：import type { AttachPoint, Quat, Vec3 } from '@framegantry/schema'
export function attachWorldAt(
  point: AttachPoint,
  transformAt: (seconds: number) => ReadonlyArray<number>, // 同秒完整世界仿射矩阵，列主序 16 项
  seconds: number
): { position: Vec3; normal: Vec3; forward: Vec3 }
```

03 合成父链和对象的同秒矩阵。点用齐次分量 1，前向用线性部分再投影到切平面，法线用线性部分的逆转置，方向均归一化。镜像按行列式符号校正切线系手性，几何绕序与外法线同步。拒绝非仿射、奇异矩阵或退化方向。用非均匀缩放、反射与平移的解析值验算，禁止只传旋转和平移。

`AttachPoint` 不在本册声明：A1 之后只有 `schema/src/results.ts` 一份，本册 `import type` 取用。`Quat` 同在那里，是只读元组；三个返回的 `Vec3` 也是元组，需要交给 Three 时在边界处转成 `Quaternion`／`Vector3`。函数签名留 03（A1 明确函数不进冻结面）。04 与 07 按同一形状消费，本册不另出签名。

**现状锚点**：[staging.ts](../../packages/engine/scene3d/src/staging.ts) 的 `rail(path, height, spacing, width, material, closed)` 只产出立柱与扶手的网格，**不交出任一握点或曲线**；[platform.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/walkway-preset.ts) 把栏杆写死在 `point(a, y, -width * 0.46)`（负侧、固定高度 1、间距 1.15）。所以「栏杆握点」今天只能由消费者从几何上反推——正是设计 L647 要消掉的做法。

**禁止**：从网格反查附着点；用一个附着点驱动整只手或整台相机；循环附着；同名 `pointId` 在同一实例内重复时不报错。

### G-5 表面命中与有序命中

**语义**（设计 L795、L261、L254、L819；形状由 01 的 B-C4 定）：

- 地形或几何返回**面标识、世界位置、法线或未命中**；车辆、足底与镜头依据各自的射线选择支撑面；**未命中不能退回高度零**（L795）。
- 有限地表求交先判范围，未命中不能当作零高度或延伸出来的平台；对桥面、桥下道路与洞顶这类同一位置的多层表面，沿指定方向返回有序命中，**由调用者根据起点和支撑条件选面**；测试负坐标、父级旋转、非均匀缩放与跨块接缝（L261）。
- 从显式网格与射线求有序交点、面标识和法线；同一水平位置要能区分桥面与桥下地面（L254）。
- 同一命中给**两条法线**且不得互替：`worldNormal` 是几何法线，接触、支撑、坡度都用它；`worldNormalSmooth` 只供外观，08 的跨块对齐（X6）用它。依据是 L259 的原话「坡面接触用几何法线，平滑着色法线仅供外观」。合成一条线会同时坏两边：08 拿接触法线做贴图混合会在棱边出现硬折，车辆与足底拿平滑法线算坡道会得到不存在的斜面。
- `terrain/query` 依据**与可见面一致的索引**和空间变换求命中（L819）——这是本册对查询实现最硬的一条：查询用的三角形必须就是画出来的那两个三角形。
- 接触查询按实际索引选面并做重心插值（L260）。

**落地提议**：

```ts
// 形状来自冻结契约（A1）：import type { SurfaceHit, Vec3 } from '@framegantry/schema'
export interface SurfaceQuery {          // 函数面留 03（A1：只冻结数据形状）
  ray(origin: Vec3, direction: Vec3, opts?: { maxDistance?: number }): SurfaceHit[]
  supportUnder(x: number, z: number): SurfaceHit | null // 仅单层，桥上桥下由调用方从轮点、脚或镜头真实高度发限长 ray
  closestOn(surfaceId: string, worldPoint: Vec3): SurfaceHit | null
  worldMatrix(surfaceId: string): ReadonlyArray<number> // 当前采样，列主序 16 项
}
```


03 按实例与源秒提供 SurfaceQuery。worldMatrix 返回命中面从局部到世界的完整同秒变换，与绘制用矩阵同源。绑定缺失、非仿射或奇异时明确失败。刚性移动支撑用面内点锁定，变形网格须另有材料点跟踪能力才可宣称支持。
`SurfaceHit` 的六字段（`surfaceId`／`faceId`／`worldPoint`／`worldNormal`／`worldNormalSmooth`／`distance`）在导入里，本册不复制字段表、也不给别名（没有 `point`／`normal` 这类同义字段）：`faceId` 是与绘制 index 对齐的三角形序号，`distance` 兼作多层命中排序键。**07 的边界 B-3 就按这两件调用**——`SurfaceQuery`（`ray`／`supportUnder`）加 `results.SurfaceHit`；缺任一项时 07 只能报 `unknown`，本册因此不能把 `SurfaceQuery` 换名或把命中压成三元组。

加速结构不进入契约：BVH 的落点是 §二 的 `geometry/bvh.ts`，G-5 只声明「查询结果必须与可见面同索引」（L819），换加速结构不改形状。

**现状锚点**：[scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 的 `heightAt` 是四角**双线性**插值，越界位置被夹到边缘（`Math.min(Math.max(...),1)`）；网格按 a-c-b、b-c-d 两个三角形绘制。设计 L260 给了按公式推导的反例：四角高度 0、0、0、1 米的单元，中心落在 b-c 边上，三角面高度为 0，双线性结果为 0.25 米。这两个数不相等，就是「查询不是表面」的证据。

现状里也只有**一条平滑法线**：地形几何走的是 `computeVertexNormals()`，得到的是顶点平均法线，没有面法线可用。查询要交几何法线就得按三角形索引自己算——把 `computeVertexNormals()` 的结果当接触法线，正是两条法线互替的最常见写法。

另一个现状点：[game-doc.ts](../../packages/engine/scene3d/src/game-doc.ts) 的 `bakeGame` 里写着 `const ground = opts.heightAt ?? (() => 0)`——缺高度函数时静默按 0 处理，正是 L795 与 L189 禁止的「退回高度零」。它的删除与 05 的车辆迁移同批（见 §四 的切换纪律），本册不改它。

**禁止**：用双线性结果回答接触或支撑；**用 `worldNormalSmooth` 回答接触、支撑或坡度**（两条法线不得互替，L259）；把未命中写成 0 或上一帧的值；把「视锥内外」当遮挡（设计 §一次采样如何穿过宿主 · L785 明确仅能判断视锥内外时不得声称已判定遮挡）。

**最近点查询（L240）。** 绑定同秒网格后，按包围盒距离下界筛候选，在世界空间比较到三角形内部、边、顶点的距离，等距按稳定面序号裁决。空面返回 null，缺必需对象在绑定时报错。**可见性**：`Visibility` 与 `ScreenProjection` 已随 A1 进 `schema` 的 `results`（三态由 07 生产），本册不声明、不生产：只交遮挡体集合与距离（G-8），不判 `visible`／`occluded`／`unknown`，也不另立第二套。

### G-6 静态准备与摘要

**语义**（设计 L771、L878）：

- 求解等级 0（静态准备，设计 L771）在挂载时构建一次局部几何或固定布局，消费者复用；只在影响该结果的输入或资源改变时重建。
- 判据是四条：重取帧不重建、只换相机不重建、改变截面后新实例得到新轮廓、**拒绝把依赖采样时刻的最终位姿当成静态值**（L771）。
- 缓存键必须覆盖种子、输入、单位、步长、资产与求解版本（L878）。

**落地提议**：

```ts
export interface StaticPrepared {
  objectId: string
  signature: string   // 复用 geometryDigest（模型）与地形 digest（高度数组字节）
  root: unknown
  dispose(): void     // B-C8：创建者释放
}
export function prepareStatic(input: unknown, clock: DomainClock): StaticPrepared
```

**现状锚点**：[digest.ts](../../packages/engine/scene3d/src/digest.ts) 的 `geometryDigest` 对对象树取稳定摘要（模型两次构造必须相等）；`heightFieldOf` 对高度数组字节取 FNV 摘要。两者都不含帧号，符合 L771 的「静态」定义。

**禁止**：把最终的逐帧位姿写进 `signature`；用重取帧的结果相等当作「静态成立」的证明（那只证明可复现，设计 §扫描口径与证据等级 · L441 明确同帧重取一致不能证明正确性）。

### G-7 退化与拒绝

**语义**（设计 L241；分层依据是 01 的 B-C7）：零长度梁与退化截面要有**可定位的失败结果**（L241）。报错落在哪一层由 01 的 B-C7 三段决定——编译期只判能静态确定的引用与类型；绑定后才确定的问题在挂载期、首次绘制前失败并释放已分配资源（基座册 §四 B-C7，依据设计 §声明、绑定与采样分别能证明什么 · L757–L759）。设计 L193 讲的是新增公开能力要核对包导出、打包、注入、清单与手册，**不是**编译期／挂载期的分层依据：本册此前把 L193 当分层出处，属错引，已改。

现有实现已经有一批具名码，本册迁移时把它们收成一套，不改语义：

| 现状码 | 触发 | 现状位置 |
|---|---|---|
| `E_BEAM_LENGTH` | 两端点重合 | [motion.ts](../../packages/engine/scene3d/src/geometry/alignment.ts) `beamPose` |
| `E_BEAM_SECTION` | 截面非正或含非有限值 | 同上 |
| `E_SWEEP_INPUT` | 路径少于两点、步数非正、相邻点全等 | [scenery.ts](../../packages/engine/scene3d/src/geometry/route.ts) `sweep` |
| `E_SWEEP_SECTION` | 截面面积为 0 | 同上 |
| `E_RAIL_HEIGHT` | 栏杆高度非正 | [staging.ts](../../packages/engine/scene3d/src/staging.ts) `rail` |
| `E_STAIRS` | 台阶数为非正整数、坡长为零、宽度非正 | 同上 `stairs` |
| `E_PLATFORM` | 平台尺寸非正、台面低于基线 | [platform.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/walkway-preset.ts) `platform` |
| `E_CHUTE` | 滑道终点不低于起点或 Z 不增 | 同上 |
| `E_HALL_DIMENSIONS` | 跨度、侧廊、净高、开间越界 | [architecture.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/venue-preset.ts) `hall` |
| `E_MODEL_*` | 模型描述的结构错误（带 pointer） | [model-doc.ts](../../packages/engine/scene3d/src/model-doc.ts) |

要求：迁移后每个错误都要带**输入指针**（`/nodes/beam-3` 这种），并复用 [model-doc.ts](../../packages/engine/scene3d/src/model-doc.ts) 的 `ModelDocError`（`code + pointer`）形态，不裸抛 `new Error("E_X")`。码的拼写与编号按 01 的 D4（`E_DOMAIN_<域>_<情形>`）裁定；**D4 未裁前，本册只要求三件事——有码、带输入指针、四类退化彼此可区分，不固定拼写**。这样 D1 不必等 D4 就能开工，也让「码表未裁定」不会把一个可开工步骤卡住。

**禁止**：把退化静默降级成「用最小尺寸顶替」；把三类问题（参数非法、几何退化、未命中）用同一个错误表达。

### G-8 包围范围与遮挡体

**语义**（设计 L236、L415、L240）：引擎要交出「可绘制网格及相应的支撑面、附着点、**包围范围**和查询数据」（L236）；装配与挂载时机里，三维造型要「提供站台面、栏杆握点、标牌局部轴和**遮挡体**」（L415）；扩展能力要求「先用包围盒和射线回答可见性与最近点问题」（L240）。

**形状**（数据形状从 `schema` 导入、函数面留 03；与 01 §四 B-C4 逐字段一致，本册不加字段）：

```ts
// 数据形状来自冻结契约（A1）：import type { Vec3, WorldBounds } from '@framegantry/schema'
export interface OccluderQuery {         // 函数面留 03
  blockersOf(seconds: number, from: Vec3, to: Vec3): Array<{ objectId: string; distance: number }>
}
```

- **产出 03**：`geometry/intersections.ts`（变换与射线），实体自身的包围盒由 `scene-doc` 的实体构造给出。
- **消费 07**：取景、跟踪与阴影覆盖（设计 §镜头与照明的通用场景 · L372–L378）。
- **同帧语义是本条最容易做错的地方**：`seconds` 与查询时刻一致，07 不能拿上一帧的盒子补这一帧；跨帧插值属于 07 的取景策略，不属于本查询。
- **只交「谁挡着、多远」**：不判三态可见性（07 的 `Visibility`，已随 A1 在 `results` 里），也不返回被挡比例之类需要像素的结论。
- **与 07 的 B-3 对上**：07 的净空与遮挡调用读 `SurfaceQuery`（`ray`／`supportUnder`）与 `results.SurfaceHit`，遮挡用本条的 `WorldBounds` 与 `OccluderQuery`；缺任一件 07 只能报 `unknown`。本册因此不把这两条压成内联三元组，也不给 `point`／`normal` 之类别名。

**现状锚点**：[scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 的实体带 `physics.collider`（box 的尺寸、sphere 的半径），构造结果里**没有对外暴露世界包围盒**；[model-doc.ts](../../packages/engine/scene3d/src/model-doc.ts) 的头注释写明「三维线网／体积／遮挡的引擎侧附件由 compiler 的盒体适配器绘制；介质与遮挡只认显式世界盒」——即遮挡今天靠显式盒而不是从网格推。本册沿用这条口径：盒子由声明或几何包围得到，不从像素或深度反推。

**禁止**：用视锥判定代替遮挡；用上一帧的盒子；把 `WorldBounds` 当成 `Box3` 的别名导出（`Box3` 是可变的，本形状是不可跨帧读的快照）。

### G-9 路径到达时刻

**语义**（设计 L310、L665）：从路程、曲线与**速度计划**求位置、切向与**到达时刻**；非均匀控制点下核对等时路程（L310）。弧长是局部空间量，世界弧长要按变换后的长度求值，两种承诺不能混用（L665）。

**形状**（01 §四 B-C4；产出 03，消费 05）：

```ts
// 数据形状来自冻结契约（A1）：import type { RouteSample, Vec3 } from '@framegantry/schema'
export interface CurveQuery { // 已绑定指定对象和有向曲线
  sampleAt(fraction: number, seconds: number, metric: 'local' | 'world'): {
    worldPoint: Vec3
    worldTangent: Vec3
  }
}
export interface RouteQuery {            // 函数面留 03
  at(seconds: number): RouteSample
  arrivalAt(arcLength: number): number | null
}
```

- **产出 03**：`geometry/route.ts`；**消费 05**（轨迹与车辆）。册属争议按 05 册的边界裁定，**形状不因归属而变**（01 对齐表的原话）。
- 输入是「曲线 + 速度计划」（分段匀速或给定的 v(t)），计划由装配或 05 提供；route 只做积分与查询，不替 05 决定加减速，也不读事件或主题。
- CurveQuery 按 [0,1] 弧长比例和源秒取世界点与单位切线。局部度量先采样后变换，世界度量按同秒变换后的长度定位。不可逆变换、零总长或未定义切线报来源。04 握持和 07 导轨共用此实现。
- RouteQuery 由速度计划积分得到局部弧长（米），再交同一曲线采样。arrivalAt 返回计划内首次到达秒，未达返回 null，只有严格递增计划要求互逆。停留取首次到达，反向和绕圈按有向分段分别绑定，不能用单个反查值恢复整个计划。
- 与 G-2 同文件不同职责：`sweepProfile`／`samplesByArcLength` 不读速度计划，`RouteQuery` 不重算曲线。

**禁止**：调用方自己积分求到达时刻（那就是第二套实现）；把局部弧长与世界弧长混用；在 `at` 里按帧号取整后再插值（帧号从时钟派生，B-C1）。

## 四、与现有实现的替换

### 逐文件处置

设计给了逐文件的拆分对照（§现有代码怎样拆 · L154–L168）与过拟合诊断（§代码去向与过拟合风险 · L516–L532）。本册负责其中几何与结构的部分；同一份对照表里归 02／04／05／06／07／08 与编排层的行，逐行写下归属册与本册的判定（删／保留／只改调用点），避免同一段实现被两册各写一遍，也避免某一册被整行漏掉——上一版只覆盖八个文件、把 L163–L168 用一句「归 04／05／06／08」带过且漏了 07，本版补全。

| 现有入口 | 目标模块 | 处置 | 同批必须改的调用点 | 依据 |
|---|---|---|---|---|
| `motion.ts` 的 `beamPose` | `geometry/alignment.ts` | 迁出；**本册只取这一个函数** | `staging.ts` 的 `beam`、`vendor-entry.ts` 的 `kit.beamPose` | 设计 L160 |
| `motion.ts` 的 `routeSamples` | `geometry/route.ts` | 迁出；本册只取这一个函数 | `staging.ts` 的 `rail`、`vendor-entry.ts` 的 `kit.routeSamples` | 设计 L160 |
| `scene-doc.ts` 的 `heightFieldOf`／`buildTerrain` | `terrain/{field,mesh,query}.ts` | 拆分；**保留解析与构建入口**；先切换 `buildScene` 与游戏烘焙，再去除内联高度插值和重复建网 | `vendor-entry.ts` 的 `heightAt` 转发、`scene-doc.ts` 自身的 `heightAt(doc,x,z)` | 设计 L161 |
| `architecture.ts` 的 `hall`、`profile`、`pendant`、`clockX` | `architecture/structure.ts` | 抽柱网、跨距、分段剖面、桁架、立面分格、层级与锚点；钟、端墙、看台、吊灯关系迁到组件配置 | 无仓内组件调用 `hall`（只在 [architecture.test.ts](../../tests/unit/scene3d/architecture.test.ts) 与 `direction.ts` 的 `Shot.hall` 路径上） | 设计 L162、L523 |
| `platform.ts` 的 `platform`／`rails`／`chute` | `architecture/structure.ts` + `geometry/route.ts` | 用局部坐标、边标识、路径与附着点定义走道与坡道；删掉「自动选长边、栏杆固定负侧、滑道终点要求 Z 增大」三条 | `direction.ts` 的 `Shot.platforms` | 设计 L162、L524 |
| `staging.ts` 的 `structure()` | `geometry/batching.ts` + `geometry/alignment.ts` + `architecture/*` | 保留工厂，但把合批、梁姿态、楼梯与栏杆分出去 | `vendor-entry.ts` 的 `kit`、`set-pieces.ts`、`platform.ts`、`architecture.ts` 都取 `kit.structure()` | 设计 L162、L525 |
| `set-pieces.ts` 的 `setPieces` | `geometry/batching.ts` + 组件预设 | 保留静态组与活动组的差别；`spin` 以每帧角度表达的口径归 05 的时钟 | `direction.ts` 的 `Shot.pieces` | 设计 L162、L525 |
| `scenery.ts` 的 `sweep`／`staticGroup` | `geometry/` 扫掠与 `geometry/batching.ts` | 迁出；`surface` 归 08、`crowd` 归 04 | `vendor-entry.ts` 的 `kit`（`scenery.staticGroup` 被 `createStaging` 当 `batch` 参数用） | 设计 L162、L525 |
| `model-doc.ts` | 保留（本册不拆） | 造型入口不动；**同提交删除 `tool`／`params`**（2026-12-14 已定）：schema 两字段与头注释、`validateModelDoc` 的成对校验与 `E_MODEL_TOOL`／`E_MODEL_TOOL_UNKNOWN`／`E_MODEL_TOOL_PARAMS`、`BuildOptions.toolNames`、`authoring` 的 `toolNames` 暴露、`host-template` 的注入、对应用例与 schema 生成物；不保留「字段留着但忽略」的读法 | `tests/unit/scene3d/model-doc-variants.test.ts`、`tests/unit/authoring/catalog.test.ts` 的 UT-AUTHORING-049、`npm run gen:schema` | 设计 L113、L599 |
| `performers.ts` | 归 04：`character/{rig,locomotion,grip,pose,crowd}.ts` | **本册不改**。唯一物理接触点是 `scenery.crowd` 直接调 `performers.groundCast`（现状 import）：`crowd` 迁到 04 后本册删掉这条 import，`scenery` 只留 `sweep`／`staticGroup` | `scenery.ts` 的 `crowd` 字段、`vendor-entry` 的 `kit.crowd` | 设计 L163 |
| `water.ts`、`direction.ts` | 归 06（水域几何、波源）／08（专用着色）／01（挂载与采样顺序） | **本册不改**，也不改 compiler 对反射目标、纹理与绘制顺序的所有权。`direction` 里本册要删的只有 `Shot.hall`／`platforms`／`pieces` 三条题材分支，随上表各行迁出 | `direction.ts` 的 `direct()`、`vendor-entry` 的 `stage` 组装 | 设计 L164 |
| `game-doc.ts` | 归 05：`motion/vehicle.ts`、`motion/replay.ts` | **本册不改**。它读 `terrain.heightAt` 的入参形态随 G-5 变更、由 05 在迁移时改；`?? (() => 0)` 的删除也在那一批 | `vendor-entry.buildScene` 的 `bakeGame` 调用 | 设计 L165、L795 |
| `direction.ts`、`vendor-entry.ts` | 归 01（编排与注入）／07（镜头姿态）与各域组件 | **本册只改一处**：`vendor-entry` 的 kit 收口（见下节）。`direction` 的题材分支删除随上表；镜头姿态不归本册 | `direction.ts` 的 `Shot` 全部字段 | 设计 L166 |
| 二维插画 `authoring/src/geometry/illustration.ts`、`raster/src/illustration.ts` | 归 02 | **本册不碰**；只在 D3 把 `SurfaceHit` 交给 02 的高程标注消费 | 无 | 设计 L167、L223、L262 |
| `shot-camera.ts`、`response-track.ts`、`host-template.ts` | 归 **07**（空间解、最终提交）／02（平面响应）／01（宿主与注入） | **本册不碰**。07 的取景要用 G-5 的命中与 G-8 的遮挡体：接口在 03、决策在 07 | 无 | 设计 L168、L785 |

### vendor-entry 的 kit 收口

现状 `makeApi` 的 `kit` 同时展开 `scenery`、`staging`，并逐个绑定 `beamPose`、`routeSamples`、`waterTrack`、`dropletAt`（[vendor-entry.ts](../../packages/engine/scene3d/src/vendor-entry.ts)）。设计点名这件事：目标是让中央入口**按领域注入共享依赖，每个领域自己决定公开哪些运算**，不再把所有内部函数重新列入全局能力表（设计 §领域工厂如何保持中央入口稳定 · L603）。

本册的做法：`makeApi` 只注入「领域对象」，`geometry` 以 `geom` 一个命名空间出现（`geom.align`、`geom.route`、`geom.sweep`、`geom.batch`、`geom.query`），不逐个转发函数。这正是设计给「已有领域新增运算」的最小改动集：改所属领域、声明、生成物与定向用例，**不新增逐个转发**（设计 L622）。

### 单点切换的四条纪律

1. **先立行为对照**：每行先在原入口写一条能区分错误的用例，再移动计算与调用点（设计 L156）。
2. **不留双路**：`motion.ts` 的最后一个函数迁出后删除该文件；旧文件只剩转发就删掉并修正包根导出、测试与打包引用（设计 L156）。`scene3d/src/index.ts` 目前导出七个模块且 `motion` 在列，删文件时同批改它。
3. **同批改全部消费者**：实现、绑定、仓内组件、示例、夹具、断言与文档在一次变更里完成；删除旧函数、旧单位、分流开关、别名与迁移代码；旧样本只作对照数据，不保留第二条运行链（设计 §实施验证与单一实现交付 · L1140）。
4. **不越仓库授权**：改冻结字段、快照、依赖或后端另按 [仓库规范](../../AGENTS.md) 核对授权（设计 L193、L1141）。BVH 依赖与 `tool`／`params` 删除已获 2026-12-14 裁定（§七），其余变更仍按此条办；授权只覆盖被点名的那一项，不连带放宽相邻字段。

### 保留不动的部分

- `model-doc.ts` 的文档校验（未知字段拒绝、材质只写 token、token 解析不到就报错不回落）、几何摘要、布尔降级（降级进 `degraded[]` 且由注入层转进可见通道）三条不动。`tool`／`params` 不在这三条里：2026-12-14 已裁删除（见上表与 D7）；删除后校验只剩「未知字段拒绝、材质、变体」三段，未知字段仍不得放宽。
- `scene-doc.ts` 的解析与构建入口（token 解析、实体按 id 排序、天空／水面／灯光／相机）；这些下游职责迁出后入口仍在。
- 地形「渲染网格与物理采样同源」这条数据流（L259 原文是「保留这条数据流」）。
- `staging.ts` 的「静态件一次入组、活动件由作者挂在独立节点」约定（现状注释与设计 L525 的「保留静态组和活动组的差别」一致）。

## 五、消费方的改造范围

设计要求按组件目录的分组处理，并按职责复用算法，「不以删除所有 Math 调用作为目标」（§内置组件与示例的改造范围 · L969）。本册只碰与几何、结构、地形有关的那些组件；同一行里归 05／06／07 的部分写明去向，不在本册实现。

| 组件 | 本册相关改动 | 不归本册 | 依据 |
|---|---|---|---|
| `shots/scene-dunes`、`shots/scene-gorge` | 地形高度与物理采样同源（现读 `built.terrain.heightAt(0,0)` 留痕）；换山脊／河谷时只替换地形输入 | 相机应用、天空定位、水面相位推进 | 设计 L975、L262 |
| `shots/terrain-flyover` | 净空与地表边界改读 `terrain/query` 的命中，不用高度标量 | 推进节奏与取景 | 设计 L975、L373 |
| `shots/modeldoc` | 模型入口（`scene3d.build`）保持不变；`tool`／`params` 按 2026-12-14 裁定删除，组件里若写了这两个字段同批删（现状 `git grep` 无组件声明它们，命中的一处是 gates 渲染日志夹具，字段同名但不是 ModelDoc） | — | 设计 L974、L599 |
| `shots/asset3d`、`shots/prop`、`shots/product-stage` | 模型加载与布尔继续走正式入口，本册只保证这条路不变 | 环绕、跟踪、摆动、主体占屏比 | 设计 L974 |
| `shots/vehicle`（与 `game-doc` 的车辆状态表） | 轮点改由 `terrain/query` 选面；`bakeGame` 里 `?? (() => 0)` 的兜底与 05 的迁移同批删除 | 车辆规则、氮气、赛道进度 | 设计 L974、L795、L530 |
| `shots/water-surface`、`shots/sky-environment` | 本册不改；水面与天空继续由 scene-doc 的解析入口产出 | 水面相位、水质感、天空颜色 | 设计 L975 |
| `shots/open`、`opencut`、`blacksilent` 等 | 本册不改 | 开场、切点与黑场语义 | 设计 L977 |
| 站台／展台这类集成镜头 | 装配与挂载时由本册交支撑面、栏杆握点、标牌局部轴与遮挡体（G-4、G-5、G-8） | 人物、摄影、材质与合成 | 设计 L415、L419 |

组件侧的硬约束不变：组件不导入内核，只从注入上下文取能力（设计 §所有领域共用的最小约定 · L880）。因此本册新增的几何能力如果组件要用，必须经 `vendor-entry` 的注入面出现，不能靠源码深导入。

**客户端不得补逐帧计算**（设计 §七个领域如何共同交付一个镜头 · L419 的复验列原话：「记录每项由哪个模块产生，客户端不得补逐帧计算」）。站台镜头里凡是每帧都要算的空间量——脚底支撑、握点、净空、遮挡——必须来自本册或其它领域的公开结果；组件里出现逐帧求交、逐帧插值高度或逐帧重排实例矩阵，按 L419 判为客户端补计算，记为**未覆盖**而不是通过。

## 六、开发顺序

### 先交有边界的支撑查询

1. **D0–D2。** 对照[主线和候选基线](engine-development.md#从哪里开工)。已有 `raySurface` 用作交叉验证，另保留独立三角形参照。优先复用 Three 的矩阵、四元数、包围盒与曲线计算。自研平行退化、路径接缝和参考轴。非均匀缩放时距离按世界米重算，奇异变换拒绝。
2. **D3、D6 先交给 05。** 核查 `terrain/mesh.ts` 的顶点、有效绘制索引和 `geometry/bvh.ts` 的间接索引映射。用同一网格验证重心高度、空命中和两层桥显式选面。D4、D5 可以并行，不能让静态支撑等待整套装配。D6 其余遮挡体与阵列联验仍依赖相应生产者。
3. **D4–D7。** 局部索引与世界变换分别缓存，跨块对象只分配一次持久键。换视图不建树，改顶点检查失效，换索引或 drawRange 后重新比对有效三角形。大场景边界验证同一轮点、脚底和遮挡射线。测建树、更新、查询、内存和首帧，记录小数据集不获益的范围。
4. **交付。** [轮点任务](engine-development.md#b-有边界的空间查询)中的两点必须经过 `motion/index.ts` 与 `game-doc.ts`。03 对有序命中和缺席负责，05 对悬空与落地负责。只交出新查询函数时，几何单测和真实车辆切换分别记账。

顺序按「生产者先于消费者」排：先把单位、退化与表面立起来，再让结构与散布长在上面，最后才让消费方切换并删除旧实现。每步给可执行出口、通过判据、会骗过检查的假通过写法与回退点。

回退点口径统一：单点切换不留兼容层（§四），所以回退等于回到该步之前的提交，已切换的调用点随之回退，不保留新旧双路开关。

### D0 基线重枚举与消费者台账

**动作**：按设计 L423–L441 的口径重跑枚举，并为本册的十个入口逐个列出生产者与消费者：`heightFieldOf`、`buildTerrain`、`hall`、`platform`、`structure()`、`sweep`、`staticGroup`、`setPieces`、`beamPose`、`routeSamples`。逐个 `git grep` 出现次数，区分「仓内调用点」「只在测试里」「只在 `vendor-entry` 的 kit 上」。

**落点**：台账写进 `out/`，不进仓库（设计 L5：执行日志与分支进度放 `out/`）。

**出口**：

- 台账中每个「删除」项，仓内引用计数归零或只剩同批将改写的调用点，`git grep` 结果逐条列出。
- 每个「拆分」项都有四项：原入口、目标模块、调用方清单、行为对照用例名。
- 组件侧调用面列出 `ctx.scene3d` 的实际字段读取点（`buildScene`／`build`／`heightAt`／`bakeGame`），并标注谁会受影响。

**假通过**：只列文件名不列调用点；用「测试通过」代替引用清零；照抄设计给的基线数字（14 包 313 文件、组件 53、测试 204、脚本 35，设计 §扫描口径与证据等级 · L429–L433）而不重跑。

**回退点**：本步不产生代码，无需回退。

### D1 局部对齐、参考轴与退化（G-1、G-7 第一批）

**动作**：新建 `scene3d/src/geometry/alignment.ts`，把 `beamPose` 从 `motion.ts` 移入并从原文件删除导出；`staging.beam` 与 `vendor-entry` 的 `kit.beamPose` 改指向；`axesOf`／`isMirrored` 落成；本步涉及的两种退化（零长度、零截面）先带 pointer。

**出口**：

- 新增 `tests/unit/scene3d/geometry-alignment.test.ts`，四类各一条：零长度梁、零截面、参考轴与梁轴平行、镜像父节点。**断言只看三件事**：四类各抛一个互不相同的码（不写死拼写，等 01 的 D4 裁定后按裁定改名）、错误带输入指针（指向节点或参数路径）、平行参考轴**换备选轴并仍得到正交基**（三轴两两点积为 0、y 轴等于归一化方向）而不是报错；镜像父节点下 `isMirrored` 为真、几何不被偷偷取反。这样 D1 不依赖未裁定的 D4。
- 既有 [staging.test.ts](../../tests/unit/scene3d/staging.test.ts) 的「梁返回可继续调整的网格，变换后两个端点与输入一致」保持通过——它测端点，不测实现位置。
- `node --test --experimental-strip-types tests/unit/scene3d/geometry-alignment.test.ts tests/unit/scene3d/staging.test.ts`、`npm run typecheck`、`npm run depcruise` 全部通过。

**假通过**：只断言「抛了错」而不看码与 pointer；四条退化用同一个参考轴测；用「两次构造摘要相同」代替正交性断言；把平行参考轴的分支删掉让它在别处报错；**反过来把码的拼写写成出口条件**——那等于让 D1 等 01 的 D4 裁定，与本册 G-7 的口径矛盾。

**回退点**：D0 之后的提交。

### D2 路径、弧长与扫掠（G-2）

**动作**：新建 `geometry/route.ts`，承接 `routeSamples` 与 `sweepProfile`；把弧长口径写成显式承诺（局部弧长或世界弧长二选一，见设计 L665 的「不能把两种承诺混用」）；`platform` 的沿路铺板与 `staging.rail` 的立柱间距改读 route 样本。

**出口**：

- 新增 `tests/unit/scene3d/geometry-route.test.ts`：非均匀点距下样本等弧长（用解析折线长度作参照，误差给出数值）；闭环接头只出现一次；折点被保留（转角不被弦替代）；急弯与反向时相邻截面帧的 y 轴点积恒为正（无翻转）；跨块接缝端点重合。
- 既有 [scenery.test.ts](../../tests/unit/scene3d/scenery.test.ts) 的「路径扫掠经过竖直段与转角，退化段和零面积截面给出明确错误」迁移到新文件后，仍覆盖同一组行为（竖直段、转角、零面积、退化段四项都在）。
- 新增 `RouteQuery`（G-9）并与 G-2 同文件落盘（`RouteSample` 从 `schema` 导入、`RouteQuery` 是函数面）：严格递增段按段反查。停留 [2,4] 时刻对应同一里程，首次到达为 2，超程返回 null。对严格递增的完整计划， `arrivalAt(at(s).arcLength)` 在浮点容差内回到 `s`；非均匀控制点下等时路程与解析折线参照一致；`arcLength` 是局部空间量，父级非均匀缩放 [2,0.5,1] 时世界弧长按变换后长度另算——两个数分别断言、不互相替代（L665）。`samplesByArcLength` 只作 `sweep` 与立柱间距的内部实现，测试不把它当公开查询。
- 在非均匀顶点 0、0.1、1 米的移动导轨上固定比例 0.5，改变源秒只改变世界变换。与 04、07 联验同一曲线，撤掉角色后巡检镜头仍可读，禁用 IK 仍能出片。
- 三个命令同上。

**假通过**：只测直线路径；用折线弦长当参照（自己证自己）；把「无扭转」写成「没有抛错」；保留旧 `sweep` 在同一文件里做第二条实现。

**回退点**：D1 之后的提交。

### D3 地形三件套与查询（G-5、G-6 地形侧）

**动作**：新建 `terrain/{field,mesh,query}.ts`；`scene-doc` 的 `buildTerrain` 改为调 field 与 mesh，只保留一份高度数组与一份索引；`query` 用**同一份索引**求命中并做重心插值；`vendor-entry` 与 `scene-doc` 对外的 `heightAt` 转发随之改指向。

**出口**：

- 新增 `tests/unit/scene3d/terrain-query.test.ts`，第一条就是设计 L260 的反例：四角高度 0、0、0、1 米的单元，中心落在 b–c 边上，双线性给 0.25 米、三角面给 0 米；`query` 给 0 米，且 `faceId` 指向包含该边的三角形序号。
- 独立网格射线作参照：用 `THREE.BufferGeometry` 自建那两个三角形与 `THREE.Raycaster`，核对格点、两个内点与对角线两侧；断言的是「查询与可见面一致」，不是「查询等于 heightAt」。
- 越界返回 `[]` 或 `null`，不是边缘高度；父级旋转 90°、非均匀缩放 [2,0.5,1] 后命中点转回世界一致（给出浮点阈值与实测误差）。
- 既有 [scene-doc.test.ts](../../tests/unit/scene3d/scene-doc.test.ts) 的 UT-SCENE-02 保持通过——它只测格点，两种插值在格点上相等；不得为了让新查询通过而改它的断言。
- 二维高程标注（设计 L223、L262）：02 的标签只读 `SurfaceHit` 的位置与高度，不经 `heightAt`；本册只交命中，标签布局归 02。本步只验一条可区分证据——同一个 3D 点用查询与用双线性会给出不同的值。
- 最近点查询（L240）由 D6 的多层几何查询交付，当前只验射线，不用射线替代最近点。
- `node --test --experimental-strip-types tests/unit/scene3d/terrain-query.test.ts tests/unit/scene3d/scene-doc.test.ts`。

**假通过**：用 `heightAt` 当参照（同一份实现自证）；只测格点；把「越界夹边」写成「范围检查通过」；把 `heightAt` 改名叫 `query` 而不改算法（设计 L260 的反例就是用来抓这个的）。

**回退点**：D2 之后的提交。**本步不动** `game-doc` 的 `?? (() => 0)`：那条兜底的删除属于 05 的车辆迁移，同批做（见 G-5 与 T-03-8）。

### D4 结构与布局（G-4、G-1 第二批）

**动作**：新建 `architecture/{structure,layout}.ts`；把 `hall` 拆成「结构参数 + 组件预设」；钟、端墙、看台、每隔开间的吊灯关系迁出本包；楼梯与栏杆从 `staging` 的通用件改为结构的派生件，并交出 `AttachPoint`；`platform` 的「跳台朝向」按设计 L238 的末句一并迁到组件配置——本册只删常量，不接管朝向。

**出口**：

- 三组配置共享同一批构件：历史玻璃大厅、无钟双侧回廊平顶厂房、跨河桁架。断言构件类型集合与连接点数，**不**断言顶点数；并用 `grep` 断言三个配置的源码里不出现 `hall`、`clock`、`grandstand` 一类题材词（设计 L523 的过拟合判据）。
- 镜像父节点与旋转 90° 后梁端与支点仍相接：端点距离 < 1e-6（设计 L1000 的交付信号「镜像或旋转后支点仍相接」）。
- 改层高后附属物不悬浮（L1000 的第二个信号）；台阶高度逐级量取相邻踏面高差（L241 的验收项）；栏杆握点从 `AttachPoint` 读，不从网格反查。
- 零长度梁在这里第一次由结构层触发，错误码与 pointer 与 D1 一致。
- 既有 [architecture.test.ts](../../tests/unit/scene3d/architecture.test.ts) 首条（跨度、中庭、回廊、看台随参数定位、构件按材质合批）重写为同义的参数化断言；不得只把样例数字换一组就宣称通过。

**假通过**：只换尺寸常量仍叫「新结构」；用同一份 hall 配置改名三次；把「支点相接」写成「测试没报错」；把看台改名叫「平台」留在同一函数里。

**回退点**：D3 之后的提交。

### D5 阵列、散布与合批（G-3）

**动作**：新建 `geometry/batching.ts`（`staticGroup` 的判据迁入）与 `geometry/scatter.ts`；`staging.structure().build()`、`set-pieces` 改调 batching；散布的随机走 B-C2 子流。

**出口**：

- 既有 [scenery.test.ts](../../tests/unit/scene3d/scenery.test.ts) 的「静态组共享几何使用实例，不同几何按兼容状态合批，透明、不同阴影或自定义回调保持独立」迁移后保持同一组断言；[set-pieces.test.ts](../../tests/unit/scene3d/set-pieces.test.ts) 的「构件按组独立合批，重复梁使用步进，运动只影响自身并支持倒序定位」同理。
- 新增 `tests/unit/scene3d/geometry-scatter.test.ts`：换分块载入次序（正序、逆序、交错）后实例矩阵与根部锚点逐位相同；边界无双份实例（用位置去重计数）；排除区内的实例进 `rejected[]` 且带原因；`roots` 与排除区 `bounds` 求交为空（「树不长在路上」）。
- 资源：反复挂载释放后合批根回到可解释基线，断言的是创建次数（B-C8 口径，设计 L191 的销毁行）。

**假通过**：只断言实例数量；用固定载入顺序；把「无双份」写成「数量等于期望」而不检查位置；把散布种子接到运动游标（会通过稳定性检查，但违反 L992）。

**回退点**：D4 之后的提交。

### D6 多层查询与 BVH 落点（G-5 第二批）

**动作**：扩展 `geometry/intersections.ts` 支持同一位置的多层有序命中，接入候选 `geometry/bvh.ts` 作唯一 BVH 适配层（`three-mesh-bvh` 已定为运行期依赖，2026-12-14 裁定）；落 G-8 的 `OccluderQuery`（`WorldBounds` 从 `schema` 导入）；`terrain/query.ts` 的命中改经 `bvh.ts`。同步实现 closestOn。用贴面标记消费实际命中，对照独立枚举三角形的结果，逐项验面内、边角、等距、多层、空面和非均匀缩放，比较索引、位置、两条法线与距离。

**出口**：

- 新增 `tests/unit/scene3d/geometry-intersections.test.ts`：同一水平位置的桥面与桥下地面沿 −Y 各得一条命中并按距离升序；洞顶与洞底同理；空网格返回空数组；零向量方向报错。
- **单一导入点。** 只在 `geometry/bvh.ts` 直接导入 `three-mesh-bvh`。核查静态和动态导入及打包闭包，注释、Three 全局桥接说明与 CSG 的内部依赖不算第二个查询实现。`terrain/query.ts` 与 `geometry/intersections.ts` 只经该模块访问索引。
- **没有第二套路径**：`git grep -nE "BVH_ENABLED|useBvh|bvhEnabled|lazyBvh|fallbackScan" packages components` 为空——没有开关、没有线性扫描兜底实现、没有兼容层；查询失败只允许按 G-7 报错，不允许静默退回另一条实现。
- **索引一致**：BVH 建在 `terrain/mesh` 交出的那份索引上（L819），D3 的独立 `THREE.Raycaster` 参照在本步继续成立——「查询命中的三角形序号 = 绘制索引三角形序号」不因加速结构改变。
- **重建时机**：按 G-6 的 `signature` 判断失效，不按帧重建。两条用例：同摘要连续查询只建一次树（建树计数为 1）；改一个高度值或换分块后重建一次。
- **台账（调参用，不是「接不接」的开关）**：同条件（同一网格、同一查询集合）记录建树、每次更新、逐次查询与内存；对照基线只出现在 `out/` 的一次性测量脚本里，按「重复查询次数 × 单次收益 > 建树 + 更新成本」（L508）估算——基线不进 `packages/`，因此不构成第二条实现。测量结论只决定 `leafSize`、按块建树粒度与更新策略。
- G-8 的两件：`WorldBounds` 在同帧查询下返回对象的世界盒子；`OccluderQuery.blockersOf(s, from, to)` 只返回挡住 `from→to` 的对象与距离、按距离升序。用「先取 s=1 的盒子再用于 s=2」的构造用例抓跨帧读。
- 遮挡体与可见性的边界：本册不返回 `visible`／`occluded`／`unknown`，测试断言返回结构里没有这三个字段（防三态塞进 03）。

**假通过**：只测一次查询就下结论；把建树成本摊进整片渲染总耗时稀释掉；在 `bvh.ts` 之外再 import 一次 `three-mesh-bvh`；留着线性扫描当兜底（哪怕当前没被调用）；按帧重建但用缓存调用掩盖；用「变快了」代替 L508 的不等式；两种测量用不同网格或不同查询集合。

**回退点**：D5 之后的提交。

### D7 机械装配、消费方收口与删除（G-3、G-4 第二批）

**动作**：新建 `geometry/assembly.ts`（零件局部轴、枢轴、限位数据）；按 §五 切换组件；删除被取代的实现（`motion.ts` 的两个函数迁出后按 L156 判 `motion.ts` 是否该删；`scenery.sweep`、`scenery.staticGroup`、`platform()`、`hall` 的题材分支同批删除）；`vendor-entry` 的 kit 改成按领域注入；**同提交删除 `ModelDoc` 的 `tool`／`params`**（2026-12-14 已定）：[schema 的 ModelDoc](../../packages/engine/schema/src/docs/model-doc.ts) 两字段与头注释、`scene3d/src/model-doc.ts` 的成对校验与 `E_MODEL_TOOL`／`E_MODEL_TOOL_UNKNOWN`／`E_MODEL_TOOL_PARAMS`、`BuildOptions.toolNames`、[authoring 的 `toolNames` 暴露](../../packages/engine/authoring/src/vendor-entry.ts)、[host-template 的注入](../../packages/engine/compiler/src/host-template.ts)、`tests/unit/scene3d/model-doc-variants.test.ts` 的对应四条、`tests/unit/authoring/catalog.test.ts` 的名单断言，以及 `npm run gen:schema` 的生成物。

**出口**：

- 新增 `tests/unit/scene3d/geometry-assembly.test.ts`：父级旋转后零件轴线重合（设计 L252）；限位数据随行程返回；无人物时机构仍能构造与联动（L1016 在装配侧的那一半）。
- 组件侧：`scene-gorge` 与 `scene-dunes` 的地形留痕改读 `query` 的命中（或明确保留标量并写清它不用于接触）；`terrain-flyover` 换成 `query`；`vehicle` 与 `bakeGame` 的迁移与 05 同批。
- `npm run depcruise` 零违规；`npm test` 全绿；`npm run verify` 全绿（typecheck、lint、format:check、depcruise、spec:sync、md:lint、docs:check、docs:cases、blender:verify）。
- 台账中每个「删除」项引用计数为 0，`git grep` 无别名、旧单位、双路开关（设计 L1140）。
- `tool`／`params` 删除后的三条机械判据：`git grep -n "E_MODEL_TOOL" packages tests` 无命中；`git grep -n "toolNames" packages` 无命中；`git grep -n '"tool"' packages/engine` 只剩与 ModelDoc 无关的同名字段（现状命中在 gates 渲染日志夹具，逐条判定、不误删）。
- 生成物与文档：`npm run gen:schema` 的 diff 已入本次提交、工作区干净；`npm run spec:sync` 通过——若报字段漂移，按判定同步 `doc/reference/contracts.md`（实读该文件当前不含 ModelDoc 字段表，预期无改动，以命令结果为准）并在[版本说明](../reference/releases.md)记一条删除。
- `tests/unit/scene3d/model-doc-variants.test.ts` 删掉四条工具用例后，同文件其余变体断言仍跑；不得用 `skip` 留位、不得整文件删掉了事。

**假通过**：保留旧函数只加 `deprecated` 注释；把「引用计数为 0」写成「新文件里没有引用」；`vendor-entry` 仍然逐个转发新函数（设计 L622 明确这算异常差异）；字段留在类型里但校验忽略；只删校验不删注（`toolNames` 仍从宿主传进 `install`）；把用例改成 `skip`；改了 schema 却不动生成物，让 `gen:schema` 的 diff 留在工作区。

**回退点**：D6 之后的提交。

## 七、待定与未覆盖

### 已定的裁定

本节列已定的裁定：两处本册自己的待定项，加一条跨册裁定（01 的 A1，影响本册的形状来源）。编号保留、不再出现在待定表里；编号不复用。

| 编号 | 裁定 | 日期 | 本册落点 |
|---|---|---|---|
| T-03-3 | **允许** `three-mesh-bvh`（0.10.0）作**运行期依赖**接入，用于同一份静态索引上的重复射线与包围盒查询；原「不引入依赖」的降级与替代路径作废 | 2026-12-14 | §二 `geometry/bvh.ts` 行与用途边界段、G-5 的实现注、D6 |
| T-03-7 | **删除** `ModelDoc` 的 `tool`／`params` 两字段及其全部下游（成对校验、`E_MODEL_TOOL*` 三码、`toolNames` 注入链、对应用例与生成物），不保留「字段留着但忽略」 | 2026-12-14 | §四 处置表 `model-doc.ts` 行与「保留不动」段、§五 `shots/modeldoc` 行、D7 |
| 01-A1（跨册，约束本册） | **B-C4 六类结果、B-C5 `DomainContact`、B-C7 数据部分 `ResultRef` 进 `@framegantry/schema` 的 `results` 冻结契约**：`schema/src/results.ts`、`ContractName` 增 `results`、快照 `schema/contracts/results.json`，`SCHEMA_VERSION`／`PLAN_VERSION` 升到 **0.4.0**；只冻结数据形状，函数留 03／04／07；删字段、丢枚举取值、改类型另走授权并升主版本 | 2026-12-14 | §三 引言与登记表、G-4／G-5／G-8／G-9 代码块、§七 T-03-10、§八 缺位表与第 7 条、§十 |

本册自己的两条按「单点切换」执行：仓库内不留第二套查询实现、开关或兼容层（§四 四条纪律第 2 条），也不留字段的双读。A1 的方向相反——把形状集中到 `schema`，所以本册这边是「删本地副本、改 import」，同样不留两处定义。

### 仍待定

下表只列尚未裁定的项。每条给一个建议默认值，标为「建议、未裁定」：它只让对应步骤有口径可依，不构成对设计的补充；用户裁定后以裁定为准。

| 编号 | 缺什么 | 影响 | 谁定 | 建议默认值（建议、未裁定） |
|---|---|---|---|---|
| T-03-1 | 扫掠、阵列、附着三项的文件名。设计只在 §二 的散文里点名这三项职责（L239），具名文件只有 `alignment`、`route`、`batching`、`assembly`、`scatter`、`intersections`（`bvh.ts` 是本册按 2026-12-14 裁定另定的适配层，见 §二） | D2、D5、D7 | 领域实现者（命名不需授权） | 三个文件 `sweep.ts`、`array.ts`、`attach.ts`，与本册 G-2／G-3／G-4 一一对应，不与设计已给名字冲突 |
| T-03-2 | `architecture/structure.ts` 的输入字段集。设计只给语义（柱网、跨度、层高、支点、剖面折点，L239、L249、L1000） | D4 | 用户 | 先按语义取六项：两轴柱距、层高、跨度、支点数、剖面折点、立面分格；不新增题材枚举 |
| T-03-4 | 多层命中的数量上限与排序口径。设计只说「沿指定方向返回有序命中」（L261） | D6 | 用户 | 不设上限；按沿射线距离升序，调用者按起点与支撑条件选面 |
| T-03-5 | 地形分块尺寸、接缝容差与细节层级切换距离。设计只给「跨分块时无扭转或断缝」与「镜头穿越分界检查裂缝、跳变与资源回收」（L248、L255） | D5、D6 | 用户 | 不填默认值；D5 只验「换载入次序边界无双份实例」，D6 只验「跨分界无裂缝与跳变」，测量值入台账 |
| T-03-6 | 求解等级 1（逐帧查询）的误差界参照解。设计要求支持误差界的输出定义参照解、度量、单位与适用区间（L772），地形查询的界未给 | D3 | 用户 | 参照解用独立网格射线，度量取沿射线距离差（米），适用区间为单个网格单元内；不给出界值，未满足时拒绝该要求 |
| T-03-8 | 双线性标量与 G-5 查询的共存期。设计只要求「接触查询按实际索引选面」（L260）与「未命中不能退回高度零」（L795），没写共存多久 | D3、D7 | 用户 | 共存但用途分离，且「非接触用途」按**调用点白名单**执行，不按模块名判断：允许 ① `terrain/mesh` 生成网格顶点（顶点 y 直接取高度数组）② 组件留痕字段（`__renderSdk:scene-terrain` 的 `sample`）③ `scene-doc.heightAt(doc,x,z)` 的对外转发（注释必须写「非接触」）。支撑、接触、净空、坡度、可放置面**五类判断**出现 `heightAt` 即判违规。一个消费者切到查询后，它的标量入参同批删除，不留双路；`game-doc` 的 `?? (() => 0)` 随 05 的迁移删除 |
| T-03-9 | `architecture/layout.ts` 的「净空」与「可放置面」输出形状。设计只给场景与验收（L250），未给是包围盒、可查询体积还是采样点集 | D4 | 用户 | 先交两件：净空用轴对齐包围盒，可放置面用 G-5 的查询入口加占地矩形；不新增第三套表示 |
| T-03-10 | 最近点性能策略 | D6 | 03 实现者 | 接口遵循 01 B-C4，比较直接遍历和 BVH 建树、更新、查询开销，优化不能改变答案 |
| T-03-11 | `geometry/route.ts` 的册属。设计 L310 把「路径与节奏」放在 §四 运动与物理的表里，目标模块却是 `scene3d/geometry/route.ts`；01 记「按 05 册的边界裁定」 | D2、05 | 05 册与用户 | 形状与产出方按 01（03 产、05 消费），实现落在 03 的文件里、05 只读；若裁定整块归 05，文件随人走，**形状不变** |

设计未覆盖、本册也不代拟的两处：`architecture/structure.ts` 的构件命名与层级深度（设计只说「层级与锚点」）；地形分块与 LOD 的切换策略（设计只说「按范围分块……检查裂缝、跳变与资源回收」）。两项都在实现时由所属模块自定，但必须在模块注释里写明选法与失效条件。

## 八、本册的验收判据

1. 第六节 D0–D7 的出口命令全部实际跑过，留下退出码、通过数与耗时（形式按[开发自测](../guides/testing.md)）；未执行的按[验证边界](../quality/limits.md)报告，不记通过。
2. 设计 §二 的四类验收逐项有对应断言：梁端和支点、台阶高度、栏杆握点、孔洞及遮挡射线；零长度梁与退化截面有可定位的失败结果（L241）。
3. 跨题材复验按设计 §跨场景验证矩阵 的第一行执行：玻璃大厅 → 厂房、铁路桥，删钟表与看台、反转长短轴，用端点距离、包围范围、光线相交与截图核对（L1042）。
4. 本册每条契约与处置都能指回设计行号；〔待定〕在裁定后写入对应步骤，不留在正文里当默认值。2026-12-14 的两条裁定已写进 D6、D7 与 §二、§四、§五，正文不再把 BVH 依赖面或 `tool`／`params` 当未决项。
5. 客户端不得补逐帧计算：站台／展台镜头里每帧都要算的空间量都指向本册或其它领域的公开结果，组件侧没有逐帧求交、逐帧插值高度或逐帧重排实例矩阵（L419）；出现即记未覆盖，不算通过。
6. 通用性条款（L421）：先完成各领域的最小独立用例，再连站台镜头；若某个域必须识别「站台」「泳馆」或示例 ID 才能工作，先把判断还原为支撑面、动作、介质、构图或表面属性，还原不了就停在那一域，不靠组件里加判断糊过去。本册的对应检查是 D4 的题材词 `grep` 与 §五 的消费方表。
7. 形状只有一份：`git grep -n "interface \\(SurfaceHit\\|AttachPoint\\|WorldBounds\\|RouteSample\\)" packages/engine/scene3d components` 为 0，命中只允许出现在 `packages/engine/schema/src/results.ts`；`scene3d` 不重定义 `Vec3`／`Quat`，`THREE.Vector3`／`Quaternion` 只出现在与 Three 交互的边界转换处；`SurfaceQuery`、`OccluderQuery`、`RouteQuery`、`attachWorldAt` 作为函数面留在本册，字段与返回值只用导入类型。
8. 引用可机械复核：口径、命令与结果见下。

### 分层证据：每一层能证明什么

设计把证据分成五层（§测试如何随能力演进 · L1106–L1116）。本册的出口按这张表归位，不用一层的通过去替代另一层：

| 证据层 | 本册的落点 | 该层能证明 | 不能据此声称 |
|---|---|---|---|
| 计算单测 | `tests/unit/scene3d/geometry-*.test.ts`、`terrain-query.test.ts` | 退化、弧长、命中、法线与门槛（L1112） | 组件真的消费了它 |
| 跨域契约 | `tests/contract/` 里与命中、锚点、遮挡体同名的断言 | 生产者与消费者的时间、坐标、身份、资源与失败语义（L1113） | 浏览器里真的这样画 |
| 组件与安装包 | `scene-dunes`、`scene-gorge`、`modeldoc` 的真实清单与装配 | 真实清单、装配、绑定、主题替换与分发完整性（L1114） | GPU 通道正确 |
| 浏览器和成片 | 真实 WebGL 入口与解码帧 | GPU 通道、解码帧、随机定位、分段与续渲（L1115） | 该片的美术目标达成 |
| 作品审片 | 具体镜头的构图与节奏 | 只对那一片成立（L1116） | 通用能力已验收 |

一条硬口径：静态输入或模拟适配器不能替代实际绘制证据（L1115）。本册的 D3／D6 单测再全，也不能替代一次真实浏览器的命中与遮挡取证——那一步归 D7 的 `npm test` 与真实入口。

### 依赖缺位怎么记

01 与 04 用的是同一条做法：缺位时可以少做，但**少掉的那几项必须标未覆盖，不能记通过**（04 册 §一「与 03 和 05 的降级路径」；01 §八「04 与 05 的依赖不构成环」第 3 条）。本册的缺位表：

| 缺位 | 本册能做什么 | 必须标成未覆盖的项 | 记作通过的禁止 |
|---|---|---|---|
| 01 未给 B-C1 时钟 | 用测试夹具给定整数帧与 fps | 子帧与跨帧率一致性 | 自己猜一个 24 fps |
| 跨实例复用 | 锚点按现有绑定联验，几何读者只在实例内使用冻结形状 | 新增公开结果种类 | 私造载体、共享可变句柄或依赖下标维持跨版身份 |
| 01 未裁 D4 码表 | 只要求有码、带指针、可区分 | 「错误码符合域码表」这一条 | 写死一个未裁定的拼写当出口 |
| 最近点尚未通过独立对照 | 可单验射线 | 最近点与贴面吸附不能计入 D6 通过 | 用单条射线替代 |
| 05 未接车辆与 `arrivalAt` | `RouteQuery` 可独立测 | 车辆轮点、等时到达的成片效果 | 用标量高度代替选面 |
| 07 未接 `Visibility` | 遮挡体集合可独立测 | 三态可见性、阴影覆盖 | 用视锥内外当遮挡 |

### 引用校验

口径：抽出正文中全部 `L<数字>` 与 `L<数字>–L<数字>`，逐条比对正本对应行，要求该行有正文、不是表头分隔行、不是代码围栏、不是 Mermaid 连线；引用范围的首尾行都能独立读出被引用的语义。可复跑命令（在仓库根执行）：

```bash
node -e 'const fs=require("fs");const src=fs.readFileSync("doc/architecture/domain-solvers.md","utf8").split("\n");const me=fs.readFileSync("doc/architecture/domain-solvers-dev-03-3d-form-and-space.md","utf8");const bad=[];const seen=new Set();let n=0;for(const m of me.matchAll(/L(\d+)(?:–L(\d+))?/g)){n++;seen.add(m[1]+(m[2]?"-"+m[2]:""));for(const s of [m[1],m[2]??m[1]]){const t=(src[+s-1]??"").trim();if(!t||/^\|?[\s:|-]+$/.test(t)||/^```/.test(t)||/^\s*(flowchart|sequenceDiagram|subgraph|end)\b/.test(t))bad.push(s+": "+t.slice(0,50))}}console.log("refs",n,"unique",seen.size,"bad",bad.length);bad.slice(0,20).forEach(b=>console.log(b))'
```

复核时按当前文档重新统计，另逐条比对被引行语义。求解等级和包层级标记不计入行号。

## 九、给文档目录的导航行

文档目录的架构分组已收录本册一行（2026-12-14 由目录维护者写入，现行文本见 [文档目录](../README.md)）。若要把本册的两类新增产出也写进描述，可用下面这行替换：

```markdown
- [三维造型与空间](architecture/domain-solvers-dev-03-3d-form-and-space.md) 是七个领域册的第一份：表面、包围范围与遮挡体、路径到达时刻的模块落点，九条几何契约（局部轴、扫掠与弧长、阵列与散布、附着点、表面命中与多层有序命中、静态准备与摘要、退化与拒绝、包围范围与遮挡体、路径到达时刻）、与 `model-doc`／`scenery`／`staging` 的拆分、八步开发顺序与每步验收出口。
```

## 十、与第 1 份的接口

本册只引用 01 的编号，不重复定义：B-C1 提供 `DomainClock`（G-6 的 `prepareStatic` 收它，只为拒绝「把逐帧位姿当静态」）；**B-C4 的六类结果、B-C5 的 `DomainContact`、B-C7 的 `ResultRef` 按 A1 在 `@framegantry/schema` 的 `results` 契约里**（随 `SCHEMA_VERSION`／`PLAN_VERSION` 0.4.0），本册只 `import type`、只声明谁生产；B-C7 的绑定时序与失败口径是行为，仍按 01 的口径走；B-C8 提供释放归属（G-6 的 `dispose` 与 D5 的资源断言）。要改冻结字段先改 `schema` 并走授权，本册不另立一套，也不保留同义别名。

[返回文档目录](../README.md)
