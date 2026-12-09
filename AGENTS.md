# AGENTS.md — 本仓的开发与维护规范

适用对象：在本仓改代码、改测试、改门禁或改文档的 agent 与人。
本文只做两件事：把「什么问题读哪份文档」指到正确的页；写明改代码前必须遵守的边界与流程。
**每份文档负责的内容不在这里复述**——复述就是第二份会漂移的副本。本文出现的每条结论都带指回正本的链接或路径。

文档都在 `doc/` 下；仓库根只有本文一份 Markdown（另有 `tests/fixtures/gates/g30/README.md` 是夹具说明，不属于文档体系）。

## 0. 三十秒状态

| 项 | 现状 | 唯一来源 |
|---|---|---|
| 版本 | 开发阶段，未发布；版本号只出现在 lockfile | `package.json` 与 `package-lock.json` |
| 远端 | 无。不 push、不建 PR、不打标签 | `git remote -v` |
| 门禁 | 29 道：G1–G12、G14、G15、G17–G31；G13/G16 编号保留不复用 | `packages/engine/gates/src/registry.ts` |
| 实现进度 | Phase 0–E 已验收；未做项与偏离项见开发文档 §5.7.1、§7 | 测试输出与 §5.7.1 |
| 待裁决阈值 | 未裁的项在代码里保持 `null`；门禁报 `needs-threshold` 是**正确结论**，不是待办 | `packages/engine/schema/src/threshold-defaults.ts` |

## 1. 入口表：什么问题读哪一份

先看「你会问」这一列；找到你手上的问题，读同一行的「第一页」。链接文字就是文件名，全表一致。

| 你会问 | 什么时候必须读 | 第一页 |
|---|---|---|
| 这套 SDK 要做什么、支持到哪停、什么算做过头 | 判断「该不该做 / 做到哪」之前 | [requirements.md](doc/requirements.md) |
| 为什么选这些技术；换掉行不行 | 换依赖、加库、查升级门禁 | [tech-stack.md](doc/tech-stack.md) |
| 整体怎么分层、层间契约是什么、一条渲染主线怎么走、确定性与门禁靠什么兑现 | 改跨层契约、改阶段边界、改可复现口径之前 | [architecture.md](doc/architecture.md) |
| 每道门禁的判据、输入等级、执行段、夹具与用例 | 加门禁、改判据、写失败用例 | [gates.md](doc/gates.md) |
| 我要改的东西在哪个目录、哪个包 | 动手找落点 | [code-map.md](doc/code-map.md) |
| 「引擎」指哪三层、某个目录属于哪一层 | 引用「引擎层」这个词、判断目录归属之前 | [architecture.md](doc/architecture.md) §2.6 与 [code-map.md](doc/code-map.md) §1–§2 |
| 某个包里有哪些文件、导出什么、不许做什么 | 改包内实现、查文件级规格 | [development.md](doc/development.md) §1、§3 |
| 契约字段（Project / manifest / RenderPlan / fingerprint）与冻结快照 | 改调用方输入或契约 | [development.md](doc/development.md) §2 |
| 阈值取多少、哪些还没裁决 | 改判据数值、判断该报什么状态 | [threshold-defaults.ts](packages/engine/schema/src/threshold-defaults.ts) 与 [development.md](doc/development.md) §2.5 |
| 怎么跑、跑哪些、门禁怎么跑 | 每次开工 | 本文 §3 |
| 文档说的和代码不一致，按哪个 | 发现分叉时 | [development.md](doc/development.md) §5.7.1 |
| 为什么不做某件事、能不能加 | 想加能力、换底座、改流程之前 | [non-goals.md](doc/non-goals.md) |
| 某个术语在这里指什么 | 读懂任一份文档之前 | [glossary.md](doc/glossary.md) |
| 3D 与游戏能力的建模、场景、资产与游戏系统设计 | 动 3D / 游戏能力之前 | [design-3d-and-game.md](doc/design-3d-and-game.md) |

**「引擎」在本文语境指三层**：画面能力层（画什么——`components/`、`components/themes/`，加上 `packages/engine/registry` 的清单与 manifest 校验）、渲染内核层（怎么画——`packages/engine/compiler/src/adapters`、`scene3d`、`game`、`postprocess` 的编码通道）、出片系统层（怎么变成一条片——`packages/engine` 的其余包与 `packages/sdk`）。**`packages/engine/` 不等于「引擎层」**：它同时装着渲染内核与出片系统，画面能力住在 `components/`。层与 L0–L9 的映射见 [architecture.md](doc/architecture.md) §2.6。

