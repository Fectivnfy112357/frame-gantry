# 图形化渲染框架 + SDK 详细开发文档

本文拥有的唯一主题：**包与文件清单、共享契约的字段形态、模块接口、测试策略与「文档↔实现」差异登记**。阶段计划、落地顺序、实施现状与成本不在本仓（见 §9）。

分层与确定性口径见 [architecture](architecture.md)；每道门的判据见 [gates](gates.md)；目录落点见 [code-map](code-map.md)；选型见 [tech-stack](tech-stack.md)。

实现状态**不在标题行断言**：「文档↔实现」的差异见 §5.2，未决项见 §7；阶段计划、落地顺序、实施现状与成本不在本仓（见 §9）。

本文定位：把架构落成可按 `/tdd` 逐条开发的实施规格。回答「哪个文件、哪个函数、什么类型、哪道门禁读什么、失败说什么、用哪个用例证明」；不回答「要不要这么做」（架构已裁）与「阈值取多少」（未决项见第 7 节）。

---

## 0. 阅读约定

### 0.1 本文新增的标记

继承 [architecture](architecture.md) §1.2 的五类标记（〔实测〕〔源码〕〔未验证·文档自述〕〔设计决定〕〔待验证〕），**本文不产生新的一手证据**：凡本文自定的取舍一律标〔设计决定〕，凡引用架构结论一律标明出处段落。另加五类实施期标记：

| 标记 | 含义 | 处理方式 |
|---|---|---|
| 〔建议默认〕 | 未裁决项的建议值。可执行、可被验收，但**不是硬约束** | 用户裁决前按此实现；裁决后单点替换（第 7 节给替换点） |
| 〔待裁决 Dn〕 | 指向§7.1 第 n 项 | 不得写成硬约束；实现必须留出切换位 |
| 〔占位·D6〕 | 包名与命名空间占位（§7.1 的 D6 未裁） | 只在 `packages/engine/schema/src/naming.ts` 一处定义，其余全部引用它 |
| 〔架构缺口 An〕 | 架构文档内部不一致或表述缺口，不改架构，登记在本文 §8 | 本文按「建议修法」实现，并在代码注释指向 An |
| 〔建议口径〕 | 架构给了方向但没给可执行形式（如判据伪代码、错误分类映射），本文补足 | 若与架构原文冲突，以架构为准并登记 An |

### 0.2 与架构的编号关系

| 项 | 约定 |
|---|---|
| 门禁数 | **编号 29 个 / 在役 26 道**：编号 G1–G12、G14、G15、G17–G31；G13 并入 G11c、G16 并入 G4，G22/G24/G26 已退役，**编号一律保留不复用**；目录见 [gates](gates.md) |
| 子判据 | G3 分 a（静态）/b（渲染中越权读）；G6 分 a–f；G11 分 a（静态）/b（探针）/c（构造期）。子判据共享 gateId，用 ruleId 区分 |
| 阶段 | S0–S10 与 [architecture](architecture.md) §4.1 一致；本文不新增阶段 |
| 门禁执行段 | `A` 静态 / `B` 构造期 / `C` 探针 / `M` 渲染中 / `P` 渲染后 / `PUB` 发布（[architecture](architecture.md) §6.2 的六段） |
| 失败语义 | F1 fail-closed / F2 fail-soft / F3 refuse / F4 warn（[architecture](architecture.md) §4.2），本文不新增语义 |
| 可信等级 | B 落盘可重算 / S 自报须配 B 类复核 / X 外部工具产物 / D 声明基线（[architecture](architecture.md) §3.3） |
| 章节编号 | 本文的章节号是**引用接口**：`§5.2` 被二十多处（含代码注释与测试）按号引用，所以**不重排、不复用**。编号从 3 直接跳到 5——中间那一格在本文件的全部历史版本里都没有内容，它不是被删掉的计划段，也**不补一个空节**去填号（空节读起来像已经覆盖，实际什么都没说）。同类留洞：编号 13 与 16 在门禁编号里也不复用 |
| 用例编号 | `UT-` 单元、`CT-` 契约、`GT-` 门禁必失败（block）、`GR-` 门禁必通过、`GN-` 门禁必须产生**指定的非 pass 状态**（`not-implemented`/`needs-threshold`/`needs-evidence`/`warn`，形如 `GN-G20-02 needs-threshold`）、`E2E-` 端到端、`SIL-` 静默失败、`REG-` 回归基线 |
| Phase | Phase 0 与 Phase A–D 的命名沿用早期可行性方案（A 最小闭环 / B 音频与校验 / C 组件库与主题 / D 3D 与游戏），另加 Phase E（交付与发布门禁收口）。**不重命名既有 Phase** |

### 0.3 交叉引用怎么写

本文不再维护「架构段落 → 本文段落」的锚点表：两份文档各自有稳定的小节编号，交叉引用直接写成 `[architecture](architecture.md) §X.Y` 或 `[gates](gates.md) §X`。多一张映射表就多一份会漂移的副本，而链接检查已经能证明路径可达。

---

## 1. 包、目录与文件清单

### 1.1 命名空间（占位，待裁决）

§7.1 的 D6 未裁，本文一律用 `@framegantry/*` 作**占位**，并集中在一处定义：

```ts
// packages/engine/schema/src/naming.ts
export const PACKAGE_SCOPE = '@framegantry' as const   // 〔占位·D6〕
export const scopedName = (pkg: string) => PACKAGE_SCOPE + '/' + pkg
```

替换点只有三处，裁决后一次性改完，不散落在代码里：

| 替换点 | 文件 | 现状 |
|---|---|---|
| 包前缀 | 各 `package.json`的`name` 与包间 `import` | 由 `PACKAGE_SCOPE` 生成；导入路径用 tsconfig `paths` 别名，不写死前缀 |
| 组件 id 前缀 | `components/*/*/manifest.json`的`id`（形如 `shot.title-push`） | 不带 scope，天然与包名解耦；registry 索引键用裸 id，见 §3.3 |
| 运行时全局名 | 浏览器内注册表挂载点 `window.__renderSdk` | 由 `PACKAGE_SCOPE` 派生；G6 复扫只认这个常量，不认字面量 |

**规则**：`packages/engine/*/src/**`、`packages/sdk/*/src/**`、`components/**`、`components/themes/**` 不得出现字面量 `'@framegantry'`，除 `naming.ts` 一处；`grep -c` 在**源码**范围内断言 ≤ 1。

**唯一例外**：`package.json`的`name` 必须是字面量（JSON 不能 import TS 常量），因此 §1.1 上表的「由 `PACKAGE_SCOPE` 生成」对 `package.json` 不成立。`CT-SCHEMA-09` 改为两条断言：① 源码范围内 `'@framegantry'` 出现 ≤ 1 次；② 全部 `packages/engine/*/package.json#name`、`packages/sdk/*/package.json#name` == `{PACKAGE_SCOPE}/{目录名}`（读 `naming.ts` 常量比对），D6 裁决后只需改 `naming.ts` + 批量改 JSON，一步可机械完成。

### 1.2 目录树（最终落法）

对照架构 §2.2 展开到文件级。★ 表示本文新增的具体文件（架构只给到包级）。

**归属**：本节是**设计期**目录树（目标形态），随接口变化而变；目录级职责与改动落点以 [code-map](code-map.md) 为准。两者不一致时按实现为准，并记入本文 §5.2。**树里 `shared/`、`atoms/`、`assets/` 是设计期占位，当前磁盘上不存在**（§5.2 E16）。

```
framegantry/
  package.json                  # 私有根，npm workspaces（用 npx，不引 pnpm，见 tech-stack）
  tsconfig.json                 # 单一配置：strict、ES2022、moduleResolution=Bundler、noUncheckedIndexedAccess、noEmit
  .dependency-cruiser.cjs       # 架构 §2.3 五条硬规则 + 本文补充的可执行形式（§1.9）；层级禁入只由它承担
  package-lock.json             # 版本唯一来源（架构 §1.3）
  packages/engine/              # 十二个内核包，一个子目录一个 npm workspace 包
    schema/                     # 零运行时依赖（除 ajv 由 devDependency 提供校验）；src/docs/ 是装配文档骨架
    det/                        # 确定性基础（rng/ease/spring/time）；不 import 其它 @framegantry 包
    raster/                     # 栅格适配层（网格/采样/限色/抖动/网点/通道/扫描线/颗粒/场/fillPoly/PNG）
    authoring/                  # 造型求解（路径/样条/布尔/外扩/色阶/色带/明暗/骨架/排版/机位/关键帧；包根 6 导出、32 成员）
    registry/
    compiler/
    runtime/
    postprocess/
    validator/
    gates/
    scene3d/                    # 模型描述与场景描述构造（参数化几何 + 布尔 + 几何摘要；地形/水面/天空/灯光/实体/相机）+ 三维游戏层（车辆/输入时间线/AI/HUD 校验、固定步长烘焙）；不 import three
    game/
  packages/sdk/                 # SDK 两个包（api / cli）
    api/                        # 编排层（defineProject → compile → render → validate → judge）
    cli/                        # 命令行入口、命令分发、退出码
  components/
    shared/                     # 跨组件共享代码，必须显式，引用时计入声明资产（G9）
    atoms/ effects/ shots/ segments/ layouts/ dataviz/ hud/
    themes/
      dark-grid/  light-editorial/  # 两套即可支撑 G25 的「跨 ≥2 主题」
    registry/                   # 生成的索引与登记表（index.json / contract-tests.json / lint-waivers.json / …）
  tests/fixtures/
    gates/<gateId>/must-fail/   # 每道门至少一个（[gates](gates.md) §6）
    gates/<gateId>/must-pass/
    baseline/                   # 反向用例与已登记基线
    faults/                     # 六个：fx-silent-black / fx-no-root / fx-no-notimeline / fx-lint-error / fx-font-fallback / fx-no-observation
    plans/                      # 冻结的 RenderPlan 样本（golden）
    pixels/                     # 8x8 / 16x16 golden PNG，用于 Validator 单测
    browser/                    # 页面级 harness（真实 Chrome 用）
  tests/
    unit/  contract/  gates/  e2e/          # 没有 regression/（从未实现，见 §1.11 测试命令行）
  src/tooling/scripts/          # 可执行脚本
    gate-selftest.mjs           # 批量跑 tests/fixtures/gates/*，输出期望矩阵（[gates](gates.md) §8）
    md-table-lint.mjs           # 表格列数一致性自检（列数错位会让判据整行失效）
    spec-sync.mjs               # 文档字段表 ↔ schema 属性集合双向断言（§2.7）
    registry-index.mjs          # 生成 components/registry/index.json（G25⑤）
    gen-schema.mjs              # zod → JSON Schema
    scan-memory-probe.mjs       # 扫描峰值 RSS 探针（原 Phase B 判据③）
  src/tooling/data/             # 脚本读的数据表（不是代码）
    input-alias.json            # [gates](gates.md) §2 输入表的别名表（UT-GATE-07 用）
    md-lint-known-gaps.json     # 已知缺口登记（md:lint 的豁免清单，正常应为空）
    docs-case-gaps.json         # 文档用例欠账登记（docs:cases 的规格项）
  （文档在 `doc/`，清单与归属见 [AGENTS.md](../AGENTS.md) §1 入口表）
  （计划中的 baseline-register.mjs / doc-coverage.mjs / make-pixels.mjs 均不存在，见 §1.11 说明）
```

**为什么把 `components/` 与 `packages/engine/`+`packages/sdk/` 分开**：架构 §2.2 已裁（组件是独立发布单元）。本文只补一条：`components/shared/` 下的模块**不得**被 `packages/engine/*`、`packages/sdk/*` 反向引用（dependency-cruiser 规则 `no-sdk-imports-components`），否则 SDK 主包会随组件库膨胀，违背「按需加载单个组件」。

### 1.3 `packages/engine/schema`（§2 的类型与 JSON Schema）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/naming.ts` | 命名占位 | `PACKAGE_SCOPE`、`scopedName` | 无 | 不导出任何业务常量 |
| `src/version.ts` | 三个版本号与兼容矩阵 | `SCHEMA_VERSION`、`PLAN_VERSION`、`MANIFEST_VERSION`、`isCompatible(a,b)` | 无 | 不读 `package.json`（避免循环） |
| `src/project.ts` | 调用者输入 | `Project`、`NormalizedProject`、`RenderMode`、`Thresholds`、`AudioTrack`、`RoundingLogEntry` | `zod`（见下） | 归一化实现在本包 `normalize.ts` |
| `src/theme.ts` | 主题与 token | `Theme`、`ThemeOverrides`、`ResolvedTheme`、`TokenRef`、`ThemeVariant`、`TokenGroup` | `project.ts` | 不做解析（在 `compiler/theme-resolve`） |
| `src/timeline.ts` | 编排树 | `TimelineNode`、`ComponentInstance`、`InstancePath`、`SlotValue`、`RelativeFrame`（branded） | `project.ts` | 不做帧分配（在 `packages/engine/registry/src/instance-tree.ts`） |
| `src/manifest.ts` | 组件契约 18 字段（16 必填 + `layout`/`slots` 可选） | `ComponentManifest`、`InputSpec`、`ChildrenSpec`、`ThemeTokensSpec`、`AssetSpec`、`LicenseSpec`、`TimingSpec`、`RandomnessSpec`、`AcceptanceSpec`、`ColorDeviation`、`ExpectKind`、`DrawContract`、`FailureHints`、`Granularity`、`Modality`、`Capabilities` | `theme.ts`、`timeline.ts` | 不读磁盘 |
| `src/plan.ts` | S3 冻结计划 | `RenderPlan`、`PlanComponent`、`Cut`、`ExpectedBlack`、`FrameAttribution`、`EncodeSpec`、`EnvRequirement`、`PlanGates` | `manifest.ts`、`project.ts` | 不含运行时观测值 |
| `src/artifact.ts` | 编译与输出产物 | `BuildArtifact`、`StructureFacts`、`InjectedResource`、`LintFinding`、`ComponentClosureEntry`、`AssetFile`、`OutputArtifact`、`FrameSet`、`RenderEnv`、`MediaProbe`、`AudioMeasurement`、`TimingObserved`、`TimingReported` | `plan.ts` | 不含门禁结论 |
| `src/verdict.ts` | 裁决模型 | `GateId`、`GateStatus`、`InputTrust`、`GateVerdict`、`GateError`、`FailSemantic`、`GateStage`、`RuleId` | 无 | 不做格式化（在 `gates/messages`） |
| `src/report.ts` | 校验报告 | `ValidationReport`、`RuleResult`、`ReportStatus`、`ObjectRef`、`ToolVersions`、`ThresholdSource` | `verdict.ts` | 不做测量 |
| `src/fingerprint.ts` | 承诺边界载体 | `RenderFingerprint`、`CompareMode`（C1/C2/C3）、`FingerprintComparison`、`BaselineRef` | `verdict.ts` | 不做比较（在 `validator/rep`） |
| `src/invoke.ts` | 唯一入口结果的判别式联合 | `RunResult`、`DeclareResult`、`PreflightResult`、`ProbeResult`、`RenderResult`、`FullResult` | 以上全部 | 不含 I/O |
| `src/normalize.ts` | S1 项目语义归一化 | `normalizeProject`、`mapTimeToFrames`、`roundingLogOf` | `project.ts`、`threshold-defaults.ts` | 不做槽位裁决（G2） |
| `src/evidence.ts` | G31 跨层运行留痕 | `RunManifest` 与阶段、产物、证据引用字段 | `verdict.ts`、`invoke.ts` | 不拥有 SDK 的 evidence index / delivery package 类型 |
| `src/docs/define.ts` | 作者文档结构解析 | 11 个 canonical `define*Doc` 与统一错误指针处理 | `docs/schemas.ts`、`internal/errors.ts` | 不做语义闭包检查（`docs/check.ts`）；SDK 显式重导出这些入口 |
| `src/docs/check.ts` | 作者文档语义闭包预检 | `docIssues`、`checkDocResult`、`DocCheckResult` | 文档 schemas 与 asset checks | 不提供 SDK 唯一用户入口；`checkDoc` / `assertDoc` 由 SDK 暴露 |
| `src/validate.ts` | schema 校验（ajv） | `validateProject`、`validateManifest`、`validatePlan`、`validateArtifactFact`、`SchemaError`（带 `instancePath`） | `json-schema/*.json`、`ajv` | 不实现门禁裁决（G1 只调用 `validateProject`，判定在 `gates/pre/g01`） |
| `src/json-schema/*.schema.json` | 机器可校验 schema（schema 形态见本文 §2.3） | — | 无 | 不手写第二份字段语义；由 §2.5 的生成器从 zod 导出，CI 断言双向一致 |
| `src/digest.ts` | 稳定序列化与 hash | `stableStringify`、`sha256Hex`、`digestOf`、`sortedDigest` | `node:crypto` | 不做业务字段筛选（各消费方明列字段） |

**依赖选择说明**〔设计决定〕：schema 层用 `zod` 定义类型并导出 JSON Schema（`zod-to-json-schema`），避免「TS 类型 + 手写 JSON Schema」两份漂移——「只有 Markdown 表格、没有机器可校验 schema」的痛点，双份手写会把同一个痛点平移。**该依赖放宽了架构 §2.2「`schema/` 零运行时依赖」的字面表述**（保留其意图：`declare` 不依赖浏览器与 ffmpeg），因此登记为本文 **§8 的 A13**，不当作已裁结论。代价：`zod` 成为 `schema` 的运行时依赖，与「零运行时依赖」的原意（让 `declare` 能在无浏览器、无 ffmpeg 的机器跑）不冲突：`zod` 是纯 JS，无原生模块。**若用户不接受该依赖**，替代方案是 `json-schema-to-typescript`（反向生成），CI 校验同一份 `.schema.json`；切换只影响本包，不影响上层。

### 1.4 `packages/sdk/api`（L0 之外的编程式 API）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 对外唯一入口 | `defineProject`、SDK 流程入口、`checkDoc` 与 SDK 专属留痕类型 | 下表各模块 | 不实现任何阶段逻辑（只编排）；engine 的阶段函数不在此重复导出 |
| `src/brand.ts` | **未落地**（§5.2 E24）：无同名模块，`artifactBrand` 实际在 `packages/engine/schema/src/artifact.ts` | `artifactBrand`（unique symbol）、`assertBuildArtifact` | `schema` | 不导出绕过函数 |
| `src/define-project.ts` | S0 构造与浅校验 | `defineProject(input: ProjectInput): Project` | `schema` | 不做归一化 |
| `src/compile.ts` | S1–S4 编排 | `compile(project, opts: CompileOptions): Promise<CompileResult>`；S1 归一化由 schema、S2 解析与计划由 registry、S4 编译由 compiler 承担；SDK 将安装包内 `components/` 作为内置解析根 | `schema`、`registry`、`compiler`、`gates` | 不实现阶段算法、不启动浏览器 |
| `src/encode.ts` | S6–S7 高层编排 | `renderFrames`、`renderFilm`；分段渲染委托 runtime，编码委托 postprocess | `runtime`、`postprocess` | 不实现分段策略或编码算法 |
| `src/validate.ts` | **未落地**（§5.2 E24）：无同名模块，编排在 `src/run.ts` | `validate(out, plan, manifests, baseline?): Promise<ValidationReport>` | `postprocess`、`validator`、`gates` | 不改产物 |
| `src/judge.ts` | **未落地**（§5.2 E24）：无同名模块，编排在 `src/run.ts` | `judge(report, plan, ctx: JudgeContext): Promise<GateVerdict[]>` | `gates` | 不测量（只裁决） |
| `src/errors.ts` | **未落地**（§5.2 E24）：无同名模块，`SdkError` 在 `packages/engine/schema/src/internal/errors.ts`，SDK 侧拒绝项在 `src/refuse.ts` | `SdkError`、`GateBlockedError`（携带 `GateError[]`）、`RefuseError`（携带替代方案）、`InternalError` | `schema` | 不吞错误 |
| `src/run.ts` | 四级入口统一编排与 I/O | `run(project, entry: Entry, opts): Promise<RunOutcome>`；play 文档委托 `scene3d` 编译 | 各 engine owner、CLI 输入与输出文件系统 | 不复制阶段算法、不扩 PlayDoc schema |
| `src/evidence-types.ts` | SDK 留痕与交付专属类型 | `EvidenceIndex`、`DeliveryPackage`、`LicenseManifest` 与 evidence ref 分类 | `schema` 的 `Entry` / `GateVerdict` | 不定义跨层 `RunManifest`（归 schema） |
| `src/check-doc.ts` | SDK 唯一 `checkDoc` / `assertDoc` 入口 | `checkDoc`、`assertDoc` | `schema` | 不复制预检判据 |

SDK tarball 从包入口的 `import.meta.url` 定位安装包根，并将其内置 `components/` 交给 registry 作为后备根。调用工程自己的 `components/` 命中优先于包内同 id 组件；包内根补充工程未提供的 id。主题同样先读工程 `components/themes/`，缺失时回退到包内主题。该根只用于 SDK 的组件/主题解析，不改变生产 registry 索引的枚举口径；显式 `componentRoots` 的同名冲突仍拒绝。

**关键决定：五个业务动词、四级入口靠 `stopAt`**〔停点划分见架构 §2.4，声明式面见 §3.2；本文给实现形式〕：对外导出 `defineProject`/`compile`/`render`/`validate`/`judge`/`declareOnly` 六个符号，其中 `declareOnly` 是 `compile({stopAt:'declare'})` 的别名（不是独立阶段）。`compile` 接受 `stopAt: 'declare' | 'preflight' | 'compile'`；`render` 接受 `skipValidation`（对应 `render` 入口）；`run` 用 `entry` 枚举把停点翻译成 `stopAt`/`skipValidation` 的组合。**不新增第六个业务动词**：`run` 是入口编排器（entry → 停点映射），不是动词；把那句含糊的「不新增第六个动词」按此定义，避免与导出六个符号矛盾。

### 1.5 `packages/engine/registry`（L2 的索引与加载部分）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 门面 | `openRegistry(root): Registry` | 下列 | 不含业务 |
| `src/index-file.ts` | **未落地**（§5.2 E24）：实现文件名为 `src/index-build.ts`（读写 `components/registry/index.json`） | `readIndex`、`writeIndex`、`indexEntryDigest`、`assertIndexInSync` | `schema/digest` | 不加载组件 module |
| `src/resolve.ts` | S2 解析与 RenderPlan 组装 | `resolveProject(np, registry, assets): Promise<ResolvedProject>` | `schema`、registry loader/tree | 不读资产字节（L8 读） |
| `src/loader.ts` | 闭包解析与按需加载 | `resolveClosure`、`loadManifest`、`loadModuleSource`、`loadAssetRefs` | `schema`、`node:fs` | 不执行组件代码（浏览器内执行） |
| `src/instance-tree.ts` | 树构建、深度、区间、归因 | `buildInstanceTree`、`computeAttribution`、`assertDepth`、`relativeFrameOf` | `schema` | 不判裁决（G4 读它的输出） |
| `src/seed.ts` | `instanceSeed` 派生 | `deriveInstanceSeed(projectSeed, path: InstancePath): number` | `schema/digest` | 不依赖实例序号（架构 §3.5 明令） |
| `src/validate-manifest.ts` | manifest 纯函数校验（供 G4/G25 共用） | `checkManifestFields`、`checkConsumers`、`checkNesting`、`checkAcceptance` | `schema` | 不做 I/O、不做裁决 |
| `src/runtime-loader.ts` | **未落地**（§5.2 E24）：无同名模块，浏览器侧注册由编译产物注入 | `__renderSdk.register`、`__renderSdk.drawAt`、`__renderSdk.ready` | 无（浏览器内零依赖） | 不 import 任何 Node 模块 |

**分工**〔设计决定〕：`instance-tree.ts` 产计划（S3），`gates/pre/g04` 判计划（L4）。两者共用 `validate-manifest.ts` 的纯函数，但 **G4 必须从 `plan.components[]` 重算归因**，不得读 `instance-tree` 的中间对象（架构 §3.3 的 S 类规则、[gates](gates.md) §5 的 G4 卡）。这是「同一函数、两次调用、比对结果」的模式，全文统一。

### 1.6 `packages/engine/compiler`（L3）

候选绘制入口由 `adapters/vector-layer.ts` 解释声明。route 连接命名容器，mask 对整层合成结果乘透明度。DOM 挂载的矢量层按容器等比居中并逐帧求值，marker 沿弧长移动，particles 与遮罩共用单层粒子预算和同一实例时钟。Pixi 与 three 挂载静态纹理，动态声明缺时钟时拒绝。SVG 几何属性按标签检查。字体由浏览器在实际文本节点成形和换行，逐帧检查字形覆盖，表内 advance 仅用于离线查询。

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 编译门面 | `compilePlan(plan, theme, resolved, opts): Promise<BuildArtifact>` | 下列 | 不启动浏览器、不判 lint 阻断 |
| `src/host-template.ts` | `index.html` 生成（结构标记唯一产源） | `renderHostHtml(input): string`、`StructureMarkerPlan` | `schema` | 不允许调用者注入片段 |
| `src/timeline-registry.ts` | `window.__timelines = {<id>: tl}` 与 `data-no-timeline` | `emitTimelineRegistry`、`emitNoTimelineFlag` | 无 | 不生成数组形式（架构 G6-c 明拒） |
| `src/draw-loop.ts` | **未落地**（§5.2 E24）：无同名模块 | `emitDrawLoop(activeByFrame): string` | `schema` | 不碰绘制细节（交 adapter） |
| `src/theme-inject.ts` | **未落地**（§5.2 E24）：无同名模块 | `injectTheme(resolved): { css: string; js: string }` | `schema` | 不做解析（在 `theme-resolve`） |
| `src/theme-resolve.ts` | token 求值、别名、循环检测、override 合并 | `resolveTheme(theme, overrides): ResolvedTheme`、`ThemeResolveError` | `schema` | 不读组件 |
| `src/closure.ts` | 闭包裁剪：script 与 preload 只注入被引用组件 | `computeClosure`、`emitScriptTags`、`emitPreloads`、`assertNoBarrel` | `registry` | 不做整包预加载 |
| `src/bundle.ts` | 每组件打包与 `moduleDigest` | `bundleComponent`、`moduleDigestOf(bundleText): string` | `esbuild` | 不对外暴露 hash 实现（L4 必须能独立重算，见 §2.4） |
| `src/lint-theme.ts` | `LINT-THEME-001..006` 静态扫描（只产 findings） | `scanThemeLiterals`、`scanThreeParams`、`LintThemeFinding` | `schema`、`typescript`（AST） | 不裁决（G3a/G29 在 L4 自己重跑） |
| `src/css-scan.ts` | **未落地**（§5.2 E24）：无同名模块 | `scanCssMotion` | `postcss` | 不改写 CSS |
| `src/det-scan.ts` | **未落地**（§5.2 E24）：无同名模块 | `scanDeterminism`、`DetFinding` | `typescript` | 不扫 `node_modules`（架构 §5.3 边界） |
| `src/adapters/index.ts` | **未落地**（§5.2 E24）：无同名模块 | `Adapter`、`registerAdapter`、`getAdapter(modality)` | `schema` | 不允许组件自选 adapter |
| `src/adapters/dom.ts` | DOM/CSS/SVG 通道 | `domAdapter`、`ctxStyle`、`ctxFillDom` | `schema` | 不自动播放 CSS 动画 |
| `src/adapters/pixi.ts` | **P4 已落地**（§5.2 E28）：主题 → 实例配置 `pixiConfigFor`，以及三段 vendor 的文件名常量；页面运行时是同目录 `pixi-page.ts` 的 `installPixiRuntime(win)` | `pixiConfigFor`、`PixiInstanceConfig`、`PIXI_CORE_VENDOR_FILE`／`PIXI_FILTERS_VENDOR_FILE`／`PIXI_ADAPTER_FILE`；`installPixiRuntime`（`pixi-page.ts`） | `schema`、`pixi.js`／`pixi-filters`（只在 vendor 层） | 不启动 ticker（关自动推进、每帧手动渲染，见 design-3d-and-game.md 的「确定性」一节） |
| `src/adapters/three.ts` | three 通道 | `threeAdapter`、`ctxMaterial`、`ctxLight`、`ctxPost` | `schema` | 不做每帧 rAF 自走 |
| `src/primitives/` | **已落地**（§5.2 E29，取代 E24 里这一条）：目录含 `registry.ts`（`PrimitiveRegistry`、命名空间摊平）、`draw.ts`／`composite.ts`／`audio.ts`（compiler 原语域）、`builtin.ts`（内置符号的唯一清单，符号数只在 [design-3d-and-game](design-3d-and-game.md) §9.1 给）、`custom.ts`（项目级原语模块的解析与校验）、`index.ts`（`createPagePrimitives`）。确定性域函数由独立的 `packages/engine/det/` 包提供，compiler 不再保留转发模块 | `PrimitiveRegistry`、`createBuiltinRegistry`、`createPagePrimitives`、`resolvePrimitiveModules`、`BUILTIN_PRIMITIVES`、绘制/合成/音频函数与各自的 `*Error` | `schema`（只用类型）、`det` | 不产生可编排实例（§3.5 分工表）；不 import `node:` 与浏览器全局（同一份代码既进页面 vendor 又被 Node 侧调用） |

### 1.7 `packages/engine/runtime`（L5）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 渲染门面 | `renderFrames(artifact, plan, opts): Promise<FrameStageResult>` | 下列 | 不判画面对不对 |
| `src/chrome-lock.ts` | 锁定值与环境变量优先级 | `LOCKED_VERSIONS`、`resolveBrowserPath(env): {path, varName}`、`BROWSER_PATH_VARS` | `schema` | 不自行探测 GPU（架构 §5.4） |
| `src/argv.ts` | **唯一 argv 构造点**（G11c 读它） | `buildHyperframesArgv(opts): string[]`、`REQUIRED_FLAGS`、`EnvDriftPolicy` | `schema` | 不接受调用者追加任意参数 |
| `src/driver.ts` | 起进程、收 exit/log | `spawnHyperframes(argv, opts): Promise<DriverResult>` | `node:child_process` | 不解析业务错误（交 G12） |
| `src/capture.ts` | 帧目录扫描与命名连续性 | `scanFrames(dir): FrameSet` | `node:fs` | 不比对像素 |
| `src/watchdog.ts` | 超时与 stall（`timingObserved`） | `watchFrames(fs, policy): Promise<WatchResult>`、`computeTimingObserved` | `node:fs` | 不读 L5 自报的 timing |
| `src/meta.ts` | **新增**：解析宿主结构化 render 元数据 | `parseRenderMeta(path): RenderMetaEvent[]`、`latestByStatus` | `node:fs` | 不回退猜测：元数据缺失就返回空数组，由 G12/G15 判 `needs-evidence` |
| `src/requests.ts` | 服务器访问日志 → `requests[]` | `parseAccessLog(path): RequestRecord[]` | `node:fs` | 不读页面侧 PerformanceObserver 作权威 |
| `src/render-env.ts` | `RenderEnv` 采集与参数分类 | `collectRenderEnv(probe, argv): RenderEnv`、`classifyFlags` | `schema` | 不比较 hostDerived（只记录） |
| `src/probe.ts` | 探针段（G8、G11b 的数据源） | `probePage(artifact, opts): Promise<ProbeReport>` | `driver` | 不渲帧 |
| `src/segments.ts` | S4 分段策略 | `parseFrameRange`、`planSegments`、`segmentsJsonPath` | 无阶段策略副本 | 不改变帧序与续渲口径 |
| `src/render-segments.ts` | S5 分段渲染及帧状态组装 | `renderArtifact`、`SegmentRenderOutput` 与分段结果类型 | 渲染门面、分段计划 | 不实现编码算法 |
| ~~`src/theme-guard.ts`~~（**不存在**） | `G3b`：越权读计数由 `compiler/src/host-template.ts` 注入的 Proxy guard 记录，由 `runtime/src/index.ts` 解析日志 | 无单独模块 | 无 | 不修改 theme 值；**哨兵** `__renderSdk:theme-guard-channel` 由宿主 bootstrap 打印，无哨兵即观测缺失 |

### 1.8 `packages/engine/postprocess` / `validator` / `gates` / `cli`

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `postprocess/src/index.ts` | L6 门面 | `postprocess(input): Promise<MediaStageResult>` | 下列 | 不回写帧 |
| `postprocess/src/encode.ts` | S6 帧序列编码核心 | `encodeFrames` 及编码结果/选项类型 | `ffmpeg.ts`、`schema` | 不做 CLI 或 SDK 高层编排 |
| `postprocess/src/ffmpeg.ts` | `ProcessRunner`（唯一执行外部工具处） | `runTool(cmd, args): Promise<ToolResult>`、`toolVersion(cmd)` | `node:child_process` | 不拼 shell 字符串（数组传参） |
| `postprocess/src/loudnorm.ts` | 两遍 `loudnorm` + `alimiter` | `normalizeAudio(in, target): Promise<AudioPass`>` | `ffmpeg.ts` | 不把 input/output 估计当结果 |
| `postprocess/src/mux.ts` | 封装 | `mux(frames, audio, encodeSpec): Promise<string>` | `ffmpeg.ts` | 不改 `encodeSpec` |
| `postprocess/src/probe.ts` | `ffprobe` → `MediaProbe`（X） | `probeMedia(path): Promise<MediaProbe`>` | `ffmpeg.ts` | 不推导结论 |
| `postprocess/src/measure.ts` | 解码复测 LUFS/TP/静音（X） | `measureAudio(path): Promise<AudioMeasurement`>` | `ffmpeg.ts` | 不读 loudnorm 估计值 |
| `validator/src/index.ts` | L7 门面 | `validateOutput(input): Promise<ValidationReport>` | 下列 | 不改产物（架构 §2.3 硬规则） |
| `validator/src/frame-source.ts` | 顺序只读帧源 | `openFrameSource(dir): AsyncIterable<FrameRef>` | `node:fs` | 不缓存整段（架构 §7.1） |
| `validator/src/scan.ts` | 单遍扫描 → NDJSON | `scanSequence(src, regions): Promise<ScanSummary>` | `frame-source`、`pngjs` | 不回扫、不存 RGBA 全段 |
| `validator/src/color.ts` | G20 颜色 token 转换 helper | `tokenToRgb(tokens, token)` | 纯 token 字符串表 | 不读取主题文件、不改变 G20 判据 |
| `validator/src/rules/{int,dfr,blk,cut,col,aud,rep,att}.ts` | 规则实现 | `ruleInt`…`ruleAtt`，每个 `(input) => RuleResult[]` | `schema` | 不修改 `thresholds` |
| `validator/src/attribute.ts` | 归因到最内层 | `attribute(frame, attribution, plan): ObjectRef` | `schema` | 不就近归属 |
| `validator/src/thresholds.ts` | 生效阈值解析 | `resolveThresholds(plan, manifests): EffectiveThresholds`、`ThresholdSource` | `schema` | 不设默认值（默认在 gates/thresholds-policy） |
| `validator/src/selfcheck.ts` | `VAL-SELF-001` | `selfError(e): RuleResult` | `schema` | 不把工具异常报成内容不合格 |
| `gates/src/index.ts` | 门禁门面 | `runGates(stage, ctx): Promise<GateVerdict[]>` | 下列 | 不修改任何产物 |
| `gates/src/registry.ts` | 门禁编号清单（29 个编号、在役 26 道）与执行顺序 | `GATE_IDS`、`gatesForStage(stage)` | `schema` | 不与 `RenderPlan.gates` 脱钩（G31 校验） |
| `gates/src/messages.ts` | 7.3 模板与 ruleId 枚举 | `formatGateError(v): string`、`RULE_CATEGORIES`、`ruleId` | `schema` | 不做裁决 |
| `gates/src/waivers.ts` | 三要素 waiver | `checkWaiver(w): WaiverCheck` | `schema` | 不自动延期 |
| `gates/src/thresholds-policy.ts` | `needs-threshold` 产生的唯一处 | `effectiveOrDefault(name, ctx): ThresholdDecision` | `schema` | 不静默用 0 |
| `gates/src/{pre,probe,mid,post,publish}/gNN-*.ts` | 每道门一个文件 | 见 [gates](gates.md) §5 | `schema`、对应层产物类型 | 不 import L1–L7 的业务模块（只读产物） |
| `cli/src/index.ts` | `bin` | `main(argv): Promise<number>` | `sdk` | 不实现阶段逻辑 |
| `cli/src/commands/*.ts` | 五个入口薄壳 | `declareCmd`…`fullCmd` | `sdk` | 不自行拼装 HTML |
| `cli/src/output/{human,json}.ts` | 输出格式 | `renderHuman(result)`、`renderJson(result)` | `schema` | 不吞 `GateError`（架构的 L0 入口层） |
| `cli/src/exit-codes.ts` | 退出码 | `ExitCode` | 无 | 不与失败语义脱钩（§3.11 映射） |

### 1.9 依赖方向：可执行形式

层级禁入的唯一判据是 `.dependency-cruiser.cjs` 的 `forbidden` 数组：规则条数、每条 `from`/`to` 都以该文件为准，本文既不复制摘要也不记数（抄一份就会与实现漂移）。方向与理由见 [architecture](architecture.md) §2.3；CI 跑 `npx depcruise --config .dependency-cruiser.cjs packages/engine packages/sdk components`（与 `package.json` 的 `depcruise` 脚本一致），违规即失败。

其中两条规则的理由值得单独留下（实现细节仍归那个文件）：

| 规则 | 理由 | 怎么证明 |
|---|---|---|
| `sdk` 不得被 `gates` 依赖（双向禁入） | 门禁若 import sdk 就能拿到编译中间态，「只读产物」退化为「读内存」 | 构造负例，见 `tests/unit/deps/dep-rules.test.ts` |
| `runtime` 与 `validator` 互不 import | 复查一致性的独立性来源是「新 browser 实例重渲」，两条路径交叉会让「谁重渲」不可辨 | 同上 |

### 1.10 五个扩展点的落点与强制手段

| # | 扩展点 | 落点 | 注册符号 | 强制手段 | 违规用例 |
|---|---|---|---|---|---|
| 1 | 原子能力 | `compiler/src/primitives.ts` + `adapters/*` | `registerAtom(name, fn)` | 原语**不得**出现在 timeline；G4 检查 `components[].id` 必须能在 registry 解析到 `granularity∈{atom,asset,effect,shot,segment,layout,dataviz,hud}`的manifest（原语无 manifest，因此天然不能进 timeline） | `GT-G04-07` |
| 2 | 组件注册 | `packages/engine/registry/src/index.ts`（Node 侧）+ `runtime-loader.ts`（浏览器侧） | `registerComponent` / `__renderSdk.register` | 与内置同一 schema、同一 G2/G3/G4/G25；无特权通道（架构 §3.2） | `CT-REG-03` |
| 3 | 主题包 | `components/themes/<id>/theme.json` | 无代码符号，纯数据 + `ThemeManifest` | G3a 校验 token 闭包；G29 扫组件库 | `GT-G03-04` |
| 4 | Validator 规则 | `validator/src/rules/custom-*.ts`，id 必须 `VAL-CUSTOM-*` | `registerRule(rule)` | 内置 id 只读；命名空间冲突即失败 | `UT-VAL-11` |
| 5 | 渲染后端 | `runtime/src/index.ts`的`RenderBackend` 接口 | `registerBackend(backend)` | 必须实现帧语义、fingerprint 字段、请求日志三项；缺一即拒绝注册 | `UT-RT-12` |

```ts
// packages/engine/runtime/src/index.ts —— 扩展点 5 的契约形状
export interface RenderBackend {
  readonly id: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'   // 架构 §5.5 rasterBackend 取值
  readonly flags: { backend: string[]; hostDerived: string[] }      // chromeFlagsBackend / hostDerivedFlags 的来源
  render(artifact: BuildArtifact, plan: RenderPlan, opts: BackendOpts): Promise<FrameStageResult>
  probe?(artifact: BuildArtifact): Promise<ProbeReport>              // 可选：node-skia 无探针
  captureMode(): 'beginframe' | 'screenshot' | 'n/a'
}
```

**node-skia 的落法**〔待裁决 D2〕：只提供 `RenderBackend` 的空实现骨架 + `readonly id: 'node-skia'`，`render` 抛 `RefuseError('BACKEND-NOT-IN-V1')`。这样「接口留了、能力不承诺」（架构 §4.2 与 §7.1 的 INV-5：不做自动降级），且若 D2 裁「进 v1」，只需补实现，不动架构。

### 1.11 构建、测试与发布形态

| 项 | 决定 | 理由 |
|---|---|---|
| 模块格式 | 纯 ESM（`"type": "module"`） | 浏览器与 Node 同一份源码；避免 CJS/ESM 双入口带来的行为差异 |
| 语言 | TypeScript strict，`noUncheckedIndexedAccess: true`，`exactOptionalPropertyTypes: **false**`（按实现取值；早期稿写 true） | 文档原意是让「显式 undefined」与「未提供」在类型层可区分；实现取 false，该区别改由 zod `strictObject` 的运行期校验承担。**这是契约语义上的已知差异**：是否改回 true 属代码决策，未在这次改动里 |
| 编译 | `tsc -p tsconfig.json`（单配置、`noEmit: true`），**不产出 dist**，不做 bundle 分发 | 私有仓、本机工具（架构裁决 4）；运行时靠 `node --experimental-strip-types` 直跑 TS。原文档写 `tsc -b` + 10 个 project references，与实现不符 |
| 包导出 | 每包 `exports` 是**显式白名单**（直指源码，无 dist，**没有 `./*` 通配键**）：11 个包中 8 个只有 `"."`；`packages/engine/schema` 另有 `"./contracts-io"`，`packages/engine/runtime` 另有 `"./watchdog"`，`packages/engine/gates` 逐条列出 30 个键（`"."` + `"./all"` + 28 个按门路径）。新增子路径必须显式登记 | 同仓内用 node 的 strip-types 直接解析；显式白名单让「包对外面」可枚举，`./*` 会把内部实现一并暴露。原文档写的 `"./*": "./src/*.ts"` 是上一轮之前的形态，与实现不符 |
| 依赖 | 运行依赖进 `dependencies`（`zod`/`ajv`/`esbuild`/`typescript`/`postcss`/`pngjs`）；宿主类（`hyperframes`/`three`/`pixi.js`/`pixi-filters`/`gsap`）进 `devDependencies` 且**不进分发包** | 架构 §7.2：「会不会被交给别人」；宿主只作本机工具（裁决 4） |
| 版本 | 三处版本号 `SCHEMA_VERSION`/`PLAN_VERSION`/`MANIFEST_VERSION` + `package.json`的`version`；CI 断言四者关系（G30） | 架构 §3.4「只允许增不允许语义变更，须升 planVersion」 |
| 测试命令 | 命令清单的唯一来源是 `package.json` 的 `scripts`，怎么跑见 [AGENTS.md](../AGENTS.md) §3 | 私有仓、本机工具 |
| 文档自检 | `npm run md:lint`（即 `node src/tooling/scripts/md-table-lint.mjs`，无参数，扫仓根与 `doc/` 下的 `.md`） | 表格列数错位会让判据整行失效 |

**层级禁入由谁承担**：由 `dependency-cruiser`（`.dependency-cruiser.cjs` 的 `forbidden` 数组）承担，ESLint 不配 `no-restricted-imports`——**刻意不重复配置**，否则两套判据会漂移。仓库没有 `.eslintrc.cjs`；规则条数以该数组为准，文档不记数。

**工具链**：脚本的唯一来源是 `package.json` 的 `scripts`，**怎么跑见 [AGENTS.md](../AGENTS.md) §3**，本文不复述命令清单（复述就会漂移）。质检链的形状（`verify` 不含测试、`ci:full` 串起全部）在本文 §6.7 说明。
配置文件与固定项：`eslint.config.js`（ESLint flat config + `typescript-eslint` 的 `recommended` 预设，不是 `.eslintrc.cjs`）、`.prettierrc.json`（`semi:false` / `singleQuote` / `printWidth:120` / `trailingComma:"none"` / `objectWrap:"preserve"`）、`.prettierignore`（锚定根目录排除 `/tests/fixtures/`、`/components/registry/`、`/out/`、`/.worktrees/`、`/package-lock.json`、`node_modules/` 与 `*.md`；未锚定的 `tests/fixtures/`、`components/registry/` 会匹配任意层级的同名目录，曾把 `packages/engine/registry/src/**` 与 `tests/unit/registry/**` 一起跳过，现按根锚定）、`.editorconfig`、`.gitattributes`、`.nvmrc`（Node 版本，与 `engines.node` 一致）；`package.json` 增 `engines.node >= 22.18.0` 与 `packageManager`（npm 版本以 package.json 为准），devDependencies 增 `prettier` / `eslint` / `@eslint/js` / `typescript-eslint` / `globals`。
两条落地取舍：① 层级禁入仍只由 depcruise 承担，ESLint 不配 `no-restricted-imports`（见上一节）；② `format` 单次调用即可让已收敛仓库通过 `format:check`，但 Prettier 对「返回对象类型的函数签名」一类构造首轮输出不幂等，首次把这类新文件纳入时可能需要再跑一次。

**`tsconfig.json`的include 有一处空操作**：`"src/tooling/scripts/**/*.mjs"` 在 `allowJs` 未开启（=false）时不会被编译，属代码侧小瑕疵，登记在此不修。

