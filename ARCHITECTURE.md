# 图形化渲染框架 + SDK 系统架构设计

版本：v0.2（架构设计阶段，经 `my-paseo-debate` 五轮对抗质询修订；逐轮记录见 `DEBATE_ARCHITECTURE.md`）
状态：**设计已冻结（v0.2）**。本文所有结论按第 0.2 节的四类口径标注。实现状态**不在本文维护**——实施进度、实测与「文档↔实现」的差异登记见 `DEVELOPMENT.md` §5.7.1；实现推进不改写本文判据。
上游文档：同目录 `REQUIREMENTS.md`（需求边界，权威）、`TECHNICAL_DESIGN.md`（建议落地链路）、`TECH_STACK.md`（选型与实测）。本文不修改、不替代这三份；冲突时以 REQUIREMENTS.md 为准，并在第 14 节登记。

---

## 0. 阅读约定

### 0.1 本文回答什么、不回答什么

| | 内容 |
|---|---|
| 回答 | 系统怎么分层；层与层之间的契约是什么；每个阶段产出什么、失败时谁拦住、拦住之后说什么话；确定性与可复现靠什么机制兑现；门禁分几层、每道门的判据与裁决 |
| 不回答 | 选哪个库（见 TECH_STACK.md）；具体函数签名与文件级实现（见后续开发文档）；需求该不该这样（见 REQUIREMENTS.md）；成本与排期 |
| 读者 | 后续质询方、实现者、验收者。默认读者未读本次对话 |

### 0.2 四类说法口径

全文只用下面四类标记。**不允许把「设计决定」写成「已验证」**，也不允许把「文档自述」当成一手实测。

| 标记 | 含义 | 证据强度 |
|---|---|---|
| 〔实测〕 | 本机真跑过，有产物或日志。原报告见 `/tmp/base-lab-hyperframes`、`/tmp/base-lab-native`、`/tmp/verify-3d`、`/tmp/verify-sdk`、`/tmp/verify-output`、`/tmp/verify-ondemand` 下的 `REPORT.md` | 最强，可直接作为承诺依据 |
| 〔源码〕 | 直接读本机依赖的 dist/源码静态核对（如 HyperFrames 0.10.17 的 `buildChromeArgs`）。证明「代码里存在该行为」，不证明「运行时该行为生效」 | 强于文档自述，弱于实测；凡据此下的结论必须标注还需哪条实测 |
| 〔未验证·文档自述〕 | 三份上游文档写了，但没有对应实测证据 | 只能当假设 |
| 〔设计决定〕 | 本文做的取舍。给了理由、边界、失败模式，但没有实现 | 需要质询，不需要实测 |
| 〔待验证〕 | 实现期必须跑出来才能算数的项 | 最弱，必须挂验收条件 |

一处专门说明：`/tmp` 是内存支撑的 tmpfs，六份报告与其产物随生命周期存在。本文引用的数字在写作时点可读；长期保留需另行归档（TECH_STACK.md 附录 B 已注明同一风险）。

### 0.3 版本与已裁决决定的引用方式

版本号只有一个来源：lockfile（`package-lock.json`）。本文与上游文档引用的版本是**本机观察值**，不是最低运行要求：

| 组件 | 观察版本 | 来源 |
|---|---|---|
| HyperFrames | 0.10.17 | 〔实测〕六份报告一致 |
| three.js | 0.187.0 | 〔实测〕verify-3d、verify-ondemand |
| pixi.js / pixi-filters | 8.23.0 / 6.1.5 | 〔实测〕base-lab-hyperframes、verify-3d |
| GSAP | 3.15.1 | 〔实测〕TECH_STACK 记录；许可字符串为 GSAP Standard 'no charge'，仅记录 |
| Chrome | 158.0.8127.88 | 〔实测〕hyperframes 自带的捕获浏览器 chrome-headless-shell；系统 Chrome 152 不是可复现口径（2026-12-08 更正） |
| FFmpeg / ffprobe | 8.0.1 | 〔实测〕 |
| Node / npm | 26.8.1 / 12.2.2 | 〔实测〕实验环境事实 |

2026-12-07 已裁决的四项，本文全程遵守，不再另立结论：

1. 可复现口径 = 同机 + 同 Chrome 版本 + 同光栅后端 + 单 worker 的无损 PNG 逐位比对。
2. v1 范围包含 3D 与游戏类。
3. 底座 = 封装、直接依赖、不改其源码（不 fork）。
4. GSAP 等依赖只作本机工具、不对外分发、不核许可条款。

---

## 1. 架构总览

### 1.1 分层图

```mermaid
flowchart TD
  ENT["L0 入口层<br/>CLI / 编程式 API / agent 调用"] --> API["L1 SDK API 层<br/>Project · Theme · Timeline · Component 声明"]
  REG["L2 组件层<br/>registry · 原子 · 高级组件 · 自定义组件"] --> COMP
  API --> COMP["L3 编译层<br/>compiler + adapter"]
  ASSET["L8 资产与许可层<br/>AssetResolver · LicenseRegistry"] --> COMP
  COMP --> BUILD["BuildArtifact<br/>宿主 HTML/CSS/JS + 资产闭包 + 宿主结构标记"]
  BUILD --> GPRE{"L4 门禁层 · 渲染前<br/>G1–G11（静态/构造期/探针）"}
  GPRE -->|block| ERR["GateError[]<br/>结构化阻断，含对象/当前值/限值/改法"]
  GPRE -->|pass| RUN["L5 渲染执行层<br/>HyperFrames driver + 锁定 Chrome"]
  RUN --> GMID{"L4 门禁层 · 渲染中<br/>G3b · G12 · G14 · G15"}
  GMID -->|block| ERR
  GMID -->|pass| SEQ["FrameSequence<br/>无损 PNG 序列 + 渲染日志"]
  SEQ --> POST["L6 后处理层<br/>FFmpeg mux · loudnorm · limiter · encode"]
  POST --> MEDIA["FinalMedia + 音轨复测数据"]
  SEQ --> VAL["L7 校验层<br/>Validator 规则引擎"]
  MEDIA --> VAL
  VAL --> GPOST{"L4 门禁层 · 渲染后<br/>G17–G23（G22/G24 退役）"}
  GPOST -->|block| ERR
  GPOST -->|pass| DELIV["交付<br/>视频 + ValidationReport + render fingerprint"]
  GPUB["L4 门禁层 · 发布<br/>G25–G31"] --> REG
  DELIV --> EVID["L9 证据层<br/>RunManifest · fingerprint · 日志 · 证据引用"]
  SEQ --> EVID
  RUN --> EVID
```

### 1.2 一条主线设计决定：门禁是独立裁决者，不是各阶段的内部检查

**决定**：所有门禁实现在 L4，输入统一是「产物 + 声明」，输出统一是 `GateVerdict`。渲染前门禁不读 compiler 的中间对象，渲染后门禁不读 runtime 的内部状态。

**理由**：上游已实测的四类静默失败，全都发生在「某一层以为自己做完了」之后——缺组合根标记是编译产物的问题但被宿主静默接受；exit 0 但后段全黑是渲染成功之后的问题；lint error 默认不阻断是宿主策略问题；缺 `data-no-timeline` 的超时是宿主在等一个永远不会来的注册。如果门禁写成各层的 `assert`，那么**绕过该层就等于绕过门禁**：调用者直接给一个手写 HTML 也能进渲染，门禁就失效了。把门禁抽成独立层、以产物为输入，才能对「不经过我们编译器的路径」同样生效。

**代价**：层间必须显式约定三个中间产物（`RenderPlan`、`BuildArtifact`、`OutputArtifact`），否则门禁只能靠猜。这三个契约的字段在第 3.3 节冻结，且**只允许被门禁与校验器读取**，不允许被当作公共 API 暴露给调用者。

**失败模式（这条决定的软肋）**：产物契约不完备时，门禁会变成「检查它恰好能看见的东西」，漏掉真正的错误。缓解见 3.4，但 3.4 的原始版本只证明了「没有孤儿字段」，没有证明「没有孤儿断言」。

**补充决定（v0.2，经质询修订）：门禁的输入必须标注可信等级。** 只写「门禁只读产物」不够——产物是分层的，有的字段是落盘字节，有的是被审层自报。凡未标注等级的输入，默认按「自报」处理，自报输入没有独立重算断言时，该门禁的裁决不得为 `pass`（只能 `needs-evidence` 或 `not-implemented`）。分级与落法见 3.4。

### 1.3 依赖方向与禁止反向依赖

```
L1 API ──▶ L3 编译 ──▶ L5 渲染 ──▶ L6 后处理 ──▶ L7 校验
             ▲              │
             │              ▼
           L2 组件      L4 门禁（横切，只读产物与声明）
             ▲
        L8 资产与许可（横切，被编译与门禁调用）
                        L9 证据（横切，只写不读业务）
```

硬规则：

| 规则 | 理由 | 违反后果 |
|---|---|---|
| L6 后处理不得回写 FrameSequence | 后处理只处理成品音频与封装；画面在 L5 已成定局 | 画面不可复现的归因会被搅乱 |
| L7 校验不得修改产物，只能出报告 | 校验器一旦「顺手修一下」，复渲比对就失去基准 | G22 复渲门禁失去意义（G22 已退役，该规则仍然成立：报告与产物必须可分开追责） |
| L2 组件层不得 import L5/L6 的任何模块 | 组件必须能在「只校验不渲染」的入口下被加载（declareOnly） | 无渲染机的 CI 无法做组件契约测试 |
| L4 门禁不得被 L1–L7 依赖 | 门禁是外部裁决者，被依赖就会退化成内部断言 | 1.2 的绕过问题重新出现 |
| L8 资产层不得感知 Project | 资产寻址只认 hash 与相对路径，不认业务 | 资产缓存无法跨 project 复用，按需加载退化为整包 |

---

## 2. 分层与模块边界

每层只列「做什么 / 输入 / 输出 / 不做什么」。**不做什么**是这一节的重点：边界靠否定定义才守得住。

### L0 入口层

| 项 | 内容 |
|---|---|
| 职责 | 把外部调用翻译成 `Project` 定义；把 `GateError[]` 与 `ValidationReport` 翻译成人类/agent 可读输出；管理退出码 |
| 输入 | CLI 参数 / 编程式调用 / agent 的声明式对象 |
| 输出 | 退出码 + 文本或 JSON 输出 + 产物路径 |
| 不做什么 | 不做校验**裁决**（判据与裁决都在 L4，L1 只提供 schema 与归一化结果）；不自行拼装 HTML；不吞掉 `GateError` 只打印一条摘要 |

四级入口（同一套代码，不同停点）〔设计决定〕：

| 入口 | 停在哪 | 用途 |
|---|---|---|
| `declare` | S1 之后 | 无渲染机的 CI 里做 schema/槽位/主题/嵌套校验 |
| `preflight` | 静态段 G1–G7、G9–G10 之后（不起浏览器） | 只想知道「输入与编译产物是否成立」，秒级反馈 |
| `probe` | 静态段之后，起一次浏览器做 G8 与 G11b（就绪 + 实测后端），不渲帧 | 想知道「这台机器能不能按承诺模式出片」；3D 项目数十秒 |
| `render` | S6/S7 之后 | 只出片，不判质量（跳过 L7，产物标记 `unvalidated`） |
| `full`（默认） | S10 | 交付前必须过全部门禁 |

`render` 入口存在是刻意的：调试画面时需要快速出片，强制全门禁会让迭代变慢。但它产出的东西**不能标合格**，且 fingerprint 里记录 `gates: "skipped""`，后续任何 publish 门禁都会拒绝它。

### L1 SDK API 层

| 项 | 内容 |
|---|---|
| 职责 | 定义并构造 `Project` / `Theme` / `Timeline` / `ComponentInstance` 四个声明式对象；提供类型与运行时默认值归一化 |
| 输入 | 调用者的对象字面量 |
| 输出 | `NormalizedProject`（默认值补齐、单位统一、帧号整数化、时间区间映射到帧） |
| 不做什么 | 不解析组件实现、不读资产、不做视觉决策、不提供命令式绘图回调作为一等公民 |

**关键决定：声明式为主，命令式只允许从组件内部发生**〔设计决定〕。API 面上不存在「给我一个 canvas 你自己画」的入口；要自己画，写成一个组件，实现 `drawAt(frameIndex, ctx)` 契约，走 L2 注册。理由：需求 8.1 要求「只填内容槽 + 选主题就能出片」，命令式入口会让 agent 绕过槽位约束与主题约束，直接把这些要求作废。代价：极特殊的一次性画面必须付一次组件注册成本。

### L2 组件层

| 项 | 内容 |
|---|---|
| 职责 | 提供原子能力与高级组件的实现；维护 registry（索引 + 按需加载）；强制所有组件（含自定义）实现同一 manifest 契约 |
| 输入 | `ComponentInstance` + 已解析的主题令牌 + 帧号 |
| 输出 | 该帧的画面贡献（DOM 节点、Pixi 绘制指令、three 场景更新），以及可被校验器读取的 acceptance 声明 |
| 不做什么 | 不决定自己出现在第几秒（时间由 L3 注入）；不持有跨帧可变状态（状态必须是帧号的纯函数）；不读墙钟；不自行加载未声明的资产 |

### L3 编译层

| 项 | 内容 |
|---|---|
| 职责 | 把 `RenderPlan + Theme + Registry` 编译成宿主可执行的 `BuildArtifact`；生成宿主结构标记；做组件闭包裁剪；做主题字面量静态检查（lint 在此层产出，裁决在 L4） |
| 输入 | `RenderPlan`、`Theme`（已解析）、组件解析结果、资产寻址结果 |
| 输出 | `BuildArtifact`：`index.html`、CSS、组件模块闭包、资产目录、`build-manifest.json`（结构标记清单 + 被注入资源清单 + lint 结果） |
| 不做什么 | 不启动浏览器；不判 lint 该不该阻断（`lintFindings` 只是自查产物，供 L4 交叉比对，裁决一律来自 L4 自己跑的 lint）；不决定文件落在哪个磁盘路径（由 L5 分配工作目录） |

**compiler 与 adapter 的分工**〔设计决定〕：

| 子模块 | 职责 | 不做 |
|---|---|---|
| `compiler` | 把 `RenderPlan` 摊平成宿主页面：生成 `index.html`、把每帧的活跃组件表编成 `drawAt` 调度循环、把 `cuts[]` 编成 `data-start`/`data-duration` 切换、把 `resolvedTheme` 注入成 CSS 变量与冻结的 JS 对象、生成时间线注册结构 `{<compositionId>: tl}` | 不碰绘制细节、不知道 Pixi 或 three 的 API |
| `adapter` | 每种模态一个（`adapter-dom` / `adapter-pixi` / `adapter-three`），把统一的 `drawAt(frameIndex, ctx)` 契约桥接到该模态的具体挂载与刷新方式（DOM 用 GSAP seek 或直接写 style、Pixi 用 `ticker.stop()+render()`、three 用逐帧 `renderer.render()`），并实现 `ctx.fill/stroke/text(role)` 到该模态的翻译 | 不决定「第几秒画什么」、不做校验、不读 manifest 的业务字段 |

adapter 是「一个代码生成位置，三种模态产出」的唯一实现点〔设计决定〕。理由：三种模态的每帧契约必须一致（4.2），如果让每个组件自己决定怎么刷新，契约就会退化成文档约定。代码生成放在 adapter 里，组件作者只能拿到 `drawAt` 这个口。

**关键决定：宿主结构由编译器唯一生成，调用者与组件作者都不许手写**〔设计决定〕。〔实测〕缺 `data-composition-id` 会静默少帧且 exit 0；缺 `data-no-timeline` 会等 45 秒超时；`window.__timelines` 用数组不被识别（实测单次渲染 49.4 秒，改成 `{root: tl}` 后 3.6 秒）。这三件事都由编译器统一产生，并通过 G6 断言，不依赖作者记忆。

### L4 门禁层

见第 7 节（单独成节）。此处只定义它在架构里的位置：**横切、只读、fail-closed 默认**。它不产生任何画面、不修改任何产物、不重试任何操作。它的唯一输出是 `GateVerdict` 与 `GateError[]`。

### L5 渲染执行层

| 项 | 内容 |
|---|---|
| 职责 | 起 Chrome（锁定版本与启动参数）、调用 HyperFrames、把 `BuildArtifact` 渲成 PNG 序列、收集渲染日志与请求日志、执行超时与静默失败检测、输出 `FrameSequence` 与渲染期证据 |
| 输入 | 通过静态段（G1–G7、G9–G10）与构造期（G11a/G11c）的 `BuildArtifact` + 渲染参数（fps、分辨率、worker、start/end） |
| 输出 | `OutputArtifact`（画面部分）：帧目录、帧计数、每帧尺寸、渲染日志、请求日志、渲染耗时、`renderEnv`（Chrome 版本 + 启动参数 + 光栅后端 + worker 数） |
| 不做什么 | 不判画面对不对；不改帧；不自行补帧；不把宿主 exit 0 当成功（成功由 G14 断言） |

### L6 后处理层

| 项 | 内容 |
|---|---|
| 职责 | 用 FFmpeg 做音频响度/限幅/编码与封装；对**最终 mux 后的文件**再解码复测 |
| 输入 | `FrameSequence` + 音轨 |
| 输出 | `FinalMedia`（MP4）+ 音轨复测数据（LUFS / true peak / 静音段 / 采样率 / 声道） |
| 不做什么 | 不指望宿主做响度控制 | 

〔实测〕宿主 `data-volume=0.8` 输出实测 -21.95 LUFS / -21.89 dBTP，**底座的音量属性不是响度控制**。经 `loudnorm + alimiter` 后复测 -15.99 LUFS / -15.81 dBTP。〔实测〕必须对最终解码后的文件测量，不能拿 loudnorm 的 input/output 估计值当结果。〔待验证〕-16 LUFS / -1.5 dBTP 只是本轮试验阈值，正式目标值需求未定（REQUIREMENTS 9.5）。

### L7 校验层

见第 9 节。

### L8 资产与许可层

见第 10 节。

### L9 证据层

| 项 | 内容 |
|---|---|
| 职责 | 生成并冻结 `render fingerprint`、`RunManifest`、证据引用（哪个门禁读了哪个文件） |
| 输入 | 各阶段的 digest 与元数据 |
| 输出 | `fingerprint.json`、`run-manifest.json`、`evidence/` 索引 |
| 不做什么 | 不判断对错；不做业务逻辑；不参与可复现比较的判定（只提供被比较的对象） |

**为什么单独一层**：可复现口径（第 8 节）要靠 fingerprint 才能被机器执行。如果 fingerprint 是「渲染函数顺手写出来的」，那么任何一个阶段换了实现却忘了更新 digest，可复现承诺就变成空话。把它做成独立层，才能让 G22 与 G28 只读 fingerprint 就能判定「这两个产物是否属于同一承诺边界」。（G22 已退役；fingerprint 仍用于 C1/C3 留痕与 G28 的候选版本判定。）

---

## 3. 核心数据流与阶段契约

### 3.1 阶段链路

```mermaid
flowchart LR
  S0["S0 Project<br/>调用者输入"] --> S1["S1 Normalize + 契约校验<br/>Schema / 槽位"]
  S1 --> S2["S2 Resolve<br/>组件闭包 + 资产 + 许可"]
  S2 --> S3["S3 Plan<br/>RenderPlan 冻结"]
  S3 --> S4["S4 Compile<br/>BuildArtifact"]
  S4 --> S5["S5 Preflight<br/>G1–G7/G9–G10 + G11a/G11c"]
  S5 --> S6["S6 Render<br/>FrameSequence"]
  S6 --> S7["S7 Postprocess<br/>FinalMedia"]
  S7 --> S8["S8 Validate<br/>ValidationReport"]
  S8 --> S9["S9 Post Gates<br/>G17–G23（G22/G24 退役）"]
  S9 --> S10["S10 Deliver<br/>视频 + 报告 + fingerprint"]
  S4 -.->|"lint 结果只产不判"| S5
  S5 -.->|"block 则回到调用者"| S0
```

### 3.2 失败语义四分类

每个阶段只能宣告一种主语义，不允许「看情况」。

| 代号 | 语义 | 能否交付 | 标记 |
|---|---|---|---|
| F1 | fail-closed：立即阻断，不产生任何交付物 | 否 | 退出码非 0，输出 `GateError[]` |
| F2 | fail-soft：产物存在但不可标合格 | 是，但标 `unverified` | fingerprint 记 `status: unverified` + 失败门禁 id |
| F3 | refuse：不支持的输入，明确拒绝而不是降级 | 否 | 输出「不支持什么 + 为什么 + 可选的替代模式」 |
| F4 | warn：记录后放行 | 是 | 报告 `warnings[]`，不阻断 |

**默认全部 F1**〔设计决定〕。F2 只给三种情况：一是「画面已出但质量判定未跑」（`render` 入口），二是「判据可执行但阈值未定」（`needs-threshold`），三是「判据可执行但输入缺 B 类复核」（`needs-evidence`，见 7.2）。第二、三类的成因是架构自身的实现排期（12.2），不是这个项目的问题——所以它们给 F2 而不是 F1，但都必须显式留痕。两者都必须显式留痕，且**都不能用于交付**：交付路径（`full` 的终态）遇到 F2 即降为 F1，除非调用者显式 `--allow-unverified`（进 `forcedGates[]`）。F3 用于「要求 3D 但环境不支持」这类情形——**不做自动降级**，理由见 8.4。F4 只给已实测为「不影响承诺边界」的项（GPU stall 警告、PCFSoftShadowMap 弃用警告）。

这条修正了 v0.1 的一处内部冲突：7.2 曾说「`full` 遇到 `not-implemented` 默认 F2」，而 3.2 说「F2 只属于 `render` 入口」。两者不能同时成立，否则默认入口在 v0.1 会产出可交付但未验证的片子。现行口径：**内部迭代可以 F2，交付必须 F1**。

### 3.3 阶段产物契约

