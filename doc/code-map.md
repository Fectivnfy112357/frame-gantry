# code-map — 代码在哪、改动落到哪

本文回答两件事：**每个目录负责什么**、**我要改一件事该先动哪个文件**。
它不回答「为什么这样切」（那是 [architecture](architecture.md) §2 的事），也不写文件级规格（导出符号、允许依赖、不做什么在 [development](development.md) §1.3–§1.8）。

**「层次」一列的口径**在 [architecture](architecture.md) §2.6，本文不重述三层各装什么；`packages/engine/` 是一个包根，**不是「引擎层」**。

**它会过期**：目录增删要同一次改动里改本文。`npm run docs:check` 守一件事——本文列出的 `packages/engine/<name>`、`packages/sdk/<name>` 与磁盘上的包目录双向一致；其余行（落点、职责）归评审。包数以磁盘为准，本文不另记一个「共几个」的数字。

## 1. 顶层目录

| 目录 | 归属层次 | 是什么 | 谁在改它 |
|---|---|---|---|
| `packages/engine/` | 渲染内核层 + 出片系统层 | 引擎包根：渲染内核与出片系统的包都在这里，每个子目录一个 npm workspace 包（见 §2）。**不是「引擎层」**；画面能力的组件不在这里 | 实现改动 |
| `packages/sdk/` | 出片系统层 | SDK 与 CLI 两个 npm workspace 包（`api/`、`cli/`，见 §2） | 实现改动 |
| `components/` | 画面能力层 | 组件库（内容侧），每个 `<group>/<id>/` 一枚 `manifest.json` + 实现；它在模块图之外，只能被宿主注入的 `ctx` 使用。目录学（清单、闭包、manifest 校验、归因）在 `packages/engine/registry` | 新增/修改组件 |
| `components/themes/` | 画面能力层 | 主题包（token 与变体） | 新增/修改主题 |
| `tests/fixtures/` | 不属于三层 | 门禁与测试夹具。**含故意写坏的源码**，ESLint 与 Prettier 已排除 | 新增门禁时必须加 |
| `tests/` | 不属于三层 | 四层测试：`unit/` `contract/` `gates/` `e2e/` | 写测试 |
| `src/tooling/scripts/` | 不属于三层 | 仓库级脚本（不参与运行时）：门禁自测、文档检查、脚本化生成、CI 入口 | 改流程时 |
| `src/tooling/data/` | 不属于三层 | 脚本读的数据表：输入别名、md:lint 豁免清单、文档用例欠账登记 | 改流程时 |
| `doc/` | 不属于三层 | 文档体系。每份文档一个拥有者，见 [AGENTS.md](../AGENTS.md) §2；体系判据（一份事实归谁、何时新建、引用怎么写）见 [doc-system](doc-system.md) | 改文档时 |
| `components/registry/` | 画面能力层 | 组件索引与登记表。`index.json` 是**生成物**，其余是登记数据 | 改组件后重生成 |
| `out/` | 不属于三层 | 运行期产物（帧、mp4、报告），已 gitignore | 不手改 |

## 2. 包清单

