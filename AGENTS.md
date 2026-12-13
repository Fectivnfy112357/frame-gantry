# AGENTS.md — 本仓的开发与维护规范

适用对象：在本仓改代码、改测试、改门禁或改文档的 agent 与人。

本文只做三件事：把“什么问题读哪份文档”指到正确的页；写明动手前的布局、依赖、门禁与提交规矩；写明哪些事必须停下来问人。**每份文档负责的内容不在这里复述**——复述就是第二份会漂移的副本。本文出现的每条结论都带指回正本的链接或路径。

文档都在 `doc/` 下；仓库根只有本文一份 Markdown（另有 `tests/fixtures/gates/*/README.md` 是夹具说明，不属于文档体系）。

## 0. 三十秒事实

| 项 | 现状 | 唯一来源 |
|---|---|---|
| 版本 | 开发阶段，未发布；版本号只出现在 lockfile | `package.json` 与 `package-lock.json` |
| 远端 | 无。不 push、不建 PR、不打标签 | `git remote -v` |
| 门禁 | **编号 29 个 / 在役 26 道**：编号 G1–G12、G14、G15、G17–G31；G13/G16 并入其它门后留洞，G22/G24/G26 已退役，编号一律不复用 | `packages/engine/gates/src/registry.ts` 的 `GATE_IDS`（29 个编号）与 `STAGE_GATE_IDS`（在役 26 道） |
| 退出码 | 首帧实测磁盘预算超限 10、预检及渲染成功 12、诊断成功 0、装配拒绝 11、用法错误 20 | [architecture.md](doc/architecture.md) §4.3 |
| 待裁决阈值 | 未裁的项在代码里保持 `null`；门禁报 `needs-threshold` 是**正确结论**，不是待办 | `packages/engine/schema/src/threshold-defaults.ts` |
| 实施进度与阶段状态 | **不在本仓**：阶段表、落地顺序、成本、各阶段实施现状与取舍记录归事项目录，本仓只留指针（见 §2） | 事项目录的 `context.md` |

## 1. 入口表：什么问题读哪一份

先看“你会问”这一列；找到你手上的问题，读同一行的“第一页”。链接文字就是文件名，全表一致。

| 你会问 | 什么时候必须读 | 第一页 |
|---|---|---|
| 这套 SDK 要做什么、支持到哪停、什么算做过头 | 判断“该不该做 / 做到哪”之前 | [requirements.md](doc/requirements.md) |
| 为什么选这些技术；换掉行不行 | 换依赖、加库、查升级门禁 | [tech-stack.md](doc/tech-stack.md) |
| 整体怎么分层、层间契约是什么、一条渲染主线怎么走、确定性与门禁靠什么兑现 | 改跨层契约、改阶段边界、改可复现口径之前 | [architecture.md](doc/architecture.md) |
| 每道门禁的判据、输入等级、执行段、夹具与用例 | 加门禁、改判据、写失败用例 | [gates.md](doc/gates.md) |
| 我要改的东西在哪个目录、哪个包 | 动手找落点 | [code-map.md](doc/code-map.md) |
| “引擎”指哪三层、某个目录属于哪一层 | 引用“引擎层”这个词、判断目录归属之前 | [architecture.md](doc/architecture.md) §2.6 与 [code-map.md](doc/code-map.md) §1–§2 |
| 某个包里有哪些文件、导出什么、不许做什么 | 改包内实现、查文件级规格 | [development.md](doc/development.md) §1、§3 |
| 契约字段（Project / manifest / RenderPlan / fingerprint）与冻结快照 | 改调用方输入或契约 | [development.md](doc/development.md) §2 |
| 阈值取多少、哪些还没裁决 | 改判据数值、判断该报什么状态 | [threshold-defaults.ts](packages/engine/schema/src/threshold-defaults.ts) 与 [development.md](doc/development.md) §2.5 |
| 我写下的这句话该归哪份文档、要不要新开一份、章节与表格怎么改才不算改坏接口 | 动笔改文档之前 | [doc-system.md](doc/doc-system.md) |
| 怎么跑、跑哪些、哪一次要重跑 | 每次开工 | 本文 §3 与 §7 |
| 文档说的和代码不一致，按哪个 | 发现分叉时 | [development.md](doc/development.md) §5.2 |
| 为什么不做某件事、能不能加 | 想加能力、换底座、改流程之前 | [non-goals.md](doc/non-goals.md) |
| 某个术语在这里指什么 | 读懂任一份文档之前 | [glossary.md](doc/glossary.md) |
| 3D 与游戏能力的建模、场景、资产与游戏系统设计 | 动 3D / 游戏能力之前 | [design-3d-and-game.md](doc/design-3d-and-game.md) |
| `out/analysis/` 那六份过程稿是什么、其中的接口名与计数还能不能引用 | 读到旧报告、想复用其中结论之前 | [analysis-index.md](doc/analysis-index.md) |
| 发布时需要说明哪些用户可见行为变化与兼容提醒 | 准备发布说明、核对调用方迁移影响时 | [release-notes.md](doc/release-notes.md) |

