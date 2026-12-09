# AGENTS.md — 本仓的开发与维护规范

适用对象：在本仓改代码、改测试、改门禁或改文档的 agent 与人。

本文只做三件事：把“什么问题读哪份文档”指到正确的页；写明动手前的布局、依赖、门禁与提交规矩；写明哪些事必须停下来问人。**每份文档负责的内容不在这里复述**——复述就是第二份会漂移的副本。本文出现的每条结论都带指回正本的链接或路径。

文档都在 `doc/` 下；仓库根只有本文一份 Markdown（另有 `tests/fixtures/gates/*/README.md` 是夹具说明，不属于文档体系）。

## 0. 三十秒事实

| 项 | 现状 | 唯一来源 |
|---|---|---|
| 版本 | 开发阶段，未发布；版本号只出现在 lockfile | `package.json` 与 `package-lock.json` |
| 远端 | 无。不 push、不建 PR、不打标签 | `git remote -v` |
| 门禁 | 29 道：G1–G12、G14、G15、G17–G31；G13/G16 编号保留不复用 | `packages/engine/gates/src/registry.ts` |
| 退出码 | 0 合格、10 阻断、12 不可标合格 | [architecture.md](doc/architecture.md) §4.3 |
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

**“引擎”在本文语境指三层**：画面能力层（画什么——`components/`、`components/themes/`，加上 `packages/engine/registry` 的清单与 manifest 校验）、渲染内核层（怎么画——`packages/engine/compiler/src/adapters`、`scene3d`、`game`、`postprocess` 的编码通道）、出片系统层（怎么变成一条片——`packages/engine` 的其余包与 `packages/sdk`）。**`packages/engine/` 不等于“引擎层”**：它同时装着渲染内核与出片系统，画面能力住在 `components/`。层与 L0–L9 的映射见 [architecture.md](doc/architecture.md) §2.6。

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
| `AGENTS.md` | 入口表、文档拥有者表、布局与计数口径、依赖与门禁纪律、提交与决策边界 | 流程或边界变化 |

**开发计划类内容不在本仓。** 阶段表、落地顺序、成本拆分、各阶段实施现状与取舍记录、待同步清单都归事项目录（本事项的目录名与文件由派单方给出），仓库只留指针。指针写成正文里的“事项目录 + 文件名”，**不写成 Markdown 链接**——本仓没有站点，以斜杠开头的链接会被 `docs:check` 判成站点根路径。分界判据与“什么留、什么走”的清单在 [doc-system.md](doc/doc-system.md) §8。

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

**只跑受影响的那一段**：只改文档 → `npm run md:lint` + `npm run docs:check` + `npm run docs:cases`；只改某个包 → 该包的单元测试。不要为了“证明稳定”反复跑全套，全量证据请用 `npm run ci:full` 跑一次并贴输出。

## 4. 目录布局、命名与计数口径

### 4.1 目录布局

| 目录 | 是什么 | 计不计入组件生产索引 |
|---|---|---|
| `packages/engine/{schema,registry,compiler,runtime,postprocess,validator,gates,scene3d,game}` | 九个内核包（每个子目录一个 workspace 包）：类型与契约、组件索引、编译、渲染执行、音频与封装、校验、门禁、三维建模与场景、游戏原语 | 否 |
| `packages/sdk/api`、`packages/sdk/cli` | SDK 编排与命令行（两个 workspace 包） | 否 |
| `components/<group>/<id>/` | **组件生产根**：每枚组件一个 `manifest.json` 加实现，`group` 取 §4.2 的分组之一 | **是** |
| `components/themes/<name>/` | 主题包（token 与变体） | 否 |
| `components/registry/index.json` | 组件索引，**生成物**（`npm run registry:index`） | 它是索引本身 |
| `tests/fixtures/components/` | 夹具组件（故意写坏或只用于门禁）：**不是生产组件**，`listComponents` 不扫它 | **否** |
| `tests/fixtures/{projects,gates,faults,primitives,component-roots}` | 项目、门禁两侧夹具、静默失败夹具、自定义原语与自定义根 | 否 |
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

**怎么加一枚原语**：落 `packages/engine/compiler/src/primitives/` 下的域文件（`draw.ts`／`composite.ts`／`audio.ts`／`ease.ts`／`rng.ts`），把符号登记进 `builtin.ts` 的唯一清单（清单顺序即 `names()` 的排序结果），再补 `tests/unit/compiler/primitives.test.ts` 与注入断言。原语**不发 manifest、不进 registry 索引、不参与 G4/G25/G29 审计**——它不是树节点；判据是纯函数（只吃帧号、帧率、token 名或数字，不读墙钟、不攒跨帧状态）。项目级自定义原语走 `--primitive` 受控入口，同样不进索引。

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
| **加依赖 = 改 lockfile = G27 要求附回归报告**：仓库现有脚本产不出该报告，所以加依赖前先把报告模板与校验跑通，否则依赖变更会被自己的门禁拦住 | [design-3d-and-game.md](doc/design-3d-and-game.md) §15 的“依赖变更的回归脚本”一行 | G27 |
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
| 文档本身 | [doc-system.md](doc/doc-system.md) §4–§6 | 入口表、拥有者表、`npm run docs:check` |

## 7. 门禁纪律

门禁耗时是真实成本，**重复跑同一道门禁不产生新证据**。四条规矩：