| 目录 | 职责 | 入口 | 归属层次 |
|---|---|---|---|
| `packages/engine/schema/` | 类型与 zod schema、JSON Schema、冻结契约快照、Project 归一化、RunManifest、命名、阈值默认值、终止模型、fingerprint、**装配文档骨架（`src/docs/`：作者文档解析与闭包预检）** | `src/index.ts` | 出片系统层 |
| `packages/engine/det/` | 确定性基础的实现宿主：种子子流与抖动、闭集缓动、解析弹簧与预设、帧↔秒换算。**不 import 任何其它 `@framegantry` 包**，页面侧与 Node 侧同源 | `src/index.ts` | 渲染内核层 |
| `packages/engine/raster/` | 栅格适配层：图像容器与整数倍放大、design-space 网格、采样、限色、色阶阈值、边缘保持像素化、Bayer 抖动、AM 网点（含角度台阶）、通道错位、扫描线、颗粒、标量场/流场、多边形覆盖率（fillPoly）与 PNG 编解码。不进 `builtin.ts`、不进 registry 索引 | `src/index.ts`（浏览器安全入口 `src/browser.ts`；`src/png.ts` 走 node） | 渲染内核层 |
| `packages/engine/authoring/` | 造型求解：路径与样条、布尔与外扩（含描边）、镜像与测量、色阶/色带/限色/逐区域明暗、材质档与表面、灯光骨架、比例骨架与两段 IK、字形测量/排版/遮罩、机位骨架/弧长轨迹/衔接/景深、关键帧/曲线/错峰；三维侧 `geo.*` 构件与散布。**不进原语域、不进 registry 索引**；包根只 5 个运行期导出（命名空间 + 4 个 solver），32 个成员只给 `describe` 用；`checkDoc` 唯一用户入口归 SDK | `src/index.ts`（成员清单 `src/catalog.ts`；生成物 `catalog.json`） | 渲染内核层 |
| `packages/sdk/api/` | 公共 API 与流程编排；CLI 参数衔接、产物 I/O、交付包与证据索引（不拥有 S1–S9 阶段算法） | `src/index.ts` | 出片系统层 |
| `packages/engine/registry/` | 组件索引读写、闭包解析与按需加载、实例树与归因、manifest 纯函数校验 | `src/index.ts` | 画面能力层 |
| `packages/engine/compiler/` | 计划 → 宿主产物：HTML 模板、主题解析与注入、闭包裁剪、esbuild 打包、静态扫描、三种 adapter；包根仅显式导出被 SDK/门禁使用的符号 | `src/index.ts` | 出片系统层（`src/adapters/*` 属渲染内核层） |
| `packages/engine/runtime/` | 渲染执行与分段策略：argv 唯一构造点、起宿主进程、帧捕获、watchdog、探针、请求日志解析、分段规划与帧状态装配 | `src/index.ts` | 出片系统层（`src/{argv,backends,chrome-lock,probe}.ts` 属渲染内核层） |
| `packages/engine/postprocess/` | 编码与后处理：帧序列编码、音频两遍响度处理、封装、ffprobe 探针、解码复测；唯一执行外部工具的地方 | `src/index.ts` | 出片系统层（`src/{ffmpeg,mux}.ts` 属渲染内核层） |
| `packages/engine/validator/` | 单遍帧扫描、区域统计、颜色 token 转换、规则引擎、归因到最内层对象 | `src/index.ts` | 出片系统层 |
| `packages/engine/gates/` | 门禁（编号 29 个、在役 26 道）、消息模板、段与退役注册表、文档↔schema 比对、阈值策略 | `src/all.ts`（全门集合）、`src/registry.ts`（段与退役） | 出片系统层 |
| `packages/engine/scene3d/` | 引擎原生建模与场景：模型描述（ModelDoc）的校验与参数化几何构造、布尔运算与降级、几何摘要；场景描述（SceneDoc）的地形/水面/天空/灯光/实体/相机校验与构造；三维游戏层（GameDoc）的车辆/输入时间线/AI/相机轨/HUD 校验与**确定性烘焙**（固定步长物理、查表、烘焙摘要）；**不 import three**（运行时从 vendor 单包的全局 `THREE` 取），由宿主以 `ctx.scene3d` 注入（每实例绑定到该实例的 token guard） | `src/index.ts`（vendor 入口 `src/vendor-entry.ts`） | 渲染内核层 |
| `packages/engine/game/` | 游戏原语：精灵表、瓦片、粒子、确定性模拟、碰撞、输入重放 | `src/index.ts` | 渲染内核层 |
| `packages/sdk/cli/` | 命令行解析、命令分发、退出码、拒绝项（F3） | `src/index.ts` | 出片系统层 |

## 3. 我要改一件事，先动哪里

层次归属的唯一表是 §2（包）与 §1（目录）；本列只做速查，冲突以那两张表为准。

