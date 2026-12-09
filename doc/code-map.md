# code-map — 代码在哪、改动落到哪

本文回答两件事：**每个目录负责什么**、**我要改一件事该先动哪个文件**。
它不回答「为什么这样切」（那是 [architecture](architecture.md) §2 的事），也不写文件级规格（导出符号、允许依赖、不做什么在 [development](development.md) §1.3–§1.8）。

**它会过期**：目录增删要同一次改动里改本文。`npm run docs:check` 守一件事——本文列出的 `packages/engine/<name>`、`packages/sdk/<name>` 与磁盘上的包目录双向一致；其余行（落点、职责）归评审。包数以磁盘为准，本文不另记一个「共几个」的数字。

## 1. 顶层目录

| 目录 | 是什么 | 谁在改它 |
|---|---|---|
| `packages/engine/` | 内核包，每个子目录一个 npm workspace 包（见 §2） | 实现改动 |
| `packages/sdk/` | SDK 与 CLI 两个 npm workspace 包（`api/`、`cli/`，见 §2） | 实现改动 |
| `components/` | 组件库，每个 `<group>/<id>/` 一枚 `manifest.json` + 实现 | 新增/修改组件 |
| `components/themes/` | 主题包（token 与变体） | 新增/修改主题 |
| `tests/fixtures/` | 门禁与测试夹具。**含故意写坏的源码**，ESLint 与 Prettier 已排除 | 新增门禁时必须加 |
| `tests/` | 四层测试：`unit/` `contract/` `gates/` `e2e/` | 写测试 |
| `src/tooling/scripts/` | 仓库级脚本（不参与运行时）：门禁自测、文档检查、脚本化生成、CI 入口 | 改流程时 |
| `src/tooling/data/` | 脚本读的数据表：输入别名、md:lint 豁免清单、文档用例欠账登记 | 改流程时 |
| `doc/` | 文档体系。每份文档一个拥有者，见 [AGENTS.md](../AGENTS.md) §2 | 改文档时 |
| `components/registry/` | 组件索引与登记表。`index.json` 是**生成物**，其余是登记数据 | 改组件后重生成 |
| `out/` | 运行期产物（帧、mp4、报告），已 gitignore | 不手改 |

## 2. 包清单

| 目录 | 职责 | 入口 |
|---|---|---|
| `packages/engine/schema/` | 类型与 zod schema、JSON Schema、冻结契约快照、命名、阈值默认值、终止模型、fingerprint | `src/index.ts` |
| `packages/sdk/api/` | 编排层：defineProject → compile → render → validate → judge；交付包、证据索引、git 基准 | `src/index.ts` |
| `packages/engine/registry/` | 组件索引读写、闭包解析与按需加载、实例树与归因、manifest 纯函数校验 | `src/index.ts` |
| `packages/engine/compiler/` | 计划 → 宿主产物：HTML 模板、主题解析与注入、闭包裁剪、esbuild 打包、静态扫描、三种 adapter | `src/index.ts` |
| `packages/engine/runtime/` | 渲染执行：argv 唯一构造点、起宿主进程、帧捕获、watchdog、探针、请求日志解析 | `src/index.ts` |
| `packages/engine/postprocess/` | 音频两遍响度处理、封装、ffprobe 探针、解码复测；唯一执行外部工具的地方 | `src/index.ts` |
| `packages/engine/validator/` | 单遍帧扫描、规则引擎、归因到最内层对象 | `src/index.ts` |
| `packages/engine/gates/` | 29 道门禁、消息模板、段与退役注册表、文档↔schema 比对、阈值策略 | `src/all.ts`（全门集合）、`src/registry.ts`（段与退役） |
| `packages/engine/scene3d/` | 引擎原生建模与场景：模型描述（ModelDoc）的校验与参数化几何构造、布尔运算与降级、几何摘要；场景描述（SceneDoc）的地形/水面/天空/灯光/实体/相机校验与构造；三维游戏层（GameDoc）的车辆/输入时间线/AI/相机轨/HUD 校验与**确定性烘焙**（固定步长物理、查表、烘焙摘要）；**不 import three**（运行时从 vendor 单包的全局 `THREE` 取），由宿主以 `ctx.scene3d` 注入（每实例绑定到该实例的 token guard） | `src/index.ts`（vendor 入口 `src/vendor-entry.ts`） |
| `packages/engine/game/` | 游戏原语：精灵表、瓦片、粒子、确定性模拟、碰撞、输入重放 | `src/index.ts` |
| `packages/sdk/cli/` | 命令行解析、命令分发、退出码、拒绝项（F3） | `src/index.ts` |

## 3. 我要改一件事，先动哪里

