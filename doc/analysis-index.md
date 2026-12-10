# 过程产物索引（out/analysis）

**这不是契约，是索引。** `out/analysis/` 下有六份设计期与评审期的过程产物（2026-12-09 至 2026-12-10 产出），用来回答"当时怎么想的、凭什么这么定"，不是"现在是什么"。

索引放在这里而不是 `out/` 里的理由：`out/` 被 `.gitignore` 忽略，放在那儿的说明 clone 之后看不到；本页进版本库、进 `docs:check` 的扫描范围，所以入口覆盖与链接可达都能被守住。`out/analysis/README.md` 只留一行指针指回本页，不保留正文——两份副本必然漂移。

读之前先记住一条：

- **能引用的是**：方法（怎么对抗式质询、怎么取证）、被采纳的结论（已回写进 `doc/`）、被拒方案的理由，以及**目标接口与目标契约**——后者必须连着"未实现"一起说。
- **不能引用的是**：过程稿里的行号（会漂），以及**把目标值当成现行值**。现行值以 `doc/` 与代码为准，见第 3 节的两列对照。

两个简称贯穿本页，避免每次写全名：「设计稿」= `out/analysis/engine-authoring-toolchain-design.md`；「计划」= 事项目录里的 `development-plan.md`。指向它们的**小节一律用小节标题**，不写编号也不用 Markdown 链接——它们不在本仓，编号写进反引号或链接里都会被 `docs:check` 误判（本仓的 `§` 只指向仓内 `doc/` 的小节）。

## 1. 六份文件

| 文件 | 是什么 | 状态 | 已知过期或不可直接引用的部分 |
|---|---|---|---|
| `engine-issues-and-sdk-convergence.md` | 起点分析：三份 agent 定稿报告 + 三个工作树 diff + 源码与渲染日志，回答"三条核心问题的根因落点在哪" | 结论已采纳，原文只作证据链 | 其中的 SDK 入口名按当时设想写，需按第 2 节分辨哪几个已废除、哪几个是目标接口 |
| `engine-authoring-toolchain-design.md` | 引擎级造型工具链与 SDK 暴露设计（2051 行）：能力分类、资产与造型链路、SDK 公开面、契约迁移、工作项清单 | **已定稿**（2026-12-10，K-1 补修完成）。目标态数值里 **18 字段、13 种 `kind`、25 个原语已由 P1／P3 落地**；工作项总数按计划收口为 **66**（57 + demo 回填 9）。目标接口里的 9 个 `define*Doc` 已由 P4 批三落地为 **11 个**（多出的 `defineCharacterDoc` / `defineTimelineDoc` 是 D4 要求这两份文档可用带来的，不是目标扩容）；仍未实施的是 `describe` 公开面 | 行号随定稿修订会漂，引用小节标题；「接口签名汇总」一节给的是**目标接口**，不是现行代码 |
| `external-engine-patterns.md` | 外部引擎与开源项目经验库：七个能力族的外部做法，每条带链接与仓库元数据 | 调研存档；结论被设计稿吸收 | stars / 版本是 2026-12-09 的 `gh` 实测快照，不是当前值 |
| `design-adversarial-review.md` | 第一轮对抗式评审（与一个 Paseo 会话逐轮互相挑战） | 评审记录；部分条款已被后两轮取代 | 它评审的对象是定稿前的早期形态，行号与部分判断已失效；结论要读第三轮的收口 |
| `design-adversarial-review-round2.md` | 第二轮复审：判定"不可定稿"，给出十条定稿条件与 M-1…M-8 待办 | 评审记录；十条条件已被第三轮逐条核验 | 同上：单独看会误判"已解决的问题"为未解决 |
| `design-adversarial-review-final.md` | 第三轮终审：对十条定稿条件与 M-1…M-8 逐条给判定 | **结论有效**：收敛结论由此进入定稿 | 它引用的"被核对象"行号以当时那版为准，定稿后不再对应 |

## 2. SDK 入口名：三个类别，别混

这是本页最容易读错的地方，所以分三类写。

### 2.1 已废除的旧名（三个，不要再写）

`renderVideo`、`authorFilm`、`previewFrame`。

依据：设计稿的「接口签名汇总（一页）」一节逐条写明"旧名 `authorFilm`/`renderVideo`/`previewFrame` 已废除"——前者让位给中层 `composeProject`，后者并入 `renderFrames({ range: [n, n] })`。这三个名字在现行代码里也不存在。

### 2.2 目标接口（设计稿「接口签名汇总」一节定的形态，**尚未实现**）

| 层 | 接口 | 设计稿怎么定位它 |
|---|---|---|
| 高层 | `renderFrames(project, { range?, segments? })` | 只出帧；分段与区间在这一层 |
| 高层 | `encodeFrames(framesDir, { fps, size, out })` | 只编码；与 `renderFrames` **共用同一条 mux 参数路径**（防漂移） |
| 高层 | `renderFilm(project, opts)` | = `renderFrames` + `encodeFrames` 的组合糖（一条命令出片） |
| 中层 | `composeProject(spec)` | 把装配文档拼成标准 `Project`（原 `authorFilm` 的位置） |

**状态：目标态，未实现。** 它们是计划里 Phase 1 / Phase 2 / Phase 5 要落成的形态，不是现行代码的一部分。引用这四个名字时必须连着"目标接口 / 未实现"说，否则读者会以为今天就能调用。

### 2.3 现行代码的真源（今天能跑的）