**“引擎”指哪三层、每层装什么**：正本只有一处——[architecture.md](doc/architecture.md) §2.6；词条与不要用的替代词见 [glossary.md](doc/glossary.md)。这里只留一条否命题：**`packages/engine/` 目录不等于“引擎层”**（理由在架构 §2.6.3）。

**对外承诺类**：本仓 `private: true`、无远端、不分发。当前需要说清的对外面只有 Project / RenderPlan / manifest 契约与 CLI 退出码，前者在 [development.md](doc/development.md) §2 与 `packages/engine/schema/contracts/`，后者在 [architecture.md](doc/architecture.md) §4.3。
**外部强制义务**：因为不分发，本仓当前没有许可声明、漏洞披露、无障碍符合性这类分发条件义务。**开始对外分发或发布 npm 包的那一刻，这一类要先补，不能沿用“没有”**——理由记在 [non-goals.md](doc/non-goals.md)。

## 2. 每份文档拥有什么

一句话判据：改这件事时，**必须连带改的那一页**就是它的拥有者；其它地方只留链接。判断“这句话该归哪一页”的过程与反例在 [doc-system.md](doc/doc-system.md) §4。

| 文档 | 拥有的事实 | 什么时候必须更新它 |
|---|---|---|
| `doc/requirements.md` | 产品做什么、给谁、能力分层、内容槽与主题的业务要求、什么算不过拟合、组件计数的对外口径 | 目标或范围变化时（技术细节不写进来） |
| `doc/tech-stack.md` | 选了什么技术、为什么、被排除的候选、升级门禁 | 换依赖、升版本、动用被排除的候选 |
| `doc/architecture.md` | 三层视角（引擎的三层读法与包归属）、分层与边界、三份冻结契约与可信等级、阶段与失败语义、确定性口径、门禁分层与裁决原则、不变量与盲区 | 改跨层契约、改判据设计、改可复现口径 |
| `doc/gates.md` | 每道门的可执行判据、输入与等级、执行段、夹具要求、自测与改动流程 | 加门禁、改判据、改夹具策略 |
| `doc/development.md` | 文件级规格、契约字段表、阈值表、模块接口、测试策略、**规格与实现的差异登记** | 改实现规格、发现文档与实现分叉 |
| `doc/code-map.md` | 目录级职责、一次改动落到哪、唯一事实源清单 | 增删目录、新增包、换落点 |
| `doc/non-goals.md` | 明确不做的事、理由、替代、被强制的位置 | 新增或推翻一条“不做” |
| `doc/glossary.md` | 术语的唯一含义 | 新增或改名一个术语 |
| `doc/design-3d-and-game.md` | 3D 建模与场景、资产链路、游戏系统设计、四域原语的验收标准与未验证项 | 改 3D / 游戏 / 原语能力时 |
| `doc/doc-system.md` | 文档体系的判据：一份事实归谁、何时新建、引用与机器读取的规矩、检查清单与停点 | 文档增删改名、检查增删、拆分规则变化 |
| `doc/analysis-index.md` | 六份过程稿的状态、已废除的旧名、目标接口与目标契约（标未实现）、现行值与目标值对照、还能不能引用 | 新增、作废或取代一份过程稿，或某个目标值落地时 |
| `doc/release-notes.md` | 各版本面向调用方的行为变化、兼容提醒与升级动作；未发布内容标为 Unreleased | 对调用方有影响的行为变化及每次准备发布前 |
| `AGENTS.md` | 入口表、文档拥有者表、布局与计数口径、依赖与门禁纪律、开发维护规范、提交与决策边界 | 流程或边界变化 |

**开发计划类内容不在本仓。** 阶段表、落地顺序、成本拆分、各阶段实施现状与取舍记录、待同步清单都归事项目录（本事项的文件是 `development-plan.md`），仓库只留指针。指针写成正文里的“事项目录 + 文件名”，**不写成 Markdown 链接**——本仓没有站点，以斜杠开头的链接会被 `docs:check` 判成站点根路径。分界判据与“什么留、什么走”的清单在 [doc-system.md](doc/doc-system.md) §8。

## 3. 上手与命令

```bash
npm ci                 # 装工作区依赖
npm run verify         # typecheck → lint → format:check → depcruise → spec:sync → md:lint → docs:check → docs:cases → blender:verify
npm test               # L1 单元 + L2 契约（含一条 3D 端到端）
npm run test:gates     # L3 门禁（要真 Chrome）
npm run test:e2e       # L4 端到端（要真 Chrome 与 ffmpeg）
npm run ci:full        # 等价 CI 全量：按序跑上面六步，失败即停
```

完整脚本表以 `package.json` 的 `scripts` 为准，本文不复制其余脚本（复制就会漂移）。CI 入口只有 `src/tooling/scripts/ci-full.mjs` 一处，接真 CI 时调它，不要在 YAML 里重抄步骤。测试分层、mock 边界与时长预算见 [development.md](doc/development.md) §6。

