# AGENTS.md — 本仓的开发与维护规范

适用对象：在本仓改代码、改测试、改门禁或改文档的 agent 与人。
本文只做两件事：把「什么问题读哪份文档」指到正确的页；写明改代码前必须遵守的边界与流程。
**每份文档负责的内容不在这里复述**——复述就是第二份会漂移的副本。本文出现的每条结论都带指回正本的链接或路径。

## 0. 三十秒状态

| 项 | 现状 | 唯一来源 |
|---|---|---|
| 版本 | 0.1.1，开发阶段，未发布 | `package.json` 与 `package-lock.json`（版本号只在 lockfile） |
| 远端 | 无。不 push、不建 PR、不打标签 | `git remote -v` |
| 门禁 | 29 道：G1–G12、G14、G15、G17–G31；G13/G16 编号保留不复用 | `packages/gates/src/registry.ts` |
| 实现进度 | Phase 0–E 已验收；未做项与偏离项见 `DEVELOPMENT.md` §5.7.1、§7 | 测试输出与 §5.7.1 |
| 待裁决阈值 | 未裁的项在代码里保持 `null`；门禁报 `needs-threshold` 是**正确结论**，不是待办 | `packages/schema/src/threshold-defaults.ts` |

## 1. 入口表：什么问题读哪一份

先看「你会问」这一列；找到你手上的问题，读同一行的「第一页」。链接文字就是文件名，全表一致。

| 你会问 | 什么时候必须读 | 第一页 |
|---|---|---|
| 这套 SDK 要做什么、支持到哪停、什么算做过头 | 判断「该不该做 / 做到哪」之前 | [REQUIREMENTS.md](REQUIREMENTS.md) |
| 为什么选 HyperFrames / three / GSAP；换掉行不行 | 换依赖、加库、查版本锁定与升级门禁 | [TECH_STACK.md](TECH_STACK.md) |
| 整体怎么分层、层间契约、一条渲染主线怎么走 | 改跨层契约或阶段边界之前 | [ARCHITECTURE.md](ARCHITECTURE.md) §1–§3 |
| 29 道门禁各判什么、阻断说什么话、失败怎么分类 | 加门禁、改判据、写失败用例 | [ARCHITECTURE.md](ARCHITECTURE.md) §3.2、§7 |
| 我要改的东西在哪个目录、哪个包 | 动手找落点 | [CODE_MAP.md](CODE_MAP.md) |
| 某个包里有哪些文件、导出什么、不许做什么 | 改包内实现、查文件级规格 | [DEVELOPMENT.md](DEVELOPMENT.md) §1、§3 |
| 某一道门禁的实现规格与用例编号 | 实现或修改某道门 | [DEVELOPMENT.md](DEVELOPMENT.md) §4 |
| Project / manifest / RenderPlan 的字段与冻结快照 | 改调用方输入或契约 | [DEVELOPMENT.md](DEVELOPMENT.md) §2–§3 |
| 阈值取多少、哪些还没裁决 | 改判据数值、判断该报什么状态 | [threshold-defaults.ts](packages/schema/src/threshold-defaults.ts) 与 [DEVELOPMENT.md](DEVELOPMENT.md) §2.6 |
| 怎么跑、跑哪些、门禁怎么跑 | 每次开工 | 本文 §3 |
| 这条规则为什么这样定、被谁质询过 | 想改一条已定结论之前 | [DEBATE_ARCHITECTURE.md](DEBATE_ARCHITECTURE.md) / [DEBATE_DEVELOPMENT.md](DEBATE_DEVELOPMENT.md) |
| 文档说的和代码不一致，按哪个 | 发现分叉时 | [DEVELOPMENT.md](DEVELOPMENT.md) §5.7.1 |
| 为什么不做某件事、能不能加 | 想加能力、换底座、改流程之前 | [NON_GOALS.md](NON_GOALS.md) |
| 某个术语在这里指什么 | 读懂任一份文档之前 | [ARCHITECTURE.md](ARCHITECTURE.md) 附录 A |
| Phase A–D 的命名从哪来、早期方案怎么说 | 追溯阶段编号 | [TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md) §12 |

**这些事暂时由代码回答，不要再为它们建文档**（建了就是第三份真相，没人同步）：