1. **同一道门禁在一次改动里只跑一次**，跑完就记结论。要再跑，先说出“哪条输入变了”。
2. **合并到 main 不构成重跑理由**。合并前后代码相同，重跑得到的是同一个结论；需要全量证据时用 `npm run ci:full` 跑一次并贴输出。
3. **发现哪条有问题，只单跑那一条**：`node --test --experimental-strip-types tests/gates/<file>.test.ts`；不要为了定位一条失败把 29 道门禁整体再跑一遍。
4. **失败优先于假绿**：任何“算不出来”“没实现”“缺阈值”都必须显式报 `needs-evidence` / `not-implemented` / `needs-threshold`，不得当成 0 或 pass。

配套约定：**断言前缀决定它该通过还是该失败**——`UT-` 单元、`CT-` 契约、`GT-` 门禁必失败、`GR-` 门禁必通过、`GN-` 门禁必须产生指定的非通过状态、`E2E-` 端到端、`SIL-` 静默失败、`REG-` 回归。定义在 [glossary.md](doc/glossary.md) §7，写新用例先选前缀，不要靠名字暗示意图。失败夹具落在 `tests/fixtures/gates/<gateId>/must-fail/` 与 `must-pass/`：门禁没有“故障必须失败”的夹具就不算门禁。编号退役后不复用（G13/G16 就是留的洞）。

## 8. 文档与代码同步

同一次改动里完成，不留“下次补”。**判断“该写进哪份”的方法**在 [doc-system.md](doc/doc-system.md) §4。

| 改了 | 必须同步 |
|---|---|
| 契约字段 | schema 源码、`contracts/*.json` 与迁移、[development.md](doc/development.md) §2 的字段表；`npm run spec:sync` 双向比对，缺一侧就失败 |
| 门禁判据 | [gates.md](doc/gates.md) §4 总表、§5 的卡片与 §2 的“输入”行（`#### G<id>` 与输入行的形状被 `tests/unit/gates/inputs.test.ts` 解析）；两侧夹具 |
| 组件数或计数口径 | [design-3d-and-game.md](doc/design-3d-and-game.md) §9.1 的实测值（唯一给数的地方）与 [requirements.md](doc/requirements.md) §8 的对外口径，并重生成 `index.json` |
| 原语集合 | `builtin.ts`、[design-3d-and-game.md](doc/design-3d-and-game.md) §8.7 的原语表与其验收标准段 |
| 目录或包 | [code-map.md](doc/code-map.md) 的包表；`docs:check` 守包清单与磁盘双向一致 |
| 实现偏离规格且不能当场统一 | [development.md](doc/development.md) §5.2 的差异登记，四列都要写：文档怎么说 / 代码怎么做 / 为什么按代码 / 证据位置。**不要悄悄改文档，也不要悄悄改代码** |
| 一条结论被实测推翻（变“未验证”） | 写进拥有那项能力页的未验证段落（3D 与游戏在 [design-3d-and-game.md](doc/design-3d-and-game.md) §15），不要留在正文里当已验证 |
| 新增“明确不做” | [non-goals.md](doc/non-goals.md)：必须写出“在哪被强制”，写不出来就不是承诺 |
| 新增、改名或删除文档 | 放 `doc/`，改本文 §1 与 §2，跑 `npm run docs:check` |
| **阶段状态变化** | **不改仓库文档**：状态归事项目录。只有能力的验收标准变了才改仓库，形式是把它落成测试编号写进拥有那项能力的页 |

## 9. 提交与分支

- **分支**：在独立工作树（`.worktrees/` 下）或功能分支上改，**不直接改 main**；合并只在验收时发生。
- **一次改动一个主题**：提交信息写清改了哪条判据、哪个契约或哪个计数口径。跨主题的改动拆成多次提交。
- **不 push、不建 PR、不打标签**：仓库没有远端，开发阶段不发布。真正发布时才打标签，且标签不参与任何判据（[non-goals.md](doc/non-goals.md)）。
- **提交前只跑受影响的那一段**（§3 的表格），全量证据用 `npm run ci:full` 一次。
- **工作树收尾要干净**：`git status --short` 应无输出；不要留调试产物、临时脚本与 `out/` 下的东西（`out/` 已 gitignore，但仍不要提交它的副本）。

## 10. 决策边界：什么必须问用户、什么自己定

**必须停下来问用户的**（问之前不要先做一半）：

| 情形 | 为什么不能自决 |
|---|---|
| 要填一个 `null` 阈值，或把 `needs-threshold` 改成具体值 | 阈值是验收口径，改它等于改承诺（[development.md](doc/development.md) §2.5 与未决项段） |
| 要改门禁判据、段归属、退役或复活某道门 | 判据是裁决结果，改它会让“哪些检查真的在阻断”重新不可判定 |
| 要改契约字段、升 planVersion、动冻结快照 | 破坏性变更需要迁移与版本裁决 |
| 要 fork 底座、加重大依赖、动 WebGL / 光栅后端 | 这些都是已裁决的边界（[non-goals.md](doc/non-goals.md)） |
| 要 push、建 PR、对外发布、改生产或分发 | 外部动作，需要明确授权 |
| 要写入仓库之外的目录（含事项目录）、发消息、删除数据 | 影响面在仓外 |
| 两个口径互相矛盾，且哪一种解释都会改变范围、验收或费用 | 由用户裁决，不要自行选一个继续 |

**自己决定的**（不必回头问，做了要在提交信息或差异登记里留下理由）：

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