**只跑受影响的那一段**：纯文档改动跑 `npm run md:lint`、`npm run docs:check`、`npm run docs:cases`；若改了 `development.md` 的契约字段表或接口形状，再跑 `npm run spec:sync`；改动含 TS/JS 时跑 `npm run format:check` 及相应代码检查。任务验收明确列出额外检查时按要求补跑。只改某个包时跑该包测试。不要反复跑全套；完整 CI 仅按 §7.2 条件运行一次并贴真实输出。

## 4. 目录布局、命名与计数口径

### 4.1 目录布局

| 目录 | 是什么 | 计不计入组件生产索引 |
|---|---|---|
| `packages/engine/{schema,det,raster,authoring,registry,compiler,runtime,postprocess,validator,gates,scene3d,game}` | 十二个内核包（每个子目录一个 workspace 包）：类型与契约（含装配文档骨架）、确定性基础、栅格适配、造型求解、组件索引、编译、渲染执行、音频与封装、校验、门禁、三维建模与场景、游戏原语 | 否 |
| `packages/sdk/api`、`packages/sdk/cli` | SDK 编排与命令行（两个 workspace 包） | 否 |
| `components/<group>/<id>/` | **组件生产根**：每枚组件一个 `manifest.json` 加实现，`group` 取 §4.2 的分组之一 | **是** |
| `components/themes/<name>/` | 主题包（token 与变体） | 否 |
| `components/registry/index.json` | 组件索引，**生成物**（`npm run registry:index`） | 它是索引本身 |
| `tests/fixtures/components/` | 夹具组件（故意写坏或只用于门禁）：**不是生产组件**，`listComponents` 不扫它 | **否** |
| `tests/fixtures/{assemblies,gates,component-roots}` | 装配输入、门禁两侧夹具与自定义组件根 | 否 |
| `src/tooling/{scripts,data}` | 仓库级脚本（不参与运行时）与其数据表 | 否 |
| `doc/` | 文档体系，每份文档一个拥有者（§2） | 否 |
| `out/` | 运行期产物，已 gitignore | 否 |

层级归属与“我要改一件事先动哪里”的速查表在 [code-map.md](doc/code-map.md) §1–§3；本文不重复落点。**包的增减必须同时改 `doc/code-map.md` 的包表**，否则 `npm run docs:check` 会因包清单与磁盘不一致而失败。

### 4.2 命名

| 对象 | 规矩 | 唯一产源或判据 |
|---|---|---|
| 包名 | 前缀 `@framegantry/`（本文写作包前缀）只允许在 `packages/engine/schema/src/naming.ts` 出现字面量，其它位置一律引用它 | `CT-SCHEMA-09` |
| 组件 id | `<group>.<name>`，且目录名必须等于 `name`：`components/layouts/title-card/` ↔ `layout.title-card` | `CT-MANIFEST-02` 与 G4 |
| 组件分组 | 8 个，白名单是 `packages/engine/registry/src/loader.ts` 的 `COMPONENT_GROUPS`：`atoms`、`effects`、`shots`、`segments`、`layouts`、`dataviz`、`hud`、`shared`。`assets` 不是组件分组（资产是清单里 `assets[].path` 声明的文件）；`shared` 目前只在白名单里，磁盘上还没有这个目录 | `COMPONENT_GROUPS` |
| 原语名 | `<命名空间>.<成员>`，命名空间封闭为 `draw`、`composite`、`audio`、`det`；越界或重名在注册期就失败 | `packages/engine/compiler/src/primitives/registry.ts` |
| 文件 | 不改名就改不坏引用的地方才用描述名；门禁文件一律 `g<id>-<主题>.ts`，落在段目录下 | [code-map.md](doc/code-map.md) §3 |

### 4.3 组件与原语的注册与计数口径

**怎么加一枚组件**（四步，缺一步都会被门禁或索引拦下）：

1. 建 `components/<group>/<id>/manifest.json` 与 `src/index.ts`；manifest 字段按 [development.md](doc/development.md) §2.4.1 的字段表，每个字段都要有消费方（G25 会判“字段无消费方”）。
2. 跑 `npm run registry:index` 重生成 `components/registry/index.json`。**不要手改它**；索引与磁盘不一致会被索引同步判据拦。
3. 组件自带外观、颜色与材质参数一律来自主题 token（G29 会审）；不得 import 任何 `packages/*`（见 §5）。
4. 跑受影响的测试子集：该组件的契约测试、`npm run test:gates` 里 G4/G25 相关用例；新增能力若改变计数，按下面一段同步文档。

**怎么加一枚原语**：落 `packages/engine/compiler/src/primitives/` 下的域文件（`draw.ts`／`composite.ts`／`audio.ts`／`ease.ts`／`rng.ts`），把符号登记进 `builtin.ts` 的唯一清单（清单顺序即 `names()` 的排序结果），再补 `tests/unit/compiler/primitives.test.ts` 与注入断言。原语**不发 manifest、不进 registry 索引、不参与 G4/G25/G29 审计**——它不是树节点；判据是纯函数（只吃帧号、帧率、token 名或数字，不读墙钟、不攒跨帧状态）。组件仅能使用宿主注入的内建原语。