### 1.12 `components/` 与 `components/themes/` 的落法

```
components/shots/open/
  manifest.json          # 18 字段（16 必填 + layout/slots 可选，§2.4.1），G4/G25 的唯一输入
  src/index.ts           # export default defineComponent({ mount, drawAt, unmount? })
  assets/                # 可选；按 content hash 寻址
components/themes/dark-grid/
  theme.json             # { id, primitives, semantic, variants }
  license.json           # 字体等资产许可（若主题带字体）
```

| 约束 | 强制点 | 用例 |
|---|---|---|
| 组件目录名 == `manifest.id` 的点分末段 | G25 `PUB-MANIFEST-ID` | `CT-MANIFEST-02` |
| 组件源码不得 import `packages/engine/*`、`packages/sdk/*` | dependency-cruiser `no-sdk-imports-components` | `UT-DEP-06` |
| 跨组件共享代码只在 `components/shared/`（设计期路径：该目录当前不存在，见 §5.2 E16），且被引用时计入声明资产 | G24 `REQ-UNDECLARED` | `GT-G24-03` |
| 主题必须提供全部 semantic token | G3a `THEME-UNRESOLVED` | `GR-G03-02` |
| 组件必须声明 `themeTokens.consumes` 且跨 ≥2 主题通过 | G3a、G25 `PUB-CONTRACT-TEST` | `CT-THEME-02` |

### 1.13 `packages/engine/authoring`（造型求解）

`authoring` 把作者声明（路径、比例、色带、相机计划、关键帧）解成中间表示（多边形、骨架位姿、档位、位姿）。
它**不是原语**（四域封闭不扩）、**不是组件**（没有 manifest、不进 registry 索引），也**不是第二个场景图**
（三维构件只产出盒体与变换，装配在 `scene3d`）。

```
packages/engine/authoring/
  package.json         # @framegantry/authoring；exports 只有 "."
  catalog.json         # 生成物：32 成员的参数面/默认值/错误码（npm run authoring:catalog，不手改）
  src/index.ts         # 包根恰好 5 个运行期导出
  src/catalog.ts       # MEMBER_NAMES：32 个成员的唯一清单
  src/spec.ts          # 参数面构造器（JSON Schema 子集）+ validateParams
  src/errors.ts        # AuthoringError：E_AUTHORING_<域>_<原因> + JSON 指针
  src/types.ts         # Pt / Poly / 数值与断言工具
  src/solve.ts         # 4 个 solver：shapeSolve / cameraSolve / stageAssemble / motionSolve
  src/levels.ts        # D5：三级求解契约 + 预算 + bakeBounded（baked / keyframes+errorBound / 拒绝）
  src/vendor-entry.ts  # D5：页面侧安装入口（只有 solve 与 query 两条通道，不带 checkDoc）
  src/geometry/        # form.* / path.* / geo.*（10 个成员）
  src/shading/         # cel.* / palette.* / material.* / light.rig（7 个成员）
  src/figure/          # figure.*（4 个成员）+ character.ts（doc.character：2D 骨骼解释器）
  src/typography/      # type.*（3 个成员）
  src/motion/          # camera.* / anim.*（7 个成员）+ timeline.ts / camera-doc.ts / subject-check.ts（doc.timeline / doc.camera / doc.subject）
```

| 约束 | 值 | 判据 |
|---|---|---|
| 包根导出（运行期） | 5 = 1 命名空间 + 4 solver；`checkDoc` 唯一用户入口归 SDK | `UT-AUTHORING-000` |
| 成员数 | 32（只给 `describe` 用，不展开成 32 个导出） | `UT-AUTHORING-000` |
| 命名空间键 | 37 = 32 求解 + 4 文档消费者（`doc.character`/`doc.timeline`/`doc.camera`/`doc.subject`）+ `meta`（求解器版本与预算） | `UT-AUTHORING-000`（额外键必须恰好是这 5 个，多余或缺失都红） |
| `src/` 一级子目录 | 5 | 同上 |
| 单文件行数 | ≤400 | 同上 |
| 跨族依赖 | 2（`@framegantry/det`、`@framegantry/schema`），< 3 | 同上 + `npm run depcruise` |
| 超限例外 | 无 | —— |

**为什么 5 个子目录装下 32 个成员**：计划名字表里的 34 个候选名按 K-1 合并成 31（配对表在 §3.14），EXT-08 再加 `anchor.route`（容器锚点路由）→ 32；
其中 6 个「D4 侧」成员（`geo.module`/`geo.array`/`geo.scatter`/`material.grade`/`material.surface`/`light.rig`）
按「隐藏的设计决定」落进既有子目录：`geo.*` 与 `form.*` 同一件决定「参数 → 显式几何」进 `geometry/`，
材质与灯光与 `cel.*` 同一件决定「参数 → 呈现属性」进 `shading/`。为此不新开第六个目录。

## 2. 共享契约与类型

> 裁决对象与消息格式的字段形态在 [gates](gates.md) §1。本节只保留三份冻结契约、字段专表与阈值表。

### 2.3 三份冻结契约的 TS 形态

#### 2.3.1 `RenderPlan`（架构 §3.1，字段只增不改语义）

```ts
export interface RenderPlan {
  planVersion: string
  sdkVersion: string
  fps: number
  compositionId: string         // G6-a 的比对基准：`plan.compositionId`
  compositionWidth: number      // 合成尺寸：偶数，>= 320（G1）；写进 data-width（G6-b）
  compositionHeight: number     // 同上；**与输出尺寸解耦**（宿主 --resolution 改 deviceScaleFactor，见 §3.7）
  outputWidth: number           // 输出帧尺寸：G14②/G17① 的比对基准；= 合成尺寸 或 预设的对应尺寸
  outputHeight: number
  reproStrategy: 'self-compare' | 'registered-baseline' | 'none'  // 补；**默认改为 'none'**（G22 退役，不再默认渲两次）
  durationFrames: number        // >= 1
  seed: number                  // project 级；每实例 instanceSeed 由 5.6 规则派生
  components: PlanComponent[]   // 已按 parent 关系展开的树（扁平表 + parent 指针）
  cuts: Cut[]
  expectedBlack: ExpectedBlack[]
  frameAttribution: FrameAttribution   // 'frameIndex -> 最内层活跃组件 id 列表' 的紧凑表
  thresholds: Thresholds
  assets: PlanAsset[]
  envRequirement: EnvRequirement
  renderMode: 'standard' | 'no-3d'
  gates: GateId[]               // 本 plan 声明要跑的门禁清单（G31(1) 的比对基准）
  encodeSpec: EncodeSpec
  envDrift: boolean             // 对应 --allow-env-drift；G11a 写入，G11c 读，G31(3) 断言
  roundingLog: RoundingLogEntry[]   // S1 的秒->帧舍入记录（架构 §5.1）
}

// 在 RenderPlan 上新增 4 个字段（`compositionId`/`outputWidth`/`outputHeight`/`reproStrategy`）与 1 处拆分
// （`width`/`height` → `compositionWidth`/`compositionHeight` + 输出尺寸）。
// 按架构 §3.4「只允许增字段、语义变更须升 planVersion」：**这几个字段使 PLAN_VERSION 从 0.1.0 升为 0.2.0**，
// 旧 plan 必须被 G30 拒绝或显式迁移（[gates](gates.md) §5 G30③），不得「尽力解析」。

export interface PlanComponent {
  id: string                    // 'shot.title-push'
  version: string               // semver，已发布不可原地改
  granularity: Granularity
  modality: Modality
  startFrame: number            // 绝对帧，闭
  endFrame: number              // 绝对帧，开
  parent: string | null         // 父实例的 instancePath，根为 null
  instancePath: string          // 'segment.open/children[0]/children[1]'
  instanceSeed: number
  themeTokensUsed: string[]     // 来自 manifest.themeTokens.consumes 的并集
  manifestDigest: string        // sha256(manifest 规范化 JSON)
  moduleDigest: string          // sha256(L3 产出的该组件 bundle 文本)，见 2.4
  acceptance: AcceptanceSpec    // 从 manifest 复制，供 L7/G23 不必回读 registry
  capabilities: Capabilities
  drawContract: DrawContract
  rect?: { x: number; y: number; w: number; h: number }   // v0.3 新增：缺省 = 整帧（合成尺寸下的像素，不是 design-space）
  nodeId?: string                                        // v0.3 新增：稳定寻址键（CameraDoc.target / slots 绑定的前置）
}
```

> **v0.2 → v0.3（planVersion）**：只加 `rect` 与 `nodeId` 两个**可选**字段，缺省语义与 0.2.0 逐位一致（整帧 + 无按节点寻址）；迁移只升版本号、**不补字段**——补 `rect` 会把「缺省」固化成值。消费实现在 P2 的 `host-template` 与 P4 的 `CameraPlan`，本契约层只收形态。

#### 2.3.2 `BuildArtifact`（架构 §3.1）

```ts
export interface BuildArtifact {
  readonly [artifactBrand]: true          // 私有 brand：调用者无法构造（架构 §3.1 的「产物不对外」）
  planDigest: string
  workDir: string
  entry: string                            // index.html 绝对路径
  structureFacts: StructureFacts
  injectedResources: InjectedResource[]
  lintFindings: LintFinding[]              // 只作与 L4 自跑结果的交叉比对，不作裁决证据（架构 §3.1）
  themeResolved: ResolvedTheme
  componentClosure: ComponentClosureEntry[]   // { id, version, moduleDigest, bundleFile }
  assetFiles: AssetFile[]                  // { logicalPath, diskPath, sha256, bytes }
  hostHtmlDigest: string                   // L4 复扫后与 structureFacts 交叉
}

export interface StructureFacts {
  compositionRootCount: number             // 必须 1（G6-a）
  compositionId: string
  hasTimeline: boolean
  hasNoTimelineFlag: boolean
  mediaIds: string[]
  dataWidth: number; dataHeight: number; dataFps: number; dataDuration: number
  timelineRegistryShape: 'object' | 'array' | 'absent'
}
```

#### 2.3.3 `OutputArtifact`（架构 §3.1）

```ts
export interface OutputArtifact {
  frames?: FrameSet
  renderEnv: RenderEnv
  renderLog: { path: string; patterns: LogPatternHit[] }
  requests: RequestRecord[]                // 服务器访问日志为准（按需加载层三，见 §3.3）
  media?: { path: string; probe: MediaProbe; audio: AudioMeasurement }
  timingObserved?: TimingObserved          // L4 从 mtime 独立重算（B）
  timingReported?: TimingReported          // L5 自报，仅对照
}

export interface FrameSet {
  dir: string
  count: number
  sizes: Array<{ frame: number; width: number; height: number }>
  naming: { pattern: 'frame_%06d.png'; first: number; last: number; gaps: number[] }
  // 两个 hash 不可互替
  frameFileSha256?: string[]               // sha256(PNG 文件字节)；G22/C1 的唯一依据（H2 承诺「无损 PNG 逐位」）
  framePixelSha256?: string[]              // sha256(解码后 RGBA 原始像素)；G18 死帧判定的唯一依据
}
// 两者都惰性计算：G22 只用 frameFileSha256；G18 只用 framePixelSha256。
// 为什么不能合并：PNG 无损，但「同像素必同字节」不成立（tEXt/iCCP 等块可随编码器变化）；
// 反过来「同字节必同像素」成立却不充分——用文件 hash 判死帧会漏掉「像素相同、块不同」的静止帧。
// 用例：UT-VAL-12（同像素不同块 → 文件 hash 不等、像素 hash 相等）。

export interface RenderEnv {
  chromeVersion: string
  chromeFlagsBackend: string[]             // 只含后端决定项（架构 §5.4 的「同光栅后端」一条）
  hostDerivedFlags: string[]               // 内存/显存派生项：只记录不比较
  captureModeRequested: 'beginframe' | 'screenshot'
  captureModeActual: 'beginframe' | 'screenshot'
  browserPathVar: 'HYPERFRAMES_BROWSER_PATH' | 'PRODUCER_HEADLESS_SHELL_PATH' | 'PUPPETEER_EXECUTABLE_PATH' | 'none'
  browserPath: string
  workers: number
  rasterBackend: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'
  hostFramesVersion: string
  ffmpegVersion?: string
  ffprobeVersion?: string
}

export interface TimingObserved {
  source: 'mtime'
  granularityNs: number                    // 实测文件系统粒度；<1e6 视为可信（架构 §7.3 盲区）
  intervalsMs: number[]                    // 相邻帧 mtime 差
  maxGapMs: number
  totalMs: number
}
```

#### 2.3.4 新增的三个类型（引用但从未定义）

在 §1.7/[gates](gates.md) §4 引用 `ProbeReport`（G8/G11b 的输入）与 `Capabilities`（manifest 与 plan 共用），却没给类型定义；`RenderMetaEvent` 是新引入的宿主结构化观测。三者在此冻结。

```ts
// packages/engine/schema/src/probe.ts
export interface ProbeReport {
  capturedAt: string                        // ISO
  chromeVersion: string
  webglContextCreated: boolean              // G11b 的硬证据（软件光栅弃用风险的唯一可观测项，见 [tech-stack](tech-stack.md) 的宿主章节）
  fonts: {
    readyResolved: boolean                  // document.fonts.ready 是否 resolve（**不足以证明字体可用**，见 [gates](gates.md) §5 G8）
    readyMs: number
    families: Array<{ family: string; status: 'loaded' | 'error' | 'loading' | 'unloaded'; checkOk: boolean }>
    // checkOk = document.fonts.check('16px "<family>"')；false 即「该族实际发生回退」
  }
  readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number }>
  images: Array<{ src: string; naturalWidth: number; naturalHeight: number }>
  pendingRequests: string[]                 // 仅辅助信号，不作唯一判据
  timedOut: boolean
}

// packages/engine/schema/src/meta.ts —— 宿主结构化 render 元数据（新增输入）
// 〔源码〕dist/render-LVPNHU3C.js:1640-1660 定义了这些字段的读取（metaString(meta,...)）
// 〔实测〕只有在 `--debug` 下才会打印：`[INFO] [Render:trace] {"renderJobId":...,"phase":"capture_strategy","status":"checkpoint",...}`；
//   默认参数与 `--json`（非 batch）下这些字段**一个都不出现**，所以 --debug 是 REQUIRED_FLAGS 的一员。
export interface RenderMetaEvent {
  status: 'start' | 'end' | 'checkpoint' | 'error'
  phase?: string
  captureMode?: string                      // 宿主自报的捕获模式（结构化，不是日志文本）
  captureOperation?: string
  forceScreenshot?: boolean                 // 宿主 trace 的「已解析为截图路径」标记；**实测在承诺参数下恒为 true**，只记录、不作判据
  framesCompleted?: number
  totalFrames?: number
  heartbeatIndex?: number                   // 宿主读取端有该字段，但锁定版本实测未发出；不得作为判据（用 framesCompleted）
  workerCount?: number
  compositionHash?: string
  elapsedMs?: number
  message?: string
}

// packages/engine/schema/src/manifest.ts
export interface Capabilities {
  requiresWebGL: boolean
  requiresThree: boolean
  requiresPixi: boolean
  perFrameRender: boolean                   // DET-007 的适用范围
  // 明确不含 requiresWebGpu：宿主在 requiresWebGpu && allowSoftwareWebGpu 时会追加 WebGPU 启动参数
  // 〔源码〕dist/chunk-CJZDRHX3.js:2285-2293；H1 要求保持 WebGL，schema 层直接拒绝该字段
}
```

**为什么把元数据单列为输入**：把宿主当成「自由文本日志 + 退出码」的黑盒，于是 G12 只能做正则禁令、G15 只能用 mtime 猜 stall。宿主其实已经输出结构化的 `status`/`captureMode`/`framesCompleted`/`heartbeatIndex`/`forceScreenshot`。接进来后：G12 的「白名单外新模式阻断」变成对 `status==='error'` 与 `forceScreenshot===true` 的枚举判定；G15 的 stall 可以用 `heartbeatIndex` 推进间隔（B 类，结构化）与 mtime 双源交叉。**这不改架构结论，只把漏掉的可用输入接进来**；文本日志降为交叉证据（X 类），不再是唯一判据。

### 2.4 契约字段专表（谁产出、谁消费、类型与取值范围）

架构 §3.3 要求「每个字段标明可信等级」，并在契约演进中补过四个曾被遗漏的字段。下表把**架构点名的 8 个字段**逐项落实；这是本文与原架构之间最容易出现理解偏差的地方，因此给到「取值域 + 越界行为」。

| 字段 | 等级 | 产出方（文件） | 消费方 | 类型与取值域 | 越界/缺失行为 |
|---|---|---|---|---|---|
| `moduleDigest` | **B**（L4 从落盘 bundle 重算） | `compiler/src/bundle.ts` 先算；G4/G22 用 `sha256Hex(读落盘 bundle)` 重算 | G4（组件同一性）、fingerprint `moduleDigest`、G22（判「同输入」） | `string`，sha256 小写 hex，64 字符 | 缺失 → `G4/COMP-DIGEST-MISSING` 阻断；重算不等 → `G4/COMP-DIGEST-MISMATCH` 阻断。**取值范围必须定死为「该组件在 L3 输出的单文件 bundle 文本」**、不含 sourcemap、不含时间戳。**〔建议口径·待确认〕**：范围 = L3 输出的单文件 bundle 文本是本文实现口径，**不是裁决**（`moduleDigest` 的取 hash 范围仍属未解决，见 §7.2 的 `moduleDigest` 那一行）；用户确认后只替换 `compiler/src/bundle.ts`的`moduleDigestOf` 一处 |
| `encodeSpec` | **B**（值来自 plan，落盘可由 ffprobe 复核） | `schema/normalize.ts` 从 `Project.encode` + 默认 profile 生成 | G17（八项比对）、L6 `mux` | `{ codec: h264 或 hevc; pix_fmt: yuv420p 或 yuv422p 或 yuv444p; colorPrimaries: bt709 或 bt2020; colorTransfer: bt709 或 smpte2084; colorMatrix: bt709 或 bt2020nc; streamLayout: video+audio 或 video }` | 缺失 → `G17/INT-SPEC-MISSING` 阻断（早期判据无字段可读） |
| `timingObserved` | **B**（L4 从帧文件 mtime 重算） | `runtime/src/watchdog.ts` 采集，但**由 L4 重新 stat 一遍生成**，不读 L5的`timingReported` | G15（stall 与总时长） | `TimingObserved`；`intervalsMs` 长度 = 帧数-1；`granularityNs` 实测 | `granularityNs ≥ 1e6` → `G15/STALL-GRANULARITY` 转 `needs-evidence` 并登记（架构的盲区表），不得误判为 pass |
| `granularity` | **S**（manifest 自报，但由 G4 从 `plan.components` 重算嵌套合法性） | 组件作者（`manifest.json`） | G4（嵌套/深度）、G25（分类规约）、fingerprint `registryDigest` | 8 值封闭枚举：`atom、asset、effect、shot、segment、layout、dataviz、hud` | 非法值 → `G4/COMP-SCHEMA` 阻断；`atom` 出现在非叶子位置 → `G4/COMP-DEPTH` 阻断 |
| `expect.kind` | **D**（声明基线），但期望值本身是 **B**（L4 从主题包重算） | 组件作者声明 `kind` 与参数；期望色由 `gates/post/g20` 从 `theme.json + overrides` 重算 | G20（每个采样区域）、G23（归因）、fingerprint（`notJudged` 进 fingerprint） | 判别式联合：`{kind:'solid', token}` ｜ `{kind:'ramp', from, to}` ｜ `{kind:'palette', tokens[], maxOutOfPalette}` ｜ `{kind:'effect'}` ｜ `{kind:'notJudged', reason}` | 区域无 `expect` → `G20/COL-NOTJUDGED-MISSING` 阻断；**已实现 `solid` / `effect` / `notJudged` 三种**（`notJudged` 必须有非空 reason）；`ramp` / `palette` 的色差阈值未裁决 → `G20/COL-KIND-UNSUPPORTED` 转 `needs-threshold`（不静默放过）；所有区域都 `notJudged` 时 `G20/COL-NO-JUDGEABLE` 阻断（判据没有输入，不得以「判了 0 个区」通过） |
| `chromeFlagsBackend[]` | **X**（探针实测回报） | `runtime/src/render-env.ts` `classifyFlags` | G11b（恰好等于预期集合）、fingerprint（参与相等比较）、G22 | `string[]`，元素形如 `--use-gl=angle`；**顺序无关，集合相等**。仅允许出现三类：`--use-gl=`*、`--use-angle=`*、`--enable-unsafe-swiftshader`、`--disable-gpu-compositing` | 不等 → `G11/ENV-FLAG-MISMATCH`：承诺模式阻断，`envDrift` 时降 C3 |
| `hostDerivedFlags[]` | **X**（只记录） | 同上 | fingerprint（**只记录不比较**）、G31（存在性） | `string[]`，只含真正随宿主资源漂移的项：`--force-gpu-mem-available-mb=*`、`--js-flags=*`、`getLowMemoryFlags()` 产物 | 缺失不阻断；**任何门禁不得据它判失败**（用例 `GR-G11-06` 专门造「hostDerived 变化」证明不误伤） |
| `captureModeActual` | **B**（宿主 trace 行，落盘可重读） | `runtime/src/meta.ts` 读 `[INFO] [Render:trace]`的`captureMode`（需 `--debug`）；缺失时退回日志解析（X，需正向 fixture） | G11b、fingerprint、G12 | `string`；**承诺模式期望 `screenshot`**〔实测〕，`beginframe` 与未知值视为异常 | ≠ `screenshot` → `G11/ENV-CAPTURE-MODE` 阻断；trace 行整体缺失 → 见 [gates](gates.md) §2「通道未启用 vs 事件缺失」两分 |
| `captureModeRequested` | **B**（新增产出规则） | `runtime/src/argv.ts`的`classifyCaptureMode(argv)`：`REQUIRED_FLAGS` 含 `--experimental-fast-capture=false` ⇒ **`screenshot`**（按实测：宿主在该参数下自报 `captureMode: "screenshot"`；的推导方向是反的）；未带该开关、走 drawElement/快照路径 ⇒ `beginframe`；显式 `--capture-mode screenshot` 或测试开关 ⇒ `screenshot` | G11b、fingerprint | `beginframe 或 screenshot` | 无规则可派生 → `InternalError('E_CAPTURE_MODE_UNSPECIFIED')`，不得默认 `beginframe` 后放行（只定义了 `captureModeActual` 的产出方，`requested` 无产出规则，导致 G11b 的等值比较不可执行） |
| `fixedHostFlags[]` | **B**（新增第三桶；来自锁定版本的常量表） | `runtime/src/render-env.ts`的`EXPECTED_FIXED_FLAGS`（`--force-color-profile=srgb`、`--font-render-hinting=none`、`--disable-lcd-text`、`--force-device-scale-factor=1`、`--autoplay-policy=no-user-gesture-required`…） | G11b（组内集合相等）、fingerprint（相等比较） | `string[]`，与 `LOCKED_VERSIONS` 同版本 | 组内多/少一项 → `G11/ENV-FIXED-FLAG-MISMATCH` 阻断；三类桶之外的参数 → `needs-evidence`（**不得静默丢弃**） |

补充三个「契约里有、架构没给产出规则」的字段，本文补齐（登记为 A1，见 §8）：

| 字段 | 等级 | 产出方 | 消费方 | 取值域 |
|---|---|---|---|---|
| `instanceSeed` | **B**（可从 `instancePath` 重算） | `packages/engine/registry/src/seed.ts` | G14/G22、组件 PRNG、fingerprint | `uint32`；`deriveInstanceSeed = trunc32(sha256(projectSeed + ':' + instancePath))` |
| `planVersion` | **S** | `schema/normalize.ts` 写入常量 | G30、fingerprint | semver；与 `PLAN_VERSION` 不等时 G30 要求迁移说明或拒绝 |
| `status`（fingerprint） | **S**（由门禁结论推导） | `sdk/run.ts` 汇总时写入 | G31、publish 门禁、交付包 | `qualified 或 unverified`；**不允许第三种**（架构 §5.5） |

#### 2.4.1 ComponentManifest 字段表（18 字段）

manifest 是组件的可执行契约（[architecture](architecture.md) §3.2）。下表是字段集合的唯一文档来源；`npm run spec:sync` 与 G30④ 会把它与 `packages/engine/schema/src/manifest.ts` 双向比对，缺一侧即失败。

**18 字段 = 16 必填 + 2 可选**（`layout`、`slots`，1.2.0 新增，`MANIFEST_OPTIONAL_FIELDS`）。可选字段缺省由 `migrateManifest()` 补（`layout` → 320×240 + `top-left`，`slots` → 空集）并记 `warn`；G4①/G25① 的「字段齐全」只对必填集合成立。

| 字段 | 类型 | 必填 | 约束 | 语义 |
|---|---|---|---|---|
| `manifestVersion` | string | 是 | semver，与 schema 版本匹配 | G30 据此判断是否需迁移 |
| `id` | string | 是 | `[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){1,3}`，与目录名一致 | 注册寻址与归因主键 |
| `version` | string | 是 | semver；已发布版本禁止原地修改 | 进 fingerprint；改内容必须升版本 |
| `granularity` | enum | 是 | `atom` / `asset` / `effect` / `shot` / `segment` / `layout` / `dataviz` / `hud` | 决定可嵌套位置；`atom` 是叶子粒度 |
| `modality` | enum | 是 | `dom` / `pixi` / `three` / `mixed` | 决定 adapter 与后端需求 |
| `capabilities` | object | 是 | 四个必填布尔：`requiresWebGL`、`requiresThree`、`requiresPixi`、`perFrameRender`（**没有** `requiresWebGL2` / `minChrome` / `maxInstancesPerProject`；也**不允许** `requiresWebGpu`，schema 直接拒绝该字段） | 环境要求与每帧渲染的适用范围 |
| `inputs[]` | array | 是 | 每项：`name`、`type`（text/number/series/color-role/enum/asset-ref/component-ref）、`required`；可选 `maxLength`、`maxItems`、`range`、`enum`（**没有** `unit` / `hint`） | 槽位裁决的唯一依据 |
| `children` | object \| null | 否 | `allowedGranularity[]`、`min`、`max`（**没有** `allowedIds` / `minItems` / `maxItems`） | 嵌套合法性 |
| `themeTokens` | object | 是 | `consumes[]`（token 全名）、`optional[]`（带 fallback 的 token 全名） | 主题消费与越权读取判定 |
| `assets[]` | array | 有资产时必填（无资产可为空数组） | **实际字段只有 5 个**：`path`、`sha256`、`bytes`、`required`、`kind`。`kind` 是 1.1.0 新增、1.2.0 扩到 13 值的封闭枚举：`model` / `scene` / `model-doc` / `texture` / `environment` / `font` / `animation` / `audio` / `other`（1.1.0 九值）+ `character` / `timeline` / `camera-plan` / `palette`（1.2.0 四值）。**栅栏按取值判**（`ASSET_KIND_INTRODUCED` → `assetKindSince`）：1.1.0 清单声明那四个新 kind 由 G4 阻断，声明旧九值不触发。`shape` / `figure` / `raster-chain` **不另立 kind**：前两者是 `character` 的文档形态（由文档内部结构区分），`raster-chain` 是内联文档、不进 `assets[]` | 资产寻址、加载器选择与按需加载 |
| `license` | object \| null | 否（可选，`null` = 未登记来源） | `source`、`license`、`redistributable`。**只作来源溯源留痕**：G26 已退役，`redistributable` 不参与任何准入裁决 | 索引摘要（`licenseSummary`）与留痕；缺省不阻断 |
| `timing` | object | 是 | `durationFrames`、`cutPointsDeclared[]`（相对组件起点的帧偏移）、`ease[]`（**没有** `minFrames` / `maxFrames` / `loopAllowed` / `staticTailFrames`） | 切点与死帧判据的组件级基准 |
| `randomness` | object | 是 | `usesSeed`（boolean）、`notes`（可选说明）（**没有** `needsSeed` / `prng` / `seedScope`） | 同种子同帧同画面 |
| `acceptance` | object | 是 | `maxStillFrames`、`blackFrameAllowed`、`colorDeviation{sampleRegions[],maxDelta,space,metric}`、`readyTimeoutMs`（**没有** `expectedCuts` / `audioTargets`；LUFS/TP 是项目级阈值，不进 manifest） | 内容类门禁与归因的声明来源 |
| `failureHints` | object | 是 | 每类失败给出「该报哪个字段名」的映射 | 生成可执行的阻断消息 |
| `drawContract` | object | 是 | 三个必填布尔：`perFrameRender`、`awaitReady`、`deterministic`（**没有**「入口符号名」「`mount` 是否异步」这两个字段） | 就绪判定与每帧渲染计数 |
| `layout` | object | 否（1.2.0 新增） | `designWidth`（正整数）、`designHeight`（正整数）、`origin`（`top-left` / `center`）三键齐全，严格对象。缺省 `{320,240,'top-left'}`：与今天「按 320×240 绝对像素从左上角排」逐位一致 | 编译期按 `compositionWidth / designWidth` 注入缩放；**不改**任何既有字段的语义 |
| `slots` | array | 否（1.2.0 新增） | 每项 `name`（`[a-z][a-z0-9-]*`）、`accepts`（粒度闭集，非空）、`required`（boolean）。**没有** `children` 那种嵌套语义：槽不建实例、不成树、不计深度；一槽一绑 | 命名槽：`TimelineDoc` 的轨道靠 `bind` 指向它；未解析报 `E_SLOT_UNRESOLVED`，未绑定且 `required` 报 `E_SLOT_UNBOUND` |

#### 2.4.2 ComponentManifest 字段 → 消费方

**契约有效性判据**：每个字段至少有一个消费方（门禁 / 校验器 / fingerprint），否则不得存在。这张表是 G25 入库判据的依据。

| manifest 字段 | 消费方 | 若缺失会发生什么 |
|---|---|---|
| `inputs` | 槽位门禁 | 槽位无法裁决 → 只能渲染后看画面，渲染前报错的要求落空 |
| `children` | 嵌套门禁 | 任意嵌套合法 → 帧分配可能自我重叠，归因无法唯一定位 |
| `themeTokens` | 主题门禁、主题不写死审计 | 无法判断组件是否读了主题，也无法判断是否越权读未声明 token |
| `assets[].sha256` | 资产门禁 | 资产无法按 content hash 寻址，缓存与复现都失效 |
| `assets[].kind` | 资产门禁（`G5/ASSET-KIND`，扩展名自洽）、编译器（`planAssets` 按类型选加载器与落盘子目录）、fingerprint（`assetDigest`，进比较集） | 编译器只能靠扩展名猜加载方式，G5 也只能靠扩展名判合法性；类型写错时加载器选错、画面静默缺件 |
| `license` | 索引摘要（`licenseSummary`） | 许可字段不再由门禁判定，但仍是索引摘要与留痕的输入 |
| `timing.cutPointsDeclared` | 切点门禁 | 切点无法与编排比对，只能靠帧差猜 |
| `acceptance.maxStillFrames` | 死帧门禁、归因门禁 | 死帧检查没有组件级基准，只能全片一个阈值 → 误报合法静态镜头 |
| `acceptance.colorDeviation` | 色彩门禁 | 主题色校验没有容差和采样区域 |
| `randomness` | 帧幂等与乱序重放 | 无法断言「同种子同帧同画面」 |
| `drawContract` | 就绪门禁、每帧渲染计数 | 无法断言资源就绪与每帧渲染次数 |
| `failureHints` | 全部门禁 | 错误消息只能报规则号，无法报「该改哪个字段」 |
| `manifestVersion` | 契约破坏门禁 | 无法判断旧 manifest 是否需要迁移，只能靠人工记忆 |
| `id` | 嵌套寻址、归因主键、registry 索引 | 实例无法唯一定位，归因表没有主键 |
| `version` | fingerprint `registryDigest`、契约破坏门禁 | 组件身份不成立，改内容不升版本无人发现 |
| `granularity` | 嵌套合法性、入库分类规约 | 任意嵌套合法，帧分配可自我重叠 |
| `modality` | 嵌套（modality × 渲染模式）、adapter 选择 | `no-3d` 模式下引用 three 组件不会被拒 |
| `capabilities` | 环境锁定、升级回归 | 组件要求 WebGL2 而环境只有 WebGL1 时不报错 |
| `layout` | 编译期缩放注入、fingerprint（消费实现 P2 / B10） | 组件按 320×240 绝对像素排版，放 1080p 只占左上角；缺它不阻断（缺省 320×240），但**声明了才可缩放** |
| `slots` | `E_SLOT_UNRESOLVED` / `E_SLOT_UNBOUND` 校验与 fingerprint（消费实现 P4） | `TimelineDoc` 只能绑整帧实例：同一份时间线无法复用到不同实例 |

### 2.5 D 类的「声明豁免通道」与阈值三态

**口径**：D3 的正式值仍未裁决，表中「默认值」是**策略默认（policy-default）**，报告里的 `thresholdSource` 会区分 `project` / `policy-default` / `missing` 三态；**不得**把 policy-default 当成「已裁决的正式值」。色差非 solid（`ramp`/`palette`/`effect`）与 LUFS/TP 目标保持 `needs-threshold`，不写死数字。