`packages/sdk/api/src/index.ts` 的导出（`defineProject`、`normalizeProject`、`resolveProject`、`compile`、`renderArtifact`、`run`、`buildFingerprint`、`deliver`、`evidence`），加上 `packages/sdk/cli` 的命令行；渲染门面是 `packages/engine/runtime` 的 `renderFrames`（与目标接口里的同名函数**签名不同**，见下条登记）。

[development.md](development.md) §1.4 的"五个业务动词、四级入口靠 `stopAt`、不新增第六个动词"**是仓库现状的裁决**，描述的是今天这套导出。它不否定 2.2——两者是同一个问题的现状与目标，不是互相作废。

### 2.4 一致性登记

| # | 文档怎么说 | 代码怎么做 | 为什么这样并存 | 什么时候必须统一 |
|---|---|---|---|---|
| I-1 | 设计稿「接口签名汇总」一节：高层三动词 + 中层 `composeProject` | `sdk/api` 只有 `run`/`renderArtifact` 一套编排；`runtime` 的 `renderFrames` 是内部门面，签名与目标不同 | 设计已定稿、实现未开始：目标接口是 Phase 1 的交付物，现在就改 [development.md](development.md) §1.4 会把"要做的事"写成"已有的事" | **Phase 1 落地时同一次改动里更新 [development.md](development.md) §1.4**（动词数与停点映射），否则两处会再次分叉。统一之前，任何"再加一个高层入口"的提案仍要先过 [development.md](development.md) §1.4 那条裁决 |

## 3. 现行值 vs 目标值（两列，别混）

过程稿里出现过的数字，一半是现行值、一半是设计目标值。并排写比"哪个过期"更可判：

| 项 | 现行值（`doc/` 与代码） | 目标值与出处 | 状态 |
|---|---|---|---|
| manifest 字段 | **18**（16 必填 + `layout`/`slots` 可选），由 `npm run spec:sync` 双向比对（[development.md](development.md) §2.4.1 的字段表就是解析输入） | **18**（加 `layout` + `slots`）：设计稿的「与现有 21 原语、16 字段的关系总览」与「推翻现有契约的代价与迁移」两节；迁移方式见计划的「契约迁移三项：迁移方式 / 兼容窗口 / 回退路径 / 验证判据」一节第 1 行（`manifestVersion` 1.1.0 → 1.2.0） | **已统一（P1，2026-12-10）**：现行值已等于目标值 |
| `assets[].kind` | **13 种**（原有九种 + `character`、`timeline`、`camera-plan`、`palette`，见 `ASSET_KINDS`；按取值记引入版本 `ASSET_KIND_INTRODUCED`，1.1.0 清单声明新四种由 G4 阻断） | **13 种**（新增 `character`、`timeline`、`camera-plan`、`palette`）：设计稿的「推翻现有契约的代价与迁移」一节；迁移见计划「契约迁移三项」一节第 2 行 | **已统一（P1，2026-12-10）**：现行值已等于目标值；`shape`/`figure`/`raster-chain` 不另立 kind（前两者是 `character` 的文档形态，`raster-chain` 是内联文档） |
| 四域原语符号 | **25 个**（`packages/engine/compiler/src/primitives/builtin.ts` 的 `names()`），数值只在 [design-3d-and-game.md](design-3d-and-game.md) §9.1 给 | **25 个**（+4 个新原语，**0 个新命名空间**）：设计稿的「低层：原语（四个新增成员）与 mount 期求解通道」与「与现有 21 原语、16 字段的关系总览」两节，计入 57 个里的"4 原语" | **已统一（P3，2026-12-10）**：现行值已等于目标值；旧值 21 是设计稿写作时的读数 |
| 工作项总数 | —— | **66 = 57 + 9**（57 = 47 必须新建 + 7 需改造扩展 + 3 契约变更；9 项是 2026-12-10 demo 回填的 N1–N9）：设计稿的「工作项清单」一节 + 计划「总数的复算（唯一总数：66）」一节 | 计划口径，不是进度；57 是设计稿定稿时的读数，计划回填后为 66 |
| 门禁 | **编号 29 个 / 在役 26 道**（G22、G24、G26 已退役） | **3 道硬候选待装**：G32 造型/文档闭包、G37 参数化审计、Q3 抖动不混色；装不装由用户裁（计划「需要用户裁决的点」一节里关于硬候选那一条，Phase 5） | 未安装；判据是裁决结果，不是待办 |

## 4. 怎么引用与复核

写新设计或新任务时如果看到某个名字或数字不确定，用命令确认，不要回过程稿里找：

~~~bash
# 入口名在不在现行代码里
grep -rn '<名字>' packages doc

# 现行契约取值
grep -rn 'ASSET_KINDS\|MANIFEST_FIELDS' packages/engine/schema/src
~~~

引用过程稿时把状态一起写出来，例如"设计稿「接口签名汇总」一节（目标态，未实现）"、"设计稿「推翻现有契约的代价与迁移」一节的目标值（Phase 1 实施）"。

## 5. 维护

- 新增一份过程稿：在本页第 1 节加一行，写清"是什么 / 状态 / 已知过期部分"；**状态一栏不许留空**——"还没人核过"也要写。
- 一份过程稿的结论被采纳后：把结论写进 `doc/` 里拥有那件事的页，本页只改状态，不搬结论。
- **目标值落地时**：同一次改动里改第 3 节的"现行值"一栏、改 `doc/` 里对应的正本（契约字段表、计数口径、[gates.md](gates.md) 的卡），并把第 2.4 节的登记行标为已统一。
- 一份过程稿被彻底取代：标"已被取代"，**不删**——它的价值是证据链。
