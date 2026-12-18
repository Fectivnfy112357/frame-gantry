# 领域求解基座：骨架、契约与开发顺序

| 项 | 内容 |
|---|---|
| 在本套文档中的位置 | 第 1 份，共 8 份 |
| 依赖 | 无。它是其余七份的共同前置 |
| 下游 | 02 二维绘制、03 三维造型与空间、04 人物与骨骼动画、05 运动与物理、06 水体与自然效果、07 摄影机与光照、08 材质与视觉效果 |
| 设计依据 | [领域设计](domain-solvers.md) · [开发总计划](engine-development.md) · [身份与时间](engine-development.md#c-身份时间和依赖失效) |
| 本册状态 | M0–M7 作为基座回归和缺口清单。新增世界身份、记录与片段读取由本册组织，领域各自维护计算。 |

本册回答一个问题：七个领域开始动工之前，必须先立起来的那一层是什么，它由哪些模块组成、彼此怎么依赖、各自交出什么契约、按什么顺序做、每一步怎样算做完。七份领域册只引用本册的契约编号，不再重复定义时间、身份、结果、调度与失败的语义。

## 怎么读这一册

### 四种标记

- **〔设计〕**：语义由设计正本固定。引法为 `设计 §章节标题 · L起–L止`，行号对应当前这版 `domain-solvers.md`。
- **〔现状〕**：仓库当前实读，给文件路径与符号。它只说明"这个文件与这个函数存在"，能力成熟度仍按设计正本的"现状"判定（设计 L5：下文的"现状"与实测表描述已有行为，其余是目标与验收条件）。
- **〔待定〕**：设计未写，需要裁定。编号对应[第九节](#九待定与未覆盖)的待定项，每条写清影响哪一步、谁定。
- **〔已定〕**：用户已裁定、按裁定生效的口径，写日期与裁定内容；编号对应第九节的已裁项（当前只有 A1）。已定项不再保留建议默认值，正文各处按已定写。

### 接口形状的口径

设计固定的是语义、写入方与失败口径，不固定标识符。本册给出的 TypeScript 形状是**落地提议**：名字可与实现对齐后调整，以下三项不可改。

1. 语义字段不能少：每张契约表的"最少数据"列就是清单。
2. 唯一写入方不能换人：设计 §可复用的结果与唯一写入方 · L788–L799。
3. 失败与拒绝口径不能合并成同一个空值：设计 §声明、绑定与采样分别能证明什么 · L751–L761。

4. 跨册共享的结果只有一份形状，且已定落在 `schema` 冻结契约（`results`，2026-12-14 裁定 A1）：见第四节“B-C4 的字段级形状”。下游册引用编号，不另造同义字段。

实现名与提议名有差异时，在本册落点表更新映射。源码按业务语义命名和注释。

### 开工前置

设计以 `393cb83` 为基线（L5），现状复核以 `263e0f9` 为准（L445），当前仓库 HEAD 是 `7aa9ac7`。设计同时要求"复查时用 `git ls-files` 从当前版本重新枚举，按路径和符号追到调用者"（§扫描口径与证据等级 · L423–L441）。因此第一步不是写代码，而是重跑枚举（见[第七节 M0](#m0-基线重枚举与消费者台账)）。本册中所有〔现状〕条目都要在开工提交上重新确认一次。

## 一、基座的范围

基座是七个领域都会消费、且改动会同时影响多个领域的那一层。

属于基座：

- 时间与单位、随机子流（设计 §所有领域共用的最小约定 · L875、L878）。
- 对象身份、六类可复用结果与接触事件身份（L877、L788–L823）。
- 调度最小信息、求解等级、采样的四个阶段（L684–L786）。
- 引用与绑定的失败口径，以及"声明、绑定、采样各能证明什么"（L739–L761）。
- 资源所有权与释放（L879）。
- 注册与扩展点：组件清单、原语、造型目录、三维注入、能力说明（L575–L625）。
- 依赖方向、目录与包结构落点（L85–L152、L880）。
- 错误与拒绝口径（L193 的授权边界 + 现有错误类型）。
- 与现有实现的替换、保留与单点切换方式（L154–L168、L516–L532、L1136–L1146）。

不属于基座：

- 任一领域的具体算法与场景表，属于 02–08。
- 组件与示例的改造，按组件归属分派到对应领域册（设计 §内置组件与示例的改造范围 · L967–L980）。
- 转场、音频、捕获、门禁与校验，属于生产链（设计 §转场与媒体生产 · L919–L965），去向见[第九节](#放不进这八册的内容与去向)。

**判断一段内容该写进哪一册**：如果一个结论只影响一个领域，写进该领域册；如果两份领域册必须写同一段话才能说清，它就是基座契约，写进本册并由领域册引用编号。这条判据对应设计对"何时才改中央协议"的约束（L548：只有新需求改变了所有消费者共用的运行语义，才考虑改变中央协议）。

### 七域分工与宿主职责总图

设计的第一张图给的是**职责分层**，不是包分层（§七个领域的目标架构 · L44）。三句话读完：

- 上半部分回答“谁来求解”：一次请求从 SDK 装配进来，由场景编排与任务解析引用、时钟、种子与资源，再分派给被激活的领域（L46）。
- 下半部分回答“用哪种后端执行”：同一类结果可以由 CPU 数学、Three、GLSL 或二维页面绘制算出来；Three 在“空间计算、对象构造、渲染适配”三个位置都能用（L83）。
- 中间一层是宿主：按指定时刻绑定帧状态与绘制资源，交给 WebGL 或按需走二维页面绘制，再进帧捕获、合成与编码；独立静帧可以不走渲染器直接出 PNG（L83）。

| 层 | 谁 | 交出什么 | 落在哪 | 依据 |
|---|---|---|---|---|
| 题材组织 | 组件与组件预设 | 组件清单、槽与资产 | 02–08 各自的消费方改造节 | L46 |
| 引用与调度 | 场景编排 | 实例路径、时钟、种子、资源就绪 | 本册 B-C1、B-C3、B-C6、B-C8 | L46 |
| 求解 | 七个领域 | 六类可复用结果 | 本册 B-C4；算法在 02–08 | L44、L788–L799 |
| 执行方式 | CPU 数学／Three／GLSL／二维页面 | 同一结果的另一种算法，不改结果语义 | 02–08 的算法章；本册只定边界 | L83 |
| 绑定与绘制 | 宿主 | 指定时刻的帧状态与绘制资源 | 本册 B-C7、B-C8 | L83 |
| 采集 | 捕获链 | 帧与成片 | 本册媒体生产 | L83 |

七域只在被激活时参与（L83）。所以基座不提供“把七个领域都跑一遍”的公共入口：调谁由实例与依赖决定，这正是 B-C6 四问存在的原因。

**这张图不解决的问题**：它没有给七域之间的先后（L536：不规定开发先后），也没有说某一域的算法放哪个文件（那是 §二 的场景表与七份领域册）。把它当“谁能调谁”会读反：箭头表示数据和任务流，包导入方向另由[包职责](packages.md)与依赖规则约束（L46）。

## 二、分层与依赖方向

### 层的划分

包名与入口沿用现状，不新增工作区包（设计 §目标目录 · L87：保留原有包名、入口和组件分组）。下表的"可依赖"指跨包引用，且只能走包根或 `package.json` 的 `exports` 子路径。

| 层 | 包 | 可依赖 | 不得依赖 | 依据 |
|---|---|---|---|---|
| L0 契约 | `packages/engine/schema` | 无其它 `@framegantry` 包 | 全部 | 现状 [schema 入口](../../packages/engine/schema/src/index.ts) 只导出本包模块 |
| L1 确定性 | `packages/engine/det` | schema | 其余全部 | 现状 [det 入口](../../packages/engine/det/src/index.ts)：本包不 import 任何其它包，也不 import `node:` 与浏览器全局 |
| L2 二维与造型 | `packages/engine/raster`、`packages/engine/authoring` | schema、det | compiler、runtime、validator、gates、postprocess、sdk | [依赖规则](../../.dependency-cruiser.cjs) `no-family-imports-downstream` |
| L3 三维与模拟 | `packages/engine/scene3d`、`packages/engine/game` | schema、det，以及 L2 中确有消费者的包 | 同 L2 的禁向 | 同上；族内顺序见规则文件注释 `schema → det → {raster, authoring} → {scene3d, game} → compiler → sdk` |
| L4 编排 | `packages/engine/compiler` 及 `adapters/` | L0–L3 | sdk、gates | `no-layer-imports-gates`、`no-sdk-imports-components` |
| L5 生产链 | `runtime`、`postprocess`、`validator`、`gates` | L0–L4 | 互相之间的禁向 | `no-postprocess-writes-frames`、`no-validator-mutates`、`no-runtime-validator-cross` 等 |
| L6 公开入口 | `packages/sdk/api`、`packages/sdk/cli` | L0–L4 | components、gates（`quality.ts` 例外） | `no-sdk-imports-components`、`no-layer-imports-gates` 的 `pathNot` |

```mermaid
flowchart TD
    S[schema · 对外数据、单位、错误语义] --> D[det · 时间、随机、缓动、弹簧]
    D --> A[authoring · 平面几何、字排、人物、平面动效、着色]
    D --> R[raster · 像素、材质采样、合成、PNG]
    A --> S3[scene3d · 造型、地形、结构、人物、运动、环境、摄影、材质]
    R --> S3
    S3 --> G[game · 输入、离散模拟、二维碰撞、精灵、粒子、群体]
    S3 --> C[compiler · 装配、绑定、宿主、适配器]
    G --> C
    C --> SDK[sdk/api · sdk/cli]
    C --> RT[runtime · postprocess · validator · gates]
    SDK --> RT
```

### 三条不可越过的边界

1. **组件不导入内核**，只从注入上下文取能力（设计 L880；[依赖规则](../../.dependency-cruiser.cjs) `no-component-imports-runtime`）。
2. **领域不导入 compiler、runtime 或 SDK**（设计 §新能力怎样接到客户端 · L193；`no-family-imports-downstream`）。域内的新模块一律用本包相对导入或本包根导出。
3. **跨包不深导入**：`@framegantry/<pkg>/src/**` 一律禁止（`no-deep-package-imports`）。深导入绕过 `exports` 白名单，会让"改了内部文件"变成跨包破坏。

### 域内目录不新增包

设计的目标树把七域模块全部放在既有包内（`scene3d/src/{geometry,terrain,architecture,character,motion,environment,camera,lighting,materials}`、`authoring/src/{geometry,typography,figure,motion,shading}`、`compiler/src/adapters`、`game/src/collective`），并规定"树中列出的新模块跟随第一个实际消费者落地"（L87）。因此：

- 基座阶段不改 `package.json` 的 `workspaces`，不新建包目录。
- 新目录在该域的第一个真实消费者出现时创建，不预建空壳。
- 文件移动与全部引用更新在同一次变更完成；同名文件与目录不得同时承担一个入口（L156）。

新增包或改变依赖方向属于需要授权的变更（仓库规范：新增包或改变依赖方向要同步更新[包目录](packages.md)与依赖规则）。本册不提出这类变更。

## 三、目录与包结构落点

下表是基座九项契约的物理落点。"现状"列区分四种状态：**现有**（文件已存在且职责已对）、**现有·待拆**（文件存在但职责混装）、**拟设**（设计给的目录名，文件尚不存在）、**待定**（设计未给落点）。

| 编号 | 基座模块 | 落点 | 现状 | 消费者 | 设计依据 |
|---|---|---|---|---|---|
| B-C1 | 时钟与单位 | `det/src/time.ts` 与宿主注入的时钟 | 现有：`timeOf` / `frameAt` 已是全片唯一两处换算 | 七域全部 | L875、L989 |
| B-C2 | 随机子流 | `det/src/rng.ts`、`registry/src/seed.ts` | 现有：`rngStream(seed,label)`、`at(index)`、`deriveInstanceSeed` | 二维、人物、运动、水体、材质 | L878、L992 |
| B-C3 | 身份 | `registry/src/instance-tree.ts` 的实例路径、plan 的 `nodeId`、域内对象 ID | 现有；三级身份的差别写在 [plan.ts](../../packages/engine/schema/src/plan.ts) 注释里 | 七域全部 | L877、L716 |
| B-C4 | 六类结果 | `packages/engine/schema/src/results.ts` 与 `packages/engine/schema/contracts/results.json`（B-C5、B-C7 的数据部分同此） | 已落地，跨实例仅允许显式声明的锚点与屏幕投影 | 七域全部 | L788–L799 |
| B-C5 | 接触事件 | 拟设 `scene3d/src/motion/contact.ts` 的生产侧与共享事件形状 | 拟设 | 运动、人物、水体、材质、二维 | L803、L821 |
| B-C6 | 调度与求解等级 | `authoring/src/levels.ts`、`compiler/src/domain-mount.ts` 与 `compiler/src/host-template.ts` | 现有。扩展只读窗口、恢复预算与源采样依赖 | 七域全部 | L686–L693、L763–L784 |
| B-C7 | 绑定与引用 | `compiler/src/bindings.ts`（跨实例）与 `scene3d/src/bindings.ts`（镜头内），现有 [vendor-entry.ts](../../packages/engine/scene3d/src/vendor-entry.ts) 的 `bind` | 现有，保留绑定与注入方向 | 七域全部 | L739–L761 |
| B-C8 | 资源所有权 | [host-template.ts](../../packages/engine/compiler/src/host-template.ts) 与 `compiler/src/adapters/*` | 现有·待拆 | 三维、水体、材质、摄影 | L879、L191 |
| B-C9 | 拒绝口径 | [errors.ts](../../packages/engine/schema/src/internal/errors.ts) 的错误类型与各域具名错误 | 现有形态；域错误码表待定 D4 | 七域全部 | L193、L851 |

### 目标树里已有与尚缺的部分

设计的目标树（§目标目录 · L90–L149）逐项对照当前磁盘：

| 目标路径 | 现状 |
|---|---|
| `det/src/{time,rng,spring,retime}.ts` | 现有，另有 `ease.ts` |
| `authoring/src/{geometry,typography,motion,shading}` | 现有目录 |
| `authoring/src/typography/glyphs.ts` | 已有 fontkit 整形与轮廓读取 |
| `scene3d/src/{index,vendor-entry,scene-doc,model-doc,game-doc,direction}.ts` | 现有 |
| `scene3d/src/bindings.ts` | 现有 |
| `scene3d/src/{geometry,character,motion,environment,camera,materials}` | 已有局部实现。terrain、architecture 子目录与 lighting 按实际开发树核查 |
| `game/src/collective/` | 拟设 |
| `compiler/src/{assembly,host-template}.ts` 与 `compiler/src/adapters/` | 现有 |
| `compiler/src/bindings.ts`、`compiler/src/adapters/layer-effects.ts` | 绑定已有，图层效果按 08 核对 |
| `raster/src`、`registry/src`、`schema/src`、`sdk/{api,cli}/src` | 现有 |

这张表的作用是防止基座开工时把"拟设"当"现有"：设计 L201 明确"拟设表示建议的职责归属，查询现有实现请看拆分对照表"。
### 按需求定位改动入口

设计给了一张六行的追踪表（§按需求定位改动入口 · L170）：需求改变了什么 → 从哪里追踪 → 修改边界。它比目录树更常用，因为同一处代码会因需求类型不同而落到不同册。下表照抄六行，只补两列：本仓当前入口，以及这一行落在哪一册。判定标准仍是第一节那条——只影响一域进该域册，两册都要写同一段话才说得清的就是基座。

| 需求改变了什么 | 从哪里追踪（现状入口） | 修改边界 | 落在哪一册 | 依据 |
|---|---|---|---|---|
| 只改变题材或美术选择 | [镜头组件](../../components/shots)的清单、配置与主题 | 已有地形与材质参数足够时只改组合，**不增加地貌枚举或求解分支** | 02–08 的消费方改造节 | L174 |
| 多个消费者需要同一计算 | 从调用者回到持有完整输入的模块 | 车辆与人物都需要地表命中时，`terrain/query` 接收局部查询，返回面、位置和法线或未命中；车辆选轮点、人物选支撑脚，二者都不再插值高度 | 03 生产、04 与 05 消费；形状见本册 B-C4 | L175 |
| 需要新的领域间数据 | 生产者、挂载时持有的对象、全部读取方 | 静态支撑面按实例共享，轨迹按时刻查询，短时响应按事件时间窗采样；由 `direction` 组合依赖，**禁止领域相互启动渲染或通过全局状态交换上一帧结果** | 本册 B-C4、B-C6、B-C7 | L176 |
| 需要客户端可配置 | 组件清单与 [SDK 能力说明](../../packages/sdk/api/docs/assembly-sdk.md) 沿装配解释追到注入出口 | 能由组件表达就复用已有字段；确需公开新含义时同步字段、解析、诊断、绑定、示例与生成物；内部查询结果不写回项目文档 | 本册第五节；05 与 07 的字段表 | L177 |
| 改变画面如何绘制 | [适配器](../../packages/engine/compiler/src/adapters)里 Three、Pixi、DOM 或离线合成的实际消费者 | 领域交付变换、材质参数或纹理需求，适配器绑定资源并执行绘制；**仅改着色不重写物理表面，仅改采集不改领域** | 08（着色）、生产链（采集）、本册 B-C8 | L178 |
| 改变整片生产行为 | [runtime](../../packages/engine/runtime/src) 与 [postprocess](../../packages/engine/postprocess/src) | 引擎采样与成片分别留证；对照同一帧在领域输出、宿主画面与解码结果中的差异，定位丢失信息的边界 | 本册媒体生产 | L179 |

两列的用法：第三列是**边界**，越界就是设计不允许的改法；第四列是**责任人**，谁写这段文档。行 2 与行 3 是基座最容易被跳过的一类需求——它们看起来像“某一域内部的事”，实际要求两个领域对同一份形状达成一致。

## 四、核心契约

### 契约登记表

| 编号 | 契约 | 语义出处 | 唯一写入方 | 版本与冻结 |
|---|---|---|---|---|
| B-C1 | 时钟与单位 | L875、L989 | 宿主 | 本契约不新增字段；承载它的 `SCHEMA_VERSION`／`PLAN_VERSION` 按 A1 升到 0.4.0 |
| B-C2 | 随机子流 | L878、L992 | 各领域按对象 ID 派生 | 现有，无版本面 |
| B-C3 | 身份 | L877、L716 | registry 解析期 | plan 0.4.0 沿用 `instancePath` / `nodeId` |
| B-C4 | 六类结果 | L788–L799 | 见逐行 | `results` 契约冻结于 `SCHEMA_VERSION` 0.4.0（A1）；跨实例公开范围见现有绑定 |
| B-C5 | 接触事件 | L803、L821 | 运动域 | `results` 契约的一部分，同 `SCHEMA_VERSION` 0.4.0（A1） |
| B-C6 | 调度与求解等级 | L686–L693、L763–L786 | 领域声明与编排查 | 内部结构，不进作者字段（L686） |
| B-C7 | 绑定与引用 | L739–L761 | 两处 bindings 各管一层 | 只有数据部分（`ResultRef`，形状见 B-C4 字段级形状）进 `results`；绑定时序与失败口径是行为，不冻结；未写部分见 D12 |
| B-C8 | 资源所有权 | L879 | 创建者 | 无版本面 |
| B-C9 | 拒绝口径 | L193、L851 | 抛出方 | 复用现有错误类型 |

### B-C1 时钟与单位

**语义**（设计 L875、L989）：

- 宿主提供五项输入：项目帧率、全片时间、实例首帧、局部浮点帧、有效帧数。镜头进度是派生量，不是第六项输入。
- 局部秒 = 局部帧 ÷ fps；镜头进度 = 局部帧 ÷ max(1, 帧数−1)，限定在 0 到 1。
- 物理速度用米每秒，角速度用弧度每秒。
- 单帧取起点；末帧构图与实际秒数分开，不把物理时间拉伸到末帧。
- 显式逐帧像素、停格、剪辑仍按帧。
- 帧号从时钟派生，禁止秒与帧号各自可写（L877）。

**落地提议**：

```ts
// 提议名。语义字段不可少；命名可与实现对齐后调整。
export interface DomainClock {
  fps: number // 项目帧率，> 0；唯一来源是 plan.fps
  projectSeconds: number // 全片时间
  instanceStartFrame: number
  localFrame: number // 浮点，含子帧；子帧来源见待定 D9
  validFrames: number // 实例有效帧数，不含结束帧
}
export function localSecondsOf(clock: DomainClock): number // localFrame / fps
export function progressOf(clock: DomainClock): number // clamp(localFrame / max(1, validFrames - 1), 0, 1)
```

**现状锚点**：[time.ts](../../packages/engine/det/src/time.ts) 的 `timeOf(frame, fps)` 与 `frameAt(seconds, fps)`，注释写明"帧号 → 秒、秒 → 帧号是全片唯一的两处换算"，且非法帧与非法 fps 分别抛 `E_TIME_FRAME`、`E_TIME_FPS`。基座不重写这两处，只在其上补时钟装配。

**禁止**：猜默认帧率。现状范本是 [vendor-entry.ts](../../packages/engine/scene3d/src/vendor-entry.ts) 的 `buildScene`：场景带 game 块而 `input.fps` 缺失时抛 `E_GAME_FPS`，理由写在错误消息里——猜一个默认帧率会让同一份文档在别人机器上跑出另一条轨迹。基座把所有按帧自进的位置收敛到这条口径，设计 L989 点名五处：`authoring/solve` 的 `motionSolve` 默认帧率、`scene-doc` 的 `speed`、`set-pieces` 的 `spin`、`performers` 的 `wake`、`game-doc` 的步进及各组件固定周期。

### B-C2 随机子流

**语义**（设计 L878、L992）：

- 实例种子只由项目种子与实例路径派生，不依赖实例序号（[seed.ts](../../packages/engine/registry/src/seed.ts) 注释已写明这条）。
- 实例内按对象 ID 与"属性用途"调用 `rngStream`；没有逐人 ID 的群体用稳定组标识加组内索引。
- 外观变化不得推进运动游标。反例：现状 `performers` 的共享游标让观众消耗的随机数影响后续角色，同一角色入水帧随观众数变为 23.793157、23.795270、23.807509（设计 §已复现的边界与原因 · L463；目标是固定输入后不随无关观众改变）。
- 材质噪声、粒子索引、逐像素哈希用途不同，不用全局游标替换（L505 技术复用清单随机性行点名 `grain`）。

**提议口径（拼接格式是本册提议，不是设计原文）**：`label = <objectId> + '.' + <用途>`，用途字符串由所属领域自定，不建全局枚举表。设计只要求按对象 ID 与属性用途调用 `rngStream`（L992），并明确不要求建立全局函数注册表（L686）。

**现状锚点**：[rng.ts](../../packages/engine/det/src/rng.ts) 的 `rngStream(seed, label)` 与 `at(index)`：`at` 按索引独立取值、不推进游标，因此乱序 seek 与顺序渲染得到同一个数。

### B-C3 身份

设计只说"对象 ID 在实例内唯一，按业务引用连接，禁止通过遍历场景树猜对象"（L716）。现有代码已经分化出三级身份，基座必须把三者分清，否则跨实例引用与随机派生会互相污染。

| 级别 | 定义 | 稳定性 | 允许用途 | 依据 |
|---|---|---|---|---|
| 实例路径 `instancePath` | 根为 `node.id`，子节点为 `parent + '/children[' + index + ']'` | 插入或删除兄弟节点会整体位移 | 解析、种子派生、跨实例引用 | [instance-tree.ts](../../packages/engine/registry/src/instance-tree.ts)；设计 L877 |
| `nodeId` | 调用方显式给出、同一次运行内唯一，不从实例路径派生 | 稳定 | 相机目标与槽绑定 | [plan.ts](../../packages/engine/schema/src/plan.ts) 的 `PlanComponent.nodeId` 注释：含 `children` 下标的路径会因插入一个子节点而整体位移 |
| 对象 ID | 实例内唯一，业务语义命名 | 实例内稳定 | 域内绑定、事件身份、随机子流 | 设计 L716、L992 |

跨实例只传"规范实例路径 + 局部对象 ID + 结果名"，不传可修改的 `Object3D`、上下文、纹理句柄或 DOM 节点（设计 §镜头内共享空间与跨实例引用 · L712–L718）。不同实例中的同名对象互不相干：状态、种子与资源各自独立（L718）。

装配地址的稳定范围只到当前编译版本。跨版连续表演按[世界身份和装配地址](engine-architecture.md#对象身份和装配地址)查持久键与生成代次，禁止将新版数组下标当成旧版对象身份。

### B-C4 六类结果

设计用一张表把"谁写、谁读"钉死（§可复用的结果与唯一写入方 · L790–L799）。基座把这六行的语义原样保留为契约。**类型落点已定（2026-12-14 裁定 A1）**：进 `schema` 的 `results` 契约，见本节下一小节；跨实例范围以 B-C7 当前绑定为准。

| 结果 | 唯一写入方与最少数据 | 读取边界 | 依据 |
|---|---|---|---|
| 空间锚点 | 几何或已求解的角色提供对象身份、局部连接点、朝向与对应时刻的世界变换 | 手腕、道具、相机共用变换；明确点、方向与法线的变换差异；附着层级禁止循环 | L794 |
| 表面命中 | 地形或几何返回面标识、世界位置、法线或未命中 | 车辆、足底与镜头各按自己的射线选支撑面；未命中不能退回高度零 | L795 |
| 轨迹与姿态 | 运动域写角色根变换，人物域写局部关节与由此派生的末端轨迹 | 动作片段带根位移时先提取给运动域，姿态侧剔除已应用部分；渲染只读一次最终矩阵 | L796 |
| 接触 | 运动域基于主体形状或末端、目标表面与相对运动求出事件，记录主体、部位、表面、类型、时刻、位置、法线及相对速度 | 环境、材质与可选音频独立消费；冲击强度所需质量、面积与介质参数由各自模型提供，不从主体名称推断 | L797 |
| 镜头与屏幕投影 | 摄影域解机位，宿主按显式轨道约束提交最终视图，投影方输出屏幕点、视口与可见性 | 反射派生相机与 HUD 读同一时刻的最终视图；标签避让只移动文字，不反向推移三维主体 | L798 |
| 表面响应 | 环境域产生覆盖范围，材质域决定颜色、粗糙度与法线，适配器绑定资源 | 遮罩只影响对应实例与表面；GPU 的视觉位移不自动成为物理接触高度 | L799 |

**已有类型要改语义的一处**：现状 `EntryEvent` 以 `frame` 与 `velocity` 表达静水面上的作用点（[motion.ts](../../packages/engine/schema/src/results.ts)）。目标是把命中时间改为秒，并令相对速度 = 接触点速度减去表面在命中点的速度（含表面转动贡献）。切换时同步更新生产方、尾迹、喷溅、实体纹理与测试，且不得把当前 `velocity` 直接改名就当作相对速度（设计 L801–L803）。

### B-C4 的字段级形状

设计只给每类结果的“最少语义”，并明确“具体类型由生产领域维护”（L790）。跨册落地时字段名会分叉——这不是假设，02–08 交上来时已经分叉了（见下方对齐表）。01 是七册的共同前置，所以**由本册给唯一形状、唯一产出方与唯一消费方**：下游册引用编号，要改字段先改本册。下列形状是〔提议〕，语义字段不可少（“接口形状的口径”的三条不可改项），名字可与实现对齐后调整。

共同前提：`Vec3` 为米制、Y 向上（L875 的“空间”条）；所有带 `seconds` 的字段都是局部秒，帧号从时钟派生（B-C1）；`objectId`、`pointId`、`surfaceId` 都是**实例内**唯一（B-C3），跨实例传递时外层再加规范实例路径。

**落点已定（2026-12-14 裁定 A1）**：这些形状进 `schema` 冻结契约，落 `packages/engine/schema/src/results.ts`，登记为 `results` 契约（`ContractName` 增一项、快照 `packages/engine/schema/contracts/results.json`、版本随 `SCHEMA_VERSION` 0.4.0）。所以下面每个字段都是**冻结字段**：删字段、丢枚举取值与改类型属破坏性变更，要另走授权并升主版本；名字只在首次落地时可与实现对齐，落地后不再调整。进冻结面的只有数据形状——函数（`attachWorldAt`、求交、投影）留在 03／04／07，`DomainContact`（B-C5）与 `ResultRef`（B-C7 的数据部分）一并进 `results`。

```ts
// 空间锚点：产出 03（几何）与 04（已求解的角色）；消费 04、07、02
export interface AttachPoint {
  objectId: string
  pointId: string
  localPosition: Vec3
  localNormal: Vec3
  localForward: Vec3
}
export function attachWorldAt(
  point: AttachPoint,
  transformAt: (seconds: number) => ReadonlyArray<number>, // 同秒完整世界仿射矩阵，列主序 16 项
  seconds: number
): { position: Vec3; normal: Vec3; forward: Vec3 }

// 表面命中：产出 03；消费 04（支撑脚）、05（车辆轮点）、07（净空）、08（坡度）
export interface SurfaceHit {
  surfaceId: string
  faceId: number            // 与绘制用 index 对齐的三角形序号
  worldPoint: Vec3
  worldNormal: Vec3         // 几何法线：接触、支撑、坡度都用它
  worldNormalSmooth: Vec3   // 平滑法线：只供外观（L259），不得用于接触
  distance: number          // 世界距离，射线从起点量起，最近点从查询点量起
}
export interface SurfaceQuery {
  ray(origin: Vec3, direction: Vec3, opts?: { maxDistance?: number }): SurfaceHit[]
  supportUnder(x: number, z: number): SurfaceHit | null // 仅单层，多层使用带高度和距离上限的 ray
  closestOn(surfaceId: string, worldPoint: Vec3): SurfaceHit | null
  worldMatrix(surfaceId: string): ReadonlyArray<number> // 当前采样，列主序 16 项
}

// 包围范围与遮挡体集合：产出 03；消费 07（取景、跟踪、阴影覆盖）
export interface WorldBounds {
  objectId: string
  seconds: number   // 同帧；不跨帧插值，07 不得拿上一帧的盒子
  min: Vec3
  max: Vec3
}
export interface OccluderQuery {
  blockersOf(seconds: number, from: Vec3, to: Vec3): Array<{ objectId: string; distance: number }>
}

// 路径到达时刻：产出 03（geometry/route.ts）；消费 05（轨迹与车辆）
export interface RouteSample {
  seconds: number
  arcLength: number        // 局部空间弧长；世界弧长的换算不藏在调用方
  position: Vec3
  tangent: Vec3
  arrivalSeconds: number   // 到达该弧长位置的时刻，由速度计划积分得到
}
export interface CurveQuery { // 已绑定指定对象和有向曲线
  sampleAt(fraction: number, seconds: number, metric: 'local' | 'world'): {
    worldPoint: Vec3
    worldTangent: Vec3
  }
}
export interface RouteQuery {
  at(seconds: number): RouteSample
  arrivalAt(arcLength: number): number | null // 速度计划内首次到达秒，未到达为 null
}

// 屏幕投影与可见性：最终视图提交后由宿主投影；消费 02 的 HUD、07 的派生相机
export type Visibility =
  | { kind: 'visible' }
  | { kind: 'occluded'; by: string[]; evidence: 'ray' | 'depth' }
  | { kind: 'unknown'; reason: 'no-occluder-set' | 'frustum-only' }
export interface ScreenProjection {
  objectId: string
  resultName: string   // 锚点结果名；跨实例只传“规范实例路径 + 局部对象 ID + 结果名”（L717）
  viewId: string       // 来源实例路径随 ResultRef 绑定，视图由宿主请求选定
  seconds: number      // 同一视图的源采样秒，含子帧
  point: [number, number] | null // 视口局部像素，左上为原点，向右下为正
  edgeDirection: [number, number] | null // 从视口中心出发的像素方向，镜后与侧越界使用
  viewport: { width: number; height: number }
  depth: number        // 沿相机前向的有符号距离，前方为正
  clip: 'inside' | 'lateral' | 'behind' | 'near' | 'far'
  visibility: Visibility
}

// 跨实例引用选择器（B-C7 的数据部分）：正本只给三段，字段来源见下方说明
export interface ResultRef {
  instancePath: string  // 规范实例路径：根为 node.id，子为 parent + '/children[' + 下标 + ']'（L717；与 B-C3 同一口径）
  objectId: string      // 局部对象 ID，实例内唯一；按业务引用连接，禁止遍历场景树猜对象（L716）
  resultName: string    // 生产者显式公开的结果名（L717）
}

// 以下为共享结果的字段示意，以 schema/src/results.ts 的冻结定义为准
export interface ReleaseState {
  objectId: string
  seconds: number
  position: Vec3
  quaternion: Quat
  linearVelocity: Vec3
  angularVelocity: Vec3
}
export interface RootSample {
  objectId: string
  seconds: number
  position: Vec3
  quaternion: Quat
  worldVelocity: Vec3
}
export interface PoseSample {
  objectId: string
  seconds: number
  joints: ReadonlyArray<{ jointId: string; localPosition: Vec3; localRotation: Quat }>
  endpoints: ReadonlyArray<{ pointId: string; worldPoint: Vec3; worldVelocity: Vec3 }>
}
export interface CoverageDescriptor {
  owner: ResultRef
  surfaceId: string
  space: 'world-xz'
  rect: { origin: Vec3; size: [number, number] }
  resolution: [number, number]
  validWindow: { fromSeconds: number; toSeconds: number }
}
```

05 写根轨迹，04 将片段根位移提取给 05 后只写局部姿态与最终末端。03 的完整父变换只应用一次。运行时核对记录、对象代次与源采样秒，禁止拼接异时结果。06 写覆盖描述和本地采样器，08 只绑定读取。描述中的 `ResultRef` 标识本实例生产者，不授予跨实例访问。现有描述只支持世界水平面，其他空间须明确转换或拒绝。

**`ResultRef` 的三段都来自正本原文，一字不多**（§镜头内共享空间与跨实例引用 · L717：生产者显式公开只读结果，消费者引用“规范实例路径、局部对象 ID 和结果名”；L716 给对象 ID 的实例内唯一与“禁止遍历场景树猜对象”）。跨实例只传值或受控只读样本，不传可修改的 `Object3D`、上下文、纹理句柄或 DOM 节点（L717）——这条是形状的边界，不是建议，`ResultRef` 里不得出现任何句柄字段。

**正本没写到字段级的三件事，见待定 D12**：`resultName` 的命名与命名空间规则；同实例引用是否也走 `ResultRef`（L717 只说“优先在同一实例完成投影与叠加”，没说形状）；引用是否绑定装配版本、异步资产过期时引用如何失效（L710 只规定了结果归属，没规定引用）。在 D12 裁定前，`ResultRef` 只按上面三段落地，不预加版本、可选标记或通配写法。

**五处形状的现状**（原是 02–08 交上来时的实读；A1 之后一处已收口，其余四处形状已落在 `results`，只剩实现与引用要改）：

| 形状 | 分叉 | 本册定法 | 谁要改 |
|---|---|---|---|
| `SurfaceHit` | 已收口（A1）：形状冻结在 `results`，六字段 `surfaceId`、`faceId`、`worldPoint`、`worldNormal`、`worldNormalSmooth`、`distance`；03 册 G-5 与 04 册 C4-5 都已改成从 `@framegantry/schema` 导入 | 唯一形状就是 `results.SurfaceHit`，本册不再裁定字段名；`point`／`normal` 同义别名在 03、04 两册都已不存在（04 的 C4-5 内联声明已删） | 无（03、04 已按 `results` import，不留别名）；此后改字段走契约授权与升版本 |
| 平滑法线 | 03 只给 `worldNormal`；08 的边界问题 X6 需要平滑法线做跨块对齐 | 两条线都在 `results.SurfaceHit`：接触、支撑、坡度用 `worldNormal`，外观用 `worldNormalSmooth`，不得互替（L259） | 形状在 `results`，03 只需在实现中返回两条法线（不补字段、不改契约）；08 按 `results` 引用 |
| `AttachPoint` | 03 册已给出同名字段与 `attachWorldAt` | 直接采为本册形状，不改字段名；04 与 07 按此消费 | 无 |
| 路径和最近点 | 03 在同秒对象变换上绑定 CurveQuery、SurfaceQuery，另接速度计划生成 RouteQuery | 04、07 共读有向曲线，05 读行程。最近点沿用 SurfaceHit，查询函数不进 schema | M2 先核对数据，03 实现并独立对照 |
| 屏幕投影 | 02 只消费不生产；07 持有 `Visibility` 三态 | 投影在最终视图提交之后才成立；`Visibility` 三态以 07 的语义为准并原样收进 `results`，不另立第二套 | 形状在 `results`，07 删掉本地定义改引 `results`（不补字段、不改契约） |

**投影采样。** 宿主在提交最终视图后，按来源实例、对象、结果、视图、源采样秒关联，跨实例仍以 ResultRef 选输出，视图与时间取自调度请求。若同秒存在不同投影样本，用独立视图键隔离。先判 depth ≤ 0 为 behind，再按实际裁剪面判 near、far，最后按视口判 lateral 或 inside。前三种 point 为空，后两种给未夹取的有限像素。裁剪和遮挡各自判定，视锥外不推断被遮挡。M2 对照透视与正交、光轴前后、零深度、近远面外、同秒双视图与子帧。M4 复验按键读取和缺失拒绝。同一时刻对不同视图的跨实例输出还须有不同生产者或具名结果，按现有绑定区分。

镜后目标由投影方取相机局部右、上分量，按当前投影比例和视口换算成向右、向下的单位像素方向，不除以负深度。正后轴或相机原点无方向时返回 null。侧越界取视口中心到投影点方向。HUD 只做二维射线与安全框求交。用镜后左、右、正后轴和零深度分别验方向和缺席。

**跨实例范围（D3 的现行实现）。** [绑定器](../../packages/engine/compiler/src/bindings.ts)只接受显式公开的 `attachPoint` 与 `screenProjection`。真实绑定用 `ResultRef` 选择，投影的 `seconds` 是生产者局部秒。相机提交、轨迹、姿态、表面和接触仍在实例内。扩大种类需要另行评估契约影响。

04 的 `SupportQuery.at(seconds): SurfaceQuery` 选择 03 在指定实例、源秒的几何快照。调用者按支撑条件从限长 ray 的有序命中中选面，再按 surfaceId 读 worldMatrix。锁定时和当前采样时允许不同世界变换，两次查询各自与当时绘制的网格同源（L819）。

### B-C5 接触事件身份

**语义**（设计 L803、L821）：

- 身份 = 稳定主体 + 部位 + 表面 + 事件种类 + 同一轨迹中的穿越序号。
- 序号由完整源轨迹决定。仅在真实起点判初始重叠，任意窗口 [a,b) 从前缀重算或恢复 a 之前的内外状态、未闭合接触起点与下一序号，边界事件只处理一次。检查点绑定输入摘要，过期则重算。两次入水跨段且首波未消时，顺播、倒查、重叠窗口和断点恢复须逐键逐秒一致。
- 求交用明确的半开时间区间，区间边缘只归一侧，首次起点单独处理；持续接触用进入与离开之间的区间描述。
- 05 向 06、音频等消费者绑定只读 `isInitialOverlap(event: DomainContact): boolean`，以源轨迹版本和完整事件键关联初态，随检查点恢复或前缀重算。缺失或版本不符时拒用，不能猜为 false。函数留域内，不增加事件种类。
- 尾迹按接触起点与发射周期计算索引，不按 `drawAt` 次数增发。
- 消费者按各自寿命查询窗口；分段起点仍能读到早先发生且尚未消退的波纹。
- 无命中返回空集合，不能伪造原点事件（L189）。

**落地提议**：

```ts
// 提议名。字段逐项对应设计 L797 与 L803 的清单。
export interface DomainContact {
  subjectId: string
  partId: string
  surfaceId: string
  kind: 'enter' | 'exit' | 'persist'
  seconds: number // 唯一时间来源是秒；帧号从时钟派生
  worldPoint: [number, number, number]
  worldNormal: [number, number, number]
  relativeVelocity: [number, number, number]
  crossingIndex: number // 同一轨迹中的穿越序号
}
```

**必须被反例覆盖的四条**（L821）：两块不同 ID 的石头同刻同位入水应得到两条记录；重复查询同一时间窗不追加副本；离开后重入应序号改变并新增事件；可见波纹可叠加，但不能从波纹数量反推事件数量。

### B-C6 调度与求解等级

**四问**（设计 §需要调度的最小信息 · L686–L693）：领域只在跨对象依赖、资源准备或多方共享时把四项交给编排方。它们描述内部职责，**不增加作者字段**（L686）。

| 问题 | 领域交出的信息 | 编排方的决定 | 依据 |
|---|---|---|---|
| 结果属于谁 | 实例路径、局部对象、具名结果、来源声明 | 合并同一结果的多个读取；不同输入即使同一算法也不合并 | L690 |
| 何时可读 | 需要的输入、有效区间、时间映射、准备或采样阶段、可否缺席 | 静态依赖编译期解析，资产相关边挂载后确定；先准备再采样 | L691 |
| 谁能修改 | 申请控制的对象、通道、区间、硬约束或软目标 | 不相交通道独立处理；重叠交唯一写入方合并或报告 | L692 |
| 计算怎样执行 | 默认执行方式、所需资源、结果寿命、恢复条件与可度量限制 | 按求解等级检查可行性；释放时先解除消费者再释放最后一份引用 | L693 |

**三级求解**（§求解等级如何约束执行 · L763–L777）：

| 等级 | 执行方式 | 证明约束生效的判据 |
|---|---|---|
| L0 静态准备 | 挂载时构建一次局部几何或固定布局，消费者复用 | 重取帧、只换相机不重建；改变截面后新实例得到新轮廓；拒绝把依赖采样时刻的最终位姿当静态值 |
| L1 逐帧查询 | 按指定时刻纯查询；对支持误差界的输出须定义参照解、度量、单位与适用区间 | 用独立参照覆盖端点、极值与子帧；无法满足时拒绝该要求 |
| L2 有界烘焙 | 挂载阶段建可随机读取的表，记录一次烘焙耗时 | 分别制造超时、超容量、无表三类失败；不承诺硬实时 |

执行记录沿用实例与输出身份，关联策略、预算、测量结果、消费者与失败阶段；实测耗时只用于诊断，不进确定性内容指纹，也不据此静默换算法（L775–L777）。检查点重放归领域准备：从请求区间开始前恢复最近有效状态，准备结束前不开放目标采样（L777）。 显式 L2 要求全程只读表，不能用按需恢复冒充。M3 以两个读者共享一次烘焙、过期输入重算和不可中断超时结果拒用验证。分别测检查点存储、最远恢复步数和耗时，压缩须事先允许且满足误差承诺。

**采样的四个阶段**（§一次采样如何穿过宿主 · L781–L786）：

1. **准备**：组件在 mount 选择预设与目标；镜头绑定对象、预计算可共享的静态曲线与表面；需要跨实例输出时先收集声明再等依赖就绪，不能让两个 mount 互相等待。
2. **求值**：宿主给出同一全片采样时刻；镜头按局部时间求根、姿态、接触与环境；一次采样中的多个读取方共享同一结果，子帧不得只按整数帧命中缓存。
3. **锁定视图**：显式相机轨作为约束传给摄影计算，自动构图只补未锁定量；宿主提交最终机位之后再投影锚点。
4. **绘制与交付**：适配器按通道依赖绘制；所有本次必需输出就绪才允许采集；中途失败保留实例、时刻与原始原因，不交付上一帧缓存。


**失效与复用**（§修改输入后哪些结果失效 · L699–L710；缓存键要求见 L878）：

| 作者改动 | 必须失效 | 可复用 | 依据 |
|---|---|---|---|
| 平台只改刚体位移 | 世界目标、受约束姿态、依赖手位的构图与投影 | 局部弧长表、骨架绑定；改曲线形状时弧长表也失效 | L705 |
| 右手改左手，或删除 slide | 重绑控制通道、释放原约束、重查冲突并恢复基础动作 | 行走路径与栏杆网格；独立跟拍仍指向原指定右掌 | L706 |
| 只换取景或标注颜色 | 取景改变要重算投影与下游视图效果；换色只刷新相关绘制 | 不反向重算世界接触；屏幕空间约束须显式声明依赖 | L707 |
| 修改某时刻的模拟输入 | 从最早受影响的模拟步之前仍有效的检查点重放，更新依赖的事件与片段 | 无效状态不能作恢复源；插值、预读、转场提前量与运动模糊会把影响扩到相邻甚至更早的输出帧 | L708 |

缓存键必须覆盖种子、输入、单位、步长、资产与求解版本，失效时不得复用陈旧状态（L878）；异步加载结果归属发起它的装配版本，过期结果只能释放，不能覆盖新绑定（L710）。

**禁止**：两个 `drawAt` 互相读取旧值（L747）；用"离最终掌心最近的点"反过来定义同一个最终掌心（L695–L697 的同帧循环）；每帧扫描整个注册表（L745）。

### B-C7 绑定与引用

**语义**（§引用、调度与失败处理 · L739–L749；§声明、绑定与采样分别能证明什么 · L751–L761）：两处 `bindings` 处理不同对象——编译器只连接公开的实例结果，三维包只解析镜头局部对象。若需求只涉及局部握点，不扩展全局装配契约。

| 阶段 | 只能证明 | 反例与处理 | 依据 |
|---|---|---|---|
| 编译期声明 | 路径、公开输出、类型与空间、可静态判定的时间覆盖、依赖环 | 未声明输出、把世界点接到要求屏幕点的输入应报告声明双方；资产成员尚待验证时不得宣告可用 | L757 |
| 挂载期绑定 | 声明已映射到实际对象，宿主确认必需结果就绪后才开放采样 | 已声明握点但资产缺骨骼：首次绘制前失败并释放已分配资源，报告资产、实例、输出与依赖者；交换加载顺序不改变结论 | L758 |
| 运行期取样 | 该时刻的活动性、可见性、位置与约束可达性 | 锚点存在但移出视口应按标注规则隐藏；必需支撑失效应按动作契约报告，不重跑清单解析 | L759 |

**失败矩阵**（L743–L747）：

| 情形 | 必须报告 | 禁止 |
|---|---|---|
| 缺对象、同作用域重名、结果类型不符、强依赖成环 | 双方路径、结果名、依赖链 | 用同一个空值表达四类 |
| 必需结果的活动区间不覆盖消费时刻 | 实例、时刻、结果名 | 沿用上一帧的值 |
| 允许缺席（如标注） | 显式隐藏 | 当作未命中 |
| 合法的未命中 | 空集合 | 与资源加载失败共用返回值 |
| 绑定失败 | 释放已建资源，不发布半成品 | 交付半成品 |

"声明缺失、实际绑定失败和合法暂时缺席不能共用同一个空值"（L761）是本契约的验收总纲。

### B-C8 资源所有权

**语义**（设计 L879、L191 的销毁行、L495）：

- 挂载期建共享几何、纹理、轨迹与必要状态表；采样期只更新变换、事件窗口与 GPU 数据。
- 销毁时按所有权释放共享资源，避免同一纹理或实例批次被重复销毁；同一共享资源由最后一个使用者释放。
- 无水场景不分配水体资源；无镜像消费者不建镜像目标。
- 相机、渲染器和硬件探测由现有宿主管理。
- 领域不得直接创建第二个 renderer 或启动时钟（L495）。

**验收形状**（L191）：两个实例先后卸载，先卸载的不能破坏后者；关闭反射后核对实际绘制趟次与资源释放。这类断言写的是资源创建次数，不是"没有抛错"。

### B-C9 错误与拒绝口径

**可以复用的现有形态**（[errors.ts](../../packages/engine/schema/src/internal/errors.ts) 等地实读）：

| 类型 | 形态 | 现有用途 |
|---|---|---|
| `RefuseError` | `{ what, why, alternatives[] }` 三段式 | 不支持的模式与环境；F3 要求携带"不支持什么 + 为什么 + 可选替代" |
| `SdkError` | 固定 `ErrorCode` 联合 | SDK 入口 |
| `PrimitiveError` | `code + primitiveName + detail` | 原语注册：非法名字、未知命名空间、重复 |
| `DeterminismError` | `code + detail` | 种子与子流标签 |
| `EaseError` | `code + detail` | 时间换算 |
| 域内具名错误 | 各包 `errors.ts` | 如 `game/src/errors.ts` |

**设计对拒绝语义的要求**（逐条可断言）：

| 情形 | 必须表达 | 禁止 | 依据 |
|---|---|---|---|
| 缺目标（槽或引用） | 实例与引用路径 | 静默跳过该实例 | L187、L743 |
| 目标不可达 | 目标点、实际点与残差 | 静默返回最近姿态并宣称成功 | L851 |
| 硬约束冲突（同手两互斥目标） | 双方目标与重叠时间，拒绝该组合 | 按组件加载顺序裁决 | L851 |
| 轮廓缺失 | 指出受影响图层 | 改用矩形或手画路径 | L230 |
| 未知名字 | 显式失败 | 返回 `undefined` 装扮成 `null` 函数 | [primitives/registry.ts](../../packages/engine/compiler/src/primitives/registry.ts) 头注释的现状惯例 |
| 未命中 | 空集合 | 伪造原点事件 | L189 |
| 缺帧率 | 明确拒绝 | 猜 24 fps | L989 与 `E_GAME_FPS` 现状 |

新增域错误码的命名与编号未在设计中给出，见待定 D4。基座只固定"必须有码、必须分段、必须区分三类缺席"，不固定码表。

### 契约版本与冻结

现状四份契约版本（[version.ts](../../packages/engine/schema/src/version.ts) 实读）：`SCHEMA_VERSION` 0.4.0、`PLAN_VERSION` 0.4.0、`MANIFEST_VERSION` 1.2.0、`SDK_VERSION` 1.0.0。"只允许增不允语义变更"由 [contracts.ts](../../packages/engine/schema/src/contracts.ts) 的 `diffContract` 机械执行：删字段、丢枚举取值、改类型即破坏性变更，必须升主版本并换快照。

A1 已完成版本切换。下表保留迁移范围供回归对照。后续任务默认沿用当前版本，新增或改变冻结契约时另查消费者、升级影响和授权。

| 项 | 落地 | 为什么是这样 |
|---|---|---|
| 数据形状 | 新增 `packages/engine/schema/src/results.ts`：`Vec3`、`Quat` 只读元组与各结果的 zod 形状及导出类型；只放可序列化数据 | `schema` 不依赖其它 `@framegantry` 包，也不依赖 Three，所以坐标用元组不用 `Vector3` |
| 冻结登记 | `contracts.ts` 的 `ContractName` 增 `'results'`，`CONTRACT_VERSIONS.results = SCHEMA_VERSION`，新增快照 `packages/engine/schema/contracts/results.json` | `GR-G30-01` 要求快照 `version` 等于 `CONTRACT_VERSIONS`，不同步即失败；`G30①` 的比较方向是快照 → live，新增字段不阻断 |
| 版本号 | `SCHEMA_VERSION` 0.3.0 → **0.4.0**；`PLAN_VERSION` 0.3.0 → **0.4.0**；`MANIFEST_VERSION` 1.2.0、`SDK_VERSION` 1.0.0 不动 | 本次只加不删，按 `version.ts` 的先例（v0.2 → v0.3 是「只加字段」）取次版本；主版本留给破坏性变更 |
| 为什么 `PLAN_VERSION` 也动 | plan 的槽与引用面要能写「结果名」选择器：现有 path 与 slots 不自动提供跨实例结果引用（L717） | 作者字段新增可选字段，同属只加；`E_PLAN_VERSION_UNSUPPORTED` 会让 0.3.0 的 plan 被拒，这是单点切换的预期结果 |
| 生成物 | `npm run gen:schema` 重生成 `schema/src/json-schema/*`；`npm run spec:sync` 同步字段表 | 手改生成物会被门禁判为不一致 |
| 文档 | `doc/reference/contracts.md` 增 `results` 契约与版本行；`doc/reference/releases.md` 的 `plan@0.3.0` 行改成 `plan@0.4.0` | 后一行由 `tests/unit/gates/contract-version.test.ts` 直接改写，不改即失败 |
| 用例 | `tests/unit/schema/plan-0-3-0.test.ts` 的 `assert.equal(PLAN_VERSION, '0.3.0')` 与文件名都绑定旧版本：旧文件随切换退役，新建 `plan-0-4-0.test.ts`，编号不复用；`contracts.test.ts`、`contract-sync.test.ts`、`tests/gates/two-sided.test.ts` 引用常量，改常量即跟随 | 不要为了少改测试把版本号写死成旧值 |


## 五、注册与扩展点

设计用一张能力表说明"一次能力扩展只接到实际需要的出口"（§能力如何被发现与调用 · L575–L585），再用三行说明什么范围的改动算合理（§领域工厂如何保持中央入口稳定 · L621–L623）。

| 通道 | 现状实读 | 目标接法 | 禁止 | 依据 |
|---|---|---|---|---|
| 组件清单与实例 | manifest 1.2.0、`registry/src/assembly-resolve.ts`、实例树 | 沿用组件 ID、版本、规范实例路径、槽与资产 | 不为单个手势或每棵树开时间线实例 | L581 |
| 内置基础原语 | [primitives/registry.ts](../../packages/engine/compiler/src/primitives/registry.ts)：只接受 `draw`、`composite`、`audio`、`det` 四个命名空间，名字为两段 kebab，重名与未知命名空间显式失败 | 新的通用基础运算按所属命名空间接入 | 不放开动态注册任意名称；角色动作、三维对象与题材预设留在所属领域 | L582 |
| 二维造型与查询 | [catalog.ts](../../packages/engine/authoring/src/catalog.ts) 与包根的 `catalog.json`（32 成员）、[authoring-channel.ts](../../packages/engine/compiler/src/authoring-channel.ts) | 成员描述与实现同源；挂载期准备几何，帧内只做可重复查询 | 静帧入口不得因此依赖 Three | L583 |
| 三维实例能力 | [vendor-entry.ts](../../packages/engine/scene3d/src/vendor-entry.ts) 的 `makeApi` / `bind` 与 `SCENE3D_GLOBAL` | 内部算法直接导入包内模块；组件确需调用时由绑定工厂提供领域函数与受控资源；一个通用运算只绑定一次 | 不为每个动作或题材加顶层函数 | L584 |
| 客户端能力说明 | [describe.ts](../../packages/sdk/api/src/describe.ts) 现读原语、造型目录与文档种类 | 由领域公开定义派生生成物，SDK 只读生成物 | 内部函数不进公开目录；不能"只有源码可见" | L585 |
| 领域公开定义 | 拟设。设计只指定 `scene3d/src/character/index.ts` 为"领域公开绑定与可描述成员，内部助手不导出" | 维护名称、输入、结果、可用阶段、所需资源；SDK 描述只提取可序列化部分 | 实例绑定不得把本实例主题或 GPU 句柄缓存给下一实例；工厂只在需要时创建昂贵资源 | L601–L625，落点见待定 D2 |

### 扩展场景的最小改动集

| 扩展场景 | 合理变更范围 | 需要解释的异常差异 | 依据 |
|---|---|---|---|
| 新题材使用既有能力 | 装配、资产、预设，必要时项目组件 | `direction`、`vendor-entry`、registry 或宿主出现题材识别 | L621 |
| 已有领域新增运算 | 所属领域、相应声明、生成物与定向用例 | `makeApi` 逐个转发新函数；SDK 手抄参数定义；宿主按运算名分派 | L622 |
| 新增领域或运行语义 | 说明原有注入与采样边界为何不足，仅扩领域入口 | 一个领域的普通算法被迫修改其它领域、设备探测或全局时间线 | L623 |

### 什么不算扩展

- 生成目录更新、领域内部导出变化不等于中央协议扩张（L625）。
- 迁出旧平铺函数时同时切换仓内消费者并删除旧出口，不长期保留平铺与分域两套调用方式（L625）。

这两条是基座的反膨胀判据：任何一次扩展若需要新增一张全局能力表、一份手工参数副本或一条按运算名分派的分支，就已经越过设计允许的边界。

## 六、与现有实现的关系

### 替换、保留与删除

设计给了逐文件的拆分对照（§现有代码怎样拆 · L154–L168）与过拟合诊断（§代码去向与过拟合风险 · L516–L532）。基座负责其中与骨架相关的部分：入口的保留、拆分、删除判定与调用点切换；领域内部的算法迁移归各领域册。

| 现有文件 | 目标归属 | 处置 | 依据 |
|---|---|---|---|
| `scene3d/src/motion.ts` | `geometry/alignment.ts`、`geometry/route.ts`、`motion/trajectory.ts`、`motion/contact.ts`、`environment/spray.ts` | 拆分；最后一个函数迁出后删除 | L160 |
| `scene3d/src/scene-doc.ts` | `terrain/field.ts`、`terrain/mesh.ts`、`terrain/query.ts`，相机、天空、水面与灯光按下游任务迁出 | 拆分；保留解析与构建入口 | L161 |
| `scene3d/src/{architecture,platform,staging,set-pieces,scenery}.ts` | `architecture/structure.ts`、`geometry/route.ts`、`geometry/batching.ts` | 拆分；复用的工厂保留，硬编码分支删除 | L162 |
| `scene3d/src/performers.ts` | `character/{rig,locomotion,grip,pose,crowd}.ts` | 拆分；先隔离随机流再拆 | L163 |
| `scene3d/src/water.ts` 与 `direction.ts` | `environment/water.ts`、`environment/waves.ts`，专用着色按用途放 `environment` 或 `materials` | 拆分；compiler 对反射目标、纹理与绘制顺序的所有权保留 | L164 |
| `scene3d/src/game-doc.ts` | `motion/vehicle.ts`、`motion/replay.ts` | 拆分；保留输入解析、容量估算与烘焙入口 | L165 |
| `scene3d/src/direction.ts` 与 `vendor-entry.ts` | 先提材质选择、灯光范围、镜头姿态，再把 hall、platforms、cast 移入组件 | 拆分；`vendor-entry` 负责注入与绑定，`direction` 负责挂载与采样 | L166 |
| `authoring/src/geometry/illustration.ts`、`raster/src/illustration.ts` | 前者组合显式声明的部件，后者消费局部蒙版 | 拆分；同步静帧 SDK、页面适配器与用例 | L167 |
| `compiler/src/{shot-camera,response-track,host-template}.ts` | 轨道解析与提交保留，空间解归 `scene3d/camera` 与 `lighting`，平面响应归 `authoring/motion` | 拆分；先明确显式机位与自动取景的优先级 | L168 |
| [泳馆](../../packages/sdk/api/examples/scenery/components/shots/pool/src/index.ts) 与 [展廊](../../packages/sdk/api/examples/scenery/components/shots/gallery/src/index.ts) | 留在示例层，不进基座 | 位置意图保留，新增可引用的支撑面与边线（走 B-C4 的表面命中与附着点）；改台高或旋转整组时人物自动跟随；**展廊只验证重复件、遮挡和镜面，不能替代水体与动作验收** | L532 |

**判定口径**（L156）：每行先在原入口建立行为对照，再移动计算与调用点；保留的入口要有实际职责；旧文件只剩转发就删除并修正包根导出、测试与打包引用；避免同名文件与目录同时承担一个入口。

**两行的相机、灯光与阴影子句不由本册收口。** 设计 §代码去向与过拟合风险 整节归本册（见第九节归属表），但其中两行只有 07 能落地：L522 要求把 `direction.ts` 的阴影范围与贴图配置交给摄影与适配器；L531 要求正式相机轨只解析一次、镜像／景深／视锥／屏幕构图消费相同位姿、以可见主体和投影对象范围求阴影覆盖。本册只保留归属判定（它们不属编排层）与“从哪个入口切”，具体处置清单见 07 册第五节；07 不复制整节，本册不预写相机算法。

### 保留不动的部分

- 装配解析、计划生成、捕获凭据与宿主页面生成（`compiler/src/assembly.ts`、`host-template.ts`）继续持有其职责，只接受基座契约的接入点改造（设计 §编排、生产与证据边界 · L907–L917）。
- `schema` 的稳定字段、`registry` 的实例树与种子、SDK 的公开入口与 CLI 参数语义不因基座而改（同上）。
- 依赖规则文件与包目录映射继续作为唯一事实源（[.dependency-cruiser.cjs](../../.dependency-cruiser.cjs) 头注释：该文件同时是 depcruise 配置与测试的唯一规则表）。

### 切换方式与冲突记录

仓库约定是单点切换、不留迁移、兼容或过渡代码。设计在"实施验证与单一实现交付"给出同样口径：不考虑旧项目兼容，每个领域切换时先列出所有生产者和消费者，同时更新实现、绑定、仓内组件、示例、夹具、断言与文档，删除旧函数、旧单位、分流开关、别名和只服务历史输入的迁移代码，旧样本只作对照数据，不保留第二条运行链（L1140）。**两者一致，本册不记录冲突。**

**开发依赖。** 01 的共享契约已落地。各域可用解析输入并行验证，跨域交付需要接到真实生产者与读者。按[开发总计划](engine-development.md#交付顺序)安排交接。已有结果直接从 schema 引用，新增计算随第一个实际消费者落地。

## 七、开发顺序与里程碑

### 从基座接到交互和成片

按[总计划](engine-development.md#交付顺序)交接。M0–M7 记录初次切换的范围和反例。已落地部分运行回归，不重复升版。下文原始台账的行号、删除前符号和数量只用于定位原行为，以当前仓库及安装包的真实读者复核。

| 接到哪个里程碑 | 当前增量与模块 | 交付前必须能区分 |
|---|---|---|
| M1、M2 | registry 把世界键与编译地址分开。det 按持久身份和用途派生运动随机流。重生代次随运行状态恢复 | 前插字幕改变路径但不改变轨迹。销毁再生成使旧引用失效 |
| M3、M6 | 宿主持有会话、私有求解与发布边界。接 05 的分段轨迹、检查点及事件窗口，旧状态等最后读者完成才释放 | 步内接合立即改变余步，失败无部分提交。L2 补算在准备期，非表格点拒绝 |
| M4 | 按[片段映射](engine-development.md#g-片段映射和最终视图)区分输出秒、生产者局部秒与源秒。源样本先校验记录、对象代次和视图，再交付跨实例投影 | 第 12 秒硬切时局部秒 0 与 2 指向同一源 4 秒。双源叠化交换读取次序不串结果 |
| M5 | SDK 只组合已登记的触发、条件与效果。会话记录所见控制视图、已解析动作、采用步与规则状态，编译器不求运动 | [同一组件换规则](engine-development.md#e-控制输入和规则)，重放不重复计分。改变操作另开分支 |
| M7 与生产 | 依据依赖版本失效局部结果，固定有效剪辑表后准备每段源窗口，绑定 07 的最终视图与 08 的采样需求 | 只换出片机位复用原记录。换控制目标使旧事件、切点与声音失效。核对安装包与解码结果 |

**职责交接。** 会话的状态写入与 05 的运动求解分开。摄影给候选，宿主锁定最后视图。SDK 与编译器负责声明和引用，运行宿主负责输入、推进请求、限流与结束。首批只用已有字段，需扩展公开表达时列出装配、绑定和迁移影响。

顺序按"生产者先于消费者"排列：时钟与随机先立，身份与结果次之，调度与绑定再次，扩展点其后，资源契约与依赖规则收口。每一步都给出可执行出口、通过判据、会骗过检查的假通过写法，以及回退点。

回退点口径统一：单点切换不留兼容层（第六节），所以回退等于回到该步之前的提交，已切换的调用点随之回退，不允许保留新旧双路开关。

### M0 基线重枚举与消费者台账

**动作**：按设计 L423–L441 的口径重跑枚举——用 `git ls-files` 列出 `packages/{engine,sdk}/<包>/src/**/*.ts`、`components/<组>/<组件>/src/index.ts`、SDK examples 的组件、`tests/**/*.test.ts` 与 `*.test.mjs`、`src/tooling/scripts/` 下的 TS 与 MJS；对照设计给的基线数量（14 包 313 文件、组件 53、测试 204、脚本 35）逐项说明差异。然后为第六节每个"拆分/删除"文件列出生产者与消费者（设计 L1140 的要求）。

**产出**：台账写进 `out/`（设计 L5：执行日志、运行截图与分支进度放 `out/`），不进仓库。

**出口**：

- 台账中每个"删除"项，仓内引用计数归零或只剩同批将改写的调用点，`git grep` 结果逐条列出。
- 每个"拆分"项都有四项：原入口、目标模块、调用方清单、行为对照用例名。

**假通过**：只列文件名不列调用点；用"测试通过"代替引用清零；照抄设计的基线数字而不重跑。

**回退点**：本步不产生代码，无需回退。

### M1 时钟与随机子流（B-C1、B-C2）

**改动范围**：在 [time.ts](../../packages/engine/det/src/time.ts) 之上补时钟装配（`DomainClock` 的构造与两个派生函数），不新建包；把设计 L989 点名的五处按帧自进位置改为读项目时钟；把各域的局部随机函数换成"实例种子 + 对象 ID + 用途"的子流。

**落点**：`det/src/time.ts`、`scene3d/src/performers.ts`、`scene3d/src/set-pieces.ts`、`scene3d/src/scene-doc.ts`、[solve.ts](../../packages/engine/authoring/src/solve.ts)、`scene3d/src/game-doc.ts`。

**出口**：

- 新增 `tests/unit/det/clock-and-streams.test.ts`：24、30、60、120 fps 与分数帧在同一秒得到同一相位与同一角度。期望形态见设计 §已复现的边界与原因 · L460 第 1 行：现状两个帧率在第 1 秒给 1.44 与 3.60，目标是同相位；`timeOf` 对非整数帧、负帧、非法 fps 三种输入分别触发 `E_TIME_FRAME`、`E_TIME_FPS`。
- 扩展 [performers.test.ts](../../tests/unit/scene3d/performers.test.ts)：交换声明顺序、插入观众、更换衣服、修改种子四组对照下，同一角色的身高、触水时间与位置不变；显式指定身高仍生效（设计 L460）。
- `npm run typecheck`、`npm run depcruise` 通过；`node --test tests/unit/scene3d/performers.test.ts` 通过。

**假通过**：只删本地 fps 常量但保留 24 的默认值；只测一个帧率；把"随机流隔离"写成"不再调用 `Math.random`"而没有对照断言。

**回退点**：M0 之后的提交。

### M2 身份、六类结果与事件身份（B-C3、B-C4、B-C5）

**回归范围。** 对照已冻结的 `results` 与版本快照，检查六类结果的唯一写入方。事件按秒产生，表面转动计入相对速度。新增分段求解时同时验证半开边界、穿越序号与恢复。

**落点**：`packages/engine/schema/src/{results.ts,contracts.ts,version.ts,json-schema/*}` 与 `packages/engine/schema/contracts/{results,plan,project}.json`；拟设 `scene3d/src/motion/contact.ts`；事件消费方 `scene3d/src/direction.ts`、`scene3d/src/staging.ts`。

**出口**：

- 新增 `tests/contract/domain-results.test.ts`：两实例含同名对象时互不串；同刻同位不同 ID 得到两条事件；同一窗口重复查询不追加；离开后重入得到新序号；半开区间边缘只归一侧；未命中返回空集合而不是原点事件。
- 现有 [scene-doc.test.ts](../../tests/unit/scene3d/scene-doc.test.ts) 与 [planar-reflection.test.mjs](../../tests/contract/planar-reflection.test.mjs) 保持通过，它们是事件的既有消费方。
- `node --test tests/contract/domain-results.test.ts` 与 `npm run test:contract` 通过。
- 版本与冻结面：`SCHEMA_VERSION` 与 `PLAN_VERSION` 均为 0.4.0；`GR-G30-01` 通过（每份快照的 `version` 与 `CONTRACT_VERSIONS` 相等）；`results` 快照存在，`diffContract` 只报 `addedFields`；`npm run gen:schema` 与 `npm run spec:sync` 之后工作区无差异。
- M2 先由 02–08 联合提供最小生产与读取样例，校验六类数据往返、单位和唯一写入方。实际存在的 `EntryEvent` 生产、尾迹、喷溅、纹理和测试随相对速度求值一起切换，静止面速度为零。尚未建立的领域模块首次接入直接导入 `results`，不把删除文档示例当作代码迁移。
- 旧版本被拒：0.3.0 的 plan 在 0.4.0 下由 `E_PLAN_VERSION_UNSUPPORTED` 拒绝，没有回退分支；`tests/unit/schema/plan-0-3-0.test.ts` 随旧版本退役，新建 `plan-0-4-0.test.ts`，用例编号不复用。

**假通过**：用同一个 ID 造两条事件；只测单条轨迹；把"空集合"实现成"返回默认原点"。

**回退点**：M1 之后的提交。

### M3 调度、求解等级与采样阶段（B-C6）

**改动范围**：把四问的四项信息做成内部结构（不进作者字段）；在 [assembly.ts](../../packages/engine/compiler/src/assembly.ts) 的等级、误差界、预算合法性检查之外，补"节点声明传给实际执行者"与"无法定位或不支持时报告候选输出"；实现接收已解析依赖的四阶段调度函数，宿主切换归 M4；L2 的预算与容量口径接 [levels.ts](../../packages/engine/authoring/src/levels.ts)。

**出口**：

- 新增 `tests/contract/domain-schedule.test.ts`：L0 重取帧不重建（用创建计数器）；只换相机不重建局部几何；L1 误差界不满足时拒绝该要求；L2 分别制造超时、超容量、无表三类失败且失败可定位；用已解析依赖验证生产先于消费（设计 L786）。
- 现有 [segments.test.ts](../../tests/unit/sdk/segments.test.ts) 与 [exposure-capture.test.ts](../../tests/unit/runtime/exposure-capture.test.ts) 保持通过，它们是设计 L988 点名的切点与曝光边界用例。
- `npm test` 通过。

**假通过**：只断言"返回了值"而不区分 L0/L1/L2；用同一份缓存路径证明三种等级；超时测试只断言抛错而不看是否拒用超时结果（L773 要求"无法中断的任务在返回后拒用超时结果"）。

**回退点**：M2 之后的提交。

### M4 绑定、引用与失败口径（B-C7）

**改动范围**：新增 `compiler/src/bindings.ts`（跨实例，只连公开实例结果）与 `scene3d/src/bindings.ts`（镜头内，解析局部对象与锚点）；建立"声明 → 绑定 → 采样"三段的可证范围与失败矩阵；支持先引用后声明；异步资产完成先后不改变对象选择。

**出口**：

- 新增 `tests/contract/domain-bindings.test.ts`：缺对象、同作用域重名、结果类型不符、强依赖成环四类分别报告双方路径与依赖链；必需结果活动区间不覆盖消费时刻时报错；允许缺席显式隐藏；合法未命中与资源加载失败取值不同；已声明握点但资产缺骨骼时首次绘制前失败且已分配资源被释放；交换加载顺序结论不变。
- 在 `compiler/src/host-template.ts` 一次切换至 M3 调度并删除旧循环。用真实解析器对调生产与消费的声明顺序，验证依赖顺序不变。02 与 07 联验显式投影的独立 HUD，另验未公开结果的拒绝。
- `npm run test:contract` 通过。

**假通过**：用统一 `null` 或 `undefined` 表达"缺失、失败、未命中"三种情况；只测同步加载路径。

**回退点**：M3 之后的提交。

### M5 注册与扩展点（第五节前五条通道）

**改动范围**：把五条通道按设计 L621–L623 的最小改动集收口；领域公开定义的落点按待定 D2 裁定后落地；`describe.ts` 改为只读生成物。

**出口**：

- 新增 `tests/contract/domain-registry.test.ts`：新增一个领域运算只改"所属领域、声明、生成物"三处，`makeApi` 不新增逐个转发，宿主不新增按运算名分派；生成物缺一项时 SDK 描述缺该项，而不是退化成源码可见。
- 现有 `tests/unit/sdk/describe-*.test.ts` 四份与 `tests/unit/compiler/primitives.test.ts` 保持通过。
- `npm run registry:index`、`npm run registry:contracts`、`npm run gen:schema` 的产物与源码一致，生成物只由脚本更新。
- 从干净安装包的 describe 追到实际可选组件、清单、资产样例、输入约束、结果、阶段与资源，再装配并调用一个已接通的运算。移除其绑定或资源声明必须阻止该能力交付。后续每域按下文跨册交付复用这条测试。

**假通过**：在 SDK 手抄一份参数表；把生成物改成手工维护的常量。

**回退点**：M4 之后的提交。

### M6 资源所有权与释放（B-C8）

**改动范围**：把挂载期建资源共享、采样期只更新、销毁按所有权释放写成可断言的创建与释放记录；无水场景零水体资源；无镜像消费者不建镜像目标。

**出口**：

- 新增 `tests/contract/domain-resources.test.ts`：两实例先后卸载，先卸载者不破坏后者；反复挂载释放后资源回到可解释基线；无水场景水体资源创建次数为 0（复用设计 L991 的验收口径）；关闭反射后实际绘制趟次为 0。
- `node --test tests/contract/planar-reflection.test.mjs` 通过（既有反射契约）。

**假通过**：只断言"没有抛错"；用"资源数组为空"代替"未创建"。

**回退点**：M5 之后的提交。

### M7 依赖规则与基座收口

**改动范围**：把新增目录纳入依赖规则；若新增目录改变了"改动落到哪"的映射，同步更新[包目录](packages.md)；清理所有已迁出实现的旧出口。

**出口（基座完成定义）**：

- `npm run depcruise` 零违规；`node --test tests/unit/deps/dep-rules.test.ts` 通过。该文件含两组：UT-DEP-01..08 验证真实源码零违规，-08b 验证每条规则都能拦住构造出的负例，即不是空规则。
- `npm run verify` 全绿：typecheck、lint、format:check、depcruise、spec:sync、md:lint、docs:check、docs:cases、blender:verify。
- `npm test` 全绿；涉及检查规则、静默故障、真实浏览器与安装链时另跑 `npm run test:gates`、`npm run test:silent`、`npm run test:e2e`（见[开发自测](../guides/testing.md)）。
- M0 台账中归基座的每个"删除"项引用计数为 0，且 `git grep` 无别名、旧单位、双路开关。
- 第八节所列基座契约各有实现与独立断言。七域的实际消费按下方跨册交付复验，不作为领域启动前置。
- 核对共享类型定义只在 `schema/src/results.ts`，按事件类型查旧字段与别名，不误拦其他业务的同名参数。各快照版本与 `CONTRACT_VERSIONS` 一致。

**回退点**：M6 之后的提交。


## 八、七份下游文档依赖基座的哪一条

**〔提议〕整节。** 设计正本没有这张分派表：它写了七个领域各自的职责与共用约定，没写“哪一册依赖哪条基座契约”；B-C1–B-C9 的编号也是本册为便于引用而自造的。所以下表每一行都是本册的提议口径，不是设计原文。裁定权在跨册核对；下游七册若对某条依赖有不同读法，以正本的语义要求为准，改本表而不改正本。

这张表的作用只有一个：回答“为什么必须等基座完成才能继续”。右列不是价值判断，而是基座缺位时会稳定复现的故障形态。

| 下游册 | 依赖的基座契约〔提议〕 | 基座缺位时的可观测故障 |
|---|---|---|
| 02 二维绘制 | B-C1、B-C2、B-C3、B-C9，HUD 另读 B-C4、B-C7 | 换帧率后字排间距与像素帧序错位；换批次后精灵串色、换位或相位重置（设计 §从群飞到成字的组合复验 · L1079–L1104 的对照） |
| 03 三维造型与空间 | B-C1、B-C4（表面命中、锚点）、B-C8 | 同一位置多层表面沿指定方向无序命中；车辆与足底各自插值高度。设计给了可复现反例：单元四角高度 0、0、0、1 米，中心落在 b–c 边上时三角面高度 0、双线性 0.25 米（§三维地形的实现与验收 · L257–L262） |
| 04 人物与骨骼动画 | B-C1、B-C2、B-C4（轨迹姿态、锚点）、B-C5、B-C9 | 两条同优先级的互斥硬约束按加载顺序裁决；不可达目标静默换成最近姿态而不报残差（设计 §组合示例与冲突规则 · L838–L852） |
| 05 运动与物理 | B-C4（轨迹）、B-C5、B-C6（L1/L2） | 24 与 60 fps 在同一秒得到不同相位（L460）；两块不同 ID 石头同刻入水被合并成一条事件（L821） |
| 06 水体与自然效果 | B-C4、B-C5、B-C8 | 波纹从“演员存在”派生；无水场景仍分配水体资源（设计 L991 与 §解除题材绑定 · L994–L1007 要删的两个条件） |
| 07 摄影机与光照 | B-C3、B-C4（镜头与屏幕投影）、B-C6（锁定视图） | 最后写入者获胜，组件覆盖装配轨道；HUD 读到上一帧或另一实例的投影（设计 §最终视图的核对方法 · L805–L809） |
| 08 材质与视觉效果 | B-C1、B-C4（表面响应）、B-C8 | 遮罩跨实例污染；同一色块被重复应用曝光或颜色转换（设计 L365、L387） |

### 文件级边界归属

设计把若干职责在目标树里并列成两个文件，或按用途分流到两个包。七份领域册开工前必须按文件切干净，否则同一处实现会被两边各写一遍。下表路径除注明外均为拟设。

| 边界 | 归属文件 | 判定依据 | 两侧都不做的事 |
|---|---|---|---|
| 约束的两种含义 | 人物限位与接触冲突归 `scene3d/src/character/constraints.ts`；机构与轨迹约束归 `scene3d/src/motion/constraints.ts` | 目标树把两个文件并列：character 下是“限位、接触与冲突诊断”，motion 下是“轨迹、接触、约束、车辆” | 04 不实现门轴、连杆、升降机联动；05 不写关节限位与末端残差 |
| 平面响应 | 曲线与响应实现 `authoring/src/motion/response.ts` 归 02；`compiler/src/response-track.ts` 的解析与提交顺序归 07 | 正本拆分表把平面响应归 `authoring/motion`，同时要求 `shot-camera.ts`、`response-track.ts`、`host-template.ts` 保留“轨道解析和提交” | 07 不重写响应曲线算法；02 不改宿主提交顺序，也不碰相机 |
| 水体专用着色 | 水面、波浪、流动的 GLSL 与参数归 06（`scene3d/src/environment/*`）；通道登记与资源分配归 08（`compiler/src/adapters/shader-bindings.ts` 等） | 正本说专用着色“按用途放 environment 或 materials” | 06 不接管 Shader 通道登记与资源释放；08 不写入波源与相位 |
| 二维碰撞的两种用途 | `game/src/collide.ts` 的离散重叠语义归 02；首次命中与连续进入归 05（`scene3d/src/motion/contact.ts`） | 正本把 `sweepAabb` 的逐整帧重叠列为现状定义并指出会漏帧间穿越；目标是把连续进入交给 motion/contact | 02 不改 `sweepAabb` 的返回值语义去兼做连续求交；05 不让 `motion/contact` 依赖 `game`。**理由不是依赖规则**：实读 [.dependency-cruiser.cjs](../../.dependency-cruiser.cjs) 的 `no-family-imports-downstream`，其 `from` 含 `scene3d` 与 `game`，`to` 只含 compiler、runtime、validator、gates、postprocess、sdk 六个包，同层互导当前不受任何规则约束，`scene3d → game` 不会被拦。真实理由是正本把 `game` 的职责限定在“输入、离散模拟、二维碰撞、精灵、粒子”（L107、L326），连续求交属运动域计算（L813）；要靠工具兜底得新增一条规则，见待定 D11（与 05 册的 D-05-10 是同一条） |

### 04 与 05 的依赖不构成环

开发顺序与运行时顺序分别约束。M3 调度和 M4 绑定先用依赖样例验证下面的顺序，04 接入 05 后复验真实骨架。

- 05 先给根运动。04 从无接触约束的基础姿态算预测末端，03 提供表面。需要接触候选时 05 对预测轨迹求交，候选只作约束输入，不发事件。
- 04 按作者区间或步态相位建立、解除约束。支撑点在相位起点求出并保存在支撑面局部空间，跳帧按相位起点重建。滑动目标按声明随时间移动。姿态只提交一次。
- 05 从最终末端求实际事件，06、08 和音频只消费实际事件。禁止同刻事件反向驱动本次姿态。确需双向反馈时必须有显式联合求解器、收敛和失败规则，未支持时报依赖链。用预测命中但最终避开的案例验证无假事件。
- 释放时 04 由交接前道具世界变换及其左导数生成 ReleaseState，速度以道具原点为准，包含握点偏移的转动贡献。05 自释放秒起唯一写道具世界变换，冷启动从同一声明重建。

1. **05 先交付“任意主体”的接触，不是“人物”的接触。** 正本要求接触由运动域基于“主体形状或末端”求出（L797），并明确要求先用非人物主体验证：新建独立落石入池用例，换位置、池宽、旋转和速度，复用同一事件生成与消费实现（L991）。基座 M2 仅用最小事件样例验证身份，真实落石与车辆验证由 05 交付，06 再验事件消费。
2. **04 是“主体”的一种提供者。** 人物接入时把末端轨迹按已定义入口交给 05，05 的接口与实现不变。若 04 的实现要求 05 增加人物专用分支，按正本口径退回领域输入设计（L991）。
3. **降级路径（〔待定〕D10，不是既定排期）。** 若 05 无法在 04 之前给出通用主体入口，可以让 04 先只做姿态与混合、不接接触，把末端接触整块留到 05 完成后补。这是应急口径，不是把半交付态制度化：必须在 04 的完成判据里把足底接触与握点残差两项标为**未覆盖**（不能记作通过），并在 05 落地后按单点切换补齐。补齐时只改 04 的消费者一侧（把姿态输出接到 05 已有的主体入口），不新增第二套接触路径，也不保留“有接触／无接触”开关；若补齐要求 05 加人物专用分支，按正本 L991 退回领域输入设计，而不是在 05 里加分支。

### 等待基座的代价

二维排版等不依赖新共享契约的部分可并行。依赖尚未就绪时仅验本域计算，禁止自建同义私有协议，待双方接通后才能计入公开复用。

## 九、待定与未覆盖

以下每项都是设计正本没有写、而基座开工必须用到的决定。每条给一个建议默认值，标为“建议、未裁定”：它只让 M2/M4 有口径可依，不构成对设计的补充；用户裁定后以裁定为准。D1 与 D8 已在 2026-12-14 由用户裁定，移入上面的「已裁项」A1，不再列在这里。

### 已裁项（按裁定生效）

| 编号 | 裁定日期 | 裁定内容 | 落点 |
|---|---|---|---|
| A1 | 2026-12-14 | 原 D1 与原 D8 合并裁定：**B-C4、B-C5、B-C7 的形状进 `schema` 冻结契约，并升 `SCHEMA_VERSION`／`PLAN_VERSION`**。原建议默认值「不升版本、先放领域本地」作废 | 第三节 B-C4 行、第四节「B-C4 的字段级形状」与「契约版本与冻结」、第七节 M2 与 M7 |

A1 的连带决定（本册按已有口径自行定，不是设计新增）：

1. **只进数据形状，不进算法。** `schema` 存 `Vec3`／`Quat` 元组与各结果的 zod 形状；`attachWorldAt`、求交、投影等函数留在 03／04／07。理由：`schema` 是 L0 契约包，不依赖 Three，也不该承载计算。
2. **进冻结面的范围。** 六类结果形状、`DomainContact`（B-C5）、跨实例引用选择器 `ResultRef`（B-C7 的数据部分，形状见第四节 B-C4 的字段级形状，正本未写到的部分见待定 D12）。B-C7 的绑定时序与失败口径是行为不是形状，不进 `schema`。
3. **结果与输入分开。** `results` 保存运行期结果，`plan` 保存作者的引用声明。D3 的当前范围见 B-C7，不能仅凭形状已冻结扩大公开面。
4. **版本取次版本。** 只加不删，按 `contracts.ts` 的比较方向（快照 → live，新增不阻断）与 `version.ts` 的先例（v0.2 → v0.3 是「只加字段」），`SCHEMA_VERSION` 与 `PLAN_VERSION` 都从 0.3.0 升到 **0.4.0**；主版本留给真正的破坏性变更。

### 待定项与建议默认值

| 编号 | 缺什么 | 影响 | 谁定 | 建议默认值（建议、未裁定） | 采纳建议默认值时受影响的既有文件 |
|---|---|---|---|---|---|
| D2 | “领域公开定义”的落点、字段集、版本与生成物位置 | M5 | 用户 | 在各域所属包的公开入口声明名称、输入、结果、可用阶段、所需资源并关联可用组件与资产，生成物由脚本写到 `components/registry/`，不新增第二套装配语言 | 无（新增文件） |
| D4 | 新增域错误码的命名与编号规则 | M4 | 用户 | 沿用 `E_DOMAIN_<域>_<情形>` 具名 code 加 `RefuseError` 三段式，不新增数字编号体系 | 无 |
| D5 | L2 的默认 `budgetMs`、表容量与误差界数值 | M3 | 用户（未决阈值需授权） | 不设默认数值；M3 只验超时、超容量、无表三类失败可定位 | 若填数值：`packages/engine/schema/src/threshold-defaults.ts`、`doc/reference/thresholds.md` |
| D6 | 穿越序号在分段、跳帧、检查点重放下的持久化位置 | M2 | 用户 | 沿用 B-C5 全轨迹序号，建议随检查点保存，缺失时重算前缀。仅存放位置待定 | 无 |
| D7 | 多三维实例并存的资源预算与共享边界 | M6 | 用户 | 默认单实例单场景；多实例只验先后卸载，不设并发上限 | 无 |
| D9 | 新增状态通道可采用的插值模型及误差 | M1、M3 | 对应领域，阈值另定 | 连续量按已验证模型读取，离散变化按分段归属。显式 L2 只读预建表，非格点拒绝 | 无 |
| D10 | 04 是否允许在 05 之前以“不接接触”的半交付态通过（第八节的降级路径） | M2、04 册排期 | 用户 | 不允许记作通过：只允许 04 先交姿态与混合，足底接触与握点残差在 04 的完成判据里标为未覆盖，05 落地后单点补齐 | 04 册的完成判据表；无源码改动 |
| D11 | 是否新增依赖规则拦截 `scene3d → game` | 第八节的二维碰撞边界、05 册 M05-2 与 M05-7 | 用户（改依赖规则属方向性变更） | 本轮不改规则：同层互导现无机械拦截（`no-family-imports-downstream` 的 `to` 只含 compiler、runtime、validator、gates、postprocess、sdk 六个包），边界靠评审。这条与 05 册 D-05-10 是同一条，任一册裁定即两册同步 | `.dependency-cruiser.cjs`、`tests/unit/deps/dep-rules.test.ts` |
| D12 | `ResultRef` 未写到字段级的三件事：`resultName` 的命名与命名空间规则；同实例引用是否也走 `ResultRef`；引用是否绑定装配版本、异步资产过期时引用如何失效 | M2、M4 | 用户（进冻结面后改动需授权） | 只按正本三段落地（`instancePath`／`objectId`／`resultName`），不预加版本号、可选标记、通配或任何句柄字段；`resultName` 先与生产者公开的定义同名，不另立命名空间 | `packages/engine/schema/src/results.ts`、`packages/engine/schema/contracts/results.json` |

由实现者自定、不需要裁定的项：测试文件命名与用例编号（按现有 `UT-` 与 `CT-` 前缀，不复用退役编号）、`out/` 台账格式、内部函数命名、领域公开定义的字段拼写（在 D2 裁定落点之后）。

### 正本章节的归属表

设计正本有二十余节。下表把每一节都指派到一份册、留正本作共同引用，或写明本轮不建文件。判定标准见第一节：只影响一个领域的进该领域册，两份册必须写同一段话才能说清的进基座（本册）。

| 正本章节 | 归属 | 理由 |
|---|---|---|
| §复用如何判定 · L15、§计算来源与能力判定 · L30 | 留正本，作 01–08 共同引用 | 作品级验收方法论，不改任何领域实现；本册第十节引用它说明开发自测不替代作品复验 |
| §七个领域的目标架构 · L44 | 01 | 七域分工与宿主职责总图，是分层依据 |
| §目标目录 · L85 | 01 | 目录与包结构落点 |
| §现有代码怎样拆 · L154 | 01 | 入口的保留、拆分、删除判定与调用点切换 |
| §按需求定位改动入口 · L170–L179 | 01 | 回答“改动落到哪”，与[包职责](packages.md)同层；每行追踪到的实现由对应领域册负责 |
| §新能力怎样接到客户端 · L181–L193 | 01 | 五时机数据流与单点切换、授权边界 |
| §子领域与实现位置 · L197–L407 | 02–08 | 七节各归一份：一→02、二→03、三→04、四→05、五→06、六→07、七→08 |
| §七个领域如何共同交付一个镜头 · L409–L421 | 留正本，作交叉验收 | 一行跨两到三个域，拆开就失去同镜头对齐的判据；各册只引用本域那一行 |
| §扫描口径与证据等级 · L423–L441 | 01 | M0 的重枚举口径 |
| §现有入口与计算去向 · L443–L452 | 01 | M0 台账的现状依据 |
| §已复现的边界与原因 · L454–L466 | 01 | M1 的时间与随机、M2 的事件身份都拿它作期望形态 |
| §当前技术栈在何处参与计算 · L468–L496 | 01 | 分层与依赖方向的依据；含 CSG 依赖面（打包器把三维与曲面布尔绑到同一份 Three） |
| §技术复用清单 · L498–L514 | 01 承总表，逐行分派 | 判据统一放本册；每行计算的分派见下 |
| §代码去向与过拟合风险 · L516–L532 | 01 | 与 §现有代码怎样拆 同用一张替换表 |
| §跨领域组合架构 · L534–L548 | 01 | 作品、预设、求解、编排四层归属，是基座的范围判据 |
| §作品与生产组件的归属 · L550–L560 | 留正本，作收录判据 | 决定什么进生产库，跨全部领域；各册的消费方改造节引用本域那一行 |
| §组合能力由独立变化的输入表达 · L562–L573 | 02–08 各自引用 | 可替换维度的设计语义，按域取用 |
| §能力如何被发现与调用 · L575–L585 | 01 | 五条注册通道 |
| §公开意图与领域绑定 · L589–L599 | 01 留原则，各册写本域定义 | “一个公开意图可对应多个算法”是基座原则；具体定义进领域册 |
| §领域工厂如何保持中央入口稳定 · L601–L625 | 01 | 扩展点与反膨胀判据 |
| §作者怎样组合一次交互 · L627–L651 | 01 留原则，04 与 07 承载示例 | “公开输入只有一份”（L649）是基座约束；滑手示例的手部与取景分别归 04、07 |
| §领域怎样把意图展开为计算 · L653–L665 | 04 主笔，03 与 07 引用 | 贯穿例子是人物握点、空间曲线与摄影读取掌心 |
| §需要调度的最小信息 · L684–L697 | 01 | B-C6 |
| §修改输入后哪些结果失效 · L699–L710 | 01 | 失效传播与缓存键属跨域约定，见 B-C6 的失效与复用 |
| §镜头内共享空间与跨实例引用 · L712–L718 | 01 | B-C3 与 B-C7 |
| §引用、调度与失败处理 · L739–L749 | 01 | B-C7 |
| §声明、绑定与采样分别能证明什么 · L751–L761 | 01 | B-C7 的三段证据 |
| §求解等级如何约束执行 · L763–L777 | 01 | B-C6 |
| §一次采样如何穿过宿主 · L779–L786 | 01 | B-C6 的四个阶段 |
| §可复用的结果与唯一写入方 · L788–L799 | 01 | B-C4 |
| §最终视图的核对方法 · L805–L809 | 07 | 机位一次提交与投影核对 |
| §同一物理规律由谁计算 · L811–L823 | 05 主笔，03 与 06 引用 | 轨迹、接触、表面归属 |
| §人物动作怎样自由组合 · L825–L836 | 04 | 混合、约束与冲突 |
| §组合示例与冲突规则 · L838–L852 | 04 | 四类冲突的处理与道具归属 |
| §如何证明没有重新枚举动作 · L854–L856 | 04 | 反枚举判据 |
| §用跨题材用例约束中央入口 · L858–L869 | 01 引用，02–08 交叉验收 | 中央入口是否仍稳定的判据 |
| §领域之间的协作规则 · L871 | 01 | 一节总纲：七域只按最小约定协作，不引入全局事件总线 |
| §所有领域共用的最小约定 · L873–L880 | 01 | 六条约定就是 B-C1、B-C3–B-C8 的出处；各域册引本册编号，不重述 |
| §从场景意图到出帧 · L882–L905 | 留正本，04、05、06 引用 | 单向响应与联合模拟的边界：两个逐帧回调不得互读上一次绘制结果 |
| §转场与媒体生产 · L919–L965 | 01 | 见跨册交付与媒体生产 |
| §内置组件与示例的改造范围 · L967–L980 | 02–08 的消费方改造节 | 每条归属某域 |
| §改造方法与交付条件 · L982–L1032 | 按条分派，见下两节 | — |
| §能力扩展的进入条件 · L1025–L1032 | 留正本，本轮不建文件 | 涉及新增依赖、渲染后端与阈值，需单独授权 |
| §如何验收通用性 · L1034–L1146 | 留正本，作共同引用 | 跨域验收方法论 |

### §技术复用清单的逐行分派

| 正本行 | 计算 | 归 |
|---|---|---|
| L504 | 时间、缓动、弹簧 | 01（M1） |
| L505 | 随机性 | 01（M1）与 04（人物对照用例） |
| L506 | 路径与相机曲线 | 02（平面路径）与 07（空间曲线、弧长参数化） |
| L507 | 梁、法线、局部轴、旋转、投影、包围盒 | 03 |
| L508 | 几何生成、合批与空间查询 | 03 |
| L509 | 二维形状、布尔、偏移、笔画 | 02 |
| L510 | 角色 figure 与 performers | 04 |
| L511 | 多边形、抖动、像素与纹理 | 02 |
| L512 | 水面、镜像、粒子、噪声 | 06（水面与粒子）与 08（镜像、实体纹理、通道） |
| L513 | 物理与回放 | 05 |
| L514 | 资产、捕获与媒体 | 01 媒体生产 |

### §改造方法与交付条件的去向

口径统一到这一处。时空与随机性五条（L988–L992）中，第 1、2、5 条归 01 的 M1（切点与物理时间、随机流隔离），第 3、4 条归 05（轨迹与有限接触、非人物接触用例）；第 3 条要求同步扩展的场景测试与反射契约，分别由 03（面与范围）与 08（反射通道）提供被测实现。解除题材绑定（L1000–L1007）八行逐行分派：

| 正本行 | 工作项 | 归 |
|---|---|---|
| L1000 | 几何与结构 | 03 |
| L1001 | 二维绘制 | 02 |
| L1002 | 水体与自然效果 | 06 |
| L1003 | 材质与视觉效果 | 08 |
| L1004 | 三维人物 | 04 |
| L1005 | 摄影和照明 | 07 |
| L1006 | 运动和状态表 | 05 |
| L1007 | 编排与资源 | 01（编排层）与 03–08（各自资源所有权） |

七域集成由本册组织，逐项执行正本的独立复验。

### 放不进这八册的内容与去向

| 设计内容 | 为什么放不进 | 去向 |
|---|---|---|
| §转场与媒体生产 · L919–L965 | 横跨求解与生产 | 由本册跨册交付与媒体生产分派 |
| §能力扩展的进入条件 · L1025–L1032 | 涉及新增依赖、渲染后端与未决阈值，须单独授权 | 留正本，本轮不建文件 |
| §复用如何判定 · L15、§计算来源与能力判定 · L30、§七个领域如何共同交付一个镜头 · L409–L421、§作品与生产组件的归属 · L550–L560、§如何验收通用性 · L1034–L1146 | 跨域方法论与交叉验收，拆开会失去对齐判据 | 留正本，作 01–08 的共同引用 |

## 十、本册的验收判据

1. 第七节 M0–M7 的出口命令全部实际跑过，并留下退出码、通过数与耗时（形式按[开发自测](../guides/testing.md)）；未执行的项按[验证边界](../quality/limits.md)报告。
2. 02–08 任一份引用"时间、身份、结果、调度、绑定、资源、拒绝"时，只能引用本册编号，不重复定义语义；需要改语义时改本册并同步下游。
3. 本册每条契约与处置都能指回设计正本的行号；第九节的待定项在裁定后写入对应步骤，不留在正文里当默认值——已裁项 A1（2026-12-14）已同时写进第三节落点、第四节两处与 M2、M7 的出口。
4. 行级引用可机械复核：抽出文中全部 `L<数字>` 与 `L<数字>–L<数字>`，逐条比对正本对应行，要求该行有正文、不是表头、不是分隔行、不是代码围栏、不是 Mermaid 连线；引用范围的首尾行都能独立读出被引用的语义。
5. “可复用”不等于“片子可交付”。本册判据只保证同一批生产函数能被另一组题材复用，按 §复用如何判定（L15）与 §计算来源与能力判定（L30）的口径，作品级复验仍要按 §用跨题材用例约束中央入口（L858–L869）与 §如何验收通用性（L1034–L1146）执行下方跨册交付；M0–M7 全绿只证明消费方与断言齐备，不构成作品验收。
6. B-C4、B-C5、B-C7 的形状只有一份：`schema` 的 `results` 契约（已裁项 A1）。验收时 `git grep` 不得出现领域本地重复定义、`point`／`normal` 别名、`EntryEvent` 的 `frame`／`velocity` 旧字段与任何双读开关；`npm run gen:schema`、`npm run spec:sync` 的产物与源码一致，`GR-G30-01` 通过，`SCHEMA_VERSION` 与 `PLAN_VERSION` 均为 0.4.0。

## 跨册交付与媒体生产

本册由 SDK 装配与生产入口的维护者组织联验。M0–M7 是基座出口，领域实现与生产交付另计。遵循[公开输入到最终结果](./domain-solvers.md#从公开输入验到最终结果)和[七域集成](./domain-solvers.md#七域集成与独立复验)。每次只验证受影响的公开行为，沿用安装包测试、契约测试和生产检查，不为题材新建调度分支或发布检查。

### 开发顺序与交接

1. 沿用 M2 的结果契约、M3 的调度与 M4 的真实绑定，M5 验安装包发现和装配。02 排版独立推进，跨实例 HUD 直接接显式投影，与 07 联验多视图。未裁定的字段、全局阈值及契约变更只阻塞相应出口。
2. 03 交空间查询，05 先用解析面验证运动，06 接同一端口并用真实水域复验。04 接根轨迹与曲线，07 接最终末端，08 接已提交视图、遮罩和图层。06 先迁喷溅，08 再迁地板。按实际依赖分别交接，尚缺的下游联验保持未覆盖。
3. 每域随实现更新所属可复用组件、清单与资产解析，统一生成目录、随包说明和合法及非法输入。SDK 维护者从仓库外安装，按 describe 选择组件，保存装配，由 CLI 与 SDK 重开同一输入。核对绑定对象、实际求解、读取方与成片。切断消费仍有数值时必须检出失败。只改作者参数复验，不准私有导入、逐帧预算或另设一套解析器。

| 领域 | 清单或资产须能表达 | 实际消费与独立观察 |
|---|---|---|
| 02 | 文本、字体、画幅、标注目标 | 换字体重排，检查笔画内孔与 HUD 可见性 |
| 03 | 结构尺寸、有向曲线、连接点及父变换 | 换桥层和镜像比例，用独立坐标验支撑与附着 |
| 04 | 掌心、接触区间与滑动范围 | 用[扶栏输入](./domain-solvers.md#作者怎样组合一次交互)核对中点、释放和持续跟拍 |
| 05 | 路径、时段、主体或队形、目标区域 | 改速度和数量，验相对速度、稳定分配和乱序恢复 |
| 06 | 水域、接触高度模型、雨势、响应面 | 换池宽和位置，验未命中、余波与覆盖窗口 |
| 07 | 跟随目标、锁定通道、光向和曝光意图 | 对照标记投影和实际阴影，验双视图隔离 |
| 08 | 表面、遮罩引用、图层和效果 | 关闭反射核对资源，换实例验湿润与曝光只应用一次 |

### 生产模块与切换条件

按[转场与媒体生产](./domain-solvers.md#转场与媒体生产)逐项执行。主题和诊断可随 M5 接入。时间表依赖事件查询，合成依赖 07 的视图和 08 的图层。先独立验证各模块，取得对应契约授权后将声明、解析、合成、验证、快照与随包调用一次切换，删除旧解释，禁止并行兼容路径。

| 执行方与位置 | 实施与依赖 | 必须观察的正反结果 |
|---|---|---|
| SDK `quality.ts`、registry `resolve.ts` 与 compiler | 清单声明双方、图层、时段与曲线。映射局部时间，静态直接解析，动态在资产就绪后按独立源时间预求事件，以来源、窗口、选择规则与偏移确定唯一时间表，记录事件身份、源帧范围、采样和输入摘要 | 改骨长使入水后移，提前半秒的斜擦、曝光、音效和检查窗口一起移动。可选未命中保留原镜头，必需缺失、源帧不足、反向依赖或无法预求时在分段前报告来源与依赖链 |
| runtime `segments.ts`、compiler `exposure.ts`、合成适配器与结构记录 | 固定时间表后再分段、曝光、音频预分析与捕获。工作进程与 G19 同读同版，禁止段首重推。合成按半开区间执行，替换 `cutPointsDeclared` 统一转硬切路径 | 从斜擦中间续段，对照两侧标记、方向、宽度、羽化与边界。叠化验权重，硬切验首次显示和历史清理。闪白包络与换源分验，全白遮挡保留不可判窗口 |
| validator `cut-peaks.ts` 与 gates G19 | 从解码帧独立提候选再与时间表一一匹配。先复现误报漏报，必要时同遍采集有界区域变化与运动补偿证据，记录内存代价 | 同轨群飞有无换背景、甩镜插错帧、闪白与异常白帧、反向及未绘制斜擦成对比较。长转场内额外切换不能被吞，保留原始窗口、误报与漏报 |
| SDK、compiler `bundle.ts`、runtime `page-failure.ts`、G3 与 G20 | 固定内存或文件主题原声明、覆盖顺序、解析结果、字体与资产摘要，随包存离线快照。按构建摘要还原外部组件源码行列、实例、阶段、采样秒和原始栈 | 等价主题同色，分别篡改解析值、字体、像素和证据。触发语法、挂载、指定帧错误，映射失效保留生成位置，不猜源码行 |
| SDK `runAssembly` 与 postprocess `loudnorm.ts` | 捕获前按实际混音测响度、真峰值、动态范围和静音，比较所需增益与预留编码余量后的可用增益，必要时试编码再解码 | 静音或目标冲突报告可达范围，不擅改动态与阈值。封装后独立验 G21、首尾时间戳、时长与分窗音画漂移 |
| runtime `render-segments.ts` 与 SDK | 分别记录捕获、视频编码、音频和封装的输入、环境、版本与上游产物摘要。保留完整交付指纹，按实际依赖从最早失效阶段重建并报告原因 | 仅改响度且画面无依赖时捕获零次，核对视频帧一致。音频驱动画面必须重算相关时段。仅改编码可复用完整帧，损坏、字体变化、转场改长或设备不符须使受影响结果失效 |

### 最终复验与进度

- 在干净环境从已安装 SDK 的公开入口执行上表。按[群飞成字复验](./domain-solvers.md#从群飞到成字的组合复验)隐藏辅助文字和辉光，独立解码实际个体轮廓。目标和抵达位置正确但透明、缩零或填孔时，几何与运动通过，可见成字失败。
- 先分验标牌、扶栏、落石与静态构图，再合成雨中站台，逐项移除人物、降雨、反射。固定安装包与组件库重新装配露天展台。另按正本复验山区公路、机械产品、纯二维短片，纯二维不得创建三维资源。每个子领域另换未参与开发的题材，只改输入。若需新增组件、算法或客户端计算，记录缺口，扩展后换新题材再验。
- 在对应领域按公开行为记录入口、可变维度、生产与读取位置、输入和安装包摘要、同秒状态、连续帧、通道、解码结果、独立期望、客户端补写量和未验范围。分别标记已登记、可表达、已消费、可观察和可复用。缺证据不得升级结论。
- 按[独立任务与成本记录](./domain-solvers.md#独立任务与成本记录)冻结安装包、组件清单、预设、依赖、文档、主题和资产。未参与实现者仅用公开资料执行新任务，不提供样片源码。记录每条实际命中的组件根、入口依赖及内容摘要。注入同名项目覆盖、外部预烘轨迹作反例，替代求解的项目判未通过。允许改选固定库内其他组件，区分原始素材与代算结果。
- 按参数、结构、跨主体迁移分别记录首次正确出图时间、返工、手填坐标、额外脚本或着色与改包成本。同设备、驱动、浏览器、分辨率和预热条件下分列挂载、烘焙、CPU 更新、GPU 趟次与计时、读回、编码、帧耗时分布和资源峰值。缺测单列。核对至少两个连续动作窗口、遮挡交替、首尾及冷启动乱序。按正本测试演进规则核对新增组件实际矩阵成本，保留独立失败覆盖。

[返回文档目录](../README.md)