| 阈值 | 有无默认 | 默认值（〔建议默认〕，待裁决 D3） | 豁免通道 | 无值时的状态 | 产生点 |
|---|---|---|---|---|---|
| 死帧上限 | 有 | 组件 `maxStillFrames`；区间内**全部**活跃组件都已声明时取最小值，否则取 `max(项目 maxStillFramesDefault, 已声明值的最小值)`；项目默认 `0`（按 §8 A4 落地） | `acceptance.maxStillFrames` | 可执行 | `gates/src/thresholds-policy.ts` |
| 黑场上限与亮度阈值 | 有 | 未声明纯黑 > 1 帧即阻断；亮度阈值 `8`（0–255） | `expectedBlack[]`、`blackFrameAllowed` | 可执行 | 同上 |
| 切点容差 | 有 | `0` 帧（整数帧，架构 §5.1） | `thresholds.cutToleranceFrames` | 可执行 | 同上 |
| 色差上限 `maxDelta` | **无安全默认** | `6`（`maxChannelDelta`，0–255 单位；误写 `6/255`，与 G20 消息样例的 `maxDelta 6` 冲突，统一为 0–255 整数） | 需 `expect.kind` 落地 | `needs-threshold`（`ramp/palette/effect`） | `gates/post/g20.ts` |
| 色差 `space` / `metric` | **无** | `srgb` / `maxChannelDelta`〔建议默认〕 | 同上 | 同上 | 同上 |
| `maxOutOfPalette` | 有 | `0.02` | `expect.kind:palette` 自带 | 可执行（仅 palette 已实现时） | 同上 |
| LUFS / TP | **无** | 不设默认（交付规格，不是质量门限） | 无 | `needs-threshold`（恒） | `gates/post/g21.ts` |
| `lufsTolerance` | 有 | `1.0` LU（只在 G21 判据里硬编码） | 项目 `thresholds.lufsTolerance` | 可执行（仍需 LUFS 目标值） | 同上 |
| 音频最短静音段 | 有 | `0.5` 秒 | 声明静音段 | 可执行 | 同上 |
| 切点判定阈值 `cutThreshold` | 有 | `0.15`（帧差均值/255） | 项目 `thresholds.cutThreshold` | 可执行 | `gates/post/g19.ts` |
| dissolve 最大跨度 `dissolveMaxFrames` | 有 | `24` 帧〔建议默认·新增，§8 A12〕 | 组件 `timing` | 可执行 | 同上 |
| 就绪超时 `readinessTimeoutMs` | 有 | `15000` ms | 项目 `thresholds.readinessTimeoutMs` | 可执行 | `runtime/src/probe.ts` |
| stall 间隔 `stallGapMs` | 有 | `45000` ms（stall 判定阈值，取自宿主历史上 45s readiness 等待的观测值） | `--stall-gap`（仅测试） | 可执行 | `runtime/src/watchdog.ts` |
| 总时长上限 `totalTimeoutMs` | 有 | `frames/fps*1000*3 + 60000` | 项目 `thresholds.totalTimeoutMs` | 可执行 | 同上 |
| 磁盘安全系数 | 有 | 可用空间 `× 0.9`；单帧上界 `w*h*4*1.05` | 无 | 可执行 | `gates/pre/g10-scale.ts` |
| 像素预算 `pixelBudget` | 有 | `4800 × 3840 × 2160` | 项目 `thresholds.pixelBudget` | 可执行 | 同上 |

**为什么色差可以给一个保守默认而 LUFS 不行**：色差有声明豁免通道（`notJudged` / `effect` 把未知区域显式排除），误伤面可控；LUFS 没有「这块音频不判」的通道，给了值就等于替需求侧定交付规格。这条判断沿阈值三态的口径（本文 §2.5），本文不改。

**复刻类任务不适用单一色差合格线**：以参考图逐格复刻为目标时（[requirements](requirements.md) §7 最后一条），完全相同的格恒为 0，色差也只能逼近到 9–20（三通道最大差），把 `maxDelta` 当合格线会让这类任务永远不可标合格，也会诱导实现去凑一个局部区域的数。这类任务改用 §6.9 的指标组；`maxDelta` 仍只用于「成片颜色与主题/声明色板的一致性」这一件事。两类判据的差别是**判定对象不同**，不是阈值松紧不同：前者判「内容与参考图有多近」，后者判「内容与自己的声明是否自洽」。

**这张表必须是全量，否则 D3 无法单点替换**：凡是本表之外的数值常量一律不得出现在 `gates/**` 与 `validator/**`，由 `UT-SCHEMA-12` 扫描常量字面量强制（不在表内即失败）。**字段集合的唯一来源是 `packages/engine/schema/src/threshold-defaults.ts`**；本文按语义归并成下面这些行，不另记一个「共几项」的字段总数（数字抄进文档就会与代码漂移）。表内属于 D3 的项在 §7.1 D3 的「替换点」列标出。

### 2.6 fingerprint 与三种比较口径

```ts
// packages/engine/schema/src/fingerprint.ts
export interface RenderFingerprint {
  // 输入同一性
  projectDigest: string
  planDigest: string
  themeDigest: string
  registryDigest: string        // id@version + manifestDigest 的排序 hash
  moduleDigest: string          // 被引用组件 bundle hash 的排序 hash（新增，§2.4）
  assetDigest: string
  // 工具同一性
  sdkVersion: string
  hostFramesVersion: string
  ffmpegVersion: string
  ffprobeVersion: string
  // 环境同一性（四条件的载体）
  machineId: string             // hash(hostname + cpu model + kernel + fontDigest)
  fontDigest: string
  chromeVersion: string
  chromeFlagsBackend: string[]
  rasterBackend: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'
  workers: number
  fps: number; width: number; height: number; durationFrames: number
  seed: number
  renderMode: 'standard' | 'no-3d'
  thresholds: Thresholds        // 生效阈值（含来源）
  // 比较语境
  baselineId: string | null
  baselineSource: 'self-compare' | 'registered' | null
  envDriftAllowed: boolean
  captureModeActual: 'beginframe' | 'screenshot'
  // 只记录不比较
  hostDerivedFlags: string[]
  supersample: boolean          // D8：本次是否至少有一枚实例的模态拿到采样格
  // V / T 集合（设计稿 §2.10；P4 批三 D3/D5 新增）
  variantSelections: Record<string, string>   // <docKey>#<setName> → 选择结果（键排序）
  authoringVersion: string                    // authoring 求解器版本
  authoringDegraded: AuthoringDegradedRecord[] // { node, level, reason, errorBound?, storageMode? }，只记录
  // 留痕
  gatesExecuted: GateId[]
  forcedGates: Array<{ gateId: GateId; reason: string; operator: string }>
  waivers: Waiver[]
  status: 'qualified' | 'unverified'
}
```

**比较规则表**（G22 与 `validator/src/rules/rep.ts` 共用，实现为一个纯函数 `compareFingerprints(a, b): CompareMode`）：

| 参与 C1 相等的字段 | 只记录不比较 | 说明 |
|---|---|---|
| `projectDigest, planDigest, themeDigest, registryDigest, moduleDigest, assetDigest` | `hostDerivedFlags[]` | 前者是「同输入」，后者随宿主内存漂移（架构 §5.4 的「同光栅后端」一条） |
| `sdkVersion, hostFramesVersion, ffmpegVersion, ffprobeVersion` | `baselineId, baselineSource` | 工具版本不同 → 不同产物身份；`baselineSource` 在单跑（`reproStrategy='none'`）时为 `null` |
| `machineId, fontDigest, chromeVersion, chromeFlagsBackend[], rasterBackend, workers` | `gatesExecuted[], forcedGates[], waivers[]` | 后三者是「怎么判的」，不是「画的是什么」 |
| `fps, width, height, durationFrames, seed, renderMode, thresholds, captureModeActual` | — | `thresholds` 变 → 不再是同一比较（架构 §5.5 明确） |
| `variantSelections, authoringVersion` | `authoringDegraded` | V/T 集合（设计稿的六个集合口径）：换变体或换一版求解器就是另一份输入，必须判 C3；降级记录是**产物侧观测**，同输入在不同预算下可以不同，因此只记录 |

**V / T 集合与 1.0.0 → 1.1.0 迁移**：三个字段都是**加法**（`contracts/fingerprint.json` 版本 1.1.0，与 `FINGERPRINT_VERSION` 相等）。`migrateFingerprint()` 只升 `contractVersion` 并留一条 warn，**不补空值**——1.0.0 的指纹「没有记录」不等于「记录为空」，所以 `compareFingerprints()` 对缺项直接给 `variantSelections-missing` / `authoringVersion-missing` 判 C3，旧基线不会被误判成 C1。旧 `baseline/*/fingerprint.json` 原样可读。

**`planDigest` 的取法**：剔除 `reproStrategy` 后再取摘要（`fingerprintPlanDigest`）。`reproStrategy` 决定「怎么比较」，不是渲染输入；算进输入同一性会让切到 `registered-baseline` 的那一刻必然 C3，基线比对永远无法成立。`artifact.planDigest` 仍是整份 plan 的摘要（绑定落盘计划）。

`compareFingerprints` 的返回值只有三个：`'C1'`（全部相等）、`'C3'`（任一比较字段不等）、`'C2'`（**仅由调用者显式请求**，不进入自动判定）。G22 退役后该函数仍保留（fingerprint 留痕与未来复用）。写过一个第四值 `'C1-BLOCKED-BY-DRIFT'`，它越出 `CompareMode` 三值类型，且语义与 C3 重复——架构 §5.6 规定「条件不满足就是承诺外，只能作 C3 对照」。删除该值：`envDriftAllowed === true` 时直接返回 `'C3'`，并在 `FingerprintComparison.reasons[]` 记 `'env-drift'`（用例 `UT-SCHEMA-11`）。

### 2.7 schema 的双向一致

```
zod 定义 → src/json-schema/*.schema.json（构建期 npm run gen:schema）
        → CI 断言：从 .schema.json 反向生成的 TS 类型与 zod infer 的类型「字段集合相等」
        → 断言 §2.4.1 的 manifest 字段表与 schema 的属性集合相等（src/tooling/scripts/spec-sync.mjs）
```

第三条断言是本文新增的机械保证：**文档的字段表与实现 schema 不得漂移**。实现方式不是手抄常量表，而是**解析文档原文**：`packages/engine/gates/src/publish/contract-sync.ts` 读本文 §2.4.1 的 manifest 字段表与同文件的 `RenderPlan` / `PlanComponent` / `ProjectInput` 接口代码块，与 live zod schema 的**顶层字段集合**双向比对；`npm run spec:sync` 与 G30④ 共用这一份实现，差异即失败并输出「文档有、schema 无」与「schema 有、文档无」两列。用例 `UT-SCHEMA-10`。

**它证明什么、不证明什么**：只比顶层字段集合与三个接口块的字段名。`assets[].kind` 这类嵌套字段、枚举取值与必填性都不在比对范围——`spec:sync` 绿**不代表** `kind` 已被文档描述，嵌套字段的准确性靠 §2.4.1 的字段行与 G5/G30 的判据各自承担。

---

## 3. 模块接口规格

> 每道门的判据、输入、夹具与实现位置在 [gates](gates.md)。本节只写各包对外的接口形状。


本节给到「照着写就能写出来」的粒度：签名、类型、错误、失败语义。**不写实现体**。

### 3.1 L0 CLI（`packages/sdk/cli`）

```
framegantry <entry> [options]

entry: declare | preflight | probe | render | full      （默认 full）
--project <file.json>            声明式对象（或 --stdin）
--theme <id>                     覆盖 project.theme.base
--out <dir>                      工作目录（默认 ./out/<runId>）
--format <png-sequence|mp4>      默认 png-sequence
--workers <n>                    默认 1；>1 必须同时 --allow-env-drift（否则 G11a 阻断）
--backend <chrome-swiftshader|chrome-gpu>   默认 chrome-swiftshader
--render-mode <standard|no-3d>   默认 standard
--workers-drift-note <text>      --workers>1 时的说明（进 forcedGates）
--allow-env-drift                环境漂移：产物自动落 C3、status=unverified
--force <gateId> --reason <text> 放行指定门禁（可重复）；必须同时给 --reason
--allow-unverified               交付路径遇到 F2 时仍出包（进 forcedGates）
--register-baseline <id>         把本次产物登记为 G22 指纹基线（C1 条件下；G22 已退役，仅留痕）
--baseline <id>                  读取已登记基线（同上，退役能力）
--access-log <path>              调用者提供的访问日志（G24 已退役，入口保留、不参与裁决）
--strict-isolation               G24 严格模式（已退役，入口保留）
--contract-tests <path>          G25④ 的跨主题契约报告（缺省 components/registry/contract-tests.json）
--lint-waivers <path>            LINT-THEME-* 登记例外（缺省 components/registry/lint-waivers.json）
--override-reasons <path>        themeOverrides 的 reason 表（缺省 components/registry/override-reasons.json）
--waivers <path>                 三要素 waiver 列表（G29/G31 用）
--regression-report <path>       G27 回归报告（缺省 components/registry/regression-report.json）
--json                           机器可读输出（stdout 单 JSON 对象）
--no-color
--candidate-version <v>          G28 用：把 G11b 的期望 Chrome 版本临时替换为 <v>，产出 `out/g28/candidate-probe.json` 供 G28 裁决（Phase D 已实现）
--fixed-hostname                 CI 用：把 hostname 写进 machineId 的固定部分（否则容器每次不同 → 只能落 C3，§6.6）
--no-force                       CI 用：禁止 --force（D5 裁「禁止」时的实现位；默认不存在此开关）
--help                          打印参数面（UT-CLI-01 核对这四个 P2 参数可见）

# P2（一条命令出片）：分段、静默间隔、采集后端
--range <a:b|n|a:>              只渲这一段（帧号、含末帧）；切点必须落段落边界或转场中点
--segments <a:b,b:c,...>        有序不重叠的分段；产出 `segments.json`（同一条切点对齐判据）
--stall-gap <ms>                静默判定间隔（**正式参数**，不再是测试专用）；缺省按段推导
                                `clamp(段帧数 ÷ fps × 10, 45000, 600000)`，显式值优先；非法值 → 退出码 20
--capture-backend <alpha|opaque> 采集后端；opaque 不适用 alpha 帧数预算，开关前后帧逐像素相同
--frame-budget <n>              alpha 采集的单段帧数预算：超过就在预算处切段（技术切点，不进切点对齐判据）

# 测试专用开关（只在 `NODE_ENV=test` 或显式 `--unsafe-test-flags` 下生效，生产入口拒绝）
--fake-clock                     G15 的 mtime 场景注入（[gates](gates.md) §8 允许的第二个 stub）
--stub-lint-clean                把 lint 替换为「0 error」（仅 SIL-04-c）
--probe-no-webgl                 探针阶段显式禁用 WebGL（GT-G11-07 的复现通道；生产入口拒绝）
--probe-webgl1-only              探针阶段只保留 WebGL1（GT-G11-07b 的复现通道；生产入口拒绝）
```

> 退出码的语义、六种取值与逐项输出要求由 [architecture](architecture.md) §4.3 拥有，这里不复述；实现只加一条约束：`main` 不得 throw 到顶层。

**没有退出码 1**：四类注入都是 `block` → **10**；宿主自身 lint error 的 exit 1 是宿主进程的退出码，不是本 CLI 的契约。

```ts
// packages/sdk/cli/src/index.ts
export async function main(argv: string[]): Promise<number>
// 约定：不得 throw 到顶层；所有异常在 main 内转成退出码 + 消息（用例 UT-CLI-01）
```

#### 3.1.1 P2 的入口语义：三动词、两类 block、段与退出码

| 事实 | 内容 | 判据 |
|---|---|---|
| 三个高层动词 | `renderFrames`（只渲帧）/ `encodeFrames`（只编码，不触发渲染）/ `renderFilm`（组合糖：前者 + 后者） | 三动词都在 `packages/sdk/api` 的导出面；`renderFilm` 不含第三份实现 |
| 编码参数唯一产源 | `postprocess/src/mux.ts` 的 `encoderArgs` / `audioArgs`；`muxArgs`（帧序列）与 `concatArgs`（段拼接）都从这两个取参 | `SIL-ENC-04`（全仓 `libx264` 只允许出现在 mux.ts）、`UT-ENC-01`/`03` |
| 段与 `segments.json` | 每段落进 `frames/seg-XXXX`，渲完**硬链**成规范的 `frames/frame_%06d.png`（下游判据的输入形态不变）；`segments.json` 记段号/帧数/首末帧 `sha256`/成片段文件/等锁时长 | `UT-SEG-02…05`、`GT-SEG-03`、`E2E-ENC` |
| 续渲 | 段元数据（计划摘要 + 段边界 + 帧数 + 环境观测）与本次计划一致且帧数正好 → **零重渲**；帧数不足（被中途杀掉）必须重渲 | `segment.meta.json` 的 `planDigest`；code-map 的 `render.ts` 落点 |
| 两类 block | `hard`（缺资产 / Project 非法 / 组件解析不到 / 门崩溃）→ 不出帧、非 0 退出；`constructible`（A/B 段静态检查，如主题越权、lint、规模预算）→ 照常出片并记 `unverified`；**未知规则一律 hard（fail-closed）** | `UT-BLK-01…04`；实测：G3 越权 → 24 帧 + `unverified`，G2 超长槽位 → 4 帧 + 退出 10，缺组件 → 0 帧 + 退出 10 |
| 入口 → 段 | PUB 段只在 `full`（发布入口）跑；`render`/`renderFrames`/`renderFilm` 不跑 PUB，也不再合成它的 `not-implemented`。判据一条未改，只改段调度 | `render` 实测 `verdicts.json` 里没有任何 PUB 成员 |
| 退出码补充 | 0 只用于**交付合格**：`render` 入口与 `--range` 的部分片段最好结果是 12 | 实测：1080p 影片 `render --format mp4` → 12 |

> 不裁阈值时出片状态一律 `unverified`（[threshold-defaults.ts](../packages/engine/schema/src/threshold-defaults.ts) 仍全 `null`），这是设计允许的诚实状态，不是未完成。

### 3.2 L1：`defineProject` / `normalize`

```ts
export interface ProjectInput {
  id: string
  fps: number
  width: number
  height: number
  durationFrames: number
  seed: number
  renderMode?: 'standard' | 'no-3d'
  theme: { base: string; overrides?: ThemeOverrides; variants?: Record<string, string> }
  timeline: TimelineNode[] // 节点可选 rect?: { x, y, w, h }，坐标为合成画幅像素
  audio?: AudioTrack[]
  thresholds?: Partial<Thresholds>
  encode?: Partial<EncodeSpec>
}

export function defineProject(input: ProjectInput): Project

// 浅校验范围：必填存在、类型正确、枚举合法。深度校验（槽位/嵌套/主题）在 G1–G4。
// 失败：抛 SdkError('E_PROJECT_SHAPE')，message 含字段路径；不返回半成品（用例 UT-SDK-01）

export interface NormalizeOptions { strict?: boolean }  // strict 默认 true：未知字段拒绝
export interface NormalizeResult {
  project: NormalizedProject
  roundingLog: RoundingLogEntry[]
  warnings: string[]
}

// 实现在 `packages/engine/schema/src/normalize.ts`，SDK compile 入口只调用它
export function normalizeProject(p: Project, opts?: NormalizeOptions): NormalizeResult
```

`TimelineNode.rect` 是可选的 `{ x, y, w, h }`：x/y 为合成画幅像素坐标，w/h 必须为正数；归一化与实例树保留该值，resolve 写入对应 `PlanComponent.rect`。省略时不写入 Plan，宿主继续按整帧处理。Project 契约 0.2.0 → 0.3.0 的迁移只记录兼容说明，不为旧节点补 rect。

| 规则（架构 §5.1 / 3.3 S1） | 可执行形式 | 失败 |
|---|---|---|
| 未知字段拒绝 | `strict` 时 zod `strict()`；错误带 `instancePath` | `E_SCHEMA_UNKNOWN_FIELD` → G1 |
| 时间点映射为整数帧 | `frame = Math.round(t * fps)`；每次舍入写 `roundingLog{ field, seconds, frame, residualFrames }` | 残差 `> 0.5/fps` 时记 warning，不阻断 |
| `durationFrames` 与子区间自洽 | `sum(child span)` 仅对根节点校验覆盖；嵌套覆盖在 G4 | G4 |
| 幂等 | `normalizeProject(normalizeProject(p).project).project` 深等 | `UT-SCHEMA-NORMALIZE-03` |

### 3.3 L2 registry：索引、发现、种子

```ts
export interface RegistryIndex {
  indexVersion: string
  generatedAt: string
  entries: Array<{
    id: string
    version: string
    granularity: Granularity
    modality: Modality
    manifestDigest: string
    tokenSummary: string[]        // consumes 的有序列表（索引层不读全 manifest 也能判主题覆盖）
    assetBytes: number
    licenseSummary: { redistributable: boolean; kinds: string[] }
  }>
}

export interface Registry {
  readIndex(): Promise<RegistryIndex>
  resolveClosure(nodes: TimelineNode[]): Promise<ResolvedClosure>
  loadManifest(id: string, version: string): Promise<ComponentManifest>
  loadModuleSource(id: string, version: string): Promise<{ path: string; source: string }>
  loadAssetRefs(ids: string[]): Promise<AssetRef[]>
}

export function deriveInstanceSeed(projectSeed: number, path: InstancePath): number
export function buildInstanceTree(nodes: TimelineNode[], closure: ResolvedClosure): InstanceTree
export function computeAttribution(tree: InstanceTree, durationFrames: number): FrameAttribution
```

**【建议口径】`FrameAttribution` 的存储形式**（架构只说「帧区间 → 活跃组件 id 列表」，没说紧凑结构，登记 A2）：采用「区间表 + 二分查找」，不存 `durationFrames` 长度的数组——后者在 4800 帧 × 数十组件的场景下会是 `4800 × 20 × ~20B ≈ 2 MB`，虽可接受，但区间表更小且能直接做「覆盖完备性」断言。

```ts
export type FrameAttribution = {
  kind: 'ranges'
  // 按 startFrame 升序、互不重叠地覆盖 [0, durationFrames)；每项给该帧区间的活跃组件
  ranges: Array<{ start: number; end: number; active: Array<{ id: string; version: string; depth: number }> }>
}
```

判据：`ranges` 首项 `start===0`、末项 `end===durationFrames`、相邻 `prev.end===next.start`、每项 `active.length ≥ 1`（否则该区间是「编排空隙」，G4 `COMP-ATTR-GAP` 阻断）。区间数上界 = `2 × 组件数 + 1`（每个组件贡献至多两个切点），超出即说明构建有 bug，G4 `COMP-ATTR-SHAPE` 阻断。

### 3.4 L3 compiler：编译、结构、闭包、主题注入

```ts
export interface CompileOptions {
  outDir: string
  theme: Theme
  overrides?: ThemeOverrides
  lint?: { run: boolean }         // 默认 false：lint 裁决在 L4（G7），compiler 只产 findings
  moduleFormat: 'esm'
}

export async function compilePlan(
  plan: RenderPlan, resolved: ResolvedClosure, theme: Theme, opts: CompileOptions
): Promise<BuildArtifact>

export function resolveTheme(theme: Theme, overrides?: ThemeOverrides): ResolvedTheme
// 失败：ThemeResolveError { code: 'UNRESOLVED'|'CYCLE'|'OVERRIDE_NEW_TOKEN'|'TYPE_MISMATCH', token: string, chain: string[] }
// 注意：G3a 会**独立再调一次** resolveTheme（输入只取 theme + overrides），与 artifact.themeResolved 比对

export function moduleDigestOf(bundleText: string): string
// sha256(utf8(bundleText))，bundleText 为 esbuild 单文件输出，不含 sourcemap/时间戳/banner
```

**宿主结构生成**（架构 §7.1 的 INV-2：宿主结构由编译器唯一生成）——六条结构标记的唯一产源，逐条对应 G6 子判据：

| 标记 | 生成规则 | 对应子判据 | 若生成错 |
|---|---|---|---|
| `data-composition-id="<plan.compositionId>"` | 在 `<main>` 上恰好一次 | G6-a | 静默少帧（架构 §4.4 的「缺结构标记 → 静默少帧」那一类） |
| `data-width/height/fps/duration` | 取自 `RenderPlan`的**`compositionWidth/compositionHeight`**（不是 `outputWidth/Height`——宿主 `--resolution` 会改输出 DPR，合成尺寸必须固定），**不取 Project**（Plan 已归一化） | G6-b | 帧数/尺寸错 |
| `window.__timelines = { "<id>": tl }` | 有 timeline 时必须为对象且键存在 | G6-c | 数组形式不被识别 → 走快照路径（实测单次 49.4s，改成对象键控后 3.6s） |
| `data-no-timeline` | `hasTimeline===false` 时置于组合根 | G6-d | 缺它则宿主行为不可控（锁定版本上不再卡 45 秒，但会静默产出错帧）；本卡在渲前静态阻断 |
| `id` on `<audio>/<video>` | `media_<n>_<role>`，与组件内部 id 前缀隔离 | G6-e | lint 判媒体静音 |
| `index.html` | 必在 `workDir` 根 | G6-f | No composition found + favicon 404 |

**为什么 `data-width` 取 Plan 而非 Project**〔设计决定〕：Project 可能写秒或非整数帧，Plan 是唯一已归一化的真相（架构 §3.1「向下游它是唯一真相」）。若取 Project，G6-b 会变成「比对两个未归一化值」，永远对不上。

**adapter 契约**（三种模态同一份，架构 §5.2）：

```ts
export interface DrawContext {
  frameIndex: number              // 相对帧（架构 §3.5：不提供 absoluteFrame）
  filmTime: number                // frameIndex / fps，只读
  instanceSeed: number
  theme: Readonly<ResolvedTheme>
  // 受控绘制入口：role 必须是已声明的 semantic token（主题受控入口见 §3.4）
  style(role: TokenRole): ControlledStyle
  fill(role: TokenRole): void
  stroke(role: TokenRole, width: TokenRole): void
  text(role: TokenRole, s: string): void
  material(role: TokenRole): void      // three
  light(role: TokenRole): void         // three
  post(role: TokenRole): void          // three
  // 新增：§3.5 表里「归 registerAtom」的能力必须有可调用的名字，否则组件无法使用原语
  primitives: Readonly<PrimitiveRegistry>   // primitives.dither(role, opts) 等，键来自 registerAtom
  ease(name: EaseName, t: number): number   // 确定性缓动（非树节点，架构附录 A）
  random(): number                          // seeded PRNG，内部绑 instanceSeed（不暴露 seed）
  raw: RawEscapeHatch                  // 每次使用被计数，G29 要求 0 或三要素 waiver
}

export interface PrimitiveRegistry {
  readonly [name: string]: (role: TokenRole, opts?: Record<string, unknown>) => void
}
// §3.5 表的「归 registerAtom」列必须能映射到一个具体的 ctx.primitives.<name>，
// 否则「原语存在」只是注册表里的死符号（UT-SDK-09 逐行核对 §3.5 表的符号名）。

export interface Adapter {
  readonly modality: Modality
  mount(el: HTMLElement, ctx: MountContext): Promise<void>   // 必须 await 资源就绪并 resolve __ready
  draw(ctx: DrawContext): void                                // 每帧调用；不得依赖上次调用状态
  unmount(): void                                             // 可选；必须释放 GPU 资源
  renderCount(): number                                       // DET-007 的调用计数来源
}
```

### 3.5 adapter 原语与 `atom` 组件的分工

「哪些能力只能做 adapter 原语、哪些必须做可编排组件」这个问题留给开发文档裁决。下表逐项裁决需求 §3.1 的七个能力域，**这是本文对 [architecture](architecture.md) §2.2 与 §3.2 的补全，不是改架构**。

| 能力（需求 3.1 分域） | 归 `registerAtom`（原语） | 归 `granularity: atom`（组件） | 理由 |
|---|---|---|---|
| 栅格：点阵、像素、半调、抖动、通道错位、色板映射、色阶阈值 | **是**（Pixi 滤镜 / DOM filter 的一次性映射） | 只有「需要占帧区间、需要按自身时长做动画」时才另建 atom 组件 | 原语无时间性，组件有区间；同一算法两处可用，但**不得**让原语进 timeline（G4） |
| 2D 图形：形状、描边填充、渐变、遮罩、混合、变换 | **是** | 文字排版类成品走 `layout` | 这些是绘制动词，不是画面单元 |
| 2D 文字：字体族/字重/字距/行高 | **是** | `layout` 组件 | 排版规则是原语，版式成品是组件 |
| 相机与合成：图层叠放、视差、推拉摇移滚转震动 | **视差/震动**为原语（作用于父级） | **镜头运动**必须做 `shot` 组件 | 架构附录 A：相机「作用于父级作用域」，不是叶子；把它做成 atom 会让区间语义自相矛盾 |
| 转场、遮罩揭示 | **是**（原语：遮罩求值） | 具体转场（whip-pan 等）做 `effect` 组件 | 原语给数学，组件给节奏 |
| 3D：模型、材质、灯光、相机、后处理 | **材质/灯光/后处理参数**为原语（`ctx.material/light/post`） | 3D 场景必须做 `effect`/`shot` 组件 | 原语只翻译 role → three 参数，不持有场景 |
| 游戏类：精灵、精灵表、瓦片地图、粒子 | **精灵绘制、瓦片寻址、粒子积分器**为原语 | 具体角色/关卡/粒子预设做 `atom` 或 `asset` 组件 | 确定性模拟（`v[i] = f(i)`）是原语；「哪一帧哪一帧」是组件 |
| 游戏类：确定性模拟与输入重放 | **是**（`stepAt(frameIndex, seed)` 纯函数积分器） | 玩法镜头做 `shot` | 模拟不得持有跨帧可变状态（DET-008） |
| 碰撞简版 | **是** | — | 纯函数，无区间 |
| 音频：cue、节拍对齐、混音、音量、淡化 | **是**（编排侧，进 `audio[]`） | 音频**不做组件**（架构附录 A 明列） | 音频不是树节点；进 audio 编排由 L6 处理 |
| 确定性基础：随机种子、时间函数、缓动、弹簧 | **是**（`ctx.ease`、`seededRandom`） | — | 架构附录 A：非树节点 |

**判定规则（可执行）**：一个能力若要进 timeline，必须在 `components/` 下有 `manifest.json` 且 `granularity ∈ 8 值枚举`；`registerAtom` 注册的符号**不在 `plan.components[].id` 可解析集合内**，因此 G4 `COMP-ID-UNRESOLVED` 会在计划期直接拒绝。这使「原语被误当组件」成为计划期错误而不是渲染期怪象。

**残留边界**（登记到 §7.3）：同一算法可能在原语与组件两处各实现一份（例如抖动：`ctx.dither(role)` 与 `atom.dither@1.0.0`）。本文不禁止，但要求两者 `moduleDigest` 独立、且组件那句必须通过 `ctx.raw` 之外的正规入口调用原语。是否要合并成「组件薄壳 + 原语内核」由用户在 D3 之外另裁，本文按「允许并存、契约各自独立」实现。**实现现状（2026-12-09，§5.2 E29）**：表里判给原语的四域已落地为 `packages/engine/compiler/src/primitives/`——2D 图形与文字 `draw.*`（形状、渐变、色值、混合、变换、排版断行）、相机与合成 `composite.*`（推拉摇移/滚转/震动、视差、转场、遮罩揭示）、音频 `audio.*`（节拍网格、cue 对齐、增益包络、混音求和；ffmpeg 落值在 `packages/engine/postprocess/src/mix.ts`）、确定性基础 `det.*`（种子子流、抖动、缓动、解析弹簧、时间换算）。入口三条且同源：组件用 `ctx.prim`（mount 期为 `opts.prim`），Node 侧从 `@framegantry/compiler` 导入，页面由 `vendor/primitives.min.js` 提供。判据没有放宽：原语不进 timeline（G4 的可解析集合不含它们）、不进 registry 索引，证据是单元与契约测试而不是 manifest 字段——「哪些能力只做原语、哪些必须做可编排组件」仍以本表为准。**项目级接入（同日落地）**：自定义**组件**（含 `granularity: atom`／`effect`）走 `--components-dir`，由 `packages/engine/registry/src/loader.ts` 的 `resolveComponentRoots` 校验；自定义**原语**走 `--primitive`，由 `src/primitives/custom.ts` 在编译期拒绝缺失路径、非文件、非法扩展名与 import 运行层或 Node 内置模块。两条都在编译前失败，不产出「少一个组件/少一个原语」的页面；失败码与用法见 [design-3d-and-game](design-3d-and-game.md) §8.7.1。

**P3 落地（2026-12-10，计划文件的 Phase 3 动作表）**：

- **原语清单 21 → 25**：新增 `audio.beat-quantize`（帧 → 拍子，nearest/floor/ceil，偏差保留浮点帧）、`audio.duck`（触发帧表 → 本帧增益，顺序无关、无跨帧状态）、`audio.align`（cue → 帧 + 拍子偏差毫秒）、`det.spring-config`（名字闭集 → (frequency, damping)）。`det.spring` 签名不变，四域词条仍是 `draw`／`composite`／`audio`／`det`，不开第五域。
- **`det` 迁出**：`det.*` 的实现在 `packages/engine/det/`（`rng`／`ease`／`spring`／`time` 四个模块）；compiler 不再保留兼容转发文件，也不从 compiler 根导出这些符号。依赖顺序：schema → det → {raster, authoring} → {scene3d, game} → compiler。
- **adapter 级能力落新包**：`packages/engine/raster/` 承载 6 个 adapter 函数（`grid`／`sample`／`quantize`／`threshold`、`field.value`／`field.flow`）与 6 枚栅格原子要用的像素算子；页面侧入口是 `vendor/raster.min.js`（`window.__renderSdkRaster.api`），宿主注入 `extras.raster`／`ctx.raster`，组件仍不 import `@framegantry/*`。**不进 `builtin.ts`、不进 registry 索引**。`compiler/src/adapters/raster.ts` 只做接线，其中面板定序 `resolvePanel`（rect → `slots.panel` → 整帧）是唯一实现。
- **装配文档骨架**：canonical 文档 schema、`define*Doc` 解析与闭包预检均由 `packages/engine/schema/src/docs/` 拥有（JSON Schema 生成至 `schema/src/json-schema/docs/*.json`）；SDK 根显式重导出 canonical `define*Doc`，并由 `packages/sdk/api/src/check-doc.ts` 提供唯一用户侧 `checkDoc` / `assertDoc` 入口。`ctx.ease` 同期直接使用 `det.ease`，宿主不再自带 inOut 降级表。

**内部受控矢量绘制接缝**：`compiler/src/adapters/vector-atom.ts` 消费引擎生成的几何/样式数据，产出独立 DOM/SVG 绘制，不接作者脚本、任意 SVG 或原生句柄。闭合轮廓按 even-odd 填洞（可消费造型布尔输出），裁剪限制实绘区域；圆环/弧、宽虚线与线性/径向色标使用显式参数，不变更各适配器 AA。颜色当前仅为本地 SVG 的 sRGB 行为，不承诺跨模态、线性合成或媒体标记。`vector-lanes.ts` 的重复按顶点预算先拒绝再分配，线芯/光晕共轨，输出含裁剪框。相对容器由 authoring 的 `geometry/relative-panel.ts` 拥有；`typography/glyph-cells.ts` 只接明确版本 ID 的夹具字形，并区分缺字体、缺字及溢出，不偷偷回退系统字体；`det/src/retime.ts` 用现有时基保持停留帧和末帧终态。由 UT-QP1-01 至 UT-QP1-08 与显式启动 Chrome 的 CT-QP1-01 核对。以上只从测试入口消费，不注册组件、不扩四域公开原语、不变更 SDK、通用字体或冻结契约。

内部绘制续接：锚点路由从具名面板框取端点及边方向，正交接线，不退回猜测缺失锚点（UT-QP1-09）；Pixi/Three 可消费同一经验证的矢量光栅作为局部透明层（CT-QP1-02），不声称原生矢量或跨模态像素相等。Three 另有受控盒线网、均匀盒体介质和匹配的不透明盒遮挡（CT-QP1-03）；固定相机视线下积分至遮挡首交点，不是 bloom、体积雾、历史累积或任意场景通用阴影。此接缝仍不改变生产入口、冻结契约及采样策略。

**QP1 候选侧声明式作者入口（测试夹具路径）**：`tests/fixtures/quality-qp1/declaration.ts` 把作者写的一份 JSON 声明（带洞面板、圆环弧、宽虚线折线、盒相对的线性/径向渐变、合成字形串、水面线簇）解析成上面那些引擎原子；几何与布尔、字形度量、停留重定时、顶点预算全部走 authoring/det 成员，夹具不复制数学。作者的坐标只到「盒/圆心/折点」这一层：不写轮廓顶点、不写弧端点、不换算渐变绝对端点、不排字形格位、不列每根水线。`candidate-decl.ts` 是出片入口，`probes.ts` 是候选侧的可见行为判据（与 CT-QP1-04 同一产源）。由 UT-QP1-10 与显式启动 Chrome 的 CT-QP1-04 核对。这是 QP1-04 规定的「候选原子出片路径」加 QP1-02 的内部接缝：不是公开 SDK 面、不加选路开关、不与旧宿主并行、不改冻结字段/快照/门禁判据；组件级作者面仍归 QP2-02，真实字体仍归 U-A。渲染基准有两个、差在采样不在几何：默认按设计尺寸出 SVG 再 CSS 放大（与既有夹具 CT-QP1-01 同口径），`composition` 基准让 SVG 自己按合成尺寸光栅化（`viewBox` 仍是设计尺寸）。后者用于与「直接在合成尺寸画布上绘制」的历史侧对齐：同一份声明在两基准下的字形掩码与水线中心行完全一致，只有描边边缘的 AA 与分数倍放大差异。

### 3.6 L5 runtime

```ts
export interface RenderOptions {
  backend: 'chrome-swiftshader' | 'chrome-gpu'
  workers: number
  format: 'png-sequence' | 'mp4'
  startFrame?: number
  endFrame?: number
  envDrift: boolean
  timeoutMs?: number
  stallGapMs?: number            // 默认 45000（stall 判定阈值；取自宿主历史上 45 秒 readiness 等待的观测值）
  totalTimeoutMs?: number
}

export async function renderFrames(
  artifact: BuildArtifact, plan: RenderPlan, opts: RenderOptions
): Promise<FrameStageResult>

export interface FrameStageResult {
  frames: FrameSet
  renderEnv: RenderEnv
  renderLog: { path: string; patterns: LogPatternHit[] }
  requests: RequestRecord[]
  exitCode: number | null
  signal: NodeJS.Signals | null
  durationMs: number
}
// 失败语义：故意**不抛业务错误**。exitCode/signal 原样返回，由 G12/G14/G15 裁决。
// 只有「起不了进程」（ENOENT 等）抛 InternalError('E_SPAWN')，退出码 13（工具异常）。
```

| 失败场景 | 责任模块行为 | 门禁裁决 |
|---|---|---|
| 宿主 exit 非 0 | 返回 `exitCode` | G12 `EXIT-NONZERO` 阻断 |
| exit 0 但帧数不足 | 返回 `frames.count` | G14 `FRM-COUNT` 阻断 |
| 静默卡住 | `watchdog` 到 `stallGapMs` 后 kill，返回 `signal` | G15 `STALL-GAP` 阻断 |
| 回退到 screenshot | 解析日志，写 `captureModeActual` | G12 `EXIT-FALLBACK-SCREENSHOT` + G11b `ENV-CAPTURE-MODE` 双报 |
| 磁盘写满 | `spawn` 的原生错误 → `InternalError('E_DISK')` | 退出码 13，不判内容 |

### 3.7 后端锁定与 argv（架构 §5.4 的可执行形式）