| 我要改 | 先动这里 | 通常连带 | 归属层次 |
|---|---|---|---|
| 某道门禁的判据 | `packages/engine/gates/src/{pre,probe,mid,post,publish}/` 下的 `g<id>-*.ts` | `tests/fixtures/gates/<gateId>/`、[gates](gates.md) §5 的卡片 | 出片系统层 |
| 阻断消息的措辞或格式 | `packages/engine/gates/src/messages.ts` | [gates](gates.md) §1.2 的模板与五要素 | 出片系统层 |
| 门禁的段归属或退役 | `packages/engine/gates/src/registry.ts` | [gates](gates.md) §4、[architecture](architecture.md) §6.2 | 出片系统层 |
| 候选装配契约与捕获凭据 | `packages/engine/schema/src/{assembly,assembly-credential}.ts`、`packages/engine/registry/src/assembly-resolve.ts`、`packages/engine/compiler/src/{assembly,credential}.ts`、`packages/engine/runtime/src/credential.ts` | [development](development.md) §3.15 的拒绝映射与未证项；`CT-QC-01`/`CT-QC-07` | 版本线 `qpa/1.1.0`（独立于三条冻结契约） |
| 场景色彩、调色、曝光窗或素材支持 | `packages/engine/compiler/src/color/{v1,grade}.ts`、`packages/engine/compiler/src/{exposure,asset-support}.ts`、`packages/engine/postprocess/src/{grade,labels}.ts` | 接线在 `compiler/src/adapters/three-page.ts` 的合成趟与 `postprocess/src/mux.ts` 的编码参数；[development](development.md) §3.16 的约定、用例与未证项 | 渲染内核层（色彩/调色/曝光）+ 出片系统层（标签与编码参数） |
| 契约字段或类型 | `packages/engine/schema/src/{project,manifest,plan}.ts` | `contracts/*.json`、`json-schema/*.json`、[development](development.md) §2 的字段表 | 出片系统层 |
| 阈值默认值或新常量 | `packages/engine/schema/src/threshold-defaults.ts` | [development](development.md) §2.5（`UT-SCHEMA-12` 会拦其它位置的数值常量） | 出片系统层 |
| 命名空间前缀 | `packages/engine/schema/src/naming.ts` | 各 `package.json` 的 `name`、`CT-SCHEMA-09` | 出片系统层 |
| 编译产物长什么样 | `packages/engine/compiler/src/host-template.ts`（结构标记唯一产源） | G6 的判据、`tests/fixtures/gates/g06/` | 出片系统层（`src/adapters/*` 属渲染内核层） |
| 主题解析或 token 注入 | `packages/engine/compiler/src/theme-resolve.ts` | `components/themes/`、G3/G29 | 画面能力层（主题数据）+ 出片系统层（解析与注入） |
| 渲染启动参数 | `packages/engine/runtime/src/argv.ts`（唯一构造点） | G11 的三段、`packages/engine/runtime/src/backends.ts` | 渲染内核层（后端口径；包级属出片系统层） |
| 帧捕获或帧命名 | `packages/engine/runtime/src/capture.ts` | G14、fingerprint | 出片系统层 |
| 音频响度或封装 | `packages/engine/postprocess/src/{loudnorm,mux,measure}.ts` | G21、`threshold-defaults.ts` 的 LUFS/TP | 出片系统层（响度策略）+ 渲染内核层（`mux.ts` 封装通道） |
| 校验规则与颜色 token 转换 | `packages/engine/validator/src/{rules/,color.ts}` | G17–G23 的判据；G20 的 token literal → RGB helper | 出片系统层 |
| S2 解析与 RenderPlan 组装 | `packages/engine/registry/src/resolve.ts` | SDK compile 只编排；G4 规则不变 | 画面能力层/出片系统层 |
| S3 entry → gate 集合映射 | `packages/engine/gates/src/entry.ts` | SDK run 只调用；注册表与判据不变 | 出片系统层 |
| S4–S5 分段规划与帧状态装配 | `packages/engine/runtime/src/{segments,render-segments}.ts` | SDK run/encode 只编排；保留续渲与帧序行为 | 出片系统层 |
| S6 帧序列编码 | `packages/engine/postprocess/src/encode.ts` | SDK encode 保留高层编排 | 出片系统层 |
| S7 作者文档结构解析 | `packages/engine/schema/src/docs/define.ts` | SDK 根显式导出 canonical `define*Doc`；`checkDoc` 唯一用户入口在 SDK | 出片系统层 |
| S8 PlayDoc 校验、分组和装配 | `packages/engine/scene3d/src/play-docs.ts` | SDK run 只编排 | 渲染内核层 |
| 交付包内容 | `packages/sdk/api/src/deliver.ts` | G31、`packages/sdk/api/src/evidence.ts` | 出片系统层 |
| 新增一个组件 | `components/<group>/<id>/` | `npm run registry:index`、G4/G25 的 contract test | 画面能力层 |
| 新增一枚原语（绘制/合成/音频/确定性） | `packages/engine/compiler/src/primitives/`（`draw.ts`／`composite.ts`／`audio.ts`；确定性函数由 `packages/engine/det/` 提供，清单在 `builtin.ts`） | `tests/unit/compiler/primitives.test.ts`、`vendor/primitives.min.js` 的注入断言（`UT-PRIM-WIRING-01`）、[design-3d-and-game](design-3d-and-game.md) §8.7 | 渲染内核层（compiler 原语目录 + det 确定性基础包） |
| 挂一个项目级组件目录（自定义组件/原子/效果） | `packages/engine/registry/src/loader.ts`（`resolveComponentRoots`／`findComponentDir`） | `packages/sdk/{api,cli}` 的 `componentRoots` 与 `--components-dir`、`tests/unit/registry/component-roots.test.ts` | 画面能力层 |
| 挂一个项目级自定义原语模块 | `packages/engine/compiler/src/primitives/custom.ts`（`resolvePrimitiveModules`） | `packages/engine/compiler/src/host-template.ts` 的注册与 `__ready` 失败路径、`tests/unit/compiler/primitives-wiring.test.ts` | 渲染内核层 |
| 模型描述的结构或几何构造 | `packages/engine/scene3d/src/model-doc.ts` | `packages/engine/scene3d/src/digest.ts`（摘要）、`packages/engine/compiler/src/adapters/scene3d.ts`（vendor 落点与 three 别名）、组件里 `kind: model-doc` 的资产 | 渲染内核层 |
| 场景描述的结构、地形/水面/相机行为 | `packages/engine/scene3d/src/scene-doc.ts` | 组件里 `kind: scene` 的资产、`packages/engine/compiler/src/host-template.ts`（`ctx.scene3d` 的实例绑定与 `ctx.fps`）、`tests/unit/scene3d/scene-doc.test.ts` | 渲染内核层 |
| 三维游戏：车辆/输入时间线/AI/HUD、烘焙与固定步长物理 | `packages/engine/scene3d/src/game-doc.ts` | 场景描述里的 `game` 段、`vendor-entry.ts` 的 `buildScene`（拿到 fps 后烘焙）、`tests/unit/scene3d/game-doc.test.ts`、`tests/gates/phaseP6-contract.test.ts` | 渲染内核层 |
| 造型求解（形/色阶/骨架/排版/镜头/几何/材质/灯光） | `packages/engine/authoring/src/{geometry,shading,figure,typography,motion}/` | `src/catalog.ts` 的成员清单、`npm run authoring:catalog`、[development](development.md) §3.14、`tests/unit/authoring/` | 渲染内核层 |
| CLI 参数或退出码 | `packages/sdk/cli/src/index.ts` | [development](development.md) §3.1、[architecture](architecture.md) §4.3 | 出片系统层 |
| 文档或入口 | [AGENTS.md](../AGENTS.md) §1 | `npm run docs:check` | 不属于三层（工程设施） |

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
| 32 个 authoring 成员的参数面/默认值/错误码 | `packages/engine/authoring/src/catalog.ts`（`catalog.json` 是产物） | `UT-AUTHORING-000b`、`npm run authoring:catalog` |
| 组件清单与索引 | `components/*/*/manifest.json` | `npm run registry:index`（`components/registry/index.json` 是产物） |
| 文档入口与拥有者 | [AGENTS.md](../AGENTS.md) §1–§2 | `npm run docs:check`（只守覆盖与链接） |
| 文档体系判据（选择、新建、引用、检查清单） | [doc-system](doc-system.md) | 评审（`docs:check` 只验链接与入口覆盖） |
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
