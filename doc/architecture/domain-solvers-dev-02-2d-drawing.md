# 二维绘制：版式、字排、插画与静帧出口

| 项 | 内容 |
|---|---|
| 在本套文档中的位置 | 第 2 份，共 8 份 |
| 依赖 | 01 的 B-C1、B-C2、B-C3、B-C9（01 §八 七份下游文档依赖基座的哪一条） |
| 与主线的关系 | 不碰 Three、宿主与生产链，是唯一可与主线完全并行的支线（设计 §跨领域组合架构 · L536：设计允许从任一领域接入，不规定开发先后） |
| 唯一依据 | [领域求解与场景复用长期开发计划](./domain-solvers.md)（1146 行，SHA-256 `57394ad87219ae00faef1b1248c256eae15c9b282436c82f52a9ee0fd90f16c3`） |
| 本册状态 | 待开发。只做文档设计，不含实现 |

本册回答一个问题：二维绘制这一支从版式、字排、插画、像素到静帧出口，各自由哪个模块负责、交出什么可验证的结果、按什么顺序做、每一步怎样算做完。它把设计正本的「一、二维绘制领域」连同散落在拆分表、过拟合诊断、复用清单和组件改造表里的二维条目收成一条可开工的路径，并把与其余六份的切面写在第九节。

## 怎么读这一册

### 三种标记

- **〔设计〕**：语义由设计正本固定。引法为 `设计 §章节标题 · L起–L止`，行号对应当前这版 `domain-solvers.md`。
- **〔现状〕**：仓库当前实读，给文件路径与符号。它只说明「这个文件与这个函数存在」，能力成熟度仍按设计正本的「现状」判定（设计 L5：下文的「现状」与实测表描述已有行为，其余是目标与验收条件）。
- **〔待定〕**：设计未写、本册必须用到的决定。编号从 02-D1 起，与 01 的已裁项 A1 和待定 D2–D7、D9–D11 分开，避免与基座编号混号。
- **〔已定〕**：用户已裁定并注明日期与内容，正文按已定口径写，不再给建议默认值。当前只有 02-D1（2026-12-14），见第八节。

括号里的「提议」标记落地形状，不表示设计已定。设计固定的是语义、数据清单、唯一写入方和失败口径；接口名与字段拼写可与实现对齐后调整。

### 引用与校验

正文引设计用 `设计 §章节标题 · L起–L止`。引第 1 份只用「§标题 + 契约编号或表格行名」这一种锚点、不写行号，例如 `01 §八 七份下游文档依赖基座的哪一条（B-C1、B-C2、B-C3、B-C9）`、`01 §八 文件级边界归属 ·「平面响应」行`：第 1 份仍在返工增删（本册写作期间从 843 行增到 884 行），插行会让纯行号漂移，标题与契约编号不会。设计正本的行号对应 `domain-solvers.md`（1146 行）。

校验不是人工目测：抽出本册全部 `L<数字>` 与 `L<数字>–L<数字>`，逐条比对正本对应行，要求该行有正文、不是表头、不是分隔行、不是代码围栏、不是 Mermaid 连线，且该行所属的最近标题与所引章节名一致。校验口径与统计见第七节。设计未覆盖处一律标〔待定〕，已裁定的写〔已定〕并注明日期；本册新增的落地做法一律标「提议」。

### 本册不重复定义的部分

时间与单位、随机子流、身份、六类可复用结果、调度与求解等级、绑定与引用、资源所有权、拒绝口径，全部引用 01 的契约编号。本册只在二维确有落点的地方补接口形状，不改这些契约的语义。若二维需求要求改共享语义，按 01 第一节的判据写回 01，不在这里分叉。

## 一、本册范围

### 归属：本册要交的东西

| 正本章节 | 行 | 本册要交什么 |
|---|---|---|
| §一、二维绘制领域 | L203–L232 | 八个子领域的求解边界、契约、落点与验收出口 |
| §二维内容与布局的通用场景 | L212–L223 | 八行逐行的输入、输出、失败边界与换场景判据 |
| §字形与图形的几何输出 | L225–L232 | 排版一次、两来源、通用采样、独立验算四条落地 |
| §解除题材绑定 · 二维绘制 | L1001 | composeFigure 与栅格合成两处解绑的删除清单与对照 |
| §技术复用清单 · 二维 | L509、L511 | 二维拓扑与矢量绘制的保留项；栅格、像素与抖动滤镜的复用边界 |
| §内置组件与示例的改造范围 | L973、L978、L979 | 精灵图格、像素化与半调算子、dataviz 与 layouts 的消费者改造 |
| §代码去向与过拟合风险 | L528–L529 | 姿势、道具、环境的隐式绑定与固定水线的诊断落地 |
| §同一物理规律由谁计算 | L823 | 二维像素动画保留独立单位与模型，不并入三维抛体 |
| §已复现的边界与原因 | L464 | 二维离散重叠的现状语义与 0.25 帧反例 |
| 01 §八 文件级边界归属 ·「平面响应」与「二维碰撞的两种用途」两行 | 不记行号（01 仍在增删，按行名定位） | 平面响应与二维碰撞的归属切分，本册按此执行 |

### 不含：明确交给别的册

| 正本内容 | 归 |
|---|---|
| 三维造型、地形、结构、建筑与 Three 适配（设计 §二 三维造型与空间领域） | 03 |
| 人物比例、骨架、正向与逆向运动学、关节限位、硬约束冲突（设计 §三 人物与骨骼动画领域；§组合示例与冲突规则 · L851） | 04 |
| 解析轨迹、首次命中、连续接触、状态回放（设计 §四 运动与物理领域） | 05 |
| 水面、岸线、波源、粒子寿命、降水与风场（设计 §五 水体与自然效果领域） | 06 |
| 机位、投影解算、光照与曝光（设计 §六 摄影机与光照领域；§最终视图的核对方法 · L805–L809） | 07 |
| 表面材质、反射与透射通道、平面图层效果 `compiler/src/adapters/layer-effects.ts`（设计 §二维实例与跨后端图层效果 · L402–L405） | 08 |
| 捕获、转场、编码、门禁与证据（设计 §转场与媒体生产） | 生产链，本轮不建文件 |

### 一句话判据

一段内容只影响二维绘制，就写进本册；两份册必须写同一段话才能说清，它就不是二维的私有语义，回 01 立契约。

反例用来卡住越界：把「字体就绪后由宿主测量真实字宽」（设计 L208）写成 02 自己实现一个字体栅格器，就越过宿主与适配器边界；把「离散重叠」升级成连续求交（设计 L464），就越进 05；把「二维图层效果」的离屏资源与通道登记写进本册（设计 L405），就越进 08。

## 二、依赖的基座契约

01 给 02 的依赖是 B-C1、B-C2、B-C3、B-C9（01 §八 七份下游文档依赖基座的哪一条）。四条的用法与缺位故障如下。

| 契约 | 本册怎么用 | 缺位时可观测的故障 | 依据 |
|---|---|---|---|
| B-C1 时钟与单位 | 字排的行框时段、像素帧序、平面动效与平面响应都从同一局部秒与局部帧取值；帧号只从时钟派生 | 换帧率后字排间距与像素帧序错位；平面响应按帧自进，24 与 60 fps 在同一秒给出不同进度 | 01 §八 七份下游文档依赖基座的哪一条（B-C1）；设计 L875；L221；L222 |
| B-C2 随机子流 | 精灵相位、像素噪声、二维粒子的外观按对象 ID 与用途派生，不推进运动游标 | 改颜色或换批次后精灵串色、换位、相位重置 | 设计 L209；L878；L1099 |
| B-C3 身份 | 图层、锚点、精灵实例与标注目标都以实例内对象 ID 连接；同名对象在不同实例中互不相干 | 同名锚点跨实例串用；标注跟随错误主体 | 设计 L205；L716；L877 |
| B-C9 拒绝口径 | 缺轮廓、点集放不下、字体缺失、未知颜色 token 各有具名失败，不共用空值 | 轮廓缺失被矩形顶替；点集静默减量仍报成功 | 设计 L230；L231 |