```ts
// 版本只有一个来源：lockfile。这里的对象只是「哪些组件必须被锁定」的清单，
// 取值在构建期从 lockfile 与宿主自带的捕获浏览器读取，不在文档里抄写。
export const LOCKED_COMPONENTS = [
  'chrome',      // 宿主自带的 chrome-headless-shell；系统 Chrome 不是口径；升级走 G28 流程
  'hyperframes',
  'ffmpeg',
  'ffprobe',
  'three',
  'pixi',
  'gsap',
  'node',
] as const

export const BROWSER_PATH_VARS = [
  'HYPERFRAMES_BROWSER_PATH',
  'PRODUCER_HEADLESS_SHELL_PATH',
  'PUPPETEER_EXECUTABLE_PATH',
] as const

export const REQUIRED_FLAGS = [
  '--strict',
  '--no-best-effort',
  '--experimental-fast-capture=false',
  '--no-browser-gpu',              // SwiftShader 三项的唯一 CLI 触发点（架构 §5.4）
  '--debug',                       // 新增：唯一能拿到结构化观测的通道〔实测〕
] as const
// 为什么必须带 --debug〔实测〕：
//   默认参数下 stdout 只有 @hf-progress {"code","pct"}，不含 captureMode/framesCompleted/compositionHash；
//   --json（非 batch）成功时几乎不输出（help: "Without --batch, print no progress"）；
//   只有 --debug 会打出 [INFO] [Render:trace] {json} 行，字段含 status/phase/captureMode/framesCompleted/
//   compositionHash/workerCount/forceScreenshot/elapsedMs。
// 代价：--debug 保留中间产物 → 必须计入 G10 的磁盘预算（比不带的运行更大），且 argv 变化会进 G11c 与 fingerprint。

export function buildHyperframesArgv(o: {
  compositionFile: string; outDir: string; fps: number
  compositionWidth: number; compositionHeight: number   // ：来自 RenderPlan，用于推导 resolution 预设
  workers: number; envDrift: boolean
  range?: { startFrame: number; endFrame: number }      // ：帧区间；函数内换算成秒
  faultInjection?: { dropFlags: RequiredFlag[] }        // 仅 fx- 夹具，见 [gates](gates.md) §7
}): string[]

// 单位约定：--start/--end 是**秒**，不是帧〔源码 + tech-stack 的宿主说明〕
//   startSeconds = startFrame / fps
//   endSeconds   = (endFrame + 1) / fps        // 宿主 --end 是「到这一秒为止」，含末帧需 +1 帧
//   24fps 的 frame 121 → start=5.0416666667, end=5.0833333333；与 tech-stack 里宿主 CLI 的写法一致
//   单测 UT-RT-04：帧→秒换算与边界（含末帧、fps=23.976 的有理数情形）

// 预设约定：--resolution 只接受**预设**〔源码〕dist/render-LVPNHU3C.js:986
//   预设：landscape(1920x1080) / portrait(1080x1920) / landscape-4k / portrait-4k /
//         square(1080x1080) / square-4k / landscape-1440p / portrait-1440p / square-1440p
//   别名：1080p / 4k / uhd / 1440p / qhd / 1080p-square / square-1080p / 4k-square / 1440p-portrait / 1440p-square
//   机制是改 deviceScaleFactor（"Aspect ratio must match the composition; any scale works"），
//   即**输出尺寸与合成尺寸解耦**：没有 720p、没有 320×240、没有任意 WxH。
//   resolution = resolutionPresetFor(compositionWidth, compositionHeight) ?? undefined
//   undefined（匹配不到）⇒ **不传** --resolution，靠合成自身尺寸出片；调用方要别的输出尺寸 ⇒ RefuseError('RES-NOT-SUPPORTED')
export function resolutionPresetFor(w: number, h: number): string | undefined
//   UT-RT-05：1920x1080→'landscape'、1080x1920→'portrait'、2560x1440→'landscape-1440p'、
//            320x240→undefined（不传）、16:9 的 1280x720→undefined（宿主无 720p 预设）
```

**三条实现约束**（每条都有对应用例，不是建议）：

| 约束 | 理由 | 用例 |
|---|---|---|
| `argv` 只有 `buildHyperframesArgv` 一个产源；调用者不得追加参数 | G11c 读的就是「将要发给宿主 CLI 的 argv」（[gates](gates.md) §5 的 G11c 卡） | `UT-RT-01` |
| `workers > 1` 且 `envDrift === false` → 抛 `RefuseError('G11/WORKERS-DRIFT')`，**不发命令** | 架构 §5.6：多 worker 只作对照，必须显式 `--allow-env-drift` | `GT-G11-05`（起该 id 只表示**无 drift 的多 worker 拒绝**；「多 worker 带 drift → C3」改用 `GR-G11-04`，一 id 两义） |
| 三个浏览器路径变量：设置高优先级项后，其余两项必须显式清空（`delete process.env`）；`renderEnv.browserPathVar` 记录胜出者 | 只设最低优先级会被静默替换（架构 §5.4） | `UT-RT-02` |
| `REQUIRED_FLAGS` 含 `--strict` 与 `--no-best-effort`，而这两项**会关闭四类静默失败的复现条件**（宿主 lint error 直接 exit 1、媒体未就绪直接失败） | [gates](gates.md) §7 的四类 fixture 靠「宿主不达标仍 exit 0」复现；两者互斥 | 夹具专用 `faultInjection.dropFlags`（仅 `projectId` 以 `fx-` 开头的工程可用），写入 fingerprint的`faultInjectionFlags[]` 并参与 C1 相等比较；G31 对任何交付物拒绝带该字段的 run（`GT-G31-09`） |

**P2 在 argv 之上的两条**（不动上面三条约束，只加派生用法）：

| 事实 | 内容 | 用例/证据 |
|---|---|---|
| 分段的 argv 仍是同一份 | 每段只替换 `--output=` 一项（与 self-compare 第二跑同一种改法），区间用 `range` 参数重算；不另拼参数 | `E2E` 分段等价：48 帧逐帧 `sha256` 一致 |
| 静默间隔来源三态 | `explicit`（`--stall-gap`）> `derived`（按段推导）> `policy-default`（45000）；三者都写进 `FrameStageResult.stallGap` 与 `segments.json`，`threshold-defaults.ts` 仍是 `null` | `UT-SEG-06`；实测 `segments.json` 的 `stallGapSource=derived` |
| 看门狗双信号 | 帧目录 + 宿主 `[Render:trace] framesCompleted` 任一有进展即不判 stall；等锁（宿主 `waiting for … to finish with this project` 行、且尚未出帧）只计 wall-clock 上限 | `GN-WD-01…04`、`UT-WD-06/07` |

### 3.8 L6 postprocess

```ts
export interface AudioTarget { lufs: number | null; truePeakDbtp: number | null; source: ThresholdSource }
// 两者皆 null 时：只做 mux，不做 loudnorm（并让 G21 报 needs-threshold）

export async function postprocess(i: {
  frames: FrameSet; audio: AudioTrack | null; encodeSpec: EncodeSpec; outFile: string; target: AudioTarget
}): Promise<{ mediaPath: string; probe: MediaProbe; audio: AudioMeasurement | null }>

// P2：编码参数的唯一构造点（muxArgs 与 concatArgs 共用 encoderArgs/audioArgs）
export function encoderArgs(encodeSpec: EncodeSpec, fps: number): string[]
export function audioArgs(encodeSpec: EncodeSpec, hasAudio: boolean): string[]
export function muxArgs(i: MuxInput): string[]            // 帧序列 → mp4；forceKeyframeAtStart 只给段编码用
export function concatArgs(i: ConcatInput): string[]      // 段拼接：-c copy，不二次编码视频
export async function countFrames(path: string): Promise<number>  // ffprobe -count_frames 的 nb_read_frames（自检用）

export async function measureAudio(path: string): Promise<AudioMeasurement>
// 必须对**最终 mux 后的文件**解码测量（架构 §2.2 的 L6、[tech-stack](tech-stack.md) 的音频章节）；实现为
// ffmpeg -i <final> -af loudnorm=...:print_format=json -f null - 并解析 JSON
// 失败：抛 ToolError，由 VAL-SELF-001 转为 error 而非 fail
```

| 规则 | 可执行形式 | 用例 |
|---|---|---|
| 不拿 `loudnorm`的input/output 估计当结果 | `AudioMeasurement.source === 'decoded-final'` 必须为真，否则 `InternalError('E_ESTIMATE_AS_RESULT')` | `UT-PP-02` |
| 两遍 loudnorm + alimiter | 第一遍测、第二遍应用；**编码前目标 = `truePeakDbtp - 2.0 dB`**（AAC 编码会把真峰值再抬约 +1.7 dB，实测约 +0.4 dB），`alimiter=limit` 由该编码前目标换算（`10^((tp-2)/20)`），并必须显式 **`level=false`**（默认 true 会把输出自动抬回接近 0 dBTP）。验收口径：最终 MP4 的真峰值 ≤ `truePeakDbtp`（-1.0） | `UT-PP-03`、`AUDIO-TP` |
| 静音素材不得用于证明控制有效 | 若 `AudioMeasurement.silenceRatio > 0.99`，G21 报 **`G21/AUD-SILENCE-INPUT` block**（不是 warning；卡上只允许 block / needs-threshold） | `UT-PP-04`、`GT-G21-06` |

### 3.9 L7 validator

```ts
export interface ValidateInput {
  output: OutputArtifact
  plan: RenderPlan
  manifests: ComponentManifestSet
  baseline?: { fingerprint: RenderFingerprint; frameHashes: string[]; id: string }
  customRules?: ValidatorRule[]
}

export async function validateOutput(i: ValidateInput): Promise<ValidationReport>
```

| 约束（架构 §7.1） | 实现形式 | 用例 |
|---|---|---|
| 单遍、不回扫 | `openFrameSource` 是 `AsyncIterable`，`scanSequence` 只消费一次；二次消费抛 `InternalError('E_RESCAN')` | `UT-VAL-01` |
| 内存上界 = 当前帧 + 上一帧 + 滑动窗口 hash + 聚合统计 | 峰值 RSS 断言：240 帧 1080p 下 `< 300 MB`（架构实测全段缓存为 6.72 GB） | `UT-VAL-02`（用 240 张 8x8 与 240 张 1080p 两档） |
| 复渲比对必须用原始像素 hash | `rep` 规则禁止降采样；降采样只在 `blk`/`cut` 允许 | `UT-VAL-03` |
| 中间统计写 NDJSON | `out/validate-scan.ndjson`，每行一个帧记录 | `UT-VAL-04` |
| 归因到最内层 | `attribute` 取 `active` 中 `depth` 最大者，并在报告中附完整链 | `UT-VAL-05` |
| 自身异常 ≠ 内容不合格 | `selfError` 产出 `status:'error'`，`GateVerdict` 映射 block 但消息含「工具异常」 | `UT-VAL-06` |

**报告状态与门禁状态是两套枚举**（架构未明确区分，登记 A3）：

| `ValidationReport.status` | 含义 | 映射到的 `GateStatus` | 是否可用于交付 |
|---|---|---|---|
| `pass` | 全部规则通过 | `pass` | 是（若其它门禁也过） |
| `fail` | 有内容不合格 | `block` | 否 |
| `error` | 校验器自身/工具异常 | `block`（消息明示「工具异常」） | 否 |
| `incomplete` | 部分规则因缺阈值/缺实现未跑 | `needs-threshold` | 否 |

### 3.10 L8 资产接入（**不含许可**）

```ts
export function assetDiskPath(root: string, sha256: string, ext: string): string
// root/assets/<sha256[0..2]>/<sha256>.<ext>（寻址口径见本文 §3.10）

export async function resolveAssets(root: string, refs: AssetRef[]): Promise<AssetPlan>
// 去重（同 hash 只存一份）、校验 sha256/bytes、生成 index 项

export function classifyAsset(a: AssetShape): AssetClassification
export function assertAssetUsable(a: AssetShape): AssetClassification
// 只判：kind 与扩展名自洽、字节层级标记（脚本/自定义 loader/运行入口）、可执行内容、路径范围
```

**许可/授权不在引擎内判**：不要求许可声明、授权证明或审批，也没有「缺它就不加载」的分支；谁能使用这份素材由调用方负责。**G26 许可准入已于 2026-12-08 退役且从未落地实现**，G5 的 `ASSET-LICENSE` 判据同步删除（`license` 字段可选、仅作来源溯源）。字体与其它 kind 一样按真实文件接入（`.ttf/.otf/.woff/.woff2`，不做种类准入）；缺字、字形覆盖与排版是使用处的技术结果，不是准入条件。

**不允许「就地改写声明」**（寻址口径见 §3.10）：`resolveAssets` 发现 hash 不符时**只报不修**，把 `AssetMismatch{ assetId, declared, actual }` 返回给 G5。用例 `GT-G05-02`（注入被替换的资产，断言 G5 阻断且磁盘未被改写）。

### 3.11 L9 证据层

```ts
export function buildFingerprint(i: {
  plan: RenderPlan; theme: ResolvedTheme; artifact: BuildArtifact; renderEnv: RenderEnv
  thresholds: Thresholds; baseline?: BaselineRef; verdicts: GateVerdict[]; envDrift: boolean
}): RenderFingerprint

export interface RunManifest {
  runId: string
  startedAt: string       // ISO
  finishedAt: string
  entry: 'declare'|'preflight'|'probe'|'render'|'full'
  stages: Array<{ stage: 'S0'|'S1'|'S2'|'S3'|'S4'|'S5'|'S6'|'S7'|'S8'|'S9'|'S10'; startedAt: string; durationMs: number }>
  verdicts: GateVerdict[]
  artifacts: Array<{ kind: 'plan'|'build'|'frames'|'media'|'report'|'fingerprint'|'license'; path: string; digest: string }>
  evidence: Array<{ gate: GateId; ruleId: string; ref: string }>   // 「哪个门禁读了哪个文件」
  envNotes?: { ciMachineIdSource?: 'ci-image' | 'local-hostname'; faultInjectionFlags?: string[] }  // 新增（B）：CI 机器标识来源与故障注入留痕
}
```

| 约束 | 形式 | 用例 |
|---|---|---|
| fingerprint 只增字段 | `fingerprint.schema.json` 用 `additionalProperties: false` + CI 比对历史 schema 的字段集合是超集 | `UT-EV-01` |
| 同输入同 fingerprint | 两次 `buildFingerprint`（除 `startedAt` 外）深等 | `UT-EV-02` |
| 证据引用可回放 | `RunManifest.evidence` 的每项 `ref` 必须能在 `artifacts` 里解析到（file 存在或 pointer 可取值） | `UT-EV-03` |

### 3.12 错误类型总表

| 错误类 | 触发点 | 语义 | CLI 退出码 | 是否进 `GateError[]` |
|---|---|---|---|---|
| `SdkError('E_PROJECT_SHAPE')` | `defineProject` | F1 | 20 | 否（用法错误） |
| `SchemaError` | `validate.ts` | F1 | 10（转 `G1/SCHEMA-*`） | 是 |
| `ThemeResolveError` | `resolveTheme` | F1 | 10（转 G3） | 是 |
| `GateBlockedError` | `runGates` 结果有 block | F1 | 10 | 是（携带数组） |
| `RefuseError` | 模式/环境不支持 | F3 | 11 | 是（含 `remediation` 三段） |
| `NeedsThresholdError` | 阈值缺失且不可默认 | F2 | 12 | 是（`needs-threshold`） |
| `InternalError` | 工具异常/实现 bug | — | 13 | 是（`status:'block'` + 「工具异常」） |
| `ToolError` | `runTool` 非 0 退出 | — | 13 | 转 `VAL-SELF-001` |

**退出码与语义的一致性断言**：`UT-CLI-02` 遍历上表，构造每个错误，断言 `main` 返回的码与表一致；新增错误类不更新表即失败（因为测试用表驱动，错误类枚举是 `never` 穷尽检查）。

### 3.13 作者声明造型（2D 点阵）的能力面与状态

**状态**：下表保留 `feat/demo-authoring-toolchain` 的验证快照。main 的 `160ef49` 有正式 `packages/engine/authoring`、`packages/engine/raster` 和 SDK 文档预检入口 `packages/sdk/api/src/check-doc.ts`。下表中的同名能力须以正式入口实测判断。后续像素人物验证和正式落点见本节末尾的「像素人物验证回收与正式重写」。

声明只有三份文档，作者不写逐格颜色、不读外部图、不摆点阵：

| 文档 | 内容 |
|---|---|
| ShapeDoc | `parts[]`：`id` / `order` / `geometry.path` / `fill`（ramp、level、gradient、bands、altLevel）/ `relief`（lo..hi、edge/light/height 权重、rim、highlights）/ `shade` / `clip` / `unit` / `frontIn` / `subtractShapes` / `stroke` |
| PaletteDoc | `ramps`（离散档）与 `bands`（多色标 → 展开成 N 档，色相/饱和/明度一起插值） |
| 呈现参数 | `mode`（square / dot）、`gap`、`radius`、`gradient`、`alt`（第二色通道） |

**验证分支上已实现、且每条都有「改坏即红」的能力**（判据在验证分支的 `src/tooling/demo/dot-chibi-verify.mjs`、`dot-judgements.mjs`，提交号同属该分支）：

| 能力 | 落点 | 判据与实测 | 证据 |
|---|---|---|---|
| 贴格剪影 | `geometry/path.ts` 的 `snapPolygonToGrid`：先按 ≤ 半格加密边 → 再吸附 → 再补 L 角 | 顶点全在格线、吸附前后格集 IoU ≥ 0.95；不吸附必须红。实测吸附前后 IoU 0.958（这是吸附自身的形状保持度；与 §6.9 的「与答案重合上限 0.958」是两个量，数值相同属巧合） | `dce9a1b`、缺口①。**顶点级直接吸附实测 IoU 0.32（长边只挪两个端点会把形状削掉一大块），加密是这条能力成立的前提** |
| 格内渐变与第二色通道 | `raster/cells.ts` 的 `presentCellField(field, { alt, gradient })`；格画布带 `alt` 通道 | 一格内首/末像素 11/244、不同值 ≥ 8 且单调；两色相同必须红 | `dce9a1b`、缺口② |
| 局部高光（第二光源） | 明暗模型的 `ReliefField.highlights` | 指定点比无高光高 ≥ 2 档；`gain=0` 必须红 | `dce9a1b`、缺口③ |
| 沿边高光的方向性 | `highlights[].falloff:'edge'` + `dir` + `widthCells` | 只照亮朝 `dir` 那一侧；方向反过来必须红 | `2bc6822`、缺口③b |
| 局部前后 | `frontIn.over` + `solve` 追加 `order + 0.5` 的裁剪层 | 区内压到目标件之上、区外仍是目标件；去掉 `frontIn` 必须红 | `dce9a1b`、缺口④ |
| 单元聚合 | `diagnose.unitCellReport`（并集，不重复计格） | ≥ 4 件的单元聚成一个、格数不重复；去掉 `unit` 必须红 | `dce9a1b`、缺口⑤/⑤b |
| 多色标色带 | `shading/palette.ts` 的 `expandBand` | 整图颜色种数 ≥ 200；压成单色标必须红 | `44cf829`、颜色判据① |
| 同件多条色带 | `fill.bands[]`，由 `solve` 落成带裁剪的子图层 | 头发内色相跨度 ≥ 25°；单色标必须塌掉 | `dd5c9b9`、颜色判据② |
| 径向色带 | `fill.bands[].axis:'r'`（clip 外圆 / exclude 内圆） | 径向三环后色相跨度 34.2°（220..255）；改坏用例仍红 | `8115667` |
| 色带相邻两档线性插值 | 色带取色按小数部分在相邻两档间插值（原来是 `Math.round(level)`） | 逐格档位仍等于 `round(gradient)`（整数档对账不变）；实测颜色 38→351、色相跨度 9.9°→25.6° | `e1e8630` |
| 图层按 `order` 稳定排序 | `solve.ts` 末尾 `layers.sort((a,b) => a.order - b.order)` | 后追加的色带/前后层必须回到自己的层序位置；眼鼻口存在性由缺口⑤b 覆盖 | `e1e8630`。根因：色带子图层被追加到数组末尾，渲染按数组顺序而不是 `order`，脸、眼、嘴被后加的色带整片盖住 |
| 轮廓挖洞 | 既有通道 `ResolvedLayer.exclude`（`subtractShapes` 并入） | 洞内 0 格有归属、不挖满 64 格；去掉 `subtractShapes` 必须红 | `8115667`、缺口⑥。**这是引擎既有通道，之前只是声明没用上，不算新能力** |
| 逐格归属回读 | 格画布的 `ownerMap`，写在真正落色的那一行 | 归属与成像同一次判定，不存在第二份呈现逻辑；诊断按 `ownerMap` 归类 | `43c9543`、`dot-report.mjs` |
| 外部色场输入 | `presentCellField(field, opts)`：吃 `cols×rows×4` 的每格颜色场 | 格心色 0 格不符、底色一致；方块 11px、圆点 Σcoverage 71.5（名义 72.4） | `5f8c5f7`。**只证明「给定每格颜色，呈现层能出与参照一致的成品」，不是复刻链路的渲染输入** |

**仍是缺口的能力**（这一侧才是并入 main 时要补的）：

| 缺口 | 现状证据 | 为什么仍是缺口 |
|---|---|---|
| 细条 / 发丝原语（沿曲线、由粗到细、每根带自己的明暗） | 已有 `form/ribbon.ts` 的 `buildBand`（脊线 + 每点宽度）与 `form/taper.ts`，发绺、尾巴、眉毛都用它；但 `relief` 与 `highlights` 是**整件一份** | 能画一条由粗到细的带，画不出一束一束的独立明暗；单条带的明暗只能靠整件 relief 近似 |
| 让作者不靠算坐标就能把轮廓描准 | 形状上限诊断：把答案边界做成约 316 个顶点的多边形，及格集 IoU 上限 0.958；当前声明 0.865（多 112 格、少 198 格） | 缺「从掩码/参考轮廓拟合路径」的入口，作者仍在手写锚点。差的是声明表达力与工作量，不是栅格化 |
| 颜色模型仍然太粗（一条色带管一整片） | 位置光滑函数上限 Δ 9–28、容差内 31–62%；「收窄色带换色差」会让头发色相跨度判据从 25.6° 掉到 3.2° | 一条色带只能沿一个轴或径向切，切不出「按区域分色相」；模型上要么色相宽、Δ 大，要么色相窄、Δ 小 |
| 边缘齿（发丝间的细碎空洞） | IoU 0.865 的剩余误差集中在发丝间空洞与边缘齿；挖洞只能挖多边形块 | 画不出「一根一根的发梢齿」；需要更细的剪影原语或掩码拟合 |

**三条不许越的边界**（验证过程里反复用到，并入后仍然成立）：

1. 复刻链路只有一条：作者声明 → 引擎求解 → 呈现。外部色场入口属于诊断与呈现能力验证，**不得**变成复刻任务的渲染输入。
2. 答案数据只在诊断脚本运行时读，不进仓库、不进声明、不写死进代码。
3. 引擎里没有针对某个角色的特例分支，也没有把角色做成内置资产。

**正式交付的证据**：上表的验证脚本位于旧验证分支的 `src/tooling/demo/`。main 已有 `tests/unit/authoring/`、`tests/unit/raster/` 和 authoring 通道契约用例。本轮重写应复用这些入口，以对应的单元、契约和真实渲染结果为证据。

**页侧 L1 查询通道（EXT-09）**：`ctx.authoring.query` 现在有第三个入口 `path`——路径的**归一化弧长**采样（`pathAtPhase`），相位取引擎的唯一时钟 `motionPhase`，逐帧纯查询、无跨帧状态。组件不 import 任何 `packages/*`，只能经这条通道拿到弧长位置：沿路径运动的元素（夹具组件 `shot.pathrunner`）在 `drawAt` 里按 `ctx.authoring.query.path({points}, clock, ctx.frameIndex)` 取位置，判据是**沿路径等距**（不是直线等距——拐角处直线距离会短于弧长）与首尾边界。证据 `UT-EXT-09-08`（通道形态）、`UT-EXT-09-09`（组件逐帧位置）、`CT-EXT-09-01`（真 CLI + 真 Chrome：逐帧质心沿路径折行）。`query` 通道不是 §7.2 的求解成员表（那些是 `authoring` 命名空间成员），所以该口径不因 EXT-09 改动。

**容器锚点路由的生产消费（EXT-08）**：authoring 新增成员 `anchor.route`（几何域，L1 纯查询）——输入是**容器 rect 列表 + 两个端口声明**（容器名/边/比例），输出是正交直角折线点列；容器 rect 变了折线就跟着变，不退化成左上角固定位置。同一成员走两条通道：挂载期 `opts.authoring.solve.anchor`（建几何一次）与逐帧 `ctx.authoring.query.anchor`（纯查询）。成员进 `MEMBER_NAMES` 与 `catalog.json`（成员数 31 → 32；生成物由 `npm run authoring:catalog` 重生成，不手改）。`routeAnchors` 的错误码统一到 `E_AUTHORING_ANCHOR_*` 前缀（成员错误码前缀口径，`UT-AUTHORING-000b` 判前缀统一）。

**矢量原子的跨模态消费（EXT-08）**：组件只写**声明**（点列／弧参数／token 化的颜色），引擎把声明翻译成受控原子（同一套 `vector-atom.ts` 的 `pathAtom`／`annularAtom`），再经既有 `vector-surface.ts` 的**受控栅格表面**光栅化成**可信纹理**进 three 合成——不新写 SVG→three 几何转换器，也不把绘制职责塞进纯函数原语表。受控入口是 `ctx.vectorLayer`（宿主挂载期注入，three 适配器实现）：`width/height/scale/position/clip` + `atoms[]`（`kind: 'path' | 'arc'`，`fill` 可为 solid/linear/radial 渐变，`stroke` 可带 dash）。颜色只写 token 名，实际色值由宿主按本实例解析（未知 token 显式拒绝 `E_VECTOR_TOKEN`）。逐类覆盖：实心路径、**带洞路径**（同一原子两条闭合轮廓 → evenodd）、**矩形裁剪**（受控 clip，只作用于目标层）、**圆环弧**、**宽虚线**（描边 dash）、**线性渐变**、**径向渐变**。证据 `CT-EXT-08-03`（真 CLI + 真 Chrome：逐类像素判据，分类按通道关系而非绝对色值——场景层过公共色彩 v1 后颜色会被映射）。**DOM 目标臂**（不降级给 three／Pixi）由受控 DOM 原子补齐：`dom-atom.ts` 的 `attrs.fillRule`（带洞填充规则 → `fill-rule`）、`tree` 节点的 `clip`（矩形裁剪：宿主建 `<clipPath>` 并只挂在目标节点上，不影响同级层）、`tree` 节点的 `defs`（线性／径向渐变：宿主建 `<defs>` 与渐变元素，`fill`/`stroke` 用 `url(#id)` 引用；映射按**最近的 `<svg>` 容器**隔离，同一容器内重复声明同一个 id 显式拒绝，引用未声明的渐变报 `E_DOM_PAINT_UNKNOWN`）；作者仍只能声明，不能自己画 SVG／HTML／画布。

**DOM 侧原子路径的边界（历史缺口与当下状态分开记）**：DOM 受控元素闭集（`svg`/`path`/`polyline`/`line`/`circle`/`rect`/`text` + 固定属性集）本来就能承载**实心路径、宽虚线、圆环弧**（`d` 里带弧命令）。**历史缺口**（EXT-08 开工前，属 QP1-02 未解除承诺）：带洞填充需要 `fill-rule`、矩形裁剪没有等价元素、两类渐变没有 defs 机制，这三类当时**没有**接进 DOM 生产路径。**当下状态**：三类已由 `dom-atom.ts` 的受控 DOM 原子接上（`attrs.fillRule` → `fill-rule`；`tree` 节点 `clip` → 宿主建 `<clipPath clipPathUnits=userSpaceOnUse>` 且只挂目标节点；`tree` 节点 `defs` → 宿主建 `<defs>` 与渐变元素、`fill`/`stroke` 用 `url(#id)` 引用）。**当前调用边界**：引用与声明用同一 id 语法（`[A-Za-z0-9_-]+`，与 `url(#id)` 一致）；映射是**无原型表**且按**最近的 `<svg>` 容器**隔离，未声明的 id 不会命中原型键、仍报 `E_DOM_PAINT_UNKNOWN`；同一容器重复声明同一 id 属歧义，报 `E_DOM_SPEC_UNKNOWN`；`set()` 静态更新沿用元素所在容器的映射。判据仍按「通道关系」而不是「已出图」记（真帧证据见 `CT-EXT-08-03`）。

生产消费有两处，都是既有受控通道，不新造绘制职责：**DOM 侧**（夹具组件 `shot.anchorroute`）把折线交给引擎受控的 SVG 路径闭集（`ctx.dom.tree` 的 `svg`/`path` 元素）；**三维侧**（夹具组件 `shot.anchorroute3d`）把折线交给受控的模型描述通道（`ctx.scene3d.build` → ModelDoc 的 `tube` 节点）。证据：`UT-EXT-08-06`（SVG 层的 `abs` 生效）、`UT-EXT-08-07`（成员语义与反例）、`CT-EXT-08-01`（DOM 真帧：路线落在两个声明容器之间，且随容器 rect 变化）、`CT-EXT-08-02`（三维真帧：同一路由在 three 出帧，长宽比随容器间距变化，判据不依赖相机参数）。

**顺带修掉的引擎缺陷（EXT-08 暴露）**：DOM 原子的 `abs: true` 原先只对 HTML 元素生效，SVG 元素留在流式里——CSS 绘制顺序里流式内容**先于**绝对定位层，同级的背景层会把整层 SVG 盖住，结果是「声明了路由却画不出来」的静默无画面。现在 `abs: true` 对 SVG 元素同样生效（`UT-EXT-08-06`）。既有组件不受影响：仓内没有组件用 `abs: true` 声明 SVG 层（已 grep 全部 53 枚组件与夹具）。

#### 3.13.1 像素人物验证回收与正式重写

**验证来源**。像素绘制验证从 `codex/pixel-paint-spike@106ebb2` 的自绘形状、布局和色阶合成推进到 `codex/pixel-figure-sdk@888fc3d` 的人物装配、遮挡、诊断与连续着色。与重写前 main 比较，后者累计 95 个实验提交，包含前者的 13 个。验证脚本位于这两条分支的 `src/tooling/demo/`，源图和计算报告位于验证工作树的忽略目录 `out/pixel-figure/`。正式能力及验证范围见下表。

| 验证结果 | 可以据此决定什么 | 证据 |
|---|---|---|
| 参考图用 12 像素面积采样生成 90 × 130 的逻辑格。答案直送的 11,700 格出图后，6 倍最近邻放大的 421,200 个 RGBA 像素全部一致 | 呈现可作为独立对照。程序化场景的输入继续是具名形体和材质声明 | `888fc3d` 同工作树的 `out/pixel-figure/answer-fill/verification.json` |
| 连续着色把初音前景精确 RGB 种数从 2,310 提到 3,757，参考答案为 3,700。原创快递员从 1,627 提到 2,352。前景用任一 RGB 通道小于 250 判定 | 第一项可迁移能力是显式启用的连续材质合成。色数是表达容量指标 | `888fc3d`、`out/pixel-figure/continuous-color-report.json#/colorCounts` |
| 初音整图平均 RGB 误差从 5.30% 变为 5.25%，达到或超过 5% 的逻辑格从 2,455 增至 2,664。默认版最大单格误差 95.95% | 保留原默认行为。连续着色模式未满足初音复刻验收；颜色位置、遮挡和细节仍需要独立验证 | 同报告 `#/mean`、`#/colorStudyMean`、`#/pixelsAtOrAboveFivePercent`、`#/colorStudyAtOrAbove`、`#/worst` |
| 相同形状的围巾侧支在改变母带弯曲后跟随更新；脸部与虹膜的嵌套裁切在硬边和面积采样中都能限制可见范围 | 回收弧长附着、母形截面、遮罩交集和可诊断的图层覆盖；保留原型中的角色数据为工作树试件 | `f0fba8d`、`887a649`、`4f0f798`，复核脚本为 `src/tooling/demo/pixel-figure/check.mjs` |
| 独立回钩、连续加高光或调小局部偏移通常只改善几格，部分候选退步 | 画质实验先在同一局部保住形态、遮挡和色阶，再对照全图。两轮无明显改善时用对照答案定位问题并换表达方式，撤回未获收益的画质配置 | `out/pixel-figure/face-rebuild-study.json`、`out/pixel-figure/jaw-reveal-attribution.json` |

**正式实现与经验回收**。调用方声明具名锚点、相对位置、截面两侧宽度、材质色标和图层关系。组件可从现有 `opts.authoring` 和 raster 通道取得能力。raster 沿用 Pixi 项目的注入条件，冻结文档与包根的运行期导出维持现有契约。

| Demo 经验 | 正式落点与证据 |
|---|---|
| 姿态、骨架比例及手脚的朝向和附着 | 复用正式引擎既有的 `figure.rig`、`figure.ik`、`figure.attach` 与角色求解。单个角色的部位定义、默认比例及摆姿数据留作验证输入 |
| 带状发束和衣片、母带随动、轴上挂件及沿形亮暗带 | `opts.authoring.solve.ribbon(scene)` 支持具名锚点、两锚点插值及横移、基于弧长分数的截面附着、非对称宽度曲线、截面色带与围合多边形。宽度站点在弧长上等距分布，色带输出母带裁切引用。见 `UT-AUTHORING-RIBBON-01`、`UT-AUTHORING-RIBBON-02` |
| 外轮廓、描边、接缝与父子覆盖 | 通用轮廓调整继续复用 `form.offset` 与 `form.boolean`。材质层通过 `clips` 取交集，通过 `openings` 扣除孔洞。`clipTo` 引用前序父层并递归继承其可见几何，可按需组合外描边和接缝遮罩。见 `UT-RASTER-14`、`UT-RASTER-18` |
| 颜色角色、材质内色阶和明暗、覆盖率与半透明层的耦合 | `opts.raster.compositeMaterials(scene)` 以部件包围盒或指定的 `materialSpace` 作为色阶坐标，支持多色标、连续方向光、透明度与 1、2、4 或 8 点每边采样。沿半开区间扫描覆盖，着色与覆盖共享采样中心。合成后一次写入 RGBA8，内存分配前检查预算。见 `UT-RASTER-13` 至 `UT-RASTER-15` |
| 衣褶和叠层附近的接触阴影，开口边缘的阴影 | 接收层声明 `contactShadow`，以之后的具名层为投影源。按投影层裁切和开口后的样本覆盖计算近似距离并衰减，半径用逻辑像素表达。见 `UT-RASTER-16` |
| 按实际可见图层分析颜色错位 | `opts.raster.inspectMaterials(scene, layerId)` 复用同一合成过程，返回输出和指定层逐格的可见 alpha 权重。同一次读取只算一个指定图层，权重包含遮挡和半透明叠加，代表覆盖贡献。见 `UT-RASTER-17` |
| 真实 SDK 链路的跨场景可迁移性 | `E2E-MATERIAL-01` 在真实浏览器用带状轮廓、子带、开口和接触阴影出帧，与 Node 的 RGBA 逐像素对账 |
| 角色专用色相补偿、发梢分叉与接缝造型、局部采样相位、答案色块回填 | 保留验证结果及比较方法。角色局部形体仍由调用方组装，答案回填用于测量链路的对照。专用分叉与逐层采样相位的通用收益尚无独立用例确认 |

**正式验收**。用手工编写的普通几何场景固定以下可观察行为，随后通过真实 FrameGantry 入口渲染初音场景和独立原创场景。

- 省略连续材质选项时，既有样例的解码 RGBA 一致。启用后，同样的几何、采样配置与输入重复渲染得到同一结果。采样内存超过预算或引用不存在的部件时，返回可定位的错误。
- 构造一个细边、嵌套遮罩或带开口投影的夹具，确认旧式中心采样、提前量化或漏掉父遮罩会改变指定像素。开关图层诊断只改变诊断数据。
- 改变母形弧度，附着件与亮暗区域随动。只改变几何采样密度时，附着点在同一实际弧长位置。第二场景从空白声明自己的形状和材料，两次渲染都无参考图输入。
- 初音基线固定逻辑网格、面积滤波、背景定义和摘要。分别报告前景颜色数、覆盖重合、整图均值、最大逐格误差及超线格数。当前任务的复刻验收使用平均归一化 RGB 通道差，每格都低于 5%。不足 5% 的整图均值和答案直送的零误差各有独立用途。
- 新模式若只提升色数，或者仅少数格改善而局部结构与整图没有清楚的收益，保留对照证据并撤回本轮默认画质改动。两轮连续无明显改善时，先做真实遮挡归因和局部答案对照，再选表达方案。

初音整图逐格验收、人形场景在新入口的重跑及连续着色在典型项目中的成本仍待验证。正式端到端证据目前来自手工声明的独立几何场景。

### 3.14 authoring 求解（32 名 + 4 solver）

**包根边界**：authoring 只导出 `authoring` 命名空间与 4 个 solver；作者文档结构与闭包预检由 schema 拥有，SDK 根唯一导出用户入口 `checkDoc` / `assertDoc`。

**入参出参**：每个成员是纯函数（不读墙钟、不攒跨帧状态）。入参是可 JSON 序列化的对象，出参是普通数据
（`Pt`/`Poly`/档位/位姿）。越界输入抛 `AuthoringError`：`E_AUTHORING_<域>_<原因>` + JSON 指针，
不返回「差不多」的结果。参数面、默认值与错误码**定义在五个子目录的实现文件里**（与函数同文件，避免规格与实现分居）；
`src/catalog.ts` 只是聚合与注册表（`MEMBER_NAMES` + 名称 ↔ 规格），`catalog.json` 是它的生成物
（`npm run authoring:catalog`），`UT-AUTHORING-000b` 逐字段比对源码与生成物（数量、顺序、`params`/`defaults`/`errors` 内容）。
**`defaults` 为空对象 = 该成员没有可省略参数（全部必填）**；覆盖槽（`light.rig` 的 key/fill/rim/ambient、
`figure.ik` 的 poleHint）默认 `null` = 用该 kind 的预设 / 由解算器选边，`geo.module` 与 `geo.scatter` 的可选参数
给了与「不写」等价的默认值（1×1 网格、空 openings、空 avoid）。

**K-1 三组合并（计划名字表的 34 → 31）**，判据是「同一份数据 + 同一套数学」：

| 组 | 合并前 | 合并后 | 配对成立的证据 |
|---|---|---|---|
| G-1 | `form.path` / `form.bezier` | `form.path` | 同一路径数据模型；`bezier` 分支就是曲段求值与自适应细分（`UT-AUTHORING-000c`、`UT-AUTHORING-001`） |
| G-2 | `form.offset` / `cel.outline` | `form.offset` | 描边 = 外扩 − 内缩，同一套外扩数学；`stroke` 模式承担原 `cel.outline`（`UT-AUTHORING-000c`、`UT-AUTHORING-002`） |
| G-3 | `camera.path` / `camera.at` | `camera.path` | 同一张 3D 弧长表；`s` 是归一化弧长，等速段线性（`UT-AUTHORING-000c`、`UT-AUTHORING-026`） |

**验证分支回看的 6 个实做点**（不在 34 个候选名里，计数不变）：

| 实做点（验证分支） | 落在哪个成员 | 说明 |
|---|---|---|
| `snapPolygonToGrid` | `form.path` 的 `snap` 选项 | 贴格是路径数据模型的一部分（§3.13「贴格剪影」） |
| `expandBand` | `palette.ramp` 的 stops → samples | 多色标展开成 N 档，颜色在相邻色标间插值 |
| `presentCellField` | `cel.shade` 的 `field` 分支 | 外部色场直通：不改色、不重量化；像素呈现仍在 `raster` 与组件侧 |
| `unitCellReport` | `shapeSolve` 的 `units` | 单元聚合是装配结果，不是独立求解函数 |
| `form/ribbon.ts` | `form.offset` 的 `widths` 分支 | 带宽轮廓（N1 的形状侧） |
| `form/taper.ts` | 同上 | 由粗到细 = 宽度沿弧长递减的 ribbon |

**32 名逐条**（子目录 / 默认值 / 主要具名错误；错误码省略统一前缀 `E_AUTHORING_`，完整参数面见 `catalog.json`）：