**对外承诺类**：本仓 `private: true`、无远端、不分发。当前需要说清的对外面只有 Project / RenderPlan / manifest 契约与 CLI 退出码，前者在 [development.md](doc/development.md) §2 与 `packages/engine/schema/contracts/`，后者在 [architecture.md](doc/architecture.md) §4.3。
**外部强制义务**：因为不分发，本仓当前没有许可声明、漏洞披露、无障碍符合性这类分发条件义务。**开始对外分发或发布 npm 包的那一刻，这一类要先补，不能沿用「没有」**——理由记在 [non-goals.md](doc/non-goals.md)。

## 2. 每份文档拥有什么

一句话判据：改这件事时，**必须连带改的那一页**就是它的拥有者；其它地方只留链接。

| 文档 | 拥有的事实 | 什么时候必须更新它 |
|---|---|---|
| `doc/requirements.md` | 产品做什么、给谁、能力分层、内容槽与主题的业务要求、什么算不过拟合 | 目标或范围变化时（技术细节不写进来） |
| `doc/tech-stack.md` | 选了什么技术、为什么、被排除的候选、升级门禁 | 换依赖、升版本、动用被排除的候选 |
| `doc/architecture.md` | 三层视角（引擎的三层读法与包归属）、分层与边界、三份冻结契约与可信等级、阶段与失败语义、确定性口径、门禁分层与裁决原则、不变量与盲区 | 改跨层契约、改判据设计、改可复现口径 |
| `doc/gates.md` | 每道门的可执行判据、输入与等级、执行段、夹具要求、自测与改动流程 | 加门禁、改判据、改夹具策略 |
| `doc/development.md` | 文件级规格、契约字段表、阈值表、模块接口、分阶段计划、测试策略、实施现状与口径差异 | 改实现规格、发现文档↔实现分叉 |
| `doc/code-map.md` | 目录级职责、一次改动落到哪、唯一事实源清单 | 增删目录、新增包、换落点 |
| `doc/non-goals.md` | 明确不做的事、理由、替代、被强制的位置 | 新增或推翻一条「不做」 |
| `doc/glossary.md` | 术语的唯一含义 | 新增或改名一个术语 |
| [doc/design-3d-and-game.md](doc/design-3d-and-game.md) | 3D 建模与场景、资产链路、游戏系统设计 | 由该主题的维护者更新；本文不代写 |
| `AGENTS.md` | 入口表、文档拥有者表、开发维护规范 | 文档增删改名、流程或边界变化 |

## 3. 上手与命令

```bash
npm ci                 # 装工作区依赖
npm run verify         # typecheck → lint → format:check → depcruise → spec:sync → md:lint → docs:check
npm test               # L1 单元 + L2 契约
npm run test:gates     # L3 门禁（要真 Chrome）
npm run test:e2e       # L4 端到端（要真 Chrome 与 ffmpeg）
npm run ci:full        # 等价 CI 全量：按序跑上面六步，失败即停
```

完整脚本表以 `package.json` 的 `scripts` 为准，本文不复制其余脚本（复制就会漂移）。CI 入口只有 `src/tooling/scripts/ci-full.mjs` 一处，接真 CI 时调它，不要在 YAML 里重抄步骤。测试分层、mock 边界与时长预算见 [development.md](doc/development.md) §6。

## 4. 改代码前读什么（按改动类型）