| 阶段 | 产物 | 关键字段 | 失败语义 | 责任模块 |
|---|---|---|---|---|
| S0 | `Project`（原始） | id、fps、width、height、durationFrames、theme、timeline、instances、seed、audio、thresholds、renderMode | F3（renderMode 与组件 modality 冲突） | L1 |
| S1 | `NormalizedProject` | 同上 + 补齐默认值 + 所有时间点已映射为整数帧号 + 未知字段拒绝 | F1（schema/槽位/时间映射失败） | L1 |
| S2 | `ResolvedProject` + `AssetPlan` + `LicenseManifest` | 组件 `id@version` 闭包、每个组件的 manifest digest、仅被引用组件的资产列表、每资产 sha256/bytes/来源/许可/redistributable | F1（组件缺失、版本不满足、无 hash、许可字段缺失） | L8 |
| S3 | `RenderPlan` | 见 3.3.1 | F1（能力不可满足、嵌套超限、帧预算超限） | L3（plan 子模块） |
| S4 | `BuildArtifact` | 见 3.3.2 | F1（编译失败） | L3 |
| S5 | `GateVerdict[]`（pre：静态段 + 构造期） | 每道门的 status/ruleId/输入可信等级/证据 | F1 | L4 |
| S6 | `OutputArtifact.frame` | 见 3.3.3 | F1（退出码/帧数/尺寸/超时） | L5 |
| S7 | `OutputArtifact.media` | 见 3.3.3 | F1（封装失败）；F4（响度未达目标时先告警，由 G21 裁决） | L6 |
| S8 | `ValidationReport` | 见 9.2 | F1（校验器自身异常 ≠ 输入不合格，见 9.6） | L7 |
| S9 | `GateVerdict[]`（post） | 同上 | F1 | L4 |
| S10 | 交付包 | 视频 + `ValidationReport.json` + `fingerprint.json` + `license-manifest.json` + `render-plan.json`（只读副本） | — | L9 |

#### 3.3.1 RenderPlan 字段（冻结）

`RenderPlan` 是整个架构的枢纽：向下游它是唯一真相，向门禁它是比对基准。字段**只允许增不允语义变更**，任何语义变更须升 `planVersion` 并让 G30 拒绝旧版本。

| 字段 | 类型 | 谁消费 |
|---|---|---|
| `planVersion` / `sdkVersion` | string | G30、fingerprint |
| `fps` / `width` / `height` / `durationFrames` | int | G6、G10、G14、G17 |
| `seed`（project 级）与每实例 `instanceSeed` | int / int | G14、组件 PRNG、fingerprint |
| `components[]`：`id`、`version`、`granularity`、`modality`、`startFrame`、`endFrame`、`parent`、`instanceSeed`、`themeTokensUsed`、`manifestDigest`、`moduleDigest` | — | G1–G4、G18–G20 归因（G22 已退役） |
| `cuts[]`：`frame`、`fromComponent`、`toComponent`、`kind`（hard/dissolve/declared-black） | — | G19 |
| `expectedBlack[]`：`startFrame`、`endFrame`、`reason` | — | G18（豁免预期黑场） |
| `frameAttribution`：帧区间 → 活跃组件 id 列表 | — | G23 归因主表 |
| `thresholds`：死帧帧数、色差上限（按组件聚合）、LUFS 目标、TP 上限、切点容差帧 | — | G18–G21 |
| `assets[]`：hash、字节数、所属组件、许可摘要 | — | G5；G24/G26 已退役，许可摘要改由 registry 索引消费 |
| `envRequirement`：`requiresWebGL`、`requiresWebGL2`、`minChrome`、`rasterBackend` | — | G11、G28 |
| `renderMode`：`standard` / `no-3d` | — | G11、8.4 |
| `gates`：本 plan 声明要跑的门禁清单 | — | G31（防跳门）；G22 只读其结果不做断言 |
| `encodeSpec`：`codec`、`pix_fmt`、`colorPrimaries`、`colorTransfer`、`colorMatrix`、`streamLayout` | — | G17 |

#### 3.3.2 BuildArtifact 字段（冻结）

| 字段 | 谁消费 |
|---|---|
| `entry`（index.html 路径） | G6、G7、L5 |
| `structureFacts`：compositionRootCount、compositionId、hasTimeline、hasNoTimelineFlag、mediaIds[]、dataWidth/dataHeight/dataFps/dataDuration 实际值 | G6 |
| `injectedResources[]`：每个被注入的 URL、来源组件、类型、是否声明 | G9（G24 已退役） |
| `lintFindings[]`：ruleId、severity、message、file、line | L4（只作与自跑结果的**交叉比对**，不一致时记 warning 并以 L4 自跑为准；不作裁决证据） |
| `themeResolved`：token → 值的完整映射 + 每个 token 的消费组件 | G3、G20（采样区域与期望色） |
| `componentClosure[]`：实际打包进来的 `id + moduleDigest` | G25（防 barrel）；G24/G22 已退役 |
| `assetFiles[]`：落盘文件 + hash | G5、G14 |

#### 3.3.3 OutputArtifact 字段（冻结）

| 字段 | 谁消费 |
|---|---|
| `frames`：目录、count、每帧尺寸、命名连续性 | G14、G18、G22 |
| `renderEnv`：chromeVersion、`chromeFlagsBackend[]`（只含 `--use-gl=`/`--use-angle=`/SwiftShader/合成开关）、`hostDerivedFlags[]`（内存/显存派生项，只记录不比较）、`captureModeActual`、`browserPathVar`（胜出的环境变量名）、workers、hostFramesVersion | G11b、G22、G28、fingerprint |
| `renderLog`：完整日志路径 + 匹配到的模式（超时/未找到/GPU stall） | G12、G15 |
| `requests[]`：渲染期实际请求 URL（服务器访问日志为准） | G24 已退役（字段保留，供 `--access-log` 的诊断读取） |
| `media`：路径、ffprobe 原始输出、音轨复测数据 | G17、G21 |
| `timingObserved`（L4 从帧文件 mtime 独立重算的间隔）与 `timingReported`（L5 自报的分布） | G15 用前者，后者只作对照 |

### 3.4 门禁输入的可信分级（防「孤儿断言」）

1.2 说过：契约不完备 → 门禁只检查它看得见的东西。v0.1 的反制措施是一张双向表：**每个门禁读的每个字段必须在 3.3 里存在；3.3 里每个字段必须至少被一个门禁消费，否则删掉。**

〔设计决定〕v0.2 修订：这条规则只够防「孤儿字段」，不够防「孤儿断言」。逐条核对 3.3.1/3.3.2/3.3.3 后确认——三份契约内部完全自洽、没有孤儿字段，但其中一半字段是**被审层自报**的，门禁照读就等于让被告提交证据。所以加一层分类，并把它作为门禁的准入条件。

| 等级 | 定义 | 本架构里的例子 | 准入条件 |
|---|---|---|---|
| **B** | 落盘字节，L4 可独立重算 | PNG 序列、资产文件 sha256、落盘 HTML/JS、帧文件 mtime、打包后的 module bundle | 重算一致即可 `pass` |
| **S** | 我方上游层自报 | `structureFacts`、`injectedResources`、`lintFindings`、`frameAttribution`、`themeResolved`、`componentClosure` | 必须配一条独立重算断言（B 类复核），否则该门禁不得 `pass` |
| **X** | 外部工具产物 | 渲染日志、ffprobe 输出、服务器访问日志、退出码、退出信号 | 必须记工具 id + 精确版本 + 该断言的正向 fixture（证明锁定版本仍会发出该信号） |
| **D** | 判据基线由被审方声明 | `thresholds`、`acceptance.*`、`expectedBlack[]` | 必须有声明豁免通道（合法值必须显式声明）+ 覆盖进 fingerprint |

三条配套规则：

1. **S 类必须就地补 B 类复核**，不允许「逐步推广」——推广没有判据就等于没有。已确认可补的四处：G9 从落盘 HTML/CSS/JS 扫 URL；G6 从落盘 HTML 复扫（7.4.2 已做）；G4 的归因完备性子判据从 `components[]` 重算；G7 由 L4 自己跑 lint 而不是消费 L3 的 findings。
2. **X 类的否定断言必须有正向 fixture。** 「日志中无 X」这种判据，在宿主换了措辞之后会静默变成 no-op；只有在回归里放一条「必须产生该字符串」的 fixture，版本锁才有意义（7.11）。
3. **D 类的声明必须是「合法值穷举」而不是「容差越大越安全」。** 组件作者自撰的 `maxStillFrames` / `blackFrameAllowed` / `sampleRegions` 若没有合理性约束，等于自己给自己出考卷（见 7.9 的 G18 行与 6.3 的 G20 判据族）。

**§3.3 的字段仍要满足「至少被一个门禁消费」**，但消费方放宽为三类：门禁、校验器、fingerprint（L9）。放宽的理由：`version`、`moduleDigest` 这类字段的作用是「身份」，由 fingerprint 消费才是正确归属；把它们强行绑到某道门禁反而会造出假消费方。

### 3.5 已知盲区的唯一登记处是 7.12

3.4 要求「任何门禁读不到或读不可信的东西必须显式登记」。登记表只在 7.12 一处维护——v0.2 曾在此处另建一张，与 7.12 内容重复且会不同步，已删。3.4 讲「输入从哪来、凭什么叫可信」，7.12 讲「还有什么没拦住」，两节不重叠。

---

## 4. 确定性时间模型

### 4.1 帧是唯一时间单位

| 规则 | 内容 |
|---|---|
| 调度单位 | 整数 `frameIndex ∈ [0, durationFrames-1]`，没有任何地方用秒做调度 |
| 派生时间 | `filmTime = frameIndex / fps`（float64），**只用于传给组件**，不允许被组件用于累加 |
| 区间 | `[startFrame, endFrame)` 左闭右开；`durationFrames = sum(区间长度)`，不允许出现 0.5 帧 |
| 切点 | 切点必须落在整数帧；编排层写秒时在 S1 归一化阶段按 `round(t*fps)` 落到最近帧，并**记录舍入**（`roundingLog`），避免静默漂移 |
| 状态 | 任意帧的画面 = `f(inputs, instanceSeed, frameIndex)`，与「之前渲染过哪些帧」无关 |

〔实测〕支撑：2D 样片 240 帧顺序复渲差异 0/240、差异字节 0、最大通道差 0；独立 seek frame 200 与顺序 frame 200 差异 0；3D 同样（软件与 GPU 各自 0/0/0）；Pixi 24 帧两轮 0 差异 + 独立 seek 第 13 帧 0 差异。

### 4.2 三种模态共用同一个帧契约

```mermaid
flowchart TB
  HOST["宿主每帧回调<br/>drawAt frameIndex"] --> C["共享上下文<br/>frameIndex · filmTime · resolvedTheme · instanceSeed"]
  C --> D["DOM / CSS / SVG 通道<br/>GSAP paused timeline seek 到 filmTime<br/>或直接写 style"]
  C --> P["Pixi 通道<br/>ticker 已 stop，每帧 render"]
  C --> T["three 通道<br/>每帧显式更新场景并 renderer.render"]
  D --> CAP["宿主截图捕获"]
  P --> CAP
  T --> CAP
  CAP --> OUT["frame_000NNN.png"]
```

| 模态 | 每帧必须做什么 | 禁止 | 实测依据 |
|---|---|---|---|
| DOM/CSS/SVG | 由暂停的 GSAP timeline `seek(filmTime)` 驱动；或直接由帧号算 style | CSS `animation`/`transition` 自动播放；`setTimeout` 驱动的过渡 | 〔实测〕240 帧复渲 0 差异、乱序第 200 帧 0 差异 |
| Pixi | `app.ticker.stop()` + 每帧手动 `app.render()`；状态由帧号算 | 依赖 ticker 累加、依赖「经过了多少帧」的计数器 | 〔实测〕ticker.stop + 手动 render 两轮 24 帧 0 差异；seek 第 13 帧 0 差异 |
| three | 每帧由 film-time 更新场景并显式 `renderer.render()` | 依赖 rAF 自走、只在初始化渲染一次 | 〔实测〕240 帧 240 唯一 hash；worker 1 vs 4 逐帧一致；seek 5.0s 与 frame_000121 相同 |

**关键决定：禁止 CSS 动画自动播放**〔设计决定〕。CSS `animation` 是确定性的（同输入同输出），但它**不受帧 seek 控制**——它由浏览器的合成器时钟推进，截图时刻与动画相位的关系不受我们控制。〔实测〕上游曾出现「CSS 显隐动画与 clip 冲突导致后 120 帧全黑」的案例。因此编译期直接拒绝组件 CSS 中的 `animation` 与非 `none` 的 `transition`；需要动效就用 GSAP 或由帧号算 transform。代价：纯 CSS 的复杂动效需要改写，组件作者学习成本上升。

### 4.3 乱序与多 worker 的口径

| 场景 | 口径 | 现状 |
|---|---|---|
| 单帧 seek 与顺序渲染同一帧 | 必须逐位一致；属可复现承诺内 | 〔实测〕2D frame200、3D frame200、Pixi frame13 均 0 差异 |
| 多点随机乱序序列 | 承诺的**实行前提**，不是承诺本身（同一 worker 内多次 seek 不累积状态） | 〔待验证〕只测过单点 seek。若测出不一致，承诺范围收窄为「同一次渲染内的顺序输出」，并在 8.6 增列 |
| 同一 WebGL context 连续渲染 vs 全新 context | 承诺的**实行前提**（否则「乱序」没有意义） | 〔待验证〕自写 Puppeteer 页在模块初始化处超时，未完成专项隔离实验；顺序 vs 单帧 seek 一致只是间接证据 |
| 多 worker（`--workers > 1`） | **不在承诺内**，只作成本对照 | 〔实测〕worker 1 vs 4 逐帧 SHA-256 一致、独立进程一致；这是观察值，不构成承诺 |
| 独立进程 | 不在承诺内，只作对照 | 〔实测〕一致 |

〔设计决定〕即使实测 1 vs 4 worker 一致，可复现承诺也只按单 worker 成立。理由：worker 数会改变「哪个 Chrome 实例渲染哪一帧」的分配，而分配顺序不在我们的契约里；一旦某组件在初始化时写入全局可变状态（例如往 `window.__cache` 里塞东西），单 worker 与多 worker 就会分叉，而这种分叉在本机四类用例里恰好没触发。承诺必须建立在可保证的机制上，不是建立在「这次碰巧一致」上。

### 4.4 禁止清单与检测手段

`DET-*` 是静态规则，`DETR-*` 是运行期桩断言。两类都产 `lintFindings`，裁决在 G7。

| 规则 id | 禁止项 | 检测方式 | 依据 / 备注 |
|---|---|---|---|
| `DET-001` | 绘制路径内使用 `Date.now` / `performance.now` | 静态扫描 AST | 墙钟 |
| `DET-002` | `Math.random()` 未包裹 `seededRandom(instanceSeed)` | 静态扫描 | 随机必须显式 seed（需求 3.1 确定性基础） |
| `DET-003` | `requestAnimationFrame` / `setTimeout` / `setInterval` 驱动画面 | 静态扫描 | 帧序会与捕获顺序脱钩 |
| `DET-004` | Pixi ticker 处于 running | 静态扫描 + 运行期断言 | 〔实测〕ticker.stop 是 0 差异的前提 |
| `DET-005` | CSS `animation` / 非 `none` 的 `transition` | 编译期 CSS 解析 | 不受 seek 控制 |
| `DET-006` | 媒体元素成为**画面内容**的时序来源：`<video autoplay>`、组件自行 `play()`/`pause()` 推进、由媒体自身 `currentTime` 驱动的动画。**例外**：音频元素允许由宿主编排（`data-start`/`data-volume` 由编译器生成），只要组件不自己去驱动它 | 编译期 HTML 解析 + 运行期拦截组件内的 `play/pause` 调用 | 媒体时序不可控，且与帧号脱钩。音频只作音轨输入、不参与画面判定 |
| `DET-007` | three 未每帧显式 `renderer.render` | 运行期调用计数断言 == 帧数，**只对 three 实例（`modality: three` 或 `capabilities.requiresThree`）且 `drawContract.perFrameRender: true` 的实例生效**（2026-12-08 修正：原写「只对 perFrameRender 生效」，但 DOM 组件同名字段的语义是「每帧调 drawAt」，照字面判会让既有 DOM 工程误报 `needs-evidence`） | 否则捕获到旧帧或空白。加限定是因为纯函数原子（如缓动、色板映射）不渲染，不该被计数断言误伤；three 限定是因为只有 three 通道有 `renderer.render` 这一次调用，收窄不放过任何真实失败模式 |
| `DETR-001` | 运行期把 `Math.random` / `Date.now` 替换为确定桩 | 注入 | 见下方失败模式 |
| `DET-008` | 缓动/插值必须由帧号计算：禁止跨帧累加的积分器（`v += dv` 型状态推进） | 静态扫描「组件内跨帧可变变量 + 帧回调写入」+ G14 乱序重放 | 累加器在顺序渲染下正确、乱序下分叉，是 DET-001/003 都抓不到的第三类非确定性 |
| ~~`DETR-002`~~ | ~~运行期禁用 rAF（宿主内部除外）~~ | **v0.2 撤回** | 〔源码〕GSAP 自身依赖 rAF/ticker；全局桩无法区分「宿主内部 rAF」与「组件 rAF」，实现出来只能二选一：打死 GSAP，或不设防。改为 DET-003 静态扫描 + G14 乱序重放 + G22 |

**DETR 的失败模式（必须写清）**〔设计决定〕：把 `Math.random` 全局替换成确定桩，会破坏那些「只是用随机做一个不影响画面的 id」的第三方库，甚至让它们抛错。Pixi 内部就会生成对象 id。若桩导致三方库异常，退回方案是「只做静态扫描（DET-002）+ 用 G22 复渲门禁兜底」，代价是漏检——一个用了随机但恰好每次渲染都抽到相同序列的组件不会被抓到。这个残留风险登记在 12.2。

**v0.2 的口径修正：§4 不承诺「机制层禁止」，只承诺「机制层可检测 + 出片后必须证明」。** 三个洞必须写出来：(a) rAF 全局桩撤回（见上表）；(b) DET-003 看不到打包后的 `node_modules` 与三方 bundle（Pixi/three 自带 rAF），静态扫描的有效范围只有组件自身源码树；(c) 手算缓动若有跨帧累加，DET-001/003 都不覆盖，靠 DET-008 + G14 乱序重放。三者叠加后的保证链条是：**静态扫描（有限）→ 乱序重放（抽样）→ G22 自比对（全序列，成本 2×；G22 已于 2026-12-08 退役，保证链条现为前两层 + 交付留痕）**。任何一层单独都不足以支撑 H1，这一点必须在文档里说清，否则会被读成「§4 已保证确定性」。

---

## 5. 组件模型

### 5.1 一个组件由三部分组成

| 部分 | 内容 | 谁读 |
|---|---|---|
| `manifest.json` | 声明式契约：输入、槽位、主题消费、资产、许可、时间、随机、可验收声明、失败定位 | L3 编译、L4 全部门禁、L7 校验器、L8 资产层 |
| `module` | 实现：`mount` / `drawAt` / `unmount` | L5 渲染期（在浏览器内） |
| `assets/` | 模型、贴图、字体、动作数据；按 content hash 寻址 | L8 |

〔设计决定〕manifest 是**可执行契约**，不是说明文档。判据：**每个字段必须至少被一个消费方使用，否则不得存在**。消费方放宽为三类（v0.2）：门禁、校验器、fingerprint。这条规则写进 G25，新增字段必须同时给出消费方，否则组件入库被拒。理由：契约字段一旦只用来自我描述，就会漂移成不可信的元数据，而门禁会误以为「有声明就代表有保证」——这正是上游实测里 `registry.json` 声明了 assets 却没有请求日志、于是「按需加载」被判不通过的教训。

### 5.2 manifest schema

| 字段 | 类型 | 必填 | 约束 | 语义 |
|---|---|---|---|---|
| `manifestVersion` | string | 是 | semver，与 schema 版本匹配 | G30 据此判断是否需迁移 |
| `id` | string | 是 | `[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){1,3}`，与目录名一致 | 注册寻址与归因主键 |
| `version` | string | 是 | semver；**已发布版本禁止原地修改** | fingerprint 的组成；改内容必须升版本 |
| `granularity` | enum | 是 | `atom` / `asset` / `effect` / `shot` / `segment` / `layout` / `dataviz` / `hud` | 决定可嵌套位置（5.6）。`atom` 是 v0.2 新增的叶子粒度，见 5.6 说明 |
| `modality` | enum | 是 | `dom` / `pixi` / `three` / `mixed` | 决定 adapter 与后端需求 |
| `capabilities` | object | 是 | `requiresWebGL`、`requiresWebGL2`、`minChrome`、`maxInstancesPerProject` | G11、G28 |
| `inputs[]` | array | 是 | 每项：`name`、`type`（text/number/series/color-role/enum/asset-ref/component-ref）、`required`、`maxItems`、`maxLength`、`range`、`enum`、`unit`、`hint` | G2 槽位裁决的唯一依据 |
| `children` | object | 否 | `allowedGranularity[]`、`allowedIds[]`、`maxItems`、`minItems` | G4 嵌套合法性 |
| `themeTokens` | object | 是 | `consumes[]`（token 全名）、`optional[]`（带 fallback 的 token 全名） | G3、G29 |
| `assets[]` | array | 有资产时必填 | `id`、`path`、`sha256`、`bytes`、`kind`（model/texture/font/motion/audio）、`required`、`loadAt`（`mount`/`firstFrame`） | G5、G24、G26 |
| `license` | object | 有资产时必填 | 每资产 `source`（url 或作者）、`spdx` 或 `custom`、`redistributable`（bool）、`attribution`、`notes` | G26、许可清单生成 |
| `timing` | object | 是 | `minFrames`、`maxFrames`、`cutPointsDeclared[]`（相对组件起点的帧偏移）、`loopAllowed`、`staticTailFrames` | G10、G19、G18 |
| `randomness` | object | 是 | `needsSeed`（bool）、`prng`（算法 id）、`seedScope`（`instance`/`perFrame`） | 4.4、G14 |
| `acceptance` | object | 是 | `maxStillFrames`、`blackFrameAllowed`、`colorDeviation{space,metric,maxDelta,sampleRegions[]}`、`expectedCuts[]`、`audioTargets{ lufs, truePeakDbtp }`（可选） | G18、G19、G20、G21、G23 |
| `failureHints` | object | 是 | 每类失败给出「该报哪个字段名」的映射 | 生成可执行 GateError |
| `drawContract` | object | 是 | 入口符号名、`mount` 是否异步、是否 `await __ready`、是否每帧显式 render | G8、DET-007 |