| 成员 | 子目录 | 默认值 | 主要具名错误 |
|---|---|---|---|
| `anchor.route` | geometry | — | ANCHOR_PANEL / ANCHOR_FRACTION / ANCHOR_EDGE / ANCHOR_ROUTE |
| `form.path` | geometry | tolerance 0.25；closed false | PATH_INPUT / PATH_CMD / PATH_EMPTY / PATH_TOLERANCE / PATH_SUBPATH / PATH_SEGMENTS |
| `form.offset` | geometry | join miter；miterLimit 4 | OFFSET_INPUT / OFFSET_DELTA / OFFSET_JOIN / OFFSET_MITER / OFFSET_PROFILE / OFFSET_DEGENERATE / OFFSET_SPIKE / OFFSET_WIDTH / OFFSET_ROLE |
| `form.boolean` | geometry | — | BOOL_INPUT / BOOL_OP / BOOL_DEGENERATE / BOOL_UNRESOLVED |
| `form.mirror` | geometry | count 1；step [0,0]；at 0 | MIRROR_INPUT / MIRROR_AXIS / MIRROR_COUNT / MIRROR_STEP |
| `form.measure` | geometry | — | MEASURE_INPUT / MEASURE_DEGENERATE |
| `path.spline` | geometry | tension 0.5；segments 12；fit.maxAnchors 32；fit.snap.cell 1 | SPLINE_INPUT / SPLINE_CONTOUR / SPLINE_ANCHORS / SPLINE_TENSION / SPLINE_SEGMENTS / SNAP_CELL / SNAP_DEGENERATE |
| `path.at` | geometry | s 0 | PATH_S / PATH_INPUT / PATH_DEGENERATE |
| `geo.module` | geometry | grid {cols:1,rows:1,spacing:[0,0]}；openings [] | MODULE_INPUT / MODULE_KIND / MODULE_PARAMS / MODULE_GRID |
| `geo.array` | geometry | kind linear；origin [0,0,0] | ARRAY_INPUT / ARRAY_COUNT / ARRAY_STEP / ARRAY_ORIGIN / ARRAY_KIND / ARRAY_RADIUS |
| `geo.scatter` | geometry | avoid [] | SCATTER_INPUT / SCATTER_COUNT / SCATTER_SEED / SCATTER_REGION / SCATTER_AVOID / SCATTER_BUDGET |
| `cel.ramp` | shading | curve linear | RAMP_INPUT / RAMP_ROLE / RAMP_LEVELS / RAMP_CURVE |
| `cel.shade` | shading | light {dir:[0,−1],intensity:1,ambient:0.2}；baseLevel 0.35；step 1 | SHADE_INPUT / SHADE_RAMP / SHADE_REGION / SHADE_SAMPLE / SHADE_LIGHT / SHADE_BASE / SHADE_STEP / SHADE_HIGHLIGHT / SHADE_GRADIENT / SHADE_ALT / SHADE_FIELD |
| `palette.ramp` | shading | space rgb | PALETTE_INPUT / PALETTE_DERIVE / PALETTE_STEPS / PALETTE_SAMPLES / PALETTE_SPACE / PALETTE_STOPS / PALETTE_AXIS / PALETTE_REGION / COLOR_HEX |
| `palette.lock` | shading | — | LOCK_INPUT / PALETTE_EMPTY / PALETTE_LIMIT / COLOR_HEX |
| `material.grade` | shading | roughness 0.6；metalness 0 | MATERIAL_INPUT / MATERIAL_GRADE / MATERIAL_BASE / MATERIAL_RANGE |
| `material.surface` | shading | samples 16 | SURFACE_INPUT / SURFACE_NOISE / SURFACE_SCALE / SURFACE_AMOUNT / SURFACE_SEED / SURFACE_SAMPLES |
| `light.rig` | shading | key/fill/rim/ambient 均为 null（= 用 kind 预设） | LIGHT_INPUT / LIGHT_KIND / LIGHT_DIR / LIGHT_INTENSITY |
| `figure.rig` | figure | height 7；headRatio 1/7；shoulder 0.24；arm 0.18；leg 0.47 | RIG_INPUT / RIG_UNITS / RIG_PROPORTION |
| `figure.fk` | figure | angles {} | FK_INPUT / FK_RIG / FK_JOINT / FK_ANGLE |
| `figure.ik` | figure | poleHint null（= 解算器选边） | IK_INPUT / IK_TARGET / IK_LENGTH |
| `figure.attach` | figure | offset [0,0]；rotation 0 | ATTACH_INPUT / ATTACH_JOINT / ATTACH_OFFSET / ATTACH_ROTATION |
| `type.metrics` | typography | weight 400；vertical false | TYPE_INPUT / TYPE_TEXT / TYPE_SCALE / TYPE_FAMILY / TYPE_WEIGHT |
| `type.layout` | typography | tracking 0；leading 1.4；vertical false；punctuateSqueeze false | LAYOUT_INPUT / TYPE_TEXT / LAYOUT_BLOCK / LAYOUT_TRACKING / LAYOUT_LEADING |
| `type.mask` | typography | progress 0 | TYPE_MASK_INPUT / TYPE_TEXT / TYPE_PROGRESS |
| `camera.rig` | motion | fov 35；roll 0 | CAMERA_INPUT / CAMERA_KIND / CAMERA_TARGET / CAMERA_DISTANCE / CAMERA_FOV / CAMERA_ROLL |
| `camera.path` | motion | spline.tension 0.5；from 0；to 1；segments 12；roll 0 | CAMERA_INPUT / CAMERA_SPLINE / CAMERA_RANGE / CAMERA_S / CAMERA_LOOKAT |
| `camera.match` | motion | — | CAMERA_MATCH |
| `camera.dof` | motion | — | DOF_INPUT / DOF_FOCUS / DOF_APERTURE / DOF_RANGE |
| `anim.key` | motion | interp linear | ANIM_INPUT / ANIM_KEYS / ANIM_INTERP / ANIM_AT |
| `anim.curve` | motion | tension 0.5 | CURVE_INPUT / CURVE_POINTS / ANIM_KIND / CURVE_T / CURVE_TENSION |
| `anim.stagger` | motion | curve linear | STAGGER_INPUT / STAGGER_COUNT / STAGGER_INDEX / STAGGER_STEP / STAGGER_CURVE |

**四个 solver**（`src/solve.ts`）把同域成员按**固定顺序**串起来，顺序写一次，组件与文档侧不得再串一遍：

| solver | 顺序 | 来源 |
|---|---|---|
| `shapeSolve` | 部件轮廓 → 色阶对账 → 图层按 `order` 稳定排序 → 单元并集 → 逐格归属（后写覆盖先写） | `form.*` / `cel.*` |
| `cameraSolve` | 按 `span` 选镜 → ease 映射弧长 `s` → 位姿（`camera.path` 或 `camera.rig`）→ `dof` 校验 | `camera.*` |
| `stageAssemble` | 构件盒体 → 阵列变换 → 材质档 → 灯光骨架 | `geo.*` / `material.*` / `light.rig` |
| `motionSolve` | 节拍吸附 → 曲线求值 → 弹簧叠加 → 值域裁剪（顺序变了结果就变） | `anim.*` |

**N1 细条/发丝**：形状侧是 `form.offset` 的 `widths`（带宽轮廓），明暗侧是 `cel.shade` 的 `regions[].light`。
读数（`UT-AUTHORING-N1`）：直脊线面积与闭式 `(w0+w1)·L` 逐位相等；一束 8 根得到 8 个不同平均档位；
改第 3 根的光时其余 7 根逐格不变；**反例**「合回整件一份 relief」时 8 根同值（distinct = 1），必红。

**N2 轮廓拟合**：`path.spline` 的 `fit` 分支（参考轮廓 → 锚点预算内拟合 → 贴格）。
读数（`UT-AUTHORING-N2`）：程序化参考 A 上格集 IoU **0.9541**、锚点 31（预算 32）、顶点全在格线；
反例①只吸附锚点（不加密）IoU **0.8781** < 0.95，必红；反例②完全不吸附时顶点不在格线，必红。
**已知上限**：高频参考 B（`UT-AUTHORING-N2b`）上只有 **0.9362** < 0.95；锐角三角形贴格 **0.9231**
（`UT-AUTHORING-C01` 把该读数钉住，容差 5e-4，漂了对不上即红）——贴格的保持度随轮廓曲率升高而下降，
这不是通过。参考由测试程序化生成（不是答案数据），与 §3.13 记的 0.865（对外部答案掩码）不是同一比较口径。

**N3 区域分色相**：`palette.ramp` 的 `bands[].axis = 'region'`。读数（`UT-AUTHORING-N3`）：
分区后区域间色相跨度 **176.9°** ≥ 25°（复算值：测试只断言 ≥25°，不钉具体度数，所以这行数字要靠人工同步；
测得值随 bands 的取样位置变，改断言或改取样点时必须同一次改这一行），平均色差不劣于「收窄成单轴」；
反例单轴窄带跨度 **0°** < 25°、必红。
代价：每个区域要写一条 `bands`，声明量随区域数线性增长。绝对色差没有正式阈值：`GN-AUTHORING-01` 是
**测试本地推导**（`materialGradeColorMaxDelta` 在引擎里没有消费方），结论「不报 pass」由这条用例守住，
但**不是引擎或门禁给出的 verdict**——不要把它引用成「门禁路径报 needs-threshold」。

**已知边界（能力边界，不是静默降级）**：

| 边界 | 表现 | 证据 |
|---|---|---|
| 布尔只支持非退化简单多边形 | 共线重叠边、自交环、互切于一点 → `E_AUTHORING_BOOL_UNRESOLVED`（不猜、不用栅格化兜底） | `UT-AUTHORING-003` |
| 贴格在锐角处保持度下降 | 锐角三角形 0.9231（已钉住）；不做加密时塌成零面积 | `UT-AUTHORING-C01` |
| C12/C13 的「红」是算术比较型 | 挖洞与归属的判据与算术值比较（100 vs 64、72 vs 54），不构造错误输入；C13 另有重复 part id 的坏输入反例（`E_AUTHORING_SOLVE_DUPLICATE`） | `UT-AUTHORING-C12`、`UT-AUTHORING-C13` |
| 描述面不深导入 | 包根 6 导出 ⇒ `describe`（P5）读生成物 `catalog.json`，不得 `@framegantry/authoring/src/**` | `UT-AUTHORING-000` |

**D6 游戏原语的消费边界**：`spriteActor` / `trailRibbon` 从 `packages/engine/game/src/` 导出，并打入 `vendor/game.min.js`；宿主将该 vendor 作为 `ctx.primitives` 注入 mount 与 drawAt（`UT-THREE-07`），两个函数本身由 `tests/unit/game/d6.test.ts` 的 `UT-GAME-07..11` 覆盖。它们按显式帧/轨迹输入返回纯数据，不推进物理。`PlayDoc` 仍只负责规则、spawn 与预算；`run()` 将调用方的粒子请求交给 `scene3d.compilePlayDocuments` 并返回结果（`UT-SDK-PLAY-01..07`），本批没有把 actor/trail 接入 PlayDoc，也没有扩 PlayDoc schema。

**D10 `checkSubject` 的报告边界**：它只校验调用方提供的 `visibleRatio` / `occluded` 样本并做阈值算术，不渲染、不采帧、不判定画面里的前后或遮挡关系。`tests/fixtures/subject/subject-report.json` 标记 `evidenceSource: synthetic-fixture`；三例是给定观测的自证：可见比例 0.2（80% 出画）→ `fail` / `SUBJECT_VISIBILITY_BELOW_MINIMUM`；后方柱子的 `occluded=false` → `pass`；遮脸样本 3/4 帧 `occluded=true` → `fail` / `SUBJECT_OCCLUDED_RATIO_EXCEEDED`、`occlusion.ratio=0.75`。这些结果不构成真实画面采样证据。用例：`UT-AUTHORING-SUBJECT-01..05`。

### 3.15 候选装配线（QP2）：装配契约、解释器与捕获凭据

**状态**：候选链，不切生产入口。生产 `compile`/`run` 仍按 Project 输入走；候选链只多了一条「声明式装配图 → 生产 resolver → 编译 → 捕获」的通路，CLI 用 `--assembly` 显式进入。成功也不返回 0——候选链不跑发布门禁，成功只表示「图可解释且能捕获」，退出码 12。

| 落点 | 文件 | 拥有的事实 |
| --- | --- | --- |
| 装配契约 | `packages/engine/schema/src/assembly.ts` | 独立版本线 `qpa/1.1.0`、阶段/表面原子表、禁绑定键、有界上限、R1/R2/R3 形状、`AssemblyRefusal`；R2 实体的加性字段 `additionalInstances`（一实体多表象：额外实例只承载身份，外观 token 仍绑 `instance`） |
| 捕获凭据 | `packages/engine/schema/src/assembly-credential.ts` | 凭据封存、逐面比对、不可枚举挂载（不进任何序列化产物） |
| 装配解析 | `packages/engine/registry/src/assembly-resolve.ts` | 根覆盖/补充/冲突、根内重复、版本不回落、夹具根隔离 |
| 全量命中 | `packages/engine/registry/src/loader.ts` 的 `componentHits` | 按来源分类的全部命中（解析器不取第一个） |
| 解释器与编译 | `packages/engine/compiler/src/assembly.ts` | 阶段/槽位/求解臂、R1/R2/R3 结构判定、`compileAssembly` |
| 封存 | `packages/engine/compiler/src/credential.ts` | 从盘上 bundle/vendor/资产字节构建 sealed，`compilePlan` 单点封存 |
| 镜绑定解位姿（A03） | `packages/engine/compiler/src/shot-camera.ts` | 尺度的 `scale`（主体/参照高度 + 取景比例 + 单位）与方向的 `view`（azimuth/elevation/fov/roll）解出逐帧机位与速度：主体在场景原点（约定，非测量）、距离只来自尺度、镜界与声明硬切断开差分；任一镜缺 `scale` 整体返回 null（不拿半张图冒充产位姿） |
| 响应解算（A03） | `packages/engine/compiler/src/response-track.ts` | 镜声明的 `response.curve`（kind/gain/cap）与绑定量（`binds` 的物理量、`source` 指定主体实例的数值输入，缺省等于 `binds`）解出逐帧响应值（`trailLength`/`trailOpacity`/`roughnessDelta`/`materialEmissive`）：cap 与 gain 全部来自声明，组件不留自己的封顶常量；响应窗口按 `[from,to]` 闭区间取帧，窗口外该帧没有键（不是 0）；主体没有该数值输入 → `E_ASM_R4_RESPONSE_SLOT_MISSING`。按实例规范路径挂到宿主页，组件在 `drawAt` 读 `ctx.response` |
| 声明兑现审计（A03） | `packages/engine/authoring/src/internal.ts` 的 `auditResponseRealization` | 只吃实测读数：两个不同 cap 的帧摘要相同或尾迹长度极差 ≤ 1 px → `E_RESPONSE_UNCHANGED`（声明改了、画面没变）；实测长度与 `cap × 像素/单位` 超出容差 → `E_RESPONSE_NOT_REALIZED`（画面与声明不符）；没有扫到声明 → `E_RESPONSE_DECLARATION_NOT_SWEPT` |
| 声明绑定审计（A03） | `packages/engine/authoring/src/internal.ts` 的 `auditResponseBinding` | 把 `curve`（kind/gain/cap）一起算进期望像素：**必须至少有一个样本在封顶以下**；封顶以下偏离声明映射 → `E_RESPONSE_TRAIL_FORGED`（伪拖影）；封顶以上与 cap 对不上 → `E_RESPONSE_TRAIL_NOT_REALIZED`；全部样本饱和 → `E_RESPONSE_BINDING_NOT_SWEPT`（分不出合法封顶与伪造，不是通过）。合法封顶饱和不误拒。反例夹具 `tests/fixtures/quality-qp4/forged-trail` 只用于安装态取证，不是随包组件 |
| 接纳与分片 | `packages/engine/runtime/src/credential.ts` | 重算可重算面、拒绝理由、`segmentReuseVerdict` |

**拒绝映射（不造码、不加门号）**：图/装配层不可解释抛 `AssemblyRefusal`（继承 `RefuseError`，`reason` 是 `E_ASM_*`），CLI 走既有 F3 → 退出码 11；旗标互斥、文件缺失、非 JSON 等外层输入问题仍是用法错误 20；合法图进入后由既有门禁结果决定 10/12，候选链自身不回 0。捕获接纳失败抛 `RefuseError("E_CAPTURE_CREDENTIAL_ABSENT" | "E_CAPTURE_CREDENTIAL_MISMATCH")`，同样 11，且不产生帧目录；它不是 `GateVerdict`，`--force`/waiver 对它无效。

**用例**：`UT-QC-01`～`UT-QC-04`（契约：版本/字段/禁绑定、有界、规范路径、求解级别与 authoring 一致）、`UT-QC-05`～`UT-QC-10`（解析：覆盖/补充/冲突/根内重复/版本不回落/夹具根/额外根越界与缺失）、`UT-QC-11`～`UT-QC-13`（阶段/槽位/求解臂）、`UT-QC-14`（分片续用判据）、`SIL-QC-01`（超预算不降级、错阶段不换臂、未知槽位不吞）、`CT-QC-01`（凭据可复算 + 篡改 bundle 后接纳拒绝且不出帧）、`CT-QC-02`（安装态来源与项目根覆盖）、`CT-QC-04`～`CT-QC-06`（R1/R2/R3 结构正反例）、`CT-QC-07`（CLI 11/20/12 三分）、`CT-QC-12`（一实体多表象：契约接纳、记录多表象、同名不同实体仍拒、额外表象未绑定/重复/被两实体认领各自拒绝）、`CT-QC-14`（A03：绑定曲线缺 scale 报 `E_ASM_R4_SCALE_MISSING`、有 scale 时记录 camera 为 `confirmed/solve` 且宿主页带逐帧机位、跨镜位姿断开差分；声明的曲线进渲染链——响应值按实例逐帧进宿主页、改 cap 注入值跟着改、绑定源不在主体输入里报 `E_ASM_R4_RESPONSE_SLOT_MISSING`）、`UT-QC-15`（响应解算：cap/gain 驱动值、`source` 另指输入、窗口外无键、缺输入拒绝、旧图无 curve 不产响应）；`UT-QC-09` 另含声明绑定审计（伪造尾迹被拒、合法封顶饱和不误拒、饱和-only 不冒充通过）。

**未证**：R1/R2/R3 只做结构判定，不做语义识别；遮挡取证目前只有 `operations[].visible` 的合成期可见性见证（§3.17）；A03 的尺度参照、响应式反馈与镜绑定位姿已按 §3.17 落地（安装态证据见 QP4 回执），剩余缺口是**真实三维附件与真实素材**（QP1-03 的模型/贴图/环境那部分，U-A 未到）；真 HyperFrames 的分片续渲只验证了纯判据 `segmentReuseVerdict`，没有跑多段续渲；`--assembly` 不支持 `--range`/`--segments`（显式 20，不静默忽略）。

### 3.16 渲染底座与技术定标（QP3）：公共色彩、受控调色、曝光窗与素材支持

**状态**：候选线内部能力，默认行为只改「场景层怎么出帧」这一件事。运动模糊**默认关闭**且没有公开开关（未获用户裁决）；调色只有声明才生效；素材支持表只写「按什么口径解读」，不承诺首版真实素材范围（U-A 未到）。

| 落点 | 文件 | 拥有的事实 |
| --- | --- | --- |
| 公共色彩 v1 | `packages/engine/compiler/src/color/v1.ts` | 工作域（线性 Rec.709 / D65 / sRGB 传递 / 输出端预乘）、`toneMapV1`、`toneMapPremultipliedV1`、sRGB OETF/EOTF、GLSL 片段唯一产源、three `tonemapping_pars_fragment` 的补丁 |
| 受控调色 | `packages/engine/compiler/src/color/grade.ts` | LUT 资产（`fglut/1.0.0`、dim、sRGB 域、full range、条目哈希）、三线性参考、`.cube` 导出、作用链解算（scene / film、层序、每域最多一次）、**作用层声明**（资产内 `scope`：`scene`／`film`；缺声明报 `E_GRADE_SCOPE_UNDECLARED`，`film` 还须 `includesDisplayReference: true` 否则 `E_GRADE_FILM_UNDECLARED`）、资产侧声明解析 `resolveGradeDeclarations`（按内容认 LUT，不新增资产 kind）、**两套哈希口径**（清单 `assets[].sha256` 是**文件字节**哈希，同 G5；条目字节哈希由 LUT 文件内自报的 `entriesSha256` 承担；文件哈希与清单不一致报 `E_GRADE_ASSET_HASH`） |
| 场景调色接线 | `packages/engine/compiler/src/adapters/three-page.ts` | LUT 作为数据纹理（NearestFilter + 手算四角，避免跨片渗色）、合成趟末尾按声明生效；`threeConfigFor` 的 `grade` 由编译期从计划的 LUT 资产解析填入（缺省 null = 不改色） |
| 全片调色 | `packages/engine/postprocess/src/grade.ts` | `gradeFrameSequence`：ffmpeg `lut3d` 对整片帧序列作用一次；必须声明 `includesDisplayReference` |
| 全片调色接线 | `packages/engine/postprocess/src/{mux,encode,index}.ts`、`packages/sdk/api/src/run.ts` | 编码滤镜链带 `lut3d`（`muxArgs` 的 `lutCube` → `-vf lut3d=`）：逐段施加与整片施加等价（同 LUT 同域）；只有计划声明了 film 作用域 LUT 才接上；**单段与分段两条路径都接**（`run.ts` 的分段分支走 `encodeFrames` 的 `grade`，单段分支走 `postprocess` 的 `grade`，两者同一个 `.cube`）；`renderFilm` 这条路径没有组件目录，**不接**全片臂 |
| 层组调色与分层合成（EXT-04） | `packages/engine/compiler/src/color/grade.ts`（1.1.0 声明）、`packages/engine/schema/src/internal/{layer-ids,layer-capture}.ts`（层标识与产物绑定）、`packages/engine/compiler/src/{index,host-template}.ts`（分层合成页）、`packages/engine/runtime/src/{layers,render-segments,credential}.ts`（逐层捕获、续用、拒绝错配）、`packages/engine/postprocess/src/layers.ts`（逐层调色 → 按序合成） | LUT 资产 `fglut/1.1.0` 带 `layers`（`backdrop`/`three`/`pixi`/`dom` 的非空子集）；碰到显示参考层（`pixi`/`dom`）必须 `includesDisplayReference: true`（`E_GRADE_LAYERS_DISPLAY_REF`）；层集合与每页摘要绑在构建产物上（不可枚举，不进冻结凭据）；编译期按实际用到的层产出 `index.layer-<id>.html`（未声明层组时一个文件都不多产）；runtime 同段同绝对帧逐层捕获（`<段目录>/layers/<层>`），续用看层计划摘要与每层帧数（`segmentReuseVerdict` 的 `layers` 原因）；postprocess 逐层 `lut3d`（只改 RGB，源 alpha 由 `alphaextract`/`alphamerge` 保留）后按宿主 z 序 `overlay` 合成。各层按整片页的原样捕获（three 仍是 `alpha:false` 加主题底色，不为分层切 alpha；DOM／pixi 的源 alpha 保留）；每层必须恰好 1..N 且各层等长，合成结果写进每次新建的唯一目录（不复用、不删除已存在目录）、合成后按编号集合复核（缺帧、旧图残留、短输入补末帧都拒绝）；声明了本片不存在的层报 `E_GRADE_LAYERS_NO_SUCH_LAYER`；非 `--format=mp4` 的 run 入口、`renderFilm(format: none)` 与只交捕获帧的 `renderFrames` 都报 `E_GRADE_LAYERS_REQUIRE_ENCODE`。`renderFilm` 读同一份作用链与绑定，全片臂与层组臂都与 run 共用接线。**帧阶段**：门禁／指纹／基线仍读捕获帧（冻结口径）；编码、交付包帧目录与输出摘要读最终画面帧，最终帧的目录／帧数／逐帧 sha256 记在 `grade-layers.json` 的 `frames` 字段，不拿捕获帧冒充合成帧。**可分离性**：由「宿主这一块能不能单独交出背景」决定，不由 LUT 条数决定。不切透明时 three 块不透明（renderer `alpha:false`，合成趟五个 pass 的 `gl_FragColor` 都写死 alpha 1.0，`post.enabled` 恒为 true，因此没有能保 alpha 的原生直渲分支），画布内非几何像素就是 `clearColor`（`color.surface`）。据此分两种能力。**统一映射**＝同一条 LUT 作用于 three 与 backdrop 两个块（每个可见像素各调一次，等价整帧调一次；不声称两者同一表面；不切捕获，放行）。**独立调色**＝两者各一条不同 LUT，此时 `index.layer-three.html` 改走**透明捕获**（`three.captureAlpha`：renderer `alpha:true`、清屏 alpha 0、不写 `scene.background`、合成趟换成只把末行 alpha 换成 `uScene.a` 的变体；正式合成趟字符串不变，整片页永不走这条分支），这一块只交出几何体覆盖、背景由 backdrop 层负责。只有「两者同时可见」的帧段才切（按实例活动窗口与矩形联合盖满判）；互不同时的镜头——满幅 3D 的镜头与只有背景的镜头——用不透明捕获，成片逐位不变，那是普通时空遮挡不是烘底。只声明 `backdrop` 而 three 不参与独立调色时保留不透明捕获：那时调的是铺底容器块，画布内烘入底色不在这次调色范围内。透明捕获的分层合成等价性未测量（见未验证项）。只有静态可证「three 在片长内每一帧都联合盖满画幅」时（按实例活动窗口逐段判定，不能把互不同时的矩形相加），单独调 backdrop 才报 `E_GRADE_LAYERS_OCCLUDED`；证明不足时按正常遮挡放行。合成输出每次新建唯一目录（`<base>`、`<base>-1`…，不复用、不删除已存在目录），调用方只认返回路径。链与分层绑定必须同时成立：一份有一份无时报 `E_GRADE_LAYERS_CHAIN_MISSING`／`BINDING_MISSING`／`BINDING_INCONSISTENT`／`BINDING_INCOMPLETE`；有分层绑定时必须校验产物上的原链（不回算掩盖缺链），无绑定时才回算并拒绝「有声明无绑定」；作用链在 run 内只解算一次 |
| 场景臂的模态准入 | `packages/engine/compiler/src/index.ts` | 场景作用域调色的**唯一消费方**是 three 合成趟（`three-page.ts` 的 LUT 查表）；计划里声明了场景 LUT 却没有 three 实例时报 `E_GRADE_SCENE_NO_THREE`（编译期，与既有的 `E_PIXI_CAPABILITY_MISMATCH` 同一条拒绝路径），不允许静默忽略 |
| 三维盒体附件接线（EXT-09） | `packages/engine/compiler/src/adapters/three-page.ts`、`packages/engine/compiler/src/adapters/box-effects.ts`、`packages/engine/compiler/src/host-template.ts` | 组件经受控入口 `ctx.boxEffects`（挂载期与 `drawAt` 期各一个）声明**显式世界盒**（体积／遮挡／线网），运行时按实例的声明相机算切片投影（view/eyeZ/far）后交给 `attachBoxEffects`；**显式世界盒是唯一介质/遮挡模型**，不解读未声明物体；世界盒越界、非法颜色、负密度报 `E_BOX_EFFECTS`；遮挡只作用于声明足迹（足迹外逐像素不变）；体积层与相机轨同时出现时，宿主只把**该实例活动帧窗口内**的位姿交给适配器（窗口外的相机运动不构成拒绝理由）；切片投影的三条前提（沿 −Z 看原点，目标 z 也必须为 0；切片面 `volume.max[2]` 在相机之前且在远裁面内；投影相机与渲染相机是同一台）不成立即报 `E_BOX_EFFECTS`，宿主把该错误升级为就绪失败（`G8/READY-PROMISE` 阻断），不让静默空画面进成片。只声明线网／遮挡（没有 `volume`）不消费切片：任意相机由 three 正常绘制与裁剪，空规格（一个世界盒都没有）报 `E_BOX_EFFECTS`。验收与边界见 [design-3d-and-game.md](design-3d-and-game.md) §3.9 |
| 曝光窗 | `packages/engine/compiler/src/exposure.ts` | `resolveExposureWindow`（只吃镜头语义边界）、固定步长采样、预乘线性累加、解析覆盖率参考、默认关闭守卫 |
| 素材支持 | `packages/engine/compiler/src/asset-support.ts` | 13 个 kind 的支持表、脚本/扩展名/glTF 扩展钩子的拒绝、分发判据（许可与可分发标记单独一步） |
| DOM 便捷糖的属性分流 | `packages/engine/compiler/src/dom-atom.ts` | HTML 元素的 `width`/`height` 走盒模型尺寸（style），其余 SVG 专用属性在 HTML 上显式抛 `E_DOM_ATTR_UNKNOWN`（不再 setAttribute 静默无效）；SVG 元素的 `width`/`height` 仍走 attrs；SVG 填充规则走 `attrs.fillRule` → `fill-rule`（带洞填充）；`tree` 节点的 `clip`（矩形裁剪：宿主建 `<clipPath clipPathUnits=userSpaceOnUse>`，只作用该节点）与 `defs`（线性／径向渐变：宿主建 `<defs>` 与渐变元素，`fill`/`stroke` 用 `url(#id)` 引用；映射按 **最近的 `<svg>` 容器**隔离，同名 id 各自解析；映射是无原型表，id 语法与 `url(#id)` 一致（`[A-Za-z0-9_-]+`），同一容器内重复声明同一个 id 属于歧义、显式拒绝，引用未声明的 id 报 `E_DOM_PAINT_UNKNOWN`） |
| 装配阶段臂的建议臂 | `packages/engine/compiler/src/assembly.ts` | `suggestedStages`：建议臂排除被拒的那一档，也排除能力旗标不齐的阶段（建议臂不得自指）；错误码、指针与退出码不变 |
| 唯一时钟与弧长/粒子 | `packages/engine/det/src/retime.ts`、`packages/engine/authoring/src/geometry/spline.ts`、`packages/engine/game/src/particles.ts` | `motionPhase` 是唯一时钟（从 `@framegantry/det` 包根导出）；`pathAtPhase` 按归一化弧长采样、`particlesAtPhase` 按同一时钟采样并受共用预算 `PARTICLE_BUDGET` 约束；宿主给组件 `ctx.frames`（实例帧数）以构造同一时钟 |
| 输出标签 | `packages/engine/postprocess/src/labels.ts` | PNG 色彩块分类（sRGB / 无标签按约定视为 sRGB / 异构 iCCP 不支持）、视频颜色标记从码流读回 |
| 编码参数 | `packages/engine/postprocess/src/mux.ts` | 显式 `-color_range tv`（limited range 从「ffmpeg 默认」变成「已声明」） |

**三维盒体附件（EXT-09）**：组件不 new 几何——它声明**显式世界盒**（`volume`/`occluder`/`wire`），宿主把这条声明交给 three 运行时的受控入口 `ctx.boxEffects`，运行时按实例的声明相机算出切片投影后建实体（体积是沿 −Z 的密度切片，不是泛光；线网是盒体实线边缘；遮挡盒切断介质尾长）。投影与世界盒的合法性在适配器里判（`E_BOX_EFFECTS`），组件拿到的是「已挂上的实体」而不是宿主句柄。证据：`UT-EXT-09-10`（引擎侧参数与非法世界盒拒绝）、`CT-EXT-09-02`（真 CLI + 真 Chrome：体积墨色落在盒内、盒外保持背景）、`CT-EXT-09-03`（同场景两份声明：遮挡足迹内墨色被切断、足迹外逐像素不变）、`CT-EXT-09-04`（**线网**的正反例：同一显式世界盒，遮挡盒在前时线网被按深度遮掉一部分、遮挡盒在后时线网像素不变）。**两条约束互不替代**：遮挡盒的 z 范围切的是**介质尾长**（体积墨色），遮挡盒的**前后关系**切的是**线网边**（深度遮挡）；两者都有真帧证据。**缺口**：切片投影按声明相机算一次，相机轨运动时不跟随——这种组合现在**显式拒绝**（`E_BOX_EFFECTS`，出帧前拦下），不再以静默空画面或错位墨色进成片；遮挡盒不裁剪线网的**线宽**（只挡不切）；真实三维附件（模型／贴图／环境）仍受外部前置阻塞。

**色彩约定（v1）**：显示参考层（DOM、pixi、视频/图片素材）按 sRGB 恒等，不做场景映射；场景层（three）在线性空间整合后映射一次、编码一次。映射算子（不是审美滤镜）：`Y=dot(C,[.2126,.7152,.0722])`、`L=Y/(1+Y)`、`C1=C/(1+Y)`，`max(C1)>1` 时 `C2=L+(C1-L)·(1-L)/(max(C1)-L)`，否则 `C2=C1`；`α=0` 输出透明黑，其余只在输出端重新预乘。合成趟与直渲趟（post 关闭）都必须经过同一算子：合成趟在自写片段里调用 `toneMapV1`，直渲趟把 three 的 `CustomToneMapping` 空实现替换为同一份 GLSL（找不到空实现直接抛错，不留两条链）。场景与泛光的中间目标是半浮点：8 位 target 会在映射前把 >1 的线性值夹断（实测 `gray-y2` 被拉成 188 而不是 213）。

**调色域与层序**：v1 只接受 sRGB 显示域、full range 的 LUT；别的域/范围明示不支持（`E_GRADE_LUT_DOMAIN`／`E_GRADE_LUT_RANGE`）。层组作用域（`fglut/1.1.0`）与 scene／film 共用「同一 sRGB 域最多一次」：film 覆盖全部层，scene 覆盖 three 表面，同一层不会被两条非恒等 LUT 碰到（`E_GRADE_DUPLICATE`／`E_GRADE_DOMAIN_TWICE`）。全片作用必须声明 `includesDisplayReference: true`（它会改到 UI/字幕/视频），未声明拒绝；同一 sRGB 域最多一次，场景 + 全片同时非恒等拒绝（`E_GRADE_DOMAIN_TWICE`）；恒等 LUT 不占预算。场景专用在显示参考层插入之前生效——页面里的 UI 不经过 three 的合成趟。

内部曝光采样按 plan.cuts 的 hard 帧拆镜，切点归新镜。单段编码和交付共用曝光结果，普通捕获仍供门禁。分层调色与曝光同时请求时拒绝，避免其中一条路径的结果被覆盖。

**曝光窗（默认关闭）**：`MOTION_BLUR_DEFAULT_ENABLED` 恒为 `false`，`assertMotionBlurAllowed` 对未授权请求抛 `E_MOTION_BLUR_NOT_AUTHORIZED`。窗口按整数帧的 `shutter` 比例取 `frame ± shutter/2`；只有镜头起点/终点/已声明停点裁窗，分片与局部导出边界不是参数，因此结构上不可能被当成裁窗理由；裁窗后权重归一（不因裁窗变暗），退化到 0 长时退回当前时刻单样本。采样是 `(frame, fps, shutter, shot)` 的纯函数，固定步长、固定相位、不抖动。

**素材与标签**：`model/scene/model-doc/animation/character/timeline/camera-plan/palette` 只按数据解释；`texture/environment/audio` 按媒体加载；`font` 按真实字体文件加载（只判扩展名、字节完整性与可执行内容；不要求许可声明、授权证明或审批）；`other` 是 schema 的合法「未分类」枚举，只走通用判据（哈希/大小/脚本），不因未分类被拒。带 `<script`／`javascript:`（ASCII 大小写不敏感）／带引号的内联事件处理器（`on*="…"`）的资产、声明 `extensionsRequired` 的 glTF、kind 与扩展名不自洽的条目都在规划期拒绝；字节级扫描不区分扩展名，二进制资产也扫。无标签 SDR 静帧按约定视为 sRGB 并标 `labeled:false`；带非 sRGB `iCCP` 的静帧明示不支持。视频颜色标记从码流读回（primaries/transfer/space 三项照 `encodeSpec`，range 必须 `tv`）。

**用例**：`UT-QC-03`（参考向量、透明黑、预乘、灰阶与通道单调、GLSL 与 TS 同源）、`UT-QC-04`（LUT 校验、三线性、作用链与拒绝）、`UT-QC-05`（曝光窗裁窗/采样/累加/默认关闭）、`UT-QC-06`（13 kind 支持表与分发判据）、`UT-QC-07`（合并日志由段明细派生）、`CT-QC-08`（真捕获浏览器：三模态色板、场景两路、留出向量、重复波动、错配反例、输出标签）、`CT-QC-09`（真 Chrome 曝光窗等价：静止/速度/裁窗/透明/清晰层/冷 seek）、`CT-QC-10`（场景 LUT 只改场景层；ffmpeg 全片 LUT 与三线性参考逐格对齐）、`CT-QC-11`（素材：哈希/缺失/字节数/脚本/扩展名/字体未声明）。

**未证**：U-A 未到，首版真实素材与字体范围、许可与随包分发未承诺。调色的生产声明面是**组件清单的 `assets[]`**（按内容认 LUT，不新增资产 kind）：`--assembly`/Project 本身不带 LUT 字段，
但组件可以把 LUT 资产随组件目录带出（清单声明 path/sha256/bytes/kind，G5 按同一口径判哈希与字节）。
全片调色臂**已接通单段与分段两条编码路径**（真 CLI + 真 Chrome + 真 ffmpeg 判据见 `CT-EXT-04-01`），
场景臂在无 three 实例时编译期拒（`E_GRADE_SCENE_NO_THREE`，`CT-EXT-04-02`）。层组通过独立捕获、逐层 LUT 和按宿主顺序合成实现。候选宿主的分层、遮罩和合成对照见 `CT-VECTOR-PAGE-01`，其中分层输入由测试直接指定，未覆盖完整 CLI。运动模糊限内部授权路径。峰值内存按捕获进程树各进程 VmHWM 求和，不能代表整机同时峰值。

### 3.17 结构证据、按需体检与切换前取证（QP4）：内部记录、320 px 指标、诊断入口与安装态覆盖

**状态**：内部记录与体检都是**旁证**，不在渲染/创作主路径上、不进 fingerprint、不给门禁读；安装态覆盖证据是候选包（`0.1.1-local.13`）的取证结果，不表示已切生产入口。