**计数口径**（两套基数并存，跨口径比较一律以 [requirements.md](doc/requirements.md) §8 的「20–40 个通用高级组件」规模目标为准）：

| 口径 | 含义 | 现在怎么算 |
|---|---|---|
| 成品组件口径（对外报数用这个） | 通用高级组件，**不含原子、不含样片与门禁夹具** | `components/registry/index.json` 条目数减去 `granularity: atom` 与样片/夹具条目 |
| registry 索引口径 | 索引里的全部条目 | `index.json` 的 `entries` 长度，按模态分 `dom` / `three` / `pixi` |
| 五批交付合计口径 | 分批交付的合计，**含批三的栅格原子与批次间复用的既有成品** | 成品 + 栅格原子 |
| 原语口径 | 四域原语符号，**不进索引、不计入任何组件数** | `builtin.ts` 的符号数 |

**本文不给数值**：当前实测值与两套基数的构成解释只有一处——[design-3d-and-game.md](doc/design-3d-and-game.md) §9.1。数值随入库变化，抄到这里就会与它漂移；对外规模目标那一句在 [requirements.md](doc/requirements.md) §8。**索引与磁盘必须一致**，判据是重生成 `index.json` 后差异为空——不要用「核对字段集合」代替重生成。新增组件使数值变化时，同一次改动里改 design 的实测值与 requirements 的对外口径核对项。

## 5. 依赖规则

层间禁入各有唯一机器判据，**不要在文档或 ESLint 里写第二份规则**（`eslint.config.js` 开头已说明理由）。

| 规则 | 唯一判据 | 谁在跑 |
|---|---|---|
| **组件不得 import 运行时**，也不得 import 任何 `packages/*`、`node:` 内置模块或宿主依赖：能力只能从注入的 `ctx` 取 | `.dependency-cruiser.cjs` 的 `forbidden` 数组（条数以它为准） | `npm run depcruise` 与 `tests/unit/deps` |
| 后处理不回写帧、校验器不改产物、L1–L7 不依赖门禁、资产层不感知 Project | 同上 | 同上 |
| **加依赖 = 改 lockfile = G27 要求附回归报告**：用 `npm run regression:deps` 运行四项回归并生成报告，失败时保留原报告 | [design-3d-and-game.md](doc/design-3d-and-game.md) §15 的“依赖变更的回归脚本”一行 | G27 |
| 直接依赖不 fork，动内核只走 `patch-package` 薄补丁并单独立项 | [non-goals.md](doc/non-goals.md) | 评审与 lockfile |

**生成物不得手改**：`components/registry/index.json` 用 `npm run registry:index`，`packages/engine/schema/src/json-schema/*.json` 用 `npm run gen:schema`。`packages/engine/schema/contracts/*.json` 是冻结快照，改它必须配 `packages/engine/schema/src/migrations.ts` 的迁移（见 [development.md](doc/development.md) §2）。

## 6. 改代码前读什么（按改动类型）

| 改动类型 | 先读 | 连带必须同步 |
|---|---|---|
| 门禁判据或某道门的实现 | [gates.md](doc/gates.md) §3–§5 与 [architecture.md](doc/architecture.md) §6 | `tests/fixtures/gates/<gateId>/must-fail/` 与 `must-pass/`、门禁自测用例 |
| 契约字段（Project / manifest / RenderPlan） | [development.md](doc/development.md) §2 与 [architecture.md](doc/architecture.md) §3 | schema 源码、`contracts/*.json`、字段表与迁移 |
| 阈值或数值常量 | `threshold-defaults.ts` | [development.md](doc/development.md) §2.5 |
| 某个包的内部实现 | [code-map.md](doc/code-map.md) 的落点表与 [development.md](doc/development.md) §1.x | 该包的类型与测试 |
| 新增组件 | [development.md](doc/development.md) §3.3 与 [gates.md](doc/gates.md) 的 G4/G25 | 组件目录、`npm run registry:index`、计数口径（§4.3） |
| 新增原语或项目级自定义组件目录 | [development.md](doc/development.md) §3.5 与 [design-3d-and-game.md](doc/design-3d-and-game.md) §8.7 | `primitives/`、`builtin.ts`、`tests/unit/{compiler,registry,postprocess}/` |
| 主题或 token | [development.md](doc/development.md) §3.4 与 G29 | `components/themes/<name>/` |
| 渲染启动参数或帧捕获 | [development.md](doc/development.md) §3.7 与 G11 | `packages/engine/runtime/src/argv.ts`（唯一构造点） |
| 音频与封装 | [development.md](doc/development.md) 的 postprocess 小节 | `packages/engine/postprocess/` |
| CLI 参数与退出码 | [development.md](doc/development.md) §3.1 与 [architecture.md](doc/architecture.md) §4.3 | `packages/sdk/cli/src/index.ts` |
| 改 SDK 对外导出（`packages/sdk/api`） | [development.md](doc/development.md) §1.4 的公共导出与 [development.md](doc/development.md) §3.1 的命令行规格 | CLI 的帮助与退出码、[architecture.md](doc/architecture.md) §4.3、[glossary.md](doc/glossary.md) 里的产物词条 |
| 改测试或夹具 | [development.md](doc/development.md) §6 的分层与命名、[gates.md](doc/gates.md) §6 的夹具要求 | 用例前缀（本文 §7.4）、两侧夹具、`src/tooling/data/docs-case-gaps.json` 的登记 |
| 改 3D 场景 / 模型 / 游戏的描述契约 | [design-3d-and-game.md](doc/design-3d-and-game.md) §4–§6，以及 [design-3d-and-game.md](doc/design-3d-and-game.md) §10.3 的清单契约变更 | `packages/engine/schema` 的类型与迁移、`scene3d`、[glossary.md](doc/glossary.md) 的 ModelDoc / SceneDoc / GameDoc 三个词条 |
| 改计数口径或入库一批组件 | [design-3d-and-game.md](doc/design-3d-and-game.md) §9.1（**唯一给数处**）与本文 §4.3 | `npm run registry:index`、[requirements.md](doc/requirements.md) §8 的对外口径 |
| 改装配渲染与调色 | [architecture.md](doc/architecture.md) §4.3 | `packages/sdk/api/src/assembly-render.ts` 与 CLI 的 `framesDir` |
| 改过程稿（`out/analysis/`） | [analysis-index.md](doc/analysis-index.md) 的状态栏 | 作废或取代一份就必须改索引；目标值落地时同一次改动改索引的「现行值」与对应正本 |
| 文档本身 | [doc-system.md](doc/doc-system.md) §4–§6 | 入口表、拥有者表、`npm run docs:check` |