### 5.3 字段 → 消费方（契约有效性自证）

| manifest 字段 | 消费方 | 若缺失会发生什么 |
|---|---|---|
| `inputs` | G2 | 槽位无法裁决 → 只能渲染后看画面，违反需求 4「渲染前报错」 |
| `children` | G4 | 任意嵌套合法 → 帧分配可能自我重叠，归因无法唯一定位 |
| `themeTokens` | G3、G29 | 无法判断组件是否读了主题，也无法判断是否越权读未声明 token |
| `assets[].sha256` | G5（G24 已退役） | 资产无法按 content hash 寻址，缓存与复现都失效 |
| `license` | G25/PUB-INDEX（`licenseSummary`）；G26 已退役 | 许可字段不再由门禁判定，但仍是索引摘要与留痕的输入 |
| `timing.cutPointsDeclared` | G19 | 切点无法与编排比对，只能靠帧差猜 |
| `acceptance.maxStillFrames` | G18、G23 | 死帧检查没有组件级基准，只能全片一个阈值 → 误报合法静态镜头 |
| `acceptance.colorDeviation` | G20 | 主题色校验没有容差和采样区域 |
| `randomness` | G14 | 无法断言「同 seed 同帧同画面」 |
| `drawContract` | G8、G14 | 无法断言资源就绪与每帧渲染次数 |
| `failureHints` | 全部门禁 | 错误消息只能报规则号，无法报「该改哪个字段」 |
| `manifestVersion` | G30 | 无法判断旧 manifest 是否需要迁移 → 只能靠人工记忆 |
| `id` | G4（寻址）、G23（归因主键）、registry 索引 | 实例无法唯一定位，归因表没有主键 |
| `version` | fingerprint `registryDigest`、G30 | 组件身份不成立，改内容不升版本无人发现 |
| `granularity` | G4（嵌套合法性）、G25（分类规约） | 任意嵌套合法，帧分配可自我重叠 |
| `modality` | G4（`modality × renderMode`）、adapter 选择 | `no-3d` 模式下引用 three 组件不会被拒（v0.1 的漏洞） |
| `capabilities` | G11a（`envRequirement` 合并）、G28 | 组件要求 WebGL2 而环境只有 WebGL1 时不报错 |

**为什么 v0.1 的这张表只列了 11 个字段**：它只写了「判据直接读字段」的那一批，把「身份类」字段漏了。而 G25 的判据写的是「每个字段至少有一个消费方（5.3）」——照字面执行，上表新增的 6 个字段会被判「无消费方」并要求删除，其中 `modality` 一旦被删，8.4 的 `no-3d` 拒绝路径就失去依据。这是 v0.2 修正的第一处「自检规则反噬」。

### 5.4 注册与发现

```mermaid
flowchart LR
  IDX["registry/index.json<br/>轻量索引：id · version · granularity · modality<br/>token 摘要 · 资产字节数 · 许可摘要"] --> DISC["发现：全量读索引"]
  DISC --> SEL["调用者选中若干组件"]
  SEL --> MAN["按需读 manifest.json"]
  MAN --> MOD["按需加载 module"]
  MAN --> AS["按需加载被声明且被引用的 assets"]
  MOD --> RB["浏览器内注册：drawAt 契约"]
  AS --> RB
```

| 决定 | 理由 | 代价 |
|---|---|---|
| 索引与包体分离 | 20–40 个组件，索引可全量读（目标 < 100 KB〔设计决定〕），资产单个可达数十 MB，不能全量 | 索引需要与包体保持同步，因此 G25 在入库时校验「索引项 == manifest 摘要」 |
| 组件目录即发布单元 | 需求 6「按需加载单个组件」「许可清单随组件分发」 | 组件不能放进 SDK 主包；跨组件共享代码需要显式 `shared/` 且被 G24 计为声明资源 |
| 发现与加载两步分离 | `declare` 入口（无渲染机）也要能列出组件与槽位 | 索引字段必须够用，否则 declare 阶段要拉全量 manifest |

### 5.5 按需加载的三层保证

这一项此前在 `verify-sdk` 被判「不通过」（无请求日志），随后在 `verify-ondemand` 转为通过。三层保证的区别必须写清，否则会把编译期结论当成运行期结论。

| 层 | 机制 | 现状 | 证据 |
|---|---|---|---|
| 层一：编译期闭包裁剪 | 只为被引用组件注入 `<script>` 与资产 preload 条目 | 〔实测〕通过 | only-a 时 B 模块请求 0、B 资产链请求 0；A 链 2 次（.gltf + .bin）；only-b 对称；both 为 2/2/1/1 正向对照 |
| 层二：静态违规检测 | 禁止 barrel 汇总 import；禁止整份资产清单预加载 | 〔实测〕通过（注入回归有效） | viol-manifest 被判 DETECTED（A 链 4 次、B 链 2 次）；viol-barrel 被判 DETECTED（barrel 请求 1、B 模块 1） |
| 层三：运行期请求白名单 | 实际请求集合 ⊆ 本轮声明的资源集合 | 〔待验证〕未实现 | verify-ondemand 第 7 节明确：页面侧无法保证「组件运行时不得请求未声明资源」，需白名单校验或进程级拦截 |

〔设计决定〕层三的判据用**服务器访问日志**作为权威来源，页面内 `PerformanceObserver` 只作第二来源。理由：〔实测〕viol-manifest 中 B 的两条请求出现在 fetch 数组里却没出现在 resources 数组里，说明页面侧观测有滞后，用它做判定会漏报。

层三的失败语义：v0.1 为 F4（告警），v1 目标为 F1（阻断）。理由：现在没有实现，先不承诺；但把它写进 `gates` 清单，一旦某项目声明要「严格隔离」，缺这道门就必须拒绝而不是默默放行。

### 5.6 嵌套关系

嵌套是**树**，不是图：每个实例恰好一个 parent。

```mermaid
flowchart TB
  SEG["segment 段落<br/>绝对帧区间 0–192"] --> S1["shot 镜头<br/>0–96"]
  SEG --> S2["shot 镜头<br/>96–192"]
  S1 --> E1["effect 动效<br/>8–56"]
  S1 --> H1["hud 成品<br/>0–96"]
  S1 --> D1["dataviz 成品<br/>56–96"]
  E1 --> A1["asset 素材/模型<br/>8–56"]
  E1 --> AT1["atom 原子（点阵/抖动/通道错位）<br/>8–56"]
  S2 --> E2["effect 动效<br/>120–176"]
```

| 规则 | 内容 | 理由 | 违反后果 |
|---|---|---|---|
| 深度上限 4 | `segment → shot → {effect, dataviz, hud} → {asset, atom}` | 帧分配可静态算完；归因能唯一定位到最内层；编译产物规模可控 | S3 报 `PLAN-DEPTH`，F1 |
| 子组件拿到相对帧 | `relativeFrame = absoluteFrame - parentStartFrame` | 组件不能写死「出现在第几秒」（需求 4 硬要求） | 组件无法在别的项目复用，需求 8.2 落空 |
| 子组件不得读绝对帧 | 上下文中不提供 absoluteFrame | 同上 | 同上 |
| 子组件必须落在父区间内 | `parentStart ≤ childStart`、`childEnd ≤ parentEnd` | 否则帧归属有歧义 | `PLAN-RANGE`，F1 |
| 切点聚合必须整数 | 子组件声明的相对切点 + 父起点必须都是整数帧 | 避免 0.5 帧 | `PLAN-CUT-NONINT`，F1 |
| 全片共享一个主题 | 不允许局部换主题；只允许引用 theme 里已声明的 variant | 需求 5「一部片使用一个主题」；局部换主题会让色彩门禁失去统一基准 | G3 报 `THEME-SCOPE`，F1 |
| 同一组件多实例 | 每实例独立 `instanceSeed`；默认由 `projectSeed + 实例路径哈希` 派生 | 同组件复用时不因顺序不同而换随机序列 | 顺序敏感 → 乱序渲染分叉 |

`instanceSeed` 的派生方式值得单独说明〔设计决定〕：不能按「第几个实例」编号，因为调用者调整顺序就会改变所有随机；必须按**实例在树中的路径**（父 id 链 + slot 位置）做稳定哈希。代价：同一实例换位置会换随机序列，这是可接受的——位置变了本来就是另一个画面。

### 5.7 自定义组件与内置组件同约束

| 约束 | 内置 | 自定义 | 强制手段 |
|---|---|---|---|
| manifest 完整 | 是 | 是 | G4；同一 schema 校验器，无旁路 |
| 槽位校验 | 是 | 是 | G2 对 registry 里所有组件一致执行 |
| 主题 token 只读 | 是 | 是 | G3；绘制上下文不暴露裸写色入口（6.4） |
| 确定性禁止清单 | 是 | 是 | DET-* 对所有组件模块一致扫描 |
| acceptance 可被校验器消费 | 是 | 是 | G23；自定义组件未声明 acceptance 则拒绝入库 |
| 许可声明 | 是 | 是 | G25/PUB-INDEX（G26 已退役；资产不需要许可信息） |

〔实测〕支撑：`custom.chart` 通过同一个 `register()` 注册，使用与内置相同的 schema 检查、主题对象与嵌套时间参数，与内置组件一起渲染成功。这是「同约束」在最小链路上的证据，不等于生产规模已验证。

**关键决定：不存在「特权组件」通道**〔设计决定〕。内置组件与自定义组件走完全相同的代码路径；若内置组件需要某项能力，那就是契约需要扩展，而不是给它开后门。理由：后门一旦存在，需求 8.3「为适配新片修改框架源码次数应为 0」就会退化成「内置组件总能改，自定义组件只能求人」。

### 5.8 组件生命周期与 `drawAt` 纯函数性

```
define(manifest) → resolve(assets) → mount(ctx) → drawAt(frameIndex, ctx)* → unmount()
```

| 阶段 | 约束 | 断言 |
|---|---|---|
| `mount` | 可异步；必须在完成后 resolve 就绪信号（`window.__ready` 或等价物） | G8：资源/字体/模型全部 ready 才允许开渲 |
| `drawAt` | **必须是帧号的纯函数**：同 `frameIndex` 重复调用产生逐位相同的画面；不得依赖上次调用的残余状态 | G14 子断言：抽样 3 帧，各 seek 重放两次比较 hash |
| `drawAt` | 不得写墙钟、不得读 `document.timeline.currentTime` | DET-001 |
| `unmount` | 可选；必须释放 GPU 资源（three geometry/material/texture、Pixi texture） | 〔待验证〕泄漏检测未设计，登记在 12.2 |

`drawAt` 的纯函数性是可复现的真正根因。上游实测里 3D 与 Pixi 都做到 0 差异，靠的正是「每帧显式 render + 状态由帧号算」；一旦允许「按经过帧数累加」，单 worker 顺序渲染仍然对，但乱序和多 worker 立刻分叉。

---

## 6. 主题系统

### 6.1 Token 分类

| 分组 | 示例 token | 消费模态 |
|---|---|---|
| `color.*` | `surface`、`onSurface`、`accent`、`onAccent`、`muted`、`warning`、`grid.line` | 三种都用 |
| `type.*` | `family.display`、`family.text`、`family.mono`、`size.*`、`weight.*`、`tracking.*`、`leading.*` | DOM 主用；Pixi 文本与 three 贴图文字用 |
| `grid.*` | `cell`、`gutter`、`baseline`、`columns`、`margin` | 三种都用 |
| `raster.*` | `dot`、`threshold`、`palette[]`、`dither` | Pixi / DOM 滤镜 |
| `material.*` | `surface`、`grain`、`roughness`、`metalness` | three 主用；DOM 用于质感叠加 |
| `light.*` | `key.intensity`、`key.color`、`fill.intensity`、`ambient`、`shadow.softness` | three 主用（v0.2 新增） |
| `camera.*` | `fov`、`near`、`far`、`dof.aperture` | three 主用（v0.2 新增） |
| `post.*` | `bloom.threshold`、`bloom.strength`、`grain.amount`、`vignette` | three 后处理（v0.2 新增） |
| `motion.*` | `easing.*`、`duration.*`、`spring.*` | 三种都用（由 GSAP 或帧号算） |
| `space.*` | `safeArea`、`scale` | 三种都用 |

**分层：primitive + semantic**〔设计决定〕。`color.blue500` 是 primitive，`color.accent` 是 semantic；组件**只允许消费 semantic**，primitive 由主题包内部派生。理由：如果组件直接读 `blue500`，换主题只会换掉一个色值而不会换掉语义，组件在深色主题下会崩（文字与底色都不再是「前景/背景」关系）。

### 6.2 解析顺序与覆盖规则

```mermaid
flowchart LR
  T1["主题包 base<br/>必须提供全部 semantic token"] --> M1
  O1["project.themeOverrides<br/>只允许已有 token 路径 · 深度合并 · 不得新增 token"] --> M1["合并"]
  M1 --> R["解析：token → 具体值<br/>所有引用（别名、派生）求值"]
  R --> F{"有未解析 / 循环引用 / 类型错？"}
  F -->|是| B["G3 阻断 THEME-UNRESOLVED<br/>报 token 名 + 引用链"]
  F -->|否| OUT["resolvedTheme<br/>CSS 变量 + JS 冻结对象 双侧注入"]
```

| 规则 | 内容 | 理由 |
|---|---|---|
| 覆盖只增不改语义 | `themeOverrides` 只能给已存在的 semantic token 赋值，不能新增 token 名 | 新增会让组件声明的 `consumes` 失效，主题与组件契约脱钩 |
| 不允许留空 | 主题包必须提供全部 semantic token；缺一个即 G3 阻断 | 组件不能有「拿不到值就用默认」的分支，否则默认值就是写死的配色 |
| fallback 只能是 token | `optional[]` 的 fallback 必须是另一个 token 名，不能是字面量 | 需求 5「不得写死具体配色」的直接落地 |
| 三模态同一份值 | CSS 变量与 JS 冻结对象由同一次解析产出 | 〔实测〕三模态可同帧共存（three 画布 + Pixi 图形 + DOM 标题同帧可见），共用一份值才能保证跨模态一致 |
| 运行时不可变 | JS 侧 `Object.freeze` + 越权读取记录 | 组件不得在渲染中改主题，否则帧序会影响颜色 |

### 6.3 强制「不得写死」的三个手段

这一条是需求 5 的硬要求，也是最容易被「加个 lint 就号称强制了」糊过去的地方。三层，各自覆盖不同攻击面：

| 层 | 手段 | 能挡什么 | 挡不住什么 | 落点 |
|---|---|---|---|---|
| 一：API 形状 | 组件的绘制上下文**不暴露裸写色入口**。三模态各有受控入口：DOM 用 `ctx.style(role)`（返回受控样式片段，不返回字符串拼接口）；Pixi/DOM 用 `ctx.fill(role)`、`ctx.stroke(role)`、`ctx.text(role, str)`；three 用 `ctx.material(role)`、`ctx.light(role)`、`ctx.post(role)`。`role` 必须是已声明的 semantic token。需要逃生口必须显式 `ctx.raw` 且被记录 | 组件在 Canvas/three 里 `fill = "#ef476f"`、`new THREE.MeshBasicMaterial({color:0xef476f})`、`light.intensity = 2.3` 这类写法 | 组件自己算一个颜色再传给 role 参数（参数只收 token 名）；用 `ctx.raw` 绕过；DOM 里拿到 `el.style` 后直接写值 | L2 组件运行时 |
| 二：编译期静态扫描 | 扫组件源码与 CSS：字面色值（`#hex` / `rgb()` / `hsl()` / 命名色）、字体族字面量、**CSS 属性白名单内的**数值字面量、读取未声明 token | 直接字面量 | 由主题值计算出来的颜色；拼字符串绕过；第三方库内部字面量；白名单属性之外的数值（如循环上界）不扫 | L3 产出，由 L4 自行重跑并裁决（不消费 L3 的 findings，见 3.4 S 类规则） |
| 三：出片后色彩校验 | 按 manifest `acceptance.colorDeviation.sampleRegions` 采样，按该区域的 `expect.kind` 判据族比对（见下） | 任何最终落到画面上但偏离主题的颜色，**包括前两层漏掉的** | 未声明 `expect` 的区域（v0.2 起必须显式声明 `notJudged` 才算豁免）；有意为之的偏离 | L7 → G20 |

规则 id：

| id | 判据 | 裁决 |
|---|---|---|
| `LINT-THEME-001` | 源码/CSS 出现字面色值 | 阻断（可登记例外，登记后转告警，见 7.6） |
| `LINT-THEME-002` | 出现字体族字面量，**判定集合是封闭的**：允许 `serif`/`sans-serif`/`monospace` 仅在主题 `type.family.*` 解析值等于该 generic 时；其余任何字体名（含 `Inter`、`system-ui`）视为字面量。**判定按整 token 匹配**（被内联样式字符串截断的名字不命中，宁可漏报不误报），实现见 `compiler/src/lint-theme.ts` | 阻断 |
| `LINT-THEME-003` | **只扫 CSS 属性白名单**内的数值字面量：`font-size`、`letter-spacing`、`line-height`、`gap`、`margin`、`padding`、`border-radius`、`stroke-width`、`grid-*`；不在白名单的数值（循环上界、数组长度）不扫。**百分比也算数值字面量**（`border-radius:50%` 会命中） | 阻断 |
| `LINT-THEME-004` | 读取未在 `themeTokens.consumes` 声明的 token | 阻断 |
| `LINT-THEME-005` | `consumes` 声明了主题里不存在的 token | 阻断（G3） |
| `LINT-THEME-006`（v0.2 新增） | three 组件的 `material/light/post` 参数出现直接数值或色值，未经 `ctx.material/light/post(role)` | 阻断 |

**`expect.kind` 判据族（G20 用）**〔设计决定〕：每个采样区域必须声明它期望什么，否则该区域不判并登记。

| `expect.kind` | 判据 | 适用 |
|---|---|---|
| `solid(token)` | 区域内像素与 `resolvedTheme[token]` 的距离 ≤ `maxDelta`（超过 5% 像素越界即失败） | 纯色块、文字底色 |
| `ramp(tokenA, tokenB)` | 每个像素到「A→B 线性插值色带」的距离 ≤ `maxDelta` | 渐变背景 |
| `palette(tokens[])` | 区域内颜色落在给定色集合的容差球内；集合外颜色占比 ≤ `maxOutOfPalette` | 图表、渐变+强调色混排 |
| `effect` | 不判颜色，只判「区域非空且不是纯黑」 | 后处理/发光/粒子 |
| `notJudged` | 不判；必须写理由并进 fingerprint | 照片、素材贴图 |

v0.1 的 `{space, metric, maxDelta, sampleRegions}` 只支持第一种，第二到第五种都缺；而 3D 与游戏类（v1 范围）几乎全部落在后四种里。这是「主题不得写死」在 v1 范围内不成立的具体原因。
| `LINT-THEME-004` | 读取未在 `themeTokens.consumes` 声明的 token | 阻断 |
| `LINT-THEME-005` | `consumes` 声明了主题里不存在的 token | 阻断（G3） |

**诚实边界**：层二的覆盖率永远到不了 100%。所以这条要求的兑现方式是「层一让最常见的错误在类型层不可表达 + 层二拦字面量 + 层三兜底实际像素」，而不是「有 lint 所以强制了」。若质询要求单一手段的保证，答案是：**没有单一手段能保证，所以架构上不允许只依赖 lint**。

### 6.4 主题变体而不是局部换主题

```json
{ "variants": { "inverted": { "color.surface": "…", "color.onSurface": "…" },
                "mono":     { "color.accent": "…" } } }
```

| 规则 | 理由 |
|---|---|
| variant 只能在主题包里声明，不能在段落里内联新值 | 有限集合才可校验、可对比 |
| 段落可引用 variant id；引用后该段落的 G20 期望色按 variant 计算 | 允许「全片反色段落」这类真实需求，同时保持可判定 |
| variant 必须覆盖被它影响的 token 的完整对（前景/背景成对） | 只换背景不换前景 = 不可读，这类错误应在声明期发现而不是出片后 |
| **求值优先级（2026-12-08 补）**：component 内联值 < theme.semantic < variant 覆盖 < project.theme.overrides；同层重复声明以最右（后声明）为准，冲突不静默 | 四层各自有明确归属；不给优先级就会出现「同一 token 两个值、谁也说不清哪个生效」 |

### 6.5 失败模式

| 失败模式 | 表现 | 谁拦住 |
|---|---|---|
| token 过细导致组件与主题强耦合 | 主题包一改，多数组件崩 | 分层（primitive/semantic）+ G25 要求组件跨 ≥2 主题通过 contract test |
| 主题覆盖被当成「改配色」的万能口 | 调用者用 override 逐组件调色，绕过主题一致性 | v0.2 撤掉「30% 告警」（该比例无依据，小主题误报率高，且告警不阻断）。改为**记录不判**：fingerprint 记 `themeOverridesDigest` 与 override 数，G31 要求每个 override 带 `reason`；阈值不设，理由与依据登记在 12.4 |
| 组件用 `ctx.raw` 绕过 | 静态扫描看不到，采样区可能也错过 | `ctx.raw` 调用被运行期计数（宿主打哨兵 `__renderSdk:raw-calls-channel`，无哨兵即观测缺失 → `needs-evidence`）；G29 要求为 0，非 0 时必须有 `waiver`：**登记主体（组件作者）+ 审批方（主题维护者）+ 到期版本**，按 `file:line` 登记（存 `registry/lint-waivers.json`，或 `--waivers`/`--lint-waivers` 传入；`file:line` 由组件 inline sourcemap 从运行期栈帧映射得到）；waiver 进 fingerprint |