本册不新增跨域契约。二维与三维共享的只有「同一份绘制结果」（设计 L205、L415），共享方式是以值传递的只读结果，不是共享可写对象。跨实例传递只允许「规范实例路径 + 局部对象 ID + 结果名」（设计 L717），这条已在 01 的 B-C3、B-C7 定义，本册不重述。

### 二维不需要的基座契约

B-C4 的六类结果里，本册只生产「空间锚点」的二维形态（图层锚点、精灵原点、引线端点）与「镜头与屏幕投影」的消费侧；B-C5 接触事件、B-C6 求解等级、B-C8 资源所有权在本册没有独立生产者。六类结果的形状已由 01 的 `results` 契约冻结（2026-12-14 裁定 A1，`SCHEMA_VERSION`／`PLAN_VERSION` 同步到 0.4.0）：二维只消费只读值，不另立同义字段，也不在本册定义第二份 `ScreenProjection`。二维采样若被指定为 L2 有界烘焙，只按 01 的 B-C6 口径记录预算与表，不自定阈值（数值见 01 的 D5，仍未裁定）。

## 三、模块落点与职责

### 落点表

下表的「现状」区分三种状态：**现有**（文件已存在且职责已对）、**现有·待拆**（文件存在但职责混装）、**拟设**（设计给的路径，文件尚不存在）。设计规定「树中列出的新模块跟随第一个实际消费者落地」（设计 §目标目录 · L87），因此拟设模块不在开工前预建空目录。

| 子领域 | 落点 | 现状 | 输入 → 输出 | 失败边界 | 依据 |
|---|---|---|---|---|---|
| 版式与约束 | `authoring/src/geometry/relative-panel.ts` | 现有：`containPanel` 只回答倍率与小数摆放矩形，不取整、不重采样 | 设计尺寸 + 输出画幅 + inset → `{ scale, bounds }` | `E_PANEL_FIT` 三类参数校验（现状读法：画幅、设计尺寸、inset） | 设计 L216 |
| 文字与字幕 | `authoring/src/typography/type.ts` | 现有·待改：`typeMetrics` 用固定比例表（sans 0.55、serif 0.52、mono 0.6、cjk 1.0）、`typeLayout` 断行、`typeMask` 轮廓由调用方给；比例表在 W1 删除，不留兼容读法 | 文本 + 字体资产 + 字号/字距/行宽 → 行框与度量（来自排版结果）、揭示面积 | 无字体资产、无字形、整形失败分别具名拒绝，不回落比例表 | 设计 L217、L227；02-D1 |
| 数据图形 | 拟设 `authoring/src/geometry/scale.ts` | 拟设。注意现有 `authoring/src/motion/scale.ts` 是「主体高度 + 参照物 → 机位距离与像素比例」，不是数值尺度，两者不可合并 | 数值域 + 值域 + 刻度 → 图元位置与标签位置 | 全等、负值与缺失值必须可区分；标签重叠须报告 | 设计 L218 |
| 地图与关系图 | `authoring/src/geometry/anchor-route.ts` | 现有：`routeAnchors`、`anchorRoute`、`ANCHOR_ROUTE_SPEC` | 节点面板 + 连线 + 边锚点 → 路径点列与箭头端点 | 反转路线不得把交叉线误连为站点 | 设计 L219 |
| 矢量插画 | `authoring/src/figure/illustration.ts` | 现有·待拆：`composeFigure` 同时决定姿势、道具、构图与水 | 已选道具 + 姿势 + 显式层序 → 图层（轮廓、裁剪范围） | 层序冲突显式报告；不静默换姿势或补道具 | 设计 L220、L528 |
| 像素与精灵 | `game/src/sprite.ts`、`game/src/tilemap.ts` | 现有：`spriteFrame` 以帧号为唯一时间输入；`tileAt` 越界返回 `null`，不用 0 冒充空瓦片 | 图集规格 + 帧号 → 帧矩形；瓦片表 + 坐标 → tile id 或 `null` | 帧号按 `count` 回绕；越界不得用 0 顶替 | 设计 L221 |
| 平面动效 | `authoring/src/motion/anim.ts` | 现有：`animKey`、`animCurve`、`animStagger`；插值名是闭集，越界报 `E_AUTHORING_ANIM_INTERP` | 关键帧 + 时刻 → 值、曲线、错峰 | 插值名越界具名失败；不过冲语义必须显式声明 | 设计 L222 |
| 屏幕标注 | 拟设 `authoring/src/geometry/labels.ts` | 拟设。投影输入是 01 `results` 契约的 `ScreenProjection`（2026-12-14 裁定 A1），本册不定义第二份 | 投影点 + 视口 + 可见性（只读） → 标签框与引线端点 | 镜后或不可见按声明隐藏或指向边缘；不重算投影；`unknown` 不得当 `visible` | 设计 L223、L798；01 §四 B-C4 的字段级形状（A1） |
| 字形 | 拟设 `authoring/src/typography/glyphs.ts` | 拟设。`glyphs.ts` 是本册唯一的排版入口，也是字体解析与整形依赖的唯一落点（02-D1 已定）；`glyph-cells.ts` 按码点取字，W1 与 `glyphs.ts` 同提交删除（见第五节） | 字体资产 + 文本 + 字重/字号/字距/行宽/基线 → `GlyphRun` | 缺字体、缺字形、整形失败、依赖不可用分别具名拒绝 | 设计 L229；02-D1 |
| 通用采样 | 拟设 `authoring/src/geometry/sampling.ts` | 拟设。现有 `geometry/spline.ts` 的弧长采样只服务路径，不分配份额 | 局部曲线/带孔区域/覆盖遮罩 + 密度或最小间距 → `PointTargetSet` | 放不下时返回已放数量与未满足条件，不重试不减量 | 设计 L231 |
| 平面响应 | `authoring/src/motion/response.ts` | 现有：`resolveResponse` 以 `frame` 输入，`binds` 只收 `speed` 与 `height`，曲线闭集，含 `cap`、`cuts` 与 `auditTrailBinding` | 速度/高度 + 曲线 + 断点 → 尾迹长度、透明度、材质强度 | 曲线名越界具名；伪拖影由审计拒绝 | 设计 L168；01 §八 文件级边界归属 ·「平面响应」行 |
| 二维离散重叠 | `game/src/collide.ts` | 现有：`sweepAabb` 按整数帧推进，起点重叠返回 0，未命中返回 `null` | AABB + 每帧速度 + 目标 AABB → 首次重叠帧或 `null` | 不兼做连续求交；只贴边未进入按事件语义区分 | 设计 L464；01 §八 文件级边界归属 ·「二维碰撞的两种用途」行 |
| 静帧出口 | `packages/sdk/api/src/illustrate.ts` | 现有：`illustrate = encodePng(renderIllustration(composeFigure(design)))` | 造型输入 → PNG 字节 | 越界尺寸报 `E_RASTER_SIZE`；不得触发浏览器与 WebGL | 设计 L210、L492、L1001 |
| 绘制执行（只读消费） | `compiler/src/adapters/vector-layer.ts`、`vector-atom.ts`、`pixi-page.ts`、`raster.ts`、`dom.ts` | 现有：组件只提交 `VectorAtom` 声明，颜色只写 token 名，未知 token 显式拒绝 | 图层与原子声明 → 实际绘制 | 组件不得自算路径、自拼 `d` 串或写死色值 | 设计 L208、L404、L178 |

### 依赖方向

1. **二维包不向上依赖。** `authoring`、`raster` 属 L2，`game` 属 L3（01 §二 分层与依赖方向）。本册新增的 `glyphs.ts`、`sampling.ts`、`labels.ts`、`scale.ts` 都在 `authoring` 内，禁止 import `compiler`、`runtime`、`validator`、`gates`、`sdk`。判据是设计对领域的要求：领域不导入 compiler、runtime 或 SDK（设计 §新能力怎样接到客户端 · L193）。
2. **静帧链不引入渲染端。** 设计点名静帧 SDK 直接走 composeFigure → renderIllustration → encodePng，静帧不应因为复用运动学而被迫启动浏览器（设计 §当前技术栈在何处参与计算 · L492）。因此 `sdk/api/src/illustrate.ts` 只能依赖 `authoring` 与 `raster` 的公开出口，不得 import `scene3d` 或 `compiler`。
3. **点集以值出域。** `game/src/collective/` 只处理数值和只读空间输入，且「不让 game 依赖字体、Three 或具体组件」（设计 §群体分布与队形求解 · L326）。本册由 `authoring` 产出只读点集，05 在绑定期以值消费；`game` 不得 import `authoring/src/typography/**`。
4. **跨包只走声明出口。** 新模块由本包相对导入，跨包引用走包根或 `exports`；深导入 `@framegantry/<pkg>/src/**` 一律禁止（01 §二 三条不可越过的边界）。