| 问题 | 去哪看 | 为什么不建文档 |
|---|---|---|
| 函数签名、参数默认值、实现细节 | `packages/*/src/**` 本身 | 语言服务器与源码已经回答 |
| 有哪些组件、主题、它们的字段 | `components/*/*/manifest.json`、`themes/*` | 这是数据，不是叙述 |
| 当前版本号 | `package-lock.json` | 版本只有一个来源，文档里写就是第二份 |
| 这次跑出来什么结果 | 测试输出、`out/` 下的产物 | 结论随每次运行变，写进文档立刻过期 |

**对外承诺类**（入口二）：本仓 `private: true`、无远端、不分发。当前需要说清的对外面只有 Project/RenderPlan 契约与 CLI 退出码，前者在 [DEVELOPMENT.md](DEVELOPMENT.md) §2–§3 与 `packages/schema/contracts/`，后者在 [ARCHITECTURE.md](ARCHITECTURE.md) §3.2。
**外部强制义务**（入口三）：因为不分发，本仓当前没有许可声明、漏洞披露、无障碍符合性这类分发条件义务。**开始对外分发或发布 npm 包的那一刻，这一类要先补，不能沿用「没有」**——理由记在 [NON_GOALS.md](NON_GOALS.md)。

## 2. 每份文档拥有什么

一句话判据：改这件事时，**必须连带改的那一页**就是它的拥有者；其它地方只留链接。

| 文档 | 拥有的事实 | 什么时候必须更新它 |
|---|---|---|
| `REQUIREMENTS.md` | 产品做什么、给谁、能力分层、什么算不过拟合 | 目标或范围变化时（技术细节不写进来） |
| `TECH_STACK.md` | 选了什么技术、为什么、被排除的候选、版本锁定 | 换依赖、升版本、动用被排除的候选 |
| `TECHNICAL_DESIGN.md` | 早期可行性方案与 Phase A–D 的原始命名 | 只作历史追溯，不再新增内容 |
| `ARCHITECTURE.md` | 分层与边界、三份冻结契约、阶段与失败语义、确定性口径、门禁架构与判据 | 改跨层契约、改判据设计、改可复现口径 |
| `DEVELOPMENT.md` | 文件级规格、29 道门的实现规格、测试策略、实施现状与口径差异 | 改实现规格、发现文档↔实现分叉 |
| `CODE_MAP.md` | 目录级职责、一次改动落到哪、唯一事实源清单 | 增删目录、新增包、换落点 |
| `NON_GOALS.md` | 明确不做的事、理由、替代、被强制的位置 | 新增或推翻一条「不做」 |
| `DEBATE_ARCHITECTURE.md` | 架构质询的逐轮记录与裁决（含被驳回的意见） | 只追加，不改旧结论 |
| `DEBATE_DEVELOPMENT.md` | 开发文档质询的逐轮记录与裁决 | 同上 |
| `AGENTS.md` | 入口表、开发维护规范 | 文档增删改名、流程或边界变化 |

## 3. 上手与命令

```bash
npm ci                 # 装工作区依赖
npm run verify         # typecheck → lint → format:check → depcruise → spec:sync → md:lint → docs:check
npm test               # L1 单元 + L2 契约
npm run test:gates     # L3 门禁（要真 Chrome）
npm run test:e2e       # L4 端到端（要真 Chrome 与 ffmpeg）
npm run ci:full        # 等价 CI 全量：按序跑上面六步，失败即停
```

完整脚本表以 `package.json` 的 `scripts` 为准，本文不复制其余脚本（复制就会漂移）。CI 入口只有 `tools/ci-full.mjs` 一处，接真 CI 时调它，不要在 YAML 里重抄步骤。

## 4. 改代码前读什么（按改动类型）