---

## 7. 门禁架构

### 7.1 设计原则

| 原则 | 内容 | 为什么 |
|---|---|---|
| 门禁是独立层 | 只读产物与声明，不改任何东西 | 1.2：绕过某层不能绕过门禁 |
| 默认 fail-closed | 未实现的检查不得静默放行，必须显式声明为「未实现」并登记 | 上游四类静默失败的共同点是「默认继续」 |
| 阻断语义不可配置 | 阈值可配，`block → warn` 不可配；要放宽必须走 `--force` 并留痕 | 一旦可配，「临时放宽」会变成永久 |
| 消息必须可执行 | 固定五个要素：哪个对象、哪个字段、当前值、限值/期望、怎么改 | 需求 4 对槽位错误的要求同理适用于全部门禁 |
| 门禁自身要被验证 | 每道门禁必须有「在故障状态下必须失败」的 fixture，以及「合法基线必须通过」的反向用例 | 没有注入回归的门禁不算门禁（沿用上游判据） |
| 输入必须标注可信等级 | 每道门禁声明它读的是 B/S/X/D 哪一类；S 类无 B 类复核不得 `pass`，X 类的否定断言必须有正向 fixture | 否则门禁只是把被审层的自述抄了一遍（3.4） |
| 执行时点必须与判据可得性一致 | 判据需要什么，就在它可得的那一段执行：静态段不起浏览器，探针段不渲帧 | v0.1 把「要读渲染期实测值」的 G11 和「要判页面就绪」的 G8 放在渲染前，判据在执行时不可得 |

### 7.2 统一裁决模型

```ts
type GateVerdict = {
  gateId: string          // G1..G31（G13/G16 已并入，编号保留不复用）
  ruleId: string          // 精确规则，如 LINT-THEME-001
  status: 'pass' | 'warn' | 'block' | 'not-implemented' | 'needs-threshold' | 'needs-evidence'
  inputTrust?: 'B' | 'S' | 'X' | 'D'   // 该门禁结论主要依赖的输入等级（v0.2）
  objectKind: 'project' | 'component' | 'instance' | 'asset' | 'frame-range' | 'media' | 'env'
  objectId: string        // 如 shot.title@1.2.0 / assets/modelA.gltf / frames 120-239
  field?: string          // 如 manifest.inputs[0].maxLength
  current?: string        // 观测到的值
  limit?: string          // 上限或期望值
  remediation?: string    // 具体怎么改
  evidence?: string       // 证据引用：文件路径 / 日志偏移 / 报告节点
  measuredBy?: string     // 工具 + 版本
}
```

`not-implemented` 是刻意加的状态〔设计决定〕：它让「我们知道这里该有一道门但还没做」变成可查询的事实，而不是悄悄 `pass`。

v0.2 再补两个状态，因为「没实现」和「实现了但判不了」是两件事：

| 状态 | 含义 | 谁会产生 | 对交付的影响 |
|---|---|---|---|
| `not-implemented` | 这道门还没写 | 实现进度 | 内部迭代 F2；交付 F1（见 3.2） |
| `needs-threshold` | 判据可执行，但缺需要的数值（如 LUFS 目标） | 阈值未裁决（14.4） | 同上；且必须在报告里指出缺哪个数值 |
| `needs-evidence` | 判据可执行，但输入是 S 类且没有 B 类复核 | 3.4 的 S 类规则 | F2（3.2 第三种情况）；不得 `qualified`，但 G31(5) 允许 `--force` 留痕放行 |

三者的共同点：**都不得计为 `pass`**。v0.1 只有 `not-implemented`，实现者遇到「阈值未定」只能滥用 `warn` 或 `pass`；这是 14.4 第 3 项在实现期必然踩的坑。

### 7.3 失败信息格式规范

固定模板：

```
[<gateId>/<ruleId>] object=<kind>:<id> field=<path> current=<v> limit=<v> remediation=<action> evidence=<ref>
```

要求：

| 要素 | 要求 | 反例 |
|---|---|---|
| `object` | 能唯一定位到对象；组件必须带 `id@version`；帧必须带帧区间 | `object=component`（缺 id） |
| `field` | 指向调用者能改的那个位置 | 指向内部变量名 |
| `current` | 实际观测值，超长要截断并标注 | `current=<object object>` |
| `limit` | 上限或期望值，带单位 | `limit=太多` |
| `remediation` | 一个可执行动作，不是「请检查」 | `remediation=fix the issue` |
| `evidence` | 能复现的证据位置 | 无 |

〔实测〕可参照的正面样例（verify-sdk 四连测的原始输出）：

```
slot "text" current=17 limit=text, maxLength 28; pass text for text
slot "text" current="<missing>" limit=maxLength 28; provide a value for text
slot "children" current=[4 items] limit=maxItems 3; remove 1 item(s) from children
slot "text" current="XXX…(29 chars)" limit=maxLength 28; shorten text to at most 28 characters
```

四条都在 `render()` 之前报出，且都带槽位名、当前值、限值、建议。G2 直接沿用这个格式，只需补 `object` 与 `evidence`。

每道门的 ruleId 命名规则：`<GID>/<大类>-<细分>`。大类是封闭枚举：`SCHEMA`/`SLOT`/`THEME`/`COMP`/`ASSET`/`HOST`/`LINT`/`READY`/`REF`/`SCALE`/`ENV`/`CMD`/`EXIT`/`FRM`/`STALL`/`INT`/`BLK`/`CUT`/`COL`/`AUD`/`REP`/`ATTR`/`REQ`/`PUB`/`DELIVER`。

`evidence` 字段有四种合法形态（各自对应不同门禁，不得混用）：`<file>#<JSON pointer>`（产物类，如 `plan.json#/components/12`）、`<file>:<line>`（源码类，如 `src/hud.ts:41`）、`<file>`（整份日志/报告）、`<file>#L<offset>`（日志偏移）。`remediation` 必须是「动词 + 具体对象 + 目标值」，禁止「请检查」「fix the issue」这类无对象短语。

7.4–7.7 的表格不再逐门给消息示例：v0.1 的 29 个示例与本节模板同构（约 6.7 KB），实现的确定性由「模板 + 五要素 + ruleId 枚举 + evidence 四形态」保证。

### 7.4 渲染前门禁

v0.2 把「渲染前」拆成三段，因为它们的**执行代价与依赖**不同：静态段不起浏览器，构造期只看 argv，探针段要起一次浏览器但不渲帧。v0.1 把三者混在一张表里，导致 G11（要读渲染期实测的 `renderEnv`）与 G8（要判 `fonts.ready`）被放在「渲染前」，判据在执行时不可得。

| 段 | 何时执行 | 门禁 | 代价 | 输入等级 |
|---|---|---|---|---|
| 7.4.A 静态 | 编译产物落盘后，不起浏览器 | G1、G2、G3a、G4、G5、G6、G7、G9、G10 | 毫秒–秒 | B 类或已配 B 类复核的 S 类 |
| 7.4.B 构造期 | 启动 Chrome 前，只看将要发出的 argv 与锁定配置 | G11a（锁定值）、G11c（argv 断言） | 毫秒 | B（配置） |
| 7.4.C 探针 | 起一次浏览器加载页面，不渲帧 | G8（就绪）、G11b（实测后端） | 数秒–数十秒 | X（宿主与 Chrome 的实测回报） |

这解释了 2/L0 的入口分级：`preflight` 只跑 A+B，因此是秒级；`probe` 加跑 C，3D 项目数十秒；`full` 跑全程。v0.1 把 A+B+C 都算进 `preflight` 并承诺「秒级」，在 3D 项目上不成立。

#### 7.4.1 总表

| 门禁 | 判据（可执行） | 裁决 | 责任模块 | 绕过后果 |
|---|---|---|---|---|
| **G1 输入结构** | `Project` 通过 schema 校验；未知字段拒绝；`fps>0`、`width/height` 为偶且 ≥ 320、`durationFrames ≥ 1`；所有时间点已映射为整数帧 | 阻断 | L1 | 后续所有帧号推演建立在非整数 fps 上，切点与复渲全部不可比 |
| **G2 槽位** | 每个 `inputs[]`：类型匹配、必填存在、`maxItems`、`maxLength`、`range`、`enum`；递归到所有子组件 | 阻断 | L4（判据与裁决）；L1 只产 schema 与归一化结果 | 溢出被静默截断 → 成片少内容且无人知晓 |
| **G3a 主题（静态）** | 全部 semantic token 可解析；无循环引用；`themeOverrides` 不含新 token；组件 `consumes` 全部存在；`LINT-THEME-001..006` 无未登记命中。**期望值由 L4 从主题包 + overrides 独立重算，不读 `BuildArtifact.themeResolved`** | 阻断 | L4（重算）+ L3（注入） | 组件拿到 undefined → 各处 fallback 各显神通 → 风格分裂，且出片后才被发现 |
| **G4 组件契约** | manifest schema 合法；`manifestVersion` 兼容；`granularity` 允许的嵌套关系（含 `atom` 叶子）；深度 ≤ 4；子区间落在父区间内；`maxInstancesPerProject` 未超；**`modality × renderMode` 冲突**（`no-3d` 引用 `three` 组件 → `G4/COMP-MODE`，F3）；**归因表完备**（区间覆盖全部帧、无空档、活跃集合 ⊆ `components`） | 阻断 | L3 产计划 + L4 判（归因表从 `components[]` 重算） | 帧归属歧义 → 归因错位 → 校验报告指出错的组件 |
| **G5 资产** | 每个引用资产存在；`sha256` 与落盘内容一致；`bytes` 一致；`required` 资产不可缺；有资产必须有 `license` 且字段可解析 | 阻断 | L8 | 资产被悄悄替换 → 出片与声明的画面不符，且复现不可追 |
| **G6 宿主结构** | 见 7.4.2（六条子判据） | 阻断 | L3 生成 + L4 复扫 | 静默少帧 / 45 秒超时 / 时间线不被识别 |
| **G7 lint** | 无条件跑 `hyperframes lint`，要求 0 error；warning 按**封闭白名单**分类（白名单外的 warning 默认阻断）；白名单是枚举而不是模式匹配 | 阻断 | L4 自行运行 lint 并裁决（不消费 L3 的 findings；L3 可产提示，但不得作为 G7 证据） | 〔实测〕lint error 默认不阻断，五个构建全部打印 `1 error(s)` 仍继续渲染 |
| **G8 资源就绪** | `document.fonts.ready` 与全部 `window.__ready` 在超时内 resolve；图片 `naturalWidth>0`；模型/纹理加载完成；无 pending 请求 | 阻断 | L5 | 〔实测〕未就绪即截图 → 文字回落字体、模型缺面，而 exit 仍是 0 |
| **G9 引用与声明一致性（静态）** | 三重判据：(a) 从落盘 HTML/CSS/JS **独立扫出**所有 URL 与 `<script>/<link>/<img>` 引用，不读 `injectedResources`；(b) 全部为本地相对路径或已登记 CDN，无 `http://`，无越出项目根的绝对路径；(c) **声明↔引用一致**：实际引用集合 ⊆ 被引用组件的 `assets[]` 声明集合，且 `required:true` 的资产必须被引用 | 阻断 | L3 + L4 | 外网资源超时/被替换 → 不可复现且随时挂 |
| **G10 规模与预算** | `durationFrames × width × height` ≤ 项目上限；磁盘预算 = `帧数 × 单帧上界` ≤ 可用空间，**单帧上界定义为 `width × height × 4 × 1.05`（RGBA 未压缩 + 5% PNG 头开销）**，并在渲完首帧后用实测值替换该上界重判一次；`fps`、分辨率在支持矩阵内；**G22 已退役，默认 1×；显式 `--repro self-compare` 时预算按 2× 计** | 阻断（超预算）/ 告警（接近） | L3 + L5 | tmpfs 爆盘，渲染中途失败且中间帧残留 |
| **G11a 环境锁定（静态）** | Chrome 锁定版本、FFmpeg/HyperFrames 版本与 `RenderPlan.envRequirement` 相容；`workers==1` 在承诺模式；`renderMode` 与组件 `modality` 相容（与 G4/COMP-MODE 同源，此处只做计划层复核） | 阻断 / 降级为对照（显式 `--allow-env-drift`，进 fingerprint） | L4 读配置 | 换了浏览器却仍按「同 Chrome 版本」出复渲结论 → 承诺被偷换 |
| **G11b 实测后端（探针）** | 起一次浏览器后核对：`chromeVersion` == 锁定值；`chromeFlagsBackend[]` **恰好等于**预期集合（`--use-gl=angle`、`--use-angle=swiftshader`、`--enable-unsafe-swiftshader`，软件且非 softwareWebGpu 时再加 `--disable-gpu-compositing`）；`captureModeActual` == requested；WebGL context 真能创建（`requiresWebGL` 时；**`requiresThree` 的工程要求 WebGL2**，three 0.187 不回落 WebGL1）；`browserPathVar` 记录胜出的环境变量名 | 阻断（承诺模式）/ 对照（`--allow-env-drift`） | L5 采集，L4 裁决 | 依赖宿主自动回退 → 上游已声明该回退弃用，context 创建将改为失败 |
| **G11c 命令构造（构造期，原 G13）** | 读**将要发给宿主 CLI 的 argv**（不是 SDK 自己的参数对象），必须同时含 `--strict`、`--no-best-effort`、`--experimental-fast-capture=false`、`--no-browser-gpu`（承诺模式）；缺一项由构造层抛错，不发命令。`--allow-env-drift` 是 **SDK 侧标志、不属于宿主 argv**：它由 G11a 校验并写入 `RenderPlan.envDrift`，由 G31(3) 断言「为真时不得 qualified」；G11c 只按 `envDrift` 决定是否放行 `--workers N` | 阻断（构造期） | L5 | 〔源码〕`--no-browser-gpu` 是 `PRODUCER_BROWSER_GPU_MODE=software` 的唯一 CLI 触发点，缺它就不会注入 SwiftShader 三项 |

#### 7.4.2 G6 宿主结构：六条子判据（四类静默失败的主拦截）

G6 是整份文档里最不可省的一道门。它做两件事：**编译器生成 + 门禁独立复扫**。

| 子判据 | 判据 | 失败语义 | 对应静默失败 |
|---|---|---|---|
| G6-a | `data-composition-id` 恰好出现 1 次，且值 == `RenderPlan` 的 composition id | 阻断 | 缺组合根标记 → 静默少帧 |
| G6-b | `data-width` / `data-height` / `data-fps` / `data-duration` 存在且与 `RenderPlan` 完全一致 | 阻断 | 声明与实际不符 → 帧数/尺寸错 |
| G6-c | 若 `hasTimeline`：`window.__timelines` 必须是**按 composition id 键控的对象**且键存在；数组形式拒绝 | 阻断 | 〔实测〕`[tl]` 不被识别 → 45 秒超时（49.4s vs 3.6s） |
| G6-d | 若 `!hasTimeline`：根元素必须有 `data-no-timeline` | 阻断 | 缺失 → 等 45 秒超时 |
| G6-e | 每个媒体元素（`audio`/`video`）有唯一 `id`；`id` 不与组件内部 id 冲突 | 阻断 | 〔实测〕缺 id 被 lint 判为媒体静音 |
| G6-f | 项目根存在 `index.html` | 阻断 | 〔实测〕缺失报 No composition found，且触发宿主自身的 favicon 404 |

**独立复扫的理由**〔设计决定〕：`structureFacts` 是编译器自报的。如果编译器有 bug 把 count 算成 1，G6 读自报值就会通过。所以 G6 必须再从落盘 HTML 重新解析一遍（不复用编译器的中间对象），两个结果不一致时判 `HOST-MISMATCH` 并阻断。这是 3.4 那张盲区表里第一条的具体落地。

### 7.5 渲染中门禁（G3b、G12、G14、G15；原 G16 已并入 G4）

| 门禁 | 判据（可执行） | 裁决 | 责任模块 | 绕过后果 |
|---|---|---|---|---|
| **G12 退出与日志** | 退出码 == 0；日志中无 `sub_timeline_readiness_timeout`、`No composition found`、`Failed to load`、**`falling back to screenshot mode`**；`GPU stall due to ReadPixels` 与 `PCFSoftShadowMap deprecated` 在封闭白名单内只告警，**白名单外的新模式默认阻断**。45 秒超时只记不重复报（归属 G15） | 阻断 | L5 | 把失败当成功，后续门禁对着空目录跑 |
| **G3b 主题越权读取（渲染中）** | 运行期对 `resolvedTheme` 的读取必须命中 `themeTokens.consumes`；越权读取逐次计数，非 0 即失败 | 阻断 | L5 记录，L4 裁决 | 组件偷读主题里别的颜色 → 跨主题一致性失效，且静态扫描看不到 |
| ~~**G13 命令构造断言**~~ | **v0.2 并入 G11c**（同一物理现象、同一 remediation、同一独立性来源，按 7.9 判据属重复） | — | 见 G11c | 〔实测〕best-effort 默认开启，会用 warning 换出片；少这个开关等于允许降质 |
| **G14 帧数与尺寸** | PNG 数量 == `durationFrames`；每帧尺寸 == 声明；文件名 `frame_%06d` 连续无缺号；**抽样集合固定为：首帧、末帧、每个切点帧、随机 2 帧**，各 seek 重放两次 hash 相同（`drawAt` 幂等）；文件 mtime 单调不减（供 G15 使用） | 阻断 | L5 + L4 | 〔实测〕exit 0 而帧数不足；帧数不足时后续所有帧区间归因全部错位 |
| **G15 超时与静默失败** | 用 `timingObserved`（L4 从帧文件 mtime 独立重算的相邻间隔，**B 类**）判：无输出间隔 ≤ 阈值；总时长 ≤ 上限；超时即 kill 并判失败。L5 自报的 `timingReported` 只作对照，不作为判据 | 阻断 | L5 | 把 45 秒等待当正常耗时，或者等到 CI 超时才失败 |
| ~~**G16 归因表落盘**~~ | **v0.2 并入 G4**（判据全部基于 `RenderPlan.components` 的区间，属静态段可判；放在渲染中会让整片渲完才发现计划错误） | — | 见 G4 | 失败帧无法归因到组件 → 校验报告只能报「第 120 帧黑」 |

### 7.6 渲染后门禁（G17–G23；G22/G24 已退役，编号保留）

| 门禁 | 判据（可执行） | 裁决 | 责任模块 | 绕过后果 |
|---|---|---|---|---|
| **G17 完整性** | `ffprobe` 的时长、分辨率、fps、帧数、流数量、codec、`pix_fmt`、色彩原色 全部与 `RenderPlan.encodeSpec` 一致（v0.1 把「色彩原色」写成与 RenderPlan 一致，但 RenderPlan 当时没有这个字段；v0.2 补 `encodeSpec` 后判据才可执行） | 阻断 | L6 产，L4 裁决 | 〔实测〕CLI exit 0 不等于内容正确；规格漂移会让下游反复重编 |
| **G18 死帧与黑场** | 流式逐帧 hash：连续相同帧数 ≤ 该区间活跃组件的 `maxStillFrames` **聚合值（取区间内活跃组件的最小值**——任一组件都不能容忍超过自己的上限）；连续亮度 < 阈值帧数 ≤ 黑场上限；**只有列在 `expectedBlack[]` 里的纯黑区间才豁免，未声明的连续纯黑帧直接阻断**（这是「稳定地黑」的唯一硬拦截） | 阻断（超声明）/ 告警（接近） | L7 产，L4 裁决 | 〔实测〕后 120 帧全黑仍 exit 0。**这是 G22 拦不住的那类错误**（两次渲染一致地黑） |
| **G19 切点** | 判据定量化：帧差 `d(i) = mean(abs(p_i - p_{i-1})) / 255`；候选切点 = `d(i) ≥ 0.15`（可在项目 `thresholds` 覆盖）且是窗口 `[i-3, i+3]` 内的局部极大；dissolve 记为起止两点，`kind: dissolve` 允许两点间连续 `d > 0.02`；与 `cuts[]` 比较，缺失/多余/错位 > 容差（默认 0 帧）均失败 | 阻断（错位超容差）/ 告警（容差内） | L7 | 编排与成片不一致，且这是「编排声明过但仍然错」的唯一检测点 |
| **G20 主题色** | 在 `acceptance.colorDeviation.sampleRegions` 采样，按每个区域的 `expect.kind` 判据族比对（`solid`/`ramp`/`palette`/`effect`/`notJudged`，见 6.3）；期望值由 L4 从主题包独立重算；**未声明 `expect` 的区域不得静默放过，必须显式 `notJudged` 并记进 fingerprint** | 阻断 | L7 | 需求 5 只剩声明没有兑现；6.4 层二漏掉的颜色在这里被抓住 |
| **G21 音频** | 对**最终 mux 后的文件**解码：LUFS 与 true peak 是两个独立约束；静音段不得出现在有声区域；采样率/声道/时长与声明一致。**目标值未裁决时状态为 `needs-threshold`，不得给 `pass`**（14.4 第 3 项） | 阻断 / `needs-threshold` | L6 产测量，L4 裁决 | 〔实测〕底座 `data-volume=0.8` 无法保证目标；不复测就拿 loudnorm 的估计值当结果 |
| **G22 复渲一致**（**已退役 2026-12-08**：逐位复现不再是交付判据；判据与代码保留为退役能力，见 14.4 D8） | 同一 `RenderPlan` 至少有两份四条件相同的产物时，PNG 序列逐帧 SHA-256 必须全等。**默认由本次渲染自比对产生第二份**（`full` 入口渲两次）；已有登记 baseline 时可省第二次，但 baseline 必须是四条件相同的产物。**隔离级别固定为新 browser 实例**（不是同实例重渲，也不是新 node 进程——前者测不出 context 累积，后者混入进程级差异）。四条件不完全相同时**禁止下结论**，只能作对照 | 阻断（承诺内）/ 标注为对照（承诺外） | L7 | 承诺被扩大解释（拿跨机器或 GPU 对照结论判不合格），或反向：真不一致被当噪声放过 |
| **G23 acceptance 归因** | 把 G18–G21 的每个失败映射到 `componentId + 帧区间 + 声明值 + 观测值`；无法归因的失败必须标为 `project-level` 并说明是编排空隙 | 阻断（产物不合格）/ 阻断（归因缺失） | L7 | 报告只报「黑了」而不报「谁的声明没兑现」，需求 7 的组件粒度归因作废 |
| **G24 运行期请求白名单**（**已退役 2026-12-08**：客户端本就可加载任意外网素材，该检查不再是交付判据；`--access-log`/`--strict-isolation` 入口保留但不参与裁决） | 渲染期实际请求集合 ⊆ 被引用组件声明的资产 + 宿主自身白名单；额外请求即违规 | 告警（v0.1 现状）/ 阻断（v1 目标） | L5 采集，L4 裁决 | 组件偷偷拉外网资源 → 不可复现、可能挂、许可不明 |