### 两个 sampling 不是同一个文件

设计在两条不同语境里都出现 `sampling.ts`：

- 二维的字形与图形采样：拟由 `authoring/geometry/sampling.ts` 接收曲线、带孔区域或覆盖遮罩，输出带区域身份的点集（设计 §字形与图形的几何输出 · L231）。
- 群体的队形采样：`game/src/collective/` 下的 `formation.ts` 与 `sampling.ts`，输出按时刻的位置、朝向、尺度与局部动作相位（设计 §群体分布与队形求解 · L333）。

设计没有说二者是同一文件，也没有规定共享数据形状。本册按「生产者与消费者」分工：02 只生产只读目标点集与区域身份；05 负责个体身份、分配表与按时刻采样。两者的共享形状待定（02-D6）。这条差异写在这里，是为了避免实现时把队形采样塞进 `authoring`，或让 `collective` 去读字体。

## 四、核心契约

### 契约登记表

| 编号 | 契约 | 语义出处 | 唯一写入方 | 版本与冻结 |
|---|---|---|---|---|
| C-02-1 | 排版结果 | 设计 L229 | 排版器（一次） | 领域本地类型；不属 B-C4 六类结果，不进 `results` 契约（01 已裁项 A1） |
| C-02-2 | 轮廓与覆盖两来源 | 设计 L230 | 字体资产读取方与遮罩生产方 | 同上 |
| C-02-3 | 目标点集 | 设计 L231 | `sampling` | 同上；与 05 的共享形状待定（02-D6） |
| C-02-4 | 布局区域与溢出 | 设计 L216、L218 | 版式与尺度解算 | 同上 |
| C-02-5 | 图层、锚点与层序 | 设计 L205、L208、L528、L1001 | 插画组合 | 同上 |
| C-02-6 | 平面响应 | 设计 L168；01 §八 文件级边界归属 ·「平面响应」行 | `response.ts` | 现有类型，只改时间源 |
| C-02-7 | 屏幕标注 | 设计 L223、L798 | `labels.ts`（只消费投影） | `ScreenProjection`／`Visibility` 由 `results` 契约冻结（01 已裁项 A1）；跨实例公开范围与投影生产方见 02-D3 |
| C-02-8 | 二维离散重叠 | 设计 L464；01 §八 文件级边界归属 ·「二维碰撞的两种用途」行 | `collide.ts` | 不改返回值语义 |
| C-02-9 | 静帧等价 | 设计 L210、L492、L1001 | `illustrate.ts` | 无版本面 |

### C-02-1 排版结果

**语义**（设计 L229）：作者选文字、字体资产、字重、字号、字距、行宽和基线；排版只做一次，结果记录实际字体、字形编号、对应文本范围、字形原点与变换。连字、组合字符和回退字体按实际排版结果处理，不能把每个 Unicode 码点当一个等宽字形。文字节点与几何消费者共用定位，禁止用加描边冒充指定字重。目标后端无法保证一致时用同一轮廓绘字，或明确说明该入口只支持普通排版。

**最少数据**：实际字体标识、字体文件摘要（进缓存键）、方向、字号、字距、行高、基线、每行的行框、每个字形的字形编号、文本范围、原点、推进量与局部到目标空间的变换。

**失败口径**：缺字体资产、缺字形、整形失败分别具名，不共用空值（01 B-C9）。「只支持普通排版」必须在能力入口声明，不能等出图后靠视觉判断。

**落地提议（提议名）**：

```ts
export interface GlyphRun {
  fontAssetId: string // 实际使用的字体资产
  fontDigest: string // 已固定字体文件的摘要，进缓存键
  direction: "horizontal" | "vertical"
  fontSize: number
  tracking: number
  leading: number
  baseline: number
  lines: GlyphLine[]
}
export interface GlyphLine {
  box: { x: number; y: number; w: number; h: number }
  glyphs: GlyphPlacement[]
}
export interface GlyphPlacement {
  gid: number // 字形编号，不是 Unicode 码点
  cluster: { start: number; end: number } // 该字形覆盖的文本范围
  origin: readonly [number, number]
  advance: number
  transform: readonly [number, number, number, number, number, number] // 2D 仿射
}
```

建议错误码（命名规则按 01 D4，未裁定）：`E_DOMAIN_2D_FONT_MISSING`、`E_DOMAIN_2D_GLYPH_MISSING`、`E_DOMAIN_2D_SHAPING_FAILED`。

**依赖落点与用途边界（02-D1 已定，2026-12-14）**：字体解析与整形依赖只允许出现在 `authoring/src/typography/glyphs.ts`。`type.ts`、`raster`、`compiler/src/adapters/*` 一律不得直接 import 该依赖，只消费 `GlyphRun`、`GlyphOutline` 或 `CoverageMask`。用途限于「排版与轮廓读取」：不生成位图、不做逐帧栅格、不绑定宿主与 GPU，绘制仍归适配器与 `raster`。依赖缺失或版本不符在加载期具名拒绝，不静默回落到旧字宽表。

**字宽与字形度量的唯一来源**：真实字宽、行盒、基线、字距一律取自已固定字体文件的排版结果（`GlyphRun`）。`FAMILY_ADVANCE` 固定比例表与按码位估宽的分支同提交删除，不留别名、开关或兼容读法；`TYPE_FAMILIES` 若保留，只能作为字体资产的族选择器，不得再折算字宽。无字体资产的调用具名拒绝。依据：真实字宽由字体就绪的宿主测量（设计 L208），缺轮廓不得静默替代（设计 L230）。

**现状锚点**：`typography/type.ts` 的 `typeMetrics` 用固定比例表算宽，注释写明「测量必须是确定整数，Node 侧与页面侧同值，真实字形栅格归渲染层」；`typeMask` 接收调用方给的 `maskPath`。这与设计 L227 的定位一致：现有度量与布局可作排版起点，轮廓由调用方提供。`typography/glyph-cells.ts` 的 `layoutGlyphCells` 则按 `for (const ch of text)` 逐码点取字形并累加 `advance`，与设计 L229 的「不能把每个 Unicode 码点当一个等宽字形」直接冲突，处置见第五节（删除，不留并行排版语义）。02-D1 已于 2026-12-14 裁定：允许引入解析与整形依赖，比例表与 `layoutGlyphCells` 同提交删除，不保留兼容读法。

**禁止**：用描边模拟字重；用码点索引代替字形编号；让文字节点与几何消费者各自算一套定位；在排版阶段读宿主测量值又把结果当作确定性输入。

### C-02-2 轮廓与覆盖两来源

**语义**（设计 L230）：要求精确边界时，从已固定的字体文件和字形编号取得轮廓，按填充规则保留孔洞、方向和所有分离区域；只有像素覆盖数据时可按指定分辨率采样遮罩，结果须标明尺度与误差来源；缺少轮廓时不静默改用矩形或手画路径；需要书写顺序的中心线必须来自显式笔画资产或另经验证的提取算法。

**最少数据**：轮廓来源要给填充规则、每个环的点列、闭合标志与方向（区分外环与孔洞）、单位；覆盖来源要给像素宽高、每设计单位的采样数、样本数组、来源标记与误差说明。

**失败口径**：缺轮廓即具名拒绝并指出受影响图层，不得回落到矩形（设计 L230；01 B-C9）。覆盖来源没有误差说明，视为未完成，不能标为可用。

**落地提议（提议名）**：