### 开发闭环：能力、门禁与契约

按下列步骤执行。门禁技术决定由开发者或执行 agent 按 §10 自行裁定。遇到 §10 保留给用户的事项，只暂停受影响的动作。详细规格分别归 [requirements.md](doc/requirements.md)、[architecture.md](doc/architecture.md)、[development.md](doc/development.md) 与 [gates.md](doc/gates.md)。

**新增一项能力**

1. 核对 [requirements.md](doc/requirements.md) 的范围与 [non-goals.md](doc/non-goals.md)；确定是组件、主题、原语、SDK/API 或引擎内部能力后，按 [code-map.md](doc/code-map.md) 找唯一落点。不得仅为某部片或某个组件开特例。
2. 实现前在 `doc/development.md` 补文件/接口规格和可观察验收条件；跨层边界改变时更新 `doc/architecture.md`；改变用户可见兼容行为时同次更新 `doc/release-notes.md`。
3. 按包既有约定补 `UT-`/`CT-`。新增门禁判据另走下方流程。组件按 §4.3 注册并重生成索引；原语登记进 `builtin.ts`，不得混进组件索引。
4. 同一改动同步文档、测试编号和生成物；先跑受影响的包测试/契约测试，再跑共享生产模块触发的必要套件。不得把设计决定写成已验证。

**新增一道门禁或改判据**

1. 先定位缺陷产生的位置。能由接口、编译器或求解器直接保证的行为，在该处修复。需要独立核验时优先补齐已有门禁，避免重复检查。
2. 按 [architecture.md](doc/architecture.md) §6 判断是否需要新增门。按 [gates.md](doc/gates.md) §9 写清输入来源、失败语义、适用入口和成本。只对明确违反约束的行为阻断，缺证据或阈值时按 §7.3 报告。不得把推荐值自行升级为硬限制，也不得为通过测试放宽判据。
3. 在 `doc/gates.md` 同步总表、输入表及对应门卡；实现和测试使用同一编号。每门补 `tests/fixtures/gates/<gateId>/must-fail/` 与 `must-pass/` 两侧；X 类否定断言补正向信号证据，D 类覆盖豁免；补门禁自测并同步 `docs-case-gaps.json`。编号退役留洞、不复用。
4. 只运行受影响门禁及自测；命中 §7.2 共享生产模块或 scripts/依赖时，再按 §7.2 跑一次适用的全量套件。

**契约字段、迁移与版本栅栏**

1. 先读 [architecture](doc/architecture.md) 的契约演进章节与 [development](doc/development.md) §2；列明消费者、兼容影响和变更类别。语义变更、删除或破坏性变更须先取得版本裁决。
2. 在 schema 源码改类型与校验，更新 `version.ts` 的适用契约版本；运行 `npm run gen:schema`，更新 `contracts/*.json` 冻结快照，并在 `migrations.ts` 登记显式迁移路径、`breaking` 理由和说明。没有登记迁移路径必须拒绝，不做 best-effort 解析。
3. 同次更新 `development.md` §2 字段表、必要的架构契约演进章节 与 `release-notes.md`；确保 `spec:sync` 双向无差异，为迁移前/后及无迁移路径补契约/回归测试，并按 G30 版本栅栏验证，不以改快照绕过。

**文档与用例编号同步**

