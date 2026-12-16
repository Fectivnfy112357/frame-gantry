# 摄影机与光照：机位所有权、取景求解与布光

| 项 | 内容 |
|---|---|
| 在本套文档中的位置 | 第 7 份，共 8 份 |
| 依赖 | 01 的基座与播放片段、03 的遮挡体与表面、05 的根轨迹。人物跟踪另接 04 最终末端。渲染深度由宿主按需提供 |
| 下游 | 08 消费本册的机位提交与曝光意图；02 消费投影后的屏幕点 |
| 设计依据 | [领域设计](domain-solvers.md) · [开发总计划](engine-development.md) · [片段与视图](engine-development.md#g-片段映射和最终视图) |
| 归属正本章节 | §六 · L359–L366；§镜头与照明的通用场景 · L368–L378；§最终视图的核对方法 · L805–L809；§解除题材绑定 · L1005；§技术复用清单 · L506 |
| 依赖的冻结契约 | `results`（`Visibility`、`ScreenProjection`、`SurfaceHit`、`DomainContact`、`ResultRef`），冻结于 `SCHEMA_VERSION` 与 `PLAN_VERSION` 0.4.0（2026-12-14 裁定 A1，见 01 册 §四） |
| 本册状态 | 已具备投影计算。补最终机位唯一写入、控制与呈现分离、镜头选择与连续性联验。 |

本册只收口一件事：**同一实例、视图和采样时刻的主相机只能被提交一次。** 作者显式锁定的机位优先，自动构图只补未锁定的量，互斥的必需约束把双方来源都报出来，反射与投影读同一份提交结果。设计把这件事写成两句硬话——"主视图只提交一次机位，反射相机由最终机位派生"（§六 · L364），"将宿主的事后覆盖改成一次提交，移除组件对同一主相机的再次赋值"（§最终视图的核对方法 · L807）。其余部分（取景、路径、跟踪、焦点、布光、阴影覆盖、曝光意图）都是这次提交的输入或派生。

## 怎么读这一册

### 四种标记

- **〔设计〕**：语义由设计正本固定。引法为 `设计 §章节标题 · L起–L止`，行号对应当前这版 `domain-solvers.md`。
- **〔现状〕**：仓库当前实读，给文件路径与符号。它只说明"这个文件与这个函数存在、当前这样算"，不说明能力成熟度（设计 L5：其余是目标与验收条件）。
- **〔提议〕**：本册新增的落地提议——接口形状、文件切分、提交顺序、检测手段。语义依据仍指回设计行号；提议不构成对设计的补充，实现可改名，但不能改 01 §怎么读这一册固定下来的三项（语义字段、唯一写入方、失败口径不能并成同一个空值）。
- **〔待定〕**：设计未写、开工前必须裁定。编号进第七节，每条写清影响哪一步、谁定、建议默认值。

### 本册不重写相机算法

设计 §六 的"起点"点名了五个入口与宿主写入顺序（L363），"核心计算"给出的是取景、路径、跟踪、遮挡、裁剪五件事的归属（L364）。本册按这个边界工作：**新增的是模块边界与提交顺序，不是新的相机数学**。凡是现有函数已经算对的部分（尺度到距离、景深参数化），一律复用并在文中指出现状位置；凡是被两处各算一遍的部分（路径曲线、阴影范围、机位写入），先把口径统一到一处再谈迁移。

### 开工前置

本册的〔现状〕条目要在开工提交上重新确认一次：设计以 `393cb83` 为基线（L5），01 §开工前置 已说明现状复核基线与其后 HEAD 的差异。确认方式是重跑第六节 C7-S1 的台账命令，不沿用本册的行号。

## 一、范围与判据

### 在范围内

设计 §六 的四段（L361–L366）与场景表七行（L372–L378）逐项对应到本册，没有剩余：

- **取景与投影**：由画幅、主体范围和留白求投影、距离与裁剪（L372）。
- **轨道与运镜**：由路径、速度与地表净空求位置、朝向与滚转（L373），并承接空间曲线的弧长参数化（L506）。
- **跟踪与遮挡**：由动态包围范围、优先级和遮挡求目标点与可见性（L374）。
- **焦点与镜头衔接**：由焦点轨和切点求焦距相关参数、对焦距离与切换标记（L375）。
- **自然光**：以环境给出的太阳方向和开口求入射方向与受光范围（L376）。
- **人工布光**：由主体、明暗关系和光源范围求主光、补光与轮廓光（L377）。
- **阴影与曝光**：由遮挡体、受光面与曝光意图求阴影覆盖和曝光轨（L378）。
- **机位所有权**：最终视图的核对方法整节（L805–L809），以及"解除题材绑定"里摄影和照明那一行（L1005）。
- **响应轨的解析与提交顺序**：01 §八 文件级边界"平面响应"行的右半句（解析与提交顺序归本册），曲线实现归 02。

### 不在范围内

| 内容 | 归属 | 依据 |
|---|---|---|
| 材质响应、高光宽度、粗糙度与法线对光的响应 | 08 | 设计 §七 · L385、L387 |
| 后处理调色、色调映射的应用位置、曝光编码 | 08 与合成链 | 设计 L365「材质与合成链指定唯一应用位置」、L1003「明确曝光写入位置」、L399 |
| 景深、运动模糊、时域抗锯齿的采样与历史有效性 | 08 | 设计 L400（本册只交焦点与切镜标记） |
| 曝光采样（快门区间、多帧预乘累加） | 生产链 | 现状 `compiler/src/exposure.ts`、`runtime/src/exposure-capture.ts`；设计 L919 起为转场与媒体生产 |
| 转场与切镜的成片证据 | 生产链 | 设计 L933（本册只交切点标记，不判成片） |
| 平面响应曲线的算法与取值 | 02 | 01 §八 文件级边界表 |
| 遮挡体几何、包围盒、射线查询、地形净空查询 | 03 | 设计 L795、L819（07 只调用，不建 BVH、不插值高度） |
| 主体范围、骨架、最终掌心与残差 | 04 | 设计 L647、L663、L1071 |
| 天空、大气、太阳方向作为环境量 | 06 | 设计 L356、L376 |

### 三条归属判据

1. **只影响一域**：几何、材质、动作的口径变化不进本册。
2. **两份册要写同一段话才能说清**：进 01 的 B-C 编号，本册只引用编号（例如"机位结果"引 B-C4，"锁定视图的阶段"引 B-C6）。
3. **同名的两个东西**：本册用全名区分——**曝光意图**（本册产出，L365）与**曝光采样**（生产链，现状 `compiler/src/exposure.ts`）。两者不是一件事，也不共用文件。

## 二、目标模块切分与落点

### 文件落点

目标树给 `scene3d/camera/` 的职责是"投影、取景、路径、跟踪"，`scene3d/lighting/` 是"灯光布置、阴影覆盖、曝光意图"（L128、L129）。七个文件由场景表逐行指定（L372–L378）。本册只加两个入口文件，用途是 01 §五 第六通道要求的"领域公开定义"（落点与字段集见 01 待定 D2）。

| 模块 | 落点 | 现状 | 输入 | 输出 | 设计依据 |
|---|---|---|---|---|---|
| 取景与投影 | `scene3d/src/camera/framing.ts` | 拟设 | 主体包围范围、画幅、焦距、留白、锁定量 | 距离、位置与朝向的可行域、主体占比、裁切与未满足项 | L372 |
| 轨道与运镜 | `scene3d/src/camera/path.ts` | 拟设 | 控制点、张力、闭合、起止、缓动、地表净空请求 | 位置、朝向、滚转、弧长表 | L373、L506 |
| 跟踪与遮挡 | `scene3d/src/camera/tracking.ts` | 拟设 | 动态包围范围、优先级、遮挡物集合、同秒目标与可重建的焦点轨 | 目标点、可见性三态、焦点归属 | L374、L785 |
| 焦点与镜头衔接 | `scene3d/src/camera/focus.ts` | 拟设 | 焦点轨、切点、对焦目标 | 对焦距离、景深参数、切换标记 | L375、L400 |
| 自然光 | `scene3d/src/lighting/daylight.ts` | 拟设 | 太阳方向、开口、受光面范围 | 入射方向、灯描述、受光范围 | L376 |
| 人工布光 | `scene3d/src/lighting/studio.ts` | 拟设 | 主体、明暗关系、光源范围 | 主光／补光／轮廓光的灯描述 | L377 |
| 阴影与曝光 | `scene3d/src/lighting/exposure.ts` | 拟设 | 遮挡体、受光面、曝光意图 | 阴影覆盖范围与贴图尺度、曝光意图值 | L378、L365 |
| 相机公开定义 | `scene3d/src/camera/index.ts` | 拟设 | — | 名称、输入、结果、可用阶段 | 01 §五 第六通道；L128 |
| 光照公开定义 | `scene3d/src/lighting/index.ts` | 拟设 | — | 名称、输入、结果、可用阶段 | 01 §五 第六通道；L129 |

设计没给"提交"一个文件名（L364、L807 只写行为）。本册提议把提交类型放在 `camera/index.ts` 的公开定义里、把提交动作留在宿主，理由是相机对象由宿主持有（L879：相机、渲染器和硬件探测由现有宿主管理），域不该为了写一次相机去持有渲染器。落点争议见待定 D7-2（A1 已冻结的 `Visibility`／`ScreenProjection` 不在其范围内）。

### 现状实读：同一件事有几处在算

这张表是第六节迁移顺序的依据。每一行都是"两处以上各算一遍，或算了没人消费"。

| 计算 | 现状位置 | 实读到的差异 |
|---|---|---|
| 尺度到距离 | `authoring/src/motion/scale.ts` 的 `resolveScale`：`d = h / (2 · framing · tan(fov/2))` | 声明值，注释写明"像素比例是**声明值**，要与实测对照时由调用方另做" |
| 装配镜的机位 | `compiler/src/shot-camera.ts` 的 `solveShotTrack`：距离只来自 `resolveScale`，方向只来自 `view` | 注释写明"主体位于场景原点"是**约定，不是测量**；任一镜缺 `scale` 则整体返回 null |
| 计划式机位 | `authoring/src/solve.ts` 的 `cameraSolve` | 无 `path` 时距离硬编码 6、`fov` 硬编码 35；`dof` 只调用 `cameraDof` 而丢弃返回值 |
| 场景声明的机位 | `scene3d/src/scene-doc.ts` 的 `buildCameraRig`（fixed／path／follow／handheld） | `path` 用 `THREE.CatmullRomCurve3.getPoint`（均匀参数）；`follow` 的 `damping` 折算成距离系数；`handheld` 用 `hash2` 按整数帧 |
| 空间曲线 | `authoring/src/motion/camera.ts` 的 `sampleSpline3` 与 `arcTable` | 自写 Hermite，`tension` 以 `s = 1 - tension` 进切向量，再建弧长表。与上一行的 `getPoint` 不是同一套参数化 |
| 主相机写入 | 见第四节五个写入方 | 组件、宿主轨、场景轨三处写同一台相机 |
| 灯光创建 | `scene-doc.ts` 的 `buildLights`（ambient 恒存 + sun→DirectionalLight + point） | 阴影 `span` 取 `terrainSize × 0.6` 或 14，`mapSize` 1024 |
| 灯光创建（第二条） | `adapters/three-page.ts` 的 `light(kind)` | 位置硬编码 `[3,4,5]` 与 `[-4,2,-3]`，`mapSize` 取 `cfg.shadows.mapSize`（默认 512） |
| 阴影尺度（第三条） | `scene3d/src/direction.ts` | 覆盖 `span` 按 `water.size`、`hall.depth`、`hall.span` 估算，`mapSize` 提到 2048，另加 `normalBias 0.018` |
| 景深 | `authoring/src/motion/camera.ts` 的 `cameraDof` | 只产出 `near/far/cocScale`；`cameraSolve` 丢弃结果，适配器另有 `post.dof` 的 `aperture/focus/range` |
| 曝光 | `adapters/three-page.ts` 的 `renderer.toneMapping`、`compiler/src/color/v1.ts` 的 `toneMapV1(color * toneMappingExposure)` | 应用位置在 08 与合成链；本册只出意图 |
| 响应轨 | `compiler/src/response-track.ts` 的 `bindResponses` 与 `sampleResponses` | 窗口内恒定值、窗口外**无键**；主体缺该数值输入时 `E_ASM_R4_RESPONSE_SLOT_MISSING` |

### 依赖方向

1. **域内不导入编排层**：`camera/` 与 `lighting/` 只走本包相对导入或包根导出，不导入 compiler、runtime、SDK（L193；01 §二 三条不可越过的边界）。
2. **不新建包、不新建渲染器**：适配器已有"最终机位"入口（L190）与反射通道（L512），本册不改这条通道的方向，只改喂给它的值。
3. **提交只能由宿主执行**：相机、渲染器与硬件探测归宿主（L879），域交出的是描述与裁定结果。
4. **结果形状只有一份**：`Visibility`、`ScreenProjection` 在 `schema` 的 `results` 契约（A1），本册不新建同名类型、不重列字段，也不在 `scene3d` 内做本地镜像。

## 三、域内契约

本节八个编号是本册的域内接口。凡涉及跨域语义（身份、六类结果、调度阶段、绑定失败、资源释放、拒绝口径）一律引用 01 的 B-C1–B-C9，本册不重述。C7-5 与 B-C4 的"镜头与屏幕投影"行、B-C6 的"锁定视图"一一对齐。

**A1 之后（2026-12-14 裁定）**：`Visibility` 与 `ScreenProjection` 的数据形状已进 `schema` 的 `results` 冻结契约，本册只保留函数、时序与冲突裁定，不重列字段、不另立同义类型；删字段、丢枚举取值或改类型要另走授权并升主版本。其余六个编号仍是行为口径（函数与顺序），不进 `results`。

| 编号 | 契约 | 语义出处 | 唯一写入方 | 进冻结面 |
|---|---|---|---|---|
| C7-1 | 取景意图与解 | L372、L807 | camera/framing.ts | 否 |
| C7-2 | 路径采样（弧长） | L373、L506 | camera/path.ts | 否 |
| C7-3 | 目标与可见性三态 | L374、L785 | camera/tracking.ts（只出函数） | 是（A1：`results.Visibility`） |
| C7-4 | 焦点与切换标记 | L375、L400 | camera/focus.ts | 否 |
| C7-5 | 机位提交 | L364、L785、L798、L807 | 宿主（求解在 camera） | 是（A1：投影结果即 `results.ScreenProjection`；提交值 `CameraCommit` 不在其中） |
| C7-6 | 光照意图与阴影覆盖 | L376–L378、L365 | lighting/daylight、studio、exposure | 否 |
| C7-7 | 曝光意图 | L365、L1003 | lighting/exposure.ts | 否 |
| C7-8 | 响应轨解析与提交顺序 | L595、L1062 与 01 §八 | 解析在编译期、提交在宿主 | 否 |

### C7-1 取景与投影

〔设计〕由画幅、主体范围和留白求投影、距离与裁剪；宽屏换竖屏时独立量取主体占比（L372）。显式锁定的位置与朝向分别生效，互斥的必需约束报告双方来源（L807）。

〔提议〕接口形状：

```ts
// scene3d/src/camera/framing.ts —— 名字可与实现对齐后调整
export interface FramingRequest {
  subjectId: string
  subjectBounds: Box3          // 来自 03 的包围范围，07 不自己量网格
  aspect: number               // 画幅比，来自 plan 的 width/height
  framing: number              // 主体占画幅高度的比例，(0,1]
  fov: number                  // 度
  lock?: { position?: Vec3; target?: Vec3 }
}
export interface FramingSolution {
  distance: number
  pxPerUnit: number
  subjectPx: number
  overflow: Array<{ reason: 'framing' | 'crop' | 'lock'; required: number; achieved: number }>
}
```

- **复用而不是重算**：距离与像素比的唯一算法是 `resolveScale`（L1005 明写"复用 resolveScale"）。`framing.ts` 只做三件事：把 `FramingRequest` 折成 `ScaleDeclaration`、把锁定量与占比判定成 `overflow`、把结果交给 C7-5。
- **失败边界**：包围盒为空、`framing` 不在 (0,1]、`fov` 不在 (0,180) 分别具名拒绝（现状 `resolveScale` 已抛 `E_SCALE_*`，本册沿用不改码）。锁定量与占比互斥时**不进 `overflow` 的"已达成"分支**，而是产出冲突项交 C7-5 报告（L807）。
- **禁止**：把 `pxPerUnit` 当成实测值。现状注释已写明它是声明值；要与画面比对必须独立重投影（L372 的验收动作）。

### C7-2 路径与运镜

〔设计〕从路径、速度与地表净空求相机位置、朝向和滚转；越过山脊不穿地，路径退化时朝向稳定（L373）。空间曲线优先用 Three 的曲线与向量工具，固定控制点曲线移到挂载期，先核对张力定义、端点、闭合和弧长参数化（L506）。

〔提议〕接口形状：

```ts
export type PathSpec = (
  | { points: Vec3[]; tension?: number; closed?: boolean }
  | { curveId: string }
) & {
  metric: 'local' | 'world'
  ease?: 'linear' | 'inOut'
  from?: number
  to?: number
  clearance?: number // 最小净空（米），查询在绑定时注入
}
export interface PathSample { position: Vec3; forward: Vec3; roll: number; s: number }
export function samplePath(spec: PathSpec, curve: CurveQuery, s: number, seconds: number): PathSample
```

- **弧长口径必须只保留一份**：现状有两套（`scene-doc` 的 `getPoint` 均匀参数、`camera` 的 Hermite + 弧长表）。本册选择"归一化弧长进、位姿出"，因为作者表达的是"推进三米""环绕一圈"这类**沿路径的距离**（L361），不是参数 t。迁移时以现有 `sampleSpline3` 的张力语义为准（`s = 1 - tension`），并在用例里固定端点、重复点、闭合三个行为（L506 的核对清单）。 控制点输入由 03 构造曲线，引用输入由绑定层直接读取同一 CurveQuery。07 只做时间映射、姿态和净空，用 sampleAt 取同秒世界值，不另造弧长表。
- **进度口径只有一个**：路径的 `s` 来自镜头进度 = 局部帧 ÷ max(1, 帧数−1)，限定在 0 到 1（L875；时钟字段见 01 的 B-C1）；末帧构图与物理秒数分开，不把物理时间拉伸到末帧。
- **冷定位只靠时钟与声明**：任意帧直接进入时由声明和时钟重建位姿与曲线，不读上一帧、不依赖上一镜头的运行对象（L365、L718）。
- **净空是查询不是求解**：地形命中归 03（L819），`path.ts` 只把净空请求转给 `terrain/query` 并在不足时抬高或报告。
- **退化**：控制点重合导致零弧长、`forward` 与 `up` 平行导致朝向不定，都要有具名结果；设计未写具体兜底值，进待定 D7-6。

### C7-3 跟踪与遮挡

〔设计〕按动态包围范围、优先级和遮挡求目标点与可见性；主体交叉或暂时消失时检查焦点归属（L374）。仅能判断视锥内外时不得声称已判定遮挡；若需要深度证据，消费者要等对应深度通道完成（L785；该通道由宿主渲染侧提供，03 不生产）。

〔已定 · A1〕可见性三态的形状已冻结在 `schema` 的 `results` 契约（`Visibility`，三态与取值即本册原定义，01 册 §四原样收录）：`camera/tracking.ts` 只出计算函数并引用该类型，不在本地声明第二份，也不在 `scene3d` 内做镜像。

```ts
import type { Visibility } from '@framegantry/schema'
// 输出形状见 results.Visibility（A1），本册不重列字段
export function visibilityOf(input: {
  subjectId: string
  view: CameraCommit // 已提交的实例、视图与源秒
  worldPoint: Vec3
  occluders: OccluderQuery | null
  depth?: DepthChannel         // 宿主渲染侧的深度通道；03 不产，缺省即无深度证据
                              // 形状随 D7-7 裁定后定义，不进 results 冻结面
}): Visibility
```

- **输入来自谁**：同帧 `WorldBounds`、`SurfaceQuery` 的射线命中与遮挡体集合来自 03；主体当前提交点来自 04（L663"摄影读取实际掌心"，L1071 的反例是"摄影读取期望点而非实际掌心"）。**深度证据不向 03 索取**：它属渲染／宿主侧，启用时读宿主提供的深度通道（L785 的"深度通道"指这一条）。07 不遍历场景树猜对象（L716）。
- **失败边界**：求机位时只用候选视线和 03 的几何查询，禁止等待尚未绘制的本视图深度。提交后可用同视图同秒深度或完整遮挡查询判可见性。两者都缺、证据冲突或仅知视锥关系时返回 unknown。深度结果不得反写本次机位。
- **焦点归属**：多主体交叉时按优先级定归属，归属变化要在 C7-4 产出切换标记，而不是在跟踪里直接改对焦距离。

### C7-4 焦点与镜头衔接

〔设计〕按焦点轨和切点求焦距相关参数、对焦距离与切换标记；切镜首帧不延续上一主体的对焦状态（L375）。景深、运动模糊、时域抗锯齿消费焦点、深度、运动轨迹和切镜标记（L400）。

- **复用**：对焦距离到景深参数的换算沿用 `cameraDof` 的语义（`near = max(0.01, focus - range/2)`、`cocScale = aperture/focus`），本册不新造第三套景深公式。现状 `cameraSolve` 调用后丢弃返回值，属于"算了没人消费"，迁移时改成显式交出（L400 的消费者在 08）。
- **切镜首帧**：焦点状态是**不继承**的；硬切时清空上一主体的对焦状态，并按 L933 的口径在切点清理不应跨镜的历史（历史的持有方在 08 的时域通道）。
- **失败边界**：焦点目标不存在、对焦距离非正、切点落在区间外，分别具名拒绝；不得回落到"上一个有效焦点"（这会正好制造 L375 禁止的延续）。
- **冷定位与切镜同时发生**：先按冷定位从声明重建，再套切点标记，不从上一镜头继承任何对焦或景深状态（L365、L375）。

### C7-5 机位提交（一次提交）

这是本册的主线，单独在第四节展开。这里只固定形状：

```ts
export interface CameraLock { position?: Vec3; target?: Vec3; fov?: number; roll?: number }
export interface CameraPose {
  position: Vec3
  target: Vec3
  up: Vec3
  fov: number
  near: number
  far: number
  focus?: number
}
// 生产时间表为各源视图分别产生请求
export type CameraTransition =
  | { kind: 'none' }
  | { kind: 'cut' }
  | { kind: 'dissolve' | 'wipe'; side: 'from' | 'to'; span: [number, number]; curve: string }
export interface CameraCommit {
  instancePath: string
  viewId: string
  seconds: number // 源采样秒，含子帧
  pose: CameraPose
  transition: CameraTransition
  source: 'shot-track' | 'camera-plan' | 'scene-spec'
}
export interface CameraConflict {
  code: 'E_DOMAIN_CAMERA_LOCK_VS_FRAMING' | 'E_DOMAIN_CAMERA_TWO_SOURCES' | 'E_DOMAIN_CAMERA_LATE_WRITE'
  sources: string[]   // 至少两个：谁的什么要求
  detail: string
}
```

错误码命名按 01 待定 D4 的 `E_DOMAIN_<域>_<情形>` 规则，编号本身进待定 D7-3。

- 普通采样为 none。叠化与斜擦的两侧各有独立视图键、源秒与提交，生产链按唯一时间表合成。硬切只在换源边界清历史，闪白亮度包络不自动构成切镜。
- 帧号统一解释成硬切的旧逻辑由 01 媒体生产在转场契约切换时删除，C7-S6 只切换机位写入方。
- **投影结果。** `CameraCommit.seconds` 在片段内部保留源采样秒。先核对记录、片段、视图和源样本一致，随后在跨实例出口按[生产者时钟](computation-foundation.md#片段到源时间的映射)生成 `ScreenProjection.seconds`。两者时基不同，禁止直接比较大小或以改时间戳修补错读。提交本身不跨实例传递。

### C7-6 光照意图与阴影覆盖

〔设计〕自然光以环境给出的太阳方向和开口求入射方向与受光范围，天空和物体投影的光向一致（L376）；人工布光从主体、明暗关系和光源范围求主光、补光与轮廓光，移除某一光源时核对高光和暗部贡献（L377）；阴影按遮挡体、受光面与曝光意图求覆盖，移动主体不丢失阴影（L378）。由光向、主体和受光面范围求主光、补光与阴影相机（L365）。

〔提议〕光照产出**描述**而不是 Three 对象：`LightPlan` 给方向或位置、颜色、强度、是否投影、阴影相机范围与贴图尺度；由适配器创建对象并登记资源（B-C8 的创建者即释放者）。灯对象归属见待定 D7-4。

- **阴影覆盖要跟着主体走**：现状三处 `span` 都从布景尺寸估算（`terrainSize × 0.6`、`water.size／hall.span`、`cfg.shadows` 默认），L531 已把这条判成缺陷——"阴影覆盖按大厅和水面尺寸估算，忽略偏心主体"。目标是"以可见主体和投影对象范围求阴影覆盖"。
- **光向只有一个来源**：现状 `scene-doc` 从 sun 灯反推 `root.userData.sunDirection` 再喂水面，等于"灯光反推环境"。设计把方向来源放在环境（L376），迁移方向见第八节 B-5。
- **镜面对应点**：反转光向后，主画面与镜面画面里同一标记点的投影必须互为镜像，用独立重投影算、不靠像素猜；镜面通道由 08 提供（L512），07 只保证两侧读同一份提交（L364、L366）。
- **失败边界**：没有太阳方向、开口与受光面范围为空、阴影相机近远面相交，分别具名拒绝；不得回落到固定光位（现状 `three-page` 的 `[3,4,5]` 就是这种回落）。

### C7-7 曝光意图

〔设计〕摄影域决定曝光意图，材质与合成链指定唯一应用位置（L365）；色块只应用一次曝光（L378）；曝光写入位置由材质与视觉效果收敛（L1003）。

- **本册只产出意图**：一个作用范围（整片／图层／区域）加一个意图值，交给 08 的合成链；07 不写 `renderer.toneMapping`、不写 `toneMappingExposure`、不改 shader 常量（这些位置现状在 `three-page.ts` 与 `color/v1.ts`，属 08 与生产链）。
- **验收口径**：能证明"意图只产生一份"，不能证明"画面曝光正确"——后者要 08 与合成链的证据（L387 的"定位重复曝光或颜色转换"）。
- **禁止**：把 `runtime` 的曝光采样当成曝光意图的消费者。它们一个按快门区间取时间样本、一个给亮度意图，名字相同（见第八节 B-7）。

### C7-8 响应轨的解析与提交顺序

01 §八 文件级边界"平面响应"行把这件工作切成两半：曲线与响应实现 `authoring/src/motion/response.ts` 归 02，`compiler/src/response-track.ts` 的**解析与提交顺序**归 07。本册按此执行，不写曲线算法。

〔设计〕能静态求出的响应轨由编译器调用所属领域并交给宿主（L595）；验收时固定速度、相机、主题和采样时刻，在非饱和区间只改曲线增益，检查尾迹长度与透明度按约定变化而主体位置不变（L1062）。

〔现状〕`bindResponses` 在装配期做三件事——按 `shot.subject` 找实例、从实例声明的数值输入取绑定值、取不到就报 `E_ASM_R4_RESPONSE_SLOT_MISSING`；`sampleResponses` 把窗口内每帧算成 `byInstance[path][frame]`，**窗口外该帧没有键**（注释明写"不是 0"）。宿主逐帧注入 `ctx.response`。

〔提议〕顺序固定为四步，不允许第二遍：

1. 装配期解析一次（沿用 `bindResponses` 的拒绝口径，不新增码）。
2. 采样期按帧查表（沿用 `sampleResponses` 的结果形状）。
3. 宿主在 `drawAt` 之前注入，与现状一致。
4. 组件只读，不缓存跨帧值，不自带封顶常量（现状注释已写"曲线、gain、cap 全部来自声明"）。

- **失败边界**：窗口外必须是"无键"，不能补 0；主体缺该输入必须是拒绝，不能用别的槽位顶替（现状已如此，本册只把它写成契约测试）。
- **禁止**：在组件里重新实现曲线（这会让"只改增益"同时改变主体位移，L1062 的反例正是这个）。

## 四、机位所有权的收口

### 现状：五个写入方，三条生效链

| 写入方 | 位置 | 写入时机 | 现状后果 |
|---|---|---|---|
| W1 组件 | `host-template.ts` 把 `ctx.camera = o.threeApi.camera` 交给组件；仓内 13 个 shots 组件用 `camera.position.set` 写主相机，`orbit` 另用逐分量赋值（`st.camera.position.z =`） | 组件回调内，每帧 | 组件可写主相机；至少 14 处各写一次 |
| W2 宿主轨 | 同文件：`drawAt` 之后、`render` 之前应用 `CAMERA_TRACK` 的 `position/target/fov` | 每帧，W1 之后 | 静默覆盖 W1（设计 L495 描述的就是这个顺序） |
| W3 镜头对象轨 | 组件在 `mount` 里 `el.take = ctx.scene3d.direct(ctx, shot)`（`direction.ts` 的 `direct` 从 ctx 取 `camera`），在 `drawAt` 里 `el.take.setFrame(frame)` 按 `CameraSpec` 写 `ctx.camera`；仓内调用方是 examples 的 `gallery` 与 `pool` | 组件回调内，与 W1 同段 | 与 W1 互为最后写入者，两者都被 W2 覆盖；它不是「无调用方」的独立轨（实读 `direction.ts` 的 `direct` 与两处 `ctx.scene3d.direct` 调用） |
| W4 计划轨 | `assembly.ts` 把 `camera.plan` 交给结构记录，`structure-record.ts` 用 `cameraSolve` 求解并归并 | 编译期 | **不进画面**：声明了 plan 也不影响提交，只影响记录 |
| W5 反射相机 | `adapters/planar-reflection.ts` 的 `reflectionPasses` 从传入 camera 复制镜像相机 | 每帧绘制前 | 读到的是 W1–W3 的最终结果，取决于顺序 |

三处直接后果，都能在设计里找到对应句子：

1. **最后写入者获胜**：L363 要求"消除多个回调在同一帧覆盖机位的行为"，L807 要求"移除组件对同一主相机的再次赋值"。
2. **记录与画面脱节**：L809 要求"结构记录分清作者要求与实际采用的机位……运行时按相同身份核对最终视图"。现状 W4 只进记录，W2／W3 只进画面，两者从未按同一身份对过一次。
3. **派生消费者读到的不是唯一值**：反射（W5）、HUD 投影、景深各自读当前 camera；L364 要求"反射相机由最终机位派生"，L798 要求"反射派生相机与 HUD 读取同一时刻的最终视图"。

### 目标：一次提交的四个阶段

```mermaid
flowchart LR
    A[组件 drawAt：只声明意图] --> B[camera 求解：framing/path/tracking/focus]
    B --> C[CameraCommit 按实例、视图和采样秒各一次]
    C --> D[宿主单点提交 position/quaternion/fov/near-far]
    D --> E[派生：反射相机]
    D --> F[派生：屏幕投影与标注]
    D --> G[派生：景深参数交 08]
    D --> H[适配器绘制]
```

| 阶段 | 谁做 | 产物 | 禁止 |
|---|---|---|---|
| 准备 | 组件在 `mount` 选预设与目标；镜头绑定对象、预计算静态曲线（L783） | 绑定量、锁定量、静态弧长表 | 两个 `mount` 相互等待 |
| 求值 | 摄影按局部时间求根、姿态、遮挡与环境（L784） | 一个 `CameraCommit` 与冲突清单 | pose 提交多次；按整数帧命中子帧缓存 |
| 提交 | 宿主写一次相机并 `updateMatrixWorld`（L807、L785） | 可被子帧与派生读取的最终视图 | 提交后任何写入 |
| 派生与绘制 | 反射（L364）、投影（L746、L798）、景深（L400）、适配器（L190） | 镜像相机、屏幕点、景深参数、像素 | 派生方反推机位，或改写主相机 |

宿主先收集意图并求值，再提交、派生、绘制。旧 `drawAt` 里依赖最终相机的操作随提交点一起移到派生阶段。普通帧、双视图、转场两侧和同帧多个快门样本分别核对身份与提交次数。

### 派生消费者各有自己的口径

- **两套投影可以并存**（L807）。平面域与空间相机保留各自投影：投影消费者必须声明用哪一套（空间提交或平面投影），输出带投影身份；混用时报告双方来源，不做隐式换算。屏幕锚点一律取最终机位之后的投影，不得复用上一帧（L746）。
- **独立 HUD 实例不自己解机位**（L717）。同一实例内的叠加直接读本次提交；独立 HUD 走 01 的 B-C3／B-C7 显式依赖，引用规范实例路径、局部对象 ID 与结果名，只拿值不拿 Object3D 或上下文。「两个不同机位的镜头与 HUD 并存」是验收用例：标注只跟随选定主体，卸载一方不破坏另一方（L866）。现有绑定允许显式声明的 `ScreenProjection`，不开放机位对象。
- **相机与其它锚点共用变换**（L794）。机位的位置与朝向和手腕、道具用同一套世界变换与身份，但点、方向、法线的变换差异要显式写出：位置可套平移，方向与法线不得套平移。

### 冲突裁定

| 冲突 | 裁定 | 依据 |
|---|---|---|
| 锁定位置与尺度取景（要占比 0.75 就得到某个距离） | 位置锁定生效，占比记为未满足，双方来源都进冲突清单 | L807「显式锁定的位置与朝向分别生效，互斥的必需约束报告双方来源」 |
| 锁定朝向与跟踪目标 | 朝向锁定生效，跟踪只在未锁定量内补 | L785「自动构图只补未锁定量」 |
| `camera.plan` 与镜绑定轨同帧不同值 | 两条都是必需时按上一条报双方；只有一条必需时另一条降为参考 | L807；归并口径沿用现状 `structure-record.ts`（一致去重、不一致记 conflicts 并降级，不择一） |
| 两条轨都声明硬切在同一帧 | 取并集，不重复记切点 | 现状 `withDeclaredCuts` 口径；L933 |
| 切点与焦点切换同帧 | 切镜首帧不继承对焦状态 | L375 |

### 检测"提交后再写"（提议）

三条一起用：

1. **取消可写通道**：组件上下文不再暴露可写的主相机，改为只读查询（现状 `ctx.camera = o.threeApi.camera` 是可写引用）。迁移范围见第五节。
2. **实际绘制核对**。提交后记录相机身份、世界和投影矩阵、视场角与裁剪面。在实际绘制入口对照使用的相机及更新后的矩阵，覆盖只改 FOV、换对象及后写变换，报告来源。独立重投影已知标记并与解码帧比较，另测只改结构记录。
3. **记录对照**：把作者声明（要求）与本次提交（实际）按同一实例身份写进结构记录，再由独立重投影核对（L809）。这条是唯一能抓"记录写对了但画面不是它"的手段。

### 必须能失败的反例

| 反例 | 期望 |
|---|---|
| 只改结构记录（把记录里的机位换成别的），画面不动 | 核对必须报偏差；不报说明核对读的是记录而不是提交结果 |
| 提交后组件再写一次相机 | 帧末校验报 `late-write`；不报说明只读了 `CAMERA_TRACK` 的长度 |
| 组件自设机位、装配没有轨 | 画面用组件机位，但记录必须标"未声明机位"，不能记成 confirmed |
| 锁定位置与占比互斥 | 冲突清单里有两个来源；只有一个来源说明裁定把另一方吞了 |

## 五、与现有实现的替换与单点切换

### 文件处置

| 文件 | 处置 | 保留什么 | 判据 |
|---|---|---|---|
| `authoring/src/motion/scale.ts` | 保留 | `resolveScale` 是唯一的尺度到距离算法 | L1005 明写复用；02 拥有声明侧 |
| `authoring/src/motion/camera.ts` | 保留声明，空间解迁出 | `cameraRig`／`cameraPath`／`cameraDof`／`cameraMatch` 与四个 MemberSpec 仍在 authoring（L104 把"镜头意图"放在 authoring/motion） | 迁移后 scene3d 不得再复制一份 Hermite 张力语义（L506） |
| `authoring/src/solve.ts` 的 `cameraSolve` | 迁出空间解 | 装配路径改用 `camera/` 求解；authoring 是否保留静帧用途见待定 D7-3 | L168「空间解归 scene3d 的 camera 与 lighting」 |
| `compiler/src/shot-camera.ts` | 保留"轨道解析"，产出改为提交输入 | 镜绑定到尺度、方向、切点的解析 | L168「保留轨道解析和提交」 |
| `compiler/src/response-track.ts` | 保留解析与拒绝 | `bindResponses`／`sampleResponses` 的名字与拒绝码 | 01 §八 平面响应行 |
| `compiler/src/host-template.ts` | 改为唯一提交点 | 收集 → 求值 → 提交 → 派生 → 绘制 的顺序 | L495、L807 |
| `scene3d/src/scene-doc.ts` 的 `buildCameraRig` | 迁出 | 只留解析与构建入口 | L161「相机、天空、水面和灯光按下游任务迁出」 |
| `scene3d/src/direction.ts` | 删布景相关灯位与阴影尺度 | 只留实例、时钟、对象引用、采样顺序、资源登记 | L522、L166 |
| `adapters/three.ts`／`three-page.ts` | 灯与阴影参数改由 `LightPlan` 喂 | 适配器仍是唯一建对象与登记资源处 | L190、B-C8 |
| `adapters/planar-reflection.ts` | 改为只读提交结果 | 镜像相机的派生 | L364、L512 |
| `authoring/src/vendor-entry.ts` | 按 D7-3 处理 `camera: cameraSolve`，另核对 `solveCameraDoc` | `compiler/src/structure-record.ts` 同步迁移预测消费者 | 不混用两条绑定 |
| `schema/src/results.ts`（01 的 A1 落点） | 不在本册改动范围 | 本册只 import `Visibility`／`ScreenProjection`，不落 schema 文件 | A1 冻结字段；删字段、丢枚举、改类型另走授权并升主版本 |

### 单点切换四步

1. **建新模块并做行为对照**：新模块先不接消费者，用同一输入对旧输出逐帧比对（距离、位姿、切点、焦点）。差异必须先解释清，不能"跑起来差不多"。
2. **切换消费者**：`assembly.ts`（解析与计划）、`shot-camera.ts`（产出）、`host-template.ts`（提交）三处一起改，因为它们共享同一个 `hostTrack` 形状。
3. **删除随各步出口执行，不集中收口**：S3 删无 `path` 的兜底、S4 删第二套曲线参数化、S5 删单镜分支与重复位姿写、S6 删宿主覆盖与 `ctx.camera` 可写暴露、注入及本册两件组件的自设机位、S7 删三处阴影估算。每一步的出口都含本步负责的删除，本步没删完就不算完成。
4. **同步夹具与文档**：契约测试、场景测试、结构记录断言与说明页同一次改完；保留的入口要有实际职责，只剩转发就删（01 §六 判定口径）。

每步的回退点都是回到该步之前的提交：第 1 步没有消费者，可直接丢弃；第 2 步必须三处一起回退（只回退一处会留下两个提交者）；第 3 步之后回退要连夹具一起回退，否则测试仍按旧行为断言。

### 组件侧的迁移范围

L974 只把 `asset3d`、`modeldoc`、`orbit`、`product-stage`、`prop`、`vehicle`、`scale-flight` 这一组的"重复环绕、跟踪、摆动、主体占屏比"交给摄影与运动模块，并明确"保留产品灯位、道具类别和展示风格"。落到现在这 14 处主相机写入上，**本册只负责两件的机位改造**：`product-stage`（`camera.position.set`）与 `orbit`（`st.camera.position.z =` 逐分量写）。`scale-flight` 现状不写相机，被点名的是"主体占屏比"，因此改的是尺度来源（改由 C7-1 解），不是提交。

其余 12 处本册删不掉也认领不了，列为**跨册待认领**：`character`／`character-action`（04）、`modeldoc`／`asset3d`／`terrain-flyover`／`scene-dunes`／`scene-gorge`／`prop`（03）、`water-surface`／`sky-environment`（06）、`game-race`／`vehicle`（05）。**需 03／04／05／06 与 07 同批删除，否则唯一提交不成立**：只要还有一处写主相机，L807 的「移除组件对同一主相机的再次赋值」就没有落地，S6 只能判失败。这条分派是**本册的提议**，设计只按组点名、未逐件指派；01 会把归属写进它的归属表，本册只登记待认领清单与「未认领即不成立」的判据（见第八节 B-1）。

## 六、开发顺序与验收出口

### 按表演记录和视图交接

1. **C7-S1 至 C7-S4。** 基于 [投影模块](../../packages/engine/scene3d/src/camera/projection.ts) 与 Three 矩阵、相机和曲线运算扩展。03 提供真实范围与遮挡，05 给有时间的主体轨迹。先用机械目标，按需接 04 最终掌心。引擎自研安全区、硬锁、构图代价、可行性报告与连续性，不绕过显式机位锁。
2. **C7-S5、C7-S6。** 采集时由控制器保存玩家看到的视图版本。重放直接读已解析动作，不以反打视图重新解析。摄影只给候选、代价与失败原因，编排层按必看事实选镜，宿主唯一提交。用遮住插槽的产品特写验证导演会淘汰不可用机位。实时控制不能依赖未来接合。
3. **C7-S6 与 02 联验。** 宿主保留每个片段、视图及采样的锁定记录，按源秒取主体后才投影。半速硬切在输出第 12 秒取源第 4 秒，投影生产者从 12 或 10 秒开始时分别交局部 0 或 2 秒。叠化读源 4 和 8 秒，用两个具名输出反序查询。切断其中一侧不得取另一侧历史或遮挡证据。
4. **C7-S7、C7-S8。** 对同一光源和机位，核对最终像素、阴影、反射派生、HUD 及曝光意图的唯一消费者。交给 08 的是同一采样的视图和意图。用 [投影契约测试](../../tests/contract/domain-projection.test.ts) 与实际捕获分别验数学结果和可见效果。

前置是 01 的 M1–M4 与实际取景所需的空间及轨迹结果。人物依赖只阻塞人物联验。每一步按独立重投影、实际消费与可复算结果验收，不填未定阈值。

| 步骤 | 交付 | 出口命令 | 通过判据 | 假通过反例 | 回退点 |
|---|---|---|---|---|---|
| C7-S1 | 写入方与读取方台账 | `rg -n "camera\.(position\|lookAt\|quaternion\|fov\|up)" packages components` 与 `rg -n "CAMERA_TRACK\|poseAt\|cameraSolve\|solveShotTrack" packages` | 台账覆盖第四节五个写入方与三类派生消费者；每条给文件、符号、帧内时机 | 只查 `position.set`，漏 `lookAt`／`fov`／`quaternion`／`up` | 无（只读） |
| C7-S2 | `camera/index.ts`、`lighting/index.ts` 与类型 | `npm run typecheck`、`npm run depcruise` | 类型通过；依赖规则无新增例外；scene3d 不出现 compiler 导入，也不出现 `Visibility`／`ScreenProjection` 的本地声明（A1） | 用 `ts-ignore`、新增 depcruise 例外，或在 `scene3d` 复制一份同名类型把越界放过 | 删除两个入口文件，无消费者 |
| C7-S3 | framing 接 `resolveScale` | `node --test --experimental-strip-types tests/unit/scene3d/camera-framing.test.ts` | 与 `resolveScale` 的 `distance／pxPerUnit／subjectPx` 逐帧相等；横竖画幅下由独立重投影复算占比（L372）；删除 `cameraSolve` 无 `path` 时距离 6／`fov` 35 的兜底 | 用缺省 `fov 35` 顶替声明值；把 `pxPerUnit` 当实测 | 回到 C7-S2 完成时的提交 |
| C7-S4 | path 弧长参数化 | `node --test --experimental-strip-types tests/unit/scene3d/camera-path.test.ts` | 同一移动导轨撤去人物后仍按原曲线取景，不建骨架。直线三点、非均匀点距、重复点、闭环、退化五组行为固定（L506）；端点与首尾速度可复算；删除 `scene-doc` 的 `catmull` 均匀参数路径，只留 `camera/path.ts` 一套 | 用 `getPoint` 均匀参数冒充弧长；闭合时补一个与首点重复的点 | 回到 C7-S3 完成时的提交 |
| C7-S5 | tracking 与 focus | 同上两类用例文件；遮挡用例依赖 03 的查询夹具 | 主体交叉与暂时消失时焦点归属正确（L374）；切镜首帧不继承（L375）；无射线与深度证据时只能报 `unknown`；删除单镜 `cameraRig(distance: 6)` 分支与 `scene-doc` 里重复的 `follow`／`handheld` 位姿写 | 用视锥内外冒充遮挡（L785 明令禁止） | 回到 C7-S4 完成时的提交 |
| C7-S6 | 一次提交与冲突报告 | `npm run test:contract`、`node --test --experimental-strip-types tests/unit/compiler/structure-merge.test.ts` | 第四节四个反例全部能被捕获；`camera.plan` 与镜绑定轨同帧不同值时冲突清单有两个来源；删除宿主 `CAMERA_TRACK` 覆盖、`ctx.camera` 可写暴露、按 D7-3 核定的旧注入与第五节本册两件组件的自设机位（L807） | 断言 `CAMERA_TRACK` 长度或 console 计数（不证明消费） | 回到 C7-S5 完成时的提交 |
| C7-S7 | daylight／studio／exposure | `node --test --experimental-strip-types tests/unit/scene3d/lighting.test.ts` | 反转光向、移除补光、移动主体不丢阴影（L366、L378）；曝光意图只产出一次且无应用点；删除 `buildLights` 的固定 `span`／1024、`direction.ts` 的 2048 覆盖与 `three-page.light()` 的硬编码位置 | 只改主题 token，lighting 没有消费者（token 变化被误当能力） | 回到 C7-S6 完成时的提交 |
| C7-S8 | 收口与删除 | `npm run typecheck`、`npm run depcruise`、`npm run test:contract`、`npm run md:lint`（改字段表才跑 `npm run spec:sync`） | 旧入口全部删除或仍有实际职责；本册两件组件的自设机位已删、12 处跨册待认领有书面认领结论；文档与夹具同步 | 旧入口只做转发仍留着（01 §六 判定：只剩转发就删） | 回到 C7-S7 完成时的提交 |

三条统一的判据纪律：

1. **不得用阈值冒充判据**。占比、遮挡、曝光的阈值未裁定（01 待定 D5、本册 D7-6），本阶段的出口只允许"与解析解相等""与独立重投影一致""三态取值正确"这类可判定形式。
2. **不消费不算完成**。每个模块都要有一个"切断消费者后仍能发现断点"的用例（01 §十 第 3 条的同一口径）。
3. **分开报告证据。** 纯求解、宿主提交、真实捕获与最终解码分别验收。未跑设备路径时不得宣称实际可见或画质达标。

## 七、待定

每条都是设计没有写、而开工必须用到的决定。建议默认值标为"建议、未裁定"：它只让步骤有口径可依，不构成对设计的补充。

| 编号 | 缺什么 | 影响 | 谁定 | 建议默认值（建议、未裁定） | 受影响文件 |
|---|---|---|---|---|---|
| D7-1 | 装配相机（`camera.shots` 的 `scale／view`、`camera.plan`）与场景相机（`scene-doc` 的 `CameraSpec`：`fixed／path／follow／handheld`）是否合并成一份意图 | C7-S2、C7-S6 | 用户（改冻结字段需授权） | 两处输入都保留，合成到同一 `FramingRequest／PathSpec` 适配层，宿主仍只提交一份；不新增作者字段 | `scene-doc.ts`、`assembly.ts`、`schema/assembly.ts`（若改字段） |
| D7-2 | 一次提交的落点与冲突记录的形状（设计只写行为，未给文件）。**范围已收窄（A1）**：`Visibility` 与 `ScreenProjection` 已进 `results` 冻结契约，不在本项内 | C7-S6 | 用户 | 只定 `CameraCommit`／`CameraConflict` 的落点：类型放 `camera/index.ts`，提交动作在 `host-template.ts`，冲突走结构记录现有的 `conflicts` 通道；不新建文件、不新增记录字段、不碰 `results` 的冻结字段 | `camera/index.ts`、`host-template.ts`、`structure-record.ts` |
| D7-3 | `cameraSolve` 与公开注入的归属 | C7-S2 前核对，S6 同批切换 | 用户 | 先把 `compiler/src/structure-record.ts` 的预测接到统一求解入口，保留预测与实测的区别。核对导出、组件、生成物与 SDK 后移除被替代的实现和注入。独立核对 `solveCameraDoc`，禁止按键名批量删除 | `authoring/src/solve.ts`、`authoring/src/index.ts`、`authoring/src/vendor-entry.ts`、`compiler/src/structure-record.ts`、`sdk/api/src/describe.ts` |
| D7-4 | 灯对象由谁创建：域内建 Three 对象，还是域出描述、适配器建 | C7-S7 | 用户 | 适配器创建、域出 `LightPlan`（与现状 `light(kind)` 通道对齐，资源所有权落创建者） | `three.ts`、`three-page.ts`、`scene-doc.ts` |
| D7-5 | 强度与焦距的单位：现状主题 `light.*.intensity` 无量纲，设计写"光强""焦距"未给单位 | C7-S7 | 用户（公开字段属冻结面） | 内部统一 `fov` 度、强度沿用主题无量纲值；不新增焦距 mm 字段 | schema 冻结面、主题 token |
| D7-6 | 阴影覆盖策略与退化兜底：单张贴图还是级联、`span` 怎么跟随主体、路径退化时朝向取什么 | C7-S4、C7-S7 | 用户（新增后端能力与阈值需授权） | 单张阴影贴图按受光范围定 `span`；朝向退化取同一声明曲线上可从源秒独立重建的有效方向，无解拒绝并报告；级联与分辨率策略另立项 | `lighting/exposure.ts`、`direction.ts` |
| D7-7 | 遮挡证据等级：03 只给射线命中与遮挡体集合；深度证据是否启用、走哪条深度通道未定 | C7-S5 | 用户 | 三态输出；拿到射线命中、或拿到宿主深度通道的证据，才升到 `visible／occluded`，否则 `unknown`。03 不产深度，深度不由 03 交付 | `camera/tracking.ts`、03 的 `SurfaceQuery`／`WorldBounds`、宿主的深度通道 |
| D7-8 | 手持噪声与子帧：现状按整数帧 `hash2`，子帧规则在 01 待定 D9 | C7-S4 | 用户 | 噪声走 B-C2 子流、按整数帧取值；子帧按 01 D9 裁定后同步 | `camera/path.ts`、`scene-doc.ts` |
| D7-9 | 组件侧机位意图怎么表达：清单字段还是只走装配 `camera.shots／plan` | C7-S8 | 用户（改清单属冻结面） | 先只走装配声明，组件不自带机位字段；需要时按组件扩展记录，不扩中央字段 | 组件清单 schema、`components/shots/{orbit,product-stage,scale-flight}` |
| D7-10 | 两套投影（平面与空间并存，L807）如何标注与选择：投影身份写在消费者调用侧还是作者字段 | C7-S5、C7-S6 | 用户（进作者字段即改冻结面） | 只在消费者调用侧声明投影身份，输出带身份标签；不新增作者字段。需要作者选择平面或空间投影时另立授权 | 投影消费者的调用参数、`schema` 冻结面 |

由实现者自定、不需要裁定的：模块内函数命名、测试文件命名（按现有 `tests/unit/<包>/` 结构）、`out/` 台账格式、日志字段拼写。

## 八、与其它份的边界

以下每条都会在开工时立刻碰到。前四条是**归属已定但落地要配合**，后四条是**归属有缝或同名冲突**，缝都记在这里，不擅自扩大或缩小本册范围。

| 编号 | 对方 | 缝在哪 | 建议处置 | 需要谁确认 |
|---|---|---|---|---|
| B-1 | 01 | 01 §九 把 §代码去向与过拟合风险 · L516–L532 整节归 01，但 L531 行的处置（正式相机轨只解析一次、镜像／景深／视锥／屏幕构图消费相同位姿、以可见主体求阴影覆盖）只有本册能落地；L522 行同理 | 在 01 该节补一句"L531 与 L522 的相机、灯光、阴影子句在本册 §五 落地"，并把 L974 那组组件的逐件归属写进 01 的归属表；本册不复制整节 | Bunny（跨册一致性） |
| B-2 | 02 | `authoring/src/motion/camera.ts` 的 `cameraPath` 与 `scene-doc` 的 `catmull` 是两套参数化；设计 L506 要求"三维侧优先用 Three 曲线"又要求"纯二维路径继续支持无 Three 的静帧入口" | 声明与静帧入口留 02；空间求解在 03 的 `geometry/route.ts` 共享弧长查询；两份实现的存在要在用例里显式对照，不允许 scene3d 再复制第三份 | 02 主笔 |
| B-3 | 03 | 跟踪与净空读同秒包围范围、表面和遮挡体，导轨读 CurveQuery | 无遮挡证据时只能报 unknown，必需路径或净空查询缺失时报绑定失败。深度归宿主通道 | 03 主笔 |
| B-4 | 04 | 跟拍读"最终掌心"（L663），但掌心的提交时机与残差口径在 04；L1071 的反例是"摄影读取期望点而非实际掌心" | 04 先提交掌心与残差，07 之后采样；07 不得用期望点代替，也不得反向写回手部（L662） | 04 主笔 |
| B-5 | 06 | 太阳方向现在是"灯反推环境"：`scene-doc` 从 sun 灯算 `root.userData.sunDirection` 再喂水面；设计把方向来源放环境（L376），天空与大气归 06（L356） | 06 拥有太阳方向（含时间与海拔），07 的 `daylight.ts` 消费；删除灯反推这条依赖 | 06 主笔 |
| B-6 | 08 | 曝光意图与应用位置（L365、L1003）、反射相机与反射通道（L364、L512）、景深采样与焦点（L400） | 07 只出意图、焦点、切镜标记与 `CameraCommit`；08 应用且不得从场景反推机位；两侧的契约测试共用一个夹具 | 08 主笔 |
| B-7 | 01 媒体生产 | 快门权重和曝光意图分离 | 生产链采样，07 提交意图，08 应用一次 | 01 |
| B-8 | 02（响应） | 01 §八 已定 response-track 的解析与提交顺序归 07、`authoring/src/motion/response.ts` 归 02；但 `resolveResponse` 现在从 `authoring/internal` 导出（`bindResponses` 依赖它） | 02 提供稳定签名后 07 只调用不改；窗口外"无键"语义要写进 02 的曲线契约，否则 07 的提交顺序无法自证 | 02 主笔 |
| B-9 | 01 媒体生产 | 双侧机位独立提交 | 07 按有效时间表求两侧视图，08 隔离历史，合成与旧切点解释删除归生产链 | 01 |
| B-10 | 01 | 独立 HUD 实例要跨实例读投影（L717、L746），属 B-C3 身份与 B-C7 绑定；07 只提供"同一实例内直接读提交" | 01 的 `bindings` 落地后 HUD 按规范实例路径引用；没有显式依赖时 07 不得让它读，也不得复用上一帧投影（L866 的反例） | 01 主笔 |

## 九、本册的验收判据

1. 第六节 C7-S1 的台账命令在开工提交上跑过，条目覆盖五个写入方与三类派生消费者；未执行或漏项按[验证边界](../quality/limits.md)报告。
2. 本册出现的跨域语义只引用 01 的 B-C 编号，不重述；需要改语义时改 01 并同步本册。
3. 设计未写的地方都在第七节，正文里不出现"看起来合理"的默认值。
4. 行级引用可机械复核：抽出文中全部 `L<数字>` 与 `L<数字>–L<数字>`，逐条打印正本对应行，要求该行有正文、不是表头、不是分隔行、不是代码围栏、不是 Mermaid 连线；范围的首尾行都能独立读出被引用的语义。
5. 结果形状只有一份（A1）：本册不得出现 `Visibility`／`ScreenProjection`／`SurfaceHit`／`DomainContact`／`ResultRef` 的重复声明或同义别名；`git grep` 只允许引用与函数签名，字段一律以 01 册 §四的 `results` 为准。

可复跑的一条命令（在仓库根执行）：

```bash
# 抽出本册引用的全部行号（去重排序），再逐行打印正本对应内容（首 60 字符）
grep -oE 'L[0-9]+(–L[0-9]+)?' doc/architecture/domain-solvers-dev-07-camera-and-lighting.md \
  | sed -e 's/^L//' -e 's/–L/\n/' | sort -un \
  | while read -r n; do printf '%s: ' "$n"; awk -v n="$n" 'NR==n' doc/architecture/domain-solvers.md | cut -c1-60; done
```

[返回文档目录](../README.md)