```ts
export interface GlyphOutline {
  gid: number
  fillRule: "nonzero" | "evenodd"
  contours: ReadonlyArray<{
    points: ReadonlyArray<readonly [number, number]>
    closed: boolean
    orientation: 1 | -1 // 方向参与孔洞判定
  }>
  units: "font" | "design"
}
export interface CoverageMask {
  width: number
  height: number
  scale: number // 每设计单位的采样数
  samples: Uint8Array
  source: "outline-rasterized" | "measured"
  errorNote: string // 尺度与误差来源，缺失即未完成
}
```

**现状锚点**：`authoring/src/typography/type.ts` 的 `typeMask` 只做揭示与面积计算，轮廓由调用方传入；`geometry/boolean.ts` 的 `formBoolean` 与 `formMirror` 已能处理并、差、交与镜像，镜像轴支持 `x`、`y` 与「点 + 角度」。这两处是轮廓运算的现有基础，但都不负责从字体取轮廓。

**禁止**：把「栅格填充成功」当成「闭合轮廓成功」（设计 L509）；用矩形或手画路径顶替缺失轮廓（设计 L230）；只给覆盖数据却不标尺度。

### C-02-3 目标点集

**语义**（设计 L231）：`sampling` 接收局部曲线、带孔区域或覆盖遮罩；边界按弧长分配，内部按有效面积或指定密度分配；先分配整数份额，再按余数与稳定区域标识补足总数；输出带区域身份的点集、单位和局部到目标空间的变换；请求最小间距却放不下时返回已放数量与未满足条件，不能无限重试或偷偷减少数量；空白文本可以正常排版，但不能满足非空点集要求。

**最少数据**：单位、局部到目标空间的变换、每区域的身份与边界、孔洞、有效面积、整数份额、点列（含所属区域）、未满足时的请求数、已放数与原因。

**失败口径**：「放不下」是返回值里的结构化未满足信息，不是异常也不是静默减量；空白文本走「排版成功、点集不足」两条独立结论。

**落地提议（提议名）**：

```ts
export interface PointTargetSet {
  unit: "design" | "pixel"
  transform: readonly [number, number, number, number, number, number]
  regions: ReadonlyArray<{
    id: string // 稳定区域标识，余数补足按它排序，不按遍历顺序
    boundary: Poly
    holes: Poly[]
    area: number
    share: number // 整数份额
  }>
  points: ReadonlyArray<{ x: number; y: number; regionId: string }>
  unplaced: null | { requested: number; placed: number; reason: "min-spacing" | "area" }
}
```

**现状锚点**：`authoring/src/geometry/geom.ts` 的 `polylineLength`、`cubicAt`、`flattenCubic`、`dedupe` 提供弧长与曲线细分，`pointInPoly` 判定内外；`geometry/spline.ts` 的 `pathAt` 按弧长参数化取路径点，但只服务路径。这些是采样需要的原语，都不分配份额，也没有「放不下」的返回值。

**禁止**：按数组下标决定余数归属（与设计 L745「禁止以数组次序裁决冲突」同向）；把最小间距当成硬约束后静默缩小数量；让点集携带可写对象引用。

### C-02-4 布局区域与溢出

**语义**（设计 L216）：从容器、边距、优先级求区域和对齐线；换场景的判据是横屏改竖屏、空间不足时能定位溢出元素。数据图形的尺度另有要求（设计 L218）：由数值域、尺度和刻度求图元与标签位置，全等、负值和缺失值必须可区分，标签不重叠。

**最少数据**：每区域的标识、矩形、内缩、优先级与对齐方式；解算结果的溢出项要给「需要多少、可用多少」；尺度要给定义域、值域与刻度，标签要给取值、位置与文本。

**失败口径**：溢出是被返回的结构化事实，不是裁剪掉就算了；「全等」「负值」「缺失」三种情况必须用不同标记表达，不能都退化成 0 或空字符串。

**落地提议（提议名）**：

```ts
export interface LayoutRegion {
  id: string
  box: { x: number; y: number; w: number; h: number }
  inset: number
  priority: number // 数值越大越先保留
  align: "start" | "center" | "end"
}
export interface LayoutSolution {
  regions: LayoutRegion[]
  overflow: Array<{ id: string; needed: number; available: number }>
}
export interface ScaleSpec {
  domain: readonly [number, number]
  range: readonly [number, number]
  ticks: ReadonlyArray<{ value: number; position: number; text: string }>
}
```

**现状锚点**：`geometry/relative-panel.ts` 的 `containPanel` 是「设计尺寸放进输出画幅后的倍率与小数摆放矩形」的唯一生产入口，注释明确不取整、不重采样，且把「按设备尺寸原生光栅化还是 CSS 缩放」留给消费方决定。它是版式解算的底，不是版式解算本身。`geometry/anchor-route.ts` 的 `routeAnchors` 已能把边锚点转成路径点列，可用于关系图。

**禁止**：把溢出改成静默裁剪；在 `containPanel` 之上再引入一层取整，让 1.125 的边逐行漂移；用同一个空值表示「无数据」与「值为 0」。

### C-02-5 图层、锚点与层序

**语义**（设计 L205）：引擎返回带锚点和裁剪范围的图层、精灵纹理或静帧。绘制顺序在核心计算里生成（设计 L208）。前后关系由姿态或显式层序决定，不再由姿势名隐式决定（设计 L528）；同一姿态可换场景，静帧和装配使用同一造型结果（设计 L1001）。

**最少数据**：图层标识、锚点、裁剪范围、内容来源（轮廓、覆盖或精灵）、显式层序与混合参数。

**失败口径**：层序并列时按稳定标识裁决（与设计 §引用、调度与失败处理 · L745「独立对象用稳定标识打破并列，禁止以数组次序裁决冲突」同向），不按声明顺序或绘制调用顺序。缺锚点的图层不参与遮挡计算——此条为本册提议，设计只要求图层带锚点与裁剪范围（L205），未规定遮挡规则。

**落地提议（提议名）**：

```ts
export interface Layer2D {
  id: string // 实例内唯一，业务语义命名
  anchor: { x: number; y: number }
  clip: Poly | null
  source:
    | { kind: "outline"; outline: GlyphOutline }
    | { kind: "coverage"; mask: CoverageMask }
    | { kind: "sprite"; sheetId: string; frameIndex: number }
  order: number // 显式层序；相等时按 id 稳定排序
  blend: { opacity: number; mode: "normal" | "multiply" }
}
```

**现状锚点**：`authoring/src/figure/illustration.ts` 的 `composeFigure` 用 `layers`、`front`、`face` 三个数组拼顺序，`raised`（`sing` 或 `pray`）决定手臂是早画还是晚画，`d.subject === "floating"` 同时决定构图与水。这些都是姿态到层序、题材到环境的隐式绑定，正是设计 L528 点名要移出的部分。

**禁止**：用姿势名当层序开关；把裁剪范围写进绘制调用方；让图层持有可写宿主对象。

### C-02-6 平面响应

**语义**：平面响应的曲线与响应实现归 `authoring/motion`；轨道解析与提交顺序留在 `compiler/src/response-track.ts`，归 07，见 01 §八 文件级边界归属 ·「平面响应」行。本册不重写响应曲线算法，不改宿主提交顺序，也不碰相机。时间源按 B-C1：用局部秒，不按帧自进（设计 L875）。

**最少数据**：曲线种类与增益、封顶、绑定通道（速度或高度）、采样时刻、切镜断点；结果给归一化量、尾迹长度与透明度、材质强度、断点重置帧。

**失败口径**：曲线名越界具名失败；尾迹与绑定量不联动即判伪拖影并拒绝（现状代码的审计口径）；断点两侧不跨镜平均。

**现状锚点**：`authoring/src/motion/response.ts` 的 `resolveResponse` 以 `frame` 为输入，`binds` 只接受 `speed` 与 `height`，曲线闭集为 `linear`、`ease`、`expo`，并有 `cap`、`cuts` 与 `cutResetFrame`；`auditTrailBinding` 用采样对照拒绝「速度变了尾迹长度不变」。改动只做两件：时间输入换成局部秒，其余语义保留。

**禁止**：在 02 里实现轨道解析或提交；为了「看起来更顺」改曲线闭集；把封顶值填成新阈值（阈值类数值按 01 D5 授权）。

### C-02-7 屏幕标注