| 改动类型 | 先读 | 连带必须同步 |
|---|---|---|
| 门禁判据或某道门的实现 | [ARCHITECTURE.md](ARCHITECTURE.md) §7 + [DEVELOPMENT.md](DEVELOPMENT.md) §4.3 | `fixtures/gates/<gateId>/must-fail/` 与 `must-pass/`、门禁自测用例 |
| 契约字段（Project / manifest / RenderPlan） | [DEVELOPMENT.md](DEVELOPMENT.md) §2–§3 + [ARCHITECTURE.md](ARCHITECTURE.md) §3.3 | `packages/schema/src/*.ts`、`contracts/*.json`、ARCHITECTURE §5.2 表 |
| 阈值或数值常量 | [threshold-defaults.ts](packages/schema/src/threshold-defaults.ts) | [DEVELOPMENT.md](DEVELOPMENT.md) §2.6 |
| 某个包的内部实现 | [CODE_MAP.md](CODE_MAP.md) 的落点表 + [DEVELOPMENT.md](DEVELOPMENT.md) §1.x | 该包的类型与测试 |
| 新增组件 | [DEVELOPMENT.md](DEVELOPMENT.md) §3.3 + §4.3 的 G4/G25 | `components/<group>/<id>/`、`npm run registry:index` |
| 主题或 token | [DEVELOPMENT.md](DEVELOPMENT.md) §3.4 + G29 | `themes/<name>/` |
| 渲染启动参数或帧捕获 | [DEVELOPMENT.md](DEVELOPMENT.md) §3.7 + [ARCHITECTURE.md](ARCHITECTURE.md) §8 | `packages/runtime/src/argv.ts`（唯一构造点） |
| 音频与封装 | [DEVELOPMENT.md](DEVELOPMENT.md) 的 postprocess 小节 | `packages/postprocess/` |
| CLI 参数与退出码 | [DEVELOPMENT.md](DEVELOPMENT.md) §3.1 + [ARCHITECTURE.md](ARCHITECTURE.md) §3.2 | `packages/cli/src/index.ts` |
| 文档本身 | 本文 §7 | 入口表、`npm run docs:check` |

## 5. 不能越的边界

前四条各有唯一的机器判据；**不要在文档或 ESLint 里写第二份规则**（`eslint.config.js` 开头已说明理由）。

| 边界 | 唯一判据在哪 | 谁在跑 |
|---|---|---|
| 层间禁入（后处理不回写帧、校验器不改产物、组件不 import 运行时层、L1–L7 不依赖门禁、资产层不感知 Project 等） | `.dependency-cruiser.cjs` 的 `forbidden` 数组 | `npm run depcruise` 与 `tests/unit/deps` |
| 包前缀 `@render-sdk` 字面量只允许在 `naming.ts` | `packages/schema/src/naming.ts` | `CT-SCHEMA-09` |
| 阈值常量只允许来自 `DEFAULT_THRESHOLDS` | `packages/schema/src/threshold-defaults.ts` | `UT-SCHEMA-12` |
| 文档字段表 ↔ schema 字段集合 | `packages/gates/src/publish/contract-sync.ts`（`spec:sync` 与 G30④ 同一实现） | `npm run spec:sync` |

其余不可越的：

- **门禁只读产物**：门禁不得改任何东西，校验器不得改产物，后处理不得回写帧。判据同上表第一行。
- **不得把 `null` 阈值填成猜测值**：`needs-threshold` 是正确结论。要填必须先拿到用户裁决。
- **生成物不得手改**：`registry/index.json` 用 `npm run registry:index`，`packages/schema/src/json-schema/*.json` 用 `npm run gen:schema`。`packages/schema/contracts/*.json` 是冻结快照，改它必须配 `schema/src/migrations.ts` 的迁移（见 DEVELOPMENT §2.4）。
- **开发阶段不打标签、不 push、不直接改 main**：合并只在验收时发生。
- **已定口径改之前先读理由**：[NON_GOALS.md](NON_GOALS.md)。直依赖不 fork、保持 WebGL、G22/G24/G26 退役、Project 契约 12 字段、默认只渲一次——这些不是遗留问题，是裁决结果。

## 6. 门禁与提交约定

- **退出码**：0 合格 / 10 阻断 / 12 不可标合格。语义与各状态的含义在 [ARCHITECTURE.md](ARCHITECTURE.md) §3.2，本文不复述。
- **断言前缀决定它该通过还是该失败**：`UT-` 单元、`CT-` 契约、`GT-` 门禁必失败、`GR-` 门禁必通过、`GN-` 门禁必须产生**指定的非 pass 状态**、`E2E-` 端到端、`SIL-` 静默失败、`REG-` 回归。定义在 [DEVELOPMENT.md](DEVELOPMENT.md) §0.2。写新用例先选前缀，不要靠名字暗示意图。
- **失败夹具落在** `fixtures/gates/<gateId>/must-fail/` 与 `must-pass/`：门禁没有「故障必须失败」的夹具就不算门禁。
- **提交**：一次改动一个主题；提交信息写清改了哪条判据或哪个契约。不 push、不打标签、不合并到 main。
- **验证节奏**：完成一整块改动后跑一次 `npm run verify`，再跑**受影响的**测试子集（只改文档就不必起 Chrome 跑 `test:gates`）。不要为了证明稳定重复跑全套；需要全量证据时用 `npm run ci:full` 跑一次并贴输出。
- **失败优先于假绿**：任何「算不出来」「没实现」「缺阈值」都必须显式报 `needs-evidence` / `not-implemented` / `needs-threshold`，不得当成 0 或 pass。