| 我要改 | 先动这里 | 通常连带 |
|---|---|---|
| 某道门禁的判据 | `packages/engine/gates/src/{pre,probe,mid,post,publish}/` 下的 `g<id>-*.ts` | `tests/fixtures/gates/<gateId>/`、[gates](gates.md) §5 的卡片 |
| 阻断消息的措辞或格式 | `packages/engine/gates/src/messages.ts` | [gates](gates.md) §1.2 的模板与五要素 |
| 门禁的段归属或退役 | `packages/engine/gates/src/registry.ts` | [gates](gates.md) §4、[architecture](architecture.md) §6.2 |
| 契约字段或类型 | `packages/engine/schema/src/{project,manifest,plan}.ts` | `contracts/*.json`、`json-schema/*.json`、[development](development.md) §2 的字段表 |
| 阈值默认值或新常量 | `packages/engine/schema/src/threshold-defaults.ts` | [development](development.md) §2.5（`UT-SCHEMA-12` 会拦其它位置的数值常量） |
| 命名空间前缀 | `packages/engine/schema/src/naming.ts` | 各 `package.json` 的 `name`、`CT-SCHEMA-09` |
| 编译产物长什么样 | `packages/engine/compiler/src/host-template.ts`（结构标记唯一产源） | G6 的判据、`tests/fixtures/gates/g06/` |
| 主题解析或 token 注入 | `packages/engine/compiler/src/theme-resolve.ts` | `components/themes/`、G3/G29 |
| 渲染启动参数 | `packages/engine/runtime/src/argv.ts`（唯一构造点） | G11 的三段、`packages/engine/runtime/src/backends.ts` |
| 帧捕获或帧命名 | `packages/engine/runtime/src/capture.ts` | G14、fingerprint |
| 音频响度或封装 | `packages/engine/postprocess/src/{loudnorm,mux,measure}.ts` | G21、`threshold-defaults.ts` 的 LUFS/TP |
| 校验规则 | `packages/engine/validator/src/rules/` | `rules/shared.ts`、G17–G23 的判据 |
| 交付包内容 | `packages/sdk/api/src/deliver.ts` | G31、`packages/sdk/api/src/evidence.ts` |
| 新增一个组件 | `components/<group>/<id>/` | `npm run registry:index`、G4/G25 的 contract test |
| 模型描述的结构或几何构造 | `packages/engine/scene3d/src/model-doc.ts` | `packages/engine/scene3d/src/digest.ts`（摘要）、`packages/engine/compiler/src/adapters/scene3d.ts`（vendor 落点与 three 别名）、组件里 `kind: model-doc` 的资产 |
| 场景描述的结构、地形/水面/相机行为 | `packages/engine/scene3d/src/scene-doc.ts` | 组件里 `kind: scene` 的资产、`packages/engine/compiler/src/host-template.ts`（`ctx.scene3d` 的实例绑定与 `ctx.fps`）、`tests/unit/scene3d/scene-doc.test.ts` |
| 三维游戏：车辆/输入时间线/AI/HUD、烘焙与固定步长物理 | `packages/engine/scene3d/src/game-doc.ts` | 场景描述里的 `game` 段、`vendor-entry.ts` 的 `buildScene`（拿到 fps 后烘焙）、`tests/unit/scene3d/game-doc.test.ts`、`tests/gates/phaseP6-contract.test.ts` |
| CLI 参数或退出码 | `packages/sdk/cli/src/index.ts` | [development](development.md) §3.1、[architecture](architecture.md) §4.3 |
| 文档或入口 | [AGENTS.md](../AGENTS.md) §1 | `npm run docs:check` |

## 4. 唯一事实源

同一件事只允许一个产源。改动落在产源上，别处只引用。

| 事实 | 唯一产源 | 谁在守 |
|---|---|---|
| 包名前缀 `@framegantry` | `packages/engine/schema/src/naming.ts` | `CT-SCHEMA-09` |
| 阈值默认值 | `packages/engine/schema/src/threshold-defaults.ts` | `UT-SCHEMA-12` |
| 层间依赖规则 | `.dependency-cruiser.cjs` 的 `forbidden` 数组（条数以该数组为准，不在文档里记数） | `npm run depcruise`、`tests/unit/deps` |
| 依赖版本 | `package-lock.json` | 文档不复述版本号 |
| 契约字段集合 | `packages/engine/schema/src/{project,manifest,plan}.ts` | `npm run spec:sync` 与 G30④（同一实现） |
| 门的段归属与退役 | `packages/engine/gates/src/registry.ts` | 门禁自测与 `GATE_IDS` |
| 门禁卡输入行 ↔ 别名 | `src/tooling/data/input-alias.json` + [gates](gates.md) §2 | `UT-GATE-07` |
| 组件清单与索引 | `components/*/*/manifest.json` | `npm run registry:index`（`components/registry/index.json` 是产物） |
| 文档入口与拥有者 | [AGENTS.md](../AGENTS.md) §1–§2 | `npm run docs:check`（只守覆盖与链接） |
| 术语含义 | [glossary](glossary.md) | 评审 |
| 明确不做的事 | [non-goals](non-goals.md) | 评审（`docs:check` 只验链接可达） |

## 5. 改这个文件之前先看一眼谁在读它

| 文件 | 谁在读 | 改它的后果 |
|---|---|---|
| `doc/development.md` 的 manifest 字段表与其后的「字段 → 消费方」标题 | `packages/engine/gates/src/publish/contract-sync.ts`（解析到这个标题为止） | 改标题或删表 → `spec:sync` 报「文档结构不可解析」，G30④ 阻断 |
| `doc/development.md` 的 `export interface {RenderPlan,PlanComponent,ProjectInput}` | 同上（按两个空格缩进取字段名） | 改缩进或字段名 → 漂移报告 |
| `doc/gates.md` 的 `#### G<id>` 标题与 §2 输入表行（首列为「输入」） | `tests/unit/gates/inputs.test.ts` | 少一张卡或改名 → `UT-GATE-07` 失败 |
| `AGENTS.md` 与 `doc/*.md` 的表格 | `src/tooling/scripts/md-table-lint.mjs`（扫仓根与 `doc/`） | 某行少一列 → `md:lint` 失败 |
| `AGENTS.md` 与 `doc/*.md` 的相对链接 | `src/tooling/scripts/docs-check.mjs` | 改名不更新链接 → `docs:check` 失败 |