1. 写测试前按 [glossary.md](doc/glossary.md) §7 选 `UT-`、`CT-`、`GT-`、`GR-`、`GN-`、`E2E-`、`SIL-` 或 `REG-`；测试名首部写编号，一个编号只覆盖一个判据主题。
2. 在测试中落实编号；在 `gates.md`、`development.md` 或能力页引用时逐字一致。编号退役不复用。
3. 完成后跑 `npm run docs:cases`；确属尚无测试的规格项，登记 `src/tooling/data/docs-case-gaps.json` 并说明理由，测试落地后同次删除登记。新增/改名/删除文档时，按 [doc-system.md](doc/doc-system.md) 同步入口表、拥有者表、拆分/守护表和检查清单。

## 7. 开发维护规范：工作树、门禁、失败语义、用例与句子

本章是**可执行的操作规程**：照着做就够，不必回问。它和 §8（文档同步矩阵）、§9（提交与分支）、§10（决策边界）合起来是本仓的维护规程——四节各拥有自己的规矩，**互不重述**，需要时互相指。

### 7.1 工作树纪律

改**被跟踪的产品代码**（`packages/**`、`components/**`、`src/tooling/**`、`tests/**`、`package.json`）时：

```bash
git worktree add .worktrees/<主题>-<YYYYMMDD> -b <分支名>   # 从当前 HEAD 切
cd .worktrees/<主题>-<YYYYMMDD>
```

- 在**工作树里**改，不直接改主目录：主目录保持成可随时对照的干净基线。
- **只改文档**（`doc/**`、`AGENTS.md`）**不进工作树**：文档没有“跑起来才验证”的部分，多一个工作树只多一次合并。
- 开工第一步 `git status --short` **必须是空的**；有输出先问清是谁的改动，不要盖。
- 收尾 `git status --short` **必须仍是空的**：不留调试产物、临时脚本与 `out/` 副本（`out/` 已 gitignore，但仍不要提交它的副本）。
- 最后一条回复写清**工作树路径与分支名**；合并只在验收时发生（§9）。

### 7.2 门禁只跑一次

门禁耗时是真实成本，**重复跑同一道门禁不产生新证据**。五条，写死：

1. **同一道门禁、同一套全量门禁，在一次核对里只跑一次。** 跑完就把命令、退出码、用例数与耗时贴出来，之后按这份输出判，不按记忆判。
2. **开发方已经跑过并通过的，核对方与后续步骤一律不重跑**：只读它贴出的真实输出与日志。**合并到 main、收尾再确认、换目录**都不构成重跑理由——三者都不改变输入。
3. **发现哪一条有问题，只单跑那一条**，并在跑之前**先说清**：跑哪条、达到什么条件就停（例：「跑到退出码 10 且 `verdicts.json` 里出现 `G6/HOST-MISMATCH` 就停」）。`node --test --experimental-strip-types tests/gates/<file>.test.ts`。
4. **只有一种情况跑一次全量**：改动落在**被多套测试共用的生产模块**（`packages/engine/{schema,compiler,runtime,registry}`、`packages/sdk/api` 这类被两个以上套件 import 的模块），或改了 `package.json` 的 scripts 与依赖。跑完给**实测数字**（各套用例数、耗时），不给形容词。
5. **重跑的唯一正当理由是“输入变了”**，而且要说出变了哪条输入（改了哪个文件、升了哪个版本、换了哪台机器）。

### 7.3 失败优先于假绿

- `needs-evidence` / `not-implemented` / `needs-threshold` 必须显式报出来，**不得当成 0、不得当成 pass**，也不得写成「大部分绿」「基本通过」——这三句在本文里等于没有结论。
- 门禁没有「故障状态下必须失败」的夹具，就不算门禁（§7.4）。
- 跳过要附代价说明：跳过哪一项、为什么跳、它本来能证明什么。
- **测试全绿而现象仍在**：按用户的实际入口复现，查测试漏掉了什么，不许以“测试是绿的”结案。
- 说「通过」必须给得出退出码与用例数；没有实测就写「未验证」，两者不许混。

### 7.4 用例前缀与故障夹具

**前缀决定它该红还是该绿**，不靠名字暗示意图。定义在 [glossary.md](doc/glossary.md) §7，写新用例先选前缀：

| 前缀 | 这条用例必须是 | 前缀 | 这条用例必须是 |
|---|---|---|---|
| `UT-` | 单元测试通过 | `GN-` | 门禁必须产生**指定的非通过状态**（`not-implemented`/`needs-threshold`/`needs-evidence`/`warn`） |
| `CT-` | 契约测试通过 | `E2E-` | 端到端通过（真 Chrome、真 HyperFrames 产物） |
| `GT-` | 门禁**必须失败**（block） | `SIL-` | 静默失败被拦住 |
| `GR-` | 门禁**必须通过** | `REG-` | 回归基线一致 |

三条配套要求：

1. **两侧夹具**：每道门在 `tests/fixtures/gates/<gateId>/` 下有 `must-fail/` 与 `must-pass/`；合法基线不通过的反向用例同样必须有，否则门禁会写成“什么都拦”。
2. **否定式断言要有正向夹具**：断言「日志中不得出现 X」时，必须有一份夹具证明锁定版本仍会发出 X，否则上游换措辞后这道门静默变成空操作。
3. **编号退役不复用**：G13、G16 是留的洞，G22、G24、G26 也留洞；用例编号同理，退役后不许把旧号发给新用例。