**语义**（设计 L223）：屏幕标注消费摄影域投影与可见性，求屏幕布局和引线端点；换场景的判据是锚点移到镜头后方时按声明隐藏或指向边缘。标签避让只移动文字，不反向推移三维主体（设计 L798）。跨实例只传只读值（设计 L717）。屏幕锚点取最终机位之后的投影（设计 L746）。

**最少数据**：来源实例路径、局部对象 ID、结果名、屏幕点与视口、可见性。这些字段都在 01 `results` 契约的 `ScreenProjection` 里（2026-12-14 裁定 A1），本册直接消费、不重述。标签摆放用的四态（视口内、贴边、镜后、被裁剪）是 02 从「屏幕点是否落在视口内」与 `Visibility` 派生的分类，不回写投影、不新增结果名（设计只要求「屏幕点、视口和可见性」，未列状态集）。输出给标签框、引线两端点与隐藏原因。

**失败口径**：镜后或不可见按声明隐藏，不沿用上一帧（设计 L746）；只判到视锥内外时不得声称已判定遮挡（设计 L785）；跨实例缺生产者时报双方路径与结果名（01 B-C7）。

**落地提议（提议名；投影形状不在此列）**：

```ts
// ScreenProjection 与 Visibility 不在这里定义：形状由 01 的 results 契约冻结
// （2026-12-14 裁定 A1，packages/engine/schema/src/results.ts）。下面是本册从它派生的部分。

export interface LabelPlacement {
  state: "inside" | "edge" | "behind" | "clipped" // 派生分类，不是投影字段
  point: readonly [number, number] // 取自 ScreenProjection 的 x、y；不重投影
}
export interface LabelBox {
  anchor: readonly [number, number]
  box: { x: number; y: number; w: number; h: number }
  leader: readonly [readonly [number, number], readonly [number, number]] | null
  hiddenReason: null | "behind" | "clipped" | "absent"
}
```

**现状锚点**：仓库没有 `labels.ts`；现有 `compiler/src/adapters/vector-layer.ts` 能画 `marker` 与路径（`path` 原子），但没有投影消费者。也就是说本契约只能消费别人给的屏幕点，不能自己解机位。

**禁止**：在 02 里解相机或重投影；用避让结果反推三维位置；把「视锥外」写成「被遮挡」。

### C-02-8 二维离散重叠

**语义**（设计 L464）：`sweepAabb` 的逐整帧重叠是现状定义，会漏掉帧间穿越；目标明确区分「离散重叠」与「连续进入」。需要连续接触的消费者用相对速度与各轴进入、离开区间求交，首次触边在 0.25 帧；只贴边未进入仍需按事件语义区分。归属切分见 01 §八 文件级边界归属 ·「二维碰撞的两种用途」行：离散重叠语义归 02，首次命中与连续进入归 05。

**最少数据**：主体 AABB、每帧位移、目标 AABB、查询帧数；结果给首次重叠的整数帧或 `null`。

**失败口径**：`null` 只表示「在查询窗口内没有整帧重叠」，不表示「不会碰撞」；两个语义不能靠同一返回值兼做。

**现状锚点**：`game/src/collide.ts` 的 `sweepAabb(a, velocity, target, maxFrames = 240)` 先判起点重叠并返回 0，然后逐整数帧推进，命中返回帧号，否则返回 `null`。设计给的反例正是这个函数：从 (0,0) 每帧右移 4、目标在 (2,0)、只查一帧时返回 `null`，而 0.25 帧时已经触边。

**禁止**：让 `sweepAabb` 返回小数帧或布尔值以兼做连续求交；把 0.25 帧的连续结论写进 02 的用例冒充已支持。

### C-02-9 静帧等价

**语义**：用无 Three 的静帧入口验证独立性（设计 L210）；静帧和装配使用同一造型结果（设计 L1001）；现有链路是 `illustrate` → `composeFigure` → `renderIllustration` → `encodePng`，静帧不应因为复用运动学而被迫启动浏览器（设计 L492）；独立静帧出口按能力直接输出 PNG（设计 §七个领域的目标架构 · L80）。

**最少数据**：造型输入、输出尺寸、像素密度、色彩空间、透明约定；产物是 PNG 字节与可核对的尺寸。

**失败口径**：静帧链出现浏览器、WebGL 或宿主上下文依赖即失败，不是「降级为软件渲染」；尺寸越界具名拒绝（现状 `E_RASTER_SIZE`）。

**现状锚点**：`packages/sdk/api/src/illustrate.ts` 只有一条表达式链，注释写明「装配渲染沿用组件挂载通道，不改变成片状态」；`raster/src/illustration.ts` 的 `renderIllustration` 对 `standard` 设 2048，其余两档设 4096 上限。

**禁止**：为静帧另建一套排版或水线；在静帧路径里 import `scene3d` 或 `compiler`；把「两张图看起来差不多」当成等价证据。

## 五、与现有实现的替换与单点切换

### 逐文件处置

| 文件 | 现状 | 目标 | 保留 | 删除或移出 | 依据 |
|---|---|---|---|---|---|
| `authoring/src/figure/illustration.ts` | `composeFigure` 里 `pose === "stroll"` 自动在腕部画伞，`subject === "floating"` 决定构图与水，`sing` 与 `pray` 改变手臂层序 | 只组合已选道具与姿势；道具按手腕附着，层序显式 | 手工曲线作为造型资产；比例、骨架与附着 | 删除姿势到道具、姿势到层序、题材到环境的隐式分支 | 设计 L528、L1001 |
| `raster/src/illustration.ts` | `Illustration.water: boolean`，水线固定在归一化高度 0.43 附近 | 水下蒙版、方向、强度由插画场景提供；栅格层只按覆盖与效果参数采样 | `compositeTiled`、`grain`、`halftone`、`finish` 三档与尺寸上限 | 固定水线与其专属扰动、发光参数 | 设计 L529、L167 |
| `authoring/src/typography/type.ts` | 度量用固定比例表；`typeMask` 轮廓由调用方给 | 保留断行与揭示为排版起点；度量改由 `glyphs.ts` 的排版结果提供，轮廓来源改由 `glyphs.ts` 提供 | `typeLayout` 的断行与溢出报告、`typeMask` 的揭示与面积 | `FAMILY_ADVANCE` 比例表与按码位估宽的分支；`typeMetrics` 在无字体资产时的比例表回落；把「轮廓由调用方任意给」作为公开语义 | 设计 L227、L229；02-D1 |
| `authoring/src/typography/glyph-cells.ts` | `layoutGlyphCells` 逐码点取字形、累加推进量，没字形即抛错 | 删除：排版只保留 `glyphs.ts` 一条路径，该文件与 `layoutGlyphCells` 一并移除，不降级成夹具或第二种排版入口 | 文件内对显式 `advance` 与 `cells` 的校验思路移进 `glyphs.test.ts` 的负例 | 整个文件与 `layoutGlyphCells`；与 `glyphs.ts` 落盘同一提交删除，4 处消费者同批改写（清单见 W1 出口） | 设计 L229（设计未点名该文件；删除依据是 L229 禁止按码点当等宽字形）；02-D1（2026-12-14） |
| `authoring/src/motion/response.ts` | `resolveResponse` 以 `frame` 输入 | 输入换局部秒，其余保留 | 曲线闭集、`cap`、`cuts`、`auditTrailBinding` | 帧号作为采样输入 | 设计 L875；01 §八 文件级边界归属 ·「平面响应」行 |
| `game/src/collide.ts` | `sweepAabb` 整数帧推进 | 保留语义，补文档与反例用例 | 起点重叠返回 0、未命中返回 `null`、`maxFrames` 上界 | 任何「顺手兼做连续」的返回值改动 | 设计 L464；01 §八 文件级边界归属 ·「二维碰撞的两种用途」行 |
| `game/src/sprite.ts` | `spriteFrame` 以帧号为唯一时间输入，按 `count` 回绕 | 帧号由时钟派生（B-C1）；补跨瓦片边界用例 | 「同一 `frameIndex` 永远同一矩形」的确定性 | 组件内自建播放循环或自进帧号 | 设计 L875、L221 |
| `game/src/tilemap.ts` | 现有：`tileAt` 越界返回 `null`，`tileRow` 只扫描一行、不做裁剪 | 保留职责：瓦片查表与行扫描；不新增裁剪，不并入精灵域 | 越界 `null` 语义；「裁剪属于组件」的现状注释口径 | 无删除项（本册不改其语义） | 设计 L221（只点名 `game/sprite.ts`；瓦片表处置属本册判断） |
| `packages/sdk/api/src/illustrate.ts` | 单一链路，无浏览器依赖 | 保持不变，只接新造型结果 | 单表达式链与「不改变成片状态」的注释口径 | 在 SDK 加第二套排版或水线 | 设计 L492、L1001 |
| 组件：`shots` 的 sprite-runner，`atoms` 与 `effects` 全组，`dataviz` 与 `layouts` 全组 | 图格选择、像素化与半调等算子在组件内 | 图格选择仍由精灵域处理；算子复用现有入口，局部风格参数留组件；数据映射、路径揭示、文字度量、对齐、换行与裁剪有重复时提取 | 各版式对内容与留白的裁决 | 组件内重算度量、重写换行、自己拼图集坐标 | 设计 L973、L978、L979 |