| 改动类型 | 先读 | 连带必须同步 |
|---|---|---|
| 门禁判据或某道门的实现 | [gates.md](doc/gates.md) §3–§5 + [architecture.md](doc/architecture.md) §6 | `tests/fixtures/gates/<gateId>/must-fail/` 与 `must-pass/`、门禁自测用例 |
| 契约字段（Project / manifest / RenderPlan） | [development.md](doc/development.md) §2 + [architecture.md](doc/architecture.md) §3 | `packages/engine/schema/src/*.ts`、`contracts/*.json`、development §2 的字段表 |
| 阈值或数值常量 | [threshold-defaults.ts](packages/engine/schema/src/threshold-defaults.ts) | [development.md](doc/development.md) §2.5 |
| 某个包的内部实现 | [code-map.md](doc/code-map.md) 的落点表 + [development.md](doc/development.md) §1.x | 该包的类型与测试 |
| 新增组件 | [development.md](doc/development.md) §3.3 + [gates.md](doc/gates.md) 的 G4/G25 | `components/<group>/<id>/`、`npm run registry:index` |
| 新增原语（绘制/合成/音频/确定性）或项目级自定义组件目录 | [development.md](doc/development.md) §3.5 + [design-3d-and-game.md](doc/design-3d-and-game.md) §8.7 | `packages/engine/compiler/src/primitives/`、`tests/unit/{compiler,registry,postprocess}/` |
| 主题或 token | [development.md](doc/development.md) §3.4 + [gates.md](doc/gates.md) 的 G29 | `components/themes/<name>/` |
| 渲染启动参数或帧捕获 | [development.md](doc/development.md) §3.7 + [gates.md](doc/gates.md) 的 G11 | `packages/engine/runtime/src/argv.ts`（唯一构造点） |
| 音频与封装 | [development.md](doc/development.md) 的 postprocess 小节 | `packages/engine/postprocess/` |
| CLI 参数与退出码 | [development.md](doc/development.md) §3.1 + [architecture.md](doc/architecture.md) §4.3 | `packages/sdk/cli/src/index.ts` |
| 文档本身 | 本文 §7 | 入口表、`npm run docs:check` |

## 5. 不能越的边界

前四条各有唯一的机器判据；**不要在文档或 ESLint 里写第二份规则**（`eslint.config.js` 开头已说明理由）。

| 边界 | 唯一判据在哪 | 谁在跑 |
|---|---|---|
| 层间禁入（后处理不回写帧、校验器不改产物、组件不 import 运行时层、L1–L7 不依赖门禁、资产层不感知 Project 等） | `.dependency-cruiser.cjs` 的 `forbidden` 数组（条数以它为准） | `npm run depcruise` 与 `tests/unit/deps` |
| 包前缀 `@framegantry` 字面量只允许在 `naming.ts` | `packages/engine/schema/src/naming.ts` | `CT-SCHEMA-09` |
| 阈值常量只允许来自 `DEFAULT_THRESHOLDS` | `packages/engine/schema/src/threshold-defaults.ts` | `UT-SCHEMA-12` |
| 文档字段表 ↔ schema 字段集合 | `packages/engine/gates/src/publish/contract-sync.ts`（`spec:sync` 与 G30④ 同一实现） | `npm run spec:sync` |

其余不可越的：

- **门禁只读产物**：门禁不得改任何东西，校验器不得改产物，后处理不得回写帧。判据同上表第一行。
- **不得把 `null` 阈值填成猜测值**：`needs-threshold` 是正确结论。要填必须先拿到用户裁决。
- **生成物不得手改**：`components/registry/index.json` 用 `npm run registry:index`，`packages/engine/schema/src/json-schema/*.json` 用 `npm run gen:schema`。`packages/engine/schema/contracts/*.json` 是冻结快照，改它必须配 `packages/engine/schema/src/migrations.ts` 的迁移（见 [development.md](doc/development.md) §2）。
- **开发阶段不打标签、不 push、不直接改 main**：合并只在验收时发生。
- **已定口径改之前先读理由**：[non-goals.md](doc/non-goals.md)。直依赖不 fork、保持 WebGL、G22/G24/G26 退役、Project 契约 12 字段、默认只渲一次——这些不是遗留问题，是裁决结果。

## 6. 门禁与提交约定

- **退出码**：取值、语义与逐项输出要求见 [architecture.md](doc/architecture.md) §4.3，本文不复述。
- **断言前缀决定它该通过还是该失败**：`UT-` 单元、`CT-` 契约、`GT-` 门禁必失败、`GR-` 门禁必通过、`GN-` 门禁必须产生**指定的非通过状态**、`E2E-` 端到端、`SIL-` 静默失败、`REG-` 回归。定义在 [glossary.md](doc/glossary.md) §7。写新用例先选前缀，不要靠名字暗示意图。
- **失败夹具落在** `tests/fixtures/gates/<gateId>/must-fail/` 与 `must-pass/`：门禁没有「故障必须失败」的夹具就不算门禁。
- **提交**：一次改动一个主题；提交信息写清改了哪条判据或哪个契约。不 push、不打标签、不合并到 main。
- **验证节奏**：完成一整块改动后跑一次 `npm run verify`，再跑**受影响的**测试子集（只改文档就不必起 Chrome 跑 `test:gates`）。不要为了证明稳定重复跑全套；需要全量证据时用 `npm run ci:full` 跑一次并贴输出。
- **失败优先于假绿**：任何「算不出来」「没实现」「缺阈值」都必须显式报 `needs-evidence` / `not-implemented` / `needs-threshold`，不得当成 0 或 pass。