### 7.7 发布门禁（G25–G31）

| 门禁 | 判据（可执行） | 裁决 | 责任模块 | 绕过后果 |
|---|---|---|---|---|
| **G25 组件入库** | manifest 全字段合法且**每个字段至少有一个消费方**（门禁/校验器/fingerprint 三类之一，见 5.3）；`acceptance` 能被同一 Validator 消费；跨 ≥2 主题 + ≥2 题材的 contract test 通过；索引项 == manifest 摘要；**「为适配新题材改框架源码次数」的计数方法**（2026-12-08 第二次修正）：取**本地 main 的 HEAD** 为基准（main 只在验收合并时前进，即「上一个已验收状态」；开发阶段不打版本基线标签，标签只在真正发布时出现且不参与判据），统计 `git diff --name-only <main HEAD>` 并上 `git ls-files --others --exclude-standard`（忽略 `.gitignore` 命中路径）中触及 `packages/**` 的文件数，必须为 0；main 不可用 → needs-evidence（不把「算不出来」当 0）；分支上已提交的改动同样计入，判据不会因为「工作树干净」而空转 | 阻断 | L4 | 契约退化成元数据堆，门禁误以为「有声明就有保证」 |
| **G26 许可准入**（**已退役 2026-12-08**：资产不需要许可信息；编号与代码保留为退役能力，许可字段改由 registry 索引摘要 `licenseSummary.sources/kinds/redistributable` 消费） | 每个资产有 `source` + 许可标识 + `redistributable`；整体许可清单可生成；`redistributable=false` 的资产不得进入发布包 | 阻断 | L8 + L4 | 需求 6 硬要求落空；分发后无法追溯来源 |
| **G27 依赖与版本** | lockfile 变更必须附回归报告：240 帧顺序复渲 + 独立 seek + 规格核验 + Validator 全套；新增依赖需记录包名/版本/许可字符串 | 阻断 | L5 + L4 | 〔实测〕0.x 版本 CLI 开关会在小版本间变化（`--experimental-fast-capture` 即例） |
| **G28 Chrome 升级回归** | **触发条件是「修改锁定版本」这件事**，不是每次渲染：要改锁定值，必须在候选版本上重跑全套回归，且 G11b 在候选版本上通过（含 context 真能创建） | 阻断（阻断的是改锁定值） | L5 + L4 | 〔未验证·文档自述〕Chromium 已声明自动回退到 SwiftShader 的 WebGL 正在弃用，context 创建将改为失败。不锁版本就等于把 3D 可复现押在别人的默认值上 |
| **G29 主题不写死审计** | 全组件库扫 `LINT-THEME-001..006`，0 未登记命中；`ctx.raw` 调用为 0，非 0 时必须有三要素 waiver（登记主体 / 审批方 / 到期版本）；`themeOverrides` 只记录比值与 digest，**不设阈值、不阻断**（v0.2 撤掉「30% 告警」，理由见 6.5） | 阻断（前两项）/ 记录（第三项） | L4 | 需求 5 在库尺度失效，多个组件拼起来风格不统一 |
| **G30 契约破坏** | `manifestVersion`/`planVersion`/`sdkVersion` 的破坏性变更必须升版本并提供迁移说明；旧版本产物必须被拒绝或显式迁移 | 阻断 | L3 + L4 | 组件库与编译器版本漂移，静默错渲染 |
| **G31 交付一致性与留痕** | 读 `RenderPlan.gates`、`fingerprint.gatesExecuted[]`、`forcedGates[]`、`envDriftAllowed`、`waivers[]`、`status`，断言五件事：(1) `gatesExecuted ⊇ RenderPlan.gates`；(2) 每个 `forcedGates` 有 reason + operator；(3) `envDriftAllowed` 为真时 `status` 不得为 `qualified`；(4) 每个 waiver 有三要素且未过期；(5) `status == qualified` 时不存在 `not-implemented`/`needs-threshold`/`needs-evidence` 项。**第 (5) 项分两档**：`not-implemented`/`needs-threshold` 一律阻断；`needs-evidence` 阻断但允许 `--force G31 --reason` 留痕放行，理由是它的成因是架构的实现排期（12.2）而非本项目缺陷——若一并封死，团队会整体转用 `render` 入口（产物 `unvalidated`，比 `needs-evidence` 更弱） | 阻断（`needs-evidence` 可 `--force` 留痕） | L4 | v0.1 把「防跳门」交给 G25（组件入库门禁），但 G25 判据里没有这一条且语义不匹配；跳门/静默降级/未验证交付没有任何门禁在读 fingerprint 断言 |

### 7.8 宿主四类已知静默失败 → 拦截映射（硬要求）

四类都是**实测**过的（TECH_STACK 3.5、base-lab-hyperframes 第 4 节、verify-output 第 5 节）。每类必须有**主拦 + 兜底**两道，且两者的**独立性来源必须不同**（见 7.9 第四条件）。v0.1 的表有一处自欺：第 1 类的兜底列填了 G22，而同一行的理由、7.9、7.11 三处都证明 G22 必然放过它。v0.2 改成从判据反查的机械表，并显式标出「在这个类别上结构上拦不住的门」。

| # | 已知静默失败 | 实测证据 | 主拦 | 真兜底（独立性来源不同） | 在这个类别上结构上拦不住的门（必须写明） |
|---|---|---|---|---|---|
| 1 | **exit 0 但后段全黑** | 〔实测〕某版 CSS 显隐动画与 clip 冲突，后 120 帧纯黑，CLI 仍 exit 0 | **G18**：未在 `expectedBlack` 声明的连续纯黑帧直接阻断 | **G20**：采样区域落进黑色区间时必然偏离 `expect.kind` → 阻断（内容侧、独立于帧 hash） | **G22 拦不住**（两次一样地黑仍全等；G22 已退役）；G14 拦不住（帧数够）；G19 拦不住（切点已声明则不报） |
| 2 | **缺组合根标记 → 静默少帧且 exit 0** | 〔实测〕缺 `data-composition-id="root"` 时少渲帧，exit 0 | **G6-a**：从落盘 HTML 独立复扫结构标记 | **G14**：输出侧数 PNG 数量（不依赖编译器自报） | G19（少帧不改变切点数）；G18（少帧未必全黑） |
| 3 | **缺 `data-no-timeline` → 45 秒超时** | 〔实测〕首版漏标，单次渲染等 45 秒 | **G6-d**：静态标记断言 | **G15**：`timingObserved` 的 mtime 间隔（时间维度）+ G12 的日志模式（X 类） | G14（帧数够）；G18（卡住时无帧可判） |
| 4 | **lint error 默认不阻断** | 〔实测〕五个构建全部打印 `Lint: 1 error(s)` 仍继续渲染 | **G7**：L4 自行运行 lint 判 0 error | **G6-e**：媒体元素唯一 id 的独立结构复扫（不依赖宿主 lint 实现） | **G11c 不是兜底**：它只保证命令带 `--strict`，lint 假阴性时什么都不做（v0.1 在此处派错了人） |

补充说明：第 1 类的「后 120 帧全黑」在最终修正版里被消掉（移除自定义隐藏动画，改由 `data-start`/`data-duration` 控制），但**这条失败模式本身没有被宿主修掉**，只是这一个用例被回避了。所以门禁必须长期保留。

第 1 类的真兜底从 G22 换成 G20 之后，有一个前提必须写明：**G20 只能兜住「落在已声明 `sampleRegions` 里的黑」**。如果黑场发生在没有采样区域的位置，G20 也看不见——这一残留风险登记在 7.12，缓解是「每个 shot 至少声明一个覆盖主体区域的 `sampleRegions`」。

### 7.9 门禁不可替代性矩阵

7.11 规定「新门禁必须附带它拦住了哪道旧门拦不住的失败，否则就是重复门禁，应合并」。据此，本矩阵必须覆盖全部门禁——v0.1 只列了 12 道，有 15 道欠论证。

**重复判据（四条同时成立才算重复）**：

1. 读同一份产物字段；
2. 判同一个物理现象；
3. 失败时给同一个 remediation；
4. **独立性来源相同**（第 4 条是 v0.2 新增，缺了它会把所有「主拦 + 兜底」都判成重复）。

v0.2 按此合并了两对、新增了一道，现行 29 道：

| 门禁 | 独有拦截的失败 | 与其他门的关系 | 独立性来源 |
|---|---|---|---|
| G1 输入结构 | 非整数 fps、奇宽高、未知字段 | 唯一在 S1 拒 schema 的门 | B（调用者输入） |
| G2 槽位 | 溢出/类型错但画面「看起来正常」 | 唯一在渲染前否掉输入错误的门 | B（调用者输入） |
| G3a 主题静态 | token 不可解析、越权声明、字面量 | 与 G29 分工：G3a 按项目判，G29 按组件库判 | B（L4 从主题包重算） |
| G3b 主题越权读取 | 运行期读未声明 token | 静态扫描看不到；与 G20 分工：G3b 判「读」，G20 判「画」 | X（运行期记录） |
| G4 组件契约 | 嵌套超深、区间越界、`modality×renderMode` 冲突、归因空洞 | **吸收原 G16** | B（从 `components[]` 重算归因） |
| G5 资产 | 资产被悄悄替换 | 与 G9 分工：G5 判内容 hash，G9 判引用集合 | B（重算 sha256） |
| G6 宿主结构 | 结构性标记缺失（宿主不报错） | G14 只能看数量，G6 看原因 | B（落盘 HTML 复扫） |
| G7 lint | 宿主 lint 已知错误 | G6-e 是其中一条规则的独立复扫——**兜底，不是重复** | X（lint 工具 + 版本） |
| G8 资源就绪 | 未就绪即截图（字体回落、模型缺面） | 唯一判「页面真的准备好了」的门 | X（宿主就绪信号） |
| G9 引用与声明一致 | 未声明资源被引用；声明了却没引用 | 与 G24 分工：G9 静态集合，G24 运行期请求 | B（落盘文件扫 URL） |
| G10 规模与预算 | tmpfs 爆盘、中途失败 | 唯一在渲前算磁盘与帧预算的门 | B（配置 + stat） |
| G11a 环境锁定 | 版本/worker/模式漂移 | 与 G11b 分工：a 看配置，b 看实测 | B（锁定配置） |
| G11b 实测后端 | 参数被宿主忽略、自动回退、captureMode 变了 | 与 G11c 分工：c 保证发了，b 保证生效 | X（probe 回报） |
| G11c 命令构造 | 漏 `--no-browser-gpu` → 不注入 SwiftShader | **吸收原 G13** | B（argv） |
| G12 退出与日志 | 失败当成功；静默回退到 screenshot 模式 | 45s 归属 G15，不重复报 | X（日志 + 退出码） |
| G14 帧数、尺寸、幂等 | 帧数不足、缺号、`drawAt` 不幂等 | 从输出侧兜底 G6，但不能归因 | B（数文件 + 重放） |
| G15 超时与 stall | 静默卡住 | G12 看退出码（卡住时可能仍是 0） | B（帧文件 mtime） |
| G17 完整性 | 规格漂移 | G21 只看音频 | X（ffprobe + 版本） |
| G18 死帧与黑场 | 稳定地黑 | **G22 结构上必须放过它**（两次一致） | B（帧 hash + 亮度） |
| G19 切点 | 编排声明过但仍错 | 视觉上「有内容」，G18 不报 | B（帧差） |
| G20 色彩 | 静态扫描漏掉的计算型偏色 | 6.3 层二的兜底；同时是 7.8 第 1 类的真兜底 | B（独立重算期望色） |
| G21 音频 | 响度/真峰值未达目标 | G17 只看流存在，不看响度 | X（解码复测） |
| G22 复渲 | 非确定性 | 唯一证「同输入同输出」的门；**不判内容** | B（逐帧 hash） |
| G23 归因 | 有失败但不知道谁的错 | 不判合格，只判「报告可用」 | B（重算的归因表） |
| G24 请求白名单 | 运行时偷偷拉资源 | G9 只看静态引用 | X（服务器访问日志） |
| G25 组件入库 | 契约退化成元数据堆；只适配一部片 | 唯一在「入库」时点判的门 | B（schema + contract test） |
| G26 许可准入 | 分发侵权 | G5 判内容完整，不判许可 | B（清单可生成性） |
| G27 依赖与版本 | 小版本换开关 | 与 G28 分工：G27 判「附了回归」，G28 判「回归里的物理探针通过」 | B（lockfile diff） |
| G28 Chrome 升级回归 | 升级到某版本后 3D 直接不可用 | 与 G11b **不是重复**：G11b 判「本次渲染的后端是否等于锁定值且 context 可创建」，G28 判「是否允许把锁定值改成新版本」（流程门禁，触发条件不同）。v0.2 删去 v0.1 的「G28 是唯一拦截」措辞——每次渲染的真正拦截是 G11b | X（候选版本上的回归 + 探针） |
| G29 主题不写死审计 | 库尺度风格分裂 | G3a 按项目，G29 按库 | B（重跑 LINT-THEME-*） |
| G30 契约破坏 | 版本漂移静默错渲染 | 与 G31 分工：G30 判版本号，G31 判门清单 | B（schema 版本比对） |
| G31 交付留痕 | 跳门、静默降级、未验证交付 | **无替代**：没有门禁读 fingerprint 做此断言 | B（fingerprint） |

**关于 G18 与 G22 的表述修正**：v0.1 写「必须在语义上互相排斥地设计」，这个说法会让人以为必须二选一。正确的表述是**正交且有序**——G22 是前置条件（同输入是否同输出），G18 是内容判据（输出是否合规）。执行顺序上 G22 先跑；G22 判差时 G18 的结论没有意义（同一输入都画不出同一画面，谈内容合规是空话）。若为了省事把「复渲一致」当作质量合格，就会得出「稳定地黑是合格」的荒谬结论——这是 G22 **不能替代** G18 的理由，不是两者互斥的理由。7.12 保留这个用例作为独立验收。

### 7.10 绕过语义与留痕

| 绕过方式 | 是否允许 | 机制 | 后果 |
|---|---|---|---|
| 调低阈值 | 允许 | 项目配置 `thresholds` | 不影响阻断语义；阈值写入 fingerprint，复现时阈值变了会被识别 |
| 把 block 改 warn | **不允许**（配置层） | 只能 `--force <gateId> --reason "<text>"` | 产物 `status: unverified`，fingerprint 记 `forcedGates[]` 与理由，publish 门禁拒绝 |
| 跳过某道门 | 不允许 | `RenderPlan.gates` 与实际执行清单必须一致，**G31 校验**（v0.1 误写为 G25，而 G25 是组件入库门禁且判据无此条） | 报告与实际不符 → 视为门禁失效 |
| 环境漂移（`--allow-env-drift`） | 允许但降级 | 显式传参；`envDriftAllowed: true` 进 fingerprint；`status` 强制为 `unverified`（G31 断言） | 漂移后的产物只能进 C3 对照，不能判合格 |
| 手写 HTML 绕过编译器 | 目标上不支持 | 输送进渲染的入口只接受 `BuildArtifact` | 若强行注入，G6 独立复扫 + G14 仍生效 |
| 自定义 Validator 规则 | 允许 | 命名空间 `VAL-CUSTOM-*` | 不能覆盖内置规则 id |

〔设计决定〕`--force` 的存在是必要之恶：真实项目会遇到「平台侧已经确认可接受的偏离」。让它留痕，比禁止它然后被绕过要好。判据是「绕过必须进入 fingerprint」——只要进去了，验收方就能看见。

v0.2 补一类此前缺失的绕过方式：**waiver（例外登记）**。6.3 的 `LINT-THEME-001` 写着「可登记例外，登记后转告警，见 7.6」，而 7.6 里根本没有这个机制，且它与 7.1「block → warn 不可配」直接冲突。现在统一为：

| 项 | 要求 |
|---|---|
| 登记主体 | 组件作者（必填） |
| 审批方 | 主题维护者 / 项目 owner（必填，不得为同一人） |
| 落点 | `waivers[]` 进 fingerprint，含 `ruleId`、`objectId`、`reason`、`approvedBy`、`expiresAt` |
| 到期 | 必须写到期版本或日期；过期即恢复阻断 |
| 与 `--force` 的关系 | `--force` 是单次运行的临时放行；waiver 是跨运行的有期豁免。两者都进 `forcedGates[]`/防守区，G31 均校验 |

「三要素缺一即阻断」是这条的判据；v0.1 的「或登记理由」等于没有审批方，是自证。

### 7.11 门禁自身的验证（谁能验证门禁）

| 要求 | 内容 |
|---|---|
| 每道门必须有故障 fixture | `fixtures/gates/<gateId>/` 下放「必须失败」的输入；fixture 必须真的经过待验行为，不允许 mock 掉门禁本身 |
| 每道门必须有反向用例 | 同类合法输入必须通过；只测失败不测通过，会把门禁写成「什么都拦」 |
| 门禁改动必须跑门禁自测 | 门禁是元层，改错会让所有项目一起错 |
| 注入回归优先于单元测试 | 〔实测〕上游校验器原型是靠「注入 4 类错误都报出」判通过的，不是靠断言函数返回值 |
| 新门禁必须附带「它拦住了哪道旧门拦不住的失败」 | 否则就是重复门禁，应合并（对应 7.9 矩阵与四条件判据） |
| 独立性来源必须写明 | 两道门读同一事实但来源不同（如 G6-e 自研复扫 vs G7 第三方 lint）不是重复，是主拦 + 兜底；来源相同才是重复 |
| X 类判据必须有正向 fixture | 形如「日志中无 X」的否定断言，必须有一条 fixture 证明锁定版本仍会发出 X；否则宿主换措辞后该门静默变成 no-op |
| D 类判据必须有豁免通道 fixture | 阈值/基线类判据必须测「合法值不误伤」与「未声明值必失败」两侧 |

四类静默失败的 fixture 必须写成「期望矩阵」而不是「期望通过」——每格都要有明确预期，包括**预期它拦不住**的格子（这是 7.8 那张表能被验证的前提）：

| fixture | 构造 | 必须失败的门 | 必须通过的门（证明只有内容门能抓） |
|---|---|---|---|
| `fx-silent-black` | 后段 CSS 显隐制造纯黑，CLI 仍 exit 0 | G18、G20 | G14（帧数够）、G19（切点已声明）、G22（复渲一致） |
| `fx-no-root` | 去掉 `data-composition-id` | G6-a、G14 | — |
| `fx-no-notimeline` | 无 GSAP 且不写 `data-no-timeline` | G6-d、G15 | G14（没渲出帧时以 G15 为准） |
| `fx-lint-error` | `<audio>` 缺 id | G7、G6-e | G18（媒体静音不影响画面） |

〔已实现 2026-12-08〕四类 fixture 的端到端拦截已跑通（死帧/黑场/颜色走 SIL 夹具，切点走 `fx-cut-missing` 的 CLI 注入），退出码统一为 10（§3.1 表无 1）。原「都还没有跑过」的待验证已关闭。上游明确记录：lint error + `--strict` 真实阻断已测（exit 1）；缺 root 少帧、缺 no-timeline 45s 超时的真实坏合成端到端复现未做。它们必须进实现期第一批验收。

### 7.12 已知盲区（写出来比藏着好）

| 盲区 | 现状 | 影响 | 缓解 |
|---|---|---|---|
| 门禁读的是自报结构 | v0.2 起有解法：3.4 的 B/S/X/D 分级 + 「S 类无 B 类复核不得 `pass`」。G6/G9/G3/G7/G4 已给出具体复核方式 | 其余 S 类输入（如有新增字段）未标注等级时，门禁仍可能照抄自述 | 新字段入库必须同时标等级（G25）；未标注按 S 处理并禁止 `pass` |
| 组件 module 源码摘要 | v0.1 无 `moduleDigest`，改源码不升 version 时 fingerprint 判「组件相同」 | G22 的「同输入」前提失效 | v0.2 加 `moduleDigest`（对打包产物取 hash，L4 从 bundle 重算）；实现前该盲区保持开启 |
| 内容正确性只能靠 Validator 的有限规则 | 死帧/黑场/切点/色域/响度之外看不出「丑」 | 需求 1.3 明确「不做一键生成」，审美不由系统判 | 不属于本架构范围，需在文档明确划出 |
| G20 只看得见已声明采样区域 | 未声明 `sampleRegions` 的区域不判 | 黑场/偏色若发生在无采样区，G20 也看不见（7.8 第 1 类兜底的残留） | 每个 shot 至少声明一个覆盖主体区域的 `sampleRegions`；G25 检查覆盖率 |
| 自动切点与色域采样从未在真实渲染帧上跑过 | 〔待验证〕校验器原型只吃受控 JSON；v0.2 已给出阈值初值（`d(i) ≥ 0.15`、容差 0 帧） | G19/G20 的判据在实际帧上可能误报 | 实现期用已知切点的成片做标定，并据实测调整初值 |
| 运行期请求白名单未实现 | G24 为告警 | 组件可偷拉资源 | 5.5 层三 + 12.2 登记 |
| `ctx.raw` 逃生口 | 依赖运行期计数 + waiver 三要素 | 可被间接使用 | G29 要求 0 或三要素 waiver |
| 存活的 DOM 状态跨帧累积 | 未设计检测 | 同帧重放可能不同 | G14 抽样集合扩到切点帧与首末帧 + G22 新实例重渲 |
| `timingObserved` 依赖文件系统 mtime | ext4 为 ns 级；部分容器/网络挂载为 1s 粒度 | G15 的 stall 判据在粗粒度文件系统上失效 | 实现期实测一次；不可用时退回「日志行时间戳」（X 类 + 正向 fixture） |
| 3D 场景的主题约束只到参数层 | 素材自带材质/贴图不在 token 内 | 换主题时 3D 素材外观不随之改变 | 6.1 的 `light/camera/post` token + `expect.kind: effect`；素材内容本身不判，登记为范围外 |