### 切换规则

1. **单点切换。** 每个文件切换时先列出全部生产者和消费者，同一次变更更新实现、绑定、仓内组件、示例、夹具、断言与文档；删除旧函数、旧单位、分流开关、别名和只服务历史输入的迁移代码，不保留第二条运行链（设计 §实施验证与单一实现交付 · L1140）。
2. **同步静帧与页面。** 二维插画与像素合成的拆分要同步静帧 SDK、页面适配器和用例（设计 §现有代码怎样拆 · L167）。只改其中一条，会让「静帧和装配使用同一造型结果」（设计 L1001）失去意义。
3. **冻结面按 01 已裁项 A1。** `ScreenProjection`、`Visibility`、`SurfaceHit`、`DomainContact`、`ResultRef` 的形状已进 `packages/engine/schema` 的 `results` 契约（2026-12-14 裁定 A1，`SCHEMA_VERSION`／`PLAN_VERSION` 0.4.0），字段即冻结字段，02 只消费、不另立第二份；删字段、丢枚举或改类型要另走授权并升主版本。本册自己的类型 `GlyphRun`、`GlyphOutline`、`CoverageMask`、`PointTargetSet`、`Layer2D`、`LabelBox`、`LabelPlacement` 不属 B-C4 六类结果、不跨实例，仍落 `authoring` 领域本地，不进 `results`，也不因此升版本。
4. **回退等于回提交。** 因为不留兼容层，回退就是回到该步之前的提交，已切换的调用点随之回退，不允许保留新旧双路开关。

## 六、开发顺序与验收出口

顺序按「先定结果，再定来源，最后接出口」排列：排版结果先立，轮廓与覆盖次之，采样第三，布局与图元其后，插画与栅格解绑，像素与动效跟上，标注与静帧收口。设计允许从任一领域接入、不规定开发先后（设计 §跨领域组合架构 · L536），所以本序列只约束二维内部依赖，不与 03–08 抢排期。

每步给四样东西：动作与落点、出口命令与通过判据、会骗过检查的假通过写法、回退点。回退点统一为「回到该步之前的提交」，因为单点切换不留兼容层。

### W0 二维现状台账与消费者清单

**动作**：按设计 §扫描口径与证据等级 · L423–L441 的口径重跑枚举，只取二维相关：`authoring/src/{geometry,typography,figure,motion}`、`raster/src`、`game/src`、`compiler/src/adapters`、`packages/sdk/api/src/illustrate.ts`，加上引用它们的组件与测试。为每个待改文件列出生产者、消费者与行为对照用例名。

**落点**：台账写进 `out/`，不进仓库（设计 L5：执行日志与分支进度放 `out/`）。

**出口**：每个「删除」项在仓内的引用计数逐条列出；每个「拆分」项有四栏：原入口、目标模块、调用方清单、对照用例名。

**假通过**：只列文件名不列调用点；照抄设计的基线数字不重跑；用「测试通过」代替「引用清零」。

**回退点**：本步不产生代码，无需回退。

### W1 排版结果（C-02-1）

**动作**：新建 `authoring/src/typography/glyphs.ts`，产出 `GlyphRun`；删除 `authoring/src/typography/glyph-cells.ts` 与 `layoutGlyphCells`；`type.ts` 保留断行与揭示作为排版起点、度量改由排版结果提供，把「轮廓由调用方任意给」从公开语义里去掉（02-D7）。02-D1 已于 2026-12-14 裁定允许引入字体解析与整形依赖，因此 W1 直接按已定口径做：依赖只落 `glyphs.ts`；`glyphs.ts` 落盘、`type.ts` 改度量来源、`glyph-cells.ts` 删除与 4 处消费者改写放在同一提交，不留比例表兼容层。

**出口**：

- 新增 `tests/unit/authoring/glyphs.test.ts`：中英混排、连字、字重变化、换行四组对照；含内孔的字单独检查；字距与基线单独检查（设计 L232）；缺字体、缺字形、整形失败三类具名拒绝；同参数重复调用得到同一 `GlyphRun`。
- 度量来源：同一文本在 24、30、60 fps 与分数帧下得到同一行盒与同一 `advance`（B-C1）；无字体资产时 `type.metrics` 具名拒绝；`grep -n FAMILY_ADVANCE packages/engine/authoring/src` 为零，且没有 `?? 0.55` 一类比例回落。
- 依赖落点：`grep -rn "<解析/整形依赖包名>" packages/engine` 只命中 `authoring/src/typography/glyphs.ts`；`raster` 与 `compiler/src/adapters` 无直接 import。
- 现有 `tests/unit/authoring/typography.test.ts` 按新口径改写后通过（UT-AUTHORING-022/023/024 改为对已排版结果的度量、断行与溢出、揭示面积，不再断言比例表数值）。
- 删除出口：`glyph-cells.ts` 与 `layoutGlyphCells` 同批删除，4 处消费者一并改写——`src/tooling/scripts/installed-atoms.mjs`（`modules.glyphs` 及其生成片段）、`tests/fixtures/vector-authoring/scene.ts`、`tests/fixtures/vector-authoring/declaration.ts`、`tests/unit/compiler/vector-atom.test.ts`；另核对 `authoring/src/internal.ts` 是否转发。改写后 `grep -rn layoutGlyphCells` 全仓为零。夹具改走 `glyphs.ts` 的真实字体资产：W1 随批新增一个仅作夹具的最小测试字体（脚本生成，放 `tests/fixtures`，不进发布物与能力目录），不使用合成字形另开排版路径。`glyphs.ts` 落盘、`type.ts` 改口径、本项删除与 4 处消费者改写必须同提交（单点切换）。
- 命令：`node --test --experimental-strip-types tests/unit/authoring/typography.test.ts tests/unit/authoring/glyphs.test.ts`；`npm run typecheck` 通过。

**假通过**：用固定比例表算宽却声称「真实字宽」；保留比例表做回落（如 `?? 0.55`）；只改 import 不删旧函数；把删除推到收口步；只测一种字体一种语言；用码点下标冒充字形编号；把「没有抛错」当整形成功。

**回退点**：W0 之后的提交。

### W2 轮廓与覆盖两来源（C-02-2）

**动作**：从已固定字体文件与字形编号取轮廓，保留填充规则、方向、孔洞与分离区域；补覆盖来源的尺度与误差字段；缺轮廓时具名拒绝。

**出口**：

- 新增 `tests/unit/authoring/glyph-outline.test.ts`：有孔矩形、两个面积比已知的分离区域；`nonzero` 与 `evenodd` 给出不同内外结果；缺轮廓时拒绝并指出受影响图层，不回落到矩形（设计 L230）。
- 覆盖来源缺 `errorNote` 时判未完成，不得标为可用。
- 现有 `tests/unit/authoring/geometry.test.ts` 的布尔与镜像用例保持通过；镜像后孔洞、描边与前后关系正确（设计 L220）。

**假通过**：只数轮廓点数不验方向与孔洞；把「栅格填充成功」当「闭合轮廓成功」（设计 L509）；用矩形顶替缺失轮廓。