| 落点 | 文件 | 拥有的事实 |
| --- | --- | --- |
| 内部结构记录 | `packages/engine/schema/src/internal/structure-record.ts` | 记录契约 `qps/1.0.0`：四栏（已证实／已声明未证实／未声明／不适用）、七节（实体、相机、操作、字幕、字号、合成时刻、输出摘要）、按「实例/实体 ID + 绝对帧」归并（同值去重、不同值记冲突且不择一，并**把该节降级为已声明未证实**；归并已接生产装配侧：相机两来源（声明的相机计划 vs 镜绑定解出的轨）与操作链同 id 二次声明都会落冲突并降级）、产物绑定（不可枚举字段）、读回校验只认本版本 |
| 声明与解算侧 | `packages/engine/compiler/src/structure-record.ts` | 归并与降级的**生产接线**（`mergeCameraTrack`／`mergeOperations`／`withConflicts` 在此被调用：冲突落进 `record.conflicts`，该节降级为 `declared-unconfirmed`）、 从装配声明生成实体/表象表（一实体多表象时同一 `entityId` 多条 `appearances`；未声明实体记「未声明」，素材内部对象数未知记 null）、操作链延迟（trigger→state 可算，trigger→首次可见无合成见证即「已声明未证实」）、相机位姿与速度（声明坐标系/秒、跨镜与硬切不差分、纯平移不产角速度）、**声明的硬切与解算断点在记录里取并集**（镜绑定路径与相机计划路径同口径；被硬切断开的那一帧不保留速度读数，缺席而不写 0）、字号只记声明值 |
| 可见性见证对照图 | `packages/engine/compiler/src/assembly-variant.ts` | `visibilityWitnessVariant`：把目标实例的时间窗推到渲染窗口之外做单点差异对照图，自己断言除该节点时间窗外逐字相同（`E_VIS_VARIANT_DRIFT`）；目标本来就不在窗口内直接拒绝（`E_VIS_VARIANT_NOOP`） |
| 可见性见证比对 | `packages/engine/postprocess/src/visibility-witness.ts` | `qpv/1.0.0`：同一帧「有这条实例 / 这条实例不参与」整帧 RGB24 逐像素差，尺寸不同与帧数不同直接拒绝；不缩放对齐、不子采样 |
| 尺度参照与响应（A03） | `packages/engine/authoring/src/internal.ts`（私有子路径，不进包根 5 个导出） | `resolveScale`：主体/参照高度 + 取景比例 + 画幅 → 距离与像素/单位；`resolveResponse`：linear/ease/expo 曲线、gain、cap 封顶、切镜断点；`auditTrailBinding`：绑定量变了而尾迹不变（伪拖影）或没扫到都拒 |
| 逐帧机位注入 | `packages/engine/compiler/src/host-template.ts` 的 `cameraTrack` | 只在装配线（声明了 scale 的镜）注入；组件 `drawAt` 之后、three `render` 之前应用，声明的机位赢过组件自设相机；缺省为 null，组件自己管相机时行为不变 |
| 首次可见判定 | `packages/engine/schema/src/internal/structure-record.ts` 的 `applyVisibilityWitness` | 窗口取 trigger..state 每一帧；缺帧记「不完整曝光窗」不判；整窗差为 0 记「完全遮没／未进入／半透明透不出来，见证区分不开」；首个差 > 0 的帧记 `confirmed(composition, frame)` 并留见证方法与覆盖帧数；同帧读数冲突不择一 |
| 合成时刻 | `packages/engine/runtime/src/render-segments.ts`（`attachRenderFacts`） | 分片明细、渲染出的绝对帧跨度、凭据摘要（只引用不授权）、帧率与总帧数 |
| 输出摘要与裁剪/PTS 对账 | `packages/engine/postprocess/src/output-summary.ts` | 成片字节摘要、解码帧数与容器自报分开、逐帧真实 PTS（等距与否、最小/最大步长）、声明输出尺寸与解码尺寸的对账（缺一边记 unknown） |
| 320 px 指标 | `packages/engine/postprocess/src/pixel-metrics.ts` | 长边 320、保比例、偶数取整（银行家舍入）、短源不放大、RGB24 + area 缩放、真实 PTS；集中度（每 3 点抽样里最高 10% 显著度的份额）、留白（16×9 低对比网格比例）、主色（12 色相 + 4 中性明度桶）、覆盖率（焦点掩膜：抽样 99.8 分位 ×0.45 阈值、5×5 闭、8 连通、面积 ≥ max(8, 0.1%·n)）；片级取时长加权中位数（离散取值，不插值：与参考的线性插值差 0.007 pp）、信号不足记 null；主色桶号只在逐帧同桶时给值，否则 null |
| 按需体检 | `packages/engine/postprocess/src/diagnostics.ts`、`packages/sdk/api/src/inspect.ts`、CLI `inspect` | 覆盖率与偏离时码（分母恒为全片时长）、黑场凭证（`qpb/1.0.0`：绑定成片摘要 + 时基 + 区间；composition-witness 需声明整帧黑，external-record 需独立来源）、预设对照（`comparability` 不是 established 就不给差值） |

**四栏与「未知不填 0」**：记录里每个字段都带 `status`/`source`/`granularity`/`value`/`reason`。没有声明（例如候选声明面没有字幕轨、没有 TypeDoc 字号）写 `undeclared`；有声明但缺合成见证（trigger→首次可见）写 `declared-unconfirmed` 并在 `reason` 写明缺什么；平面片没有相机轨写 `not-applicable`。`value` 在非 confirmed 时要么是 null、要么明确标成「声明值」。素材内部对象数、真实对象数这类没有实体目录的事实一律 null。

**黑场只豁免告警**：分母不变、不另报「去黑场覆盖率」；作者自标（`plan.expectedBlack`）只让偏离多一个「已声明但未核实」标记；凭证必须同时对上成片摘要、fps 与区间（要整段覆盖，部分覆盖不算）；`composition-witness` 未声明 `fullFrameBlack:true` 不成立。像素「看起来全黑」永远不是凭证——标题/前景覆盖与否，像素分不出来。

**诊断入口不在主路径**（`CT-QC-07` 静态断言）：`inspectFilm` 只由调用方显式调用；CLI 是 `framegantry inspect --media <film>`（它不是 `Entry`，不占入口枚举，退出码 0 体检完成 / 20 用法错 / 13 成片不可解码）。体检前后成片字节、大小与 mtime 必须不变。

**320 px 指标与参考口径的对账**（`qppm/1.0.0`，标记 `PIXEL_METRICS_RECONCILED = 'qp4-02/m-reference-20261211'`）：以 M 的留存逐帧数据为参考，三片（Linger 01/02/03）整片全帧复算——解码等价（帧数一致、PTS 逐帧差 0、亮度差 ≤ 0.45 灰阶），片级三条指标最大差 0.69 pp、覆盖率差 ≤ 5e-6（三片分别为 5.5e-7、2.4e-6、3.6e-6）；判等准则在看读数之前写定（`|Δ| ≤ 1.0 pp`）。80 帧抽样时个别指标差到 1.56 pp，说明**抽样误差**足以越线，因此对账以全帧为准。

**打包与交付入口**：`package-sdk.mjs` 现在同时产出 SDK API bundle 与 CLI bundle（`packages/sdk/cli/src/index.js`，与仓库同深度，CLI 用 `new URL('../../../../')` 求 toolchainRoot 的行为不变），`package.json` 带 `bin.framegantry`；两者都外置 `esbuild`，并在 banner 里挂 `require` / `globalThis.__filename` / `globalThis.__dirname` 的 CJS 兼容垫片（挂全局而不是声明 const，避免与被内联依赖的同名声明冲突）。CLI 的直接执行判定改为「后缀是 `cli/src/index.ts`，或 `realpath(argv[1])` 等于 `import.meta.url`」——只按后缀判会让 npm bin shim 静默退出 0。

**用例**：`UT-QC-01`（320 px 尺寸/取整/加权统计/真实帧复算/全黑片缺值）、`UT-QC-02`（黑场有凭证与无凭证成对、错证据不豁免、部分覆盖不豁免、分母不变）、`CT-QC-04`（操作链延迟与归并冲突）、`CT-QC-05`（实体去重与未声明实例）、`CT-QC-06`（相机等速/停住/硬切不差分、记录不可枚举与版本校验）、`CT-QC-07`（读只读、版本不符不读、预设不可比不给差值、静态调用面、CLI 入口）。

**未证**：结构记录目前只在候选装配线（`compileAssembly` + `renderFilm`）产出；生产 `Project` 路径没有接入（QP4 不切生产）。字幕轨与字号两节在候选声明面没有字段（`undeclared`），机器可证的只有「声明值」这一层；投影框与解析字号要等排版结果进编译。相机位姿在两条路之一成立：调用方提供可求解相机计划，或装配镜同时给出 `scale`（由镜绑定解出 `confirmed/solve`）；只有 `subject/reference` 没有 `scale` 时仍不产生位姿（已声明未证实）。首次可见的 `confirmed` 只在调用方**显式跑过见证**（双份渲染 + 整帧逐像素差）时成立；`compileAssembly` 自身不渲染，生产装配线仍产出 `declared-unconfirmed`。见证区分不开「完全遮没」与「未进入画面」，也不覆盖半透明目标的「透出多少」。

**候选面破坏性替换（SDK 1.0.0 候选，QP4-04）**：候选包只打装配唯一入口——CLI `packages/sdk/cli/src/assembly-entry.ts`（`render|preflight --assembly` + `inspect`）与 SDK `packages/sdk/api/src/assembly-entry.ts`（`compileAssembly/renderArtifact/inspectFilm/describe/checkDoc/loadTheme`）；没有 `--project/--stdin/--components-dir/--primitive`，也没有发布门禁编排。候选宿主（`CompileOptions.candidate`）不移交 `ctx.raw`、不向组件传宿主元素（`mount(null, opts)`）、不注入作者原语；DOM 内容只能经 `ctx.dom` 的 `box/text` 盒子声明（`compiler/src/dom-atom.ts`，页面侧一行注入）。随包组件按「是否写宿主元素/自建 canvas」过滤：不满足的按 K1 **明确拒绝**并在 `components/registry/rejected.json` 记 `missingAtom/workItem`；引用即 CLI 11（`E_COMPONENT_REMOVED`）。打包由 `package-sdk.mjs` 的 `candidate` 模式完成，随包携带 `SDK.md`/`UPGRADE.md`/`DESCRIBE.json`。设计稿明写不收回 three/pixi 宿主通道（`doc/design-3d-and-game.md:884`）。

**A03 的边（本轮落地，安装态证据见 QP4 回执）**：装配镜可声明 `scale`（主体/参照高度、单位、取景比例）与 `view`（方向），`shot-camera.ts` 由此解出逐帧机位并让结构记录 camera 节变成 `confirmed(solve)`；声明了绑定曲线（`response.curve`）却没有 `scale` 会被 `E_ASM_R4_SCALE_MISSING` 拒绝。`response` 另有 `binds`（速度/高度）与 `source`（主体实例的数值输入，缺省等于 `binds`）：`response-track.ts` 按声明算出逐帧响应值并注入 `ctx.response`，尾迹长度/不透明度与材质自发光强度、粗糙度偏移由它驱动，组件不再自带封顶常量；绑定源不存在时 `E_ASM_R4_RESPONSE_SLOT_MISSING` 拒绝。随包 `shot.scale-flight`（three）画 1.0 单位参照杆、响应驱动的尾迹、固定位置的材质响应板与遮挡响应标记。仍不覆盖：真实三维附件（模型/贴图/环境，U-A 未到）、半透明与曝光窗里的遮挡整合（QP3-04）、三维物理尺度与真实米制的换算（声明 `unit` 只是单位标签，不做跨单位换算）；「声明改了画面必须变」只在调用方按 `auditResponseRealization` 自查时成立，引擎本身不重渲。

## 5. 规格与实现的差异登记

本节只登记**已经发生**的规格与实现分叉：每一条都能被一条命令或一处代码复核。阶段计划、落地顺序、各阶段实施现状与成本不在本仓（见 §9），所以本节不按阶段组织，只按发现它所处的能力线分两组。

四列固定：文档怎么说 / 代码怎么做 / 为什么按代码这一侧 / 证据位置。三条收尾规则：**不悄悄改规格，也不悄悄改代码**（先登记，再决定改哪边）；「为什么按代码」必须写出代价，写不出代价说明这是漏改而不是取舍，那就去改掉而不是登记；**登记不构成判据放松**——登记完要能说清哪条检查仍在执行、哪条只作用于新增能力。

### 5.1 三维与游戏能力线（D1–D8）

每条都按「文档怎么说 → 代码怎么做 → 为什么按代码这一侧 → 证据位置」写；与实现相反或已不存在的旧条目不再保留。**这些条目都不构成判据放松**：判据要么没变、要么改严（D6），要么只作用于新增能力（D3）。

| # | 文档怎么说 | 代码怎么做 | 为什么按代码这一侧 | 证据位置 |
|---|---|---|---|---|
| D1 | §2.4 的 `expect.kind` 行把 `effect` 列为已实现（只判「区域非空且不是纯黑」），`g20-color` 的实现注释也这么写 | `colorDecision('effect')` 恒返回 `needs-threshold`，`effect` 分支排在阈值判定之后、当前不可达，产出 `G20/COL-KIND-UNSUPPORTED` | D3（色差阈值）未裁，本阶段不新增正式值；`needs-threshold` 不是 `pass`，不构成放行 | `packages/engine/gates/src/thresholds-policy.ts:36`、`packages/engine/gates/src/post/g20-color.ts:117`、`:134` |
| D2 | 原 Phase D 风险行要求 3D 组件模板声明 `effect`；§2.4 的 `expect.kind` 行把 `effect` 列为合法 kind | `SUPPORTED_ACCEPTANCE = ['solid']`，声明 `effect` 的组件入库时 `G25/PUB-ACCEPTANCE` 判 `needs-threshold` | 与 D1 同源；把 G25 的支持集扩到 `effect` 等于放宽入库判据，本阶段不做 | `packages/engine/gates/src/publish/g25-publish.ts:39`、`:161` |
| D3 | [gates](gates.md) §5 G14⑧ 与 [architecture](architecture.md) §5.3 的 DET-007 都只写「对 `drawContract.perFrameRender: true` 的实例生效」，没有 three 限定 | 代码追加 three 限定：`modality === 'three'` 或 `capabilities.requiresThree === true` | 照字面实现会让既有 DOM 组件（`SIL-01-a/d`、`E2E-01`）在没有任何 three 调用时被判 `needs-evidence`；three 实例上仍强制 `renders === draws`；本判据是 Phase D 新增，此前不存在，因此没有「原有能力被放过」 | `packages/engine/gates/src/mid/g14-frames.ts:110-112`；两处规格文本口径已一致 |
| D4 | 未登记宿主的 lint 文件选择规则（哪些脚本参与确定性扫描） | vendor 产物必须命名 `*.min.js`；宿主的 `collectExternalScripts` 对 `*.min.m?js` 直接跳过扫描 | 用 `.js` 命名时 minified three 会被当组件源码判 `G7/LINT-ERROR`（实测 2 errors）；改名不是放宽 G7（组件包与内联脚本仍被扫），而是对齐宿主「已压缩第三方库不是组合源码」的既有约定（`gsap.min.js` 走同一条路） | `node_modules/hyperframes/dist/chunk-WN5SCLO5.js:12295`；`packages/engine/compiler/src/adapters/three.ts`（`THREE_VENDOR_FILE`／`THREE_ADAPTER_FILE`） |
| D5 | [gates](gates.md) §5 G28① 要求「候选版本上 G11b 的**全部子判据**通过」 | 探针不渲帧：`chromeFlagsBackend`／`captureModeActual` 取自候选版本上的一次真实渲染（`buildCandidateProbe(probe, first.renderEnv)`）；探针没跑起来 → `probeAvailable=false` → `needs-evidence` | 探针阶段观测不到这两项；把「未观测」写成 `pass` 或 `block` 都是伪造证据 | `packages/sdk/api/src/run.ts:204`、`:340`；`packages/engine/gates/src/publish/g28-chrome.ts` |
| D6 | G11b 判据 b 写「`requiresWebGL` 时 WebGL context 真能创建」；`ProbeReport.webglContextCreated` 是单一布尔 | `requiresThree` 的工程只认 **WebGL2**；其余工程保持「任一 WebGL 上下文」（收紧） | 实测 `--disable-webgl2` 下旧读数仍为 `true`，但同一份 3D 页面 three 直接抛 `Error creating WebGL context`、`renderCounts` 为空 → 假阳性。收紧是**改严**，影响面仅含 three 组件的工程（本仓只有 `shot.orbit`），非 3D 工程读数不变 | `packages/engine/runtime/src/probe.ts:68`；`tests/gates/g11-no-webgl.test.ts`（`GT-G11-07b`／`GR-G11-07`） |
| D7 | 架构未定义 `ctx.primitives` 的形态 | 宿主把 `@framegantry/game` 打成 `vendor/game.min.js`（全局 `__renderSdkGame`）并作为 `ctx.primitives` 注入；组件不 import 任何 `@framegantry/*` | 组件 import `@framegantry/*` 会被 G25 的 barrel 规则拦（`PUB-BARREL-IMPORT`）；宿主注入让内置与自定义组件走同一路径，不开特权通道 | `packages/engine/compiler/src/index.ts`（vendor 打包）；`packages/engine/compiler/src/host-template.ts`（`PRIMS`） |
| D8 | 未写 `__renderSdk:render-count` 的计数口径 | bootstrap 在时间线推进前先 `drawAt(0)`，覆盖第 0 帧的 three 实例会多一次 draw → 240 帧工程实测 `draws=241, renders=241`；判据是 `renders === draws` 与 `renders >= 活跃帧数`，**不是** `renders === durationFrames` | 计数与活动帧数差 1 是构造使然（首帧预绘）；拿绝对帧数当判据会把正常工程误判成少渲 | `packages/engine/compiler/src/host-template.ts:257`（`drawAt(0)`）、`:184`（计数行格式）；`out/phaseD/three-240/hyperframes.log:405`（本地产物，可按本节末的复跑命令重新生成） |

**未验证项（是缺口，不是差异）**：① GPU 路径的 3D 成本未测——CLI 拒绝 `--backend chrome-gpu`（架构 §5.6 的 C3 控制路径），本机也无独显；② 架构 §7.3 的盲区表里登记的贴图／骨骼／动画／KTX2／Draco 仍未验证——这一版的 3D 组件用程序化几何、无资产（符合「不需要资产许可信息」的口径）；③ 完成判据②的 C3 对照报告（`--workers 4` + `--allow-env-drift`）未产出——G22 退役后链路里没有对应脚本，且 `--backend chrome-gpu` 被拒，只能走单 worker 软件光栅。

**复跑命令（D8 与 240 帧证据）**：

```bash
# 240 帧两遍（S6 两遍 ≈35.2s；两遍逐帧 SHA-256 差异 0/240）
NODE_ENV=test node --experimental-strip-types packages/sdk/cli/src/index.ts full \
  --project tests/fixtures/projects/three-240.json --out out/phaseD/three-240 --repro self-compare --json
# 单帧 seek（1.94s，产物与 frames/frame_000121.png 逐位一致）
node_modules/.bin/hyperframes render --format=png-sequence --fps=24 --workers=1 \
  --output=out/seek120 --composition=out/phaseD/three-240/index.html --strict --no-best-effort \
  --experimental-fast-capture=false --no-browser-gpu --debug --start=5 --end=5.041666666666667
```

### 5.2 交付、证据与依赖线（E1–E30）

每条都按「文档怎么说 → 代码怎么做 → 为什么按代码这一侧 → 证据位置」写；与实现相反或已不存在的旧条目不再保留。这些条目都不构成判据放松：判据要么没变、要么改严（E3/E9），要么只作用于新增能力（E5/E8/E11）。