## 7. 文档更新义务

同一次改动里完成，不留「下次补」：

1. **改契约字段** → 改 `packages/engine/schema/src/*.ts` 与 [development.md](doc/development.md) §2 的字段表；`npm run spec:sync` 双向比对，缺一侧就失败。
2. **改门禁** → 改 [gates.md](doc/gates.md) §4 的总表与 §5 的卡片（`#### G<id>` 标题）与 §2 的 `| 输入 |` 行；`tests/unit/gates/inputs.test.ts` 按这两个形状解析。
3. **实现偏离规格且不能立刻统一** → 登记 [development.md](doc/development.md) §5.7.1（「文档怎么说 / 代码怎么做 / 为什么按代码 / 证据位置」）。不要悄悄改文档，也不要悄悄改代码。
4. **新增一条「明确不做」** → 在 [non-goals.md](doc/non-goals.md) 加一条，必须写出「在哪被强制」；写不出来就不是承诺，别记成承诺。
5. **新增、改名或删除文档** → 文档都放 `doc/`，然后改本文 §1 入口表与 §2 拥有者表，最后跑 `npm run docs:check`。
6. **改标题或表格形状之前**先看 `packages/engine/gates/src/publish/contract-sync.ts` 与 `tests/unit/gates/inputs.test.ts`：development 的四个 `export interface` 块与 manifest 字段表的标题、gates 的 `#### G<id>` 与 `| 输入 |` 行的形状**被机器解析**，改它们等于改接口。

## 8. 文档检查：各守什么、没证明什么

| 命令 | 守什么 | 没证明什么 |
|---|---|---|
| `npm run docs:check` | 仓根只有本文一份 Markdown；`doc/` 下每份文档都在入口表出现；本文与 `doc/*.md` 里的相对链接都能打开；**代码围栏配平**（错位会让后续行被静默当成代码）；章节引用可解析（`§N`、缺 § 的旧式写法、裸 `N.M`、`第 N 项/规则 N` 与「第X节」的序号）；code-map 的包清单与 `packages/engine/`、`packages/sdk/` 磁盘双向一致；`doc/`、仓根与 `tests/fixtures/` 之外不出现游离 `.md` | 没证明链接目标的内容为真；`#fragment` 不校验（本仓证据引用用 `file#/pointer` 形态，不是锚点）；绝对 URL 与仓外目标不在定义域；`tests/fixtures/gates/*/README.md` 被显式放行，内容归评审 |
| `npm run md:lint` | Markdown 表格列数一致（少一列会让整行判据失效）；扫描范围是仓根与 `doc/` | 没证明表格内容正确；`src/tooling/data/md-lint-known-gaps.json` 是豁免清单，只应保持为空 |
| `npm run spec:sync` | [development.md](doc/development.md) 的 manifest 字段表与三个接口块的字段集合 == schema 字段集合 | 没证明字段语义、必填与类型正确；只覆盖这四处 |
| `npm run docs:cases` | 文档里的 `GT-/GR-/GN-/E2E-` 编号要么能在 `tests/`、`tests/fixtures/` 里查到，要么在 `src/tooling/data/docs-case-gaps.json` 里登记为规格项；过期登记与孤儿登记都失败 | 没证明登记的规格项应该有测试、也没证明测试本身判得对 |
| `UT-GATE-07`（`tests/unit/gates/inputs.test.ts`） | 29 张门禁卡的输入 token 都能映射到 `doc/gates.md` §2 的输入行，或登记为缺行并写清理由 | 没证明输入表里的判据本身正确 |
| `npm run depcruise` | 层间禁入（条数以 `.dependency-cruiser.cjs` 的 `forbidden` 数组为准，文档不记数） | 没证明其它依赖问题；规则只在这一处 |

**这些检查没覆盖的，归评审**：文档内容是否仍然为真、两份文档是否在说同一件事、一条口径是否已经过期。评审时按本文 §2 的拥有者表判断「这件事该由哪一页赢」，冲突时以入口表标的唯一来源为准，并把结论落回拥有者那一页。

## 9. 本文自身

本文是入口页，不是内容的拥有者。新增内容先问：这是「问题到文档的指向」还是「某份文档该拥有的事实」？只有前者写在这里。