## 8. 可复现口径

### 8.1 承诺边界就是四个条件

需求 7 已定：**同机 + 同 Chrome 版本 + 同光栅后端 + 单 worker** 下，无损 PNG 序列逐位一致。本文不改这条，只做一件事：**把它变成机器可执行的判据**。

| 条件 | 如何判定 | 本机观察值 | 谁断言 |
|---|---|---|---|
| 同机 | `machineId` = hash(hostname + CPU model + kernel 版本 + **字体集 digest**) | — | G22（按 `machineId` 相等判，不按「是不是我这台机」判） |
| 同 Chrome 版本 | `chromeVersion` 完全相等 | 158.0.8127.88（捕获浏览器） | G11a、G11b（G22 已退役） |
| 同光栅后端 | `rasterBackend` 相等，且 `chromeFlagsBackend[]` **完全相等**（只比后端决定子集；`hostDerivedFlags[]` 只记录不比较） | `chrome-swiftshader` | G11b、G22 |
| 单 worker | `workers == 1` | 1 | G11a、G11c、G22 |

**为什么把字体集单独列出来**〔设计决定〕：需求说「同机」，但同一台机器装/删/升级字体会改变文字栅格化结果，而像素确实变了。「同机」如果只按主机名判，就会出现「条件是满足的、像素却不一致」的矛盾。所以架构在四条件之内**追加可观测的记录项**（机器标识含字体集 digest），把「同机」这个词判定化。

**v0.2 修正一处措辞错误**：v0.1 说这「不扩大也不收紧承诺」——这是错的。把字体集纳入 `machineId` 会让原本满足「同机」的两次渲染被判为不同条件，**这是收紧判定，不是中性化**。准确的说法是：四条件的**语义不变**（同机/同 Chrome/同后端/单 worker），但「同机」的**判定方式**从「主机名」收紧为「主机名 + CPU + kernel + 字体集」。这个收紧是必要的，因为不收紧就会出现「条件满足却不一致」的自相矛盾；但它必须被写出来，否则读者会以为承诺没变。

两个直接后果，必须写清：

1. **容器与 CI 天然「不同机」**：hostname 每次不同，`machineId` 就不同，G22 只能落 C3 对照。要在 CI 里做 C1 比对，必须固定 hostname 并把字体集打进镜像（或接受 CI 只做 C3）。
2. **ICC / GPU 驱动 / CPU 微码不在 `machineId` 里**。8.6 明确不承诺「色彩管理设置变化后一致」，但若它真的变了，G22 会判 `block` 而不是「条件不成立」——这是**误判路径**。缓解：G22 失败时先做一次环境复述（比对 `fingerprint` 全字段），若除像素外全部相同，再检查 ICC/驱动/微码；三者任一变化则改判为「条件不确定」，状态 `needs-evidence` 而不是 `block`。这条不改变承诺，只避免把环境变量误诊成实现缺陷。

### 8.2 render fingerprint

fingerprint 是承诺边界的载体：**只有 fingerprint 相同的两份产物，才允许进入逐位比较**。

| 字段 | 来源 | 作用 |
|---|---|---|
| `projectDigest` / `planDigest` | 规范化后的 Project / RenderPlan 的 hash | 输入相同 |
| `themeDigest` | `resolvedTheme` 全量映射的 hash（不含主题包注释等无关内容） | 主题相同 |
| `registryDigest` | 被引用组件 `id@version` + 各 manifest digest 的排序 hash | 组件声明相同 |
| `moduleDigest` | 被引用组件的**打包产物** hash（L4 从 `bundle` 重算，B 类） | 组件代码相同（v0.2 新增；没有它，改源码不升 version 时指纹看不出来） |
| `assetDigest` | 被引用资产 sha256 集合的排序 hash | 资产相同 |
| `sdkVersion` / `hostFramesVersion` | 包版本 | 编译器与宿主相同 |
| `machineId` / `fontDigest` | 见 8.1 | 同机 |
| `chromeVersion` / `chromeFlagsBackend[]` / `hostDerivedFlags[]` | 渲染期实测注入 | 同浏览器 + 同后端开关（后者只记录） |
| `rasterBackend` | `chrome-swiftshader` / `chrome-gpu` / `node-skia` | 同光栅后端 |
| `ffmpegVersion` / `ffprobeVersion` | 实测 | 编码与测量工具相同 |
| `workers` / `fps` / `width` / `height` / `durationFrames` / `seed` | RenderPlan | 渲染参数相同 |
| `renderMode` | `standard` / `no-3d` | 见 8.4 |
| `thresholds` | 生效阈值 | 阈值变了就不再是同一比较 |
| `baselineId` / `baselineSource` | 比对基线的 id 与来源（`self-compare` / `registered`） | 让「这两份产物为什么会拿来比」可追溯 |
| `envDriftAllowed` | 是否显式允许环境漂移 | G31 断言：为真时不得 `qualified` |
| `captureModeActual` | 宿主实际使用的捕获模式（`beginframe` / `screenshot`） | 与 G11b/G12 交叉；requested 与实际可能不同（见 8.5） |
| `hostDerivedFlags[]` | 由显存/内存派生的启动参数 | 只记录不比较——它们随宿主可用资源变化，不属于「同光栅后端」 |
| `gatesExecuted[]` / `forcedGates[]` | 实际执行 / 被强制放行的门禁 | 防跳门与留痕 |
| `status` | `qualified` / `unverified` | 能否标合格 |

fingerprint **只允许加字段**，不允许删或改语义〔设计决定〕。理由：它是历史产物的身份；删字段会让旧产物的身份失效，跨版本比较就断代了。

### 8.3 三种比较口径，不许混用

| 口径 | 适用 | 判据 | 能否据此判不合格 |
|---|---|---|---|
| **C1 逐位** | 四条件全同 | 逐帧 SHA-256 序列全等；任一帧不等即失败 | 能 |
| **C2 容差** | 有损编码（MP4）比较 | 解码后按容差比较；容差本身〔待验证〕 | 能（容差确定后） |
| **C3 对照** | 跨机、跨 Chrome、跨后端、多 worker | 只报告差异统计：差异帧数、差异像素、差异通道字节、最大通道差 | **不能** |

**多 worker 对照的可达性**（v0.1 的漏洞）：v0.1 的 G13 硬性要求 `--workers 1` 且没有降级路径，导致 C3 的多 worker 那一格走 SDK 入口永远到不了；而 4.3、8.3、12.3#11 都要跑多 worker。v0.2 把 G13 并入 G11c 后，多 worker 必须显式带 `--allow-env-drift` 才放行，产物自动落 C3、状态 `unverified`。

〔实测〕C3 的典型读数（这一条必须写进文档，否则会被当作「差异=不合格」）：软件光栅 vs GPU，frame 200 有 161,330 差异像素、239,729 差异通道字节、最大通道差 255，全序列 240/240 帧均有差异。这不是缺陷，是**不同后端必然不同**，只能在 C3 口径下作为对照报告。

〔实测〕另一个必须记住的口径陷阱：PNG 与 MP4 解码后逐帧 MD5 相同数为 0/240。H.264 有损，哈希不等价于视觉判定，不得据此说画面不合格。

### 8.4 无 3D 降级档：显式模式，不是自动回退

**决定**〔设计决定〕：`renderMode` 是显式枚举，`standard` 或 `no-3d`，由调用者在 `Project` 里声明。**不做自动降级。**

| 情形 | 行为 | 理由 |
|---|---|---|
| `standard` 且 WebGL context 创建失败 | F3 refuse：报 `G11/ENV-WEBGL-FAIL`，给出两条路 | 不静默改模式 |
| `no-3d` 且项目引用了 `modality: three` 组件 | F3 refuse：`G4/COMP-MODE`，指出哪些组件不支持 | 不静默跳过组件 |
| `no-3d` 且项目全是 dom/pixi | 正常渲染；fingerprint 记 `renderMode: no-3d` | 与 standard 的产物**不是同一部片的两种版本**，是不同的片 |

**为什么拒绝自动降级（失败模式）**：如果自动降级存在，「3D 组件渲染不了」就会变成「片子静默少了 3D 部分，exit 0，交付」。这与 7.8 那四类静默失败是同一类错误，只是发生在我们自己的代码里。自动降级的诱惑在于「让流程跑通」，代价是**交付物与声明不符且无人知晓**。

**代价**：调用者必须在环境探测失败后手动改模式并重渲。缓解：`probe` 入口会起一次浏览器做 G11b（WebGL context 探针 + 实测后端），在渲帧前返回「这台机器能不能 standard」。注意它不是秒级：3D 项目要加载页面并等 `__ready`。

**Node Skia 的定位**〔未验证·文档自述〕：`/tmp/base-lab-native` 实测 240 帧复渲 0 差异，但**没有 3D**。它被登记为 `rasterBackend` 的第三个取值，属于「纯 2D 的确定性备选」，**不在 v1 主路径**。架构只为它留 adapter 接口，不承诺可用性。理由：引入第二套渲染栈意味着两套字体、两套颜色管理、两套组件实现，双栈成本远高于收益，而 v1 的 3D 需求已经把主路径钉在浏览器里。

### 8.5 SwiftShader 启动参数与 Chrome 版本锁定

**v0.2 结论：v0.1 列为 P0 的「透传入口未测」已关闭——不是找到了透传入口，而是确认不需要透传。** 依据是本机 HyperFrames 0.10.17 的 dist 源码（〔源码〕，非实测）。

| 事实 | 源码位置 | 含义 |
|---|---|---|
| 宿主按 `browserGpuMode` 自行构造参数表 | `chunk-CJZDRHX3.js` `buildChromeArgs` / `getBrowserGpuArgs` | 没有「用户传 argv」的入口；参数由宿主决定 |
| `software` 与 `auto` 都返回 `--use-gl=angle`、`--use-angle=swiftshader`、`--enable-unsafe-swiftshader` | `getBrowserGpuArgs` | 8.5 原文的「参数二选一」是错的：宿主实际注入这三项（software 且非 softwareWebGpu 时再加 `--disable-gpu-compositing`） |
| `software` 短路 GPU 探测 | `resolveBrowserGpuMode`：`if (mode === "software") return Promise.resolve(mode)` | 不会因为探测失败而改变模式 |
| `--no-browser-gpu` → `PRODUCER_BROWSER_GPU_MODE=software` | `preview-*.js` | **这是唯一的 CLI 触发点**，所以 G11c 把它升为硬断言 |
| 浏览器路径变量有三个，优先级 `HYPERFRAMES_BROWSER_PATH` > `PRODUCER_HEADLESS_SHELL_PATH` > `PUPPETEER_EXECUTABLE_PATH` | `chunk-ADJTWK3T.js` `BROWSER_PATH_VARS` | 只设最低优先级的那个，锁定的 Chrome 可能被静默替换 → 三条必须同时设或显式清空前两条，且 G11b 记录胜出的变量名 |
| 捕获模式可在运行期从 `beginframe` 回退到 `screenshot` 并换掉参数 | `launchScreenshot` 分支 | 指纹若只记 requested，会出现「指纹相同、实际参数不同」→ G12 加日志模式 + `captureModeActual` 进指纹 |
| 存在 `--force-gpu-mem-available-mb` 与低内存 `--js-flags` | `buildChromeArgs` | 它们随宿主显存/内存变化，不属于「同光栅后端」→ 归 `hostDerivedFlags[]`，只记录不比较 |

三条落地规则：

1. **G11c 硬断言**：承诺模式的 argv 必须含 `--no-browser-gpu`（否则不注入 SwiftShader 三项）、`--strict`、`--no-best-effort`、`--experimental-fast-capture=false`。
2. **G11b 只比后端决定子集**：`chromeFlagsBackend[]` == 预期三项（+ `--disable-gpu-compositing`），**不比 `hostDerivedFlags[]`**。v0.1 说「`chromeFlags` 完全相等」，过严：同机装/删 `nvidia-smi` 或内存变化就会让两份产物被判「承诺外」，C1 静默降级为 C3。
3. **仍未实测的三件事**（不得当成已验证）：① `--enable-unsafe-swiftshader` 下 WebGL context 真能创建（G28 的判据就是这一条）；② `--experimental-fast-capture=false` 是否真的把 `captureMode` 钉死为 screenshot（若否，N6 的回退分支可达）；③ `--force-color-profile=srgb` 是否完全压制系统 ICC（决定 8.6 那条不承诺项是否还成立）。

**为什么不再考虑 patch-package 或自建 launcher**：`browserURL`/`browserWSEndpoint`/`connect` 在 dist 中零命中，宿主只会自己 `launch`，没有「连接已启动浏览器」的能力。所以「自建 launcher 外接」这条路在当前版本不可行；若将来确实需要自定义参数，只剩 patch-package 或换底座，二者都会撞 H3，届时进 14.4 由用户裁决（见 14.4 第 7 项）。

### 8.6 明确不承诺什么

| 不承诺 | 为什么 |
|---|---|
| 跨机一致 | 字体、驱动、CPU 浮点都可能不同 |
| 跨 Chrome 版本一致 | 像素由浏览器决定 |
| 跨光栅后端一致 | 〔实测〕软件 vs GPU 全序列 240/240 帧有差异 |
| 多 worker 一致 | 〔实测〕观察值一致，但分配顺序不在契约内（4.3） |
| MP4 字节级一致 | 有损编码；且编码器版本影响 |
| 字体集变化后一致 | 文字栅格化结果不同 |
| 色彩管理设置变化后一致 | 系统 ICC 配置参与渲染。**〔源码〕宿主启动参数含 `--force-color-profile=srgb`，可能已压制系统 ICC；若经实测确认，本条可收窄为「不承诺跨色彩配置文件的输入素材」** |

### 8.7 失败模式

| 失败模式 | 后果 | 缓解 |
|---|---|---|
| 用 C3 对照读数判「不复现」 | 把正常的后端差异当作缺陷，团队去追一个不存在的 bug | 8.3 强行区分口径；G22 只对 C1 下结论 |
| 忘记锁 worker 数 | 单 worker 与多 worker 混比，结论无意义 | G11c 命令断言 + G22 fingerprint 比对 |
| fingerprint 漏字段 | 两份不同条件的产物被当成同条件比较 | 8.2 只允许加字段 + G22 要求「四条件全部相等」才进 C1 |
| 环境漂移被静默接受 | 承诺被偷换 | G11a 默认 F1；漂移必须显式 `--allow-env-drift`，并要求改口径为 C3；`envDriftAllowed` 进指纹，G31 断言此时不得 `qualified` |

---

## 9. 校验与归因

### 9.1 位置

Validator 在 L7，**在渲染与后处理之后**，只读产物、只出报告、不改任何东西（1.3 硬规则）。它不是门禁：门禁做裁决（pass/block），Validator 做测量（观测值 + 规则判定）。分开的理由：把测量与裁决混在一起，就无法回答「是片子不合格还是门禁太严」。

### 9.2 输入与输出

| | 内容 |
|---|---|
| 输入 | `OutputArtifact`（PNG 序列 与/或 MP4 + 音轨）· `RenderPlan`（含 `frameAttribution`、`cuts[]`、`expectedBlack[]`、`thresholds`）· `ComponentManifestSet`（`acceptance` 声明）· 可选 baseline fingerprint |
| 输出 | `ValidationReport`：`{ status, rules[], summary, toolVersions{}, inputs{}, timing{} }`；每条规则 `{ ruleId, status, objectRef{kind,id,frameRange}, observed, limit, unit, method, evidence }` |
| 不输出 | 修改建议的自动应用、产物修复、重渲指令 |

`objectRef.frameRange` 是强制字段〔设计决定〕：任何画面类失败都必须带帧区间，否则无法归因、无法复现。这也是需求 7「组件粒度归因」的落点。

### 9.3 规则清单

| ruleId | 判据 | 输入 | 归因维度 |
|---|---|---|---|
| `VAL-INT-001..005` | 帧数 / 每帧尺寸 / fps / 时长 / 流与 codec | PNG 目录 + ffprobe | media |
| `VAL-DFR-001` | 连续相同帧 hash 数超声明 | PNG | frame-range + component |
| `VAL-DFR-002` | 全片静止帧占比超阈值 | PNG | project |
| `VAL-BLK-001` | 连续平均亮度 < 阈值帧数超上限 | PNG | frame-range + component |
| `VAL-BLK-002` | 相邻帧亮度骤降超阈值（非声明黑场） | PNG | frame-range |
| `VAL-CUT-001` | 声明切点缺失 | PNG 帧差 | frame + component |
| `VAL-CUT-002` | 检测到未声明切点 | PNG 帧差 | frame + component |
| `VAL-CUT-003` | 切点错位超容差 | PNG 帧差 | frame + component |
| `VAL-COL-001` | 采样区域色偏超 `maxDelta` | PNG + resolvedTheme | component + region |
| `VAL-COL-002` | 采样区域出现主题调色板外颜色占比超限 | PNG + palette | component + region |
| `VAL-AUD-001` | LUFS 偏离目标超容差 | 解码音频 | media |
| `VAL-AUD-002` | true peak 超上限 | 解码音频 | media |
| `VAL-AUD-003` | 有声区域出现静音段 | 解码音频 | media + frame-range |
| `VAL-AUD-004` | 采样率/声道/时长与声明不符 | ffprobe | media |
| `VAL-REP-001` | baseline 存在且四条件相同时，逐帧 hash 不全等 | PNG + fingerprint | frame-range |
| `VAL-REP-002` | 帧数不等 | PNG | media |
| `VAL-ATT-001` | 失败帧无法映射到任何组件 | RenderPlan | frame-range |
| `VAL-ATT-002` | 归因区间重叠或矛盾 | RenderPlan | frame-range |
| `VAL-SELF-001` | 校验器自身异常 | — | — |

〔实测〕校验器原型已验证「注入必被发现」的能力：死帧 `dead-frame run=4 end=3`、切点 `cut mismatch expected=[2] actual=[3]`、色差 `component=shot-A color deviation=60 frame=0`、音频 `audio over target LUFS=-10 TP=-0.2` 四类注入均 exit 1，合法样例 exit 0。〔2026-12-08 更正〕§3.1 的退出码表没有 1：当前实现里四类注入都是 exit 10（`block`），合法样例因 PUB 段未实现门仍为 10；口径以 §3.1 表为准。〔待验证〕但输入是**受控 JSON**，从真实渲染帧自动提取死帧/黑场/切点/色域尚未实现。

### 9.4 帧数据流式处理（硬约束）

〔实测〕上游一次全段缓存 240 张 RGBA 导致峰值 RSS **6.72 GB**。这条不是优化建议，是架构约束。

| 约束 | 内容 |
|---|---|
| 单遍 | 只顺序扫描一次；不回扫 |
| 内存上界 | 当前帧 + 上一帧 + 滑动窗口（≤ `max(maxStillFrames)` 个 32 字节 hash）+ 聚合统计；**不缓存帧内容** |
| 计算量 | 每帧：sha256、平均亮度（可降采样）、与上一帧差异像素/最大通道差、采样区域颜色统计 |
| 采样 | 色域只在 `acceptance.colorDeviation.sampleRegions` 采样，不扫全帧；区域外颜色不在承诺内 |
| 降采样 | 亮度与帧差允许降采样（如 1/4 线性），但**复渲比对必须用原始像素 hash**，不能用降采样当一致性判据 |
| 落盘 | 中间统计写 JSON 流（NDJSON），避免把逐帧记录堆在内存 |

### 9.5 归因机制

```mermaid
flowchart LR
  F["失败帧号"] --> M["frameAttribution 区间表<br/>来自 RenderPlan"]
  M --> C["componentId + version"]
  C --> A["该组件 manifest.acceptance<br/>maxStillFrames / colorDeviation / expectedCuts"]
  A --> R["report.objectRef<br/>= {kind:component, id, frameRange}"]
  M -->|"区间无组件"| P["project-level 归因<br/>VAL-ATT-001"]
```

| 规则 | 内容 | 理由 |
|---|---|---|
| 归因只用预计算表 | `frameAttribution` 在 S3 算完，渲染期不改 | 渲染期动态计算会依赖运行时状态，与确定性冲突 |
| 嵌套时归因到最内层 | 一个失败帧有多个活跃组件时，报最内层（粒度最小、责任最明确），并在报告里附完整链 | 「谁改」比「谁在」更有用 |
| 区间不覆盖时报 project-level | 不猜、不就近归属 | 猜错会让实现者改错的组件 |
| 归因缺失本身是失败 | `VAL-ATT-001` 使报告判不合格 | 需求 7 的组件粒度归因是可校验性的组成部分，不是附加功能 |

### 9.6 校验器自身失败 ≠ 输入不合格

**决定**〔设计决定〕：读文件失败、ffmpeg 崩溃、解码错误一律报 `VAL-SELF-001`，状态是 `error` 而不是 `fail`，且 `GateVerdict.status` 映射为 `block`（不能放行）但**错误消息明确写「工具异常，非内容不合格」**。

**理由（失败模式）**：混同的后果是——校验器因为磁盘满而读不了第 137 帧，报告说「第 137 帧死帧」，实现者去改组件。这类误诊在真实项目里代价很高。