| # | 文档怎么说 | 代码怎么做 | 为什么按代码这一侧 | 证据位置 |
|---|---|---|---|---|
| E1 | 原 Phase E 交付物① 要求「G26 许可清单（组件包 + 交付包两处）」，完成判据⑤ 要求「许可清单两处一致」 | G26 无实现文件（退役）；交付包内 `license-manifest.json` 由 `components/registry/index.json`的`licenseSummary` 汇总，缺项记 `missing[]` 并 `complete:false`，但不产生阻断裁决 | G26 已按用户裁决退役（资产不需要许可信息，且不新增许可元数据字段）；两处一致性改由索引同步承担，另写一份交付包清单会变成第三份真相 | `packages/engine/gates/src/registry.ts`（PUB 段无 G26）；`packages/sdk/api/src/deliver.ts`的`buildLicenseManifest`；`components/registry/index.json#/entries[].licenseSummary` |
| E2 | 原 Phase E 完成判据④ 写「交付包自洽（fingerprint的`artifacts[]` 全部可解析）」 | 按 `RunManifest.artifacts[]` 校验：逐项在 `<outDir>` 下必须存在，`kind` 为 `plan`/`fingerprint` 时还要求摘要复算相等；`RenderFingerprint` 本身没有 `artifacts` 字段 | `RenderFingerprint` 的冻结字段里没有 `artifacts`（§2.5 全表无此字段），产物清单的唯一载体是 `RunManifest.artifacts`；按字面实现只能先给契约加字段，那需要升 planVersion（本阶段不做） | `packages/engine/schema/src/evidence.ts`（`RunManifest`）；`packages/sdk/api/src/deliver.ts`的`verifyArtifacts`；`out/*/deliver/package.json#/checks` |
| E3 | 原 Phase E 交付物④ 写「G31 五项断言 + 两档 `--force`」，而 [gates](gates.md) §5 的 G31 是七条判据（补了 `faultInjectionFlags` 与 `entry`） | G31 的七条判据是 **main 既有实现**：`gates/src/publish/g31-deliver.ts` 与 `tests/unit/gates/g31.test.ts` 相对 main **逐字节未改**；这一版只把 §3.2的`--allow-unverified` 落成一次 G31 forcedGate（`packages/sdk/cli/src/index.ts`，配 `UT-CLI-07` / `UT-CLI-07b`） | 两处自相矛盾时取更严格、更完整的一侧（七条），但那是 main 已有的口径，不是这一版改动；「五项」是旧计数。另：[gates](gates.md) §5 用例表列出的 `GT-G31-07` **全仓没有对应测试**（同一条 `needs-evidence` 留痕路径由 main 上既有的 `SIL-06-d2` 覆盖），属文档待补；不为此新写只为凑编号的重复用例，登记在此 | `git diff main -- packages/engine/gates/src/publish/g31-deliver.ts tests/unit/gates/g31.test.ts`（空）；`packages/sdk/cli/src/index.ts`的`args.allowUnverified` 分支；`tests/fixtures/faults/fx-no-observation/expectations.json`的`SIL-06-d2`；`tests/gates/cli-contract.test.ts`的`UT-CLI-07/07b` |
| E4 | §3.11的`UT-EV-03` 要求「`RunManifest.evidence` 的每项 `ref` 必须能在 `artifacts` 里解析到（file 存在或 pointer 可取值）」 | `evidence/index.json` 逐条记录 `kind`（file / pointer / spec / command）、`resolved`、`resolvedPath`；只有 file / pointer 参与「可回放」判定，`spec`（`gates-spec:4.1`）与 `command`（`git diff …`）不声称读过文件；干净样片的 `unresolved` 必须为空（`E2E-03` 断言），block 裁决指向缺失文件时记 `resolved:false` 但仍写入索引 | 判据字面把 block 裁决的证据也算进必解析项，而那些引用指向的正是「本来就不该存在的文件」（例如缺回归报告时的 `components/registry/regression-report.json`）——按字面实现会把「正确报错」判成「证据造假」 | `packages/sdk/api/src/evidence.ts`（`resolveFile` / `pointerValue` / `buildEvidenceIndex`）；`tests/unit/schema/evidence.test.ts`；`tests/e2e/deliver.test.ts` |
| E5 | 原 Phase E 交付物⑦ 要求「CI 全量流水线」 | 落地为 `src/tooling/scripts/ci-full.mjs`（`npm run ci:full`）：verify → build → test → test:gates → test:silent → test:e2e 顺序执行、失败即停；不新增 `.github/workflows/*` | 本仓无远端 CI 服务、无 runner，也没有既有 workflow 文件；写一份不会被执行的 YAML 只是不可验证的配置。流水线判据与本地脚本一致，接上 CI 只需调用同一个入口 | `src/tooling/scripts/ci-full.mjs`；`package.json#/scripts/ci:full`；本文件 §6.7 的补充段 |
| E6 | [gates](gates.md) §4 总表把 G28/G30 记为「未实现，文件不存在」 | 两门均已实现：`g28-chrome.ts`（Phase D）与 `g30-version.ts`（Phase E）；表格已同步 | 表格是当时的计划快照；Phase D/E 各自落地后按实际状态改写，判据文本未改 | `packages/engine/gates/src/publish/g28-chrome.ts`；`packages/engine/gates/src/publish/g30-version.ts`；本文件 [gates](gates.md) §4 的 G28/G30 行 |
| E7 | 原 Phase B 完成判据② 写「合法样例可交付（当前仍 exit 10：G28/G30 未实现）」 | G28/G30 实现后，合法样片的交付裁决由**相对本地 main 的 diff** 决定（不再由标签决定），分两种情形：在功能分支上且相对 main 触及 `packages/**` 时 G25⑥ 阻断 → exit 10；在 main 上（或分支未触及 `packages/**`）时 G25⑥ 合法通过 → exit 0。png-sequence 下另有 G31(5) 见 G17/G21 `not-implemented`。**两次返工**：先是「标签指向 HEAD → G25⑥ 空转 → mp4 链路变 exit 0/qualified」，修法是回退上一枚标签；随后用户裁决去掉标签机制，基准改为 main 的 HEAD，回退逻辑随之删除 | 结论必须是「片子合格 ≠ 可交付」：媒体八项与响度全 pass 只说明内容合格，交付另由 PUB 段裁决。E2E-02 用同一份基准自己算是否触及 `packages/**`，再按上述两种情形断言交付裁决——只写「必须不可交付」会在分支合进 main（diff 为空）后误报红，只写「必须可交付」则在功能分支上误报红 | `tests/e2e/mp4.test.ts`（E2E-02）；`tests/gates/cli-contract.test.ts`（UT-CLI-02）；`packages/sdk/api/src/git-baseline.ts`（`computeGitBaseline`） |
| E8 | §3.2 写「交付路径遇到 F2 即降 F1，除非调用者显式 `--allow-unverified`（进 `forcedGates[]`）」，但该开关此前只被解析、无效果 | `--allow-unverified` 现在注入一次 `G31`的forcedGate（reason 为 `--allow-unverified (delivery recorded as unverified)`，operator 取 `$USER`）；与 `--no-force` 同时出现按用法错误拒绝（20） | 开关存在却无效果是最坏的一类「静默通过」；判据未变（`needs-evidence` 仍不可标 qualified，`status` 变 `unverified`、退出码 12） | `packages/sdk/cli/src/index.ts`（`args.allowUnverified` 分支）；`packages/engine/gates/src/publish/g31-deliver.ts` 判据 (3)(5) |
| E9 | 原 Phase E 交付物② 只写「依赖回归报告模板与校验」，未定义报告形态 | 模板 `components/registry/regression-report.template.json`（占位符非法）；`regressionReportSchema` + `checkRegressionReportShape`；新增 `G27/PUB-REPORT-MALFORMED`（形态）与 `G27/PUB-REPORT-INCONSISTENT`（自称 pass 却有项 fail） | 「模板」与「校验」都要可执行，否则模板会被直接当报告提交；两条新判据是收紧（此前形态错误的报告只会命中「缺项」或「status 不是 pass」，空许可串还停在 ③ 的语义上） | `packages/engine/schema/src/publish.ts`（`regressionReportSchema` / `checkRegressionReportShape`）；`packages/engine/gates/src/publish/g27-deps.ts`；`tests/unit/gates/g27.test.ts`（`GT-G27-05..07` / `GR-G27-03`） |
| E10 | §2.5 注释写「`artifact.planDigest` 仍是整份 plan 的摘要（绑定落盘计划）」，实现里摘要在 `moduleDigest` 回填之前算出 | `sdk/compile.ts` 在回填循环之后重算 `artifact.planDigest`；`RunManifest`的plan 产物摘要因此与 `plan.json` 一致 | 这是实现缺陷而非口径分歧：不重算会让「留痕的 plan 摘要」与「落盘的 plan」对不上，交付包自洽核对直接失败（正是 `E2E-03` 发现的）。修复方向与文档注释一致 | `packages/sdk/api/src/compile.ts`（回填循环后重算）；`out/*/run-manifest.json#/artifacts[kind=plan]`；`tests/e2e/deliver.test.ts`的`digestsVerified` 断言 |
| E11 | 证据引用路径口径未成文：既有 evidence 字符串用 `out/<artifact>` 表示「本次 run 的产物目录」 | 解析口径写成三条 + 一条兼容规则：绝对路径 → 优先 `<outDir>/<ref>` → 其次 `<repo>/<ref>`；`out/` 前缀视为 outDir 别名（`out/plan.json` 等价于 `<outDir>/plan.json`）。另修 5 处明显错误的引用：G1 指向真实落盘的 `project.json`（新增输入副本）、G29的`components/**` 改为 `components`、`argv` 与 `runtime/src/argv.ts` 改为 `packages/engine/runtime/src/argv.ts`、G21 的 N/A 证据改为 `plan.json`、G28 的 NOT-TRIGGERED 证据改为 `packages/engine/runtime/src/chrome-lock.ts` | `--out` 可指向任意目录（例如 `out/e2e/deliver`），字面解析必然失败；这些字符串本身是对的（它们一直指 run 的产物），错的是解析器不知道 `out/` 是别名。修引用而不是放宽判据：干净样片的 `unresolved` 目标是 0 | `packages/sdk/api/src/evidence.ts`（`resolveFile` 注释与实现）；`packages/sdk/api/src/run.ts`（`project.json` 落盘）；`packages/engine/gates/src/pre/g01-schema.ts`、`pre/g11c-argv.ts`、`pre/g11a-env.ts`、`mid/g12-exit.ts`、`mid/g14-frames.ts`、`post/g21-audio.ts`、`publish/g28-chrome.ts`、`publish/g29-theme-audit.ts` |
| E12 | 文档未规定交付包的**可重复生成**（同一 outDir 再跑一次） | `deliver`的`writeJson` 在写入前对已存在目标先 `chmod 0644`，写完再按角色收紧（plan 副本 0444）；同一目录重复 `full` 仍产出同样的交付包 | `render-plan.json` 是只读副本，第二次运行若直接 `writeFileSync` 会 `EACCES`（`test:gates` 因此曾出现 exit 13）。交付包必须可重复生成，否则「留痕」会在第二次运行后变成不可信 | `packages/sdk/api/src/deliver.ts`（`writeJson` 注释与实现）；`tests/e2e/deliver.test.ts`的`E2E-03b` |
| E13 | [gates](gates.md) §5 G25⑥ 的取法写「基准取最新可用的数字基线标签」，并把「标签打在里程碑提交本身时 diff 恒 0」写成**适用边界** | **用户裁决推翻该口径**：开发阶段不是发布阶段，不再为每次提交创建版本基线标签，机制整体移除（标签已全部删除，仓库无远端、提交历史未动）。基准改为**本地 main 的 HEAD**：main 只在验收合并时前进，就是「上一个已验收状态」；`computeGitBaseline` 只做 `git diff --name-only <main HEAD>` ∪ `git ls-files --others --exclude-standard`，`resolveDiffBaseTag` 与数字标签解析/回退全部删除。G25⑥ 判据文本未改（仍是「触及 `packages/**`的diff 文件数为 0」），G25⑥ 与 G27① 仍共用同一份基准；main 不可用 → needs-evidence（fail-closed）；真正发布时才打标签，标签不参与判据 | 「适用边界」本身就是空转来源：实测 `baseline/0.1.7` 指向 HEAD 时 G25⑥ 对 `packages/**` 改动报 `PUB-OK`，mp4 链路错误变 exit 0 / qualified，E2E-02 由 10 变 0。用 main 当基准不需要额外状态、不需要每次提交创建对象，且分支上已提交的改动仍计入（`GT-G25-DIFF-04`），不会「提交一次就消音」 | `packages/sdk/api/src/git-baseline.ts`（`computeGitBaseline` / `resolveDiffBaseCommit`）；`packages/engine/gates/src/publish/g25-publish.ts`、`g27-deps.ts`（基准 ref 文案）；`tests/unit/sdk/git-baseline.test.ts`（`GT-G25-DIFF-04` / `GR-G25-DIFF-04`）；`tests/e2e/mp4.test.ts`（E2E-02）；`git diff --name-only main` |
| E14 | [gates](gates.md) §5 G30① 要求「破坏性变更（删字段/**改语义**/改枚举取值）必须升主版本」 | 快照只记录字段集合、枚举取值与顶层字段类型；「改语义」（同名字段含义变化，例如 `encodeSpec.colorMatrix` 的取值语义改掉但字段名与类型不变）在快照里完全不可见，G30 不报 | 这不是实现取舍，是机检的边界：语义变化没有可判据的观测面。文档不假装它能被机检——判据仍要求人升版本 + 写迁移说明（`PLAN_MIGRATIONS.breaking[]` / `note`），G30② 只能验「有没有登记」，不能验「登记得对不对」 | `packages/engine/schema/src/contracts.ts`（`diffContract` 只比 fields / enums / types）；`packages/engine/gates/src/publish/g30-version.ts`（判据①②） |
| E15 | [gates](gates.md) §5 G30① 隐含假设「改了契约却没升版本」会被冻结快照拦下 | 只要快照文件跟着代码一起改（**同一提交或分几次提交都一样**：改 `schema/src/*.ts` 与改 `packages/engine/schema/contracts/*.json`），比较结果就是「相等/只增」，G30① 不报任何问题 | 冻结快照把基线钉在仓库里，但快照随代码一起改就会消音——这是机检的天花板。当前防线只有两条：`G30/PUB-VERSION-BREAK`的remediation 文案（要求升主版本、换快照、写迁移说明），以及 code review。不引入「快照必须由工具生成 + CI 比对哈希」这类新机制：那会新增一条当时无法验证的约束 | `packages/engine/schema/contracts/*.json`；`packages/engine/gates/src/publish/g30-version.ts`（`CONTRACT-SNAPSHOT-MISSING` 只防删除、不防改写） |
| E16 | §1.2 目录树把 `components/{shared,atoms,assets}` 与 `components/hud` 画成目标形态 | 实际 `components/` 只有 `dataviz / effects / hud / layouts / segments / shots`：`shared/`、`atoms/`、`assets/` 不存在，共享代码目前没有独立目录 | 按实现为准：目录是增量长出来的，不预建空占位（空目录读起来像已覆盖）。§1.2 因此只作**设计期**目录树；目录级职责与改动落点改由 [code-map](code-map.md) 拥有，`npm run docs:check` 守「code-map 的包清单 ↔ 磁盘包目录」双向一致 | `ls components`；[code-map](code-map.md) §1–§2；`src/tooling/scripts/docs-check.mjs` |
| E17 | §1.2 目录树把 `md-lint-known-gaps.json` 注成「已知缺口登记（md:lint 的 knownGaps=1）」 | 该文件 `gaps` 为空数组，`npm run md:lint` 实际输出 `knownGaps=0` | 按实现这一侧：`knownGaps` 是**每次运行的结果**，不是配置值——豁免一条就变 1，修掉一条又回 0，把数字抄进目录树等于给一个每轮都变的量找第二个拥有者。判据未变（`src/tooling/scripts/md-table-lint.mjs` 仍按 `gaps` 登记豁免，新增错位照样失败），所以不是判据放松，只是注释不该带这个数 | `src/tooling/data/md-lint-known-gaps.json`（`"gaps": []`）；`npm run md:lint`的`knownGaps=0`；`src/tooling/scripts/md-table-lint.mjs` |
| E18 | §1.2 目录树曾列举「仓根有哪些文档」 | 文档已集中到 `doc/`，仓根只留 `AGENTS.md`，另有 `tests/fixtures/gates/*/README.md` 作夹具说明 | 按实现这一侧：文档清单是目录级事实，由 [AGENTS.md](../AGENTS.md) §1 入口表拥有，`npm run docs:check` 守「每份 `doc/*.md` 都在入口表 + 仓根无其它 `.md` + 范围外无游离 `.md`」。树里不再抄名单 | `ls *.md`；`ls doc`；`src/tooling/scripts/docs-check.mjs` |
| E19 | [design-3d-and-game](design-3d-and-game.md) 的「材质引用」一节要求「模型描述的材质只写 token，渲染期材质解析必须走受控入口」 | 模型描述与场景描述的 token 解析都由宿主的 `SCENE3D.bind(o.theme)` 提供：组件拿到的 `ctx.scene3d` 是**绑定到该实例 guard** 的 facade，构造期读 token 会经过 `ctx.theme` 的 Proxy（未声明 token 记为 `__renderSdk:theme-violation`）。`window.__renderSdkScene3d` 上仍保留一个读裸 token 表的默认解析器，但组件只拿得到 `ctx.scene3d` | P3 之前构造器直接读宿主闭包里的 `THEME`，越权读对 JSON 资产不可观测。绑定 guard 后这条通道被覆盖，模型描述/场景描述与组件源码走同一条登记——这是**收紧**（更多未声明 token 会被记录），不是放宽。场景描述的颜色位还会拒绝数值 token（`E_SCENE_TOKEN_TYPE`）：three 对 `Color('0.55')` 只打警告并继续画，等于「写错了也能出图」 | `packages/engine/compiler/src/host-template.ts`（`SCENE3D.bind(o.theme)`）；`packages/engine/scene3d/src/vendor-entry.ts`（`bind`）；`model-doc.ts` `buildMaterials`、`scene-doc.ts` `tokenColor`；实测：把 `sky.zenith` 改成未声明的 `post.grain.amount`，日志出现 `__renderSdk:theme-violation {"instance":"main","token":"post.grain.amount"}` |
| E20 | [design-3d-and-game](design-3d-and-game.md) 的「布尔运算与回退」一节只写「非流形输入或运算抛错 → 降级组合体」 | 闭合性预检只对**输入**成立（焊接后数边界边）。布尔库的输出是带 T 型接缝的非索引三角汤，同一个预检对它不成立，所以「布尔结果再当操作数」（嵌套布尔）会走降级而不是再次求值 | 这是观测到的事实：输出三角化后边被拆分，按几何焊接会出现 4 面共边。要支持嵌套布尔得先把输出重三角化成流形（或改判据为「库能算就算」），两者都不该在 P2 顺手改；当前行为是**显式降级**（`degraded[{node,reason}]` 进结果、进日志），不是静默替代 | `packages/engine/scene3d/src/model-doc.ts`（`isClosedManifold` / `buildCsg`）；`tests/unit/scene3d/model-doc.test.ts` 的 `GT-MODELDOC-03`（开放面必降级）与 `GR-MODELDOC-02` 的边界注释 |
| E21 | §2.4.2 的消费方表写「每个 manifest 字段至少有一个消费方」，读起来像「表里写的门禁规则都真实存在」 | 实测：85 条 G 前缀消费方里，46 条能落到实际发出的 `ruleId`（含同族前缀），39 条落不到；这 39 条去重成 **25 个判据名**（登记表实测：9 `missing` + 2 `alias` + 14 `aspect`），其中 9 个 `missing` 是**未实现的判据**（`G4/COMP-CHILDREN-COUNT`、`G4/TIMING`、`G4/TIMING-EASE`、`G3/THEME-OPTIONAL`、`G5/ASSET-REQUIRED`、`G14/FRM-DETERMINISM`、`G20/COL-RAMP`、`G20/COL-PALETTE`、`G23/ATTR-REMEDIATION`） | 硬收紧子判据会把真实条目一并误红（此前只校验门禁编号）。处理方式：能校验的先校验（子判据必须精确等于或同族前缀于实际发出的 ruleId），不能校验的逐条登记在 `UNRESOLVED_GATE_CRITERIA` 并标注 `alias` / `aspect` / `missing`；登记表由 `consumer-targets` 测试钉住（过期登记、孤儿登记、无理由登记都会失败）。**这不是放行**：新增字符串必须先登记，且 `missing` 条目就是这张表自己的欠账清单 | `packages/engine/registry/src/consumers.ts`（`UNRESOLVED_GATE_CRITERIA` / `criterionGapOf` / `checkConsumerTableIntegrity`）；`tests/unit/registry/consumers.test.ts` 的 `GT-G25-CONSUMER-TARGET-d/f/g` 与 `UT-G25-CONSUMER-GAPS` |
| E22 | 设计文档要求「凡引入新依赖的阶段都要先把回归报告模板与校验脚本落地，否则依赖变更本身就会被自己的门禁拦住」 | 本块新增 `three-bvh-csg` 与 `three-mesh-bvh`（`packages/engine/scene3d` 的布尔运算依赖），lockfile 因此变更；模板与形态校验此前已落地（`components/registry/regression-report.template.json` + `checkRegressionReportShape`）；`components/registry/regression-report.json` **本来就在 main 上且被 git 跟踪**，真实缺口是它没覆盖本次新增的两个包（`newDependencies` 只有 `three@0.187.0`） | 回归证据是实跑的：`npm test` 353/353、`npm run test:gates` 135/135、`npm run test:silent` 26 例 0 失败、`npm run test:e2e` 8/8（含 240 帧样片与交付包）。不提交报告的理由有两条且都可复核：本块不跑 PUB 审计；合并到 main 后基准 diff 归零，G27 的「lockfile 变更」不触发。另一条更值得记住的边界：G27 只校验报告**形态与 status**，不把 `newDependencies` 与 lockfile 做覆盖比对，所以一份「形态合法但漏记新依赖」的报告仍会通过——本行登记的就是这个缺口，补报告要按四项真跑一次并填真实结果。**在合并前从分支跑发布审计时 G27 会因 lockfile 变更阻断**（缺报告），那是判据的正确结论，不是待修缺陷 | `package.json` / `package-lock.json`（新增依赖）；`components/registry/regression-report.template.json`；`packages/engine/schema/src/publish.ts`（`checkRegressionReportShape`）；本次五套测试的真实输出 |
| E23 | [design-3d-and-game](design-3d-and-game.md) §9.2 要求组件入库带「跨主题跨题材契约测试」，[gates](gates.md) G25④ 要求每个被审计组件都有 contract test 报告 | `components/registry/contract-tests.json` 原有 10 条不含 `shot.modeldoc`，于是该组件真实出片时 G25 报 `PUB-CONTRACT-MISSING`（`needs-evidence`）、G31 随之 `DELIVER-NEEDS-EVIDENCE`。本块补 `tests/gates/phaseP2-contract.test.ts`：4 次真实运行（2 主题 × 2 题材；s1 取项目原样 48 帧、s2 换种子 6 帧），把实测 verdicts 写入报告并并入既有条目 | 报告必须是真实运行的产物，不能手写：该测试同时断言 G3/G18/G20/G29 不阻断、G5/G9 不阻断、帧数等于计划。**G31 在这条 png-sequence e2e 上仍判 block**：`G17/INT-NO-MEDIA` 与 `G21/AUD-NOT-APPLICABLE` 是 `not-implemented`，而 G31(5) 把 `not-implemented` 计入非 pass——这是 G31 的设计语义（没有媒体/音频证据不能标 qualified），不是契约缺口：同一判据在 `out/e2e/mp4/verdicts.json` 里是 `G31/DELIVER-OK=pass`。要让这条组件出「合格交付」，应把它放进媒体+音频的交付工程（P7/交付阶段），不是放宽 G31 | `tests/gates/phaseP2-contract.test.ts`；`components/registry/contract-tests.json`（`shot.modeldoc` 条目）；`out/e2e/model-doc/verdicts.json`（`needs-evidence` 已清零）；`out/e2e/mp4/verdicts.json`（G31 pass 对照） |
| E24 | §1.4–§1.6 的文件表把这些模块写成当前形态：`src/brand.ts`、`src/validate.ts`、`src/judge.ts`、`src/errors.ts`、`src/index-file.ts`、`src/runtime-loader.ts`、`src/draw-loop.ts`、`src/theme-inject.ts`、`src/css-scan.ts`、`src/det-scan.ts`、`src/adapters/index.ts`、`src/adapters/pixi.ts`、`src/primitives.ts` | 这些文件在盘上不存在（`ls packages/*/*/src` 逐项核对）：`artifactBrand` 在 `packages/engine/schema/src/artifact.ts`，`SdkError` 在 `packages/engine/schema/src/internal/errors.ts`，SDK 侧编排在 `packages/sdk/api/src/run.ts`，索引读写实现是 `packages/engine/registry/src/index-build.ts`；其余无同名模块 | 文件表是设计期清单，按实现为准、不预建空文件：功能已落在别处的按落点指路，确实未实现的标「未落地」。本轮只改文档，不补实现 | `ls packages/*/*/src`；`packages/sdk/api/src/index.ts`（导出表）；`packages/engine/registry/src/index-build.ts`；`packages/engine/schema/src/{artifact.ts,internal/errors.ts}` |
| E25 | §6.5 的正面向量约定（`tests/fixtures/gates/<gateId>/positive-*`）与 `tests/fixtures/pixels/*.png` 被写成既有事实；[gates](gates.md) §6 也按这套约定写 fixture 形状 | 盘上都没有：`find tests/fixtures -name 'positive-*'` 为空，无 `tests/fixtures/pixels/`；`UT-FIX-01` / `assertLiteralProduced` / `UT-FIX-03` / `UT-FIX-04` / `src/tooling/scripts/make-pixels.mjs` 全仓不存在。X 类否定的现状证据是内联常量（`packages/engine/gates/src/mid/g12-exit.ts` 的四个字符串）与真实样本（`tests/fixtures/gates/g17/must-pass/ok.json`、`tests/fixtures/gates/g24/live/clean.log`） | 不假装这些夹具与用例存在：表格里标「未落地」，并把这套约定留作目标形态。补它们需要真跑锁定工具版本并把产物入库，属 Phase A/B 的补齐项，不在本轮改文档时顺手造样例 | `find tests/fixtures -name 'positive-*'`（空）；`ls tests/fixtures`（无 pixels）；`grep -rn 'UT-FIX-01\|assertLiteralProduced' tests packages`（空）；`packages/engine/gates/src/mid/g12-exit.ts:158-161` |
| E26 | 设计 §5「场景」给的是能力与边界，未定实体来源的收窄、雾的承载、物理引擎与可选档的实现期次 | 实现：实体只接**模型描述名**（模型 JSON 由组件以字面量路径取）；雾颜色取 token、距离/密度取文档参数；只做渐变天空与单趟风格化水面（水面法线取波形的解析导数，不用随机噪声采样）；**不引入物理引擎**，碰撞体在文档声明并按模型包围盒校验（容差 35%），动态件规模预算随物理引擎一起留到 P6；天空球半径固定 55 且**跟随相机** | 前四条是把可选/后续项显式降级并写清缺哪块（物理引擎是 P6 前置；雾 token 与物理天空/反射档属契约或成本议题），判据未放宽。天空球一条是渲染事实：`camera.far` 由主题 token 给定（120），几何半径一旦超过「相机到 far 的距离」就会被裁掉，露出的 clearColor 看起来像「远处有一团黑山」——实测踩过，跟随相机是最小代价的正确做法 | `packages/engine/scene3d/src/scene-doc.ts`（`validateSceneDoc`/`build`/`buildSky`）；`components/shots/scene-gorge`、`components/shots/scene-dunes`；`tests/unit/scene3d/scene-doc.test.ts`（`UT-SCENE-01..09`）；`tests/gates/phaseP3-contract.test.ts`；216 帧 ×2 实跑 + 单帧 seek 与顺序帧逐位一致 |
| E27 | [design-3d-and-game](design-3d-and-game.md) §6.3 把物理写成 Rapier（WASM、版本锁定、单线程、固定步长），并把它列为 P6 的前置 | 实现用仓库内的固定步长求解器（`packages/engine/scene3d/src/game-doc.ts` 的 `bakeGame`）：dt = 1/fps、单线程、实体按 id 排序后构造、不读墙钟；形状是位置/朝向刚体 + 四角高度采样（与渲染共用同一份 `heights`）+ 车身弹簧阻尼 + 声明式碰撞体（box/sphere/capsule）的水平分离；对外只有烘焙表（`poseAt` / `cameraAt` / `hudAt` / `digest`） | 三条都可复核：① G27 只要 lockfile 变更就要求附 240 帧回归报告，而仓库仍没有产出该报告的脚本（[design-3d-and-game](design-3d-and-game.md) 的落地顺序里「加依赖会改锁文件」那一条），此时加依赖会被自己的门禁拦住；② Rapier 要进 vendor 单包（约 1–2 MB WASM）并锁定版本，而「单包 + 别名到全局 three」的注入链只对 JS 模块验证过；③ 求解器只出现在一个函数里，换 Rapier 不动调用方，也不动任何判据（烘焙摘要、乱序抽样、地形同源三条都由烘焙表表达）。**这是显式降级，不是「判据放宽」** | `packages/engine/scene3d/src/game-doc.ts`（`bakeGame` / `estimateTable`）；`packages/engine/scene3d/src/vendor-entry.ts`（`buildScene` 在拿到 `ctx.fps` 后烘焙）；`tests/unit/scene3d/game-doc.test.ts`（`UT-SCENE-10..23`）；`tests/gates/phaseP6-contract.test.ts`（`CT-MANIFEST-08/09/10`）；240 帧 ×2 实跑逐帧 sha256 全等 |
| E28 | [design-3d-and-game](design-3d-and-game.md) §8.1 把 pixi 通道写成「依赖、适配器、注入、原子、令牌一起进来」，并把选 7 而非 8 的理由指向本节 E28；本文件 §1.6 在 P4 之前一直把 `src/adapters/pixi.ts` 登记为「未落地」（E24） | P4 后两边都已自洽：`packages/engine/compiler/src/adapters/pixi.ts`（`pixiConfigFor` + 三段 vendor 文件名常量）与 `pixi-page.ts`（`installPixiRuntime`）在盘上；`vendor/pixi.min.js`、`vendor/pixi-filters.min.js`（只打 4 个选中滤镜）、`vendor/pixi-adapter.min.js` 由编译器注入；5 个原子与 `raster.*` 令牌见 `components/atoms/`。选 7 而不是 8 是实现事实：7.x 的滤镜类能通过 `pixi-core-shim.ts` 别名到全局 `PIXI`，8.x 把 `Application` 初始化改成异步 `init()`，与宿主「同步建画布 + 每帧手动渲染」的契约不合，且 `pixi-filters` 要跟着升主版本 | 这一条不放松任何判据，只登记「文档曾说的未落地」与「现在盘上有什么」；原先「零消费」的缺口（本文件 §5.2 未验证项④）随 P4 关闭。同批修掉一处语义缺陷：`ctx.fill` 原本写实例自己的整帧 div（`inset:0`、z-index 3），DOM 组件一 fill 就把 three／pixi 层整层遮住（`CT-RASTER-03` 的 `both.png` 与 `dom.png` 同哈希 `830682f6…`）；现改为写 z-index 0 的铺底容器，层序 1/2/3 与全部阈值未动，见 design-3d-and-game.md 的「与 three 画布的叠放」一节 | `tests/unit/compiler/pixi-adapter.test.ts`（UT-PIXI-01..06）；`tests/unit/compiler/pixi-wiring.test.ts`（UT-PIXI-07..09）；`tests/gates/phaseP4-contract.test.ts`（CT-RASTER-01..04）；`packages/engine/compiler/src/host-template.ts`（`#__backdrop` 与 `ctx.fill`） |
| E29 | 设计文档把原子落点写成「栅格原子 6 枚」，2D 图形与文字、相机与合成、音频、确定性基础四域没有对应项；[architecture](architecture.md) §2.6.4 把「项目级组件目录」写成**未通**、把「自定义原子/效果/渲染方式」写成**基本未通**；本文件 §1.6 的 `src/primitives.ts` 一直登记为**未落地**（E24） | 四域按 §3.5 落地为**原语**而非组件：`packages/engine/compiler/src/primitives/`（`draw.*`／`composite.*`／`audio.*`／`det.*` 四域内置符号；`PrimitiveRegistry` 校验名字、命名空间、kind 与重名；符号数只在 [design-3d-and-game](design-3d-and-game.md) §9.1 给），页面经 `vendor/primitives.min.js` + `ctx.prim`（mount 期为 `opts.prim`）暴露，Node 侧同源导出。项目级接入改成显式输入：`--components-dir`（`resolveComponentRoots`：5 个 `E_COMPONENT_ROOT_*` 与 `E_COMPONENT_ID_CONFLICT`）与 `--primitive`（`resolvePrimitiveModules`：4 个 `E_PRIM_MODULE_*`），自定义原语注册失败汇入 `__ready`。音频的 ffmpeg 落值在 `postprocess/src/mix.ts`，只在 `audio.length > 1` 时启用 | 三条都按既有裁决执行，不是新口径：[glossary](glossary.md) 的「原子」已写明「纯函数型的绘制原语不是树节点」，§3.5 已把四域判给原语、把音频判成「不做组件」。给原语发 manifest 会造出「能登记、不能编排」的第四种登记物，并与 G4 的可解析集合直接冲突。索引与计数因此不变：原语不进索引，索引条目与各口径构成只在 [design-3d-and-game](design-3d-and-game.md) §9.1 给，本轮不动那两个计数段落 | `packages/engine/compiler/src/primitives/`（含 `custom.ts`）、`packages/engine/registry/src/loader.ts`、`packages/engine/postprocess/src/mix.ts`、`packages/sdk/{api,cli}/src`；`tests/unit/compiler/primitives.test.ts`（UT-PRIM-01..07）、`tests/unit/compiler/primitives-wiring.test.ts`（UT-PRIM-WIRING-01..04）、`tests/unit/registry/component-roots.test.ts`（UT-REG-ROOT-01..05）、`tests/unit/postprocess/mix.test.ts`（UT-MIX-01..03）、`tests/gates/phaseP7-contract.test.ts`（CT-PRIM-01..03） |
| E30 | §3.13 的 `ShapeDoc` 只有 `parts[].{contour,tone,arcLength}` + `levels`；「单元聚合」与「局部前后」需要的 `unit` / `frontIn` 不在 schema 里 | `shapeSolve` 接受 `parts[].unit` 与 `parts[].frontIn`（`SolveShapePart`），`checkDoc` 仍只校验 schema 里的字段——这两项**不过预检**，也不会被 `define*Doc` 接受 | 单元聚合与局部前后是求解侧能力，先落求解器；把两个字段加进 schema 要走 D3/D4 的文档扩展与迁移，本批不改冻结契约（加字段 = 改契约 = 用户的裁决点） | `packages/engine/authoring/src/solve.ts`、`packages/engine/schema/src/docs/types.ts`、`UT-AUTHORING-C05`、`UT-AUTHORING-C06` |
| E31 | `manifest.assets[].kind` 是 13 值闭集（P1 扩到 `character`/`timeline`/`camera-plan`/`palette`）；本批新增的 `StageDoc`/`MotionDoc`/`AudioScoreDoc`/`PlayDoc` 四份文档的 `kind`（`stage`/`motion`/`audio-score`/`play`）**不在**这个闭集里 | 四份文档能被 `define*Doc` 校验、被 `checkDoc` 判、被对应求解器消费，但**不能**在 `manifest.assets[]` 里声明成资产 | **P5 终裁（2026-12-11）：不扩 `manifest.assets[].kind`，维持当前 13 值闭集。** 这四类是**作者文档**、不是必须登记成资产的资产；扩闭集要连带改 `contracts/manifest.json` 快照、`migrations.ts` 一跳与 G4 的「按 kind 记引入版本」分支，收益抵不过契约面扩大。作者文档继续经 `opts.authoring.documents` 输入，不占 `manifest.assets[]`、不进 registry 索引、不进 G5 哈希。 | `packages/engine/schema/src/manifest.ts`（`ASSET_KINDS`）、`packages/engine/schema/src/docs/{stage,motion,audio,play}.ts`、`CT-DOCFAMILY-04..07` |
| E32 | `doc.shake` 的确定性在第二批登记为「需要 seed 才确定性」（camera.rig 的 handheld 抖动） | 本批收口：`CameraDoc.shake` **必带 `seed`**（zod 必填），抖动量 = 两个不同频率的正弦叠加，由 `(frame, seed)` 决定，不用 `Math.random`；`solveCameraDoc` 的两次求值逐字段相等（`UT-AUTHORING-045`），换 seed 抖动就不同 | 这是补齐而不是降级：`camera.rig` 成员本身仍不变（它不出抖动），抖动只活在 `CameraDoc` 文档层；没有 seed 的 shake 被结构层拒（`E_CAMERA_PLAN_DOC_SHAPE`），不会被当成「无抖动」 | `packages/engine/schema/src/docs/camera.ts`、`packages/engine/authoring/src/motion/camera-doc.ts`、`UT-AUTHORING-045`、`CT-DOCFAMILY-03` |
| E33 | E30 里「`unit`/`frontIn` 要不要进文档契约」这一条 | 本批**不改**：`ShapeDoc` 仍是 `{parts[].{contour,tone,arcLength}, levels}`，`unit`/`frontIn` 仍只在 `SolveShapePart` 上；`defineShapeDoc` 与 `checkDoc` 都不认识它们 | 同一件事在 D3 已给出裁决口径：`ModelDoc` 扩字段是「需改造 7 之一」（计划点了名），`ShapeDoc` 的两个字段没被点名，加进去等于自行扩大契约面。要把它们纳入契约，走一次 `shape` 文档的 schema 迁移（同一次改动里改 `json-schema/docs/shape-doc.schema.json`、`defineShapeDoc`、`checkDoc`） | `packages/engine/authoring/src/solve.ts`（`SolveShapePart`）、`packages/engine/schema/src/docs/{types,schemas}.ts`、`UT-AUTHORING-C05`、`UT-AUTHORING-C06` |
| E34 | `ModelDoc` **没有 `kind` 字段**（它是 P2 就有的三维建模文档，形状是 `{units,materials,nodes}`），因此不进 `authoringDocSchema` 的判别联合，也不在 `AUTHORING_DOC_KINDS` 的 11 类里 | 预检入口是 `scene3d` 的 `validate`（`createModelDoc().validate`，页面 vendor 里也有一份）；错误码是 `E_MODEL_*`，不是 `E_DOC_*`。`checkDoc` 对 ModelDoc 返回 `E_DOC_SHAPE`（判别式缺 `kind`，实测值，不是 `E_DOC_KIND`——后者只在 kind 存在但不在闭集时出现） | 这是分工而不是遗漏：ModelDoc 的校验要节点参数封闭表、引用完整性与环检测，且 `build()` 需要 three；把它塞进 schema 侧等于在 schema 里复制一份 `NODE_PARAMS`。代价要写清：作者面对两套错误码（`E_MODEL_*` 与 `E_DOC_*`），且 ModelDoc 不走 `define*Doc` 的入口口径（11 个 = 既有 4 个 + P4 批三补的 5 个：`defineStageDoc`／`defineCameraPlanDoc`／`defineMotionDoc`／`defineAudioScoreDoc`／`definePlayDoc`，再加 D4 新增文档自带的 `defineCharacterDoc`／`defineTimelineDoc`）。同一分工下 `ModelDoc` 也**没有 `schemaVersion`**，其 `variants` 在类型与校验两侧都是可选（不按版本迁移、也不强制声明变体集）；V 集合只从带 `variants` 的文档收集，缺声明即不贡献条目，不会被补成空选择 | `packages/engine/scene3d/src/model-doc.ts`（`validateModelDoc`）、`packages/engine/schema/src/docs/types.ts`（`AUTHORING_DOC_KINDS`）、`UT-MODEL-10..13`、`CT-DOCFAMILY-08` |
| E35 | D5 的 L0 写成「mount 期一次」；本批在 `authoring/src/levels.ts` 只给了**声明**（`AUTHORING_BUDGETS.L0.timing = 'mount-once'` 与常量 `L0_ONCE`），**没有任何可执行校验**能证明「某个求解器只在 mount 期被调用过一次」 | 宿主不记录每个求解器的调用次数；但 `ctx.authoring` 只有 L1 的 `query`（`solve` 不进 ctx），所以 drawAt 期**拿不到** `solve`——这是结构性约束，不是计数判据。`L0_ONCE` 目前全仓无消费方（纯声明） | 结构性约束能拦住「在 drawAt 里调 solve」（拿不到就是拿不到），但拦不住「在 mount 里重复算两次」——后者白烧时间却不改画面，属性能问题而非承诺问题，因此本项只登记、不做判据。P5 已落地的 `describe` 从 catalog 提供静态能力说明，不暴露运行时求解调用计数；此观测缺口仍未验证，不自动构成当前待办 | `packages/engine/authoring/src/levels.ts`（`L0_ONCE` / `AUTHORING_BUDGETS.L0`）、`packages/engine/compiler/src/host-template.ts`（`AUTHORING_MOUNT` 与 `__fgAuthoringQuery`）、`UT-AUTHORING-046` |
| E36 | `ModelDoc.tool` 名单未闭合：原实现不拒绝名单外名称 | authoring vendor 从 `MEMBER_NAMES` 派生 `geo.*`/`form.*`/`path.*` 名单，由宿主注入 scene3d；`validate` / `build` 对名单外名称（未注入时名单为空）报 `E_MODEL_TOOL_UNKNOWN`。这是校验/构造期名单检查，不是求解期执行；`params` 仍透传 | 本批不新增反向依赖或工具执行分发契约：当前 ModelDoc 没有求解器调度入口，因此不把“名单校验”表述成“工具已求解”。未注入 `toolNames` 时从接受任意名称变为 fail-closed，用户可见兼容行为变化已记入 [release-notes](release-notes.md) | `packages/engine/authoring/src/vendor-entry.ts`、`packages/engine/compiler/src/host-template.ts`、`packages/engine/scene3d/src/{vendor-entry,model-doc}.ts`、`UT-AUTHORING-049`、`UT-MODEL-10` |
| E37 | D3/D4 要求「文档的变体选择结果进 fingerprint 的 V 集合」；实现里库入口已接（`run()` 的 `RunOptions.authoring.documents`），但**命令行没有对应参数** | 命令行路径（`framegantry render/full`）拿不到任何文档，因此 `fingerprint.variantSelections` 恒为 `{}`；该字段在 CLI 侧是**已接好但无生产者**。库调用方（`run()` / `buildFingerprint()`）能拿到真实值，已由 `CT-FPV-01..03` 与 `E2E-FPV-01` 钉住；此外 `run()` 会把 `kind=play` 文档与 `authoring.particleRequests` 按 `playDocId` 交给 `scene3d.compilePlayDocuments`，预算超限在输出目录创建与 Project 编译前拒绝，装配结果从 `RunOutcome.playBakes` 返回，PlayDoc schema 不扩字段 | P5 已完成且未增加 CLI 文档参数：文档要成为「有身份的输入」得先能经 `manifest.assets[]` 登记（E31 已裁本阶段不扩资产 kind），否则 `--doc` 只是把一个没人消费的路径写进 CLI 契约。此处记录现行 CLI 能力边界，不表示仍待 P5 实施；未来若增加 CLI 文档输入，需重新裁决资产身份与兼容影响 | `packages/sdk/cli/src/index.ts`（无 authoring 参数）、`packages/sdk/api/src/run.ts`（文档 → V 集合与 `playBakes`）、`packages/engine/scene3d/src/play-docs.ts`、`tests/e2e/fingerprint-variants-run.test.ts`、`tests/unit/sdk/play-bake.test.ts` |
| K-3 | §2.4.1 的字段表把 `inputs` 写成含 `unit`/`hint`、`capabilities` 写成 `requiresWebGL2`/`minChrome`/`maxInstancesPerProject`、`timing` 写成 `minFrames`/`maxFrames`/`loopAllowed`/`staticTailFrames`；另有 `children.allowedIds`/`minItems`/`maxItems`、`randomness.needsSeed`/`prng`/`seedScope`、`acceptance.expectedCuts`/`audioTargets`、`drawContract` 的「入口符号名 / `mount` 是否异步」——共七处 | `manifestSchema` 与 `ComponentManifest` 只有 `manifest.ts` 那一套：`inputs{name,type,required,maxLength?,maxItems?,range?,enum?}`、`capabilities{requiresWebGL,requiresThree,requiresPixi,perFrameRender}`、`children{allowedGranularity,min?,max?}`、`timing{durationFrames?,cutPointsDeclared[]?,ease[]?}`、`randomness{usesSeed,notes?}`、`acceptance{maxStillFrames?,blackFrameAllowed?,colorDeviation?,readyTimeoutMs?}`、`drawContract{perFrameRender,awaitReady,deterministic}` | **定「以代码（`manifest.ts`）为准」**：`spec:sync` 与 G30④ 只比**顶层**字段名，嵌套字段的偏差不会被机检发现——所以必须先人工把文档对齐到代码，再加 `layout`/`slots`，否则「加字段后 `spec:sync` 红」时无法判断是哪一侧错了。代价：文档里那批嵌套字段名从未被实现过，按文档写 manifest 的作者会被 schema 拒绝；这是文档错，不是代码缺口。判据未变（G4①/G25① 仍按 `MANIFEST_FIELDS` 核字段齐全） | `packages/engine/schema/src/manifest.ts` 的 `InputSpec`、`ChildrenSpec`、`TimingSpec`、`RandomnessSpec`、`AcceptanceSpec`、`Capabilities`、`DrawContract` 与 `manifestSchema`；本文件 §2.4.1 逐行对照；`npm run spec:sync` |
| K-2 | 设计稿「能力族 → 模块落点映射」的兼容性说明里写着「`det.*` 与 `audio.*` 的实现都要迁出 compiler」 | 代码现状：确定性函数实现位于 `packages/engine/det/`；compiler 的 `rng.ts`／`ease.ts` 转发文件已删除，内置清单由 compiler 直接引用 `det`；`audio.*` 仍在 `compiler/src/primitives/audio.ts` | 按 F0/F3 的落点执行：兼容性说明里「`audio.*` 也迁出」按笔误处理；`audio` 的 3 个成员（`beat-quantize`／`duck`／`align`）留在 compiler，不进 `det` 包 | `packages/engine/compiler/src/primitives/builtin.ts`（唯一清单）、`packages/engine/compiler/src/primitives/audio.ts`、`packages/engine/det/src/index.ts`；设计稿「能力族 → 模块落点映射」的 F0/F3 两行 |

**未验证项（是缺口，不是差异）**：Phase D 留下的三条缺口都不在 Phase E 的交付物清单里（原 Phase E 的七项交付物里没有 GPU 成本、C3 对照报告、贴图/骨骼/KTX2/Draco），因此维持 §5.1 末段的登记，不在本阶段顺手扩范围：① GPU 路径的 3D 成本未测（CLI 仍拒绝 `--backend chrome-gpu`，本机无独显）；② `--workers 4` + `--allow-env-drift`的C3 对照报告未产出（G22 退役后链路里没有对应脚本）；③ 贴图／骨骼／动画／KTX2／Draco 未验证（3D 组件用程序化几何、无资产）；④ pixi 通道**已接通，不再是零消费**（P4，§5.2 E28）：适配器 `packages/engine/compiler/src/adapters/pixi.ts`（`pixiConfigFor`）与 `pixi-page.ts`（`installPixiRuntime`）、三段 vendor 注入（`pixi.min.js`／`pixi-filters.min.js`／`pixi-adapter.min.js`）、P4 的 5 个栅格原子（`components/atoms/{halftone,pixelate,dither,rgbSplit,crt}`）与 P5 批次三补的 `atom.grain-scan` 与 `raster.*` 令牌都在盘上，`pixi.js@7.4.3` + `pixi-filters@5.3.0` 已精确锁进 lockfile；仓库 52 个组件里 6 个 `modality=pixi`（32 dom + 14 three + 6 pixi），`G27④` 的 `requiresPixi` 分支因此有真实用例（`tests/gates/phaseP4-contract.test.ts` 的 CT-RASTER-01..04）。仍未验证的是**第二个 WebGL 上下文成本**（栅格层与三维层同页的单帧耗时，见 design-3d-and-game.md 的「未验证项」一节），不是通道本身。

**复跑命令（Phase E 证据）**：

```bash
# 交付包 + 证据索引 + G30 全链路（24 帧 2D，约 4s）
NODE_ENV=test node --experimental-strip-types tests/e2e/deliver.test.ts
NODE_ENV=test node --experimental-strip-types packages/sdk/cli/src/index.ts full \
  --project tests/fixtures/projects/valid-open.json --out out/phaseE/deliver --json
# 契约快照 / 迁移 / 文档漂移（纯函数，无 Chrome）
node --test --experimental-strip-types tests/unit/schema/contracts.test.ts tests/unit/schema/contract-sync.test.ts
# CI 全量流水线（等价入口）
npm run ci:full
```

---
## 6. 测试策略（为 /tdd 准备）

### 6.1 五层

| 层 | 目的 | 是否起浏览器 | 是否起 ffmpeg | 典型时长 |
|---|---|---|---|---|
| L1 单元 | 纯函数正确性（schema、消息格式、种子派生、帧差、主题求值、指纹比较） | 否 | 否 | `< 5s` |
| L2 契约 | 组件 manifest 契约、跨主题/跨题材、API 形状（brand、五动词） | 否（`declareOnly`） | 否 | `< 15s` |
| L3 门禁 | 在役 26 道门的必失败/必通过两侧 + 六类静默失败矩阵 | **是** | 部分（G17/G21） | `3–12 min`（无 3D，3 shard，见 §6.7） |
| L4 端到端 | 声明式 project → 编译 → 渲染 → 后处理 → 校验 → 交付 | **是** | **是** | `1–3 min`（2D）、`5–10 min`（3D） |
| L5 回归基线 | C1 逐位复渲、C3 对照报告、fingerprint 稳定 | **否（G22 已退役）** | 否 | 不再有 2× 成本 |

各层的执行入口与脚本清单只在 [AGENTS.md](../AGENTS.md) §3 维护，本表不复述。

**分层原则**：能用 L1 证明的不用 L3；L3 只证明「门禁会拦」，不证明「画面好看」。**任何一层都不允许用「跳过」当通过**——跳过必须产出 `status:'not-implemented'`的verdict 并进报告（架构 §6.1）。

**P1 收口后的入口变化（2026-12-09）**：默认 `npm test` 显式带上 `tests/e2e/asset3d.test.ts`（`E2E-3D-01`）——三维资产链路进默认套件，代价是默认套件需要真 Chrome；`npm run verify` 末尾追加 `npm run blender:verify`，跑的是 Blender 管线的**可移植层**（只读已提交产物的 sha256/字节数/GLB 结构，不需要 Blender，也不改变任何门禁判据）。完整管线自检（二进制、版本三元组、导出算子、最小场景导出、异常非零退出）挂在显式入口 `npm run blender:verify:full`，**不进默认流水线**：没有 Blender 的机器不该因此全红（CI 分层理由见 [design-3d-and-game](design-3d-and-game.md) 的 Blender 管线一节）。

### 6.2 目录与命名

```
tests/
  unit/<pkg>/<module>.test.ts           # UT-<PKG>-<n>
  contract/components/<id>.test.ts      # CT-MANIFEST-<n>
  contract/theme/<id>.test.ts           # CT-THEME-<n>
  contract/api/<verb>.test.ts           # CT-API-<n>
  gates/<gateId>.test.ts                # GT-<GATE>-<n> / GR-<GATE>-<n>
  gates/silent/<n>-<name>.test.ts       # SIL-0n-<letter>
  e2e/<entry>.test.ts                   # E2E-<n>
  # regression/<mode>.test.ts 为计划文件，**目录不存在**（见 §1.11）
```

| 命名规则 | 内容 |
|---|---|
| 用例 id 写在测试名首 | `test('GT-G06-01 缺组合根 → G6-a block', ...)` |
| 一个 id 一个断言主题 | 同一 id 下的多条 `expect` 必须属同一判据；跨判据拆 id |
| fixture 用相对路径 | 从 `tests/` 指向 `tests/fixtures/`，禁止绝对路径（否则 CI 迁移即碎） |
| 快照只用于消息与 JSON | 像素不进 git（用 8x8/16x16的`tests/fixtures/pixels`） |

### 6.3 必须在真实 Chrome + 真实 HyperFrames 下跑的用例

**判据**：只要结论依赖「宿主行为」或「浏览器像素」，就必须真跑。列表是封闭的。

| 门禁 | 为什么必须真跑 | 覆盖用例 |
|---|---|---|
| G6 | 结构标记的后果（少帧、错帧）只在真实宿主上出现 | `GT-G06-01..07`、`SIL-02/03` |
| G7 | lint 的 error 分类与版本强相关 | `GT-G07-01..03`、`SIL-04` |
| G8 | `fonts.ready`/`__ready` 的行为是浏览器实现 | `GT-G08-01..05` |
| G11a/G11b/G11c | 参数是否被宿主接受、后端是否生效只能实测 | `GT-G11-01..09`、`GR-G11-02/03` |
| G12 | 日志措辞由宿主决定（X 类） | `GT-G12-01..05`、`GR-G12-01` |
| G14 | 帧数与命名由捕获路径决定 | `GT-G14-01..05` |
| G15 | mtime 间隔由真实写入决定 | `GT-G15-01..03` |
| G17/G21 | ffprobe/ffmpeg 的真实输出 | `GT-G17-*`、`GT-G21-*` |
| G18/G19/G20/G22 | 判据的输入是真实像素 | `GT-G18-*`…`GT-G22-*`、`SIL-01` |
| G24 | 服务器访问日志是权威来源 | `GT-G24-01..04` |
| G28 | 候选版本探针 | `GT-G28-01..03` |
| **G3b** | 越权读计数只能渲中采集，静态扫不出来 | `GT-G03-08` |
| **G10** | `statfs` 可用空间与首帧实测大小都是本机事实 | `GT-G10-01..05` |
| **G23** | 归因读的是 L7 真实 `report.rules[]`，mock 后等于自证 | `GT-G23-01..03` |
| **G29** | `ctx.raw` 是运行期计数，静态不能替代 | `GT-G29-02` |

**不允许「用假 Chrome 代替」的用例**：以上任何一条都不得用 mock的`RenderEnv` 或 mock的`FrameSet` 充当验收；mock 只能用于**单元层**证明解析逻辑。

### 6.4 可 mock 的清单与 mock 覆盖范围

| 可 mock 的对象 | 允许用在 | 覆盖范围（mock 必须复现什么） | 禁止用在 |
|---|---|---|---|
| `ProcessRunner`（ffmpeg/ffprobe） | L1/L2；G17/G21 的**解析**单测 | 复现真实输出格式（用 `tests/fixtures/gates/g17/must-pass/ok.json` 抓的真实 JSON） | 门禁验收（`GT-G17-*` 必须真跑） |
| `spawnHyperframes` | `compiler` 相关单测（证明 argv 正确） | 返回可控 exit/log；不伪造帧文件 | G12/G14/G15 验收 |
| `fs`（stat/readdir） | G10/G15 的边界单测（粗粒度 mtime、磁盘不足） | 复现 `granularityNs`、可用空间、缺号 | `SIL-03`（必须真 mtime） |
| `Chrome launcher` | G11a（纯配置判定） | 复现路径变量优先级 | G11b（必须真探针） |
| 时钟 | G15 的 mtime 场景（`--fake-clock`） | 复现 `stallGapMs` 间隔 | 其余全禁 |
| lint 工具 | `SIL-04-c` 专用（`--stub-lint-clean`） | 返回 0 error，证明 G6-e 独立 | 其他用例 |

**三条禁止**（每条都对应一次评审中发现的失败）：

| 禁止 | 理由 | 违反后果 |
|---|---|---|
| mock 门禁本身 | 架构 §6.7：fixture 必须真的经过待验行为 | 门禁写成「什么都拦」也能全绿 |
| mock 像素 | G18–G22 的判据是像素，mock 后无法证明真实帧上有效（架构 §7.3 的「自动切点未标定」） | 色差/切点在真实帧上误报不会被发现 |
| mock fingerprint | G22 的全部意义是比较真实环境读数 | 会复现「指纹相同、实际参数不同」（架构 §5.4） |

### 6.5 fixture 约定

| 目录 | 用途 | 约定 |
|---|---|---|
| `tests/fixtures/gates/<gateId>/must-fail/` | 该门必须失败 | 至少 1 个；文件名以 `ruleId` 末段命名，如 `HOST-ROOT-COUNT/` |
| `tests/fixtures/gates/<gateId>/must-pass/` | 同类合法输入必须通过 | 至少 1 个；覆盖「豁免通道合法值」 |
| `tests/fixtures/gates/<gateId>/positive-*` | X 类否定断言的正向证明 | **未落地**（§5.2 E25）：当前盘上没有该目录约定；必须含工具版本与产出该字符串的最小命令 |
| `tests/fixtures/faults/fx-*` | 六类静默失败（SIL-01..06） | 每个含 `expectations.json`（期望矩阵，含「预期通过」格） |
| `tests/fixtures/plans/*.json` | 冻结 plan 样本 | 用于 G30 兼容与 G4 重算；不含时间戳 |
| `tests/fixtures/pixels/*.png` | 8x8 / 16x16 golden | **未落地**（§5.2 E25）：`tests/fixtures/pixels/` 当前不存在，也没有 `src/tooling/scripts/make-pixels.mjs` |
| `tests/fixtures/browser/<harness>/index.html` | 页面级 harness | 探针专用；每个 harness 只验证一个就绪信号（当前只有 `smoke2/`，HTML 在 harness 子目录里） |

**X 类正向 fixture 的具体形态**（架构 §3.3 的 X 类（外部工具产物）的可执行形式）：

```json
// 设计期形态（未落地，见 §5.2 E25）：tests/fixtures/gates/g12/positive-log.json
{
  "tool": "hyperframes",
  "version": "<lockfile>",
  "capturedAt": "",
  "command": "npx hyperframes render --composition fx-no-root.html --format png-sequence --output out/g12 --fps 24 --workers 1 --strict --no-best-effort",
  "strings": {
    "sub_timeline_readiness_timeout": "Error: sub_timeline_readiness_timeout after 45000ms",
    "No composition found": "No composition found in out/g12",
    "Failed to load": "Failed to load resource: net::ERR_FILE_NOT_FOUND",
    "falling back to screenshot mode": "[capture] falling back to screenshot mode"
  }
}
```

| 断言 | 实现 | 用例 |
|---|---|---|
| 每个被 G12 判为「不得出现」的字符串，都必须在此文件的 `strings` 里有一条真实捕获 | `UT-FIX-01` | 缺失即失败 |
| 升级宿主版本后此文件必须重跑（`capturedAt` 与新版本号不匹配时 G27 报缺项） | `GT-G27-04` | 防止「宿主改措辞 → 门禁静默变 no-op」 |

### 6.6 回归基线与 C1 口径

| 项 | 内容 |
|---|---|
| 默认路径 | **只渲一次**（`reproStrategy='none'`，G22 已退役）；指纹照常产出用于留痕 |
| `--register-baseline <id>` | 把本次产物登记为 `baseline/<id>/{fingerprint.json, frame-file-hashes.ndjson, meta.json}`；**只在 C1 条件下允许**（两跑指纹相等），否则 exit 11。G22 退役后仅作留痕能力 |
| baseline 的资格 | 四条件必须与本次相同（`compareFingerprints === 'C1'`），否则 `REP-BASELINE-INVALID` |
| CI 里的 machineId | 容器 hostname 每次不同 → `machineId` 不同 → 只能落 C3。**要跑 C1，必须固定 hostname 并把字体集打进镜像**（架构 §5.4 后果 1）。本文要求 CI 显式传 `--fixed-hostname`（已登记进 §3.1 参数表；引用了一个契约里不存在的开关），并在 `run-manifest.json`的`envNotes.ciMachineIdSource = 'ci-image'` 留痕（见本文 §3.11） |
| 阈值的稳定性 | baseline的`fingerprint.thresholds` 必须与本次比较的基线相等，否则不算同一比较 |
| 基线腐化 | 失效**只由比较字段变化**触发（`moduleDigest`/`registryDigest`/工具版本/`chromeFlagsBackend`/`fontDigest` 任一变化），并提示重登记（`UT-EV-04`）。删掉「超过 30 天自动失效」：可复现是**环境同一性**，不是新鲜度；按日历失效会让一份仍然合规的 baseline 无故作废，与 §2.5 的 C1 定义冲突 |
| 基线存放 | `tests/fixtures/baseline/<id>/{fingerprint.json, frame-file-hashes.ndjson, frame-pixel-hashes.ndjson}`；不含像素（像素由镜像重渲得到）。拆两份：`frameFileSha256` 供 G22/C1，`framePixelSha256` 供 G18（见 §2.3.3） |