文档里写的用例编号必须**查得到**，或登记进 `src/tooling/data/docs-case-gaps.json` 并写清理由（`npm run docs:cases` 判这一条，过期登记与孤儿登记都失败）。

### 7.5 三类不许写的句子

| 类型 | 长什么样 | 改法 |
|---|---|---|
| **把设计决定写成已验证** | 「已落地」「已通过」「已验证」，而后面既没有测试编号、也没有输出或证据位置 | 标〔设计决定〕，或补上证据编号／`文件#/指针`；给不出证据就只能写“设计意图” |
| **把未验证项写成已达成** | 把“缺什么观测才叫验证过”的条目从未验证段落搬进正文，当成已完成的事实 | 留在拥有该能力的页的未验证段落（3D 与游戏在 [design-3d-and-game.md](doc/design-3d-and-game.md) §15），正文只留一句指向它 |
| **换了指标的论证** | 用「代码行数下降」证明「填文档比画 canvas 容易」——行数变化与“哪种工作更容易”不是同一命题；同理，用“用例数变多”证明“质量变高” | 删掉。要论证“更容易”，只能给完成同一件事的实际步骤数、返工次数与失败率 |

**这一章之外，还有一条同样硬**：文档同步矩阵的唯一正本在 §8，改契约字段、改门禁判据、改包、改原语集合、改组件数，都要按那张表同一次改完，不留“下次补”。

### 7.6 验证分支与知识回收

能力不确定性高（换库、换渲染路径、新表达模型）时，先在临时分支做**最小验证**；验证完只回收知识，不回收代码：

1. **验证分支允许粗糙**：可以不跑门禁、不写单测、只留 demo 脚本。三条底线不变——不改生产分支、不把验证对象做成引擎特例、不把外部数据写死进代码或仓库。
2. **验证完先补设计文档，再谈并入**：长期有效的结论（能力面与缺口、度量口径、选型与理由、可达性上限）写进拥有它的文档；落地顺序、阶段现状、成本拆分留在事项目录（分界见 §2）。
3. **文档里必须标状态**：验证分支上的实现写「验证分支实现，main 未包含」，给出分支名与提交号；不许写成「已落地」「已验证可用」。脚本判据不是 CI 用例，不算覆盖率。
4. **并入是重写，不是 cherry-pick**：按设计文档落成正式落点（包、契约、门禁夹具），补 `UT-`/`CT-` 用例与两侧夹具，并按 §8 的同步矩阵同一次改完文档。验证分支的目录结构（如 `src/tooling/demo/`）不原样搬进 main。
5. **验证失败也要回收**：被推翻的结论写进拥有该能力页的未验证段落，写清「原来怎么判、实测是什么、为什么改」。删掉旧结论不留记录，下一个人会重踩。

理由只有一条：验证分支的代码是**证据**，不是产品。把证据当产品合并，等于把「没跑门禁、没有单测、没有契约」的东西带进主干——而它之所以能跑通，恰恰是因为绕开了这些约束。

## 8. 文档同步矩阵：改什么、连改哪几份

同一次改动里完成，不留“下次补”。**判断“该写进哪份”的方法**在 [doc-system.md](doc/doc-system.md) §4。

| 改了 | 必须同步 |
|---|---|
| 契约字段 | schema 源码、`contracts/*.json` 与迁移、[development.md](doc/development.md) §2 的字段表；`npm run spec:sync` 双向比对，缺一侧就失败 |
| 门禁判据 | [gates.md](doc/gates.md) §4 总表、§5 的卡片与 §2 的“输入”行（`#### G<id>` 与输入行的形状被 `tests/unit/gates/inputs.test.ts` 解析）；两侧夹具 |
| 组件数或计数口径（含原语符号数） | [design-3d-and-game.md](doc/design-3d-and-game.md) §9.1 的实测值（**唯一给数的地方**）与 [requirements.md](doc/requirements.md) §8 的对外口径，并 `npm run registry:index` 重生成索引。其它任何页只写“怎么算、去哪看”，**不写数字** |
| 原语集合 | `builtin.ts`、[design-3d-and-game.md](doc/design-3d-and-game.md) §8.7 的原语表与其验收标准段 |
| 目录或包 | [code-map.md](doc/code-map.md) 的包表；`docs:check` 守包清单与磁盘双向一致 |
| 实现偏离规格且不能当场统一 | [development.md](doc/development.md) §5.2 的差异登记，四列都要写：文档怎么说 / 代码怎么做 / 为什么按代码 / 证据位置。**不要悄悄改文档，也不要悄悄改代码** |
| 一条结论被实测推翻（变“未验证”） | 写进拥有那项能力页的未验证段落（3D 与游戏在 [design-3d-and-game.md](doc/design-3d-and-game.md) §15），不要留在正文里当已验证 |
| 新增“明确不做” | [non-goals.md](doc/non-goals.md)：必须写出“在哪被强制”，写不出来就不是承诺 |
| 新增、改名或删除文档 | 放 `doc/`，改本文 §1 与 §2、[doc-system.md](doc/doc-system.md) §2 与 §3.2，跑 `npm run docs:check` |
| 某项选型、依赖或某段“已落地 / 未实测”的状态变化 | [tech-stack.md](doc/tech-stack.md) 对应小节 + 拥有那项能力的页（3D 与游戏在 [design-3d-and-game.md](doc/design-3d-and-game.md) §15 的未验证段落）。状态与证据编号一起改，只改一边就是下一条“设计决定写成已验证” |
| 新增、作废或取代一份过程稿 | [analysis-index.md](doc/analysis-index.md) 的状态栏（索引进 `docs:check` 覆盖，但「状态是否为真」仍归评审） |
| **阶段状态变化** | **不改仓库文档**：状态归事项目录。只有能力的验收标准变了才改仓库，形式是把它落成测试编号写进拥有那项能力的页 |