### 9.7 版本与可复现

报告的 `toolVersions` 必须记录：Validator 版本、ffmpeg/ffprobe 版本、像素比对实现版本、阈值来源（默认 profile / project override / manifest 聚合）。理由：同一条规则换个实现（比如帧差算法从 L1 换成 L2 再换成 SSIM）会给出不同结论；不记录工具版本，报告就不可复现。

---

## 10. 资产与许可

### 10.1 寻址与校验

| 项 | 设计 |
|---|---|
| 声明 | 组件 manifest `assets[]`：相对路径 + sha256 + bytes + kind + required + loadAt |
| 解析 | `AssetResolver` 把相对路径解析为 content-addressed 目录：`assets/<sha256 前 2 位>/<sha256>.<ext>` |
| 索引 | `assets/index.json`：hash → 原始路径 + 来源 + 所属组件 + 许可摘要 |
| 校验 | G5 比对落盘内容 sha256 与 bytes；不一致即阻断（**不允许「自动修正声明」**，理由：自动修正会把替换过的资产合法化） |
| 去重 | 同一 hash 只存一份；多个组件引用同一资产不重复占磁盘 |
| 不可变 | 已发布组件的资产 hash 变更必须升组件版本 |

### 10.2 按需加载与隔离

见 5.5 的三层保证。这里只补一条资产侧的边界：**资产隔离的判据是「请求数为 0」，不是「目录里没有」**。〔实测〕only-a 时 B 的模块请求 0、B 资产链请求 0；而两者都存在于同一 registry。所以「打包时没进产物」与「运行时没被请求」是两件事，G24 要管后者。

### 10.3 许可清单

```json
{
  "generatedAt": "…", "fingerprint": "…",
  "assets": [
    { "assetId": "modelA.gltf", "sha256": "…", "bytes": 78,
      "component": "asset.torus@2.0.0",
      "source": "https://… 或 作者名", "license": { "kind": "spdx", "id": "CC0-1.0" },
      "redistributable": true, "attribution": "…" }
  ],
  "components": [ { "id": "…", "version": "…", "license": { "kind": "custom", "text": "…" } } ]
}
```

需求 6 要求「许可清单随组件一起分发」，所以清单有两个消费位：随组件包（`license-manifest.json`）与随产物（交付包内）。G26 保证两者都能生成且一致。

### 10.4 依赖与资产的分界（这条最容易被打）

| | 依赖（HyperFrames / three / pixi / GSAP / ffmpeg） | 资产（组件自带的模型/贴图/字体/动作数据） |
|---|---|---|
| 是否随框架分发 | 否。只作为用户本机工具（裁决 4） | 是。随组件包与组件库分发（需求 6） |
| 是否核许可条款 | 不核。只记录包声明的许可字符串（如 GSAP Standard 'no charge'，不是 MIT/Apache） | 必须声明来源与许可，且 `redistributable` 参与 G26 准入 |
| 判据 | 是否进入分发物 | 是否进入分发物 |
| 若将来改变分发形态 | 这条要重新评估（TECH_STACK 7 已注明） | 不变：资产本来就是分发物 |

**统一个判据**〔设计决定〕：**「这个字节会不会被交给别人」**。会，就核；不会，就只记录。依赖留在本机 `node_modules`，所以不核；资产进了组件包，所以要核。这样两个看似矛盾的决定就落在同一条规则上——质询若拿「为什么 GSAP 不核但字体要核」来打，答案在这张表里而不是在裁决里。

### 10.5 失败模式

| 失败模式 | 后果 | 谁拦 |
|---|---|---|
| 资产被就地替换但 hash 未更新 | 出片与声明不符、复现不可追 | G5（阻断，不自动修正） |
| 声明了 `redistributable: false` 却被打进发布包 | 分发侵权 | G26 |
| 组件运行时拉未声明资源（如远程字体） | 不可复现、可能挂、许可不明 | G24（v0.1 告警 / v1 阻断） |
| 许可字段写成「自有」但无出处 | 清单无法追溯 | G26 要求 `source` 非空且可解析 |

---

## 11. 目录结构与包划分、对外 API、扩展点

### 11.1 目录结构

```
render-sdk/
  packages/
    schema/         # 类型 + JSON Schema（Project / manifest / RenderPlan / report）。零运行时依赖，被所有包引用
    sdk/            # 对外 API：declare / compile / render / validate / gate
    registry/       # 组件注册与发现、运行时加载器、索引读写
    compiler/       # Project+Theme → BuildArtifact；宿主结构生成；主题静态扫描（findings 只产不判）
    runtime/        # HyperFrames 驱动、Chrome 启动与参数锁定、帧捕获、超时与 stall 检测、请求日志采集
    postprocess/    # FFmpeg 封装、loudnorm/limiter、编码、对最终文件复测
    validator/      # 帧流扫描、规则引擎、报告生成、归因
    gates/          # 门禁定义与编排：G1–G31、裁决、消息模板、阈值策略
    cli/            # 命令行入口（四级入口的薄壳）
  components/       # 组件包，每个目录一个组件：manifest.json + src + assets
    atoms/          # 原子：无业务属性（需求 3.1）
    effects/        # 动效级
    shots/          # 镜头级
    segments/       # 段落级
    layouts/        # 文字排版成品
    dataviz/        # 数据可视化成品
    hud/            # HUD 成品
    assets/         # 素材/模型级
  themes/           # 主题包（含 variants）
  fixtures/
    gates/<gateId>/ # 每道门的「必须失败」输入
    baseline/       # 每道门的「必须通过」反向用例
    faults/         # 四类静默失败 fixture（fx-silent-black / fx-no-root / fx-no-notimeline / fx-lint-error）
  *.md              # 七份文档在仓库根（ARCHITECTURE / DEBATE_ARCHITECTURE / DEBATE_DEVELOPMENT / DEVELOPMENT / REQUIREMENTS / TECHNICAL_DESIGN / TECH_STACK），没有 docs/ 目录
```

| 决定 | 理由 | 代价 |
|---|---|---|
| `components/` 与 `packages/` 分开 | 组件是独立发布单元（独立 version + 许可清单 + 资产），SDK 本体不是 | 两套发布流程 |
| 门禁集中在 `gates/` | 同一门禁要被 CLI、测试、publish 三处复用；散落会导致三处判定不一致 | 门禁需要访问各层产物 → 必须严守「只读」 |
| `schema/` 零运行时依赖 | `declare` 入口要能在没有浏览器、没有 ffmpeg 的机器上跑 | schema 与实现要双份维护，靠 G30 校验兼容 |
| `fixtures/` 与源码同仓 | 门禁的故障用例必须随代码演进，放别处会腐化 | 仓库体积增加 |

### 11.2 对外 API 形态：声明式为主

```ts
// 唯一的输入形态：声明式对象
const project = defineProject({
  id: 'demo-open',
  fps: 24, width: 1920, height: 1080, durationFrames: 240, seed: 42,
  renderMode: 'standard',
  theme: { base: 'theme.dark-grid', overrides: { 'color.accent': '#ef476f' } },
  timeline: [
    { component: 'segment.open', from: 0, to: 240, slots: { title: '…', sub: '…' },
      children: [
        { component: 'shot.title-push', from: 0, to: 96, slots: { title: '…' } },
        { component: 'shot.stat-panel', from: 96, to: 240, slots: { series: [1, 4, 9] } }
      ] }
  ],
  audio: [{ role: 'bgm', path: '…', from: 0, gainDb: -6 }],
  thresholds: { lufs: -16, truePeakDbtp: -1.5, cutToleranceFrames: 2 }
})

// 五个动词，四级入口
const plan = await compile(project, { stopAt: 'preflight' })  // declare | preflight
const out  = await render(plan,  { backend: 'chrome-swiftshader', workers: 1 })
const rep  = await validate(out, plan)
const gate = await judge(rep, plan, { layer: 'post' })        // 门禁裁决
```

| 原则 | 内容 | 违反会发生什么 |
|---|---|---|
| 输入只有声明式对象 | 没有「给我个 canvas 你自己画」的入口 | agent 绕过槽位与主题约束，需求 4、5 作废 |
| 失败抛结构化数组 | `GateError[]`，不是字符串、不是裸 Error | 调用者只能打印一句「失败了」，无法定位 |
| 动词固定五个 | `defineProject` / `compile` / `render` / `validate` / `judge` | 每加一个动词就多一条绕过路径 |
| 入口分级靠 `stopAt` | 不是靠不同函数 | 分级会导致不同入口行为不一致 |
| 不暴露宿主细节 | 调用者不写 `data-composition-id`、不写 `window.__timelines` | 〔实测〕记错就静默少帧或等 45 秒 |

**关键决定：调用者不能直接构造 `BuildArtifact`**〔设计决定〕。`render` 只接受 `compile` 的产物类型；类型上用私有 brand 标记。理由：这是 1.2 绕过问题的最后一道防线——如果调用者能自己造 `BuildArtifact`，G6 就成了摆设（虽然 G6 有独立复扫，但没必要给这条路）。

### 11.3 扩展点（5 个，全部有约束）

| # | 扩展点 | 允许做什么 | 不许做什么 | 对应需求 |
|---|---|---|---|---|
| 1 | 原子能力注册 `registerAtom` | 为 adapter 注册**底层绘制原语**（点阵、抖动、通道错位…），供组件通过 `ctx` 调用 | 不得产生可编排实例、不得进 timeline、不得携带具体片子的数值/版式/素材。**要能被编排，必须走扩展点 2 注册成 `granularity: atom` 的组件**——两条路径分工固定，不得混用 | 3.1、3.4 |
| 2 | 组件注册 `registerComponent` | 新增高级组件，实现 manifest + `drawAt` | 绕过 manifest 字段、开后门 | 3.2、3.4 |
| 3 | 主题包 `theme package` | 新增 semantic token 集合与 variant | 让组件读到 primitive | 5 |
| 4 | Validator 规则 `VAL-CUSTOM-*` | 新增领域规则（如「图表轴标签必须在安全区」） | 覆盖内置规则 id | 7 |
| 5 | 渲染后端 `RenderBackend` | 实现既定契约（帧语义、fingerprint 字段、请求日志） | 改变帧语义、改变 `drawAt` 契约 | 7、8 |

**禁止扩展（写死）**〔设计决定〕：

| 禁止项 | 理由 |
|---|---|
| 编译器宿主结构生成 | 允许替换就等于允许绕过 G6 |
| 门禁的阻断语义 | 只可配阈值；block/warn 不可配（7.10） |
| fingerprint 字段集合 | 只可增；删字段会断代历史产物 |
| RenderPlan 语义 | 只能升版本，不能就地改（3.3.1） |

---

## 12. 风险与未决项

### 12.1 架构已裁、实现必须遵守（否则架构失效）

| # | 决定 | 若被违反 |
|---|---|---|
| 1 | 门禁是独立层，只读产物与声明 | 绕过某层就等于绕过门禁（1.2） |
| 2 | 宿主结构由编译器唯一生成 + G6 独立复扫 | 静默少帧重新出现且无人拦 |
| 3 | `drawAt` 必须是帧号纯函数 | 乱序与多 worker 分叉，单 worker 顺序渲染却仍「看起来对」，最难查 |
| 4 | 禁止 CSS 动画自动播放 | 合成器时钟与截图时刻脱钩（4.2） |
| 5 | 无 3D 是显式模式，不自动降级 | 静默交付缺内容的片（8.4） |
| 6 | 全片共享一个主题，局部只能用已声明 variant | 色彩门禁失去统一基准（5.6、6.4） |
| 7 | Validator 流式处理，不缓存整段 | 〔实测〕峰值 6.72 GB（9.4） |
| 8 | 依赖与资产按「是否进入分发物」分界 | 许可判定自相矛盾（10.4） |
| 9 | 承诺只在 C1 口径下成立，C3 只作对照 | 用后端差异判不复现（8.3） |
| 10 | 绕过必须进 fingerprint | 「临时放宽」变永久（7.10） |

### 12.2 必须由架构解决、但尚未解决（P0，阻塞实现）

| # | 未解决项 | 为什么必须架构解决 | 不解决的后果 | 备选路径 |
|---|---|---|---|---|
| 1 | **产物契约落地为 JSON Schema** | 3.3 的三份契约已冻结字段（v0.2 补了 `moduleDigest`/`encodeSpec`/`timingObserved`），但只有 Markdown 表格，没有机器可校验的 schema | G4/G6/G14/G31 写不出来，或写出来各自解释字段 | 先出三份 JSON Schema，再写门禁；schema 与本文的字段表由 G30 双向校验 |
| 2 | **运行期请求白名单** | 5.5 层三、G24 都依赖它；页面侧拦截已被证明可绕过 | 组件偷拉外网资源 → 不可复现 + 许可不明 | (a) fetch/XHR 补丁 + host 侧比对；(b) 本地服务器拒绝未登记路径；(c) 进程级网络隔离 |
| 3 | **主题「不写死」在三模态的 API 形状** | 6.3 层一是唯一能真正堵住的口；v0.2 已补 three 的 `ctx.material/light/post` 与 DOM 的 `ctx.style`，但都还没有实现形态 | 需求 5 退化成 lint 声明（特别是 3D 组件） | 上下文只暴露 `role`；`ctx.raw` 走三要素 waiver |
| 4 | **`moduleDigest` 的算与验** | 3.3.1/3.3.2 已要求该字段，但「对什么取 hash」未定：源码树、打包产物、还是 bundle 内单文件 | 取错范围会让「组件相同」的判定要么过松（漏改）要么过严（无谓失配） | 对 L3 输出的每组件 bundle 取 hash；L4 从落盘 bundle 重算并与计划值比对 |
| 5 | **五项阈值的保守默认值与豁免通道** | 14.4 第 3 项要的「正式值」可以由需求侧慢慢定，但门禁现在就需要一个默认值才能跑；而默认值只有在「有声明豁免通道」时才是安全的（6.3 的 `expect.kind`、G18 的 `expectedBlack`） | 缺省值直接判 → 误伤合法片；不判 → 旗舰门禁空转 | 黑场/死帧/切点容差给保守默认（豁免通道已存在）；色差与 LUFS/TP 因无通道，暂 `needs-threshold` |
| 6 | ~~**G22 自比对的隔离级别与成本**~~（**已关闭**：G22 于 2026-12-08 退役） | 「首次出片也能证明可复现」要求渲两次；隔离级别（新 browser 实例）决定它能测出什么 | 2× 成本在 3D 4K 上可能不可接受；隔离级别选错则测不出 context 累积 | 固定新实例；成本进 G10；`--register-baseline` 作显式降级逃生口（进 14.4 第 8 项） |

**已关闭的 v0.1 P0（保留记录，避免重复研究）**

| 原项 | 关闭依据 | 关闭方式 |
|---|---|---|
| HyperFrames 透传 Chrome 启动参数的入口 | 〔源码〕宿主在 `browserGpuMode=software` 时自行注入 SwiftShader 三项；`--no-browser-gpu` 是唯一 CLI 触发点；dist 中无 `browserURL`/`connect` 路径 | 8.5 改写；G11c 把 `--no-browser-gpu` 升为硬断言；12.5 风险保留（弃用仍会发生） |
| 帧→组件归因表在 S3 算完 | `frameAttribution` 已在 3.3.1；v0.2 把它的完备性检查并入 G4（G16 退休） | 不再列为 P0 |

**为什么把 `(c) patch-package` 从备选里拿掉**：v0.1 写「不算 fork，但需登记」，这句话把一个与 H3「不改其源码」冲突的选项自行判为合规。现在的事实是：不需要它（参数由宿主注入）。若将来真需要自定义参数，它仍然撞 H3，所以作为**待裁决预案**放进 14.4 第 7 项，而不是当作实现期可自行选择的技术路径。

### 12.3 留到实现期验证（P1，不阻塞架构）

| # | 未验证项 | 现状 | 验收条件 | 挂到哪 |
|---|---|---|---|---|
| 1 | 多点随机乱序序列 | 〔待验证〕只测单点 seek | 随机 20 个帧号各自独立 seek，与顺序渲染逐位相同 | G14（抽样集合需扩到 20 帧）/ Phase A |
| 2 | 同 WebGL context 累积 vs 新 context | 〔待验证〕harness 模块初始化超时 | 同 context 连续渲与全新 context 单帧逐位相同 | G22（新 browser 实例重渲即是该实验）/ Phase D |
| 3 | 四类静默失败 fixture 端到端拦截 | 〔待验证〕只验证过 lint+`--strict` | 四个 fixture 各自被对应门禁拦下，且错误消息含 7.3 五要素 | 7.8 / Phase A |
| 4 | 自动切点与色域采样在真实帧上 | 〔待验证〕只吃受控 JSON | 用已知切点的成片标定，误报/漏报率可接受 | 9.3 / Phase B |
| 5 | 3D 相机推拉 | 〔已测 2026-12-08〕`shot.orbit` 每帧改 `camera.position.z`（6→4）+ 横移 + lookAt，240 帧全部唯一、两遍逐帧 SHA-256 差异 0/240、单帧 seek 与顺序帧逐位一致 | z 轴推拉渲染正确 | Phase D（已验收） |
| 6 | 贴图/骨骼/动画/KTX2/Draco | 〔待验证〕glTF 最小链路（.gltf + .bin）已通 | 各类型资产加载并渲染 | Phase D |
| 7 | 游戏类全部原子 | 〔已测 2026-12-08〕`packages/game` 的精灵表/瓦片/粒子/确定性模拟/碰撞简版/输入重放经 `ctx.primitives` 注入；`shot.sprite-runner` 与 `shot.particle-storm` 在两套主题 × 两种题材下出片且 G3/G18/G20/G29 不阻断 | 精灵表/瓦片/粒子/确定性模拟/碰撞简版逐项可渲 | Phase D（已验收） |
| 8 | 音频原子 | 〔待验证〕cue/节拍/多轨/淡化未测 | 多轨混音 + cue 对齐 + 淡化曲线可复现 | Phase B |
| 9 | 字体就绪与等待 | 〔待验证〕未测外部字体加载 | G8 能拦住字体未就绪并给出可执行错误 | Phase A |
| 10 | Pixi lazy（mount 才加载） | 〔待验证〕只测 eager 顶层加载 | lazy 变体请求集合与非引用组件隔离仍成立 | 5.5 / Phase C |
| 11 | 多 worker 下请求集合假设 | 〔待验证〕只测 1 worker 6 帧 | 多 worker 请求集合与单 worker 一致 | 5.5 |
| 12 | 大规模渲染 | 〔待验证〕未测 | 4800 帧 4K 不爆盘、不 OOM | G10 / Phase D |
| 13 | `unmount` 资源泄漏 | 〔待验证〕未设计检测 | 连续渲染 N 个项目后 RSS 稳定 | 5.8 |
| 14 | `ctx.raw` 绕过覆盖率 | 〔待验证〕未实现 | 注入使用 `ctx.raw` 的组件，G29 报出 | 6.5 |
| 15 | MP4 容差像素差 | 〔待验证〕未测 | 确定容差后 C2 口径可判定 | 8.3 |

### 12.4 需求侧待定量（机制已给，值待定）

需求 9.5 与 9.6 未定，架构只提供「值从哪来、怎么被消费」，不代填：

v0.1 只写「机制在哪」，没说「没有值的时候门禁怎么办」。v0.2 给每一项标注三态：**有保守默认**（可立即执行）/ **需裁决**（缺值即 `needs-threshold`）/ **无主**（上游都没定，必须先补责任方）。

| 待定量 | 保守默认（v0.2） | 声明豁免通道 | 状态 | 落地位置 |
|---|---|---|---|---|
| 死帧上限 | 组件 `maxStillFrames` 取区间内最小值；无声明则 0（任何静止帧都算异常） | 有：组件 `acceptance.maxStillFrames` | 可执行 | G18 |
| 黑场上限与亮度阈值 | 未在 `expectedBlack` 声明的连续纯黑帧，> 1 帧即阻断 | 有：`expectedBlack[]` + `blackFrameAllowed` | 可执行 | G18 |
| 色差算法与上限 | 无安全默认（渐变/照片区会误伤） | **无**（需 `expect.kind` 落地） | 需 `expect.kind` 实现后才可执行；在此之前 G20 只判 `solid` 区 | G20、6.3 |
| 切点容差 | 0 帧（整数帧，见 4.1） | 有：project `thresholds.cutToleranceFrames` | 可执行 | G19 |
| LUFS 目标与 TP 上限 | 无（这是交付规格，不是质量门限） | 无 | `needs-threshold`；-16 LUFS / -1.5 dBTP 仅本轮试验值 | G21 |
| `themeOverrides` 比例 | 不设阈值，只记录 | — | 记录不判 | G31 fingerprint |
| 组件库整体许可策略 | 只要求字段齐全 | — | 需裁决（14.4 第 4 项） | G26 |
| 依赖升级窗口 | 每次变更附回归 | — | 需裁决 | G27 |

**v0.1 的清单漏了黑场**：12.4 列了它，14.4 第 3 项的「四件套」却没列。结果是旗舰门禁 G18 的黑场阈值既不在待裁决清单里，也没有默认值——挂在一个没人负责的数值上。v0.2 已补默认值，同时把「四件套」改称「五项」，理由写进 14.4。

### 12.5 继承自上游的风险