### 6.7 CI 分层与时长预算

| 任务 | 触发 | 内容 | 预算 |
|---|---|---|---|
| `ci:fast` | 每次 push | L1 + L2 + `depcruise` + `spec-sync` + `md-table-lint` | `< 90s` |
| `ci:gates` | 每次 push | L3（无 3D），含六类静默失败 | `< 12 min`，**3 个并行 shard**（§6.3 列了 19 道必须真 Chrome 的门，两侧即 ~38 个 fixture；按 240 帧 2D 单次 30.2–30.4s 计，串行 ≥ 15 min。缩短只能靠并行，不得靠删 fixture） |
| `ci:e2e` | 每次 push | L4（2D + Pixi 各一条） | `< 5 min` |
| `ci:regression` | nightly | L5（含 3D 240 帧自比对） | `< 20 min` |
| `ci:3d-smoke` | 每次 push | 3D 24 帧 + G11b WebGL 分支 | `< 2 min` |

**Phase E 落地**：本仓没有远端 CI 服务，也没有既有 workflow；上表五行是**预算与分层口径**，不是可执行配置。可执行入口是 `npm run ci:full`（`src/tooling/scripts/ci-full.mjs`）：verify → build → test → test:gates → test:silent → test:e2e 顺序执行、失败即停并打印逐步耗时，等于把「每次 push」的三档合成一条本地流水线。nightly 的 3D 项不进 `ci:full`（会撞上表的预算），仍按上面的口径单独跑。单个环节可用 `node src/tooling/scripts/ci-full.mjs --only <step>` 只跑一步（未知步骤名按用法错误拒绝，不静默跳过）。

**3D 成本对排期的约束**（〔实测〕本机读数）：

| 场景 | 单次 | 自比对（2×） | 放进 CI 的方式 |
|---|---|---|---|
| 3D 240 帧软件光栅 | 1:42–2:07 | 3:24–4:14 | nightly only |
| 3D 240 帧 GPU | 35.4s | 1:11 | 可选 nightly（GPU 环境不稳定，不作承诺） |
| 3D 单帧 seek | 6.33s | — | 用于 G14 抽样重放，需单独预算（5 帧 ≈ 32s） |
| 2D 240 帧 | 30.2–30.4s | 1:01 | 每次 push 可接受 |
| PNG 序列 4 worker（对照） | 9.42s | — | 只作 C3 报告，不进判定 |

**因此**：Phase A/B/C 的门禁测试可在每次 push 全跑；Phase D 的 G22 只能 nightly；任何把 3D 自比对塞进 push 流水线的做法会让单次 CI 超过 4 分钟基线，必须显式申请预算。

**门禁侧的真渲染成本（2026-12-09 实测）**：新增的两组契约矩阵是 `test:gates` 的成本大头——`phaseP5`（8 组件 × 2 主题 × 2 题材 = 32 次真渲染）与 `phaseP5b`（21 组件 × 2 × 2 = 84 次）。把整组包进一个开并发的父用例、子用例走异步有界池之后，同一台机器、同一份判据与断言：`phaseP5` **91.7s → 43.2s**（36/36 通过）、`phaseP5b` **274.5s → 137.3s**（86/86 通过），两组合计省 ≈ 3.1 分钟。池上限仍是固定 4 槽位，没有放宽并发纪律；省掉的是「文件内串行等」的空转，不是判据。整套 `test:gates` 的端到端读数由合并后的唯一一次全量运行复测（[gates](gates.md) §8 记口径与分工）。

### 6.8 覆盖率与验收映射

| 要求 | 判据 | 检查方式 |
|---|---|---|
| 每一道在役门禁都有两侧 fixture | `tests/fixtures/gates/*/must-fail` 与 `must-pass` 非空 | `UT-FIX-02` |
| 每道门有测试编号 | 本文件 [gates](gates.md) §5 每卡都有 `GT-`/`GR-` | **`src/tooling/scripts/doc-coverage.mjs` 不存在**（计划中未实现）；当前靠 `tests/gates/two-sided.test.ts`的`UT-FIX-06` 机械核对「已实现门必须有两侧夹具」 |
| 六类静默失败有期望矩阵 | `expectations.json` 含 pass 格 | `UT-FIX-03` |
| 契约字段有消费方 | §2.4.1 字段表与 §2.4.2 消费方表都与实现一致 | `UT-SCHEMA-10` |
| 行覆盖率 | `packages/engine/{schema,registry,compiler,gates,validator}` 与 `packages/sdk/api` `>= 85%`；`packages/engine/{runtime,postprocess}` `>= 70%`（外部工具路径难覆盖） | `npm run coverage` |
| 门禁分支覆盖 | 每道门的 `block` 与 `pass` 分支都必须被走到 | 由 fixture 两侧保证 |

### 6.9 逐格复刻类任务的比对口径与度量

以参考图逐格复刻为目标时（[requirements](requirements.md) §7 最后一条），先固定三个定义，再谈数字。**这三件事不写死，读数就不可比**——这是验证过程中真实踩过的坑，不是理论风险。

| 项 | 必须写死的内容 | 为什么 |
|---|---|---|
| 取样点 | 格图按「每格 1 像素 = 格中心」取样；成品图按「格中心」取样。两个都跑时必须由同一个脚本同时打印 | 格内渐变会让格中心色与格平均色不同，分开跑就会各说各话 |
| 有墨判定 | 按**归属表**（`ownerMap`，谁在真正落色的那一行写的），不按「与底色的颜色距离」 | 底色阈值是经验值，换一个底色就要重调；归属表与成像同源，不存在第二份判定 |
| 色差 | **三通道最大差**为主、三通道均值为辅；容差固定 ≤ 8 | 只报一种会与外部读数对不上，且「平均差」会把单通道大偏差摊平 |

**历史教训（同一轮、同一张图，两套口径差出一倍）**：任务侧量到容差 ≤8 共 57 格、平均 Δ 76.0；核对侧量到 127 格、59.7。分两步查清：① 有墨判定不同（归属表 vs 底色距离）让参与比较的**成员**不同；② 色差定义不同（最大差 vs 均值）让同一批格的**读数**不同。修掉脚本越界、把有墨判定统一到归属表之后，两套成员完全一致（1979 共同 / 112 只引擎 / 198 只答案），剩下的差只在 Δ 定义（最大差 78.5 vs 均值 60.4），不再有「差一倍」。**结论：口径差异不能靠事后解释，只能靠统一脚本同时打印两个取样点。**

四条判断规则，都是验证里用血的代价换来的：

1. **每条判据配「改坏即红」**。没有反向用例的判据不算判据。例：整图颜色种数 ≥ 200 的判据，必须有一条「把色带压成单色标后 < 200」的反向用例；只判正向会写成「什么都通过」。
2. **互斥如实留红，不改判据凑绿**。颜色丰富度与「收窄色带换色差」会互斥：把头发色带收窄到答案亮度带，平均 Δ 降了，但头发内色相跨度从 25.6° 掉到 3.2°，判据转红。处理是保留红判据、把代价写进报告，而不是调低阈值（实测 `99cbbef`）。
3. **三层验收**：查工序（每一步与闭式解对账：成形 Σcoverage = πr²、上色逐格档位 = `round(gradient)`、点阵化 Σcoverage = πr²）/ 查身份（不对称结构落在声明侧；删一条声明只影响该件；挪一条声明只影响目标件）/ 查结果（原尺寸下眼鼻口能否点出、与参考图并排看差多少）。只做「查结果」会分不清是求解错了还是声明写错了。
4. **主指标连续一轮无可测量进步就停手查根因**。停手后只写诊断脚本，不改引擎、不改声明、不出成品图；诊断要回答「上限在哪、根因是哪一条」，而不是再试一个改法。这条是过程约束，比任何单条判据都重要：它会强制把「缺能力」与「声明没写准」分开。

**可达上限（实测，验证分支 `feat/demo-authoring-toolchain`）**：

| 维度 | 上限 | 当前声明 | 证据 |
|---|---|---|---|
| 轮廓重合 IoU | **0.958**（约 316 个顶点描准边界；79 个顶点 0.933） | 0.865（多 112 格、少 198 格） | `dot-diag-ceiling.mjs` 问题②（提交 `42c91ea`）。**这个数只在控制台输出里，没有落盘，本次整合也没有复跑** |
| 完全相同的格 | **0** | 0 | `out/demo/diag/ceiling.json` 的 `exact: 0` |
| 色差（三通道最大差） | **9–28**（3×3 局部均值，逐区域；多数区域 9–20）；答案自身 Top16 色 8–20 | 平均 78.5 | `out/demo/diag/position.json`（各区域 `l3` / `t16` 段） |
| 容差 ≤8 的格占比 | **31–62%**（3×3 局部均值）；答案自身 Top16 色 34–71% | 63/1979 = 3.2% | `position.json` 的 `near` 与 `n` 字段 |
| 位置能解释的颜色方差 | **8–65%**（hair.back 17.8% 最低、body 65.0% 最高） | — | `position.json` 的 `varShare` |

**两个数不可相减**：表里的「当前 78.5」是「引擎当前声明 vs 答案」，「上限 9–20」是「答案 vs 答案自己的位置模型」，两者不是同一条比较的两端。当前误差里还混着形状错位（310 格、占答案 15.7%），所以「78.5 − 20」不等于「声明层还能省下多少」。

**为什么这是上限而不是当前水平**：轮廓那一行用的是「答案自己的掩码边界」直接做多边形，引擎的栅格化与贴格只负责把多边形落到格上；颜色那一行用的是答案自己的颜色按位置做最好一族的拟合，已经给足自由度。两者都绕过了「作者声明写得准不准」，所以它们量的是**表达方式的天花板**。天花板之上的剩余误差来自答案的点阵反渲染本身（4× 渲染 + LANCZOS 缩小留下的每格局部量），不在位置函数里。

**建议的指标写法**（一次报告固定四项，附口径）：

```
覆盖 IoU=0.865（共同 1979，只引擎 112，只答案 198；取样点①/② 同值）
完全相同 0 / 容差≤8 63 / 1979
平均色差 78.5（三通道最大差；三通道均值口径另列）
整图颜色种数 289（示例；口径：64×64 格图每格取 1 像素 = 格中心）
```

三条纪律：① 主指标报**格数与定义域**（如 63/1979），不报「提升百分比」；② 只能与同口径基线比，口径变了要同时写新旧值与理由；③ 「逐格完全一致」不作合格线，只作上限对照——报告里固定写「上限 0.958 / Δ 9–28 / 完全一致 0」，避免把「比上一版好」读成「快到了」。

**证据与状态**：唯一比对脚本是 `src/tooling/demo/dot-report.mjs`（同时打印两个取样点）；诊断脚本是 `dot-diag-ceiling.mjs` 与 `dot-diag-position.mjs`；中间数据落 `out/demo/diag/*.json`（运行期产物，不入库）。三者都在验证分支上，**不进 main、不进 CI**；并入时按 §6.1 落成 `UT-`/`CT-` 用例，并把脚本里的阈值搬进判据文件。

---

## 7. 未决项处理（待裁决项与未闭合项）

**本节的全部条目都是〔建议默认〕，不是硬约束。** 实现按建议默认推进，用户裁决后按「替换点」单点改。任何一条被写成「必须」都会违反「架构不代决」这条原则。

### 7.1 待裁决项（D1–D8；D8 已关闭）

#### D1 无 3D 降级档：显式模式还是自动回退

| 项 | 内容 |
|---|---|
| 建议默认 | **显式模式**（`renderMode` 取 `standard` 或 `no-3d`，不自动回退）——与架构 §4.2 一致 |
| 理由 | 自动回退会让「3D 组件渲染不了」变成「静默少了 3D 部分且 exit 0」，与架构 §4.4 的四类静默失败同类 |
| 影响面 | `sdk/render.ts` 一个分支；G4 `COMP-MODE` 一条判据；G11b的`ENV-WEBGL-FAIL` 从 `RefuseError` 改为「自动改模式 + warn」 |
| 若裁「自动回退」 | 必须同时给 `fallbackLog[]` 进 fingerprint，且 `status` 强制 `unverified`（否则回退无声） |
| 阻塞 | 不阻塞 A–E；只影响 `no-3d` 路径的行为 |
| 替换点 | `packages/sdk/api/src/render.ts`的`resolveModeOnEnvFailure()` |

#### D2 Node Skia 是否进 v1

| 项 | 内容 |
|---|---|
| 建议默认 | **不进 v1**，只留 `RenderBackend` 空实现（`id: node-skia` → `RefuseError('BACKEND-NOT-IN-V1')`） |
| 影响面 | 若进：需要第二套字体/颜色管理/组件实现（双栈），Phase D 范围显著扩大，且 3D 仍不可用 |
| 阻塞 | 不阻塞任何阶段 |
| 替换点 | `packages/engine/runtime/src/backends.ts`（`RenderBackend` 与 node-skia 拒绝分支在同一文件） |

#### D3 五项阈值的正式值（含色差与 LUFS/TP）

| 项 | 内容 |
|---|---|
| 建议默认 | 死帧：组件 `maxStillFrames`，未声明取项目默认 0；黑场：未声明纯黑超过 1 帧阻断，亮度阈值 8/255；切点容差：0 帧；**色差：仅 `solid` 区启用 `maxDelta=6`（`maxChannelDelta`，0–255 整数）、space=sRGB、metric=maxChannelDelta，其余 `kind` 与 LUFS/TP 保持 `needs-threshold`** |
| 影响面 | G18/G19 可立即执行；G20 只有 `solid`、`effect`、`notJudged` 可用；G21 永远 `needs-threshold` |
| **强制保留的状态** | 色差（`ramp`/`palette`/`effect` 三类）与 LUFS/TP **必须保留 `needs-threshold`**，不得因为「给了一个默认」就判 pass（阈值口径见 §2.5） |
| **D3 的边界** | §2.5 是阈值全量表（字段以 `threshold-defaults.ts` 为准）。真正属于「需求侧正式值」的是**五项**：死帧、黑场、色差、切点容差、LUFS/TP。其余是实现期常量，可在本文内定，不升格为待裁决项——但必须都在表内，替换点仍是 `thresholds-policy.ts` |
| 阻塞 | 不阻塞；只让 G20/G21 走 F2 路径 |
| 替换点 | `packages/engine/gates/src/thresholds-policy.ts`的`DEFAULTS` 常量 + `packages/engine/schema/src/manifest.ts`的`ColorDeviation` 枚举 |

#### D4 组件库与资产的许可准入规则

| 项 | 内容 |
|---|---|
| 建议默认 | G26 只判「字段齐全 + `redistributable` 一致 + 清单可生成」，**不判「许可可接受」** |
| 影响面 | 若裁「需要白名单 SPDX」，G26 增加一条 `PUB-LICENSE-ACCEPTABLE` 判据与一份 SPDX 白名单 |
| 阻塞 | 不阻塞；只影响对外发布 |
| 替换点 | `packages/engine/gates/src/publish/g26-license.ts` 的 `ACCEPTABLE_SPDX`（默认 `null` = 不判；该文件**从未落地**，G26 已退役） |

#### D5 `--force` 是否允许在 CI 中使用

| 项 | 内容 |
|---|---|
| 建议默认 | **允许但强制留痕**：`forcedGates[]` 进 fingerprint，`status` 降 `unverified`，publish 拒绝 |
| 影响面 | 若裁「CI 禁止」，加 `--no-force` 开关并在 CI 环境变量存在时拒绝 `--force` |
| 阻塞 | 不阻塞 |
| 替换点 | `packages/sdk/cli/src/index.ts` 的参数解析（无 `commands/` 子目录） + `packages/engine/gates/src/registry.ts` 的 `allowForce` |

#### D6 包名与命名空间

| 项 | 内容 |
|---|---|
| 建议默认 | 用 `@framegantry/*` **占位**（本文全篇如此标注） |
| 影响面 | 三处替换点（§1.1）；组件 id 不带 scope，因此不受影响 |
| 阻塞 | 不阻塞开发；只影响发布与 `import` 路径 |
| 替换点 | `packages/engine/schema/src/naming.ts` |

#### D7 将来是否需要 `patch-package`

| 项 | 内容 |
|---|---|
| 建议默认 | **不需要**（架构 §5.4 已确认宿主自行注入 SwiftShader 三项；当前无自定义参数需求） |
| 影响面 | 若将来需要：撞 H3「不改其源码」，必须先取得明确豁免，否则只能换底座 |
| 阻塞 | 不阻塞 |
| 替换点 | 无代码位；只在未来的决策记录里登记 |

#### ~~D8 G22 自比对的 2× 渲染成本是否可接受~~（**G22 已退役，本项关闭**）

| 项 | 内容 |
|---|---|
| 建议默认 | 作废：G22 已退役，`full` 默认只渲一次；原「接受 2×」的建议不再适用 |
| 成本口径 | 3D 240 帧软件光栅 1:42–2:07 → 3:24–4:14；4K 长片可能不可行（§7.1 的 D8，已关闭） |
| 若裁「不接受」 | 允许 `--register-baseline` 作默认路径，首次出片标 `unverified`；此时 G22 的判据改为「与登记 baseline 比较」，且 baseline 必须过四条件检查 |
| 影响面 | `sdk/run.ts` 的默认分支（1 处）；CI 时长（§6.7）；G10 的 2× 预算 |
| 状态 | **已关闭**：G22 退役后产品默认只渲一次（reproStrategy 取 none），不再有 2× 成本问题；`--register-baseline` 留作测试侧能力 |
| 替换点 | `packages/sdk/api/src/run.ts`的`defaultReproStrategy`（取值 `self-compare` 或 `registered-baseline`），结果写进 `RenderPlan.reproStrategy`（新增字段，G10⑤ 与 G22 都读它） |

### 7.2 仍未闭合的项

| # | 未解决项 | 本文的处理 | 仍待用户/需求侧定什么 | 状态 |
|---|---|---|---|---|
| 1 | **色差与 LUFS/TP 缺正式值** | 色差：只启用 `solid`（`maxDelta 6`（0–255）、sRGB、maxChannelDelta）；`ramp`/`palette`/`effect` 与 LUFS/TP 一律 `needs-threshold`，不得 pass | 正式数值（需求 §9 的「验收口径的量化阈值」与「许可策略」）与「色差用哪种度量」 | 保留 `needs-threshold`，**不写成硬约束** |
| 2 | **`expect.kind` 与 `moduleDigest` 还只是契约** | `moduleDigest`：定死为「L3 输出的单文件 bundle 文本」的 sha256，L4 从落盘重算（§2.4）；`expect.kind`：五种判据族给出伪代码与阈值语义（[gates](gates.md) §5 G20），先实现 `solid`/`effect`/`notJudged` | ① `moduleDigest` 的取 hash 范围是否认可「bundle 文本」；② `ramp`/`palette` 是否用同一 `metric`；③ `atom` 与 `registerAtom` 并存是否要合并成「组件薄壳 + 原语内核」 | 已给实现口径，**算法与范围待确认** |

**§7.2 里 `moduleDigest` 那一行的补充说明**：「哪些能力只能做 adapter 原语、哪些必须做可编排组件」的清单需要在开发文档定。本文已在 **§3.5 逐域给出裁决**（12 行表 + 判定规则），并允许「同一算法两处并存、契约各自独立」。这不是把未决项拍死：并存策略本身可回退（若用户要合并，删掉原语导出即可，组件契约不变）。

### 7.3 未决项对实现的影响矩阵（结论）

| 未决项 | 是否阻塞 Phase 0 | A | B | C | D | E |
|---|---|---|---|---|---|---|
| D1 | 否 | 否（用 standard） | 否 | 否 | 否 | 否 |
| D2 | 否 | 否 | 否 | 否 | 影响范围声明 | 否 |
| D3 | 否（类型留 null） | 否 | G20 部分 kind、G21 走 F2 | 否 | 否 | 否 |
| D4 | 否 | 否 | 否 | 否 | 否 | G26 只判字段 |
| D5 | 否 | 否 | 否 | 否 | 否 | CI 配置 |
| D6 | 否（占位） | 否 | 否 | 否 | 否 | 发布时必需 |
| D7 | 否 | 否 | 否 | 否 | 否 | 否 |
| ~~D8~~ | 否 | — | 已关闭（产品默认只渲一次） | — | — | — |

**一句话**：这些未决项没有一项阻塞 Phase 0 与 Phase A 的开工；D8 已关闭，D6 决定发布时的包名，其余都可后置。

---

## 8. 架构缺口与自相矛盾登记

**本节不改架构文档**：架构口径已定，这里的缺口按「本文口径」实现并在代码注释里标 `A<n>`，便于架构下一次修订时一并收编。每条给：位置、冲突或缺口、影响、建议修法、本文当前的实现口径。

### A1 `instanceSeed` / `planVersion` / `status` 的产出规则未写

| 项 | 内容 |
|---|---|
| 位置 | 架构 §3.1（字段表列了 `instanceSeed`，未说谁产出）、§5.5（`status` 无产出方） |
| 缺口 | 三个字段出现在契约里，但没有责任模块；按 3.4 的反向规则会被判「无消费方」并要求删除 |
| 影响 | G14/G22 的「同 seed」前提与 `status` 判定都没有实现位 |
| 建议修法 | 契约字段专表补责任模块：`instanceSeed` → `packages/engine/registry/src/seed.ts`（按 `instancePath` 可重算，B 类）；`planVersion` → `packages/engine/schema/src/normalize.ts`；`status` → `sdk/run` 汇总 |
| 本文口径 | §2.4 已给产出方与取值域；`status` 只有 `qualified` 与 `unverified` 两值 |

### A2 `FrameAttribution` 的结构未定

| 项 | 内容 |
|---|---|
| 位置 | 架构 §3.1「`frameAttribution`：帧区间 → 活跃组件 id 列表」 |
| 缺口 | 未说存储形式（长度等于帧数的数组，还是区间表），而 G4 的「区间数上界」判据依赖形式 |
| 影响 | G4的`COMP-ATTR-SHAPE` 无法定义；`durationFrames=4800` 时两种形式体积差约 10 倍 |
| 建议修法 | 契约定义补一行：结构为 `{kind:'ranges', ranges[]}`，并要求覆盖完备、无空档 |
| 本文口径 | §3.3 已定 `ranges` 形式与四条完备性判据 |

### A3 `ValidationReport.status` 与 `GateVerdict.status` 枚举不一致

| 项 | 内容 |
|---|---|
| 位置 | 架构 §4.5「报 `VAL-SELF-001`，状态是 `error` 而不是 `fail`」；7.2的`GateVerdict.status` 无 `error` |
| 冲突 | 同一个词 `status` 在两处取值域不同；架构 §4.5 又说「`GateVerdict.status` 映射为 `block`」，但映射表未给 |
| 影响 | 实现者会把 `error` 塞进 `GateVerdict`，类型上不成立 |
| 建议修法 | 7.2 补一段：report 用 `pass`/`fail`/`error`/`incomplete`，gate 用 `pass`/`warn`/`block`/`not-implemented`/`needs-threshold`/`needs-evidence`；给四行映射表 |
| 本文口径 | §3.9 给出四行映射；`error` 只存在于 report |

### A4 G18 的死帧聚合在「区间无活跃组件」时未定义，且默认 0 与 HUD 冲突

| 项 | 内容 |
|---|---|
| 位置 | [gates](gates.md) §5 G18「取区间内活跃组件的最小值」；本文 §2.5 的阈值默认「无声明则 0（任何静止帧都算异常）」；需求 §3.2 的 HUD 成品对静态读数友好 |
| 缺口与冲突 | ① 归因区间若有空档（无活跃组件），「最小值」不存在；② 默认 0 且取最小值，意味着区间内只要有一个未声明组件，整段任何静止帧都失败——与「HUD 静态读数友好」的意图相反 |
| 影响 | 合法静态 HUD 被误伤，团队会把 `maxStillFrames` 全部调大以绕过，使 G18 退化 |
| 建议修法 | G18 卡应写：空档区间的死帧用项目级 `maxStillFramesDefault`；未声明组件取项目默认而非 0；「最小值」只在全部活跃组件都声明时使用 |
| 本文口径 | [gates](gates.md) §5 G18 判据 ① 与本文 §2.5 的默认值表。判据已按此落地：未声明取项目默认，只在全部活跃组件都声明时取最小值 |

### A5 G28 与 G11b 构成循环

| 项 | 内容 |
|---|---|
| 位置 | [gates](gates.md) §5 G28「G11b 在候选版本上通过」与同一处的 G11b「`chromeVersion` 等于锁定值」 |
| 冲突 | 在候选版本上跑 G11b 时锁定值仍是旧版本，判据必然失败；若先改锁定值再跑，就绕过了 G28「改之前必须通过」 |
| 影响 | G28 不可执行 |
| 建议修法 | G28 卡应写：G28 以 `--candidate-version <v>` 运行，把 G11b 的「期望 Chrome 版本」临时替换为该值；锁定值只在回归通过后才改写 |
| 本文口径 | [gates](gates.md) §5 G28 判据 ① 与测试 `GT-G28-03`（专测循环是否被绕开） |

### A6 入口停点表与门禁编号不对应

| 项 | 内容 |
|---|---|
| 位置 | 架构 §2.2 的 L0「`declare` 停在 S1 之后，做 schema/槽位/主题/嵌套校验」；而槽位/主题/嵌套分别是 G2/G3a/G4，属 L4 且不在 S1 |
| 缺口 | 「停在 S1 之后」与「跑 G2/G3a/G4」不能同时成立：G2 需要 registry manifest，G3a 需要主题包与源码扫描 |
| 影响 | `declare` 要么做不到宣称的事，要么偷偷跑 L4 而文档说它停在 S1 |
| 建议修法 | 架构 §2.2 的 L0 改为「停在 S1 之后 + 静态段子集 G1/G2/G3a/G4（需要 registry 索引与主题包，不需要浏览器与 ffmpeg）」 |
| 本文口径 | §1.4的`run()` 把 `declare` 实现为 S1 加上述四门，并在 CLI 帮助里写明「需要 registry 与 themes 可读」 |

### A7 fingerprint的`gates` 字段名与引号

| 项 | 内容 |
|---|---|
| 位置 | 架构 §2.2 的 L0「fingerprint 里记录 `gates: "skipped"`」（原文引号不闭合） |
| 缺口 | ① 引号错；② `gates` 这个字段名在架构 §5.5 的指纹里不存在，那里是 `gatesExecuted[]` 与 `forcedGates[]`；③「`render` 入口产物被 publish 拒绝」缺少承载字段 |
| 影响 | G31 无法判「这个产物是不是 `render` 入口出的」 |
| 建议修法 | 架构 §5.5 的 fingerprint 增 `gatesDeclared[]`（本 plan 声明）与 `gatesSkipped[]`（未执行但被跳过）；把架构 §2.2 的 L0 `gates: skipped` 改为 `gatesSkipped: ["P","PUB"]` |
| 本文口径 | §2.5 用 `gatesExecuted[]` 与 `plan.gates` 的差集推出 `gatesSkipped`，**不新增 fingerprint 字段**（「只允许加字段」是架构硬规则，加字段要等架构下版） |

### A8 `needs-evidence` 被 `--force` 放行后的 `status` 未定义

| 项 | 内容 |
|---|---|
| 位置 | [gates](gates.md) §5 G31(5)「`needs-evidence` 阻断但允许 `--force G31 --reason` 留痕放行」；架构 §4.2「`needs-evidence` 不能用于交付」；架构 §5.5 的 `status` 只有两值 |
| 冲突 | 放行之后 `status` 是什么？若仍可 `qualified`，3.2 被违反；若一定 `unverified`，G31(3) 的「envDrift 时不得 qualified」需要扩展 |
| 影响 | 与已发现的同类反例同型：状态没有失败语义就等于阻塞点 |
| 建议修法 | G31 卡补一句：任何 `forcedGates` 或存活的 `needs-evidence` 都使 `status = unverified`；G31(3) 扩为「存在 force 或 envDrift 时不得 qualified」 |
| 本文口径 | [gates](gates.md) §5 G31 判据 (3) 扩为「`forcedGates.length > 0` 或 `envDriftAllowed` 为真时 `status` 不得为 `qualified`」；用例 `GT-G31-07` |

### A9 色差的 `space` / `metric` 无枚举

| 项 | 内容 |
|---|---|
| 位置 | 本文 §2.4.1 的 `acceptance` 行给了 `colorDeviation{space,metric,maxDelta,sampleRegions}`；[gates](gates.md) §5 的 G20 卡里 `solid` 只判「距离不超过 maxDelta」 |
| 缺口 | `space`（sRGB / linear / OKLab）与 `metric`（maxChannelDelta / Euclidean / deltaE2000）没有取值集合，也没有单位 |
| 影响 | 同一个 `maxDelta=6` 在三种度量下含义差一个数量级；G20 不可实现 |
| 建议修法 | 5.2 补枚举：`space` 取 `srgb`/`linear-srgb`/`oklab`，`metric` 取 `max-channel-delta`/`euclidean`/`delta-e-2000`；`maxDelta` 的单位随 `metric` 定 |
| 本文口径 | §2.5 与 [gates](gates.md) §5 G20 用「srgb + max-channel-delta（0–255）」〔建议默认〕，schema 里留三值枚举 |

### A10 G10「首帧后复判」的失败语义未定义

| 项 | 内容 |
|---|---|
| 位置 | [gates](gates.md) §5 G10「渲完首帧后用实测值替换该上界重判一次」 |
| 缺口 | 复判失败时：是否 kill？已渲帧是否保留？退出码？§3.2 未覆盖「渲到一半才发现超预算」这一类 |
| 影响 | 实现者可能选择「告警继续」，直接导致 tmpfs 爆盘（与磁盘预算门禁同一风险） |
| 建议修法 | [gates](gates.md) §5 的 G10 卡要求：复判失败 → F1，立即 kill，保留已渲帧与日志作证据，退出码 10 |
| 本文口径 | [gates](gates.md) §5 G10 判据 ④ 与 `GT-G10-04` |

### A11 `unvalidated` 没有对应枚举值

| 项 | 内容 |
|---|---|
| 位置 | 架构 §2.2 的 L0「产物标记 `unvalidated`」；架构 §5.5 的 `status` 只有 `qualified` 与 `unverified` |
| 冲突 | 无法表达 `render` 入口的产物状态 |
| 影响 | publish 门禁无法区分「验证过但没过」与「根本没验证」 |
| 建议修法 | 架构 §5.5 把 `status` 扩为三值 `qualified`/`unverified`/`unvalidated`，或新增 `validationStatus` 字段 |
| 本文口径 | 不新增枚举（避免破架构 §5.5 的「只允许加字段」）；用「`gatesExecuted` 不含 P 段」加 `status:'unverified'` 表达，publish 门禁按「缺 G17–G24 任一」拒绝 |

### A12 G19的`dissolve` 与 `cuts[].kind` 比对规则不完整

| 项 | 内容 |
|---|---|
| 位置 | [gates](gates.md) §5 G19「dissolve 记为起止两点，`kind: dissolve` 允许两点间连续 `d > 0.02`」 |
| 缺口 | 未说「何时算一个 dissolve（两点间距上限）」「hard 切点落在 dissolve 区间内算缺失还是多余」「多个 dissolve 相邻如何分段」 |
| 影响 | G19 在真实转场素材上会误报；架构 §7.3 已把「自动切点与色域采样未在真实帧上标定」列为盲区 |
| 建议修法 | G19 卡补三条：dissolve 间距不超过 `max(dissolveMaxFrames, 2)`（默认 24 帧）；hard 落在 dissolve 区间内归 `CUT-KIND-MISMATCH`（warn）；相邻 dissolve 以局部极小点分段 |
| 本文口径 | [gates](gates.md) §5 G19 按上述三条实现（判据 ③ 已落地），`dissolveMaxFrames` 进本文 §2.5 阈值表；兜底策略是「先 warn 收集误报，Phase B 标定后再升级为 block」（不改判据，只改默认裁决强度） |

### A13 「`schema/` 零运行时依赖」被放宽为「纯 JS 运行依赖」

| 项 | 内容 |
|---|---|
| 位置 | 架构 §2.2「`schema/` 零运行时依赖」 |
| 缺口 | 本文为消除「TS 类型 + 手写 JSON Schema」双份漂移，让 `zod` 成为 `schema` 的运行时依赖。架构那条的**理由**是「让 `declare` 能在无浏览器、无 ffmpeg 的机器上跑」——`zod` 是纯 JS，不违此意图，但违反了字面表述 |
| 影响 | 若按字面执行，只能改成反向生成（`json-schema-to-typescript`），构建链多一步且类型以 JSON 为准；若不执行，架构文档的硬表述与实现不一致 |
| 建议修法 | 把「零运行时依赖」改为「零**原生**依赖、零浏览器/ffmpeg 依赖；允许纯 JS 校验库」 |
| 本文口径 | 用 `zod`，并在本文 §1.3 显式标注这是放宽字面表述、登记本条目。**注意**：这是「本文对上游的细化」，不是「架构自相矛盾」，因此不参与本文 §8 里「阻塞 Phase 0」那条语义（那条说的是会让实现无法落笔的缺口） |

### A14 架构 §4.4 的四类静默失败没有覆盖「观测缺失」与「字体回退」

| 项 | 内容 |
|---|---|
| 位置 | 架构 §4.4（四类）+ §7.3（盲区） |
| 缺口 | ① 四类全是「输出错了」，没有一类是「观测没来」——而所有 X 类门禁的默认值等价于 pass，被「让宿主少说话」静默击败；② 没有「输出看着对但用了错字体」这一类，而 `document.fonts.ready` 在加载失败时也 resolve（CSS Font Loading 规范 §1.2；门禁侧的判据与理由见 [gates](gates.md) §5 G8） |
| 影响 | G12/G15/G24 可以在观测通道为空时全部 pass；字体回退完全不可见 |
| 建议修法 | 架构 §4.4 增第五、六类，或明确「观测缺失一律 `needs-evidence`」为跨门禁规则 |
| 本文口径 | [gates](gates.md) §2 已给每类 X 输入标「缺失时状态」；[gates](gates.md) §7 新增 SIL-05（字体回退）与 SIL-06（观测缺失），编号续排、不改架构 §4.4 的四类划分 |

### A15 `--resolution` 把输出尺寸与合成尺寸解耦，而契约只有一个尺寸字段

| 项 | 内容 |
|---|---|
| 位置 | 架构 §3.1 `RenderPlan.width/height`；[gates](gates.md) §5 的 G6-b、G14②、G17① 都读它 |
| 缺口 | 〔源码〕宿主 `--resolution` 只接受预设，机制是改 `deviceScaleFactor`（help："The composition is unchanged — Chrome renders at higher DPR"）。因此 **合成尺寸**（`data-width/height`）与 **输出帧尺寸**（PNG/ffprobe）可以是两个值，而契约只有一个 `width/height` |
| 影响 | 传 `--resolution` 时 G6-b（比对 `data-width`）、G14②（帧尺寸）、G17①（ffprobe 分辨率）对同一字段的期望必然冲突；不传时又如「任意尺寸」不可表达 |
| 建议修法 | 契约字段拆成 `compositionWidth/Height` 与 `outputWidth/Height`，并写明二者何时相等 |
| 本文口径 | §2.3.1 已拆；`resolutionPresetFor()` 匹配不到就不传 `--resolution`（按合成尺寸出片），调用方要别的输出尺寸走 `RefuseError('RES-NOT-SUPPORTED')` |

### A16 fingerprint 没有承载「入口」与「因前段阻断而跳过」的字段

| 项 | 内容 |
|---|---|
| 位置 | 架构 §5.5 `status` 只有 `qualified`/`unverified`；§2.2（L0 入口）提到 `gates: "skipped"`（A7） |
| 缺口 | G31(1) 用 `gatesExecuted ⊇ plan.gates` 判跳门，但**无法区分**「入口本来不跑这段」与「前段 block 导致没跑」。后者是正常结果，报成跳门会产生不可执行的 remediation（"run the missing gates"） |
| 影响 | 任一 A 段阻断的 run 都会附赠一条假跳门错误，掩盖真正的首因 |
| 建议修法 | 架构 §5.5 增 `gatesSkipped: Array<{ gate: GateId; cause: 'entry' 或 'upstream-block' }>` |
| 本文口径 | 不新增 fingerprint 字段（只增允许，但要等架构下版），改由 `RunManifest.entry` + `GateVerdict[].stage` 推导：`skippedByChoice`（入口未声明）阻断，`skippedByBlock`（前段 block）只记录（[gates](gates.md) §5 G31(1)） |
### 8.1 缺口影响面小结

| 缺口 | 阻塞 Phase 0 | 阻塞 A | 有本文口径可先实现 | 需要架构下版修 |
|---|---|---|---|---|
| A1 | 是（类型） | 否 | 是 | 是 |
| A2 | 是（类型） | 否 | 是 | 是 |
| A3 | 是（类型） | 否 | 是 | 是 |
| A4 | 否 | 否（G18 在 B） | 是 | 是 |
| A5 | 否 | 否 | 是 | 是 |
| A6 | 否 | **是**（declare 入口） | 是 | 是 |
| A7 | 是（fingerprint 类型） | 否 | 是 | 是 |
| A8 | 否 | 否 | 是 | 是 |
| A9 | 是（类型） | 否（G20 在 B） | 是 | 是 |
| A10 | 否 | 否（G10 可先按本文口径） | 是 | 是 |
| A11 | 是（fingerprint 类型） | 否 | 是 | 是 |
| A12 | 否 | 否 | 是 | 是 |
| A13 | 否（选型已定） | 否 | 是 | 是（文字上放宽） |
| A14 | 否 | 否 | 是 | 是（架构 §4.4 增类） |
| A15 | 是（类型拆分） | 否 | 是 | 是 |
| A16 | 否 | 否 | 是 | 是 |

**结论**：A1/A2/A3/A7/A9/A11 在 Phase 0 就会碰到（都是类型与枚举），本文口径必须进 schema；其余在对应阶段按本文口径实现即可。**没有一条需要暂停开发等架构改版**。

---

## 9. 风险、成本与顺序：归属已移出

阶段依赖图、各阶段的交付物与完成判据、阶段乘门禁矩阵、每个阶段的 `/tdd` 起点、3D 渲染成本对排期的影响，以及全部顺序取舍，都归事项目录——它们是执行期的计划，变化最快，进仓库就会在第一次改排期时过期。分界判据与「什么留、什么走」的清单在 [doc-system](doc-system.md) §8。

仓库留下的只有三类与「现在能不能这样改」直接相关的事实，各自有正主：

| 事实 | 在哪 |
|---|---|
| 未决项对实现的影响（哪些能力能在未裁的阈值下推进、哪条会走 `needs-threshold`） | 本文 §7.3 |
| 架构缺口与自相矛盾（读架构时会撞上的 16 处表述缺口） | 本文 §8 |
| 哪些结论还没有实测证据 | [design-3d-and-game](design-3d-and-game.md) §15 |

一条**顺序**结论留在本仓，因为它是长期生效的工程约束而不是排期：**加依赖会改 lockfile，而依赖变更门禁（G27）要求附回归报告；仓库现有脚本产不出那份报告，所以引入新依赖前要先把报告模板与校验跑通**，否则依赖变更本身会被自己的门禁拦住。这条写在 [AGENTS.md](../AGENTS.md) §5 与 [design-3d-and-game](design-3d-and-game.md) §15。