**回退点**：W1 之后的提交。

### W3 通用采样（C-02-3）

**动作**：新建 `authoring/src/geometry/sampling.ts`：边界按弧长、内部按有效面积或密度、整数份额先分、余数按稳定区域标识补足；产出带区域身份、单位与变换的点集；放不下时返回已放数与原因。

**出口**：

- 新增 `tests/unit/authoring/sampling.test.ts`：非均匀分段曲线的弧长分配；两个面积比已知区域的份额；余数补足只与区域标识有关（打乱区域输入顺序结果不变）；最小间距放不下时 `unplaced` 给出 `requested`、`placed` 与原因，且不重试、不减量（设计 L231）。
- 空白文本：排版成功、点集不足，两条独立结论（设计 L231）。
- 同一函数处理 SVG 标记与剪纸轮廓（设计 L232）；叠加的文字图层不计入群体覆盖（设计 L232）。

**假通过**：只验总点数相等；用「重试到放下」代替返回未满足；把空文本抛异常当失败。

**回退点**：W2 之后的提交。

### W4 布局、数据图形与关系图（C-02-4）

**动作**：版式解算补「溢出可定位」；新建 `authoring/src/geometry/scale.ts` 做数值域到图元与标签位置；关系图沿用 `anchor-route.ts`。

**出口**：

- 横屏改竖屏：`LayoutSolution.overflow` 给出每条溢出的 `needed` 与 `available`（设计 L216）。
- 全等、负值、缺失三态可区分，且不共用同一空值（设计 L218）。
- 标签重叠必须被检测并报告；本步不做自动避让（避让算法见 02-D4）。
- 反转路线时交叉线不被误连为站点（设计 L219）；现有 `tests/contract/anchor-route.test.ts` 保持通过。

**假通过**：溢出直接裁掉；缺失值填 0；把「图上没看出来重叠」当不重叠。

**回退点**：W3 之后的提交。

### W5 插画组合与栅格解绑（C-02-5）

**动作**：`composeFigure` 只组合已选道具与姿势，道具按手腕附着，层序显式；`renderIllustration` 的 `water: boolean` 换成蒙版输入，删固定水线。

**出口**：

- 四种组合（空手与持伞各做走与停）手部锚点与遮挡正确（设计 L210、L568）；去掉伞只解除握持与遮挡，不改变脚步与身体比例（设计 L568）。
- 同姿态换场景：静帧与装配使用同一造型结果（设计 L1001）。
- 水线：`raster` 不再包含 0.43 的固定高度逻辑，水下蒙版、方向与强度来自插画场景（设计 L529、L167）。
- 命令：`node --test --experimental-strip-types tests/unit/authoring/illustration.test.ts tests/unit/raster/illustration.test.ts tests/contract/illustration.test.ts`。

**假通过**：只比对新旧图「看起来一样」；把伞改成参数但仍由姿势分支选择；用主体名判断是否画水。

**回退点**：W4 之后的提交。

### W6 像素、精灵与平面动效（C-02-6、C-02-8）

**动作**：精灵帧序接 B-C1 的帧号；平面动效与平面响应改局部秒；`sweepAabb` 只补文档与反例用例。

**出口**：

- 精灵跨瓦片平移无邻格串色、无帧序错位（设计 L221）；帧号回绕按 `count`。`tileAt` 越界仍返回 `null`、`tileRow` 不做裁剪（现状用例 UT-GAME-02 保持通过）。
- 反向定位同一帧时遮罩与内容同步（设计 L222）。
- 精灵与二维粒子消费同一时刻与种子（设计 L209）；换批次或改颜色不改变位置（设计 L1099）。
- `sweepAabb` 反例写成用例：从 (0,0) 每帧右移 4、目标 (2,0)、查一帧返回 `null`；0.25 帧触边的连续结论只出现在 05 的用例里（设计 L464）。
- 命令：`node --test --experimental-strip-types tests/unit/authoring/motion.test.ts tests/unit/authoring/motion-scale-and-response.test.ts`，加上新增的精灵与瓦片用例。

**假通过**：用「动画看起来顺」代替逐帧对照；把连续求交写进 02 的用例冒充已支持；只测一个帧率。

**回退点**：W5 之后的提交。

### W7 屏幕标注与静帧出口（C-02-7、C-02-9）

**动作**：新建 `authoring/src/geometry/labels.ts`，只消费别人给的投影结果；静帧链保持不变，补「零渲染端依赖」的断言。

**出口**：

- 四态（视口内、贴边、镜后、被裁剪）由已冻结的 `ScreenProjection` 与 `Visibility` 派生（A1），不是投影字段：镜后隐藏或指向边缘（设计 L223）；`unknown` 不得当 `visible`；不沿用上一帧（设计 L746）；不声称已判定遮挡（设计 L785）。
- 标签避让只移动文字，不反向推移三维主体（设计 L798）。
- 静帧：同一造型输入在静帧与装配两条路径上得到同一图层与像素；链路没有 `scene3d`、`compiler` 依赖（`npm run depcruise` 零违规）。
- 命令：`node --test --experimental-strip-types tests/contract/illustration.test.ts`，加上新增标注用例；`npm run depcruise`。

**假通过**：在 02 里解相机或重投影；用「两张截图相似」当等价；把静帧失败降级成软件渲染。

**回退点**：W6 之后的提交。

### W8 收口

**动作**：删除被取代的实现与旧出口；同步文档、生成物与包根导出；把新目录纳入依赖规则检查。

**出口**：

- W0 台账里每个「删除」项引用计数为 0，`git grep` 无别名、旧单位与双路开关。
- `npm run typecheck`、`npm run depcruise`、`npm run md:lint` 通过；按影响再跑 `npm run verify` 与 `npm test`。
- 生成物只由脚本更新（`npm run gen:schema`、`npm run registry:index`、`npm run registry:contracts`），不手改（设计 §实施验证与单一实现交付 · L1141）。

**假通过**：只留注释说「已迁移」；手改生成物；用跳过用例代替删除用例。

**回退点**：W7 之后的提交。

## 七、本册的验收判据

1. **设计点名的三项验收全部有出口。** 同一人物空手与持伞各做走与停、核对四种组合的手部锚点与遮挡；横版信息图改竖版长文本、检查真实换行、裁剪与透明边缘；用无 Three 的静帧入口验证独立性（设计 L210）。三项分别落在 W5、W4 与 W7。
2. **双题材对照。** 已知题材是半身人物与横版图表，未参与开发的验证题材是全身雨景与竖版长文本；一次只换道具或姿势，看真实轮廓、裁剪、文字遮挡与透明边界（设计 §跨场景验证矩阵 · L1044）。
3. **覆盖侧可被 05 消费。** 可见成字由 05 验收，02 的责任是把「各笔画的覆盖、内孔保留、边界溢出」做成可判的数据；用抵达个体全透明、缩到零、放大轮廓填满内孔三种反例，02 侧必须表现为覆盖不足或点集落错区域（设计 L1102）。
4. **行级引用可机械复核。** 抽出本册全部 `L<数字>` 与 `L<数字>–L<数字>`，逐条打印正本对应行，校验该行有正文、不是表头、不是分隔行、不是代码围栏、不是 Mermaid 连线，且该行所属的最近标题与所引章节名一致。引第 1 份只用「§标题 + 契约编号或行名」、不写行号，因此这一项只校验指向设计正本的引用。校验脚本放仓库外临时目录（`/tmp`），不随文档提交；判定口径写在这里，便于换人复跑。本册当前 185 处引用、65 组唯一行号、0 处坏锚点，全部指向设计正本，写法对照 01 §十 本册的验收判据（行级引用口径）的 301/183/0 口径。
5. **已定裁定的落地证据。** 02-D1（2026-12-14）落地后必须同时满足：解析与整形依赖只出现在 `glyphs.ts`；`FAMILY_ADVANCE` 与按码位估宽分支零残留；`layoutGlyphCells` 引用全仓为零；`glyphs.ts` 落盘、`type.ts` 改口径、`glyph-cells.ts` 删除与 4 处消费者改写落在同一提交。四项缺一即未闭合，不能记作通过。
6. **基座已裁项 A1 的落地证据。** 02 对 A1 只承担两件事：不另立第二份 `ScreenProjection`、`Visibility`；本册自有类型不冒充六类结果。可机械核对：`git grep -n "ScreenProjection" packages/engine` 的定义只出现在 `schema/src/results.ts`，`authoring` 侧只有 import 与类型注解；`git grep -n "Visibility" packages/engine/authoring` 无本地定义。契约的版本号、快照与 `gen:schema` 产物由 01 的 M2／M7 验收，本册不重复认领。
7. **范围未变。** 未修改 `domain-solvers.md` 与 `domain-solvers-dev-01-skeleton-and-core.md`；未改源码、未装依赖、未提交、未推送。