## 9. 提交与分支

- **改动落点**：改跟踪的产品代码按 §7.1 用独立工作树；纯文档改动可在当前仓库目录直接做。提交前核对 `git diff --check`、`git diff --stat` 和完整 diff，只提交本任务文件。
- **本地提交**：按主题提交，提交信息说明改了哪条判据、哪个契约或哪个文档体系决策。提交前跑受影响检查；提交后确认 `git status --short` 干净并记录提交号。
- **本地合并**：工作树分支只在任务验收/授权后合入本地 `main`；先确认目标分支与工作区状态，使用普通 merge 保留分支历史，解决冲突后核对合并 diff。合并不构成重跑已通过门禁的理由。纯文档任务可按任务约定直接提交本地 `main`。
- **不 push、不建 PR、不建 git 标签**：本仓不对外推送；本地提交/合并不授权远端动作，也不创建标签。
- **检查只跑一次**：按 §3 与 §7.2 运行受影响检查；完整 CI 仅在 §7.2 条件成立时跑一次，并贴真实输出。
- **收尾判据**：`git status --short` 无输出；不留临时文件或未跟踪调试产物。

## 10. 决策边界：什么必须问用户、什么自己定

**必须停下来问用户的**（问之前不要先做一半）：

| 情形 | 为什么不能自决 |
|---|---|
| 要填一个 `null` 阈值，或把 `needs-threshold` 改成具体值 | 阈值是验收口径，改它等于改承诺（[development.md](doc/development.md) §2.5 与未决项段） |
| 要改契约字段、升 planVersion、动冻结快照 | 破坏性变更需要迁移与版本裁决 |
| 要 fork 底座、加重大依赖、动 WebGL / 光栅后端 | 这些都是已裁决的边界（[non-goals.md](doc/non-goals.md)） |
| 要 push、建 PR、对外发布、改生产或分发 | 外部动作，需要明确授权 |
| 要写入仓库之外的目录（含事项目录）、发消息、删除数据 | 影响面在仓外 |
| 两个口径互相矛盾，且哪一种解释都会改变范围、验收或费用 | 由用户裁决，不要自行选一个继续 |

**自己决定的**（不必回头问，做了要在提交信息或差异登记里留下理由）：

- 门禁技术裁定由开发者或执行 agent 负责，包括新增或修改判据、选择证据来源与执行段、分配新编号、合并、退役和恢复检查能力。遵守 §6 的实现与测试流程、§7.4 的编号规则和 §8 的同步矩阵。用户明确排除的能力不得自行恢复。若决定同时改变产品范围、用户验收标准、全局未决阈值、冻结契约或授权成本，仍按上表处理。开发自测不代替用户的正式验收决定。
- 实现细节：函数拆分、内部类型、错误消息措辞、测试组织方式。
- 落点选择：按 [code-map.md](doc/code-map.md) 的落点表能唯一确定的，直接落。
- 文档措辞与结构：按 [doc-system.md](doc/doc-system.md) 的判据能唯一确定的，直接改。
- 执行节奏：先跑哪条测试、怎么分提交、在同一主题内怎么分批。
- 派单方（本事项是 Bunny）安排的执行细节：先做哪一块、工作树怎么切、进度怎么记——这些是执行决策，不回问用户。

## 11. 文档检查

命令与「守什么、没证明什么」的逐条登记只有一处：[doc-system.md](doc/doc-system.md) §7。**不要在这里或任何文档正文里再写一份**——覆盖关系有两份登记就会漂移。

两条最容易踩的：`npm run docs:check` 只证明路径、入口覆盖、章节号与包清单一致，**不证明内容为真**；`npm run docs:cases` 只认 `GT-`、`GR-`、`GN-`、`E2E-` 四类前缀。检查没覆盖的归评审，判断「这件事该由哪一页赢」看 §2。

## 12. 本文自身

本文是入口页，不是内容的拥有者。新增内容先问：这是“问题到文档的指向”、“动手前必须遵守的规矩”，还是“某份文档该拥有的事实”？只有前两者写在这里；第三种写进拥有它的那一页。