## 7. 文档更新义务

同一次改动里完成，不留「下次补」：

1. **改契约字段** → 改 `packages/schema/src/*.ts` 与 ARCHITECTURE §5.2 表 / DEVELOPMENT 里的 `export interface` 块；`npm run spec:sync` 双向比对，缺一侧就失败。
2. **改门禁** → 改 DEVELOPMENT §4.3 的卡片（`#### G<id>` 标题）与 §2.5 的 `| 输入 |` 行；`tests/unit/gates/inputs.test.ts` 按这两个形状解析。
3. **实现偏离规格且不能立刻统一** → 登记 DEVELOPMENT §5.7.1（「文档怎么说 / 代码怎么做 / 为什么按代码 / 证据位置」）。不要悄悄改文档，也不要悄悄改代码。
4. **新增一条「明确不做」** → 在 [NON_GOALS.md](NON_GOALS.md) 加一条，必须写出「在哪被强制」；写不出来就不是承诺，别记成承诺。
5. **新增、改名或删除文档** → 改本文 §1 入口表与 §2 拥有者表，然后跑 `npm run docs:check`。
6. **改标题或表格形状之前**先看 `packages/gates/src/publish/contract-sync.ts` 与 `tests/unit/gates/inputs.test.ts`：ARCHITECTURE 的 `### 5.2 manifest schema` 与 `### 5.3` 标题、DEVELOPMENT 的三个 `export interface` 块、`#### G<id>` 与 `| 输入 |` 行的形状**被机器解析**，改它们等于改接口。

## 8. 文档检查：各守什么、没证明什么

| 命令 | 守什么 | 没证明什么 |
|---|---|---|
| `npm run docs:check` | 仓根的每份文档都在入口表出现；仓根文档里的相对链接都能打开（路径存在）；CODE_MAP 的包清单与 `packages/` 磁盘双向一致；`docs/` 目录里出现任何 `.md` 即报错 | 没证明链接目标的内容为真；**只扫仓根**，子目录里的文档不在覆盖范围（`docs/` 里有 `.md` 就报错；其余位置不报错，靠评审，例如 `fixtures/gates/g30/README.md`）；`#fragment` 不校验（本仓证据引用用 `file#/pointer` 形态，不是锚点）；绝对 URL 与仓外目标不在定义域 |
| `npm run md:lint` | Markdown 表格列数一致（少一列会让整行判据失效） | 没证明表格内容正确；`tools/md-lint-known-gaps.json` 是豁免清单，只应保持为空 |
| `npm run spec:sync` | ARCHITECTURE §5.2 表与 DEVELOPMENT 三个接口块的字段集合 == schema 字段集合 | 没证明字段语义、必填与类型正确；只覆盖这四处 |
| `UT-GATE-07`（`tests/unit/gates/inputs.test.ts`） | 29 张门禁卡的输入 token 都能映射到 §2.5 的输入行，或登记为缺行并写清理由 | 没证明输入表里的判据本身正确 |
| `npm run depcruise` | 8 条层间禁入 | 没证明其它依赖问题；规则只在 `.dependency-cruiser.cjs` 一处 |

**这些检查没覆盖的，归评审**：文档内容是否仍然为真、两份文档是否在说同一件事、一条口径是否已经过期。评审时按本文 §2 的拥有者表判断「这件事该由哪一页赢」，冲突时以入口表标的唯一来源为准，并把结论落回拥有者那一页。

## 9. 本文自身

本文是入口页，不是内容的拥有者。新增内容先问：这是「问题到文档的指向」还是「某份文档该拥有的事实」？只有前者写在这里。