## 八、已定与待定

用户已裁定的写在「已裁定」，正文按裁定口径；设计未写而仍需裁定的写在「未裁定」，右列是「建议、未裁定」，只让 W 序列有口径可依，不构成对设计的补充。

### 已裁定

| 编号 | 裁定日期 | 裁定内容 | 对本册的影响 |
|---|---|---|---|
| A1（基座裁定，编号在 01 册） | 2026-12-14 | B-C4 六类结果、B-C5 `DomainContact`、B-C7 `ResultRef` 的数据形状进 `packages/engine/schema` 的 `results` 契约（`ContractName` 增 `results`、快照 `schema/contracts/results.json`），`SCHEMA_VERSION` 与 `PLAN_VERSION` 升到 0.4.0；函数（`attachWorldAt`、求交、投影）仍留 03／04／07 | 02 只消费 `ScreenProjection` 与 `Visibility`，不另立第二份；本册自有类型仍留领域本地（02-D2 由此闭合） |
| 02-D1 | 2026-12-14 | 允许为字体解析与整形引入依赖；按单点切换做，不留旧字宽表的兼容层；`glyph-cells.ts` 与 `glyphs.ts` 的删除出口随本裁定生效 | W1 解除阻塞。依赖只落 `glyphs.ts`；比例表与 `glyph-cells.ts` 同提交删除；W1、W2 与第七节第 5 条按已定口径执行 |

**A1 的连带结论（本册按已有口径自行定，不是设计新增）**：02-D2 的「类型落点」由 A1 直接闭合——A1 冻结的只有 B-C4 六类结果、B-C5 `DomainContact` 与 B-C7 `ResultRef` 的数据形状；`GlyphRun`、`GlyphOutline`、`CoverageMask`、`PointTargetSet`、`Layer2D`、`LabelBox`、`LabelPlacement` 既不是结果、也不跨实例，落 `authoring` 领域本地，不进 `results`、不升版本。将来若要把其中某一项提升为跨实例公开结果，按 A1 的规则另走授权，不在本册预设。

### 未裁定

| 编号 | 缺什么 | 影响 | 谁定 | 建议默认（建议、未裁定） |
|---|---|---|---|---|
| 02-D3 | 屏幕投影由谁产出、是否算跨实例公开结果 | W7 | 用户（与 01 的 D3 同案） | 形状已定：`ScreenProjection` 与 `Visibility` 在 01 的 `results` 契约里（A1），02 直接消费。仍未裁定的是「屏幕投影是否允许跨实例公开」——01 待定 D3 的建议默认值把「空间锚点」与「镜头与屏幕投影」都列为允许，但尚未裁定——以及投影生产方职责（07 输出投影、02 只读）。定案前 W7 只做消费侧与四态派生，不定义投影生产方职责 |
| 02-D4 | 标签避让算法与重叠判据 | W4、W7 | 用户 | 本册只做重叠检测与报告，不做自动避让；避让另立条目 |
| 02-D5 | 像素动画的帧序与 fps 关系 | W6 | 用户 | 帧序按局部帧取整；重力等物理量按局部秒；不按视频帧推进（设计 L823 只说保留独立单位与模型） |
| 02-D6 | 02 的点集与 05 的群体采样共享什么形状 | W3、05 | 用户（跨册） | 只共享只读值：区域标识、点列、单位、变换；不共享可写状态 |
| 02-D7 | `type.mask` 与 `glyphs` 的边界 | W1、W2 | 用户 | `type.mask` 只做揭示与面积；轮廓一律来自 `glyphs`，删除「调用方任意给轮廓」的公开用法 |
| 02-D8 | 图层裁剪、混合与滤镜在哪一层执行 | W5、W7 | 用户 | 02 只声明「谁在什么顺序上盖住谁」；离屏资源与通道由 08 的 `layer-effects.ts` 负责 |

由实现者自定、不需要裁定的项：测试文件命名与用例编号（沿用 `UT-` 与 `CT-` 前缀，不复用退役编号）、`out/` 台账格式、内部函数命名、`GlyphRun` 等类型的字段拼写。

## 九、与其它份的边界

### 交接物

| 对方册 | 02 交出什么 | 02 不做什么 | 依据 |
|---|---|---|---|
| 03 三维造型与空间 | 字形、尺寸、锚点与裁剪后的图层；需要贴面时才生成纹理 | 不做标牌的局部轴、遮挡体与贴面几何 | 设计 L205、L209、L415 |
| 04 人物与骨骼动画 | 轮廓、遮挡与层序；道具按手腕附着所需的二维锚点 | 不做 IK、关节限位、动作混合；人物域负责关节 | 设计 L208、L528 |
| 05 运动与物理 | 只读目标点集与区域身份；`sweepAabb` 的离散语义与反例 | 不做连续求交、首次命中、队形分配与按时刻采样 | 设计 L464、L231；01 §八 文件级边界归属 ·「二维碰撞的两种用途」行 |
| 06 水体与自然效果 | 平面水纹的表现参数（蒙版、方向、强度） | 不建水面、波源与相位；二维风格化水纹不引入三维水面 | 设计 L529、L1002 |
| 07 摄影机与光照 | 标注消费投影的接口；投影结果的期望（屏幕点、视口、可见性，形状见 01 `results` 契约，A1） | 不解机位、不重投影、不改宿主提交顺序、不定义第二份 `ScreenProjection` | 设计 L223、L798；01 §八 文件级边界归属 ·「平面响应」行；01 §四 B-C4 的字段级形状（A1） |
| 08 材质与视觉效果 | 图层声明与覆盖范围；调色板与抖动在 CPU 侧的既有算子 | 不做离屏资源分配、通道登记与滤镜登记 | 设计 L402–L405、L511 |

### 冲突与缺口记录

1. **两个 `sampling.ts`。** 设计在 `authoring/geometry/sampling.ts`（L231）与 `game/src/collective/` 下的 `formation.ts` 与 `sampling.ts`（L333）都用了这个名字，但没说二者关系，01 的文件级边界表也没列。本册按「02 产点集、05 采样队形」分工，需要 05 确认不合并。
2. **屏幕投影的跨实例公开范围仍未裁定。** 形状已经落定：`ScreenProjection` 与 `Visibility` 在 01 的 `results` 契约里（2026-12-14 裁定 A1）。仍未裁定的是它算不算跨实例公开结果——01 的待定 D3 把「空间锚点」与「镜头与屏幕投影」都建议为允许，但尚未裁定；而屏幕标注在独立 HUD 实例时需要这一类结果（设计 L717、L798）。本册不擅自扩大，记为 02-D3；投影生产方在 07。
3. **`layer-effects.ts` 的归属。** 01 §三 的落点表把它列为拟设文件但不指派册；设计把它写在 §七 之下（L402–L405），所以本册按 08 处理，02 只声明「谁盖住谁」。请 08 确认。
4. **`geometry/scale.ts` 与 `motion/scale.ts` 同名不同物。** 前者是数值尺度（设计 L218），后者是主体占屏比（现有 `authoring/src/motion/scale.ts`）。设计没给区分说明，建议在新建文件头注释写明用途，不新增契约。
5. **二维水纹的分界。** 设计 L529 要求二维风格化水纹不引入三维水面，L1002 又把水体与自然效果整行交给 06。本册读作：02 拥有平面表现参数与其绘制，06 拥有水域、波源与相位；若 06 需要复用二维算子，只走公开出口。

[返回文档目录](../README.md)