| 风险 | 等级 | 依据 | 本架构的处理 |
|---|---|---|---|
| SwiftShader 自动回退弃用 | 高 | 〔未验证·文档自述〕Chromium 官方 docs 原文 | 8.5 已确认参数由宿主注入 + G11b 实测后端 + G28 升级回归 + `no-3d` 显式模式 |
| 宿主参数表随宿主状态变化 | 中 | 〔源码〕`--force-gpu-mem-available-mb` 由显存/内存派生；`captureMode` 可在运行期回退到 screenshot | 后端决定项与 `hostDerivedFlags[]` 分开比较（8.5）；`captureModeActual` 进指纹；G12 加回退日志模式 |
| 浏览器路径被静默替换 | 中 | 〔源码〕三个路径变量，`PUPPETEER_EXECUTABLE_PATH` 优先级最低 | 三条同设或清空前两条；G11b 记录胜出变量名 |
| 宿主 0.x 版本 CLI 开关不稳定 | 中 | 〔实测〕`--experimental-fast-capture` 这类开关存在 | G27 锁版本 + 升级必须回归 |
| exit 0 不代表成功 | 高 | 〔实测〕后 120 帧全黑仍 exit 0 | 7.8 全部四类 + 7.9 不可替代性矩阵 |
| 3D 成本高（软件光栅 240 帧 1:42–2:07） | 中 | 〔实测〕verify-3d | G10 规模门禁 + 成本预算；不承诺性能，只承诺可复现 |
| /tmp 是 tmpfs | 中 | 〔实测〕TECH_STACK 10 | G10 磁盘预算 |
| 分类与组件数量（20–40）未分配 | 中 | 需求 9.3 未决 | 架构只保证索引可全量读（5.4），清单留待需求侧 |

---

## 13. 与 REQUIREMENTS.md 第 3–8 节的对应关系

逐条，不留空：每条需求都指出「落在哪个模块、由哪道门禁兜住」。**证据状态不在本节维护**——v0.2 删掉了与附录 B 重复的「现状」列，实测/待验证的分布统一见附录 B（证据索引）与 12.3（待验证清单）。本节只回答「需求有没有落点」。

### 第 3 节 能力分层

| 需求条目 | 架构落点 | 门禁 |
|---|---|---|
| 3.1 栅格与采样（点阵/像素/半调/抖动/通道错位/色板映射/色阶阈值） | L2 原子（DOM CSS filter + Pixi 滤镜） | G2、G25 |
| 3.1 2D 图形与文字（形状/描边填充/渐变/遮罩/混合/变换/排版/图像矢量） | L2 DOM+SVG 原子 | G8（字体就绪）、G2（文字长度） |
| 3.1 相机与合成（图层/视差/推拉摇移滚转震动/转场/遮罩揭示） | L2 原子 + L3 编排（`cuts[]`） | G19 |
| 3.1 3D（模型/材质/灯光/相机/后处理） | L2 three 模态 | G11、G28 |
| 3.1 游戏类（精灵表/瓦片/粒子/确定性模拟/碰撞简版） | L2 Pixi 原子 + 4.1 帧模型 | G22、DET-004 |
| 3.1 音频（cue/节拍/混音/音量/淡化） | L2 音频原子 + L6 后处理 | G21、VAL-AUD-* |
| 3.1 确定性基础（随机种子/时间函数/缓动弹簧） | 第 4 节全节 + `manifest.randomness` | DET-001/002、G22 |
| 3.1 原子无业务属性 | manifest 不设业务字段 + G25 命名与分类规约 | G25 |
| 3.2 素材/模型级 | `granularity: asset` | G4、G5 |
| 3.2 动效级（2–3 秒自洽动作） | `granularity: effect` + `timing.minFrames/maxFrames` | G4、G10 |
| 3.2 镜头级 | `granularity: shot` + `cuts[]` | G19、G4 |
| 3.2 段落级 | `granularity: segment` + 深度上限 4 | G4 |
| 3.2 文字排版成品 | `granularity: layout` | G2、G8、G20 |
| 3.2 数据可视化成品 | `granularity: dataviz` + `inputs.series` | G2（maxItems）、G20 |
| 3.2 HUD 成品 | `granularity: hud` | G18（`maxStillFrames` 对静态读数友好） |
| 3.3 原子可拼成高级 | 同一 registry、同一 manifest 契约 | G4 |
| 3.3 高级之间嵌套（模型→动效→镜头→段落） | 5.6 树结构 + 深度 4 | G4 |
| 3.3 只用原子从零搭 | L1 `declare` 入口 + 原子直接注册为组件 | G2、G4 |
| 3.3 自定义组件接口 | 5.7 同约束、无特权通道 | G2/G3/G4/G25 一致 |
| 3.4 注册 + 被时间编排/主题/校验统一处理 | L2 registry + L3 统一编译 + L7 统一归因 | G2/G3/G4/G23 |
| 3.4 底层开放能力（自定义原子/效果/渲染方式） | 扩展点 1 与 5 | G25、G30 |
| 3.4 扩展落在与内置相同约束 | 5.7 表格 | 全部门禁 |

### 第 4 节 内容槽

| 需求条目 | 架构落点 | 门禁 |
|---|---|---|
| 编排骨架由组件自带，agent 不设计动作 | 组件 `drawAt` 内部；`timing` 由 manifest 声明 | G19（切点必须与编排一致） |
| 槽位传入文字/业务数据/少量微调 | `inputs[]`：text/number/series/color-role/enum | G2 |
| 每个槽位有声明式约束（类型/必填/数量/长度） | manifest `inputs[]` 字段 | G2 |
| 溢出必须明确报错，含槽位/当前值/上限/改法 | 7.3 消息模板 + `failureHints` | G2 |
| 校验在渲染前完成，不静默截断 | S1/S2 在 S4 之前；G2 属 preflight | G2 |
| 组件不得把「用在哪部片/第几秒」写死 | 子组件只拿 `relativeFrame`（5.6）；不提供 absoluteFrame | G4 |

### 第 5 节 主题与风格一致性

| 需求条目 | 架构落点 | 门禁 |
|---|---|---|
| 成品组件必须能被主题覆盖（配色/材质/字体/网格点阵） | 6.2 解析顺序 + 三模态同一份 resolved token | G3 |
| 组件内不得写死配色/字体/网格数值 | 6.3 三层（API 形状 + 静态扫描 + 出片色彩校验） | G3、G7、G29、G20 |
| 一部片一个主题，外观随主题变化 | 全片共享主题；局部只能用已声明 variant | G3（`THEME-SCOPE`） |

### 第 6 节 资产与许可

| 需求条目 | 架构落点 | 门禁 |
|---|---|---|
| 高级组件可自带资产 | L8 + manifest `assets[]` | G5 |
| 每个组件声明资产来源与许可，清单随组件分发 | manifest `license` + 10.3 清单结构 | G26 |
| 支持按需加载单个组件 | 5.5 三层 | G24 |

### 第 7 节 可复现与可校验

| 需求条目 | 架构落点 | 门禁 |
|---|---|---|
| 可复现：同机 + 同 Chrome + 同光栅后端 + 单 worker 逐位一致 | 第 8 节全节 + fingerprint | G11、G22 |
| 四条件外只作对照，不能据此判不复现 | 8.3 C3 口径 | G22（承诺外禁止下结论） |
| SwiftShader 启动参数与 Chrome 版本必须显式固定 | 8.5 | G11b、G11c、G28 |
| 可校验：死帧/长黑场 | `VAL-DFR-001`、`VAL-BLK-001` | G18 |
| 可校验：切点与编排一致 | `VAL-CUT-001..003` | G19 |
| 可校验：色彩落在主题约束内 | `VAL-COL-001/002` + `acceptance.colorDeviation` | G20 |
| 可校验：响度与峰值达目标 | `VAL-AUD-001/002` | G21 |
| 可校验：复渲一致 | `VAL-REP-001/002` | G22 |
| 每个高级组件自带可验收声明（最长静止/切点/色偏上限） | manifest `acceptance` + G23 归因 | G23、G18、G19、G20 |

### 第 8 节 不过拟合判据

| 需求条目 | 架构落点 | 门禁 |
|---|---|---|
| 8.1 只填槽位 + 选主题就能出片 | L1 声明式 + 无命令式入口（11.2） | G2、G25 |
| 8.2 同组件换内容与主题可用于完全不同题材 | 组件不感知题材；主题驱动外观 | G25（≥2 主题 × ≥2 题材 contract test） |
| 8.3 为适配新片改框架源码次数应为 0 | G25 显式判据（可计数） | G25 |
| 8.4 组件按动效词汇/编排模式命名，不按片子或业务 | manifest `id` 命名规约 + `granularity` 分类 | G25 |
| 8.5 组件库 20–40 个通用高级组件 | 不在架构范围；架构只保证索引可全量读（< 100 KB 目标） | G25 |

---

## 14. 一致性核对与需裁决项

### 14.1 与三份上游文档的一致项（逐项核对，无冲突）

七项逐条核对，无冲突（出处：需求 1.2/6/7/9.1/9.2；设计 4.1/4.5/9/11.7；选型 0.10.17/2/3.5/4.5/7/9.3/12.4；本文 0.3/6.3/7.8/8.1/10.4/13）：底座封装不 fork；v1 含 3D 与游戏类；可复现四条件；依赖只作本机工具、不核条款（10.4 统一为「是否进入分发物」）；版本单一来源为 lockfile；保持 WebGL 不引入 WebGPU；宿主已知失败模式在 7.8 全部纳入并有拦截映射。

### 14.2 本文对上游的细化（不冲突，但需登记）

| # | 细化 | 上游原文 | 本文处理 | 是否改变结论 |
|---|---|---|---|---|
| 1 | preflight 从「流程第 4 步」提升为独立门禁层 | TECHNICAL_DESIGN 5.4「Preflight 检查…」 | 拆成 G1–G11（再分静态/构造期/探针三段），并加渲染中/渲染后/发布三层 | 否，是细化 |
| 2 | 无 3D 降级档改为显式模式 | TECH_STACK 4.6「适合当无 3D 降级档的备选」 | 8.4：`renderMode` 显式枚举，禁止自动回退 | **是**。上游说「准备降级档」未定义语义；本文裁定不允许自动降级，理由见 8.4 |
| 3 | Node Skia 降为「不在 v1 主路径」 | TECH_STACK 11「改作 2D 与游戏精灵类的确定性备选底座」 | 8.4 末段：保留 adapter 接口，不承诺可用性 | 部分是。上游允许它当备选；本文更进一步说 v1 不启用（避免双栈） |
| 4 | 新增 `frameAttribution` 等三个产物契约 | TECHNICAL_DESIGN 3「输出须包含…」只说 Validator 要读 | 3.3 冻结字段 | 否，是实现前必须补的契约 |
| 5 | 新增「字体集 digest」进机器标识 | 需求只说「同机」 | 8.1 | 否，是把条件判定化（v0.2 更正：这是**收紧判定**，不是中性化） |
| 6 | 门禁输入信任分级 B/S/X/D | 无 | 3.4 | 是。上游没有这个概念；它把「门禁只读产物」细化为「读的产物凭什么叫可信」 |
| 7 | 新增 `moduleDigest` 与 `encodeSpec` 两个契约字段 | 无 | 3.3.1、3.3.2 | 否，是补漏（前者防改源码不升版本，后者让 G17 有字段可读） |
| 8 | `granularity` 新增 `atom` | 需求 3.1/3.3 要求「只用原子从零搭」，但 schema 无对应取值 | 5.2、5.6 | 是。v0.1 的原子在 schema 层不可表达 |
| 9 | G13/G16 并入 G11/G4，新增 G31 | 30 道门里有重复与错层 | 7.4–7.9 | 是。门禁从 30 道变为 29 道（合并 2、新增 1） |
| 10 | 渲染前门禁按执行代价拆三段（静态/构造期/探针） | 上游只写「preflight」 | 7.4 | 否，是细化（但改变了 `preflight` 的承诺：不再对所有项目都是「秒级」） |

第 2、3 条需要用户确认，见 14.4。

### 14.3 与上游的已知差异（不构成冲突）

| 差异 | 说明 |
|---|---|
| 上游把「3D 模型」记为未测，本文按 glTF 最小链路已测处理 | verify-3d 用程序化 TorusKnot，记未测；verify-ondemand 用真实 .gltf + .bin 成功，TECH_STACK 4.3 已更新为「最小链路实测通过」。本文沿用后者，同时保留「贴图/骨骼/动画/KTX2/Draco 未测」 |
| 上游 404 已定位，本文不再列为未决项 | verify-ondemand 定位为宿主自身 `/favicon.ico`，补 `index.html` 后计数为 0。本文只在 G6-f 记录「缺 index.html 会触发它」 |

### 14.4 需用户裁决（架构不代决）

| # | 待裁决 | 选项 | 影响 |
|---|---|---|---|
| 1 | 无 3D 降级档：显式模式（本文建议）还是自动回退 | 显式 / 自动 | 自动回退会让 8.4 的 fail-closed 失效 |
| 2 | Node Skia 是否进 v1 | 进（双栈成本）/ 不进（只留接口） | 影响 12.2 与 Phase D 范围 |
| 3 | 阈值五项（死帧、**黑场**、色差、切点容差、LUFS/TP）的正式值 | 需给出数值 | 未定则 G18–G21 只能用 `needs-threshold`；v0.2 已给死帧/黑场/切点三项保守默认值（12.4），仅色差与 LUFS/TP 仍缺 |
| 4 | 组件库与资产的许可准入规则（需求 9.6） | 需给出规则 | G26 只能是「字段齐全」，不能是「许可可接受」 |
| 5 | `--force` 是否允许在 CI 中使用 | 允许（留痕）/ 禁止 | 影响 7.10 的绕过面 |
| 6 | 包名与命名空间（`@render-sdk/*` 或其它） | 需给出 | 影响 11.1 与 registry id 前缀 |

**第 7、8 项是质询过程新增的，不属于原六项**（原六项状态不变，仍在待裁决）：

| # | 待裁决 | 选项 | 影响 |
|---|---|---|---|
| 7 | 将来若需要自定义 Chrome 启动参数，是否允许 `patch-package` | 允许（会撞 H3「不改源码」，需明确豁免）/ 不允许（只能换底座） | 当前不需要（8.5 已确认宿主自行注入）；只在将来需要自定义参数时触发 |
| 8 | ~~G22 自比对的 2× 渲染成本是否可接受~~（**已关闭**：G22 退役后默认不渲染第二遍；`--register-baseline` 的指纹存储保留为留痕能力） | 接受（默认渲两次，首次出片即可证明）/ 不接受（允许 `--register-baseline` 作默认路径，首次出片标 `unverified`） | 3D 软件光栅 240 帧约 1:42–2:07，翻倍后 3:24–4:14；4K 长片可能不可行 |

---

## 附录 A：术语

| 术语 | 本文含义 |
|---|---|
| 原子 | `granularity: atom` 的叶子组件，**只覆盖视觉原子**（点阵、像素、半调、抖动、通道错位、色板映射、色阶阈值）。它必须走 `registerComponent`、有完整 manifest、占帧区间、可作树的叶子。3.1 的「确定性基础（随机/时间函数/缓动）」与「音频」不是树节点（前者是 `ctx` 能力与 `manifest.randomness`，后者走音频编排）；「相机与合成」作用于父级作用域（effect/shot），也不是叶子 |
| 高级组件 / 成品级组件 | 自带外观与动作、只填槽位可用的单元；粒度含 asset/effect/shot/segment/layout/dataviz/hud |
| 内容槽 | `inputs[]` 声明的输入口，带类型/必填/数量/长度/值域约束 |
| 主题 | semantic token 集合 + variant；不包含字面量默认值 |
| 编排 | 组件在时间线上的区间、切点、层级关系；落在 `RenderPlan` |
| RenderPlan | S3 冻结的计划对象，下游唯一真相、门禁比对基准 |
| fingerprint | 承诺边界的载体；只有相同的 fingerprint 才进 C1 逐位比较 |
| 门禁 | 独立裁决层的一道检查，输出 `GateVerdict` |
| C1 / C2 / C3 | 逐位 / 容差 / 对照 三种比较口径 |
| 静默失败 | 宿主或框架返回成功但内容错误，且没有可据以判断的信号 |

## 附录 B：关键证据索引

| 事实 | 数字 | 来源 |
|---|---|---|
| 2D 240 帧顺序复渲 | 差异帧 0 / 差异字节 0 / 最大通道差 0 | base-lab-hyperframes §2.2 |
| 2D 独立 seek frame 200 | 0 / 0 / 0 | base-lab-hyperframes §2.2 |
| 3D 240 帧复渲（软件/GPU 各自） | 0 / 0 / 0 | verify-3d §3 |
| 软件 vs GPU 同帧 | frame 200：161,330 差异像素 / 239,729 差异通道字节 / 最大通道差 255；240/240 帧均有差异 | verify-3d §2 |
| Pixi ticker.stop + 手动 render | 两轮 24 帧 0 差异；seek 第 13 帧 0 差异 | verify-3d §2 |
| 缺组合根标记 | 静默少帧且 exit 0 | base-lab-hyperframes §4 |
| 缺 data-no-timeline | 等待 45 秒超时 | base-lab-hyperframes §4 |
| `window.__timelines` 用数组 | 不被识别，单次渲染 49.4 秒；改 `{root: tl}` 后 3.6 秒 | verify-ondemand §6 |
| lint error 默认不阻断 | 五个构建全部打印 1 error 仍渲染 | TECH_STACK 3.5、verify-3d §6 |
| exit 0 但后 120 帧全黑 | CLI 成功 | base-lab-hyperframes §4 |
| 槽位四类违规 | 均在 render() 前报出，含槽位/当前值/限值/建议 | verify-sdk §3 |
| 主题覆盖 | 379,547 / 2,073,600 像素不同 | verify-sdk §4 |
| 按需加载 only-a | B 资产链 0、B 模块 0；A 链 2 | verify-ondemand §4 |
| 违规预加载 / barrel | 均被检出 | verify-ondemand §4 |
| 音频原始 / 后处理后 | -21.95 LUFS / -21.89 dBTP → -15.99 LUFS / -15.81 dBTP | verify-output §3 |
| 校验器注入 4 类 | 全部 exit 10（§3.1 表无 exit 1），合法样例当前仍受 PUB 段未实现门影响 | 实现记录（2026-12-08） |
| 全段缓存 RGBA | 峰值 RSS 6.72 GB | base-lab-native §3 |
| worker 1 / 4 / 独立进程 | PNG 序列 hash 一致（观察值，非承诺） | verify-output §7 |
| PNG vs MP4 解码 | MD5 相同 0/240（有损，不作视觉判定） | verify-output §7 |
| 成本：2D 240 帧软件光栅 | 30.2–30.4 s | base-lab-hyperframes §2.8 |
| 成本：3D 240 帧软件 / GPU | 1:42.1–2:07.10 / 35.4 s | verify-3d §2 |

## 附录 C：变更记录

- v0.1（2026-12-08）：首版系统架构设计。建立 10 层分层与三个产物契约；确定性时间模型（帧号纯函数 + 三模态同一契约 + 禁止清单）；组件 manifest 与「字段必须有消费方」规则；主题三层强制手段；门禁分四层共 30 道（G1–G30），每道含判据/裁决/消息格式/责任模块/绕过后果；四类宿主静默失败的主拦 + 兜底映射；可复现口径判定化与 `renderMode` 显式降级；Validator 规则清单与流式约束；资产许可按「是否进入分发物」统一判据；12 项风险与 15 项待验证；需求 3–8 节逐条对应。未写任何实现代码，未安装依赖，未修改其余三份文档。
- v0.2（2026-12-08，经 `my-paseo-debate` 五轮对抗质询后修订，逐轮记录见同目录 `DEBATE_ARCHITECTURE.md`）：
  - **门禁可信性**：新增输入信任分级（B 落盘可重算 / S 自报须配 B 类复核 / X 外部工具须有正向 fixture / D 声明须有豁免通道），S 类无复核不得 `pass`（3.4）；`GateVerdict` 增 `needs-threshold`/`needs-evidence` 与 `inputTrust`（7.2）。
  - **门禁时序**：渲染前拆为静态段 / 构造期 / 探针段（7.4）；G11 拆 a/b/c 并吸收 G13；G16 并入 G4；新增 G31（交付一致性与留痕，接替被误派给 G25 的「防跳门」）。门禁 30 → 29 道，7.9 补全全量不可替代性矩阵并给出「四条同时成立才算重复」的判据。
  - **真兜底**：7.8 改为从判据反查的机械表，第 1 类（稳定地黑）的兜底从「必然放过它的 G22」改为 G20；第 4 类的兜底从「lint 假阴性时无效的 G13」改为 G6-e。
  - **契约补洞**：`moduleDigest`（改组件源码不升版本时指纹看不出来）、`encodeSpec`（G17 判「色彩原色」但 RenderPlan 无该字段）、`timingObserved`（G15 原依赖 L5 自报的 timing）、`granularity` 增 `atom`（原子在 schema 层不可表达）、`expect.kind` 判据族（色差只支持纯色区，3D/渐变/照片区无判据）。
  - **确定性口径**：撤回不可实现的 DETR-002 全局 rAF 桩；新增 DET-008（缓动必须由帧号算）；明确 §4 只承诺「可检测 + 出片后证明」，不承诺「机制层禁止」（4.4）。
  - **可复现**：8.5 关闭 v0.1 的 P0「Chrome 参数透传未测」——依据是宿主在 software 模式自行注入 SwiftShader 三项（〔源码〕）；修正「参数二选一」为实际三项；`chromeFlags` 拆后端决定项与 `hostDerivedFlags[]`；`captureModeActual` 进指纹；8.1 更正「不扩大也不收紧」为「收紧判定」，并给出 ICC/驱动漂移时的 `needs-evidence` 出口；G22 改为自比对（首次出片渲两次，新 browser 实例），baseline 降为加速手段。
  - **主题**：6.1 补 `light.*`/`camera.*`/`post.*`；层一补 three 与 DOM 的受控入口；`LINT-THEME-002/003` 给出封闭判定集合与属性白名单；撤掉无依据的「override 30% 告警」；`ctx.raw` 改为三要素 waiver。
  - **体积**：删除四处重复（3.5 与 7.12 重复的盲区表、7.4–7.7 逐门消息示例列、14.1 逐行核对表、13 节与附录 B 重复的现状列），净增约 26 KB 全为判据与契约字段，删除约 11 KB；未删任何判据、失败模式或边界条件。
  - **待裁决**：14.4 新增第 7 项（将来是否需要 patch-package）与第 8 项（G22 自比对 2× 成本是否接受）；原六项状态不变。
