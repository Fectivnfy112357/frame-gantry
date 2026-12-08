# 图形化渲染框架 + SDK 详细开发文档

版本：**v0.2**（v0.1 → v0.2 经三轮对抗式质询回改，记录见 `DEBATE_DEVELOPMENT.md`）。实现状态**不在标题行断言**：Phase 0–E 的实施现状与「文档↔实现」差异见 §5.7.1，未决项见 §7。
上游：`ARCHITECTURE.md` v0.2（1606 行，架构已冻结）、`DEBATE_ARCHITECTURE.md`（五轮质询记录）、`REQUIREMENTS.md`、`TECHNICAL_DESIGN.md`、`TECH_STACK.md`。

**v0.2 修订摘要**（逐条落到本文章节，不只在记录里写采纳）：

| # | 改动 | 落点 | 依据 |
|---|---|---|---|
| 1 | §2.5 输入表由「自称全量」改为「真全量 + 机械断言」 | §2.5、§2.8 | 质询 R2-1：缺 ≥10 项输入，按 §2.5 自己的降级规则会让十余道门永久 `needs-evidence` |
| 2 | 宿主结构化 render 元数据成为一等输入（G11b/G12/G15） | §2.3.4、§4.3 G11b/G12/G15 | 〔源码〕`dist/render-LVPNHU3C.js:1658` 起：`status`/`captureMode`/`framesCompleted`/`totalFrames`/`heartbeatIndex`/`forceScreenshot` |
| 3 | G12④ 由自由文本「新模式阻断」改为元数据枚举 + 已证实的 4 条文本禁令 | §4.3 G12 | 质询 R2-2：良性日志无封闭集，原判据不可执行 |
| 4 | `--start/--end` 单位修正（帧 → 秒）＋ G14 的 seek 改为独立进程 | §3.7、§4.3 G14 | 〔源码 + TECH_STACK.md:94〕宿主按秒 seek，且无 `connect` 能力 |
| 5 | 阈值表由 5 项扩到全量 13 项 | §2.6 | 质询 R2-6：§4.3 另有 ≥9 个硬编码常量 |
| 6 | 双 hash：`frameFileSha256`（G22/C1）与 `framePixelSha256`（G18） | §2.3.3、§4.3 G18/G22 | 质询 B3：「逐帧 SHA-256」未区分文件字节与像素，两者不可互替 |
| 7 | 新增 SIL-05（字体回退静默）并把 G8 判据改为 `fonts.check` + 每 face `status` | §4.5、§4.3 G8 | 〔规范〕CSS Font Loading §2.2：加载失败也把 FontFaceSet 切到 `loaded` |
| 8 | `--resolution` 只有预设 → 新增映射与 F3 拒绝 | §3.7、§4.3 G1/G10 | 〔源码〕`dist/render-LVPNHU3C.js:986` |
| 9 | CLI 参数面缺口补齐（`--stall-gap`/`--fake-clock`/`--stub-lint-clean`/`--candidate-version`/`--fixed-hostname`/`--no-force`） | §3.1 | 质询 R2-9：正文引用但契约未登记 |
| 10 | 测试 id 修正（`GT-GR-G31-01` → `GT-G31-08`）＋新增 `GN-` 前缀 | §0.2、§4.3、§5.7、§5.10 | 机械核对：双重前缀 id 不存在 |

**v0.2 明确未改动的四处**（四项已裁决决定、可复现四条件、保持 WebGL 不引入 WebGPU）：见 §10 的三张核对表，逐行仍为「否」。
本文定位：把架构落成可按 `/tdd` 逐条开发的实施规格。回答「哪个文件、哪个函数、什么类型、哪道门禁读什么、失败说什么、用哪个用例证明」；不回答「要不要这么做」（架构已裁）与「阈值取多少」（八项待裁决见第 7 节）。

---

## 0. 阅读约定

### 0.1 本文新增的标记

继承架构 0.2 的四类口径（〔实测〕〔源码〕〔未验证·文档自述〕〔设计决定〕），**本文不产生新的一手证据**：凡本文自定的取舍一律标〔设计决定〕，凡引用架构结论一律标明出处段落。另加五类实施期标记：

| 标记 | 含义 | 处理方式 |
|---|---|---|
| 〔建议默认〕 | 未裁决项的建议值。可执行、可被验收，但**不是硬约束** | 用户裁决前按此实现；裁决后单点替换（第 7 节给替换点） |
| 〔待裁决 Dn〕 | 指向架构 14.4 第 n 项 | 不得写成硬约束；实现必须留出切换位 |
| 〔占位·D6〕 | 包名与命名空间占位（架构 14.4 第 6 项未裁） | 只在 `packages/schema/src/naming.ts` 一处定义，其余全部引用它 |
| 〔架构缺口 An〕 | 架构文档内部不一致或表述缺口，不改架构，登记在 §8 | 本文按「建议修法」实现，并在代码注释指向 An |
| 〔建议口径〕 | 架构给了方向但没给可执行形式（如判据伪代码、错误分类映射），本文补足 | 若与架构原文冲突，以架构为准并登记 An |

### 0.2 与架构的编号关系

| 项 | 约定 |
|---|---|
| 门禁数 | **29 道**：G1–G12、G14、G15、G17–G31。G13 并入 G11c、G16 并入 G4，**编号保留不复用**（架构 7.2） |
| 子判据 | G3 分 a（静态）/b（渲染中越权读）；G6 分 a–f；G11 分 a（静态）/b（探针）/c（构造期）。子判据共享 gateId，用 ruleId 区分 |
| 阶段 | S0–S10 沿用架构 3.1；本文不新增阶段 |
| 门禁执行段 | `A` 静态 / `B` 构造期 / `C` 探针 / `M` 渲染中 / `P` 渲染后 / `PUB` 发布（架构 7.4 的三段 + 7.5/7.6/7.7） |
| 失败语义 | F1 fail-closed / F2 fail-soft / F3 refuse / F4 warn（架构 3.2），本文不新增语义 |
| 可信等级 | B 落盘可重算 / S 自报须配 B 类复核 / X 外部工具产物 / D 声明基线（架构 3.4） |
| 用例编号 | `UT-` 单元、`CT-` 契约、`GT-` 门禁必失败（block）、`GR-` 门禁必通过、`GN-` 门禁必须产生**指定的非 pass 状态**（`not-implemented`/`needs-threshold`/`needs-evidence`/`warn`，形如 `GN-G20-02 needs-threshold`）、`E2E-` 端到端、`SIL-` 静默失败、`REG-` 回归基线 |
| Phase | Phase 0 与 Phase A–D 沿用 `TECHNICAL_DESIGN.md` 第 12 节的 A–D，另加 Phase E（交付与发布门禁收口）。**没有重命名既有 Phase** |

### 0.3 锚点表（架构段落 → 本文段落）

| 架构段落 | 内容 | 本文落点 |
|---|---|---|
| 1.2、1.3、7.1 | 门禁独立层、依赖方向 | §1.9、§4.1 |
| 2/L0–L9 | 十层职责与「不做什么」 | §1.3–§1.8、§3 |
| 3.2、3.3、3.3.1–3.3.3 | 失败语义与三份冻结契约 | §2.3、§2.4、§3.11 |
| 3.4 | B/S/X/D 分级 | §2.5、§4.2（逐门标注） |
| 4.1–4.4 | 帧模型、禁止清单 | §3.4、§6.5 |
| 5.2–5.8 | manifest、注册、按需、嵌套、drawAt | §3.3、§3.4、§3.5 |
| 6.1–6.5 | 主题三层强制 | §3.4、§3.9、§4.3 G3/G20/G29 |
| 7.2、7.3 | 裁决模型、消息模板 | §2.2、§4.1、§4.4 |
| 7.4–7.7 | 29 道门判据 | §4.3 |
| 7.8 | 四类静默失败主拦 + 兜底 | §4.5 |
| 7.9、7.10、7.11、7.12 | 不可替代性、绕过、门禁自测、盲区 | §4.6、§4.7、§6、§8 |
| 8.1–8.7 | 可复现四条件、fingerprint、C1/C2/C3、后端锁 | §2.4、§3.7、§6.6 |
| 9.2–9.7 | Validator 规则与流式约束 | §3.8 |
| 10.1–10.5 | 资产寻址与许可 | §3.9 |
| 11.1–11.3 | 目录、API、五个扩展点 | §1、§1.10 |
| 12.1–12.5 | 已裁项、P0、P1、待定量、上游风险 | §5、§7、§9 |
| 14.4 | 八项待裁决 | §7 |

---

## 1. 包、目录与文件清单

### 1.1 命名空间（占位，待裁决）

架构 14.4 第 6 项未裁，本文一律用 `@render-sdk/*` 作**占位**，并集中在一处定义：

```ts
// packages/schema/src/naming.ts
export const PACKAGE_SCOPE = '@render-sdk' as const   // 〔占位·D6〕
export const scopedName = (pkg: string) => PACKAGE_SCOPE + '/' + pkg
```

替换点只有三处，裁决后一次性改完，不散落在代码里：

| 替换点 | 文件 | 现状 |
|---|---|---|
| 包前缀 | 各 `package.json` 的 `name` 与包间 `import` | 由 `PACKAGE_SCOPE` 生成；导入路径用 tsconfig `paths` 别名，不写死前缀 |
| 组件 id 前缀 | `components/*/*/manifest.json` 的 `id`（形如 `shot.title-push`） | 不带 scope，天然与包名解耦；registry 索引键用裸 id，见 §3.3 |
| 运行时全局名 | 浏览器内注册表挂载点 `window.__renderSdk` | 由 `PACKAGE_SCOPE` 派生；G6 复扫只认这个常量，不认字面量 |

**规则（v0.2 修正）**：`packages/*/src/**`、`components/**`、`themes/**` 不得出现字面量 `'@render-sdk'`，除 `naming.ts` 一处；`grep -c` 在**源码**范围内断言 ≤ 1。

**唯一例外**：`package.json` 的 `name` 必须是字面量（JSON 不能 import TS 常量），因此 §1.1 上表的「由 `PACKAGE_SCOPE` 生成」对 `package.json` 不成立。`CT-SCHEMA-09` 改为两条断言：① 源码范围内 `'@render-sdk'` 出现 ≤ 1 次；② 全部 `packages/*/package.json#name` == `{PACKAGE_SCOPE}/{目录名}`（读 `naming.ts` 常量比对），D6 裁决后只需改 `naming.ts` + 批量改 JSON，一步可机械完成。

### 1.2 目录树（最终落法）

对照架构 11.1 展开到文件级。★ 表示本文新增的具体文件（架构只给到包级）。

**归属**：本节是**设计期**目录树（目标形态），随接口变化而变；目录级职责与改动落点以 `CODE_MAP.md` 为准。两者不一致时按实现为准，并记入 §5.7.1。

```
render-sdk/
  package.json                  # 私有根，npm workspaces（TECH_STACK 3.4 用 npx，不引 pnpm）
  tsconfig.json                 # 单一配置：strict、ES2022、moduleResolution=Bundler、noUncheckedIndexedAccess、noEmit
  .dependency-cruiser.cjs       # 架构 1.3 五条硬规则 + 本文补充的可执行形式（§1.9）；层级禁入只由它承担
  package-lock.json             # 版本唯一来源（架构 0.3）
  packages/
    schema/                     # 零运行时依赖（除 ajv 由 devDependency 提供校验）
    sdk/
    registry/
    compiler/
    runtime/
    postprocess/
    validator/
    gates/
    cli/
  components/
    shared/                     # 跨组件共享代码，必须显式，被 G24 计为声明资源
    atoms/ effects/ shots/ segments/ layouts/ dataviz/ hud/ assets/
  themes/
    dark-grid/  light-editorial/  # 两套即可支撑 G25 的「跨 ≥2 主题」
  fixtures/
    gates/<gateId>/must-fail/   # 每道门至少一个（7.11）
    gates/<gateId>/must-pass/
    baseline/                   # 反向用例与已登记基线
    faults/                     # 六个：fx-silent-black / fx-no-root / fx-no-notimeline / fx-lint-error / fx-font-fallback / fx-no-observation
    plans/                      # 冻结的 RenderPlan 样本（golden）
    pixels/                     # 8x8 / 16x16 golden PNG，用于 Validator 单测
    browser/                    # 页面级 harness（真实 Chrome 用）
  tests/
    unit/  contract/  gates/  e2e/          # 没有 regression/（从未实现，见 §1.11 测试命令行）
  tools/
    gate-selftest.mjs           # 批量跑 fixtures/gates/*，输出期望矩阵（§4.6）
    md-table-lint.mjs           # 表格列数一致性自检（DEBATE R5-a 的教训）
    spec-sync.mjs               # 文档字段表 ↔ schema 属性集合双向断言（§2.8）
    registry-index.mjs          # 生成 registry/index.json（G25⑤）
    gen-schema.mjs              # zod → JSON Schema
    scan-memory-probe.mjs       # 扫描峰值 RSS 探针（§5.4 判据③）
    input-alias.json            # §2.5 输入表的别名表（UT-GATE-07 用）
    md-lint-known-gaps.json     # 已知缺口登记（md:lint 的豁免清单，正常应为空）
  （文档在仓库根，清单与归属见 AGENTS.md §1 入口表；没有 docs/ 目录）
  （计划中的 baseline-register.mjs / doc-coverage.mjs / make-pixels.mjs 均不存在，见 §1.11 说明）
```

**为什么把 `components/` 与 `packages/` 分开**：架构 11.1 已裁（组件是独立发布单元）。本文只补一条：`components/shared/` 下的模块**不得**被 `packages/*` 反向引用（dependency-cruiser 规则 `no-sdk-imports-components`），否则 SDK 主包会随组件库膨胀，违背「按需加载单个组件」。

### 1.3 `packages/schema`（§2 的类型与 JSON Schema）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/naming.ts` | 命名占位 | `PACKAGE_SCOPE`、`scopedName` | 无 | 不导出任何业务常量 |
| `src/version.ts` | 三个版本号与兼容矩阵 | `SCHEMA_VERSION`、`PLAN_VERSION`、`MANIFEST_VERSION`、`isCompatible(a,b)` | 无 | 不读 `package.json`（避免循环） |
| `src/project.ts` | 调用者输入 | `Project`、`NormalizedProject`、`RenderMode`、`Thresholds`、`AudioTrack`、`RoundingLogEntry` | `zod`（见下） | 不做归一化计算（在 `sdk/normalize`） |
| `src/theme.ts` | 主题与 token | `Theme`、`ThemeOverrides`、`ResolvedTheme`、`TokenRef`、`ThemeVariant`、`TokenGroup` | `project.ts` | 不做解析（在 `compiler/theme-resolve`） |
| `src/timeline.ts` | 编排树 | `TimelineNode`、`ComponentInstance`、`InstancePath`、`SlotValue`、`RelativeFrame`（branded） | `project.ts` | 不做帧分配（在 `registry/instance-tree`） |
| `src/manifest.ts` | 组件契约 16 字段 | `ComponentManifest`、`InputSpec`、`ChildrenSpec`、`ThemeTokensSpec`、`AssetSpec`、`LicenseSpec`、`TimingSpec`、`RandomnessSpec`、`AcceptanceSpec`、`ColorDeviation`、`ExpectKind`、`DrawContract`、`FailureHints`、`Granularity`、`Modality`、`Capabilities` | `theme.ts`、`timeline.ts` | 不读磁盘 |
| `src/plan.ts` | S3 冻结计划 | `RenderPlan`、`PlanComponent`、`Cut`、`ExpectedBlack`、`FrameAttribution`、`EncodeSpec`、`EnvRequirement`、`PlanGates` | `manifest.ts`、`project.ts` | 不含运行时观测值 |
| `src/artifact.ts` | 编译与输出产物 | `BuildArtifact`、`StructureFacts`、`InjectedResource`、`LintFinding`、`ComponentClosureEntry`、`AssetFile`、`OutputArtifact`、`FrameSet`、`RenderEnv`、`MediaProbe`、`AudioMeasurement`、`TimingObserved`、`TimingReported` | `plan.ts` | 不含门禁结论 |
| `src/verdict.ts` | 裁决模型 | `GateId`、`GateStatus`、`InputTrust`、`GateVerdict`、`GateError`、`FailSemantic`、`GateStage`、`RuleId` | 无 | 不做格式化（在 `gates/messages`） |
| `src/report.ts` | 校验报告 | `ValidationReport`、`RuleResult`、`ReportStatus`、`ObjectRef`、`ToolVersions`、`ThresholdSource` | `verdict.ts` | 不做测量 |
| `src/fingerprint.ts` | 承诺边界载体 | `RenderFingerprint`、`CompareMode`（C1/C2/C3）、`FingerprintComparison`、`BaselineRef` | `verdict.ts` | 不做比较（在 `validator/rep`） |
| `src/invoke.ts` | 唯一入口结果的判别式联合 | `RunResult`、`DeclareResult`、`PreflightResult`、`ProbeResult`、`RenderResult`、`FullResult` | 以上全部 | 不含 I/O |
| `src/validate.ts` | schema 校验（ajv） | `validateProject`、`validateManifest`、`validatePlan`、`validateArtifactFact`、`SchemaError`（带 `instancePath`） | `json-schema/*.json`、`ajv` | 不实现门禁裁决（G1 只调用 `validateProject`，判定在 `gates/pre/g01`） |
| `src/json-schema/*.schema.json` | 机器可校验 schema（架构 12.2 第 1 项 P0） | — | 无 | 不手写第二份字段语义；由 §2.6 的生成器从 zod 导出，CI 断言双向一致 |
| `src/digest.ts` | 稳定序列化与 hash | `stableStringify`、`sha256Hex`、`digestOf`、`sortedDigest` | `node:crypto` | 不做业务字段筛选（各消费方明列字段） |

**依赖选择说明**〔设计决定〕：schema 层用 `zod` 定义类型并导出 JSON Schema（`zod-to-json-schema`），避免「TS 类型 + 手写 JSON Schema」两份漂移——架构 12.2 第 1 项的痛点是「只有 Markdown 表格，没有机器可校验 schema」，双份手写会把同一个痛点平移。**该依赖放宽了架构 11.1「`schema/` 零运行时依赖」的字面表述**（保留其意图：`declare` 不依赖浏览器与 ffmpeg），因此登记为 **§8 A13**，不当作已裁结论。代价：`zod` 成为 `schema` 的运行时依赖，与「零运行时依赖」的原意（让 `declare` 能在无浏览器、无 ffmpeg 的机器跑）不冲突：`zod` 是纯 JS，无原生模块。**若用户不接受该依赖**，替代方案是 `json-schema-to-typescript`（反向生成），CI 校验同一份 `.schema.json`；切换只影响本包，不影响上层。

### 1.4 `packages/sdk`（L0 之外的编程式 API）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 对外唯一入口 | `defineProject`、`compile`、`render`、`validate`、`judge`、`declareOnly` | 下表各模块 | 不实现任何阶段逻辑（只编排） |
| `src/brand.ts` | `BuildArtifact` 私有 brand | `artifactBrand`（unique symbol）、`assertBuildArtifact` | `schema` | 不导出绕过函数 |
| `src/define-project.ts` | S0 构造与浅校验 | `defineProject(input: ProjectInput): Project` | `schema` | 不做归一化 |
| `src/normalize.ts` | S1 | `normalizeProject(p: Project, opts): NormalizedProject`、`mapTimeToFrames`、`roundingLog` | `schema` | 不做槽位裁决（G2） |
| `src/resolve.ts` | S2 编排 | `resolveProject(np, registry, assets): Promise<ResolvedProject>` | `registry`、`schema` | 不读资产字节（L8 读） |
| `src/compile.ts` | S2–S4 编排 | `compile(project, opts: CompileOptions): Promise<CompileResult>` | `registry`、`compiler`、`gates` | 不启动浏览器 |
| `src/render.ts` | S6 编排 | `render(artifact, opts: RenderOptions): Promise<RenderResult>` | `runtime`、`gates` | 不接受手写 HTML（brand 断言） |
| `src/validate.ts` | S7–S8 编排 | `validate(out, plan, manifests, baseline?): Promise<ValidationReport>` | `postprocess`、`validator`、`gates` | 不改产物 |
| `src/judge.ts` | S9 编排 | `judge(report, plan, ctx: JudgeContext): Promise<GateVerdict[]>` | `gates` | 不测量（只裁决） |
| `src/errors.ts` | 错误层级 | `SdkError`、`GateBlockedError`（携带 `GateError[]`）、`RefuseError`（携带替代方案）、`InternalError` | `schema` | 不吞错误 |
| `src/run.ts` | 四级入口统一实现 | `run(project, entry: Entry, opts): Promise<RunResult>` | 上述全部 | 不复制各阶段逻辑 |

**关键决定：五个业务动词、四级入口靠 `stopAt`**〔沿架构 11.2，本文补实现形式〕：对外导出 `defineProject`/`compile`/`render`/`validate`/`judge`/`declareOnly` 六个符号，其中 `declareOnly` 是 `compile({stopAt:'declare'})` 的别名（不是独立阶段）。`compile` 接受 `stopAt: 'declare' | 'preflight' | 'compile'`；`render` 接受 `skipValidation`（对应 `render` 入口）；`run` 用 `entry` 枚举把停点翻译成 `stopAt`/`skipValidation` 的组合。**不新增第六个业务动词**：`run` 是入口编排器（entry → 停点映射），不是动词；v0.2 把 v0.1 那句含糊的「不新增第六个动词」按此定义，避免与导出六个符号矛盾。

### 1.5 `packages/registry`（L2 的索引与加载部分）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 门面 | `openRegistry(root): Registry` | 下列 | 不含业务 |
| `src/index-file.ts` | `registry/index.json` 读写 | `readIndex`、`writeIndex`、`indexEntryDigest`、`assertIndexInSync` | `schema/digest` | 不加载组件 module |
| `src/loader.ts` | 闭包解析与按需加载 | `resolveClosure`、`loadManifest`、`loadModuleSource`、`loadAssetRefs` | `schema`、`node:fs` | 不执行组件代码（浏览器内执行） |
| `src/instance-tree.ts` | 树构建、深度、区间、归因 | `buildInstanceTree`、`computeAttribution`、`assertDepth`、`relativeFrameOf` | `schema` | 不判裁决（G4 读它的输出） |
| `src/seed.ts` | `instanceSeed` 派生 | `deriveInstanceSeed(projectSeed, path: InstancePath): number` | `schema/digest` | 不依赖实例序号（架构 5.6 明令） |
| `src/validate-manifest.ts` | manifest 纯函数校验（供 G4/G25 共用） | `checkManifestFields`、`checkConsumers`、`checkNesting`、`checkAcceptance` | `schema` | 不做 I/O、不做裁决 |
| `src/runtime-loader.ts` | 浏览器侧注册器（打进产物） | `__renderSdk.register`、`__renderSdk.drawAt`、`__renderSdk.ready` | 无（浏览器内零依赖） | 不 import 任何 Node 模块 |

**分工**〔设计决定〕：`instance-tree.ts` 产计划（S3），`gates/pre/g04` 判计划（L4）。两者共用 `validate-manifest.ts` 的纯函数，但 **G4 必须从 `plan.components[]` 重算归因**，不得读 `instance-tree` 的中间对象（架构 3.4 S 类规则、7.4.1 G4 行）。这是「同一函数、两次调用、比对结果」的模式，全文统一。

### 1.6 `packages/compiler`（L3）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 编译门面 | `compilePlan(plan, theme, resolved, opts): Promise<BuildArtifact>` | 下列 | 不启动浏览器、不判 lint 阻断 |
| `src/host-template.ts` | `index.html` 生成（结构标记唯一产源） | `renderHostHtml(input): string`、`StructureMarkerPlan` | `schema` | 不允许调用者注入片段 |
| `src/timeline-registry.ts` | `window.__timelines = {<id>: tl}` 与 `data-no-timeline` | `emitTimelineRegistry`、`emitNoTimelineFlag` | 无 | 不生成数组形式（架构 G6-c 明拒） |
| `src/draw-loop.ts` | 每帧调度循环代码生成 | `emitDrawLoop(activeByFrame): string` | `schema` | 不碰绘制细节（交 adapter） |
| `src/theme-inject.ts` | CSS 变量 + 冻结 JS 对象（同一次解析） | `injectTheme(resolved): { css: string; js: string }` | `schema` | 不做解析（在 `theme-resolve`） |
| `src/theme-resolve.ts` | token 求值、别名、循环检测、override 合并 | `resolveTheme(theme, overrides): ResolvedTheme`、`ThemeResolveError` | `schema` | 不读组件 |
| `src/closure.ts` | 闭包裁剪：script 与 preload 只注入被引用组件 | `computeClosure`、`emitScriptTags`、`emitPreloads`、`assertNoBarrel` | `registry` | 不做整包预加载 |
| `src/bundle.ts` | 每组件打包与 `moduleDigest` | `bundleComponent`、`moduleDigestOf(bundleText): string` | `esbuild` | 不对外暴露 hash 实现（L4 必须能独立重算，见 §2.4） |
| `src/lint-theme.ts` | `LINT-THEME-001..006` 静态扫描（只产 findings） | `scanThemeLiterals`、`scanThreeParams`、`LintThemeFinding` | `schema`、`typescript`（AST） | 不裁决（G3a/G29 在 L4 自己重跑） |
| `src/css-scan.ts` | `DET-005`：CSS animation/transition | `scanCssMotion` | `postcss` | 不改写 CSS |
| `src/det-scan.ts` | `DET-001/002/003/008` | `scanDeterminism`、`DetFinding` | `typescript` | 不扫 `node_modules`（架构 4.4 边界） |
| `src/adapters/index.ts` | adapter 契约与注册 | `Adapter`、`registerAdapter`、`getAdapter(modality)` | `schema` | 不允许组件自选 adapter |
| `src/adapters/dom.ts` | DOM/CSS/SVG 通道 | `domAdapter`、`ctxStyle`、`ctxFillDom` | `schema` | 不自动播放 CSS 动画 |
| `src/adapters/pixi.ts` | Pixi 通道 | `pixiAdapter`、`ctxFillPixi`、`ctxStrokePixi`、`ctxTextPixi` | `schema` | 不启动 ticker |
| `src/adapters/three.ts` | three 通道 | `threeAdapter`、`ctxMaterial`、`ctxLight`、`ctxPost` | `schema` | 不做每帧 rAF 自走 |
| `src/primitives.ts` | 扩展点 1：`registerAtom`（adapter 原语） | `registerAtom`、`PrimitiveRegistry` | `schema` | 不产生可编排实例（§3.5 分工表） |

### 1.7 `packages/runtime`（L5）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/index.ts` | 渲染门面 | `renderFrames(artifact, plan, opts): Promise<FrameStageResult>` | 下列 | 不判画面对不对 |
| `src/chrome-lock.ts` | 锁定值与环境变量优先级 | `LOCKED_VERSIONS`、`resolveBrowserPath(env): {path, varName}`、`BROWSER_PATH_VARS` | `schema` | 不自行探测 GPU（架构 8.5） |
| `src/argv.ts` | **唯一 argv 构造点**（G11c 读它） | `buildHyperframesArgv(opts): string[]`、`REQUIRED_FLAGS`、`EnvDriftPolicy` | `schema` | 不接受调用者追加任意参数 |
| `src/driver.ts` | 起进程、收 exit/log | `spawnHyperframes(argv, opts): Promise<DriverResult>` | `node:child_process` | 不解析业务错误（交 G12） |
| `src/capture.ts` | 帧目录扫描与命名连续性 | `scanFrames(dir): FrameSet` | `node:fs` | 不比对像素 |
| `src/watchdog.ts` | 超时与 stall（`timingObserved`） | `watchFrames(fs, policy): Promise<WatchResult>`、`computeTimingObserved` | `node:fs` | 不读 L5 自报的 timing |
| `src/meta.ts` | **v0.2 新增**：解析宿主结构化 render 元数据 | `parseRenderMeta(path): RenderMetaEvent[]`、`latestByStatus` | `node:fs` | 不回退猜测：元数据缺失就返回空数组，由 G12/G15 判 `needs-evidence` |
| `src/requests.ts` | 服务器访问日志 → `requests[]` | `parseAccessLog(path): RequestRecord[]` | `node:fs` | 不读页面侧 PerformanceObserver 作权威 |
| `src/render-env.ts` | `RenderEnv` 采集与参数分类 | `collectRenderEnv(probe, argv): RenderEnv`、`classifyFlags` | `schema` | 不比较 hostDerived（只记录） |
| `src/probe.ts` | 探针段（G8、G11b 的数据源） | `probePage(artifact, opts): Promise<ProbeReport>` | `driver` | 不渲帧 |
| ~~`src/theme-guard.ts`~~（**不存在**） | `G3b`：越权读计数由 `compiler/src/host-template.ts` 注入的 Proxy guard 记录，由 `runtime/src/index.ts` 解析日志 | 无单独模块 | 无 | 不修改 theme 值；**哨兵** `__renderSdk:theme-guard-channel` 由宿主 bootstrap 打印，无哨兵即观测缺失 |

### 1.8 `packages/postprocess` / `validator` / `gates` / `cli`

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `postprocess/src/index.ts` | L6 门面 | `postprocess(input): Promise<MediaStageResult>` | 下列 | 不回写帧 |
| `postprocess/src/ffmpeg.ts` | `ProcessRunner`（唯一执行外部工具处） | `runTool(cmd, args): Promise<ToolResult>`、`toolVersion(cmd)` | `node:child_process` | 不拼 shell 字符串（数组传参） |
| `postprocess/src/loudnorm.ts` | 两遍 `loudnorm` + `alimiter` | `normalizeAudio(in, target): Promise<AudioPass`>` | `ffmpeg.ts` | 不把 input/output 估计当结果 |
| `postprocess/src/mux.ts` | 封装 | `mux(frames, audio, encodeSpec): Promise<string>` | `ffmpeg.ts` | 不改 `encodeSpec` |
| `postprocess/src/probe.ts` | `ffprobe` → `MediaProbe`（X） | `probeMedia(path): Promise<MediaProbe`>` | `ffmpeg.ts` | 不推导结论 |
| `postprocess/src/measure.ts` | 解码复测 LUFS/TP/静音（X） | `measureAudio(path): Promise<AudioMeasurement`>` | `ffmpeg.ts` | 不读 loudnorm 估计值 |
| `validator/src/index.ts` | L7 门面 | `validateOutput(input): Promise<ValidationReport>` | 下列 | 不改产物（架构 1.3 硬规则） |
| `validator/src/frame-source.ts` | 顺序只读帧源 | `openFrameSource(dir): AsyncIterable<FrameRef>` | `node:fs` | 不缓存整段（架构 9.4） |
| `validator/src/scan.ts` | 单遍扫描 → NDJSON | `scanSequence(src, regions): Promise<ScanSummary>` | `frame-source`、`pngjs` | 不回扫、不存 RGBA 全段 |
| `validator/src/rules/{int,dfr,blk,cut,col,aud,rep,att}.ts` | 规则实现 | `ruleInt`…`ruleAtt`，每个 `(input) => RuleResult[]` | `schema` | 不修改 `thresholds` |
| `validator/src/attribute.ts` | 归因到最内层 | `attribute(frame, attribution, plan): ObjectRef` | `schema` | 不就近归属 |
| `validator/src/thresholds.ts` | 生效阈值解析 | `resolveThresholds(plan, manifests): EffectiveThresholds`、`ThresholdSource` | `schema` | 不设默认值（默认在 gates/thresholds-policy） |
| `validator/src/selfcheck.ts` | `VAL-SELF-001` | `selfError(e): RuleResult` | `schema` | 不把工具异常报成内容不合格 |
| `gates/src/index.ts` | 门禁门面 | `runGates(stage, ctx): Promise<GateVerdict[]>` | 下列 | 不修改任何产物 |
| `gates/src/registry.ts` | 29 道门的清单与执行顺序 | `GATE_IDS`、`gatesForStage(stage)` | `schema` | 不与 `RenderPlan.gates` 脱钩（G31 校验） |
| `gates/src/messages.ts` | 7.3 模板与 ruleId 枚举 | `formatGateError(v): string`、`RULE_CATEGORIES`、`ruleId` | `schema` | 不做裁决 |
| `gates/src/waivers.ts` | 三要素 waiver | `checkWaiver(w): WaiverCheck` | `schema` | 不自动延期 |
| `gates/src/thresholds-policy.ts` | `needs-threshold` 产生的唯一处 | `effectiveOrDefault(name, ctx): ThresholdDecision` | `schema` | 不静默用 0 |
| `gates/src/{pre,probe,mid,post,publish}/gNN-*.ts` | 每道门一个文件 | 见 §4.3 | `schema`、对应层产物类型 | 不 import L1–L7 的业务模块（只读产物） |
| `cli/src/index.ts` | `bin` | `main(argv): Promise<number>` | `sdk` | 不实现阶段逻辑 |
| `cli/src/commands/*.ts` | 五个入口薄壳 | `declareCmd`…`fullCmd` | `sdk` | 不自行拼装 HTML |
| `cli/src/output/{human,json}.ts` | 输出格式 | `renderHuman(result)`、`renderJson(result)` | `schema` | 不吞 `GateError`（架构 2/L0） |
| `cli/src/exit-codes.ts` | 退出码 | `ExitCode` | 无 | 不与失败语义脱钩（§3.11 映射） |

### 1.9 依赖方向：可执行形式

架构 1.3 的五条硬规则落成 5 条 `forbidden`；本文再补 3 条（`no-sdk-imports-components`、`no-gates-imports-sdk`、`no-runtime-validator-cross`）→ **合计 8 条**，与 `UT-DEP-01..08` 一一对应（v0.1 写成「5 条 + 1 条 allowed」而代码块给了 6 条，条数口径自相矛盾，v0.2 统一）。CI 跑 `npx depcruise --config .dependency-cruiser.cjs packages components`，违规即失败：

```js
// 摘要：完整规则见实现；每条对应架构 1.3 的一行
forbidden: [
  { name: 'no-postprocess-writes-frames', from: { path: '^packages/postprocess' }, to: { path: '^packages/(runtime|validator)' } },
  { name: 'no-validator-mutates',        from: { path: '^packages/validator' }, to: { path: '^packages/(compiler|runtime|postprocess)' } },
  { name: 'no-component-imports-runtime',from: { path: '^components' },          to: { path: '^packages/(runtime|postprocess|validator)' } },
  { name: 'no-layer-imports-gates',      from: { path: '^packages/(sdk|compiler|runtime|postprocess|validator|registry|cli)' }, to: { path: '^packages/gates' } },
  { name: 'no-assets-see-project',       from: { path: '^packages/(registry/src/loader|compiler/src/closure)' }, to: { path: '^packages/schema/src/project' } },
  { name: 'no-sdk-imports-components',   from: { path: '^packages' }, to: { path: '^components' } },
]
```

补充两条本文新增的硬规则（架构未写，但缺了会破 1.3 的意图）：

| 规则 | 理由 | 用例 |
|---|---|---|
| `sdk` 不得被 `gates` 依赖（双向禁入） | 门禁若 import sdk 就能拿到编译中间态，「只读产物」退化为「读内存」 | `UT-DEP-07` |
| `runtime` 不得 import `validator`；`validator` 不得 import `runtime` | G22 的独立性来源是「新 browser 实例重渲」，两条路径交叉会让「谁重渲」不可辨 | `UT-DEP-08` |

### 1.10 五个扩展点的落点与强制手段

| # | 扩展点 | 落点 | 注册符号 | 强制手段 | 违规用例 |
|---|---|---|---|---|---|
| 1 | 原子能力 | `compiler/src/primitives.ts` + `adapters/*` | `registerAtom(name, fn)` | 原语**不得**出现在 timeline；G4 检查 `components[].id` 必须能在 registry 解析到 `granularity∈{atom,asset,effect,shot,segment,layout,dataviz,hud}` 的 manifest（原语无 manifest，因此天然不能进 timeline） | `GT-G04-07` |
| 2 | 组件注册 | `registry/src/index.ts`（Node 侧）+ `runtime-loader.ts`（浏览器侧） | `registerComponent` / `__renderSdk.register` | 与内置同一 schema、同一 G2/G3/G4/G25；无特权通道（架构 5.7） | `CT-REG-03` |
| 3 | 主题包 | `themes/<id>/theme.json` | 无代码符号，纯数据 + `ThemeManifest` | G3a 校验 token 闭包；G29 扫组件库 | `GT-G03-04` |
| 4 | Validator 规则 | `validator/src/rules/custom-*.ts`，id 必须 `VAL-CUSTOM-*` | `registerRule(rule)` | 内置 id 只读；命名空间冲突即失败 | `UT-VAL-11` |
| 5 | 渲染后端 | `runtime/src/index.ts` 的 `RenderBackend` 接口 | `registerBackend(backend)` | 必须实现帧语义、fingerprint 字段、请求日志三项；缺一即拒绝注册 | `UT-RT-12` |

```ts
// packages/runtime/src/index.ts —— 扩展点 5 的契约形状
export interface RenderBackend {
  readonly id: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'   // 架构 8.2 rasterBackend 取值
  readonly flags: { backend: string[]; hostDerived: string[] }      // chromeFlagsBackend / hostDerivedFlags 的来源
  render(artifact: BuildArtifact, plan: RenderPlan, opts: BackendOpts): Promise<FrameStageResult>
  probe?(artifact: BuildArtifact): Promise<ProbeReport>              // 可选：node-skia 无探针
  captureMode(): 'beginframe' | 'screenshot' | 'n/a'
}
```

**node-skia 的落法**〔待裁决 D2〕：只提供 `RenderBackend` 的空实现骨架 + `readonly id: 'node-skia'`，`render` 抛 `RefuseError('BACKEND-NOT-IN-V1')`。这样「接口留了、能力不承诺」（架构 8.4 末段），且若 D2 裁「进 v1」，只需补实现，不动架构。

### 1.11 构建、测试与发布形态

| 项 | 决定 | 理由 |
|---|---|---|
| 模块格式 | 纯 ESM（`"type": "module"`） | 浏览器与 Node 同一份源码；避免 CJS/ESM 双入口带来的行为差异 |
| 语言 | TypeScript strict，`noUncheckedIndexedAccess: true`，`exactOptionalPropertyTypes: **false**`（2026-12-08 按实现更正；原文档写 true） | 文档原意是让「显式 undefined」与「未提供」在类型层可区分；实现取 false，该区别改由 zod `strictObject` 的运行期校验承担。**这是契约语义上的已知差异**：是否改回 true 属代码决策，未在本轮改动 |
| 编译 | `tsc -p tsconfig.json`（单配置、`noEmit: true`），**不产出 dist**，不做 bundle 分发 | 私有仓、本机工具（架构裁决 4）；运行时靠 `node --experimental-strip-types` 直跑 TS。原文档写 `tsc -b` + 10 个 project references，与实现不符 |
| 包导出 | 每包 `exports: { ".": "./src/index.ts", "./*": "./src/*.ts" }`（直指源码，无 dist） | 同仓内用 node 的 strip-types 直接解析；原文档写 `./dist/*.js`，与实现不符 |
| 依赖 | 运行依赖进 `dependencies`（`zod`/`ajv`/`esbuild`/`typescript`/`postcss`/`pngjs`）；宿主类（`hyperframes`/`three`/`pixi.js`/`pixi-filters`/`gsap`）进 `devDependencies` 且**不进分发包** | 架构 10.4：「会不会被交给别人」；宿主只作本机工具（裁决 4） |
| 版本 | 三处版本号 `SCHEMA_VERSION`/`PLAN_VERSION`/`MANIFEST_VERSION` + `package.json` 的 `version`；CI 断言四者关系（G30） | 架构 3.3.1「只允许增不允许语义变更，须升 planVersion」 |
| 测试命令 | `npm test`（unit+contract）、`npm run test:gates`（真渲染；契约矩阵 4 路有界并发，时序门独占，见 §4.6）、`npm run test:e2e`（需 Chrome + ffmpeg）、`npm run test:silent`（SIL 期望矩阵）、`npm run test:contract`、`npm run depcruise`、`npm run spec:sync`、`npm run md:lint`、`npm run registry:index`。**不存在 `test:regression`，也不存在 `tests/regression/`**；G27 的回归报告改由调用者以 `--regression-report` 提供（缺省 `registry/regression-report.json`） | §6 分层；原文档列的 `test:regression` 从未实现 |
| 文档自检 | `npm run md:lint`（即 `node tools/md-table-lint.mjs`，无参数，扫仓库根七份 `.md`；`docs/` 目录不存在） | DEBATE R5-a：表格列数错位会让判据整行失效 |

**层级禁入由谁承担（2026-12-08 更正）**：原文档说由 ESLint `no-restricted-imports` 承担；实现里由 `dependency-cruiser`（`.dependency-cruiser.cjs`，118 条规则中的 9 条 forbidden）承担，**刻意不重复配置**，否则两套判据会漂移。仓库当前没有 `.eslintrc.cjs`。

**工具链（2026-12-08 已合入 main，以下为落地现状）**：`package.json` 实际提供 6 个命令 —— `typecheck`（`tsc -p tsconfig.json --noEmit`）、`lint`（`eslint .`）、`lint:fix`（`eslint . --fix`）、`format`（`prettier --write "**/*.{ts,mts,cts,js,mjs,cjs}"`）、`format:check`（同一 glob 的 `--check`）、`verify`（`typecheck → lint → format:check → depcruise → spec:sync → md:lint` 串联，不含测试）。
配置文件与固定项：`eslint.config.js`（ESLint 10 flat config + `typescript-eslint` 8 `recommended`，不是 `.eslintrc.cjs`）、`.prettierrc.json`（`semi:false` / `singleQuote` / `printWidth:120` / `trailingComma:"none"` / `objectWrap:"preserve"`）、`.prettierignore`（锚定根目录排除 `/fixtures/`、`/registry/`、`/out/`、`*.md`、`package-lock.json`；未锚定的同名目录会误伤 `packages/registry/**`，2026-12-08 已修）、`.editorconfig`、`.gitattributes`、`.nvmrc`（26.8.1）；`package.json` 增 `engines.node >= 22.18.0` 与 `packageManager: npm@12.2.2`，devDependencies 增 `prettier` / `eslint` / `@eslint/js` / `typescript-eslint` / `globals`。
两条落地取舍：① 层级禁入仍只由 depcruise 承担，ESLint 不配 `no-restricted-imports`（见上一节）；② `format` 单次调用即可让已收敛仓库通过 `format:check`，但 Prettier 对「返回对象类型的函数签名」一类构造首轮输出不幂等，首次把这类新文件纳入时可能需要再跑一次。

**`tsconfig.json` 的 include 有一处空操作**：`"tools/**/*.mjs"` 在 `allowJs` 未开启（=false）时不会被编译，属代码侧小瑕疵，本轮只记录不改。

### 1.12 `components/` 与 `themes/` 的落法

```
components/shots/title-push/
  manifest.json          # 16 字段（架构 5.2），G4/G25 的唯一输入
  src/index.ts           # export default defineComponent({ mount, drawAt, unmount? })
  assets/                # 可选；按 content hash 寻址
themes/dark-grid/
  theme.json             # { id, primitives, semantic, variants }
  license.json           # 字体等资产许可（若主题带字体）
```

| 约束 | 强制点 | 用例 |
|---|---|---|
| 组件目录名 == `manifest.id` 的点分末段 | G25 `PUB-MANIFEST-ID` | `CT-MANIFEST-02` |
| 组件源码不得 import `packages/*` | dependency-cruiser `no-sdk-imports-components` | `UT-DEP-06` |
| 跨组件共享代码只在 `components/shared/`，且被引用时计入声明资产 | G24 `REQ-UNDECLARED` | `GT-G24-03` |
| 主题必须提供全部 semantic token | G3a `THEME-UNRESOLVED` | `GR-G03-02` |
| 组件必须声明 `themeTokens.consumes` 且跨 ≥2 主题通过 | G3a、G25 `PUB-CONTRACT-TEST` | `CT-THEME-02` |

## 2. 共享契约与类型

### 2.1 裁决模型（架构 7.2 的 TS 形态）

```ts
// packages/schema/src/verdict.ts
export type GateId =
  | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7' | 'G8' | 'G9' | 'G10' | 'G11' | 'G12'
  | 'G14' | 'G15' | 'G17' | 'G18' | 'G19' | 'G20' | 'G21' | 'G22' | 'G23' | 'G24'
  | 'G25' | 'G26' | 'G27' | 'G28' | 'G29' | 'G30' | 'G31'
// G13/G16 不在联合里：它们已并入 G11c/G4，且编号不复用（架构 7.2）。试图构造 'G13' 是类型错误。

export type GateStatus =
  | 'pass' | 'warn' | 'block'
  | 'not-implemented' | 'needs-threshold' | 'needs-evidence'

export type InputTrust = 'B' | 'S' | 'X' | 'D'

export type GateStage = 'A' | 'B' | 'C' | 'M' | 'P' | 'PUB'
// A 静态 / B 构造期 / C 探针 / M 渲染中 / P 渲染后 / PUB 发布（架构 7.4–7.7）

export type FailSemantic = 'F1' | 'F2' | 'F3' | 'F4'

export type ObjectKind =
  | 'project' | 'component' | 'instance' | 'asset' | 'frame-range' | 'media' | 'env' | 'gate'

export interface GateVerdict {
  gateId: GateId
  ruleId: string                 // <gateId>/<CATEGORY>-<DETAIL>，CATEGORY 见 RULE_CATEGORIES 封闭枚举
  status: GateStatus
  inputTrust?: InputTrust[]      // 该门禁本次结论实际依赖的全部输入等级（多输入时全列）
  objectKind: ObjectKind
  objectId: string               // component 必须 id@version；frame-range 必须 'frames 120-239'
  field?: string                 // 调用者能改的位置，如 'manifest.inputs[0].maxLength'
  current?: string
  limit?: string
  remediation?: string           // 「动词 + 对象 + 目标值」
  evidence?: string              // 四种合法形态见 2.2
  measuredBy?: string            // '<tool>@<version>'
  stage: GateStage
  durationMs?: number
  semantic: FailSemantic         // pass/warn 也标（F1 默认，warn=F4）
}

export interface GateError extends GateVerdict { status: 'block' | 'needs-threshold' | 'needs-evidence' }
```

三条**必须由类型或运行期断言守住**的规则（否则架构 7.2 的意图落空）：

| 规则 | 守住方式 | 用例 |
|---|---|---|
| `status==='pass'` 且 `inputTrust` 含 `'S'` 时，必须同时存在一条同 `ruleId` 前缀的 B 类复核结论 | `runGates` 在汇总阶段做交叉检查，违反即把该 verdict 降为 `needs-evidence` 并追加 `ruleId: GATE-TRUST-DOWNGRADE` | `UT-GATE-03` |
| `status==='block'` 必须有 `remediation`，且不得是无对象短语（`please check`、`fix the issue`、`检查一下` 三者任一命中即失败） | `formatGateError` 抛 `InternalError` | `UT-GATE-04` |
| `status==='warn'` 的 `ruleId` 必须在封闭白名单内（每条白名单项写明「为什么它不影响承诺边界」） | `registry.ts` 的白名单常量 | `UT-GATE-05` |

### 2.2 消息格式（架构 7.3 的可执行形式）

```
[<gateId>/<ruleId>] object=<kind>:<id> field=<path> current=<v> limit=<v> remediation=<action> evidence=<ref> measuredBy=<tool@version>
```

| `evidence` 形态 | 适用 | 生成者 | 示例 |
|---|---|---|---|
| `<file>#<JSON pointer>` | 产物类 | 门禁自身 | `out/plan.json#/components/12` |
| `<file>:<line>` | 源码类 | 静态扫描 | `components/shots/x/src/index.ts:41` |
| `<file>` | 整份日志/报告 | 日志类 | `out/hyperframes.log` |
| `<file>#L<offset>` | 日志偏移 | X 类 | `out/hyperframes.log#L1832` |

`current` 超 64 字符截断为 `"<前 61 字符>…"` 并追加 `(len=N)`；对象型值必须 `stableStringify` 后再截断，禁止 `[object Object]`（架构 7.3 反例）。**格式化是纯函数**，实现位置 `gates/src/messages.ts`，测试 `UT-GATE-01/02`（含 29 个真实样例的快照）。

### 2.3 三份冻结契约的 TS 形态

#### 2.3.1 `RenderPlan`（架构 3.3.1，字段只增不改语义）

```ts
export interface RenderPlan {
  planVersion: string
  sdkVersion: string
  fps: number
  compositionId: string         // v0.2 补：G6-a 的比对基准（v0.1 引用 `plan.compositionId` 却未定义）
  compositionWidth: number      // 合成尺寸：偶数，>= 320（G1）；写进 data-width（G6-b）
  compositionHeight: number     // 同上；**与输出尺寸解耦**（宿主 --resolution 改 deviceScaleFactor，见 §3.7）
  outputWidth: number           // 输出帧尺寸：G14②/G17① 的比对基准；= 合成尺寸 或 预设的对应尺寸
  outputHeight: number
  reproStrategy: 'self-compare' | 'registered-baseline' | 'none'  // v0.2 补；**2026-12-08 默认改为 'none'**（G22 退役，不再默认渲两次）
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
  roundingLog: RoundingLogEntry[]   // S1 的秒->帧舍入记录（架构 4.1）
}

// v0.2 在 RenderPlan 上新增 4 个字段（`compositionId`/`outputWidth`/`outputHeight`/`reproStrategy`）与 1 处拆分
// （v0.1 的 `width`/`height` → `compositionWidth`/`compositionHeight` + 输出尺寸）。
// 按架构 3.3.1「只允许增字段、语义变更须升 planVersion」：**这几个字段使 PLAN_VERSION 从 0.1.0 升为 0.2.0**，
// 旧 plan 必须被 G30 拒绝或显式迁移（§4.3 G30③），不得「尽力解析」。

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
}
```

#### 2.3.2 `BuildArtifact`（架构 3.3.2）

```ts
export interface BuildArtifact {
  readonly [artifactBrand]: true          // 私有 brand：调用者无法构造（架构 11.2）
  planDigest: string
  workDir: string
  entry: string                            // index.html 绝对路径
  structureFacts: StructureFacts
  injectedResources: InjectedResource[]
  lintFindings: LintFinding[]              // 只作与 L4 自跑结果的交叉比对，不作裁决证据（架构 3.3.2）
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

#### 2.3.3 `OutputArtifact`（架构 3.3.3）

```ts
export interface OutputArtifact {
  frames?: FrameSet
  renderEnv: RenderEnv
  renderLog: { path: string; patterns: LogPatternHit[] }
  requests: RequestRecord[]                // 服务器访问日志为准（架构 5.5 层三）
  media?: { path: string; probe: MediaProbe; audio: AudioMeasurement }
  timingObserved?: TimingObserved          // L4 从 mtime 独立重算（B）
  timingReported?: TimingReported          // L5 自报，仅对照
}

export interface FrameSet {
  dir: string
  count: number
  sizes: Array<{ frame: number; width: number; height: number }>
  naming: { pattern: 'frame_%06d.png'; first: number; last: number; gaps: number[] }
  // v0.2：两个 hash 不可互替（质询 B3）
  frameFileSha256?: string[]               // sha256(PNG 文件字节)；G22/C1 的唯一依据（H2 承诺「无损 PNG 逐位」）
  framePixelSha256?: string[]              // sha256(解码后 RGBA 原始像素)；G18 死帧判定的唯一依据
}
// 两者都惰性计算：G22 只用 frameFileSha256；G18 只用 framePixelSha256。
// 为什么不能合并：PNG 无损，但「同像素必同字节」不成立（tEXt/iCCP 等块可随编码器变化）；
// 反过来「同字节必同像素」成立却不充分——用文件 hash 判死帧会漏掉「像素相同、块不同」的静止帧。
// 用例：UT-VAL-12（同像素不同块 → 文件 hash 不等、像素 hash 相等）。

export interface RenderEnv {
  chromeVersion: string
  chromeFlagsBackend: string[]             // 只含后端决定项（架构 8.5 规则 2）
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
  granularityNs: number                    // 实测文件系统粒度；<1e6 视为可信（架构 7.12 盲区）
  intervalsMs: number[]                    // 相邻帧 mtime 差
  maxGapMs: number
  totalMs: number
}
#### 2.3.4 v0.2 新增的三个类型（v0.1 引用但从未定义）

v0.1 在 §1.7/§4.2 引用 `ProbeReport`（G8/G11b 的输入）与 `Capabilities`（manifest 与 plan 共用），却没给类型定义；`RenderMetaEvent` 是 v0.2 新引入的宿主结构化观测。三者在此冻结。

```ts
// packages/schema/src/probe.ts
export interface ProbeReport {
  capturedAt: string                        // ISO
  chromeVersion: string
  webglContextCreated: boolean              // G11b 的硬证据（架构 12.5 风险的唯一可观测项）
  fonts: {
    readyResolved: boolean                  // document.fonts.ready 是否 resolve（**不足以证明字体可用**，见 §4.3 G8）
    readyMs: number
    families: Array<{ family: string; status: 'loaded' | 'error' | 'loading' | 'unloaded'; checkOk: boolean }>
    // checkOk = document.fonts.check('16px "<family>"')；false 即「该族实际发生回退」
  }
  readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number }>
  images: Array<{ src: string; naturalWidth: number; naturalHeight: number }>
  pendingRequests: string[]                 // 仅辅助信号，不作唯一判据
  timedOut: boolean
}

// packages/schema/src/meta.ts —— 宿主结构化 render 元数据（v0.2 新增输入）
// 〔源码〕dist/render-LVPNHU3C.js:1640-1660 定义了这些字段的读取（metaString(meta,...)）
// 〔实测 2026-12-08〕只有在 `--debug` 下才会打印：`[INFO] [Render:trace] {"renderJobId":...,"phase":"capture_strategy","status":"checkpoint",...}`；
//   默认参数与 `--json`（非 batch）下这些字段**一个都不出现**，所以 --debug 是 REQUIRED_FLAGS 的一员。
export interface RenderMetaEvent {
  status: 'start' | 'end' | 'checkpoint' | 'error'
  phase?: string
  captureMode?: string                      // 宿主自报的捕获模式（结构化，不是日志文本）
  captureOperation?: string
  forceScreenshot?: boolean                 // 宿主 trace 的「已解析为截图路径」标记；**实测在承诺参数下恒为 true**，只记录、不作判据
  framesCompleted?: number
  totalFrames?: number
  heartbeatIndex?: number                   // 宿主读取端有该字段，但 0.10.17 实测未发出；不得作为判据（用 framesCompleted）
  workerCount?: number
  compositionHash?: string
  elapsedMs?: number
  message?: string
}

// packages/schema/src/manifest.ts
export interface Capabilities {
  requiresWebGL: boolean
  requiresThree: boolean
  requiresPixi: boolean
  perFrameRender: boolean                   // DET-007 的适用范围
  // 明确不含 requiresWebGpu：宿主在 requiresWebGpu && allowSoftwareWebGpu 时会追加 WebGPU 启动参数
  // 〔源码〕dist/chunk-CJZDRHX3.js:2285-2293；H1 要求保持 WebGL，schema 层直接拒绝该字段
}
```

**为什么把元数据单列为输入**：v0.1 把宿主当成「自由文本日志 + 退出码」的黑盒，于是 G12 只能做正则禁令、G15 只能用 mtime 猜 stall。宿主其实已经输出结构化的 `status`/`captureMode`/`framesCompleted`/`heartbeatIndex`/`forceScreenshot`。接进来后：G12 的「白名单外新模式阻断」变成对 `status==='error'` 与 `forceScreenshot===true` 的枚举判定；G15 的 stall 可以用 `heartbeatIndex` 推进间隔（B 类，结构化）与 mtime 双源交叉。**这不改架构结论，只补上 v0.1 漏掉的可用输入**；文本日志降为交叉证据（X 类），不再是唯一判据。
```

### 2.4 契约字段专表（谁产出、谁消费、类型与取值范围）

架构 §3.4 要求「每个字段标明可信等级」，§3.3.1 又补了四个曾被遗漏的字段。下表把**架构点名的 8 个字段**逐项落实；这是本文与原架构之间最容易出现理解偏差的地方，因此给到「取值域 + 越界行为」。

| 字段 | 等级 | 产出方（文件） | 消费方 | 类型与取值域 | 越界/缺失行为 |
|---|---|---|---|---|---|
| `moduleDigest` | **B**（L4 从落盘 bundle 重算） | `compiler/src/bundle.ts` 先算；G4/G22 用 `sha256Hex(读落盘 bundle)` 重算 | G4（组件同一性）、fingerprint `moduleDigest`、G22（判「同输入」） | `string`，sha256 小写 hex，64 字符 | 缺失 → `G4/COMP-DIGEST-MISSING` 阻断；重算不等 → `G4/COMP-DIGEST-MISMATCH` 阻断。**取值范围必须定死为「该组件在 L3 输出的单文件 bundle 文本」**、不含 sourcemap、不含时间戳。**〔建议口径·待确认〕**：范围 = L3 输出的单文件 bundle 文本是本文实现口径，**不是裁决**（架构 12.2 第 4 项仍属未解决，见 §7.2 第 3 条）；用户确认后只替换 `compiler/src/bundle.ts` 的 `moduleDigestOf` 一处 |
| `encodeSpec` | **B**（值来自 plan，落盘可由 ffprobe 复核） | `sdk/normalize.ts` 从 `Project.encode` + 默认 profile 生成 | G17（八项比对）、L6 `mux` | `{ codec: h264 或 hevc; pix_fmt: yuv420p 或 yuv422p 或 yuv444p; colorPrimaries: bt709 或 bt2020; colorTransfer: bt709 或 smpte2084; colorMatrix: bt709 或 bt2020nc; streamLayout: video+audio 或 video }` | 缺失 → `G17/INT-SPEC-MISSING` 阻断（v0.1 的判据当时无字段可读） |
| `timingObserved` | **B**（L4 从帧文件 mtime 重算） | `runtime/src/watchdog.ts` 采集，但**由 L4 重新 stat 一遍生成**，不读 L5 的 `timingReported` | G15（stall 与总时长） | `TimingObserved`；`intervalsMs` 长度 = 帧数-1；`granularityNs` 实测 | `granularityNs ≥ 1e6` → `G15/STALL-GRANULARITY` 转 `needs-evidence` 并登记（盲区 7.12），不得误判为 pass |
| `granularity` | **S**（manifest 自报，但由 G4 从 `plan.components` 重算嵌套合法性） | 组件作者（`manifest.json`） | G4（嵌套/深度）、G25（分类规约）、fingerprint `registryDigest` | 8 值封闭枚举：`atom、asset、effect、shot、segment、layout、dataviz、hud` | 非法值 → `G4/COMP-SCHEMA` 阻断；`atom` 出现在非叶子位置 → `G4/COMP-DEPTH` 阻断 |
| `expect.kind` | **D**（声明基线），但期望值本身是 **B**（L4 从主题包重算） | 组件作者声明 `kind` 与参数；期望色由 `gates/post/g20` 从 `theme.json + overrides` 重算 | G20（每个采样区域）、G23（归因）、fingerprint（`notJudged` 进 fingerprint） | 判别式联合：`{kind:'solid', token}` ｜ `{kind:'ramp', from, to}` ｜ `{kind:'palette', tokens[], maxOutOfPalette}` ｜ `{kind:'effect'}` ｜ `{kind:'notJudged', reason}` | 区域无 `expect` → `G20/COL-NOTJUDGED-MISSING` 阻断；`kind` 未实现（v0.1 只有 solid）→ `G20/COL-KIND-UNSUPPORTED` 转 `needs-threshold`（不静默放过） |
| `chromeFlagsBackend[]` | **X**（探针实测回报） | `runtime/src/render-env.ts` `classifyFlags` | G11b（恰好等于预期集合）、fingerprint（参与相等比较）、G22 | `string[]`，元素形如 `--use-gl=angle`；**顺序无关，集合相等**。仅允许出现三类：`--use-gl=`*、`--use-angle=`*、`--enable-unsafe-swiftshader`、`--disable-gpu-compositing` | 不等 → `G11/ENV-FLAG-MISMATCH`：承诺模式阻断，`envDrift` 时降 C3 |
| `hostDerivedFlags[]` | **X**（只记录） | 同上 | fingerprint（**只记录不比较**）、G31（存在性） | `string[]`，只含真正随宿主资源漂移的项：`--force-gpu-mem-available-mb=*`、`--js-flags=*`、`getLowMemoryFlags()` 产物 | 缺失不阻断；**任何门禁不得据它判失败**（用例 `GR-G11-06` 专门造「hostDerived 变化」证明不误伤） |
| `captureModeActual` | **B**（宿主 trace 行，落盘可重读） | `runtime/src/meta.ts` 读 `[INFO] [Render:trace]` 的 `captureMode`（需 `--debug`）；缺失时退回日志解析（X，需正向 fixture） | G11b、fingerprint、G12 | `string`；**承诺模式期望 `screenshot`**〔实测〕，`beginframe` 与未知值视为异常 | ≠ `screenshot` → `G11/ENV-CAPTURE-MODE` 阻断；trace 行整体缺失 → 见 §2.5「通道未启用 vs 事件缺失」两分 |
| `captureModeRequested` | **B**（v0.2 新增产出规则） | `runtime/src/argv.ts` 的 `classifyCaptureMode(argv)`：`REQUIRED_FLAGS` 含 `--experimental-fast-capture=false` ⇒ **`screenshot`**（v0.2 按实测：宿主在该参数下自报 `captureMode: "screenshot"`；v0.1 的推导方向是反的）；未带该开关、走 drawElement/快照路径 ⇒ `beginframe`；显式 `--capture-mode screenshot` 或测试开关 ⇒ `screenshot` | G11b、fingerprint | `beginframe 或 screenshot` | 无规则可派生 → `InternalError('E_CAPTURE_MODE_UNSPECIFIED')`，不得默认 `beginframe` 后放行（v0.1 只定义了 `captureModeActual` 的产出方，`requested` 无产出规则，导致 G11b 的等值比较不可执行） |
| `fixedHostFlags[]` | **B**（v0.2 新增第三桶；来自锁定版本的常量表） | `runtime/src/render-env.ts` 的 `EXPECTED_FIXED_FLAGS`（`--force-color-profile=srgb`、`--font-render-hinting=none`、`--disable-lcd-text`、`--force-device-scale-factor=1`、`--autoplay-policy=no-user-gesture-required`…） | G11b（组内集合相等）、fingerprint（相等比较） | `string[]`，与 `LOCKED_VERSIONS` 同版本 | 组内多/少一项 → `G11/ENV-FIXED-FLAG-MISMATCH` 阻断；三类桶之外的参数 → `needs-evidence`（**不得静默丢弃**） |

补充三个「契约里有、架构没给产出规则」的字段，本文补齐（登记为 A1，见 §8）：

| 字段 | 等级 | 产出方 | 消费方 | 取值域 |
|---|---|---|---|---|
| `instanceSeed` | **B**（可从 `instancePath` 重算） | `registry/src/seed.ts` | G14/G22、组件 PRNG、fingerprint | `uint32`；`deriveInstanceSeed = trunc32(sha256(projectSeed + ':' + instancePath))` |
| `planVersion` | **S** | `sdk/normalize.ts` 写入常量 | G30、fingerprint | semver；与 `PLAN_VERSION` 不等时 G30 要求迁移说明或拒绝 |
| `status`（fingerprint） | **S**（由门禁结论推导） | `sdk/run.ts` 汇总时写入 | G31、publish 门禁、交付包 | `qualified 或 unverified`；**不允许第三种**（架构 8.2） |

### 2.5 B/S/X/D 的逐输入标注与「S 类复核配对表」

架构 3.4 只给了四处已确认可补的复核（G9/G6/G4/G7）。下表把它扩展为**逐门禁输入的全量表**——每道门读的每个输入都必须在此出现，未出现的新输入按 3.4 默认规则处理（未标注 = S 类，禁止 pass）。§4.3 的逐门卡片引用本表，不重复解释。

**v0.2 修正**：v0.1 自称「全量」但不全（缺 `ProbeReport`、`argv`、`report`、`ctx.raw` 计数、`sampleRegions`、`cuts`、`statfs`、contract test、lockfile diff、候选探针、三个版本号、发布包清单共 12 类）。按 v0.1 自己的降级规则，缺行输入一律 S 类且禁止 pass，这会让 G8/G19/G20/G23/G25/G27/G28/G29/G30/G31 永久 `needs-evidence`，进而撞 G31(5) 无法交付。**本条不是文字补全，是解除自锁**。机械保证见下表之后的 `UT-GATE-07`。

| 输入 | 等级 | 来源 | 已配的 B 类复核（若为 S） | 复核实现位置 | 未配复核的后果 |
|---|---|---|---|---|---|
| `Project` 原始对象 | B | 调用者输入（落盘可重读） | — | — | — |
| `NormalizedProject` | B | 归一化结果，可重算 | — | `sdk/normalize.ts` 幂等：`normalize(normalize(x)) == normalize(x)`，用例 `UT-SDK-02` | — |
| `structureFacts` | S | 编译器自报 | 从落盘 `index.html` 复扫（G6） | `gates/pre/g06.ts` `rescanHostHtml` | 无复核则 G6 不得 pass（架构已裁） |
| `injectedResources[]` | S | 编译器自报 | 从落盘 HTML/CSS/JS 重扫 URL 集合（G9） | `gates/pre/g09.ts` `scanDiskRefs` | 同上 |
| `lintFindings[]` | S | 编译器自报 | **不作裁决证据**；L4 自跑 lint（G7） | `gates/pre/g07.ts` 调 `hyperframes lint` | 只作交叉比对，不一致记 `G7/LINT-CROSSWARN`（warn） |
| `frameAttribution` | S | 计划期计算 | 从 `plan.components[]` 重算（G4） | `gates/pre/g04.ts` `recomputeAttribution` | 无复核则 G4 不得 pass |
| `themeResolved` | S | 编译器注入 | 从主题包 + overrides 独立重算（G3a、G20） | `gates/pre/g03.ts`、`gates/post/g20.ts` `recomputeTheme`（共用 `compiler/src/theme-resolve.ts` 的纯函数，但**输入只取主题包**，不读 artifact） | 同上 |
| `componentClosure[]` | S | 编译器自报 | 从落盘 bundle 目录重算 id/moduleDigest（G4）；bundle 内 import 扫描（G25） | `gates/pre/g04.ts`、`gates/publish/g25.ts` | 同上 |
| `assetFiles[]` | S | 编译器自报 | 重算落盘 sha256/bytes（G5） | `gates/pre/g05.ts` | 同上 |
| PNG 帧字节 | B | 落盘 | — | — | — |
| 帧文件 mtime | B | 落盘 stat | — | — | 粒度粗则 `needs-evidence`（见 2.4） |
| 打包后 bundle 文本 | B | 落盘 | — | — | — |
| `renderLog` 文本 | X | 宿主产物 | 需正向 fixture 证明锁定版本会发出该字符串（§6.3） | `fixtures/gates/g12/positive-log.txt` | 无正向 fixture 则该否定断言不得 pass，状态 `needs-evidence` |
| `ffprobe` 输出 | X | ffprobe 8.0.1 | 同上（`fixtures/gates/g17/positive-probe.json`） | `fixtures/gates/g17/` | 同上 |
| 服务器访问日志 | X | 宿主本地服务器 | 同上（`fixtures/gates/g24/positive-access.log`） | `fixtures/gates/g24/` | 同上 |
| 退出码/退出信号 | X | 进程 | 同上（`fixtures/gates/g12/positive-exit.txt`） | `fixtures/gates/g12/` | 同上 |
| `thresholds` | D | 调用者/组件声明 | 必须有声明豁免通道 + 进 fingerprint | 见 2.6 | 无通道的阈值走 `needs-threshold`（色差、LUFS/TP） |
| `acceptance.*` | D | 组件作者 | 合理性约束 + G23 归因 + fingerprint | `registry/src/validate-manifest.ts` `checkAcceptance` | 缺 `acceptance` 的组件拒绝入库（G25） |
| `expectedBlack[]` | D | 调用者 | 必须带 `reason`；G18 只豁免其覆盖的区间 | `gates/post/g18.ts` | 无 `reason` 的区间不豁免（阻断） |
| `ProbeReport` | **X** | `runtime/src/probe.ts`（Chrome 内探针） | G8 全部判据、G11b 的 `webglContextCreated` | 见 §2.3.4；`webglContextCreated` 必须为布尔真值才算证据 | 字段缺失 → `needs-evidence`（不得当 false 判）；`timedOut:true` → 全部子判据转 `needs-evidence` |
| `RenderMetaEvent[]` | **X**（结构化，非自由文本） | `runtime/src/meta.ts` 解析 `--debug` 的 `[INFO] [Render:trace]` 行；正向 fixture = 一次真实 render 的 trace（本机实测已取得） | G12（`status`/`phase`）、G15（`framesCompleted` 推进）、G11b（`captureMode`） | 见 §2.3.4 | **两分**：argv 不含 `--debug`（通道未启用）→ `G11c` 阻断；argv 含但 trace 缺失/截断 → `needs-evidence`。不得合并成一种，否则「缺失即 needs-evidence」在通道未启用时会自锁 |
| `argv`（将发给宿主的参数数组） | **B** | `runtime/src/argv.ts` `buildHyperframesArgv` 的返回值 | G11c（四项硬断言）、fingerprint | `string[]`，唯一产源 | 任何绕过该函数的参数追加 → `UT-RT-01` 失败（单测层，不进运行期） |
| `plan.gates` | **B** | `sdk/normalize.ts` 按 `entry` 写入 | G31(1)（跳门判定） | `GateId[]` | 为空 → `G31/DELIVER-GATE-SKIP`；`entry` 本身也进 `RunManifest.entry`（v0.2 补，见 §8 A16） |
| `report.rules[]` | **S** | `validator` 自报 | G23（归因完备） | `RuleResult[]`，每条带 `objectRef` | 无 `objectRef` 即 `G23/ATTR-MISSING`；G23 同时从 `plan.components` 重算归因表做交叉 |
| `fingerprint` 逐字段 | **S**（逐字段断言，交叉来源是 `plan.gates` 与 `RunManifest`） | `sdk/run.ts` 的 `buildFingerprint` | G22（两份指纹比较）、G31(1)(2)(3)(4)(5) | 见 §2.7 | 任一字段缺失 → `G31/DELIVER-FINGERPRINT-INCOMPLETE`（v0.2 补 ruleId） |
| `ctx.raw` 调用计数 | **X** | 注入的计数桩 + 宿主哨兵 `__renderSdk:raw-calls-channel`，落盘 `raw-calls.json` | G29②（`=== 0` 或三要素 waiver） | `Array<{ instancePath: string; file: string; line: number; count: number }>`；`file:line` 由组件 inline sourcemap 从运行期栈帧映射，映射不到写 `file:'unmapped'` | 计数缺失（无哨兵）→ `needs-evidence`（不得当 0） |
| `themeOverrides` 及计数 | **D** | 调用者 | G29③④（只记录 + 必带 `reason`） | `{ digest: string; count: number; perToken: Record<string, number> }` | 缺 `reason` → `G29/OVERRIDE-NO-REASON`（记录项，不阻断） |
| 主题包原文 `theme.json` | **B** | registry | G3a（独立重算）、G20（期望色重算） | 见 §2.3 `Theme` | 不可读 → `G3/THEME-UNAVAILABLE`（转 `needs-evidence`） |
| `cuts[]` / `cutPointsDeclared` | **B / D** | 计划（B）／组件声明（D） | G19（双向比对）、G14（抽样点） | 见 §2.3.1；`kind` 取 `hard` 或 `dissolve` | 声明缺失 → G19 只判「多余切点」，不判「缺失」（避免无声明即阻断） |
| `sampleRegions[]` | **D** | 组件 `acceptance.colorDeviation` | G20 | 见 §2.4 `expect.kind` 行 | 区域缺 `expect` → `G20/COL-NOTJUDGED-MISSING` 阻断 |
| `statfs` 可用空间 | **B** | `node:fs` `statfs` | G10② | `bytes` | 取不到 → `needs-evidence`（不按「无限空间」放行） |
| contract test 报告 | **X** | `npm run test:contract` 产物 | G25④（跨 ≥2 主题 × ≥2 题材） | JSON，含每主题每题材的 pass/fail | 缺报告 → `G25/PUB-CONTRACT-MISSING` 阻断 |
| lockfile diff + 回归报告 | **X** | `git diff`（对本地 main 的 HEAD）+ 调用者提供的回归报告（`--regression-report`，缺省 `registry/regression-report.json`；**没有 `test:regression` 脚本**） | G27 | 见 §4.3 G27 | 有 diff 无报告 → 阻断；main 不可用时 → `needs-evidence` |
| 候选版本探针 + 回归报告 | **X** | `--candidate-version` 模式 | G28 | 含 `webglContextCreated` | 缺 `webglContextCreated` → 阻断（唯一硬证据） |
| `SCHEMA_VERSION`/`PLAN_VERSION`/`MANIFEST_VERSION` | **B** | `schema/src/version.ts` 常量 | G30①、fingerprint | semver 字符串 | 与 lockfile/package.json 不一致 → `G30/VERSION-DRIFT` 阻断 |
| 发布包文件清单 | **B** | 打包步骤落盘 | G26③（不可分发资产不得进包） | `string[]` 相对路径 | 清单缺失 → `G26/PUB-MANIFEST-MISSING` 阻断 |

**「缺失时状态」的落点**：本表最后一列「未配复核的后果」同时承担 X/D 类输入**缺失或不可解析时**的裁决（例如「log 读不到 → `needs-evidence`」「statfs 取不到 → `needs-evidence`」「计数缺失 → 不得当 0」）。默认规则：**任何观测类输入缺失 ⇒ `needs-evidence`，绝不 pass**；唯一例外是主判据已独立成立时的辅助信号（G8 的 pending 请求 → `warn`）。用户的 `--force` 可以把它转成 `unverified` 交付，但不可能变成 `qualified`。

**表格完备性的机械断言（v0.2 新增）**：`UT-GATE-07` 解析 §4.3 每张卡「输入」行的每一项（按 `、`/`；` 切分），要求它能在本表第一列找到匹配行（别名表 `tools/input-alias.json` 允许 `manifest`→`manifest.inputs[]` 这类同义词）；缺一项即测试失败。这条断言让「自称全量」变成可检验，而不是靠读文档的人相信。

**S 类降级规则的实现点**：`gates/src/index.ts` 的 `assertTrustSatisfied`。凡本次 `verdict.inputTrust` 含 `'S'` 且该 `ruleId` 在 §2.5 表中无复核行、或复核未执行（复核步骤抛错），一律把 `pass` 降为 `needs-evidence`，并在 `evidence` 写 `gates-spec:2.5/<input>`。**这是防「孤儿断言」的唯一机械保证**（架构 1.2 补充决定），用例 `UT-GATE-06`。

### 2.6 D 类的「声明豁免通道」与阈值三态

**口径（2026-12-08）**：D3 的正式值仍未裁决，表中「默认值」是**策略默认（policy-default）**，报告里的 `thresholdSource` 会区分 `project` / `policy-default` / `missing` 三态；**不得**把 policy-default 当成「已裁决的正式值」。色差非 solid（`ramp`/`palette`/`effect`）与 LUFS/TP 目标保持 `needs-threshold`，不写死数字。

| 阈值 | 有无默认 | 默认值（〔建议默认〕，待裁决 D3） | 豁免通道 | 无值时的状态 | 产生点 |
|---|---|---|---|---|---|
| 死帧上限 | 有 | 组件 `maxStillFrames`；区间内**全部**活跃组件都已声明时取最小值，否则取 `max(项目 maxStillFramesDefault, 已声明值的最小值)`；项目默认 `0`（v0.2 按 §8 A4 落地） | `acceptance.maxStillFrames` | 可执行 | `gates/src/thresholds-policy.ts` |
| 黑场上限与亮度阈值 | 有 | 未声明纯黑 > 1 帧即阻断；亮度阈值 `8`（0–255） | `expectedBlack[]`、`blackFrameAllowed` | 可执行 | 同上 |
| 切点容差 | 有 | `0` 帧（整数帧，架构 4.1） | `thresholds.cutToleranceFrames` | 可执行 | 同上 |
| 色差上限 `maxDelta` | **无安全默认** | `6`（`maxChannelDelta`，0–255 单位；v0.1 误写 `6/255`，与 G20 消息样例的 `maxDelta 6` 冲突，v0.2 统一为 0–255 整数） | 需 `expect.kind` 落地 | `needs-threshold`（`ramp/palette/effect`） | `gates/post/g20.ts` |
| 色差 `space` / `metric` | **无** | `srgb` / `maxChannelDelta`〔建议默认〕 | 同上 | 同上 | 同上 |
| `maxOutOfPalette` | 有 | `0.02` | `expect.kind:palette` 自带 | 可执行（仅 palette 已实现时） | 同上 |
| LUFS / TP | **无** | 不设默认（交付规格，不是质量门限） | 无 | `needs-threshold`（恒） | `gates/post/g21.ts` |
| `lufsTolerance` | 有 | `1.0` LU（v0.2 补登记；v0.1 只在 G21 判据里硬编码） | 项目 `thresholds.lufsTolerance` | 可执行（仍需 LUFS 目标值） | 同上 |
| 音频最短静音段 | 有 | `0.5` 秒（v0.2 补登记） | 声明静音段 | 可执行 | 同上 |
| 切点判定阈值 `cutThreshold` | 有 | `0.15`（帧差均值/255；v0.2 补登记） | 项目 `thresholds.cutThreshold` | 可执行 | `gates/post/g19.ts` |
| dissolve 最大跨度 `dissolveMaxFrames` | 有 | `24` 帧〔建议默认·新增，§8 A12〕 | 组件 `timing` | 可执行 | 同上 |
| 就绪超时 `readinessTimeoutMs` | 有 | `15000` ms（v0.2 补登记） | 项目 `thresholds.readinessTimeoutMs` | 可执行 | `runtime/src/probe.ts` |
| stall 间隔 `stallGapMs` | 有 | `45000` ms（等于宿主 45s 超时的观测值） | `--stall-gap`（仅测试） | 可执行 | `runtime/src/watchdog.ts` |
| 总时长上限 `totalTimeoutMs` | 有 | `frames/fps*1000*3 + 60000` | 项目 `thresholds.totalTimeoutMs` | 可执行 | 同上 |
| 磁盘安全系数 | 有 | 可用空间 `× 0.9`；单帧上界 `w*h*4*1.05` | 无 | 可执行 | `gates/pre/g10-scale.ts` |
| 像素预算 `pixelBudget` | 有 | `4800 × 3840 × 2160` | 项目 `thresholds.pixelBudget` | 可执行 | 同上 |

**为什么色差可以给一个保守默认而 LUFS 不行**：色差有声明豁免通道（`notJudged` / `effect` 把未知区域显式排除），误伤面可控；LUFS 没有「这块音频不判」的通道，给了值就等于替需求侧定交付规格。这条判断沿架构 12.4 的口径，本文不改。

**v0.2 修正：这张表必须是全量，否则 D3 无法单点替换**。v0.1 只登记 5 项，而 §4.3 另有 `lufsTolerance`、静音 0.5s、`cutThreshold 0.15`、`readinessTimeoutMs 15000`、`stallGapMs 45000`、`totalTimeoutMs` 公式、`pixelBudget`、磁盘 `×0.9`、`maxOutOfPalette 0.02`、`dissolveMaxFrames 24` 共 10 项硬编码。**凡是本表之外的数值常量一律不得出现在 `gates/**` 与 `validator/**`**，由 `UT-SCHEMA-12` 扫描常量字面量强制（不在表内即失败）。表内「属 D3 五项」的标记见 §7.1 D3 的「替换点」列。

### 2.7 fingerprint 与三种比较口径

```ts
// packages/schema/src/fingerprint.ts
export interface RenderFingerprint {
  // 输入同一性
  projectDigest: string
  planDigest: string
  themeDigest: string
  registryDigest: string        // id@version + manifestDigest 的排序 hash
  moduleDigest: string          // 被引用组件 bundle hash 的排序 hash（v0.2 新增，§2.4）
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
| `projectDigest, planDigest, themeDigest, registryDigest, moduleDigest, assetDigest` | `hostDerivedFlags[]` | 前者是「同输入」，后者随宿主内存漂移（架构 8.5 规则 2） |
| `sdkVersion, hostFramesVersion, ffmpegVersion, ffprobeVersion` | `baselineId, baselineSource` | 工具版本不同 → 不同产物身份；`baselineSource` 在单跑（`reproStrategy='none'`）时为 `null` |
| `machineId, fontDigest, chromeVersion, chromeFlagsBackend[], rasterBackend, workers` | `gatesExecuted[], forcedGates[], waivers[]` | 后三者是「怎么判的」，不是「画的是什么」 |
| `fps, width, height, durationFrames, seed, renderMode, thresholds, captureModeActual` | — | `thresholds` 变 → 不再是同一比较（架构 8.2 明确） |

**`planDigest` 的取法（2026-12-08 更正）**：剔除 `reproStrategy` 后再取摘要（`fingerprintPlanDigest`）。`reproStrategy` 决定「怎么比较」，不是渲染输入；算进输入同一性会让切到 `registered-baseline` 的那一刻必然 C3，基线比对永远无法成立。`artifact.planDigest` 仍是整份 plan 的摘要（绑定落盘计划）。

`compareFingerprints` 的返回值只有三个：`'C1'`（全部相等）、`'C3'`（任一比较字段不等）、`'C2'`（**仅由调用者显式请求**，不进入自动判定）。G22 退役后该函数仍保留（fingerprint 留痕与未来复用）。v0.1 写过一个第四值 `'C1-BLOCKED-BY-DRIFT'`，它越出 `CompareMode` 三值类型，且语义与 C3 重复——架构 8.3 规定「条件不满足就是承诺外，只能作 C3 对照」。v0.2 删除该值：`envDriftAllowed === true` 时直接返回 `'C3'`，并在 `FingerprintComparison.reasons[]` 记 `'env-drift'`（用例 `UT-SCHEMA-11`）。

### 2.8 schema 的双向一致

```
zod 定义 → src/json-schema/*.schema.json（构建期 npm run gen:schema）
        → CI 断言：从 .schema.json 反向生成的 TS 类型与 zod infer 的类型「字段集合相等」
        → 断言 §2.4/§2.5 的字段表与 schema 的属性集合相等（tools/spec-sync.mjs）
```

第三条断言是本文新增的机械保证：**架构文档的字段表与实现 schema 不得漂移**。实现方式是把 §2.3/§2.4 的字段名列表抄进 `tools/spec-sync.mjs` 的常量表（一次性），CI 比对 schema 属性集合；差异即失败并输出「架构有、schema 无」与「schema 有、架构无」两列。用例 `UT-SCHEMA-10`。

---

## 3. 模块接口规格

本节给到「照着写就能写出来」的粒度：签名、类型、错误、失败语义。**不写实现体**。

### 3.1 L0 CLI（`packages/cli`）

```
render-sdk <entry> [options]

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
--contract-tests <path>          G25④ 的跨主题契约报告（缺省 registry/contract-tests.json）
--lint-waivers <path>            LINT-THEME-* 登记例外（缺省 registry/lint-waivers.json）
--override-reasons <path>        themeOverrides 的 reason 表（缺省 registry/override-reasons.json）
--waivers <path>                 三要素 waiver 列表（G29/G31 用）
--regression-report <path>       G27 回归报告（缺省 registry/regression-report.json）
--json                           机器可读输出（stdout 单 JSON 对象）
--no-color
--candidate-version <v>          G28 用：把 G11b 的期望 Chrome 版本临时替换为 <v>，产出 `out/g28/candidate-probe.json` 供 G28 裁决（Phase D 已实现）
--fixed-hostname                 CI 用：把 hostname 写进 machineId 的固定部分（否则容器每次不同 → 只能落 C3，§6.6）
--no-force                       CI 用：禁止 --force（D5 裁「禁止」时的实现位；默认不存在此开关）

# 测试专用开关（只在 `NODE_ENV=test` 或显式 `--unsafe-test-flags` 下生效，生产入口拒绝）
--stall-gap <ms>                 覆盖 stall 阈值（SIL-03 用 3000；生产默认 45000，由 §2.6 表定义）
--fake-clock                     G15 的 mtime 场景注入（§4.6 允许的第二个 stub）
--stub-lint-clean                把 lint 替换为「0 error」（仅 SIL-04-c）
--probe-no-webgl                 探针阶段显式禁用 WebGL（GT-G11-07 的复现通道；生产入口拒绝）
--probe-webgl1-only              探针阶段只保留 WebGL1（GT-G11-07b 的复现通道；生产入口拒绝）
```

| 退出码 | 含义 | 对应语义 | 输出要求 |
|---|---|---|---|
| 0 | 交付合格（`status==='qualified'`） | — | 产物路径 + 报告路径 + fingerprint 路径 |
| 10 | 门禁阻断（`GateError[]` 非空） | F1 | 每个 `GateError` 一行，按 7.3 模板；`--json` 时输出数组 |
| 11 | 拒绝执行（不支持的模式/环境） | F3 | 必须含「不支持什么 + 为什么 + 可选替代」三段（架构 3.2） |
| 12 | 产物存在但不可标合格 | F2 | 必须列出每个 `not-implemented/needs-threshold/needs-evidence` 的 `gateId` 与缺口 |
| 13 | 工具异常（非内容不合格） | — | 必须写「工具异常，非内容不合格」（架构 9.6）+ 工具版本 |
| 20 | 用法错误（参数/schema 读不了） | — | 不出产物 |

**没有 exit 1**（2026-12-08 更正）：§5.4① 早期写「四类注入各自 exit 1」，但本表从来没有 1。实现里四类注入都是 `block` → **exit 10**；宿主自身 lint error 的 exit 1 是宿主进程的退出码，不是本 CLI 的契约。

```ts
// packages/cli/src/index.ts
export async function main(argv: string[]): Promise<number>
// 约定：不得 throw 到顶层；所有异常在 main 内转成退出码 + 消息（用例 UT-CLI-01）
```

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
  timeline: TimelineNode[]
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

export function normalizeProject(p: Project, opts?: NormalizeOptions): NormalizeResult
```

| 规则（架构 4.1 / 3.3 S1） | 可执行形式 | 失败 |
|---|---|---|
| 未知字段拒绝 | `strict` 时 zod `strict()`；错误带 `instancePath` | `E_SCHEMA_UNKNOWN_FIELD` → G1 |
| 时间点映射为整数帧 | `frame = Math.round(t * fps)`；每次舍入写 `roundingLog{ field, seconds, frame, residualFrames }` | 残差 `> 0.5/fps` 时记 warning，不阻断 |
| `durationFrames` 与子区间自洽 | `sum(child span)` 仅对根节点校验覆盖；嵌套覆盖在 G4 | G4 |
| 幂等 | `normalizeProject(normalizeProject(p).project).project` 深等 | `UT-SDK-02`（B 类复核的证明） |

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

**宿主结构生成**（架构 2/L3 的「关键决定」）——六条结构标记的唯一产源，逐条对应 G6 子判据：

| 标记 | 生成规则 | 对应子判据 | 若生成错 |
|---|---|---|---|
| `data-composition-id="<plan.compositionId>"` | 在 `<main>` 上恰好一次 | G6-a | 静默少帧（架构 7.8 #2） |
| `data-width/height/fps/duration` | 取自 `RenderPlan` 的 **`compositionWidth/compositionHeight`**（v0.2：不是 `outputWidth/Height`——宿主 `--resolution` 会改输出 DPR，合成尺寸必须固定），**不取 Project**（Plan 已归一化） | G6-b | 帧数/尺寸错 |
| `window.__timelines = { "<id>": tl }` | 有 timeline 时必须为对象且键存在 | G6-c | 45 秒超时（数组形式） |
| `data-no-timeline` | `hasTimeline===false` 时置于组合根 | G6-d | 45 秒超时 |
| `id` on `<audio>/<video>` | `media_<n>_<role>`，与组件内部 id 前缀隔离 | G6-e | lint 判媒体静音 |
| `index.html` | 必在 `workDir` 根 | G6-f | No composition found + favicon 404 |

**为什么 `data-width` 取 Plan 而非 Project**〔设计决定〕：Project 可能写秒或非整数帧，Plan 是唯一已归一化的真相（架构 3.3.1「向下游它是唯一真相」）。若取 Project，G6-b 会变成「比对两个未归一化值」，永远对不上。

**adapter 契约**（三种模态同一份，架构 4.2）：

```ts
export interface DrawContext {
  frameIndex: number              // 相对帧（架构 5.6：不提供 absoluteFrame）
  filmTime: number                // frameIndex / fps，只读
  instanceSeed: number
  theme: Readonly<ResolvedTheme>
  // 受控绘制入口：role 必须是已声明的 semantic token（架构 6.3 层一）
  style(role: TokenRole): ControlledStyle
  fill(role: TokenRole): void
  stroke(role: TokenRole, width: TokenRole): void
  text(role: TokenRole, s: string): void
  material(role: TokenRole): void      // three
  light(role: TokenRole): void         // three
  post(role: TokenRole): void          // three
  // v0.2 新增：§3.5 表里「归 registerAtom」的能力必须有可调用的名字，否则组件无法使用原语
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

### 3.5 adapter 原语与 `atom` 组件的分工（DEBATE 末节第 3 条的落实）

DEBATE 记录明确把「哪些能力只能做 adapter 原语、哪些必须做可编排组件」留给开发文档。下表逐项裁决 §3.1 七域，**这是本文对架构 11.3 的补全，不是改架构**。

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

**残留边界**（登记到 §7.3）：同一算法可能在原语与组件两处各实现一份（例如抖动：`ctx.dither(role)` 与 `atom.dither@1.0.0`）。本文不禁止，但要求两者 `moduleDigest` 独立、且组件那句必须通过 `ctx.raw` 之外的正规入口调用原语。是否要合并成「组件薄壳 + 原语内核」由用户在 D3 之外另裁，本文按「允许并存、契约各自独立」实现。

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
  stallGapMs?: number            // 默认 45000（对应宿主 45 秒超时的观测值）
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

### 3.7 后端锁定与 argv（架构 8.5 的可执行形式）

```ts
export const LOCKED_VERSIONS = {
  chrome: '158.0.8127.88',        // 〔实测〕捕获浏览器 chrome-headless-shell；系统 Chrome 152 不是口径；升级走 G28 流程
  hyperframes: '0.10.17',
  ffmpeg: '8.0.1',
  ffprobe: '8.0.1',
  three: '0.187.0',
  pixi: '8.23.0',
  gsap: '3.15.1',
  node: '26.8.1',
} as const

export const BROWSER_PATH_VARS = [
  'HYPERFRAMES_BROWSER_PATH',
  'PRODUCER_HEADLESS_SHELL_PATH',
  'PUPPETEER_EXECUTABLE_PATH',
] as const

export const REQUIRED_FLAGS = [
  '--strict',
  '--no-best-effort',
  '--experimental-fast-capture=false',
  '--no-browser-gpu',              // SwiftShader 三项的唯一 CLI 触发点（架构 8.5）
  '--debug',                       // v0.2 新增：唯一能拿到结构化观测的通道〔实测 2026-12-08〕
] as const
// 为什么必须带 --debug〔实测〕：
//   默认参数下 stdout 只有 @hf-progress {"code","pct"}，不含 captureMode/framesCompleted/compositionHash；
//   --json（非 batch）成功时几乎不输出（help: "Without --batch, print no progress"）；
//   只有 --debug 会打出 [INFO] [Render:trace] {json} 行，字段含 status/phase/captureMode/framesCompleted/
//   compositionHash/workerCount/forceScreenshot/elapsedMs。
// 代价：--debug 保留中间产物 → 必须计入 G10 的磁盘预算（比不带的运行更大），且 argv 变化会进 G11c 与 fingerprint。

export function buildHyperframesArgv(o: {
  compositionFile: string; outDir: string; fps: number
  compositionWidth: number; compositionHeight: number   // v0.2：来自 RenderPlan，用于推导 resolution 预设
  workers: number; envDrift: boolean
  range?: { startFrame: number; endFrame: number }      // v0.2：帧区间；函数内换算成秒
  faultInjection?: { dropFlags: RequiredFlag[] }        // 仅 fx- 夹具，见 §4.5
}): string[]

// v0.2 修正一：--start/--end 的单位是**秒**，不是帧〔源码 + TECH_STACK.md:94〕
//   startSeconds = startFrame / fps
//   endSeconds   = (endFrame + 1) / fps        // 宿主 --end 是「到这一秒为止」，含末帧需 +1 帧
//   24fps 的 frame 121 → start=5.0416666667, end=5.0833333333；与 TECH_STACK.md:413 的写法一致
//   单测 UT-RT-04：帧→秒换算与边界（含末帧、fps=23.976 的有理数情形）

// v0.2 修正二：--resolution 只接受**预设**〔源码〕dist/render-LVPNHU3C.js:986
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
| `argv` 只有 `buildHyperframesArgv` 一个产源；调用者不得追加参数 | G11c 读的就是「将要发给宿主 CLI 的 argv」（架构 7.4.1 G11c） | `UT-RT-01` |
| `workers > 1` 且 `envDrift === false` → 抛 `RefuseError('G11/WORKERS-DRIFT')`，**不发命令** | 架构 8.3：多 worker 只作对照，必须显式 `--allow-env-drift` | `GT-G11-05`（v0.2 起该 id 只表示**无 drift 的多 worker 拒绝**；「多 worker 带 drift → C3」改用 `GR-G11-04`，v0.1 一 id 两义） |
| 三个浏览器路径变量：设置高优先级项后，其余两项必须显式清空（`delete process.env`）；`renderEnv.browserPathVar` 记录胜出者 | 只设最低优先级会被静默替换（架构 8.5） | `UT-RT-02` |
| `REQUIRED_FLAGS` 含 `--strict` 与 `--no-best-effort`，而这两项**会关闭四类静默失败的复现条件**（宿主 lint error 直接 exit 1、媒体未就绪直接失败） | §4.5 的四类 fixture 靠「宿主不达标仍 exit 0」复现；两者互斥 | 夹具专用 `faultInjection.dropFlags`（仅 `projectId` 以 `fx-` 开头的工程可用），写入 fingerprint 的 `faultInjectionFlags[]` 并参与 C1 相等比较；G31 对任何交付物拒绝带该字段的 run（`GT-G31-09`） |

### 3.8 L6 postprocess

```ts
export interface AudioTarget { lufs: number | null; truePeakDbtp: number | null; source: ThresholdSource }
// 两者皆 null 时：只做 mux，不做 loudnorm（并让 G21 报 needs-threshold）

export async function postprocess(i: {
  frames: FrameSet; audio: AudioTrack | null; encodeSpec: EncodeSpec; outFile: string; target: AudioTarget
}): Promise<{ mediaPath: string; probe: MediaProbe; audio: AudioMeasurement | null }>

export async function measureAudio(path: string): Promise<AudioMeasurement>
// 必须对**最终 mux 后的文件**解码测量（架构 2/L6、TECH_STACK 6）；实现为
// ffmpeg -i <final> -af loudnorm=...:print_format=json -f null - 并解析 JSON
// 失败：抛 ToolError，由 VAL-SELF-001 转为 error 而非 fail
```

| 规则 | 可执行形式 | 用例 |
|---|---|---|
| 不拿 `loudnorm` 的 input/output 估计当结果 | `AudioMeasurement.source === 'decoded-final'` 必须为真，否则 `InternalError('E_ESTIMATE_AS_RESULT')` | `UT-PP-02` |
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

| 约束（架构 9.4） | 实现形式 | 用例 |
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

### 3.10 L8 资产与许可

```ts
export function assetDiskPath(root: string, sha256: string, ext: string): string
// root/assets/<sha256[0..2]>/<sha256>.<ext>（架构 10.1）

export async function resolveAssets(root: string, refs: AssetRef[]): Promise<AssetPlan>
// 去重（同 hash 只存一份）、校验 sha256/bytes、生成 index 项

export function buildLicenseManifest(i: { assets: AssetPlan; components: ComponentLicense[] }): LicenseManifest
// 失败：LicenseIncompleteError { assetId, missing: ('source'|'license'|'redistributable')[] }

export function assertDistributable(m: LicenseManifest): LicenseGap[]
// 返回 redistributable=false 但进入发布包的项 → G26 用
```

**不允许「自动修正声明」**（架构 10.1）：`resolveAssets` 发现 hash 不符时**只报不修**，把 `AssetMismatch{ assetId, declared, actual }` 返回给 G5。用例 `GT-G05-02`（注入被替换的资产，断言 G5 阻断且磁盘未被改写）。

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
  envNotes?: { ciMachineIdSource?: 'ci-image' | 'local-hostname'; faultInjectionFlags?: string[] }  // v0.2 新增（B）：CI 机器标识来源与故障注入留痕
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

## 4. 门禁实现规格（29 道）

### 4.1 执行框架

```ts
// packages/gates/src/index.ts
export interface GateContext {
  stage: GateStage
  plan: RenderPlan
  project: NormalizedProject
  manifestSet: ComponentManifestSet
  artifact?: BuildArtifact       // A/B 段
  probe?: ProbeReport            // C 段
  frameStage?: FrameStageResult  // M 段
  postStage?: MediaStageResult   // P 段
  report?: ValidationReport      // P/PUB 段
  fingerprint?: RenderFingerprint // PUB 段
  renderMeta?: RenderMetaEvent[]  // v0.2：宿主结构化观测（M 段起可用；缺失 ⇒ 相关判据 needs-evidence）
  faultInjection?: { dropFlags: string[] }  // 仅 fx- 夹具；一旦存在，G31 拒绝该 run 交付
  root: string                   // 项目根（只读）
  workDir: string
  overrides: { forced: ForcedGate[]; waivers: Waiver[]; envDrift: boolean }
}

export interface Gate {
  id: GateId
  stage: GateStage
  title: string
  run(ctx: GateContext): Promise<GateVerdict[]>   // 多子判据时返回多条
}

export async function runGates(stage: GateStage, ctx: GateContext): Promise<GateVerdict[]>
```

| 执行规则 | 内容 | 理由 |
|---|---|---|
| 顺序 | 段内按 `GATE_IDS` 声明顺序串行；段间 `A → B → C → M → P → PUB` | 后段的输入依赖前段的产物 |
| **不短路** | 同一段内某道门 block 后**继续跑完本段**，最后一次汇总 | 否则调用者要跑 N 次才能拿到全部错误；架构 7.1「消息可执行」要求一次给全 |
| 跨段短路 | A 段有 block 则不进 B/C/M；M 段 block 则不进 P（但 PUB 的 G30/G31 仍跑，只判「留痕完整性」） | 无产物可判时继续跑会把「没有输入」误报成内容错 |
| 并发 | 门禁之间不并发。理由：G10 要 stat 磁盘、G15 要 stat mtime，并发会让读数互相干扰 | — |
| 时长 | 每条 verdict 记 `durationMs`；`--json` 输出含它 | 门的成本要可见（3D 场景下 G22 是主要成本） |
| 重试 | **无重试**。架构 2/L4：门禁不重试任何操作 | 重试会把瞬时故障美化成通过 |

**`GATE_IDS` 常量与 `RenderPlan.gates` 的关系**（G31(1) 的判据基础）：

| 情形 | 行为 |
|---|---|
| `plan.gates` 缺某道门 | 该门不跑；G31(1) 断言 `gatesExecuted ⊇ plan.gates` 仍成立（因为 plan 自己没声明）——**这正是跳过门禁的攻击面**，所以 `plan.gates` 由 `sdk/compile` 从 `entry` 推导，调用者不能直接写 |
| `entry==='full'` | `plan.gates` = 全部 29 道（含 PUB 段） |
| `entry==='render'` | `plan.gates` = A/B/C/M 段（不含 P/PUB），fingerprint `status:'unverified'` |
| 调用者声明「严格隔离」 | `plan.gates` 追加 G24，且 G24 从 warn 升为 block（5.5 层三的承诺切换） |

### 4.2 29 道门总表（实现位置 / 段 / 输入等级 / 裁决 / 用例前缀）

| 门禁 | 实现文件 | 段 | 输入（等级） | 默认裁决 | 用例 |
|---|---|---|---|---|---|
| G1 输入结构 | `gates/src/pre/g01-schema.ts` | A | `Project`(B)、schema(B) | block | `GT-G01-*` / `GR-G01-*` |
| G2 槽位 | `gates/src/pre/g02-slot.ts` | A | `slots`(B)、`manifest.inputs`(B) | block | `GT-G02-*` / `GR-G02-*` |
| G3 主题 | `gates/src/pre/g03-theme.ts`（a）＋`gates/src/mid/g03b-guard.ts`（b） | A / M | 主题包(B)、overrides(B)、组件源码(B)、运行期读计数(X) | block | `GT-G03-*` / `GR-G03-*` |
| G4 组件契约 | `gates/src/pre/g04-comp.ts` | A | `plan.components`(S→重算)、manifest(B)、bundle 落盘(B) | block | `GT-G04-*` / `GR-G04-*` |
| G5 资产 | `gates/src/pre/g05-asset.ts` | A | `assetFiles`(S)、落盘字节(B)、`manifest.license`(B) | block | `GT-G05-*` / `GR-G05-*` |
| G6 宿主结构 | `gates/src/pre/g06-host.ts` | A | 落盘 `index.html`(B)、`structureFacts`(S，交叉) | block | `GT-G06-*` / `GR-G06-*` |
| G7 lint | `gates/src/pre/g07-lint.ts` | A | lint 输出(X)、工具版本(X) | block | `GT-G07-*` / `GR-G07-*` / `GN-G07-*` |
| G8 资源就绪 | `gates/src/probe/g08-ready.ts` | C | 探针回报(X) | block | `GT-G08-*` / `GR-G08-*` / `GN-G08-*` |
| G9 引用一致 | `gates/src/pre/g09-refs.ts` | A | 落盘 HTML/CSS/JS(B)、`manifest.assets`(B) | block | `GT-G09-*` / `GR-G09-*` |
| G10 规模预算 | `gates/src/pre/g10-scale.ts` | A（+M 复判） | `plan`(B)、`stat`(B)、首帧实测(B) | block / warn | `GT-G10-*` / `GR-G10-*` |
| G11 环境 | `gates/src/pre/g11a-env.ts`、`gates/src/probe/g11b-backend.ts`、`gates/src/pre/g11c-argv.ts` | B / C / B | 锁定配置(B)、探针回报(X)、`argv`(B) | block | `GT-G11-*` / `GR-G11-*` |
| G12 退出与日志 | `gates/src/mid/g12-exit.ts` | M | exit(X)、日志(X) | block | `GT-G12-*` / `GR-G12-*` / `GN-G12-*` |
| G14 帧数尺寸幂等 | `gates/src/mid/g14-frames.ts` | M | `FrameSet`(B)、重放 hash(B) | block | `GT-G14-*` / `GR-G14-*` |
| G15 超时 stall | `gates/src/mid/g15-stall.ts` | M | `timingObserved`(B，L4 重算) | block | `GT-G15-*` / `GR-G15-*` / `GN-G15-*` |
| G17 完整性 | `gates/src/post/g17-int.ts` | P | `ffprobe`(X)、`encodeSpec`(B) | block | `GT-G17-*` / `GR-G17-*` |
| G18 死帧黑场 | `gates/src/post/g18-black.ts` | P | 帧字节(B)、`acceptance`(D)、`expectedBlack`(D) | block / warn | `GT-G18-*` / `GR-G18-*` |
| G19 切点 | `gates/src/post/g19-cut.ts` | P | 帧字节(B)、`cuts`(B)、`cutPointsDeclared`(D) | block / warn | `GT-G19-*` / `GR-G19-*` |
| G20 主题色 | `gates/src/post/g20-color.ts` | P | 帧字节(B)、`sampleRegions`(D)、`expect.kind`(D)、主题包(B 重算) | block / needs-threshold | `GT-G20-*` / `GR-G20-*` / `GN-G20-*` |
| G21 音频 | `gates/src/post/g21-audio.ts` | P | 解码复测(X)、`thresholds`(D) | block / needs-threshold | `GT-G21-*` / `GR-G21-*` / `GN-G21-*` |
| ~~G22 复渲~~（**已退役 2026-12-08**；代码保留为退役能力，未注册进任何段） | `gates/src/post/g22-repro.ts` | —（原 P） | 两份指纹(S 比较)、两份 `frameFileSha256`(B) | 不参与交付裁决 | `GT-G22-*` / `GR-G22-*` / `GN-G22-*` |
| G23 归因 | `gates/src/post/g23-attr.ts` | P | `report`(S)、归因表(B 重算) | block | `GT-G23-*` / `GR-G23-*` |
| ~~G24 请求白名单~~（**已退役 2026-12-08**；入口 `--access-log`/`--strict-isolation` 保留但不参与裁决） | `gates/src/post/g24-requests.ts` | —（原 M/P） | 服务器访问日志(X)、`manifest.assets`(B) | 不参与交付裁决 | `GT-G24-*` / `GR-G24-*` / `GN-G24-*` |
| G25 组件入库 | `gates/src/publish/g25-publish.ts` | PUB | manifest(B)、contract test(X)、index(B)、源码 diff(X) | block | `GT-G25-*` / `GR-G25-*` |
| ~~G26 许可准入~~（**已退役 2026-12-08**：资产不需要许可信息；**没有实现文件**，原 `g26-license.ts` 从未落地） | —（原计划 `gates/src/publish/g26-license.ts`，不存在） | — | 许可清单(B)、资产(B) | 不参与交付裁决；许可字段由 registry 索引 `licenseSummary` 消费 | `GT-G26-*` / `GR-G26-*` |
| G27 依赖版本（**已实现 2026-12-08**：① lockfile 有 diff 无报告 → block；② 报告缺四项之一 → block；③ 新依赖缺许可字符串 → block；④ 宿主依赖变更需 3D/Pixi 链路） | `gates/src/publish/g27-deps.ts` | PUB | `lockfile diff`（对本地 main 的 HEAD）(X)、回归报告(X，`--regression-report`，缺省 `registry/regression-report.json`) | block / `needs-evidence`（main 不可用） | `GT-G27-*` / `GR-G27-*` |
| G28 Chrome 升级（**已实现 2026-12-08**：Phase D 落地 `--candidate-version` 候选探针） | `gates/src/publish/g28-chrome.ts` | PUB | 候选版本探针(X)、回归报告(X) | block（阻断改锁定值）/ `needs-evidence`（探针未跑起来） | `GT-G28-*` / `GR-G28-*` |
| G29 主题审计 | `gates/src/publish/g29-theme-audit.ts` | PUB | 组件库源码(B)、`ctx.raw` 计数(X)、overrides(D) | block / 记录 | `GT-G29-*` / `GR-G29-*` / `GN-G29-*` |
| G30 契约破坏（**已实现 2026-12-08**：冻结快照 + 显式迁移 + 文档↔schema 共用比对 + package.json 版本） | `gates/src/publish/g30-version.ts`（快照 `packages/schema/contracts/*.json`、迁移 `schema/src/migrations.ts`、比对 `gates/src/publish/contract-sync.ts`） | PUB | 三个版本号与根 `package.json`(B)、契约快照(B)、旧 plan(B)、设计文档(B) | block（①②③④）/ `needs-evidence`（快照或文档不可读） | `GT-G30-*` / `GR-G30-*` |
| G31 交付留痕 | `gates/src/publish/g31-deliver.ts` | PUB | `fingerprint`(S，逐字段断言) | block | `GT-G31-*` / `GR-G31-*` / `GN-G31-*` |

### 4.3 逐门规格

每张卡给六项：**实现位置 / 输入与等级 / 可执行判据 / 裁决与语义 / 失败消息样例 / 用例编号**。消息样例按 §2.2 模板生成，是实现快照测试的期望值（`UT-GATE-02` 用它们做 golden）。

#### G1 输入结构（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g01-schema.ts`，调用 `schema/src/validate.ts` `validateProject` |
| 输入 | `Project/NormalizedProject`（**B**，结构化输入可重读可重算）；JSON Schema（**B**，落盘） |
| 判据 | `errors.length === 0`；`fps > 0` 且 `Number.isFinite`；`width/height` 为偶且 `>= 320`，且**必须落在「合成可渲染尺寸」上**（v0.2：宿主 `--resolution` 只接受预设，无 720p、无 320×240、无任意 WxH，见 §3.7 `resolutionPresetFor`。因此「任意尺寸」只能靠**合成自身尺寸**实现——`data-width/height` 写成目标值，且此时**不得传** `--resolution`，否则输出尺寸与合成尺寸会被 deviceScaleFactor 解耦，G6-b/G14②/G17① 三处对同一字段的期望分裂）；`durationFrames >= 1` 且为整数；所有时间点已映射为整数帧（`roundingLog.length` 覆盖所有秒值输入）；未知字段（`strict`）拒绝 |
| 裁决 | block（F1）。schema 自身加载失败 → `status:'block'` + `ruleId:'G1/SCHEMA-UNAVAILABLE'` + 消息写「工具异常」 |
| 消息样例 | `[G1/SCHEMA-DIM-ODD] object=project:demo-open field=width current=1921 limit=even integer >= 320 remediation=set width to 1920 or another even value evidence=project.json#/width measuredBy=zod@3.23.8` |
| 用例 | `GT-G01-01` 奇宽 / `GT-G01-02` 未知字段 / `GT-G01-03` `fps=0` / `GT-G01-04` `durationFrames=0` / `GT-G01-05` 秒值未落帧 / `GR-G01-01` 合法工程（1920×1080，映射到 `landscape`）/ `GR-G01-02` 最小合法（320×240，1 帧；**仅单元层**——宿主无该预设，端到端由 `E2E-02` 用 720×480 的合成尺寸验证，不传 `--resolution`）/ `GR-G01-03` 非预设尺寸（1000×1000）走合成尺寸路径且 `argv` 不含 `--resolution`（`UT-RT-05` 覆盖映射本身） |

#### G2 槽位（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g02-slot.ts`；纯函数在 `registry/src/validate-manifest.ts` `checkInputs`（G2 与 `declare` 入口共用同一函数，**但 G2 自己调用**，不读 L1 的结果） |
| 输入 | 实例 `slots`（**B**，来自 Project，可重读）；`manifest.inputs[]`（**B**，落盘 manifest） |
| 判据 | 对每个实例、每个 `inputs[]`：类型匹配（`text/number/series/color-role/enum/asset-ref/component-ref`）；`required` 存在；`maxItems`（series/array）；`maxLength`（text，按 Unicode 码点计，不按 UTF-16 单元）；`range`（number 闭区间）；`enum` 成员；**递归到所有子组件**（子实例的 `slots` 用子组件的 `inputs` 校验） |
| 裁决 | block（F1）。溢出**不得**截断后继续（架构需求 4 硬要求） |
| 消息样例 | `[G2/SLOT-MAXLEN] object=component:shot.title-push@1.2.0 field=manifest.inputs[0].maxLength current="XXX…(29 chars)" limit=28 remediation=shorten slots.title to at most 28 characters evidence=plan.json#/components/3 measuredBy=internal@0.1.0` |
| 用例 | `GT-G02-01` 超长（含 emoji 计数）/ `GT-G02-02` 缺必填 / `GT-G02-03` `maxItems` 溢出 / `GT-G02-04` 类型错 / `GT-G02-05` `range` 越界 / `GT-G02-06` `enum` 非成员 / `GT-G02-07` 嵌套子组件槽位错 / `GR-G02-01` 四类合法值 / `GR-G02-02` `series` 恰好 `maxItems` |

**为什么用码点而不是 `length`**〔设计决定〕：中文与 emoji 在 UTF-16 下长度不同，用 `String.length` 会让「28 个字」对中文与英文含义不同。架构 7.3 的实测样例写 `(29 chars)`，本文把它定义为码点数，并在消息里带 `(unit=code points)`。

#### G3 主题（A：3a / M：3b）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g03-theme.ts`（3a）、`gates/src/mid/g03b-guard.ts`（3b）、重算在 `compiler/src/theme-resolve.ts` 的纯函数 |
| 输入 | 主题包 `theme.json`（**B**）、`themeOverrides`（**B**）、组件源码与 CSS（**B**，L4 自跑 `LINT-THEME-*`）、`manifest.themeTokens.consumes/optional`（**B**）、运行期越权读计数（**X**，由注入的 guard 记录并落盘；**必须先看到哨兵 `__renderSdk:theme-guard-channel`**） |
| 判据（3a） | ① 全部 semantic token 可解析（`resolveTheme` 无 `UNRESOLVED`）；② 无循环引用（`chain.length < 32` 且无重复 token）；③ `overrides` 的键 ⊆ 主题已有 semantic token（不得新增）；④ 每个组件的 `consumes` ⊆ 主题 token 键；⑤ `LINT-THEME-001..006` 未登记命中数 == 0；⑥ **独立重算**的 `resolvedTheme` 与 `artifact.themeResolved` 深等（不等即 `THEME-MISMATCH`，说明编译器注入与主题包不一致；用例编号 `GT-G03-11`，**原写 `GT-G03-09` 已改**——测试侧 `GT-G03-09` 指 `THEME-GUARD-UNOBSERVED`，此处改号避免复用） |
| 判据（3b） | 渲染期读 `resolvedTheme` 的 token 必须 ∈ 该实例的 `consumes`；越权读计数 `=== 0`。**观测口径（2026-12-08 补）**：日志缺失或没有哨兵 → `THEME-GUARD-UNOBSERVED` 判 `needs-evidence`，**不得**把「没有观测到」当成「0 次越权读」给 pass |
| 裁决 | block（F1）。3a 的 `LINT-THEME-001` 命中若带三要素 waiver → warn（架构 7.10） |
| 消息样例 | `[G3/THEME-UNRESOLVED] object=component:shot.stat-panel@2.0.0 field=manifest.themeTokens.consumes[2] current=color.accentAlt limit=must exist in theme.dark-grid remediation=add color.accentAlt to theme.dark-grid semantic tokens or remove it from consumes evidence=components/shots/stat-panel/manifest.json:37 measuredBy=internal@0.1.0` |
| 用例 | `GT-G03-01` 未解析 token / `GT-G03-02` 循环引用 / `GT-G03-03` override 新增 token / `GT-G03-04` `consumes` 缺 token / `GT-G03-05` 字面色值（001）/ `GT-G03-06` 字体族字面量（002）/ `GT-G03-07` three 参数直写（006）/ `GT-G03-08` 越权读（3b）/ `GT-G03-11` 注入值与主题包不一致（MISMATCH；**原编号 `GT-G03-09`，2026-12-08 因测试侧已占用而改为 `GT-G03-11`**；本项目前无测试断言）/ `GT-G03-09` 哨兵缺失 → `THEME-GUARD-UNOBSERVED`（`needs-evidence`）/ `GT-G03-10` 哨兵存在且有越权行 → `THEME-UNAUTHORIZED-READ`（block）/ `GR-G03-04` 哨兵存在且无越权 → pass / `GR-G03-01` 合法两主题 / `GR-G03-02` 合法 waiver / `GR-G03-03` generic family 允许（`type.family.*` 解析为 `serif` 时允许 `serif`） |

#### G4 组件契约（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g04-comp.ts`；重算函数 `recomputeAttribution(plan)` 与 `recomputeModuleDigest(artifact)` 在本文件内，**不复用** `registry/instance-tree.ts` |
| 输入 | `plan.components[]`（**S**，自报 → 用 `instancePath/startFrame/endFrame/parent` 独立重建树后重算）、`manifest`（**B**）、落盘 bundle 目录（**B**） |
| 判据 | ① manifest schema 合法（16 字段，§2.4/§2.5 全覆盖）；② `manifestVersion` 与 `MANIFEST_VERSION` 兼容（主版本相等）；③ `granularity` 嵌套合法：父的 `children.allowedGranularity` 含子的 `granularity`，且 `atom` 只能是叶子；④ 深度 `<= 4`（根 depth=1）；⑤ `parentStart <= childStart` 且 `childEnd <= parentEnd`；⑥ `maxInstancesPerProject` 未超；⑦ `modality × renderMode`：`no-3d` 下不得有 `modality==='three'`（`COMP-MODE`，**F3**）；⑧ **归因完备**：从 `components[]` 重算的区间表覆盖 `[0, durationFrames)`、无空档、每项 `active ⊆ components`、区间数 `<= 2*N+1`；⑨ `moduleDigest` 与落盘 bundle 重算值相等；⑩ 每个 `components[].id` 能在 registry 解析到 manifest（原语不在其中，§3.5） |
| 裁决 | block（F1）；⑦ 为 `RefuseError` → F3，退出码 11，消息必须给两条路（改模式 / 去掉 three 组件） |
| 消息样例 | `[G4/COMP-MODE] object=component:effect.particles-3d@1.0.0 field=manifest.modality current=three limit=dom or pixi when renderMode=no-3d remediation=remove the three component or set renderMode to standard evidence=plan.json#/components/7 measuredBy=internal@0.1.0` |
| 用例 | `GT-G04-01` 深度 5 / `GT-G04-02` 子区间越界 / `GT-G04-03` `no-3d` 引用 three / `GT-G04-04` 归因空档 / `GT-G04-05` `moduleDigest` 不符 / `GT-G04-06` 未知 id（原语误用）/ `GT-G04-07` `atom` 作父节点 / `GT-G04-08` 归因区间形状异常 / `GT-G04-09` `maxInstances` 超限 / `GR-G04-01` 合法四层嵌套 / `GR-G04-02` 合法 `atom` 叶子 / `GR-G04-03` 合法 `no-3d` 全 DOM |

#### G5 资产（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g05-asset.ts` |
| 输入 | `artifact.assetFiles[]`（**S**）、落盘字节（**B**，重算 sha256/bytes）、`manifest.assets[]` + `manifest.license`（**B**） |
| 判据 | ① 每个被引用资产文件存在；② 重算 sha256 == 声明；③ 重算 bytes == 声明；④ `required:true` 的资产全在；⑤ 有资产就必须有 `license` 且 `source/license/redistributable` 可解析；⑥ **不得自动修正声明**——不符时磁盘保持原样（用 `mtime` 与 `digest` 双证） |
| 裁决 | block（F1） |
| 消息样例 | `[G5/ASSET-HASH] object=asset:assets/modelA.gltf field=manifest.assets[0].sha256 current=9f2c…a41b limit=8c10…77de remediation=restore the original asset or bump the component version with the new sha256 evidence=components/assets/model-a/manifest.json#/assets/0 measuredBy=internal@0.1.0` |
| 用例 | `GT-G05-01` 缺失 / `GT-G05-02` 就地替换（断言 G5 阻断且文件未被改写）/ `GT-G05-03` bytes 不符 / `GT-G05-04` required 缺失 / `GT-G05-05` license 字段缺 / `GR-G05-01` 去重后两份引用同一 hash |

#### G6 宿主结构（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g06-host.ts`，`rescanHostHtml(outDir)` 用独立的 HTML 解析器（不复用 compiler 的模板字符串） |
| 输入 | 落盘 `index.html` + CSS + JS（**B**）、`artifact.structureFacts`（**S**，仅用于交叉比对，不作为判据来源） |
| 判据 | a：`data-composition-id` 恰好 1 次且值 == `plan.compositionId`；b：四个 `data-*` 与 Plan 完全一致；c：`hasTimeline` 时 `window.__timelines` 为按 id 键控的对象且键存在（数组/缺键均拒）；d：`!hasTimeline` 时根元素有 `data-no-timeline`；e：每个 `audio/video` 有唯一 `id` 且不与组件内部 id 冲突；f：`workDir/index.html` 存在；**g：复扫结果与 `structureFacts` 不一致 → `HOST-MISMATCH`** |
| 裁决 | block（F1）。g 的语义是「编译器自报与落盘不符」，即使单看两边都合法也阻断 |
| 消息样例 | `[G6/HOST-ROOT-COUNT] object=project:demo-open field=index.html[main][data-composition-id] current=0 limit=exactly 1 remediation=emit a single <main data-composition-id> from compiler/src/host-template.ts and recompile evidence=out/demo/index.html:14 measuredBy=parse5@7.1.2`<br>（v0.2 补 `remediation`：v0.1 该样例缺这一项，而 §2.1 规定 block 必须有 remediation，`UT-GATE-04` 会判它自己不合格） |
| 用例 | `GT-G06-01` 缺组合根（`fixtures/faults/fx-no-root`）/ `GT-G06-02` `data-fps` 不符 / `GT-G06-03` `__timelines` 为数组 / `GT-G06-04` 缺 `data-no-timeline`（`fx-no-notimeline`）/ `GT-G06-05` 媒体缺 id（`fx-lint-error`）/ `GT-G06-06` 缺 `index.html` / `GT-G06-07` 自报与落盘不一致（手工改 HTML 制造）/ `GR-G06-01` 六条全合法的宿主页 |

#### G7 lint（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g07-lint.ts`，调 `runTool('npx', ['hyperframes','lint',...])`，**不读** `artifact.lintFindings` |
| 输入 | lint stdout（**X**）+ 工具 id/版本（**X**）+ 正向 fixture（证明锁定版本会发该错误） |
| 判据 | error 数 `=== 0`；warning 按**封闭白名单**分类（枚举，不是模式匹配）：`gpu_stall_readpixels`、`pcfsoft_deprecated`、`favicon_404` 三项允许 warn，其余 warning 一律 block；lint 工具不可用 → `not-implemented`（不得 pass）；与 `artifact.lintFindings` 交叉比对，不一致记 `G7/LINT-CROSSWARN`（warn，以 L4 为准） |
| 裁决 | block（F1）/ warn（白名单）/ `not-implemented`（工具缺失） |
| 消息样例 | `[G7/LINT-ERROR] object=project:demo-open field=lint.currentFile current=components/hud/x/src/index.html limit=0 errors remediation=add an id to the audio element flagged by missing_media_id evidence=out/hyperframes-lint.log#L42 measuredBy=hyperframes@0.10.17` |
| 用例 | `GT-G07-01` lint error（`fx-lint-error`）/ `GT-G07-02` 白名单外 warning / `GN-G07-03` lint 工具缺失（`not-implemented`）/ `GT-G07-04` **确定性静态扫描 findings 非 0**（v0.2 补：架构 4.4 说 DET-001/002/003/005/008 的裁决在 G7，但 v0.1 的 29 张卡里没有任何门读它，`DET-*` 成了无消费方的规则集）/ `GR-G07-01` 干净页面 / `GR-G07-02` 三项白名单 warning 只告警 / `SIL-04-*` 见 §4.5 |

#### G8 资源就绪（C）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/probe/g08-ready.ts`；数据来自 `runtime/src/probe.ts` 一次浏览器访问（不渲帧） |
| 输入 | 探针回报（**X**）：`fonts.ready` 状态与耗时、全部 `window.__ready` Promise 结果、图片 `naturalWidth`、pending 请求清单、探针超时 |
| 判据 | ① `document.fonts.ready` 在 `readinessTimeoutMs`（默认 15000）内 resolve，**且**每个被 `theme.type.family.*` 声明引用的族满足 `document.fonts.check('16px "<family>"') === true` **且** 该 `FontFace.status === 'loaded'`（v0.2 改：仅 `ready` 不足，见下）；② 每个 `drawContract.awaitReady` 的实例其 `__ready` resolve；③ 所有 `<img>` `naturalWidth > 0`；④ 主判据全过、但 `performance.getEntriesByType('resource')` 中有未 `responseEnd` 条目 → `warn`（`READY-RESOURCE-PENDING`，进 §2.1 的 warn 白名单；**不得**升 `needs-evidence`，否则 G31(5) 会让交付死锁，且 G28 在候选 Chrome 上跑 G8 时跨版本差异会误伤）；⑤ 探针本身超时 → `needs-evidence` 而非 block（无法区分「环境慢」与「页面坏」） |
| 裁决 | block（F1）/ `needs-evidence`（探针超时） |
| 消息样例 | `[G8/READY-FONTS-TIMEOUT] object=instance:shot.title-push@1.2.0/children[0] field=drawContract.awaitReady current=timeout after 15000ms limit=resolved within 15000ms remediation=await document.fonts.ready in mount() or mark drawContract.awaitReady=false evidence=out/probe/report.json#/ready/fonts measuredBy=chrome@158.0.8127.88` |
| 用例 | `GT-G08-01` 字体未就绪 / `GT-G08-02` `__ready` 不 resolve / `GT-G08-03` 图片 0 宽 / `GT-G08-04` 就绪时仍有 pending → `warn`（不是 block） / `GN-G08-05` 探针超时 → `needs-evidence` / `GT-G08-06` **字体 404 但 `fonts.ready` 正常 resolve** → 仍必须 block（`FONT-FALLBACK`，v0.2 新增；这是 SIL-05 的单测形态） / `GR-G08-01` 全部就绪 / `GR-G08-02` `awaitReady:false` 的纯同步组件不被要求 |

**为什么仅 `document.fonts.ready` 不足以判「字体就绪」**〔规范〕：CSS Font Loading §2.2 规定，`FontFace` 加载**失败**时把它移入 `[[FailedFonts]]`、并从 `LoadingFonts` 移除，若该列表已空则「switch the FontFaceSet to loaded」——也就是**失败也会让 `ready` resolve**。因此 v0.1 的 G8① 在字体 404 时会通过，组件静默回退到 `serif`，而这正是架构 7.8 想拦的「看起来对、实际换字体」类失败。v0.2 改成 `check()` + `status==='loaded'` 双条，并把该场景补成 SIL-05（§4.5）。

#### G9 引用与声明一致性（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g09-refs.ts`，`scanDiskRefs(workDir)` 独立扫三种文件 |
| 输入 | 落盘 HTML/CSS/JS（**B**）、`manifest.assets[]`（**B**）、CDN 登记表（**B**，项目内 `allowlist.json`）；**不读** `injectedResources`（S 类，只作交叉） |
| 判据 | (a) 扫出的 URL 集合与 `injectedResources` 交叉比对（差异只告警，因 (a) 的权威是落盘）；(b) 全部为本地相对路径或已登记 CDN；无 `http://`；无越出项目根的绝对路径（`path.relative` 不以 `..` 开头）；(c) 实际引用集合 ⊆ 被引用组件 `assets[]` 声明集合，且 `required:true` 必须被引用 |
| 裁决 | block（F1） |
| 消息样例 | `[G9/REF-UNDECLARED] object=component:hud.status@1.0.0 field=manifest.assets[] current=./assets/font.woff2 limit=declared in assets[] remediation=declare font.woff2 in the component manifest or remove the @font-face rule evidence=out/demo/index.css:12 measuredBy=internal@0.1.0` |
| 用例 | `GT-G09-01` `http://` 外链 / `GT-G09-02` 绝对路径越界 / `GT-G09-03` 未声明引用 / `GT-G09-04` `required` 声明未被引用 / `GR-G09-01` 本地相对 + 已登记 CDN / `GR-G09-02` `favicon.ico` 不计入（宿主自身请求） |

#### G10 规模与预算（A + M 复判）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g10-scale.ts`（渲前）＋ `gates/src/mid/g10b-recheck.ts`（首帧后复判，仍归 G10） |
| 输入 | `plan`（**B**）、`statfs` 可用空间（**B**）、首帧实测文件大小（**B**） |
| 判据 | ① `durationFrames * width * height <= pixelBudget`（默认 4800×3840×2160）；② `frames * ceil(width*height*4*1.05) <= freeBytes * 0.9`；③ `fps ∈ {24, 30, 60}`（**刻意窄于宿主能力**：宿主收 1–240 的整数或 `30000/1001` 类有理数；本文只承诺这三档，其余走 F3 拒绝，理由是可复现口径要求单一时基）；分辨率必须是「合成自身尺寸」或宿主预设集合 `{1080p, 1440p, 2160p} × {landscape, portrait, square}`（v0.2 改：v0.1 的 `720p` 在宿主无对应预设，见 §3.7）；④ 首帧渲出后用实测大小替换单帧上界重判一次，仍超 → block 并 kill（保留已渲帧与日志，退出码 10，§8 A10）；⑤ `plan.reproStrategy !== 'none'` 时磁盘与耗时预算按 **2×** 计（v0.2 新增字段：v0.1 写「若本次启用 G22」但 plan 里没有这个开关，判据不可执行） |
| 裁决 | block（超预算）/ warn（`>= 80%` 预算，F4） |
| 消息样例 | `[G10/SCALE-DISK-BUDGET] object=project:demo-open field=workDir current=41.2GB limit=32.0GB free remediation=reduce durationFrames to 3200 or render to a larger volume evidence=statfs:/home (32.0GB) measuredBy=internal@0.1.0` |
| 用例 | `GT-G10-01` 像素超限 / `GT-G10-02` 磁盘不足 / `GT-G10-03` 不支持分辨率 / `GT-G10-04` 首帧后复判超限（实测值远大于上界）/ `GT-G10-05` 2× 预算未计导致中途爆盘（回归）/ `GR-G10-01` 接近上限只告警 |

#### G11 环境（a：B 段 / b：C 段 / c：B 段）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g11a-env.ts`、`gates/src/probe/g11b-backend.ts`、`gates/src/pre/g11c-argv.ts` |
| 输入 | a：`LOCKED_VERSIONS` 与 lockfile（**B**）、`plan.envRequirement`（**B**）、`plan.renderMode`（**B**）；b：探针回报（**X**）；c：`buildHyperframesArgv` 的输出（**B**） |
| 判据 a | 锁定 Chrome 版本与 lockfile 一致；ffmpeg/ffprobe/HyperFrames 版本同锁；承诺模式下 `workers === 1`（否则要求 `envDrift`）；`renderMode` 与 `plan.components[].modality` 相容（计划层复核，与 G4 同源但独立执行） |
| 判据 b | `chromeVersion == LOCKED.chrome`（**`--candidate-version <v>` 模式下期望值临时替换为 <v>**，否则与 G28 构成循环，见 §8 A5；实现见 `gates/src/probe/g11b-backend.ts`）；`chromeFlagsBackend` **集合恰好等于**按分支算出的期望集（v0.2 改为三分支，见下）；`captureModeActual === 'screenshot'`（v0.2 按实测修正：`--experimental-fast-capture=false` 下宿主自报 `captureMode: "screenshot"`〔实测 2026-12-08〕；v0.1 的 `beginframe` 是**快照路径**的名字，不是承诺模式的值）；`requiresWebGL` 时 WebGL context 真能创建（**`requiresThree` 的工程只认 WebGL2**：three 0.187 不回落 WebGL1，实测 `--disable-webgl2` 下 `WebGLRenderer` 直接抛 `Error creating WebGL context`；非 3D 工程保持「任一 WebGL 上下文」口径，见 §5.6.1 D6）；`browserPathVar` 已记录；`workers` 以宿主元数据的 `workerCount` 为准（v0.2：不再是「我们写进 argv 的值」自证） |

**期望 flag 集的三分支（v0.2，源码核实）**：`getBrowserGpuArgs('software')` 与 `getBrowserGpuArgs('auto')` 返回**相同的三项** `--use-gl=angle`/`--use-angle=swiftshader`/`--enable-unsafe-swiftshader`；`--disable-gpu-compositing` 只在 `browserGpuMode === 'software' && !softwareWebGpu` 时追加（`dist/chunk-CJZDRHX3.js:2291`）。

| 分支 | 条件 | 期望集 |
|---|---|---|
| S1 强制软件（承诺模式唯一合法分支） | argv 含 `--no-browser-gpu` 且组件不声明 `requiresWebGpu` | 三项 + `--disable-gpu-compositing` |
| S2 auto 回退到软件 | argv 缺 `--no-browser-gpu`（G11c 已阻断，仅在对照运行出现） | **三项，无** `--disable-gpu-compositing` |
| S3 `requiresWebGpu` 为真 | 组件声明 `requiresWebGpu`（schema 层已拒绝，仅用于证明宿主行为） | 三项**加** `WEBGPU_FLAG`、**无** `--disable-gpu-compositing` |

**因此 v0.1 的「单一期望集」在 S2/S3 上必然误 block**；`captureMode` 在三分支下都期望 `screenshot`（承诺参数固定走截图路径，v0.2 实测）；v0.2 要求 G11b 按 `(argv 含 --no-browser-gpu) × (requiresWebGpu)` 选分支，且 S1 是承诺模式的唯一通过分支。用例：`GR-G11-04`（S1 通过）、`GN-G11-10`（S2 → 期望集不匹配而 block）、`GN-G11-11`（S3 → 命中 `requiresWebGpu` 时 `RefuseError`，不进比对）。
| 判据 c | `argv` 含全部 `REQUIRED_FLAGS` 四项；`workers>1` 时 `envDrift===true`；缺项由构造层抛错，**不发命令** |
| 裁决 | block（承诺模式）/ 降级 C3（`envDrift`）/ `RefuseError`（WebGL 创建失败，F3） |
| 消息样例 | `[G11/ENV-FLAG-MISMATCH] object=env:chrome@152.0.7977.82 field=chromeFlagsBackend current=["--use-gl=angle","--disable-gpu-compositing"] limit=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--disable-gpu-compositing"] remediation=set PRODUCER_BROWSER_GPU_MODE=software via --no-browser-gpu and keep all four flags evidence=out/render-env.json#/chromeFlagsBackend measuredBy=chrome@158.0.8127.88` |
| 用例 | `GT-G11-01` Chrome 版本不符 / `GT-G11-02` `workers>1` 无 drift / `GT-G11-03` `renderMode` 冲突 / `GT-G11-04` flag 集合少一项 / `GT-G11-05` 多 worker 带 drift → 落 C3 / `GT-G11-06` captureMode 回退 / `GT-G11-07` WebGL 创建失败（F3）/ `GT-G11-08` 缺 `--no-browser-gpu` / `GT-G11-09` 缺 `--strict` / `GT-G11-10` 缺 `--debug`（trace 通道未启用）/ `GN-G11-11` S2 分支（auto 回退）期望集不匹配 → block / `GN-G11-12` S3 分支（`requiresWebGpu`）→ `RefuseError` / `GR-G11-01` 全部匹配 / `GR-G11-02` `hostDerivedFlags` 变化不误伤（架构 8.5 规则 2 的反向证明）/ `GR-G11-03` `browserPathVar` 三种优先级各一次 |

#### G12 退出与日志（M）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/mid/g12-exit.ts` |
| 输入 | 退出码/信号（**X**）、完整日志（**X**）、每个匹配模式的正向 fixture（**X** 的准入条件） |
| 判据 | ① `exitCode === 0` 且 `signal === null`；② **元数据优先**（B 类输入，来自 `--debug` 的 `[INFO] [Render:trace] {json}` 行）：`RenderMetaEvent[].status` 不得出现 `'error'`，`phase` 不得停在 `browser_probe`（卡在探针）；**`forceScreenshot` 不作判据**——实测在承诺参数下它恒为 `true`（它是「已解析为截图路径」的标记，不是失败信号），只作记录；`captureMode` 见 G11b；③ 元数据与 `artifact.hostHtmlDigest` 交叉：`meta.compositionHash` 必须能对应本次编译产物（v0.2 新增 `META-COMPOSITION-MISMATCH`——这是唯一能证明「宿主真的渲了我们编译的那份 HTML」的证据，v0.1 完全没有）；④ 文本日志仍作交叉证据，**只保留已证实会出现的 4 条**（`sub_timeline_readiness_timeout`、`No composition found`、`falling back to screenshot`、`Failed to load`），且 `Failed to load` **必须带豁免集**（`favicon.ico`、`/__ready` 探针请求），否则与 G9 `GR-G09-02`/G24 `GR-G24-01` 的 favicon 豁免冲突；⑤ 白名单两项（`GPU stall due to ReadPixels`、`PCFSoftShadowMap deprecated`，后者由 `three@0.187.0` 经宿主转发）只告警；⑥ trace 缺失按两分处理：`argv` 不含 `--debug` → 这是构造缺陷，由 G11c 阻断（不在 G12 判）；含 `--debug` 但 trace 行缺失/截断 → `needs-evidence`（见 §4.5 SIL-06）；trace 在、日志缺失 → 以 trace 为准，不阻断；⑦ 45 秒超时只记不重复报（归属 G15） |
| 裁决 | block（F1）/ warn（白名单两模式）/ `needs-evidence`（日志丢失） |
| 消息样例 | `[G12/CAPTURE-FALLBACK] object=media:frames field=renderMeta.captureMode current=beginframe at phase capture_strategy limit=screenshot (REQUIRED_FLAGS --experimental-fast-capture=false) remediation=keep --experimental-fast-capture=false and check the Chrome version lock evidence=out/hyperframes.log#L49 measuredBy=hyperframes@0.10.17` |
| 用例 | `GT-G12-01` exit 1 / `GT-G12-02` 日志含 readiness timeout / `GT-G12-03` 元数据 `phase` 停在 `browser_probe` / `GT-G12-04` 元数据 `status==='error'` 而 exit 0 / `GN-G12-05` trace 缺失 → `needs-evidence` / `GT-G12-06` `compositionHash` 与产物不符 / `GR-G12-01` 仅 GPU stall 告警 / `GR-G12-02` exit 0 且元数据与日志都干净 / `GR-G12-03` favicon 404 的 `Failed to load` 被豁免 |

#### G14 帧数、尺寸与幂等（M）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/mid/g14-frames.ts`；重放在 `runtime/src/driver.ts` 的 `seekReplay`（v0.2 从 `capture.ts` 移出：`capture.ts` 只依赖 `node:fs`、职责是目录扫描，起不了浏览器。隔离级别改为**独立进程 + 独立 browser 实例**——宿主无 `connect` 能力，架构 8.5 已证 `browserURL`/`browserWSEndpoint`/`connect` 在 dist 零命中，故「同一实例内 seek」不可达，v0.1 的写法是空承诺） |
| 输入 | `FrameSet`（**B**）、抽样帧重放 hash（**B**）、`plan.cuts[]`（**B**，决定抽样点） |
| 判据 | ① `count === durationFrames`；② 每帧尺寸 == **`plan.outputWidth/Height`**（v0.2 拆分字段，见 §2.3.1：传 `--resolution` 时输出尺寸由 deviceScaleFactor 决定，与合成尺寸不同）；③ 命名 `frame_%06d.png` 连续无缺号（`gaps.length === 0`）；④ **抽样集合固定**：首帧、末帧、每个切点帧、随机 2 帧（随机源 = `plan.seed`，可复现）；每个抽样帧用 `--start/--end`（帧→秒换算，§3.7）**独立渲一次，同一帧渲两次**，比较 `frameFileSha256` 全等（`drawAt` 幂等）；⑤ 文件 mtime 单调不减，并与宿主元数据的 `framesCompleted` 序列双源交叉（v0.2：`heartbeatIndex` **在 0.10.17 的实测里不存在**，不要引用它；`framesCompleted` 单调递增才说明渲染在推进）。`--debug` 未启用 → G11c 已阻断；`--debug` 启用但 trace 行缺失 → `needs-evidence`（区分「通道未启用」与「通道启用但事件缺失」，见 §2.5）；⑥ 重放请求的帧数超过 `durationFrames` 时 `FRM-RANGE`；⑦ **P1 追加**：`GT-G14-06` 随机 20 个帧号各自独立 seek（nightly，架构 12.3 #1 的验收条件；v0.1 只固定 4~5 个抽样点，窄于上游验收项）；⑧ **DET-007（Phase D；2026-12-08 修正适用范围）**：**three 实例**（`modality === 'three'` 或 `capabilities.requiresThree === true`）且 `drawContract.perFrameRender === true` 时，宿主每帧输出的 `__renderSdk:render-count` 必须满足 `renders === draws` 且 `renders >= 活跃帧数`；通道缺失 → `needs-evidence`（不得当 0 判 pass）。**为什么加 three 限定**：DET-007 的失败模式是「three 未每帧显式 `renderer.render`」，只有 three 通道存在这个调用；而 DOM 组件也把 `drawContract.perFrameRender` 设为 true（语义是「宿主每帧调用 drawAt」），照字面按该字段判会让既有 DOM 工程（`SIL-01-a/d`、`E2E-01`）在根本没有 three 调用的情况下被判 `needs-evidence`（2026-12-08 实测变红）。收窄只排除不可能发生的失败模式，**three 实例上仍然强制 `renders === draws`**；本条判据是 Phase D 新增，此前不存在，因此不存在「原本能抓、现在放过」的缺口 |
| 裁决 | block（F1） |
| 消息样例 | `[G14/FRM-COUNT] object=media:frames current=213 limit=240 remediation=fix the composition root marker so all frames are captured and re-render evidence=out/demo/frames (213 files) measuredBy=internal@0.1.0` |
| 用例 | `GT-G14-01` 帧数少（`fx-no-root`，**仅 `--force G6` 路径可达**，见 SIL-02）/ `GT-G14-02` 输出尺寸与 `outputWidth/Height` 不符 / `GT-G14-03` 缺号 / `GT-G14-04` 非幂等（专造跨帧累加状态的组件）/ `GT-G14-05` 抽样集合漏末帧（回归：证明集合是固定的）/ `GT-G14-06` 随机 20 帧独立 seek（nightly）/ `GR-G14-01` 240 帧全合法 / `GR-G14-02` `--resolution` 生效时输出尺寸 == 预设尺寸且合成尺寸不变 / `GT-G14-07` `renders != draws` → `DET-007-PER-FRAME-RENDER` block / `GR-G14-07` 每帧各渲染一次不报 / `GN-G14-07` 无观测通道 → `needs-evidence` / `GR-G14-08` `perFrameRender=false` 的实例不参与 |

**帧数少为何归 G14 而不是 G6**：G6 判「标记在不在」，G14 判「产出够不够」。两者独立性来源不同（落盘 HTML vs 输出文件计数），构成 7.8 第 2 类的主拦 + 兜底。

#### G15 超时与静默失败（M）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/mid/g15-stall.ts`；`timingObserved` **由 L4 重新 stat**（不读 `timingReported`） |
| 输入 | `timingObserved`（**B**）、文件系统粒度实测（**B**）、`plan.durationFrames`（**B**） |
| 判据 | ① `granularityNs < 1000000`（1ms）；否则 `needs-evidence` 并登记（架构 7.12 盲区）；② `maxGapMs <= stallGapMs`（默认 45000）；③ `totalMs <= totalTimeoutMs`（默认 `frames * 1000 / fps * 3 + 60000`）；④ 超时即 kill（由 `watchdog` 执行，G15 只判结果） |
| 裁决 | block（F1）；① 为 `needs-evidence` |
| 消息样例 | `[G15/STALL-GAP] object=media:frames field=mtime-interval current=45012ms at frame 12 limit=45000ms remediation=add data-no-timeline to the composition root or register window.__timelines keyed by composition id evidence=out/demo/frames/frame_000012.png (mtime delta) measuredBy=internal@0.1.0` |
| 用例 | `GT-G15-01` 45 秒间隔（`fx-no-notimeline`）/ `GT-G15-02` 总时长超限 / `GN-G15-03` 粗粒度 mtime → `needs-evidence` / `GR-G15-01` 正常间隔 / `GR-G15-02` `timingReported` 造假但 `timingObserved` 正常 → 不误伤（证明不读自报） |

#### G17 完整性（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g17-int.ts` |
| 输入 | `ffprobe -show_streams -show_format -of json` 输出（**X**，带 ffprobe 8.0.1 版本标识）、`plan.encodeSpec`（**B**） |
| 判据 | 八项逐一相等：时长（`duration` 与 `durationFrames/fps` 误差 <= 1/2 帧）、分辨率、**fps（按有理数解析 `avgFrameRate`，如 `30000/1001` → 29.97；与 `plan.fps` 偏差 > 0.01 → block；不可解析 → `needs-evidence`）**、帧数（`nb_frames`）、流数量（`encodeSpec.streamLayout` 决定 1 或 2）、codec（**映射表只认 h264/hevc；`encodeSpec.codec` 写其它值 → `INT-SPEC-UNSUPPORTED`，不再报误导的 `INT-CODEC`**）、`pix_fmt`、色彩三元组（`color_primaries/color_transfer/color_space` 对应 `colorPrimaries/colorTransfer/colorMatrix`） |
| 裁决 | block（F1） |
| 消息样例 | `[G17/INT-COLOR-SPACE] object=media:out/demo.mp4 field=streams[0].color_space current=bt470bg limit=bt709 per encodeSpec.colorMatrix remediation=add -colorspace bt709 to the ffmpeg encode step evidence=out/probe.json#/streams/0 measuredBy=ffprobe@8.0.1` |
| 用例 | `GT-G17-01` 时长不符 / `GT-G17-02` 分辨率不符 / `GT-G17-03` fps 不符 / `GT-G17-04` 帧数不符 / `GT-G17-05` 流数量不符 / `GT-G17-06` codec 不符 / `GT-G17-07` `pix_fmt` 不符 / `GT-G17-08` 色彩不符 / `GT-G17-09` `encodeSpec` 缺失 / `GR-G17-01` 八项全等 |

#### G18 死帧与黑场（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g18-black.ts`，数据来自 `validator` 的 `VAL-DFR-001/002`、`VAL-BLK-001/002` 观测值 |
| 输入 | 帧原始像素（**B**）、`acceptance.maxStillFrames`（**D**）、`expectedBlack[]` 与 `reason`（**D**）、`plan.frameAttribution`（**B** 重算） |
| 判据 | ① 连续相同帧（**`framePixelSha256` 相等**，v0.2 改：v0.1 只说「逐帧 SHA-256」，文件字节与解码像素不可互替，见 §2.3.3）长度 `<=` 该区间的死帧上限：区间内**全部**活跃组件都已声明 `maxStillFrames` 时取最小值；否则取 `max(项目 maxStillFramesDefault, 已声明值的最小值)`（v0.2 落地 §8 A4：v0.1 的「一律取最小值 + 项目默认 0」会误伤合法静态 HUD，团队会整体调大阈值使 G18 退化；区间无活跃组件时同样走该式）；② 连续平均亮度 `< 8/255` 的帧长度 `<=` 黑场上限（默认 1 帧）；③ 纯黑区间若被 `expectedBlack[]` 覆盖**且带非空 `reason`** → 豁免；④ 未声明纯黑直接 block（「稳定地黑」的唯一硬拦截，架构 7.8 #1） |
| 裁决 | block（超声明：`G18/DFR-EXCEEDED`、`G18/BLK-UNDECLARED`）/ warn（到达 80% 阈值：`G18/DFR-NEAR-LIMIT`、`G18/BLK-NEAR-LIMIT`，两条已在 warn 封闭白名单里登记理由） |
| 消息样例 | `[G18/BLK-UNDECLARED] object=frame-range:frames 120-239 field=acceptance.expectedBlack current=120 consecutive black frames (luma 0) limit=1 unless declared remediation=declare frames 120-239 in expectedBlack with a reason, or fix the clip/animation that hides the content evidence=validate-scan.ndjson#L120 measuredBy=internal@0.1.0` |
| 用例 | `GT-G18-01` 后段 120 帧纯黑（`fx-silent-black`）/ `GT-G18-02` 死帧超声明 / `GT-G18-03` 已声明黑场通过 / `GT-G18-04` `expectedBlack` 无 `reason` 不豁免 / `GT-G18-05` 区间无活跃组件 → 用项目默认 / `GR-G18-01` 合法静态 HUD（`maxStillFrames 大`）/ `GR-G18-02` 两帧黑场转场并声明 |

#### G19 切点（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g19-cut.ts`；帧差在 `validator/src/rules/cut.ts` 单遍产出 |
| 输入 | 相邻帧差序列 `d(i)`（**B**，由原始像素算）、`plan.cuts[]`（**B**）、`thresholds.cutToleranceFrames` 与 `cutThreshold`（**D**） |
| 判据 | ① `d(i) = mean(abs(p_i - p_{i-1})) / 255`（逐通道、同位置）；② 候选切点：`d(i) >= 0.15` 且为 `[i-3, i+3]` 窗口局部极大；③ `kind:'dissolve'` 记为起止两点，允许两点之间连续 `d > 0.02`，且（v0.2 落地 §8 A12）：两点间距 `<= dissolveMaxFrames`（默认 24，见 §2.6）；**dissolve 必须在观测上成立（2026-12-08 补）**：起点须在 `cutToleranceFrames` 容差内被观测到，且起点之后的区间内至少一帧 `d > DISSOLVE_BAND_THRESHOLD`，否则 `CUT-DISSOLVE-MISSING` block（只判声明侧会放过「声明了 dissolve 但整段从未发生」）；hard 切点落在 dissolve 区间内记 `CUT-KIND-MISMATCH`（warn，不判缺失）；相邻 dissolve 以 `d` 的局部极小点分段；④ 与 `cuts[]` 双向比对：缺失（`VAL-CUT-001`）、多余（`002`）、错位超容差（`003`）；⑤ `thresholds` 覆盖时用项目值并写进 fingerprint |
| 裁决 | block（错位 > 容差、缺失、多余）/ warn（容差内错位） |
| 消息样例 | `[G19/CUT-MISSING] object=component:shot.open@1.0.0 field=manifest.timing.cutPointsDeclared current=observed cuts [96,150] limit=declared [96] remediation=declare the cut at frame 150 in timing.cutPointsDeclared or remove it from the edit evidence=validate-scan.ndjson#L150 measuredBy=internal@0.1.0` |
| 用例 | `GT-G19-01` 缺失切点 / `GT-G19-02` 多余切点 / `GT-G19-03` 错位超容差 / `GT-G19-04` dissolve 两点 / `GT-G19-05` 容差内错位只告警 / `GT-G19-06` 阈值覆盖生效并进 fingerprint / `GR-G19-01` 三个硬切点全对 |

#### G20 主题色（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g20-color.ts`；期望值由 `recomputeTheme(theme, overrides)` 独立算出，不读 `artifact.themeResolved` |
| 输入 | 帧像素（**B**）、`acceptance.colorDeviation.sampleRegions[]`（**D**）、每个区域的 `expect.kind`（**D**）、主题包与 overrides（**B**） |
| 判据 | **帧采样策略（v0.2 新增，v0.1 缺此定义导致「95% 占比」的分母不明）**：区域按**该组件区间内的每一帧**逐帧判定（`sampleRegions[].frames` 默认 `'all'`），单帧内按像素算比例，**取最差帧**作该区域结论；任一无过即 block。理由：v0.1 若按整段聚合，SIL-01 的「120 帧全黑」会被平均成 50%，是否 block 取决于区间长度，用例不可复现。**单遍扫描**：区域统计由同一次 `scanSequence` 产出（`ctx.regionStats`），G20 复用该结果，不得二次解码 PNG（v0.2 初稿曾二次解码，2026-12-08 更正）。<br>`solid(token)`：该帧区域内与期望色距离 `<= maxDelta` 的像素占比 `>= 95%`；`ramp(a,b)`：每像素到 A→B 线性插值色带距离 `<= maxDelta`；`palette(tokens)`：落在任一套容差球内，集合外占比 `<= maxOutOfPalette`（默认 0.02）；`effect`：区域非空且非纯黑；`notJudged(reason)`：不判，但必须写 `reason` 并进 fingerprint。度量默认 `space='srgb'`、`metric='maxChannelDelta'`（0–255 整数，见 §2.6）〔建议默认〕 |
| 裁决 | block；**实现范围（v0.2 统一口径）**：`solid`/`effect`/`notJudged` 已实现，`ramp`/`palette` 判据已定但**未实现** → `needs-threshold`（v0.1 自相矛盾：§2.4 说「只有 solid」，本卡说「solid/effect/notJudged」，却又给 ramp/palette 写了「必须 block」的用例）；区域缺 `expect` → block（`COL-NOTJUDGED-MISSING`） |
| 消息样例 | `[G20/COL-SOLID] object=component:shot.title-push@1.2.0 field=acceptance.colorDeviation.sampleRegions[0].expect current=mean maxChannelDelta 41 over 61% of pixels limit=maxDelta 6 over <= 5% of pixels remediation=use ctx.style('color.surface') instead of a literal background color evidence=frame 0 region (120,80,640,200) measuredBy=internal@0.1.0` |
| 用例 | `GT-G20-01` solid 偏色（取最差帧）/ `GN-G20-02` ramp 越界 → `needs-threshold`（未实现；v0.1 写成 `GT-` 必失败） / `GN-G20-03` palette 占比超限 → `needs-threshold` / `GT-G20-08` 区域内只有 1 帧越界也必须 block（证明取最差帧而非平均）/ `GT-G20-04` effect 区纯黑 / `GT-G20-05` 区域无 `expect` / `GN-G20-06` `kind` 未实现 → `needs-threshold` / `GT-G20-07` `notJudged` 缺 `reason` / `GR-G20-01` 三区全对 / `GR-G20-02` `notJudged` 合规并进 fingerprint |

#### G21 音频（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g21-audio.ts`；测量在 `postprocess/src/measure.ts`（对最终 mux 文件解码） |
| 输入 | 解码复测（**X**：LUFS、TP、静音段、采样率、声道、时长）、`thresholds.lufs/truePeakDbtp`（**D**，可来自项目或组件） |
| 判据 | ① `abs(lufs - target) <= lufsTolerance`（默认 1.0 LU）；② `truePeakDbtp <= tpLimit`；③ 有声区域（有音轨且非声明静音段）不得出现 `>= 0.5s` 静音；④ 采样率/声道/时长与**音频声明（`AudioTrack.sampleRate/channels/durationSeconds`）**一致（`encodeSpec` 里没有这两个字段，2026-12-08 更正原「与 encodeSpec 一致」的写法）；采样率未声明时按下限 48000 判；⑤ 目标缺值 → `needs-threshold`（**永不给 pass**，架构 7.6 G21）；⑥ 几乎全静音（`silenceRatio > 0.99`）→ `block`（`AUD-SILENCE-INPUT`，卡上只允许 block / needs-threshold，2026-12-08 由 warn 改回） |
| 裁决 | block / `needs-threshold` |
| 消息样例 | `[G21/AUD-THRESHOLD-MISSING] object=project:demo-open field=thresholds.lufs current=<missing> limit=explicit -16 LUFS from requirements ruling remediation=set thresholds.lufs and thresholds.truePeakDbtp, or accept status unverified evidence=out/audio-measure.json measuredBy=ffmpeg@8.0.1` |
| 用例 | `GT-G21-01` LUFS 偏离 / `GT-G21-02` TP 超限 / `GT-G21-03` 有声区静音 / `GT-G21-04` 无阈值 → `needs-threshold` / `GT-G21-05` 采样率不符 / `GR-G21-01` 目标内 / `GR-G21-02` 声明静音段不误伤 |

#### G22 复渲一致（P）——**已退役（2026-12-08），判据与代码保留**

> 退役原因：逐位复现不再是交付判据（用户裁决）。`g22-repro.ts` 保留为退役能力，未注册进任何段；`analyzeFingerprints` 仍供 future 使用。以下判据文本只作历史与复用参考。

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g22-repro.ts`；重渲由 `sdk/render.ts` 起**新 browser 实例**第二次渲染（不是同实例、不是新 node 进程，架构 7.6 G22 明令） |
| 输入 | 两份 `RenderFingerprint`（**S**，逐字段比较）、两份逐帧 SHA-256 序列（**B**） |
| 判据 | ① `compareFingerprints(a,b) === 'C1'`（§2.7）；② `frameFileSha256` 逐帧全等（**文件字节**，不是像素 hash——H2 承诺的是无损 PNG 逐位），帧数相等；新增 `REP-FILE-NONDETERMINISM`（v0.2）：若像素全等而文件字节不等，这是 H2 被破坏的**独立故障**，必须单列阻断，不得落进 C3 统计；③ 条件不满足 C1 → **禁止下结论**，只作 C3 差异统计（差异帧数、差异像素、差异通道字节、最大通道差）；④ baseline 路径：`baseline.fingerprint` 必须过同一 `compareFingerprints` 检查，否则 `REP-BASELINE-INVALID`；⑤ 首次出片的第二份由自比对产生（架构裁决，不采用「首片自动登记 baseline」） |
| 裁决 | block（C1 内不一致）/ C3 标注 + `unverified`（条件不同）/ block（baseline 条件不符） |
| 消息样例 | `[G22/REP-FRAME-DIFF] object=frame-range:frames 200-239 field=frames[200].sha256 current=3a91… limit=3a91…(baseline run) remediation=remove cross-frame mutable state from drawAt or seed it from frameIndex evidence=out/run-b/frames/frame_000200.png measuredBy=internal@0.1.0` |
| 用例 | `GT-G22-01` 单帧不同（注入跨帧累加）/ `GN-G22-02` 条件不同（workers 2 vs 1）→ C3 / `GT-G22-03` baseline 条件不符 / `GT-G22-04` 帧数不等 / `GR-G22-01` 自比对全等 / `GR-G22-02` `hostDerivedFlags` 不同但 C1 成立（证明不误伤） |

#### G23 归因（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g23-attr.ts`；归因表从 `plan.components[]` 重算（复用 G4 的 `recomputeAttribution`，但独立调用） |
| 输入 | `ValidationReport.rules[]`（**S**）、重算的归因表（**B**）、`manifest.acceptance`（**D**） |
| 判据 | ① 每个 `fail/error` 规则都有 `objectRef{kind,id,frameRange}`；② 画面类失败必须带 `frameRange`；③ 无法归因 → 标 `project-level` 并附编排空隙说明（`VAL-ATT-001`）；④ 归因区间与重算表**逐段深比**（`{start,end,active[]}` 与重算一致）或 `objectRef` 指向的组件不在该帧区间活跃 → `ATTR-OVERLAP`（只比段数会放过「段数对、边界全错」与「指到空气」两种，2026-12-08 更正）；`objectRef.kind==='project'` 一律 block（比卡上更严，fail-closed）；⑤ **归因缺失本身是失败**（架构 9.5） |
| 裁决 | block（产物不合格）/ block（归因缺失） |
| 消息样例 | `[G23/ATTR-MISSING] object=frame-range:frames 88-92 field=report.rules[3].objectRef current=<project-level, no active component> limit=component id and version from frameAttribution remediation=declare a component covering frames 88-92, or extend the neighbouring shot range evidence=out/validation-report.json#/rules/3 measuredBy=internal@0.1.0` |
| 用例 | `GT-G23-01` 失败无归因 / `GT-G23-02` 归因区间矛盾 / `GT-G23-03` 嵌套时归到最内层 / `GR-G23-01` 三条失败各自归因正确 |

#### G24 运行期请求白名单（M/P）——**已退役（2026-12-08），代码保留**

> 退役原因：客户端本就可加载任意外网素材，该检查不再是交付判据。`g24-requests.ts` 与 `runtime/src/requests.ts` 保留为退役能力，不再注册进任何段；`--access-log` / `--strict-isolation` 入口保留，但不参与交付裁决。以下判据文本只作历史参考。

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g24-requests.ts`；采集在 `runtime/src/requests.ts` |
| 输入 | 服务器访问日志（**X**，权威来源）、页面侧 `PerformanceObserver` 记录（**X**，第二来源，只作交叉）、`manifest.assets[]` 与被引用组件集合（**B**） |
| 判据 | 实际请求集合 ⊆ （被引用组件声明的资产 ∪ `components/shared/` 声明 ∪ 宿主自身白名单 `index.html/CSS/JS/favicon`）；两个来源不一致时以服务器日志为准并记 `REQ-SOURCE-DIVERGE`（warn）；外网请求（非 `127.0.0.1`/`localhost`）单独报 `REQ-EXTERNAL` |
| 裁决 | **默认 warn**（v0.1 现状）；当 `plan.gates` 含 G24 且项目声明「严格隔离」时 **block**（架构 5.5 层三：v1 目标） |
| 消息样例 | `[G24/REQ-UNDECLARED] object=component:hud.status@1.0.0 field=manifest.assets[] current=GET /assets/extra-frame.png 4 times limit=declared asset set remediation=declare extra-frame.png in assets[] or remove the runtime fetch evidence=out/access.log#L88 measuredBy=node@26.8.1` |
| 用例 | `GT-G24-01` 未声明本地请求 / `GT-G24-02` 外网请求 / `GT-G24-03` `shared/` 共享代码被引用（合法）/ `GT-G24-04` 两来源分歧 / `GR-G24-01` `favicon.ico` 不计 / `GR-G24-02` 严格模式开关生效 |

#### G25 组件入库（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g25-publish.ts` |
| 输入 | `manifest.json`（**B**）、contract test 报告（**X**，`--contract-tests`，缺省 `registry/contract-tests.json`，**每个被审计组件都要有**）、`registry/index.json`（**B**）、相对**本地 main 的 HEAD** 的源码 diff 清单（**X**） |
| 判据 | ① manifest 全字段合法；② **每个字段至少有一个消费方**（门禁/校验器/fingerprint 三类，按 §2.4/§2.5 的表机械核对，消费者清单是常量表不是人工判断）；③ `acceptance` 可被同一 Validator 消费（用 `validateOutput` 的规则集合做可行性检查）；④ 跨 ≥2 主题 × ≥2 题材的 contract test 通过（**每个被审计组件都要有报告**，`--contract-tests`，缺省 `registry/contract-tests.json`）；⑤ 索引项 == manifest 摘要；⑥ 「为适配新题材改框架源码次数」= 触及 `packages/**` 的 diff 文件数 `=== 0`。**取法（2026-12-08 第二次改定）**：基准取**本地 main 分支的 HEAD**——main 只在验收合并时前进，语义上就是「上一个已验收状态」；统计 `git diff --name-only <main HEAD>` 并上 `git ls-files --others --exclude-standard`（忽略 `.gitignore` 命中路径）中触及 `packages/**` 的文件数，必须为 0。判据文本未变（仍是「触及 `packages/**` 的 diff 文件数为 0」），变的只是基准来源。**不再有版本基线标签**：开发阶段「每次提交一个标签」的机制已按用户 2026-12-08 17:27 的要求整体移除（本仓 11 枚标签已全部删除，仓库无远端、提交历史未动）；标签只在真正发布时出现，且不参与任何门禁判据。**fail-closed 与不空转**：main 不可用（非 git 仓库 / 没有 main 分支）→ `G25/PUB-BASELINE-UNAVAILABLE` needs-evidence，不得把「算不出来」读成「0 个改动」；分支上**已提交**的改动同样计入（基准是 main 而不是 HEAD），所以「提交一次就消音」的空转不再存在；反过来，在 main 上运行且工作树干净时 diff 为 0、G25⑥ 合法通过——那正是「相对上一个已验收状态什么都没改」的正确结论。**已知边界（fail-closed 方向）**：若本地分支**落后**于 main，且 main 上又有触及 `packages/**` 的提交，`git diff main` 会把这些**已合并进 main 的改动反向算成本分支的改动**，G25⑥ 会误阻断——方向是收紧而不是放行（先 `git merge main` 同步，或在该提交上重跑审计即可恢复）；不为此引入额外状态 |
| 裁决 | block（F1） |
| 消息样例 | `[G25/PUB-CONSUMER] object=component:shot.stat-panel@2.0.0 field=manifest.vignetteStrength current=<no consumer> limit=each field consumed by a gate, the validator, or the fingerprint remediation=remove the field or add it to a gate criterion with a test id evidence=components/shots/stat-panel/manifest.json#/vignetteStrength measuredBy=internal@0.1.0` |
| 用例 | `GT-G25-01` 字段无消费方 / `GT-G25-02` index 与 manifest 不同步 / `GT-G25-03` 缺 `acceptance` / `GT-G25-04` 只在一个主题下通过 / `GT-G25-05` 改了框架源码 / `GT-G25-06` 目录名与 id 不符 / `GT-G25-07` 组件 bundle 内联了宿主类依赖（`three`/`pixi.js`/`gsap`，v0.2 新增：不标 `external` 时 esbuild 会把它们打进组件包，而组件包是分发物，撞「依赖只作本机工具」的裁决） / `GT-G25-08` 缺 main 基准导致 diff 不可算 → `needs-evidence` / `GR-G25-01` 合法组件入库 / `GR-G25-02` 身份类字段（`modality` 等）被判有消费方 / `GT-G25-DIFF-04` 分支上已提交的改动仍计入（基准是 main，不是 HEAD，提交一次不会消音） / `GR-G25-DIFF-04` 分支只改组件时触及 `packages/**` 为 0 |

#### G26 许可准入（PUB）——**已退役（2026-12-08），编号保留、无实现文件**

> 退役原因：资产不需要许可信息（用户裁决）。原计划文件 `gates/src/publish/g26-license.ts` **从未落地**；许可字段改由 `registry/index.json` 的 `licenseSummary.sources/kinds/redistributable` 消费。以下判据文本只作历史参考。

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g26-license.ts` |
| 输入 | `LicenseManifest`（**B**）、资产声明（**B**）、发布包文件清单（**B**） |
| 判据 | ① 每个资产有 `source` + 许可标识（`spdx` 或 `custom`）+ `redistributable`；② 整体清单可生成（`buildLicenseManifest` 不抛）；③ `redistributable:false` 的资产**不得**出现在发布包（用发布包文件清单比对）；④ 组件级许可同判；⑤ `source` 非空且可解析（URL 或具名作者） |
| 裁决 | block（F1）。**「许可可接受性」不判**——那是需求 9.6 待裁决项（D4），本文只判字段齐全与可分发标志 |
| 消息样例 | `[G26/PUB-LICENSE-DISTRIBUTABLE] object=asset:assets/font-display.woff2 field=releaseManifest.files[] current=present in release bundle limit=absent when license.redistributable=false remediation=remove the asset from the release bundle or replace it with a redistributable font evidence=out/release/assets/font-display.woff2 measuredBy=internal@0.1.0`<br>（v0.2 修正：v0.1 写 `current=false limit=false` 却判阻断——`current` 满足 `limit` 还能失败，消息本身无法定位；判据是「不可分发资产不得出现在发布包」，`field`/`current`/`limit` 必须表达**文件是否在包里**而不是许可标志的值） |
| 用例 | `GT-G26-01` `source` 缺失 / `GT-G26-02` 不可分发资产进包 / `GT-G26-03` 清单生成失败 / `GT-G26-04` `source` 为「自有」无出处 / `GR-G26-01` 两处清单一致 / `GR-G26-02` SPDX 与 custom 混排 |

#### G27 依赖与版本（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g27-deps.ts` |
| 输入 | `package-lock.json` diff（**X**）、回归报告（**X**：240 帧顺序复渲 + 独立 seek + 规格核验 + Validator 全套）、新增依赖记录（**X**） |
| 判据 | ① lockfile 有变更时必须附回归报告且报告 `status==='pass'`；② 报告含四项（缺一项即失败）；③ 新增依赖记录了包名/版本/许可字符串；④ 宿主类依赖（hyperframes/three/pixi/gsap）版本变更时，回归报告必须含 3D 与 Pixi 两条链路（若项目含对应模态） |
| 裁决 | block（F1） |
| 消息样例 | `[G27/PUB-REGRESSION-MISSING] object=component:package-lock.json field=packages.hyperframes.version current=0.10.17 -> 0.11.0 limit=regression report attached remediation=attach regression-report.json covering sequential re-render, seek, spec check and validator suite evidence=package-lock.json#/packages/node_modules/hyperframes measuredBy=npm@12.2.2` |
| 用例 | `GT-G27-01` 有 diff 无报告 / `GT-G27-02` 报告缺 seek 项 / `GT-G27-03` 新依赖无许可字符串 / `GR-G27-01` 无 diff（不动则免检）/ `GR-G27-02` 报告四类齐全 |

#### G28 Chrome 升级回归（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g28-chrome.ts` |
| 输入 | 候选版本上的探针回报（**X**）、候选版本回归报告（**X**）、当前锁定值（**B**） |
| 判据 | **触发条件是「修改锁定版本」这件事，不是每次渲染**。① 候选版本上 G11b 的**全部子判据**通过——用 `--candidate-version <v>` 模式把「期望值」临时改为候选值（否则「G11b 要求 `chromeVersion==` 锁定值」与「在候选版本上跑」构成循环，见 §8 A5）；② 回归报告覆盖四类（顺序复渲 / 独立 seek / 规格 / Validator）；③ 报告明确记录 `webglContextCreated: true`（SwiftShader 弃用风险的唯一硬证据） |
| 裁决 | block（阻断的是「改锁定值」这个动作） |
| 消息样例 | `[G28/ENV-CANDIDATE-PROBE] object=env:chrome@154.0.7000.1 field=chromeFlagsBackend current=webglContextCreated=false limit=true on the candidate version remediation=do not change LOCKED_VERSIONS.chrome until a candidate passes G11b with a created WebGL context evidence=out/g28/candidate-probe.json measuredBy=chrome@154.0.7000.1` |
| 用例 | `GT-G28-01` 候选版本 context 创建失败 / `GT-G28-02` 缺回归报告 / `GT-G28-03` 无候选流程 → `NOT-TRIGGERED`（回归：证明「锁定值未改」不构成循环）/ `GR-G28-01` 候选版本全通过并改锁定值 / `GT-G28-04` 实测版本与候选值不符 / `GT-G28-05` 候选版本跑成 beginframe / `GT-G28-06` 候选探针未跑起来 → `needs-evidence` |
| 实现说明（Phase D） | 报告落在 `out/g28/candidate-probe.json`（`CandidateProbeReport`）；`probeAvailable=false` 时判 `needs-evidence` 而不是「context 创建失败」——探针没跑起来不构成失败证据 |

#### G29 主题不写死审计（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g29-theme-audit.ts`；扫描复用 `compiler/src/lint-theme.ts`，但**库尺度**跑全部组件 |
| 输入 | 全部组件源码与 CSS（**B**）、`ctx.raw` 运行期计数（**X**）、`themeOverrides` 与数量（**D**） |
| 判据 | ① 全库 `LINT-THEME-001..006` 未登记命中 `=== 0`（**证据路径是仓库相对真实路径 `components/<group>/<name>/src/...`**，非目录名拼出的伪路径；2026-12-08 更正）；② `ctx.raw` 调用次数 `=== 0`，非 0 时每个调用点必须有三要素 waiver（登记主体/审批方/到期版本，且主体 ≠ 审批方；**登记文件为 `registry/lint-waivers.json`，或 `--lint-waivers`/`--waivers` 传入**，按 `file:line` 命中，`file:line` 由组件 inline sourcemap 从运行期栈帧映射）；③ `themeOverrides` **只记录**比值与 `themeOverridesDigest`，**不设阈值、不阻断**（架构 6.5 撤掉 30% 告警）；④ 每个 override 必须带 `reason`（架构 6.5 末段） |
| 裁决 | block（①②）/ 记录（③④） |
| 消息样例 | `[G29/PUB-THEME-RAW-CALLS] object=component:effect.glitch@1.4.0 field=src/index.ts:22 ctx.raw current=2 calls limit=0 or 3-element waiver remediation=replace ctx.raw with ctx.fill('color.accent') or register a waiver approved by the theme maintainer evidence=components/effects/glitch/src/index.ts:22 measuredBy=internal@0.1.0` |
| 用例 | `GT-G29-01` 库内字面色值 / `GT-G29-02` `ctx.raw` 无 waiver / `GT-G29-03` waiver 过期 / `GT-G29-04` override 无 `reason` / `GR-G29-01` 全库干净 / `GR-G29-02` 合规三项 waiver |

#### G30 契约破坏（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g30-version.ts` |
| 输入 | `manifestVersion/planVersion/sdkVersion`（**B**）、旧产物或旧 plan（**B**）、迁移说明（**X**） |
| 判据 | ① 破坏性变更（删字段/改语义/改枚举取值）必须升主版本；② 提供 `migration.md` 或迁移函数；③ 旧 `planVersion` 的 plan 必须被拒绝或显式迁移（不得「尽力解析」）；④ schema 与本文 §2.3/§2.4 的字段集合一致（`tools/spec-sync.mjs`） |
| 裁决 | block（F1） |
| 消息样例 | `[G30/DELIVER-VERSION-BREAK] object=project:demo-open field=plan.planVersion current=0.1.0 limit=0.2.0 (breaking: encodeSpec.colorMatrix added) remediation=bump PLAN_VERSION and add migration note, or regenerate the plan with the current compiler evidence=out/plan.json#/planVersion measuredBy=internal@0.1.0` |
| 用例 | `GT-G30-01` 改字段不升版本（含 `GT-G30-01a/b/c` 的删字段/枚举减少/类型变更三支） / `GT-G30-02` 旧 plan 被尽力解析（含 `GT-G30-02b` 无迁移路径的版本） / `GT-G30-03` schema 与文档字段集合漂移（含 `GT-G30-03b/c/d` 版本漂移、文档漂移、文档缺失） / `GR-G30-01` 快照+版本+文档三处一致 |
| 实现说明（Phase E） | ① 判据① 的实现是「冻结快照 vs live schema」：`packages/schema/contracts/{plan,manifest,project}.json` 记录字段集合/枚举取值/字段类型，live 侧从 zod 现推；删字段、枚举取值变少、类型变化都判破坏性。② 判据② 走 `schema/src/migrations.ts`：`PLAN_MIGRATIONS` 是逐跳登记表（每跳带 `breaking[]` 与 `note`），`CONTRACT_MIGRATION_NOTES` 覆盖 manifest/schema 两条版本线；登记了却没有实现的跳会被 `E_PLAN_MIGRATION_NOT_IMPLEMENTED` 拒绝。③ 判据③ 由 `readPlanStrict` 落实：当前版本原样通过，旧版本直接 `RefuseError('E_PLAN_VERSION_REQUIRES_MIGRATION')`，显式迁移走 `migratePlan`（0.1.0→0.2.0 是一个真实步骤）；交付包的 `render-plan.json` 就是经它读出来的。④ 判据④ 与 `npm run spec:sync` 共用 `gates/src/publish/contract-sync.ts`，避免两份解析各自漂移。另按 §2.4 的 G30 行校验根 `package.json` 的 `version === SDK_VERSION`。 |


#### G31 交付一致性与留痕（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g31-deliver.ts` |
| 输入 | `RenderFingerprint` 的 `gatesExecuted[]`、`forcedGates[]`、`waivers[]`、`envDriftAllowed`、`status`（**S**，但逐字段断言的是「与其它产物的一致性」，交叉来源是 `plan.gates`（B）与 `run-manifest`（B）） |
| 判据 | (1) `gatesExecuted ⊇ plan.gates`，**但区分两种缺项**（v0.2 修正）：`skippedByChoice`（入口未声明该段）→ 阻断；`skippedByBlock`（前段已 block 导致该段未执行）→ 只记录、不重复报 `DELIVER-GATE-SKIP`（v0.1 会把「因为 G6 block 而没渲」误报成「跳门」，且 remediation「run the missing gates」不可执行）；(2) 每个 `forcedGates` 有 `reason` + `operator`；(3) `forcedGates.length > 0` **或** `envDriftAllowed === true` 时 `status !== 'qualified'`（v0.2 按 §8 A8 扩展）；(4) 每个 waiver 有三要素且未过期；(5) `status==='qualified'` 时不存在 `not-implemented/needs-threshold/needs-evidence` 项：前两者一律阻断，`needs-evidence` 阻断但允许 `--force G31 --reason` 留痕放行；(6) `faultInjectionFlags.length > 0` → **一律拒绝**（不论 force），因为这类 run 为了复现故障故意关掉了 `--strict`/`--no-best-effort`，它的产物不能当交付物；(7) `entry === 'render'`（`gatesExecuted` 不含 P 段）→ 拒绝（§8 A11 的落地形式） |
| 裁决 | block（`needs-evidence` 可 force 留痕） |
| 消息样例 | `[G31/DELIVER-GATE-SKIP] object=project:demo-open field=fingerprint.gatesExecuted current=["G1","G2","G3","G4","G5","G6","G7","G9","G10"] limit=must include G8, G11, G12, G14, G15, G17-G24, G25-G31 per plan.gates remediation=run the missing gates or record them in forcedGates with a reason evidence=out/fingerprint.json#/gatesExecuted measuredBy=internal@0.1.0` |
| 用例 | `GT-G31-01` 跳门（`skippedByChoice`）/ `GT-G31-02` force 无 reason / `GT-G31-03` envDrift 且 qualified / `GT-G31-04` waiver 过期 / `GT-G31-05` qualified 且有 `not-implemented` / `GT-G31-06` qualified 且有 `needs-threshold` / `GT-G31-07` `needs-evidence` 被 force 放行（断言 status 变 unverified）/ `GT-G31-08` **`entry==='render'` 的产物被 publish 拒绝**（v0.2 新增：v0.1 在 §5.7/§5.10 引用了一个不存在的 id `GT-GR-G31-01`，本 id 是它的正名）/ `GT-G31-09` 带 `faultInjectionFlags` 的 run 被拒绝 / `GR-G31-01` `skippedByBlock` 不报跳门（前段 block 时 G31 仍 pass）/ `GR-G31-02` 合法交付产物全过 |

### 4.4 X 类与 D 类的 fixture 要求（架构 7.11 的可执行形式）

```
fixtures/gates/g12/
  must-fail/{exit1.log, fallback.log, unknown-pattern.log}
  must-pass/{gpu-stall-only.log, clean.log}
  positive-log.txt        # 锁定版本确实会打印这些字符串的反向证明
  probe.json              # { hyperframes: "0.10.17", produced: ["sub_timeline_readiness_timeout", "..."] }
```

| 要求 | 判据 | 用例 |
|---|---|---|
| 每个否定断言都有正向 fixture | `positive-*.{log,json,txt}` 里的字符串必须能在锁定工具版本的真实输出中找到；测试用 `assertLiteralProduced` 检查 | `UT-FIX-01` |
| **白名单（允许出现）项不要求正向 fixture**（v0.2 澄清） | 正向 fixture 只约束「否定断言」（判「不得出现」的字符串）。白名单是「出现了也只告警」，若也要求正向捕获，等于把 `three` 的 console 警告当成必须复现的宿主行为。但白名单项必须钉住**产生方 + 版本**（`PCFSoftShadowMap deprecated` → `three@0.187.0` 经宿主转发），否则无法区分「永不着火的白名单」与「已腐烂的规则」 | `UT-FIX-03`（白名单项必须写 `producedBy`） |
| X 类输入的**缺失/截断**必须有 fixture（v0.2 新增） | 每类 X 输入（宿主日志、元数据流、探针回报、访问日志、ffprobe、mtime）各一个「通道为空/截断/不可解析」的样例，断言对应门禁是 `needs-evidence` 而**不是 pass** | `UT-FIX-04` + §4.5 SIL-06 |
| 正向 fixture 随工具升级更新 | `G27` 的报告必须含「正向 fixture 已重跑」一项 | `GT-G27-04` |
| D 类必须有豁免通道 fixture | 每类阈值：一个「合法值不误伤」+ 一个「未声明值必失败」 | `GT-G18-03/04`、`GT-G19-05`、`GT-G20-05` |
| fixture 必须真的经过待验行为 | `fixtures/gates/**` 里的项目由 CLI 真跑，不允许 mock 门禁本身（架构 7.11） | `tools/gate-selftest.mjs` 强制：跑 `render-sdk full`，不直接调门禁函数 |
| **PUB 段例外（v0.2 补）** | G25/G27/G28 的输入（main 基准 diff、lockfile diff、候选 Chrome 探针）不是 `full` 能产出的；要求它们也走 `full` 等于要求一件造不出来的事 | PUB 段的 `gate-selftest` 走 `render-sdk declare` + 注入 PUB 输入（`--inject publish-input.json`），并显式记录「未经过渲染链路」；仍不得直接调门禁函数 |

### 4.5 宿主静默失败 → 具体测试（架构 §7.8 四类 + v0.2 补 SIL-05/06 两类）

每类给：构造方法、期望矩阵（**含「预期拦不住」的格子**）、执行命令、断言点。

#### SIL-01 exit 0 但后段全黑（`fixtures/faults/fx-silent-black`）

| 项 | 内容 |
|---|---|
| 构造 | **v0.2 改（v0.1 的构造自相矛盾）**：一个 `shot` 组件的 `drawAt` 在 `frameIndex >= 120` 时命中一个布置错误的分支（例如把 `endFrame` 写成排他却当包含用），使 120–239 帧什么都不画 → 纯黑，命令照常 exit 0。**不得用「CSS 显隐动画」构造**：`DET-005` 禁止组件 CSS 里出现 `animation`/非 `none` 的 `transition`，那样 fixture 会在 A 段就被 DET 扫描或 G7 lint 拦下，根本到不了 P 段，SIL-01 的期望矩阵永远无法观测（架构 4.2 记录的原案确实是 CSS 动画，但那是**缺陷成因**，不是**可复现的构造**） |
| 期望矩阵 | 必须失败：**G18**（`BLK-UNDECLARED`，未声明黑场）、**G20**（采样区落进黑色区，`solid` 距离远超 `maxDelta`）<br>必须通过：**G14**（帧数 240 够）、**G19**（切点已声明且无额外候选）、**G22**（两次一样地黑，逐帧 hash 全等）、**G12**（exit 0 且日志干净）、**G17**（规格正确） |
| 关键断言 | `G22.status === 'pass'` 且 `G18.status === 'block'` 同时成立——这正是「稳定地黑是合格」的反例，证明 G22 不能替代 G18（架构 7.9 表述修正） |
| 执行 | `node tools/gate-selftest.mjs --fixture fx-silent-black --expect G18,G20 --expect-pass G14,G19,G22,G12,G17` |
| 用例编号 | `SIL-01-a`（G18 阻断）、`SIL-01-b`（G20 阻断）、`SIL-01-c`（G22 通过）、`SIL-01-d`（G14 通过）、`SIL-01-e`（G19 通过） |
| 残留风险 | 黑场若落在无 `sampleRegions` 的区域，G20 也看不见 → `SIL-01-f` 专测该情形：断言 G18 仍阻断、G20 通过（记录为已知残留，架构 7.8 末段） |

#### SIL-02 缺组合根标记 → 静默少帧且 exit 0（`fx-no-root`）

| 项 | 内容 |
|---|---|
| 构造 | 去掉 `<main data-composition-id>`（其余结构完好） |
| 期望矩阵 | 必须失败：**G6-a**（`HOST-ROOT-COUNT`）、**G14**（`FRM-COUNT`，因为输出帧数 < `durationFrames`）<br>必须通过：G19（少帧不改变切点数）、G18（少帧未必全黑） |
| 执行 | 路径 1（先拦）：`node tools/gate-selftest.mjs --fixture fx-no-root --expect G6`，断言 `spawnCalls === 0`（G6-a 在 A 段就阻断，浏览器不起）<br>路径 2（兜底）：`... --fixture fx-no-root --force G6 --expect G14`，断言输出帧数 < `durationFrames` 且 G14 阻断<br>（v0.2 补：v0.1 写成一次跑里 `--expect G6,G14`，但 G6 在 A 段阻断后根本不会渲染，G14 没有观测对象，矩阵自相矛盾；SIL-03 已经用了双路径，SIL-02 漏了） |
| 用例编号 | `SIL-02-a`（G6-a 阻断且不起浏览器）、`SIL-02-b`（force 后 G14 帧数不足）、`SIL-02-c`（G18 通过，少帧未必全黑） |

#### SIL-03 缺 `data-no-timeline` → 45 秒超时（`fx-no-notimeline`）

| 项 | 内容 |
|---|---|
| 构造 | 路径 1：无 GSAP timeline 且不写 `data-no-timeline`（`--inject no-notimeline`）。**2026-12-08 实测漂移**：hyperframes 0.10.17 在 dropFlags `--strict/--no-best-effort` 下**不再卡住**——24 帧全部产出、`maxGap=0ms`，G15 因此 pass；现象改由 G18 死帧拦住。3s watchdog 的覆盖改由路径 2 的卡顿夹具承担（见下） |
| 期望矩阵 | `SIL-03-a`：必须失败 **G6-d**（静态阻断，渲前，`spawnCalls===0`）。`SIL-03-b/c`：宿主不再卡住 → **G18 block**（24 帧死帧）+ **G15 pass**。`SIL-03-d/e`（新增）：夹具组件 `components/shots/stallframe` 在第 1 帧做一次纯 CPU 循环（无时钟/随机，避免 G7 `non_deterministic_code`）→ **G15/STALL-GAP block**（watchdog 在 3s 杀掉进程，整次约 4s） |
| 双路径断言 | 路径 1：正常 `full` → G6-d 在 A 段阻断，浏览器不起（`spawnCalls === 0`）；路径 2：`--force G6` 放行后用卡顿夹具 → G15 以 `mtime` 间隔阻断（`killed after stall timeout`），耗时 < 60s。**不能再用「缺 timeline 会等待 45s」作为断言**：该现象在 0.10.17 上已不可复现 |
| 执行 | `node tools/gate-selftest.mjs --fixture fx-no-notimeline`（a/b/c/d/e 五格；b/c 不设 `--stall-gap`，d/e 用 3000） |
| 用例编号 | `SIL-03-a`..`SIL-03-e`；e 复用 d 并断言只起一次 browser |

#### SIL-04 lint error 默认不阻断（`fx-lint-error`）

| 项 | 内容 |
|---|---|
| 构造 | `<audio>` 缺 `id`，触发 `missing_media_id`（实测为 1 error 且默认仍渲染） |
| 期望矩阵 | 必须失败：**G7**（`LINT-ERROR`，L4 自跑 lint）、**G6-e**（媒体唯一 id 的**独立结构复扫**，不依赖 lint 实现）<br>必须通过：G18（媒体静音不影响画面）<br>**必须证明不是兜底**：G11c（只保证命令带 `--strict`）在 lint 假阴性时什么都不做 → `SIL-04-c` 用假 lint（stub 返回 0 error）验证 G6-e 仍阻断而 G7 通过 |
| 执行 | `node tools/gate-selftest.mjs --fixture fx-lint-error --expect G7,G6 --expect-pass G18 --stub-lint-clean` |
| 用例编号 | `SIL-04-a`、`SIL-04-b`、`SIL-04-c`（stub lint 后 G6-e 仍阻断） |

#### SIL-05 字体回退静默（`fx-font-fallback`，**v0.2 新增，架构 7.8 四类之外**）

| 项 | 内容 |
|---|---|
| 为什么新增 | 架构 7.8 的四类都是「输出错了」，没有一类是「输出看着对、但用了错的字体」。字体 404 时 `document.fonts.ready` **仍会 resolve**（CSS Font Loading §2.2：加载失败也把 FontFaceSet 切到 loaded），v0.1 的 G8① 因此会放过它，片子静默回退到 `serif`——这正是「外观可复现」最容易翻车的一类 |
| 构造 | `fx-font-fallback`：组件声明 `theme.type.family.display`，主题包指向 `assets/font-display.woff2`，fixture 里删掉该文件（或让 `@font-face` 指向不存在的路径），其余完全合法 |
| 期望矩阵 | 必须失败：**G8**（`FONT-FALLBACK`）<br>**必须通过（本类的价值所在）**：**G22**（两次渲染以相同方式回退，逐帧 hash 全等）、G14、G19、G12（exit 0、元数据干净）<br>**可能通过**：G20（若采样区是纯色背景，回退只改字形不改底色）——这一格显式记录为「预期拦不住」 |
| 关键断言 | `probe.fonts.readyResolved === true` 与 `probe.fonts.families.display.checkOk === false` **同时成立**：前者证明「ready 不足以判就绪」，后者是 G8 的唯一阻断依据；并断言 `G22.status === 'pass'`，证明「可复现」不等于「正确」 |
| 执行 | `node tools/gate-selftest.mjs --fixture fx-font-fallback --expect G8 --expect-pass G22,G14,G19,G12` |
| 用例编号 | `SIL-05-a`（G8 阻断）/ `SIL-05-b`（G22 通过，证明不能替代 G8）/ `SIL-05-c`（ready 已 resolve，防止实现退回用 ready 判）/ `SIL-05-d`（声明的族全部正常 → 不误伤） |

#### SIL-06 观测缺失静默（`fx-no-observation`，**v0.2 新增**）

| 项 | 内容 |
|---|---|
| 为什么新增 | v0.1 的每道 X 类门禁都只定义「观测到坏东西」怎么裁，**没有定义「观测没来」怎么裁**，而默认值等价于 pass。于是「让宿主少说话」（截断元数据、清空日志、访问日志不可读）就能静默击败 G12/G15/G24，与四类静默失败同族 |
| 构造 | `fx-no-observation`：宿主正常出片（240 帧、exit 0），但 ① 元数据流被截断成一行 `status:start`；② 日志文件为空；③ 访问日志目录不可读 |
| 期望矩阵 | 必须以 **`needs-evidence`** 形式失败（不是 pass）：**G12**、**G24**<br>必须通过：G14（帧数与命名可判）、G17（ffprobe 仍可用）<br>单独一格：**G15** 在元数据缺失但 mtime 可用时**仍应可判**，不得一律降级<br>必须阻断交付：**G31(5)** |
| 关键断言 | `G12.status === 'needs-evidence'` 且 `G12.status !== 'pass'`（这才是本类的唯一目的）；`--force G31 --reason` 后 `status === 'unverified'` 且 `forcedGates` 留痕 |
| 执行 | `node tools/gate-selftest.mjs --fixture fx-no-observation --expect-status G12=needs-evidence,G24=needs-evidence --expect-pass G14,G17` |
| 用例编号 | `SIL-06-a`（G12 缺元数据）/ `SIL-06-b`（G24 访问日志不可读）/ `SIL-06-c`（G15 元数据缺失但 mtime 可用 → 仍可判）/ `SIL-06-d`（G31 阻断交付） |

**六类 fixture 的当前状态**：架构 7.11 明确记录「四类端到端拦截都还没跑过」。因此 SIL-01..04 是 **Phase A 的第一批验收**（§5.3），SIL-05 随 G8 进 Phase A，SIL-06 随 G12/G24 进 Phase A/C——门禁先证明能拦住这些类，才允许写其他门。SIL-05/SIL-06 是本文在架构四类之外补的两类，**登记 §8 A14**，不改架构 7.8 的编号。

### 4.6 门禁自测框架

```
tools/gate-selftest.mjs
  --fixture <name>            跑 fixtures/faults 或 fixtures/gates 下的项目
  --expect G6,G14             必须 block 的门禁（可逗号分隔）
  --expect-pass G18,G19       必须 pass 的门禁
  --expect-warn G12           必须 warn 的门禁
  --expect-status G12=needs-evidence   必须产生指定非 pass 状态（可重复；v0.2 新增，SIL-06 需要）
  --force <gateId> --reason <text>     透传给被测 CLI（SIL-02/03 的双路径需要；v0.2 补登记）
  --stall-gap <ms>            覆盖 stall 阈值（仅测试）
  --fake-clock                注入 mtime 时钟（仅 G15 粗粒度场景；v0.2 补登记）
  --stub-lint-clean           把 lint 工具替换为「0 error」（仅 SIL-04-c）
  --expect-absent G22         该门不得产生任何裁决（退役门/阶段跳过用；v0.2 补登记）
  --case <id,...>             只跑指定格（否定路径自测用；未知 id 直接失败，不会静默跑 0 格）
  输出：{ fixture, verdicts: GateVerdict[], ok: boolean, diffs: string[] }
  并发：自测与 tests/gates 的真渲染用例共用一套跨进程渲染池（out/.render-pool，**固定 4 槽位，
        不跟 CPU 数走**）。分工按「是否对时序敏感」而不是按资源分组：
        · 只断言像素/裁决/退出码的用例（phaseC/phaseD 契约矩阵、CLI 退出码、probe）取 1 个槽位并行；
        · 时序类门（G19 切点、G3b 守卫）与自测矩阵（带 maxDurationMs / --stall-gap 预算）
          取满 4 个槽位「独占」——等价于原来的全局串行，只等干净在跑的渲染，不再让新渲染插进来。
        每次运行独占自己的产物根目录 out/selftest/p<pid>-<ts>/，不再用会被并发撞车的固定目录。
  缓存（可随时删，不影响判据）：测试与门禁进程统一 NODE_COMPILE_CACHE=out/.node-cache（V8 代码缓存）；
        UT-VAL-02 的 240 张 PNG 夹具按「生成器源码摘要 + 张数 + 宽高」内容寻址缓存在
        out/.fixture-cache/png/，命中时逐张比对 sha256，不符即重建。
  实测量级（2026-12-08 18:0x–18:3x，20 vCPU，每套件各跑一次）：`test:gates` 212.9s → 126.3s（暖编译缓存）/
        134.0–139.4s（连跑 3 轮，每轮清空 out/ 且相对 main 改过 packages/**，三轮帧 sha256 汇总一致）、
        `npm test` 37.7s → 11.5s、`test:e2e` 20.5s → 20.2s、`test:silent` 45.6s → 46.3s（独占不并发，故不变）。
  用例数口径（与旧记录对不上时以本条为准）：`node --test` 打印的 `tests 134`/`tests 273` 是**运行时**计数；
        tests/gates/*.test.ts 的 `test(` 声明行只有 96 行，差额 38 来自循环生成的矩阵格
        （phaseC-contract 3 行声明 → 30 格，phaseD-contract 2 行 → 13 格）。静态数不等于用例数。
  与旧句「`test:gates` 203–250s（111 例）／`test:silent` 约 200s（26 例）」的关系：
        · 111 例写于 cf2b041（Phase C 期记录）；当前 HEAD 实测 134 例且 fail 0。我没有在 cf2b041 上跑过，
          因此**不复现、也不推断差额来源**，只按实测改。
        · 「约 200s」在当前 HEAD **不可复现**：本日两次独立测量 45.633s（本工作树基线）与 47.39s（同日诊断）。
          旧数字的测量条件无法证实，故按实测改，并保留此说明备查。
```

| 规则 | 内容 |
|---|---|
| 不允许直接调门禁函数 | 必须走 CLI 全链路，保证「经过待验行为」（架构 7.11） |
| 期望矩阵是数据 | 每个 fixture 一个 `expectations.json`；新增门禁时同步补格，缺格即失败（`UT-FIX-02`） |
| 只允许两个 stub + 两个通道改写 | `--stub-lint-clean`（证明兜底独立）、`--fake-clock`（G15 的 mtime 场景）；另有 `--stall-gap`（阈值覆盖）与 `--force` 透传（双路径）。其余一律真跑。v0.2 明确：**带 `--force` 或 `faultInjection` 的产物一律不得登记为 baseline** |
| 运行时长上限 | 单个 fixture `< 90s`（除 3D fixture）；超时即视为失败，防止把超时当通过 |
| 报告 | 输出 NDJSON 供 CI 归档；每行含 `gateId/status/ruleId/evidence` |

### 4.7 新增或修改门禁的流程（架构 7.9 与 7.11 的落地）

| 步骤 | 要求 | 缺了会怎样 |
|---|---|---|
| 1 | 写「它拦住了哪道旧门拦不住的失败」一段，并按 §4.2 四条件逐条判定是否重复 | 会造出重复门禁（架构 7.11 最后一条） |
| 2 | 写 `independenceSource`（B/S/X/D 哪一类，以及来源文件），填进 `registry.ts` | 与已有门无法区分主拦/兜底 |
| 3 | 提供 `fixtures/gates/<gateId>/must-fail` 与 `must-pass` 两侧 | 只测失败会把门写成「什么都拦」 |
| 4 | 若为 X 类否定断言，提供 `positive-*` fixture | 宿主换措辞后静默变 no-op |
| 5 | 若为 D 类，提供豁免通道两侧 fixture | 阈值会误伤合法片 |
| 6 | 把测试 id 登记进本文件 §4.3 对应卡（文档与代码同 PR） | 文档说 29 道、代码 30 道，验收无法对账 |

---

## 5. 分阶段实施计划

### 5.1 阶段依赖图

```mermaid
flowchart LR
  P0["Phase 0<br/>契约先行<br/>schema + 类型 + fixture 骨架"] --> PA["Phase A<br/>静态闭环 + 六类静默失败<br/>G1-G12, G14, G15"]
  PA --> PB["Phase B<br/>音频与 Validator<br/>G17-G23"]
  PA --> PC["Phase C<br/>组件库 / 主题 / 按需加载<br/>G25, G29, G24 严格模式"]
  PB --> PD["Phase D<br/>3D 与游戏<br/>G11b 的 WebGL 分支 + G28"]
  PC --> PD
  PD --> PE["Phase E<br/>交付留痕与发布收口<br/>G26, G27, G30, G31"]
  PB --> PE
```

**为什么 B 与 C 可以并行、D 必须在 B+C 之后**：D 的验收依赖 Validator 能在真实 3D 帧上跑（B）与组件契约（C）；反过来 D 的失败模式（context 创建、后处理偏色）需要 B 的 G20/G22 才有判据。C 与 B 无共享产物（C 改 registry/themes，B 改 validator/postprocess），可双线推进。

### 5.2 Phase 0：契约先行

| 项 | 内容 |
|---|---|
| 交付物 | ① `packages/schema` 全部类型与 `json-schema/*.schema.json`；② `GateVerdict/GateError/ValidationReport/RenderFingerprint` 四个核心类型；③ `tools/spec-sync.mjs`（文档字段 ↔ schema 双向断言）；④ `fixtures/` 目录骨架与六个 faults fixture 的**空壳工程**（能编译、不渲染）：`fx-silent-black`/`fx-no-root`/`fx-no-notimeline`/`fx-lint-error`/`fx-font-fallback`/`fx-no-observation`；⑤ `.dependency-cruiser.cjs` 八条规则（5 条架构 + 3 条本文补充，§1.9）；⑥ `naming.ts` 占位 |
| 进入条件 | 本文件评审通过；架构 v0.2 不再变动；**`git init` + 本地 `main` 分支**（v0.2 补：目标目录当前不是 git 仓库，而 G25⑥ 的 diff 计数与 G27① 的 lockfile diff 都以 git 历史为前提，缺这一步两条判据不可执行。2026-12-08 起基准是 main 的 HEAD——这里原本要求「打基线 tag `baseline/v0`」，该标签机制已按用户要求整体移除） |
| 完成判据 | `npm run build` 通过；`UT-SCHEMA-*`（≥12 例）通过；`spec-sync` 报告 0 差异；`UT-DEP-01..08` 全部通过（含故意违规的负例）；四个 fault 工程能被 `hyperframes lint` 解析（证明结构合法） |
| 对应门禁 | 无门禁执行。**但定义 G1/G4/G6/G31 的输入类型**——这四道门对契约最敏感，类型错则后续全身返工 |
| 可独立验证什么 | 「契约字段是否有机器可校验形态」：`CT-SCHEMA-01` 用一份 §2.3 的手写 sample 走 schema 校验必须通过，且故意改一个枚举值必须失败 |
| 不依赖的未决项 | D1/D2/D4/D5/D7/D8 全不依赖；**D6（包名）用占位**；D3（阈值）只在类型里留 `number 或 null`，不给值 |
| /tdd 首批红测 | `UT-SCHEMA-01` 未知字段拒绝 / `UT-SCHEMA-04` `granularity` 八值枚举 / `UT-SCHEMA-07` `expect.kind` 五种判别式 / `UT-SCHEMA-10` 文档↔schema 一致 |
| 风险 | `zod` 与 JSON Schema 双份漂移 → 用 CI 断言而非人工同步（§2.8） |

### 5.3 Phase A：静态闭环与六类静默失败

| 项 | 内容 |
|---|---|
| 交付物 | ① L1 `normalize`；② `registry` 的**本地目录扫描版**索引（不发布、不做按需优化）；③ L3 `compiler` + `adapter-dom` + `adapter-pixi`（最小）+ 结构标记生成 + `moduleDigest`；④ L4 的 A/B/C/M 段 14 道门（G1–G12、G14、G15；按判据计 16 项，G11 拆 a/b/c）；⑤ L5 `runtime`（argv、driver、capture、watchdog、renderEnv、probe）；⑥ CLI 五入口（`declare/preflight/probe/render/full`）；⑦ 四个 faults fixture 的**真实坏合成**；⑧ `tools/gate-selftest.mjs` |
| 进入条件 | Phase 0 完成；本机有捕获浏览器 158.0.8127.88（`chrome-headless-shell`）与 HyperFrames 0.10.17（〔实测〕环境；系统 Chrome 152 不参与） |
| 完成判据 | ① `SIL-01..05` 全部按期望矩阵通过（含「预期拦不住」的格子）；`SIL-06-a/b` 通过（`SIL-06-c/d` 随 B/E 阶段）；② 240 帧 DOM 样片 `render` 成功且 `G14` 通过；③ ~~`fx-no-notimeline` 在 3 秒内报错~~（**2026-12-08 作废**：宿主 0.10.17 在 best-effort 下不再卡住，G6-d 仍在渲前阻断；3s watchdog 的覆盖改由 `SIL-03-d/e` 的卡顿夹具承担），且正常路径 `spawnCalls === 0`；④ `fx-no-root` 双路径各自成立（`--force G6` 前 G14 不可见，见 SIL-02）；⑤ `fx-lint-error` 被 G7 与 G6-e 双拦，且 `--stub-lint-clean` 下 G6-e 仍拦；⑥ `UT-GATE-01..07` 通过（07 = §2.5 输入表完备性）；⑦ 每条 `block` 消息都能通过 §2.2 的五要素检查（`UT-GATE-04`）；⑧ `UT-RT-04/05` 通过（帧→秒换算、resolution 预设映射） |
| 对应门禁 | **G1、G2、G3a、G4、G5、G6、G7、G8、G9、G10、G11a、G11b、G11c、G12、G14、G15**（14 道门 / 16 项判据，其中 G3b 在 Phase B 补） |
| 可独立验证什么 | 「这台机器能不能按承诺模式出片」＋「六类静默失败会不会漏」＋「宿主结构生成是否正确」。Phase A 结束时，一个纯 DOM/Pixi 项目已经能出 PNG 序列并通过 A/B/C/M 段全部门禁 |
| 不依赖的未决项 | D1（无 3D 模式）只影响 `renderMode=no-3d` 路径，Phase A 用 `standard` 全 DOM 即可；D2（Skia）不影响；~~D8（G22 成本）~~ 已随 G22 退役关闭 |
| D8 的临时处理 | Phase A 不清 `full` 默认渲两次：改用 `--register-baseline` 在**测试夹具**里登记一次 baseline，第二次渲染与之比对（等价 C1，成本 1×）。**这是测试专用降级，不是产品默认**，因为 D8 未裁（§7.1 D8） |
| 3D 成本考量 | Phase A 不含 3D，240 帧 DOM 约 30 秒（〔实测〕30.2–30.4s），四类 fixture 合计 `< 6 分钟`，可进每次 CI |
| /tdd 首批红测 | `GT-G06-01` 缺组合根 → 先写「期望 block」的测试，再实现 `g06`；之后 `GT-G14-01`、`SIL-01-a` |
| 风险 | ① 探针段（G8/G11b）要起浏览器，CI 环境可能无 Chrome → 用 `SKIP_REAL_CHROME` 环境变量显式跳过并让 CI 报告「未执行」，**不允许**静默通过（否则 G8 变成 no-op）；② `fx-no-notimeline` 若被 G6-d 提前拦住，就测不到 G15 → 保留 `--force G6` 的第二条路径；**注意宿主漂移**：缺 timeline 不再导致卡住，watchdog 覆盖改用 `SIL-03-d/e`（`fx-stall-frame`） |

### 5.4 Phase B：音频与独立 Validator

| 项 | 内容 |
|---|---|
| 交付物 | ① L6 `postprocess`（两遍 loudnorm、alimiter、mux、解码复测）；② L7 `validator`（单遍扫描、NDJSON、8 组规则、归因、`VAL-SELF-001`）；③ P 段 7 道门（G17–G23）；④ G3b（渲染期越权读）；⑤ `ValidationReport` 与 `report.json` 输出；⑥ 音频 fixture（非静音 10s 1kHz、多轨、静音段） |
| 进入条件 | Phase A 完成（有稳定 PNG 序列与可用的 `FrameSet`） |
| 完成判据 | ① 四类注入（死帧、黑场、错位切点、越界颜色）各自被对应规则发现且 **exit 10**（§3.1 表没有 exit 1，2026-12-08 更正）；② 合法样例的交付口径随「相对 main 的 diff」变化，不再随标签变化：**在功能分支上且相对 main 触及 `packages/**` 时** G25⑥ 阻断 → exit 10（此时不可交付是仓库状态的正确结论）；**在 main 上（或分支未触及 `packages/**`）时** G25⑥ 合法通过、媒体链路全 pass → qualified / deliverable=true / exit 0。因此本条不写「当前仍 exit 10」这类会随仓库状态漂移的结论；png-sequence 下另有 G31(5) 看到 G17/G21 `not-implemented`；G28 已在 Phase D、G30 已在 Phase E 实现，G22/G24/G26 退役后不再是阻断源。**2026-12-08 第二次返工（去标签）**：版本基线标签机制整体移除，基准改为 main 的 HEAD；E2E-02 改为**自洽断言**——测试用同一份基准（`computeGitBaseline`）自己算是否触及 `packages/**`，再断言交付裁决与之一致（触及 → G25⑥ block + `unverified` + `deliverable=false` + exit 10；未触及 → 无 G25⑥ block + `qualified` + `deliverable=true` + exit 0）；③ 240 帧 1080p 扫描峰值 RSS `< 300 MB`（对照架构实测 6.72 GB）；④ `GT-G18/G19/G20/G21/G23` 全绿（G22 已退役）；⑤ 报告含 `toolVersions` 与 `thresholdSource`；⑥ G20 对未实现的 `kind` 报 `needs-threshold` 而非 pass |
| 对应门禁 | **G3b、G17、G18、G19、G20、G21、G22、G23**（8 道） |
| 可独立验证什么 | 「片子是否合格」，以及「不合格时是不是能指到具体组件与帧区间」。Phase B 结束时 `full` 入口能给出合格/不合格 + 归因报告 |
| 不依赖的未决项 | 色差阈值（D3）→ `ramp/palette/effect` 三类走 `needs-threshold`，只启用 `solid`；LUFS/TP（D3）→ 恒 `needs-threshold`，不影响 mux 与测量链路实现 |
| D8 影响 | ~~G22 默认自比对（2×）~~：**G22 已于 2026-12-08 退役**，默认只渲一次（`reproStrategy='none'`），D8 的 2× 成本问题随之关闭；`--register-baseline`/`--baseline` 保留为指纹留痕能力 |
| 3D 成本考量 | 本阶段用 2D 与 Pixi 帧；3D 帧的 G18/G20 标定留到 Phase D（架构 12.3 第 4 项） |
| /tdd 首批红测 | `GT-G19-03` 切点错位超容差（先用受控 PNG 序列，不依赖渲染）/ `UT-VAL-02` 内存上界 / `GT-G22-01` 单帧不同 |
| 风险 | ① 自动切点在真实帧上可能误报（架构 12.3#4）→ 先用已知切点的成片标定，记录误报率，再定 `cutThreshold`；② `ffmpeg` 版本差异影响 LUFS 读数 → 版本进报告与 fingerprint |

### 5.5 Phase C：组件库、主题、按需加载

| 项 | 内容 |
|---|---|
| 交付物 | ① `registry/index.json` 发布与同步校验；② 组件 manifest 全量校验 + 「字段必须有消费方」机械核对；③ 两套主题（`dark-grid`、`light-editorial`）与 `variants`；④ `ctx.style/fill/stroke/text/material/light/post` 的受控入口 + `ctx.raw` 计数（含哨兵 `raw-calls-channel`）；⑤ `closure` 裁剪与 barrel 禁止的静态检测；⑥ `runtime-loader` 浏览器侧注册；⑦ ~~G24 的服务器日志采集与严格模式~~（**G24 已退役**，`--access-log`/`--strict-isolation` 入口保留、不参与裁决）；⑧ 至少 6 个组件（2 `layout`、1 `dataviz`、1 `hud`、1 `effect`、1 `segment`）跑通跨主题 contract test；**实际落地为 7 个组件 × 2 主题 × 2 题材**（另含真实链路复用的 `shot.open`） |
| 进入条件 | Phase A 完成（需要编译与渲染链路）；与 Phase B 可并行 |
| 完成判据 | ① `only-a` 时 B 组件模块请求 0、B 资产链请求 0（真浏览器 + 真 HTTP 服务器双向核对）；② barrel 与「字段无消费方」被检出（夹具落法为 `components/shots/barrel` + `G25/PUB-CONSUMER`，不是文档初稿的 `viol-*` 命名）；③ 同一组件在两套主题下过 G3a、G20（`solid`）与 G29 主题纪律；④ 新增一个组件不改 `packages/**`（对**本地 main 的 HEAD** 取 diff，见 §4.3 G25⑥；基准不依赖任何标签，分支上已提交的改动同样计入——因此里程碑提交不会被误判成「没改框架」）；⑤ ~~G24 严格模式~~（已退役，作废）；⑥ `GT-G29-01/02` 通过 |
| 对应门禁 | **G25、G29**、G2/G3a 的库尺度复核（G24 已退役） |
| 可独立验证什么 | 「加组件不改框架」「换主题外观确实变」「未用组件资产确实不加载」——三条都是需求 8 的判据 |
| 不依赖的未决项 | ~~D4（许可准入规则）~~：**G26 已退役，D4 不再是阻塞项**；D6 仍是占位 |
| 3D 成本考量 | 无 3D |
| /tdd 首批红测 | `GT-G25-01` 字段无消费方 / `CT-MANIFEST-02` 目录名与 id 不符 / `GT-G24-03` shared 被引用合法 |
| 风险 | ① 「字段必须有消费方」的消费方清单是常量表，会被写成「都算 fingerprint」→ 必须按 §2.4/§2.5 逐字段列，禁止通配；② 按需加载的「请求数为 0」判据依赖服务器日志，若宿主换服务器实现则读数失效 → 正向 fixture 必须覆盖 |

### 5.6 Phase D：3D 与游戏能力

| 项 | 内容 |
|---|---|
| 交付物 | ① `adapter-three` 完整（`ctx.material/light/post`、逐帧显式 `render`）；② 3D 场景组件（模型 + 材质 + 灯光 + 阴影 + 后处理 + 相机推拉）；③ 游戏类原语（精灵表、瓦片、粒子、确定性模拟、碰撞简版）与 2 个游戏组件；④ G11b 的 WebGL context 判据在 3D 项目上跑通；⑤ G28 的 `--candidate-version` 模式；⑥ 3D 成本测量（240 帧软件光栅 / GPU、单帧 seek） |
| 进入条件 | Phase B（Validator 能在真实帧上判）与 Phase C（组件契约）完成 |
| 完成判据 | ① ~~3D 240 帧软件光栅 `G22` 自比对全等~~（**G22 已退役**，不再作为判据；3D 的帧一致性改为留痕）；② `--workers 4` + `--allow-env-drift` 产出 C3 对照报告（差异帧数/像素/通道字节/最大通道差），且**不判不合格**；③ 相机推拉渲染正确（架构 12.3#5）；④ 鼠标/键输入重放不引入非确定性（`DET-008` + `G14` 乱序重放）；⑤ `GT-G11-07`（WebGL 创建失败 → F3）在禁 GPU 环境复现；⑥ `GT-G28-01` 在候选版本上能给出 `webglContextCreated` 读数 |
| 对应门禁 | **G11b（WebGL 分支）、G28**，以及 G4/G14/G18/G20 在 3D 帧上的标定（G22 已退役） |
| 可独立验证什么 | 「3D 与游戏类是否真的可复现」——这是 v1 范围的核心承诺，不能在立方体 demo 上宣称 |
| 不依赖的未决项 | D1（无 3D 模式）与 D2（Skia）都不影响 D 本体（D 就是 3D 主路径） |
| 3D 成本考量 | 240 帧软件光栅 1:42–2:07（〔实测〕），自比对 3:24–4:14；单帧 seek 6.33s。因此 3D 的 G22 不进每次 CI，进 nightly；每次 CI 只跑 24 帧 3D 冒烟（约 12–14s） |
| /tdd 首批红测 | `GT-G22-01` 在 3D 组件上注入跨帧状态 / `UT-RT-03` `DET-007` 调用计数 == 帧数 |
| 风险 | ① 软件光栅下 GPU stall 警告会让 G12 频繁告警 → 必须留在白名单（已有）；② 后处理（bloom）在 G20 下会被 `effect` 覆盖，若组件声明成 `solid` 会误伤 → 组件模板必须给 `effect` |
| 实施现状（2026-12-08） | ① `adapter-three` 落在 `compiler/src/adapters/three.ts`（主题→场景配置，缺 token 抛 `E_THREE_TOKEN_MISSING`）+ `three-page.ts`（页面运行时：`material/light/post` 受控入口、每帧显式 render、单趟后处理）；② `components/shots/orbit`（模型+材质+灯光+阴影+后处理+相机推拉）；③ 游戏原语 `packages/game`（精灵表/瓦片/粒子/确定性模拟/碰撞/输入重放）经 `ctx.primitives` 注入，两个游戏组件 `shot.sprite-runner`、`shot.particle-storm`；④ G11b 的 WebGL 分支在 3D 项目上跑通（`GT-G11-07` 用 `--probe-no-webgl` 复现 block）；⑤ G28 的 `--candidate-version` 已实现（`gates/src/publish/g28-chrome.ts`）；⑥ 实测（本机 SwANGLE/SwiftShader、640×360）：240 帧单遍 S6 ≈ 17.6s，两遍 35.2s，两遍逐帧 SHA-256 差异 0/240；单帧 seek 1.94s 且与顺序渲染 frame#120 逐位一致；**GPU 路径未测**（CLI 拒绝 `--backend chrome-gpu`，本机也无独显） |
| 与实现口径的差异 | 见 §5.6.1（逐条登记文档怎么说、代码怎么做、为什么按代码、证据位置） |

#### 5.6.1 Phase D：文档与实现的差异登记（2026-12-08）

每条都按「文档怎么说 → 代码怎么做 → 为什么按代码这一侧 → 证据位置」写；与实现相反或已不存在的旧条目不再保留。**这些条目都不构成判据放松**：判据要么没变、要么改严（D6），要么只作用于新增能力（D3）。

| # | 文档怎么说 | 代码怎么做 | 为什么按代码这一侧 | 证据位置 |
|---|---|---|---|---|
| D1 | ARCHITECTURE §6.3 的 `expect.kind` 表把 `effect` 列为已实现（只判「区域非空且不是纯黑」），`g20-color` 的实现注释也这么写 | `colorDecision('effect')` 恒返回 `needs-threshold`，`effect` 分支排在阈值判定之后、当前不可达，产出 `G20/COL-KIND-UNSUPPORTED` | D3（色差阈值）未裁，本阶段不新增正式值；`needs-threshold` 不是 `pass`，不构成放行 | `packages/gates/src/thresholds-policy.ts:36`、`packages/gates/src/post/g20-color.ts:117`、`:134` |
| D2 | §5.6 风险行要求 3D 组件模板声明 `effect`；ARCHITECTURE §6.3 把 `effect` 列为合法 kind | `SUPPORTED_ACCEPTANCE = ['solid']`，声明 `effect` 的组件入库时 `G25/PUB-ACCEPTANCE` 判 `needs-threshold` | 与 D1 同源；把 G25 的支持集扩到 `effect` 等于放宽入库判据，本阶段不做 | `packages/gates/src/publish/g25-publish.ts:39`、`:161` |
| D3 | 修正前 §4.3 G14⑧ 与 ARCHITECTURE §4.4 的 DET-007 都写「只对 `drawContract.perFrameRender: true` 的实例生效」，没有 three 限定 | 代码追加 three 限定：`modality === 'three'` 或 `capabilities.requiresThree === true` | 照字面实现会让既有 DOM 组件（`SIL-01-a/d`、`E2E-01`）在没有任何 three 调用时被判 `needs-evidence`；three 实例上仍强制 `renders === draws`；本判据是 Phase D 新增，此前不存在，因此没有「原有能力被放过」 | `packages/gates/src/mid/g14-frames.ts:110-112`；两处规格文本已于 2026-12-08 同步修正 |
| D4 | 未登记宿主的 lint 文件选择规则（哪些脚本参与确定性扫描） | vendor 产物必须命名 `*.min.js`；宿主的 `collectExternalScripts` 对 `*.min.m?js` 直接跳过扫描 | 用 `.js` 命名时 minified three 会被当组件源码判 `G7/LINT-ERROR`（实测 2 errors）；改名不是放宽 G7（组件包与内联脚本仍被扫），而是对齐宿主「已压缩第三方库不是组合源码」的既有约定（`gsap.min.js` 走同一条路） | `node_modules/hyperframes/dist/chunk-WN5SCLO5.js:12295`；`packages/compiler/src/adapters/three.ts`（`THREE_VENDOR_FILE`／`THREE_ADAPTER_FILE`） |
| D5 | §7.7 G28① 要求「候选版本上 G11b 的**全部子判据**通过」 | 探针不渲帧：`chromeFlagsBackend`／`captureModeActual` 取自候选版本上的一次真实渲染（`buildCandidateProbe(probe, first.renderEnv)`）；探针没跑起来 → `probeAvailable=false` → `needs-evidence` | 探针阶段观测不到这两项；把「未观测」写成 `pass` 或 `block` 都是伪造证据 | `packages/sdk/src/run.ts:204`、`:340`；`packages/gates/src/publish/g28-chrome.ts` |
| D6 | G11b 判据 b 写「`requiresWebGL` 时 WebGL context 真能创建」；`ProbeReport.webglContextCreated` 是单一布尔 | `requiresThree` 的工程只认 **WebGL2**；其余工程保持「任一 WebGL 上下文」（2026-12-08 收紧） | 实测 `--disable-webgl2` 下旧读数仍为 `true`，但同一份 3D 页面 three 直接抛 `Error creating WebGL context`、`renderCounts` 为空 → 假阳性。收紧是**改严**，影响面仅含 three 组件的工程（本仓只有 `shot.orbit`），非 3D 工程读数不变 | `packages/runtime/src/probe.ts:68`；`tests/gates/g11-no-webgl.test.ts`（`GT-G11-07b`／`GR-G11-07`） |
| D7 | 架构未定义 `ctx.primitives` 的形态（仅 DEBATE_DEVELOPMENT R1-12 提到这个名字） | 宿主把 `@render-sdk/game` 打成 `vendor/game.min.js`（全局 `__renderSdkGame`）并作为 `ctx.primitives` 注入；组件不 import 任何 `@render-sdk/*` | 组件 import `@render-sdk/*` 会被 G25 的 barrel 规则拦（`PUB-BARREL-IMPORT`）；宿主注入让内置与自定义组件走同一路径，不开特权通道 | `packages/compiler/src/index.ts`（vendor 打包）；`packages/compiler/src/host-template.ts`（`PRIMS`） |
| D8 | 未写 `__renderSdk:render-count` 的计数口径 | bootstrap 在时间线推进前先 `drawAt(0)`，覆盖第 0 帧的 three 实例会多一次 draw → 240 帧工程实测 `draws=241, renders=241`；判据是 `renders === draws` 与 `renders >= 活跃帧数`，**不是** `renders === durationFrames` | 计数与活动帧数差 1 是构造使然（首帧预绘）；拿绝对帧数当判据会把正常工程误判成少渲 | `packages/compiler/src/host-template.ts:257`（`drawAt(0)`）、`:184`（计数行格式）；`out/phaseD/three-240/hyperframes.log:405`（本地产物，可按本节末的复跑命令重新生成） |

**未验证项（是缺口，不是差异）**：① GPU 路径的 3D 成本未测——CLI 拒绝 `--backend chrome-gpu`（架构 8.3 的 C3 控制路径），本机也无独显；② ARCHITECTURE §12.3 #6 的贴图／骨骼／动画／KTX2／Draco 未验证——本轮 3D 组件用程序化几何、无资产（符合「不需要资产许可信息」的口径）；③ 完成判据②的 C3 对照报告（`--workers 4` + `--allow-env-drift`）未产出——G22 退役后链路里没有对应脚本，且 `--backend chrome-gpu` 被拒，只能走单 worker 软件光栅。

**复跑命令（D8 与 240 帧证据）**：

```bash
# 240 帧两遍（S6 两遍 ≈35.2s；两遍逐帧 SHA-256 差异 0/240）
NODE_ENV=test node --experimental-strip-types packages/cli/src/index.ts full \
  --project fixtures/projects/three-240.json --out out/phaseD/three-240 --repro self-compare --json
# 单帧 seek（1.94s，产物与 frames/frame_000121.png 逐位一致）
node_modules/.bin/hyperframes render --format=png-sequence --fps=24 --workers=1 \
  --output=/tmp/seek120 --composition=out/phaseD/three-240/index.html --strict --no-best-effort \
  --experimental-fast-capture=false --no-browser-gpu --debug --start=5 --end=5.041666666666667
```

### 5.7 Phase E：交付留痕与发布门禁收口

| 项 | 内容 |
|---|---|
| 交付物 | ① G26 许可清单（组件包 + 交付包两处）；② G27 依赖回归报告模板与校验；③ G30 版本兼容与迁移；④ G31 五项断言 + 两档 `--force`；⑤ L9 证据层（`RunManifest`、`fingerprint.json`、`evidence/` 索引）；⑥ 交付包结构（视频 + 报告 + fingerprint + 许可清单 + plan 只读副本）；⑦ CI 全量流水线 |
| 进入条件 | Phase B 与 D 完成（要有真实产物与 C1 结论可留痕） |
| 完成判据 | ① `render` 入口产物被 publish 拒绝（`GT-G31-08`）；② 跳门、force 无理由、envDrift 却 qualified、waiver 过期四种情形各自阻断；③ `needs-evidence` 被 `--force G31` 放行后 `status` 变 `unverified`（不是 `qualified`）；④ 交付包自洽（fingerprint 的 `artifacts[]` 全部可解析）；⑤ 许可清单两处一致 |
| 对应门禁 | **G26、G27、G30、G31** |
| 可独立验证什么 | 「这份交付能不能追溯到条件与判据」——即需求 7 的「可校验」在交付层面的兑现 |
| 不依赖的未决项 | D4（许可可接受性）→ 只判字段齐全；D5（`--force` 在 CI 是否允许）→ 默认允许但留痕，若裁「禁止」只改 `cli` 的一个开关 |
| 风险 | `needs-evidence` 的 `--force` 出口会被滥用成「默认放行」→ G31(5) 必须把 `forcedGates` 写进 fingerprint 且 `status` 降 `unverified`，让下游 publish 拒绝 |

| 实施现状（2026-12-08） | ① **G26** 已退役（用户裁决：资产不需要许可信息），**无实现文件**；交付包里的 `license-manifest.json` 由 `registry/index.json` 既有 `licenseSummary` 按本次 plan 的组件汇总（不新增资产元数据、不参与交付裁决），「组件包 ↔ 交付包两处一致」由 `npm run registry:index` 的索引同步（G25⑤）承接。② **G27**：模板落为 `registry/regression-report.template.json`（占位符故意非法），形态校验 `checkRegressionReportShape`，新增 `G27/PUB-REPORT-MALFORMED` 与 `G27/PUB-REPORT-INCONSISTENT` 两条收紧判据。③ **G30**：`gates/src/publish/g30-version.ts` + 冻结快照 `packages/schema/contracts/{plan,manifest,project,fingerprint}.json` + 显式迁移 `schema/src/migrations.ts`（`readPlanStrict` / `migratePlan`）+ 文档↔schema 比对 `gates/src/publish/contract-sync.ts`（与 `tools/spec-sync.mjs` 同一份实现）。④ **G31**：门禁实现与 `tests/unit/gates/g31.test.ts` **相对 main 逐字节未改**——七条判据是 main 既有实现，本轮只是追认、未改判据；`needs-evidence` 的 `--force G31 --reason` 留痕出口在 main 上已有 `fixtures/faults/fx-no-observation` 的 `SIL-06-d2` 覆盖（`expectFingerprintStatus: unverified`）；本轮新增的只有 §3.2 的 `--allow-unverified` 接线（注入一次 `G31` 的 forcedGate，配 `UT-CLI-07` / `UT-CLI-07b`）。§4.3 用例表里的 `GT-G31-07` 是规格编号，全仓没有对应测试（见 E3）。⑤ **L9 证据层**：`packages/sdk/src/evidence.ts` 产出 `evidence/index.json`（逐条 `kind / resolved / resolvedPath`），`run-manifest.json` 的 `artifacts[]` 与 `evidence[]` 同源同 runId。⑥ **交付包**：`packages/sdk/src/deliver.ts` 产出 `<outDir>/deliver/`——视频（`out.mp4`）或帧清单（`frames-index.json`）+ `validation-report.json` + `fingerprint.json` + `run-manifest.json` + `license-manifest.json` + `render-plan.json`（0444 只读副本，经 `readPlanStrict`）+ `evidence/index.json` + `package.json`（文件摘要与自洽结果）；不自洽直接抛 `E_DELIVER_INCONSISTENT`。⑦ **CI**：落地为 `tools/ci-full.mjs`（`npm run ci:full`），按序跑 verify → build → test → test:gates → test:silent → test:e2e，任一步非 0 立即停止。⑧ 用例：`GT-G30-01..04` / `GR-G30-01`、`GT-G27-05..07` / `GR-G27-03`、`UT-EV-01/02/03`、`E2E-03` / `E2E-03b`（交付包 + 证据索引 + 幂等）、`UT-CLI-07` / `UT-CLI-07b`（--allow-unverified）、`GT-G25-DIFF-04` / `GR-G25-DIFF-04`（Phase E 当时的返工口径是「基线回退」；同日 17:27 用户裁决移除标签机制，基准改为本地 main 的 HEAD、回退逻辑已删除，见 E13）。 || 与实现口径的差异 | 见 §5.7.1（逐条登记文档怎么说、代码怎么做、为什么按代码、证据位置） |

#### 5.7.1 Phase E：文档与实现的差异登记（2026-12-08）

每条都按「文档怎么说 → 代码怎么做 → 为什么按代码这一侧 → 证据位置」写；与实现相反或已不存在的旧条目不再保留。这些条目都不构成判据放松：判据要么没变、要么改严（E3/E9），要么只作用于新增能力（E5/E8/E11）。

| # | 文档怎么说 | 代码怎么做 | 为什么按代码这一侧 | 证据位置 |
|---|---|---|---|---|
| E1 | §5.7 交付物① 要求「G26 许可清单（组件包 + 交付包两处）」，完成判据⑤ 要求「许可清单两处一致」 | G26 无实现文件（退役）；交付包内 `license-manifest.json` 由 `registry/index.json` 的 `licenseSummary` 汇总，缺项记 `missing[]` 并 `complete:false`，但不产生阻断裁决 | G26 已按用户裁决退役（资产不需要许可信息，且不新增许可元数据字段）；两处一致性改由索引同步承担，另写一份交付包清单会变成第三份真相 | `packages/gates/src/registry.ts`（PUB 段无 G26）；`packages/sdk/src/deliver.ts` 的 `buildLicenseManifest`；`registry/index.json#/entries[].licenseSummary` |
| E2 | §5.7 完成判据④ 写「交付包自洽（fingerprint 的 `artifacts[]` 全部可解析）」 | 按 `RunManifest.artifacts[]` 校验：逐项在 `<outDir>` 下必须存在，`kind` 为 `plan`/`fingerprint` 时还要求摘要复算相等；`RenderFingerprint` 本身没有 `artifacts` 字段 | `RenderFingerprint` 的冻结字段里没有 `artifacts`（§2.7 全表无此字段），产物清单的唯一载体是 `RunManifest.artifacts`；按字面实现只能先给契约加字段，那需要升 planVersion（本阶段不做） | `packages/schema/src/evidence.ts`（`RunManifest`）；`packages/sdk/src/deliver.ts` 的 `verifyArtifacts`；`out/*/deliver/package.json#/checks` |
| E3 | §5.7 交付物④ 写「G31 五项断言 + 两档 `--force`」，而 §7.7/§4.3 的 G31 是七条判据（v0.2 补了 `faultInjectionFlags` 与 `entry`） | G31 的七条判据是 **main 既有实现**：`gates/src/publish/g31-deliver.ts` 与 `tests/unit/gates/g31.test.ts` 相对 main **逐字节未改**；本轮只把 §3.2 的 `--allow-unverified` 落成一次 G31 forcedGate（`packages/cli/src/index.ts`，配 `UT-CLI-07` / `UT-CLI-07b`） | 两处自相矛盾时取更严格、更完整的一侧（七条），但那是 main 已有的口径，不是本轮改动；「五项」是 v0.1 旧计数。另：§4.3 用例表列出的 `GT-G31-07` **全仓没有对应测试**（同一条 `needs-evidence` 留痕路径由 main 上既有的 `SIL-06-d2` 覆盖），属文档待补；本轮不新写只为凑编号的重复用例，登记在此 | `git diff main -- packages/gates/src/publish/g31-deliver.ts tests/unit/gates/g31.test.ts`（空）；`packages/cli/src/index.ts` 的 `args.allowUnverified` 分支；`fixtures/faults/fx-no-observation/expectations.json` 的 `SIL-06-d2`；`tests/gates/cli-contract.test.ts` 的 `UT-CLI-07/07b` |
| E4 | §3.11 的 `UT-EV-03` 要求「`RunManifest.evidence` 的每项 `ref` 必须能在 `artifacts` 里解析到（file 存在或 pointer 可取值）」 | `evidence/index.json` 逐条记录 `kind`（file / pointer / spec / command）、`resolved`、`resolvedPath`；只有 file / pointer 参与「可回放」判定，`spec`（`gates-spec:4.1`）与 `command`（`git diff …`）不声称读过文件；干净样片的 `unresolved` 必须为空（`E2E-03` 断言），block 裁决指向缺失文件时记 `resolved:false` 但仍写入索引 | 判据字面把 block 裁决的证据也算进必解析项，而那些引用指向的正是「本来就不该存在的文件」（例如缺回归报告时的 `registry/regression-report.json`）——按字面实现会把「正确报错」判成「证据造假」 | `packages/sdk/src/evidence.ts`（`resolveFile` / `pointerValue` / `buildEvidenceIndex`）；`tests/unit/schema/evidence.test.ts`；`tests/e2e/deliver.test.ts` |
| E5 | §5.7 交付物⑦ 要求「CI 全量流水线」 | 落地为 `tools/ci-full.mjs`（`npm run ci:full`）：verify → build → test → test:gates → test:silent → test:e2e 顺序执行、失败即停；不新增 `.github/workflows/*` | 本仓无远端 CI 服务、无 runner，也没有既有 workflow 文件；写一份不会被执行的 YAML 只是不可验证的配置。流水线判据与本地脚本一致，接上 CI 只需调用同一个入口 | `tools/ci-full.mjs`；`package.json#/scripts/ci:full`；本文件 §6.7 的补充段 |
| E6 | §4.2 总表把 G28/G30 记为「未实现，文件不存在」 | 两门均已实现：`g28-chrome.ts`（Phase D）与 `g30-version.ts`（Phase E）；表格已同步 | 表格是 v0.1 的计划快照；Phase D/E 各自落地后按实际状态改写，判据文本未改 | `packages/gates/src/publish/g28-chrome.ts`；`packages/gates/src/publish/g30-version.ts`；本文件 §4.2 的 G28/G30 行 |
| E7 | §5.4 完成判据② 写「合法样例可交付（当前仍 exit 10：G28/G30 未实现）」 | G28/G30 实现后，合法样片的交付裁决由**相对本地 main 的 diff** 决定（不再由标签决定），分两种情形：在功能分支上且相对 main 触及 `packages/**` 时 G25⑥ 阻断 → exit 10；在 main 上（或分支未触及 `packages/**`）时 G25⑥ 合法通过 → exit 0。png-sequence 下另有 G31(5) 见 G17/G21 `not-implemented`。**2026-12-08 两次返工**：先是「标签指向 HEAD → G25⑥ 空转 → mp4 链路变 exit 0/qualified」，修法是回退上一枚标签；随后用户裁决去掉标签机制，基准改为 main 的 HEAD，回退逻辑随之删除 | 结论必须是「片子合格 ≠ 可交付」：媒体八项与响度全 pass 只说明内容合格，交付另由 PUB 段裁决。E2E-02 用同一份基准自己算是否触及 `packages/**`，再按上述两种情形断言交付裁决——只写「必须不可交付」会在分支合进 main（diff 为空）后误报红，只写「必须可交付」则在功能分支上误报红 | `tests/e2e/mp4.test.ts`（E2E-02）；`tests/gates/cli-contract.test.ts`（UT-CLI-02）；`packages/sdk/src/git-baseline.ts`（`computeGitBaseline`） |
| E8 | §3.2 写「交付路径遇到 F2 即降 F1，除非调用者显式 `--allow-unverified`（进 `forcedGates[]`）」，但该开关此前只被解析、无效果 | `--allow-unverified` 现在注入一次 `G31` 的 forcedGate（reason 为 `--allow-unverified (delivery recorded as unverified)`，operator 取 `$USER`）；与 `--no-force` 同时出现按用法错误拒绝（20） | 开关存在却无效果是最坏的一类「静默通过」；判据未变（`needs-evidence` 仍不可标 qualified，`status` 变 `unverified`、退出码 12） | `packages/cli/src/index.ts`（`args.allowUnverified` 分支）；`packages/gates/src/publish/g31-deliver.ts` 判据 (3)(5) |
| E9 | §5.7 交付物② 只写「依赖回归报告模板与校验」，未定义报告形态 | 模板 `registry/regression-report.template.json`（占位符非法）；`regressionReportSchema` + `checkRegressionReportShape`；新增 `G27/PUB-REPORT-MALFORMED`（形态）与 `G27/PUB-REPORT-INCONSISTENT`（自称 pass 却有项 fail） | 「模板」与「校验」都要可执行，否则模板会被直接当报告提交；两条新判据是收紧（此前形态错误的报告只会命中「缺项」或「status 不是 pass」，空许可串还停在 ③ 的语义上） | `packages/schema/src/publish.ts`（`regressionReportSchema` / `checkRegressionReportShape`）；`packages/gates/src/publish/g27-deps.ts`；`tests/unit/gates/g27.test.ts`（`GT-G27-05..07` / `GR-G27-03`） |
| E10 | §2.7 注释写「`artifact.planDigest` 仍是整份 plan 的摘要（绑定落盘计划）」，实现里摘要在 `moduleDigest` 回填之前算出 | `sdk/compile.ts` 在回填循环之后重算 `artifact.planDigest`；`RunManifest` 的 plan 产物摘要因此与 `plan.json` 一致 | 这是实现缺陷而非口径分歧：不重算会让「留痕的 plan 摘要」与「落盘的 plan」对不上，交付包自洽核对直接失败（正是本轮 `E2E-03` 发现的）。修复方向与文档注释一致 | `packages/sdk/src/compile.ts`（回填循环后重算）；`out/*/run-manifest.json#/artifacts[kind=plan]`；`tests/e2e/deliver.test.ts` 的 `digestsVerified` 断言 |
| E11 | 证据引用路径口径未成文：既有 evidence 字符串用 `out/<artifact>` 表示「本次 run 的产物目录」 | 解析口径写成三条 + 一条兼容规则：绝对路径 → 优先 `<outDir>/<ref>` → 其次 `<repo>/<ref>`；`out/` 前缀视为 outDir 别名（`out/plan.json` 等价于 `<outDir>/plan.json`）。另修 5 处明显错误的引用：G1 指向真实落盘的 `project.json`（新增输入副本）、G29 的 `components/**` 改为 `components`、`argv` 与 `runtime/src/argv.ts` 改为 `packages/runtime/src/argv.ts`、G21 的 N/A 证据改为 `plan.json`、G28 的 NOT-TRIGGERED 证据改为 `packages/runtime/src/chrome-lock.ts` | `--out` 可指向任意目录（例如 `out/e2e/deliver`），字面解析必然失败；这些字符串本身是对的（它们一直指 run 的产物），错的是解析器不知道 `out/` 是别名。修引用而不是放宽判据：干净样片的 `unresolved` 目标是 0 | `packages/sdk/src/evidence.ts`（`resolveFile` 注释与实现）；`packages/sdk/src/run.ts`（`project.json` 落盘）；`packages/gates/src/pre/g01-schema.ts`、`pre/g11c-argv.ts`、`pre/g11a-env.ts`、`mid/g12-exit.ts`、`mid/g14-frames.ts`、`post/g21-audio.ts`、`publish/g28-chrome.ts`、`publish/g29-theme-audit.ts` |
| E12 | 文档未规定交付包的**可重复生成**（同一 outDir 再跑一次） | `deliver` 的 `writeJson` 在写入前对已存在目标先 `chmod 0644`，写完再按角色收紧（plan 副本 0444）；同一目录重复 `full` 仍产出同样的交付包 | `render-plan.json` 是只读副本，第二次运行若直接 `writeFileSync` 会 `EACCES`（本轮 `test:gates` 因此出现 exit 13）。交付包必须可重复生成，否则「留痕」会在第二次运行后变成不可信 | `packages/sdk/src/deliver.ts`（`writeJson` 注释与实现）；`tests/e2e/deliver.test.ts` 的 `E2E-03b` |
| E13 | §4.3 G25⑥ 的取法写「基准取最新可用的数字基线标签」，并把「标签打在里程碑提交本身时 diff 恒 0」写成**适用边界** | **2026-12-08 17:27 用户裁决推翻该口径**：开发阶段不是发布阶段，不再为每次提交创建版本基线标签，机制整体移除（本仓 11 枚标签已全部删除，仓库无远端、提交历史未动）。基准改为**本地 main 的 HEAD**：main 只在验收合并时前进，就是「上一个已验收状态」；`computeGitBaseline` 只做 `git diff --name-only <main HEAD>` ∪ `git ls-files --others --exclude-standard`，`resolveDiffBaseTag` 与数字标签解析/回退全部删除。G25⑥ 判据文本未改（仍是「触及 `packages/**` 的 diff 文件数为 0」），G25⑥ 与 G27① 仍共用同一份基准；main 不可用 → needs-evidence（fail-closed）；真正发布时才打标签，标签不参与判据 | 「适用边界」本身就是空转来源：实测 `baseline/0.1.7` 指向 HEAD 时 G25⑥ 对本轮 `packages/**` 改动报 `PUB-OK`，mp4 链路错误变 exit 0 / qualified，E2E-02 由 10 变 0。用 main 当基准不需要额外状态、不需要每次提交创建对象，且分支上已提交的改动仍计入（`GT-G25-DIFF-04`），不会「提交一次就消音」 | `packages/sdk/src/git-baseline.ts`（`computeGitBaseline` / `resolveDiffBaseCommit`）；`packages/gates/src/publish/g25-publish.ts`、`g27-deps.ts`（基准 ref 文案）；`tests/unit/sdk/git-baseline.test.ts`（`GT-G25-DIFF-04` / `GR-G25-DIFF-04`）；`tests/e2e/mp4.test.ts`（E2E-02）；`git diff --name-only main` |
| E14 | §4.3 G30① 要求「破坏性变更（删字段/**改语义**/改枚举取值）必须升主版本」 | 快照只记录字段集合、枚举取值与顶层字段类型；「改语义」（同名字段含义变化，例如 `encodeSpec.colorMatrix` 的取值语义改掉但字段名与类型不变）在快照里完全不可见，G30 不报 | 这不是实现取舍，是机检的边界：语义变化没有可判据的观测面。文档不假装它能被机检——判据仍要求人升版本 + 写迁移说明（`PLAN_MIGRATIONS.breaking[]` / `note`），G30② 只能验「有没有登记」，不能验「登记得对不对」 | `packages/schema/src/contracts.ts`（`diffContract` 只比 fields / enums / types）；`packages/gates/src/publish/g30-version.ts`（判据①②） |
| E15 | §4.3 G30① 隐含假设「改了契约却没升版本」会被冻结快照拦下 | 只要快照文件跟着代码一起改（**同一提交或分几次提交都一样**：改 `schema/src/*.ts` 与改 `packages/schema/contracts/*.json`），比较结果就是「相等/只增」，G30① 不报任何问题 | 冻结快照把基线钉在仓库里，但快照随代码一起改就会消音——这是机检的天花板。当前防线只有两条：`G30/PUB-VERSION-BREAK` 的 remediation 文案（要求升主版本、换快照、写迁移说明），以及 code review。不引入「快照必须由工具生成 + CI 比对哈希」这类新机制：那会新增一条本轮无法验证的约束 | `packages/schema/contracts/*.json`；`packages/gates/src/publish/g30-version.ts`（`CONTRACT-SNAPSHOT-MISSING` 只防删除、不防改写） |

| E16 | §1.2 目录树把 `components/{shared,atoms,assets}` 与 `components/hud` 画成目标形态 | 实际 `components/` 只有 `dataviz / effects / hud / layouts / segments / shots`：`shared/`、`atoms/`、`assets/` 不存在，共享代码目前没有独立目录 | 按实现为准：目录是增量长出来的，不预建空占位（空目录读起来像已覆盖）。§1.2 因此只作**设计期**目录树；目录级职责与改动落点改由 `CODE_MAP.md` 拥有，`npm run docs:check` 守「CODE_MAP 的包清单 ↔ 磁盘包目录」双向一致 | `ls components`；`CODE_MAP.md` §1–§2；`tools/docs-check.mjs` |
| E17 | §1.2 目录树把 `md-lint-known-gaps.json` 注成「已知缺口登记（md:lint 的 knownGaps=1）」 | 该文件 `gaps` 为空数组，`npm run md:lint` 实际输出 `knownGaps=0` | 按实现这一侧：`knownGaps` 是**每次运行的结果**，不是配置值——豁免一条就变 1，修掉一条又回 0，把数字抄进目录树等于给一个每轮都变的量找第二个拥有者。判据未变（`tools/md-table-lint.mjs` 仍按 `gaps` 登记豁免，新增错位照样失败），所以不是判据放松，只是注释不该带这个数 | `tools/md-lint-known-gaps.json`（`"gaps": []`）；`npm run md:lint` 的 `knownGaps=0`；`tools/md-table-lint.mjs` |
| E18 | §1.2 目录树列举「七份文档在仓库根：ARCHITECTURE / DEBATE_ARCHITECTURE / …」（2026-12-08 之前写的） | 仓根现有 10 份：新增 `AGENTS.md`、`CODE_MAP.md`、`NON_GOALS.md` | 按实现这一侧：文档清单是目录级事实，2026-12-08 起由 `AGENTS.md` §1 入口表拥有，`npm run docs:check` 守「仓根每份文档都在入口表」。树里再抄一份名单就是第二份会漂移的副本，所以删掉枚举、改成指向入口表，而不是补一份新名单（补了下次加文档还会漏） | `ls *.md`；`AGENTS.md` §1 入口表；`tools/docs-check.mjs` |

**未验证项（是缺口，不是差异）**：Phase D 留下的三条缺口都不在 Phase E 的交付物清单里（§5.7 的①–⑦ 没有 GPU 成本、C3 对照报告、贴图/骨骼/KTX2/Draco），因此维持 §5.6.1 末段的登记，不在本阶段顺手扩范围：① GPU 路径的 3D 成本未测（CLI 仍拒绝 `--backend chrome-gpu`，本机无独显）；② `--workers 4` + `--allow-env-drift` 的 C3 对照报告未产出（G22 退役后链路里没有对应脚本）；③ 贴图／骨骼／动画／KTX2／Draco 未验证（3D 组件用程序化几何、无资产）；④ pixi 通道零消费：`compiler/src/adapters/pixi.ts`、`modality: 'pixi'` 枚举与 G27④ 的 `requiresPixi` 链路都已实现，但仓库 17 个组件里 0 个 `modality=pixi`（16 dom + 1 three），`pixi.js` 也不在 `package.json` 依赖里——新增 pixi 组件前要先加依赖并跑通链路，否则 G27④ 的 pixi 分支没有真实用例。

**复跑命令（Phase E 证据）**：

```bash
# 交付包 + 证据索引 + G30 全链路（24 帧 2D，约 4s）
NODE_ENV=test node --experimental-strip-types tests/e2e/deliver.test.ts
NODE_ENV=test node --experimental-strip-types packages/cli/src/index.ts full \
  --project fixtures/projects/valid-open.json --out out/phaseE/deliver --json
# 契约快照 / 迁移 / 文档漂移（纯函数，无 Chrome）
node --test --experimental-strip-types tests/unit/schema/contracts.test.ts tests/unit/schema/contract-sync.test.ts
# CI 全量流水线（等价入口）
npm run ci:full
```

### 5.8 阶段 × 门禁矩阵

| 门禁 | P0 | A | B | C | D | E |
|---|---|---|---|---|---|---|
| G1, G2, G3a, G5, G6, G7, G9, G10 | 类型 | **实现** | | | | |
| G4 | 类型 | **实现** | | | | |
| G8, G11a, G11b, G11c, G12, G14, G15 | | **实现** | | | **实现**（G11b WebGL 分支 / G14 DET-007） | |
| G3b | | 采集 | **裁决** | | | |
| G17, G18, G19, G20, G21, G23 | | | **实现** | | D 标定 | |
| G22 | | 测试用 baseline | **实现** | | 退役（3D 一致性改为留痕） | |
| G24 | | 采集(warn) | | **严格模式** | | |
| G25, G29 | | | | **实现** | | |
| G26, G27, G30, G31 | 类型 | | | | | **实现** |
| G28 | | | | | **实现**（candidate-probe） | 接入 CI |

「P0 类型」= 该门的输入/输出类型在 Phase 0 冻结；「采集」= 只记录不裁决；「实现」= 有判据、有 fixture、有测试编号。

### 5.9 与未决项解耦：哪些阶段可以先做

| 未决项 | 阻塞的阶段 | 不阻塞的阶段 | 解耦方式 |
|---|---|---|---|
| D1 无 3D 是否显式模式 | 只影响 `renderMode=no-3d` 路径与 `G4/COMP-MODE` 的 F3 语义 | A/B/C（用 `standard`）、D（3D 主路径） | 架构已按「显式模式」写；若裁「自动回退」，改 `sdk/render.ts` 一个分支 + G4 一条判据 |
| D2 Node Skia 是否进 v1 | D 的范围声明 | 全部 | 只留 `RenderBackend` 空实现（§1.10） |
| D3 五项阈值 | G20（非 solid 区）、G21 | A、C、D 的渲染链路 | `needs-threshold` 路径已实现；只替换 `thresholds-policy` 的常量 |
| D4 许可准入规则 | 对外发布 | A–D 的开发 | G26 只判字段齐全 |
| D5 `--force` 是否允许进 CI | E 的 CI 配置 | A–D | CLI 开关存在但默认「允许 + 留痕」；裁「禁止」则 CI 加 `--no-force` |
| D6 包名命名空间 | 发布 | A–E 的开发 | `naming.ts` 单点 |
| D7 `patch-package` | 无（当前不需要） | 全部 | 不实现 |
| ~~D8 G22 2× 成本~~ | 已关闭（G22 于 2026-12-08 退役，默认只渲一次） | — | — |

**结论**：Phase 0 与 A 完全不被八项待裁决阻塞，可以立即开工；B 的 G20/G21 以 `needs-threshold` 状态推进；D 的成本上限受 D8 影响但不影响其**正确性**实现。D8（是否默认渲两次）已随 G22 退役关闭，八项待裁决不再阻塞任何阶段的默认行为。

### 5.10 每个阶段的 /tdd 起点

| 阶段 | 第一个红测（必须先失败） | 为什么从它开始 |
|---|---|---|
| P0 | **`UT-RT-05`** `compositionWidth/Height` 与 `outputWidth/Height` → `--resolution` 预设名或 `omit` 的映射（覆盖 `1920×1080→'landscape'`、`1080×1920→'portrait'`、`320×240→omit`、`1280×720→omit`） | v0.2 起这是 `/tdd` 的**第一个**红测（第三轮质询的结论）：G1/G6-b/G10③/G14②/G17① 五处判据共同依赖这条规则，而它是 Phase 0 里唯一「类型已存在、语义未定」的地方；纯函数、不需 Chrome 与宿主，红在断言上而不是红在缺类型上 |
| P0 | `UT-SCHEMA-10` 文档↔schema 一致（次之） | 契约是后续一切判据的输入；这条红了说明字段表与实现已经分叉 |
| A | `GT-G06-01` 缺组合根 → 期望 G6-a block（Phase A 的第一个**门禁**红测，v0.2：不再是整个 `/tdd` 的第一个红测） | 六类静默失败里最容易复现、最容易被宿主吞掉的一类 |
| A | `SIL-03-b` `fx-no-notimeline` 在 3 秒内失败 | 把「等 45 秒」变成「3 秒报错」，可直接度量 |
| B | `UT-VAL-02` 240 帧扫描内存 < 300 MB | 架构实测 6.72 GB 是硬约束，先写上限测试再写扫描 |
| B | `GT-G19-03` 切点错位超容差 | 需要先有可控 PNG 序列，顺带逼出 `fixtures/pixels` 约定 |
| C | `GT-G25-01` 字段无消费方 | 「契约退化成元数据」是需求 8 的核心风险 |
| D | `UT-RT-03` `DET-007` 调用计数 == 帧数 | 3D 的每帧显式渲染是 0 差异的根因（架构 5.8） |
| E | `GT-G31-08` `render` 产物被 publish 拒绝 | 防跳门的最后一道，先证明它真的会拒（v0.1 此处写的 `GT-GR-G31-01` 是双重前缀，全文不存在该 id） |

---

## 6. 测试策略（为 /tdd 准备）

### 6.1 五层

| 层 | 目的 | 是否起浏览器 | 是否起 ffmpeg | 典型时长 | 命令 |
|---|---|---|---|---|---|
| L1 单元 | 纯函数正确性（schema、消息格式、种子派生、帧差、主题求值、指纹比较） | 否 | 否 | `< 5s` | `npm test` |
| L2 契约 | 组件 manifest 契约、跨主题/跨题材、API 形状（brand、五动词） | 否（`declareOnly`） | 否 | `< 15s` | `npm run test:contract` |
| L3 门禁 | 29 道门的必失败/必通过两侧 + 六类静默失败矩阵 | **是** | 部分（G17/G21） | `3–12 min`（无 3D，3 shard，见 §6.7） | `npm run test:gates` |
| L4 端到端 | 声明式 project → 编译 → 渲染 → 后处理 → 校验 → 交付 | **是** | **是** | `1–3 min`（2D）、`5–10 min`（3D） | `npm run test:e2e` |
| L5 回归基线 | C1 逐位复渲、C3 对照报告、fingerprint 稳定 | **否（G22 已退役）** | 否 | 不再有 2× 成本 | 无 `test:regression` 脚本；fingerprint 由 `full` 产出 |

**分层原则**：能用 L1 证明的不用 L3；L3 只证明「门禁会拦」，不证明「画面好看」。**任何一层都不允许用「跳过」当通过**——跳过必须产出 `status:'not-implemented'` 的 verdict 并进报告（架构 7.1）。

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
| fixture 用相对路径 | 从 `tests/` 指向 `fixtures/`，禁止绝对路径（否则 CI 迁移即碎） |
| 快照只用于消息与 JSON | 像素不进 git（用 8x8/16x16 的 `fixtures/pixels`） |

### 6.3 必须在真实 Chrome + 真实 HyperFrames 下跑的用例

**判据**：只要结论依赖「宿主行为」或「浏览器像素」，就必须真跑。列表是封闭的。

| 门禁 | 为什么必须真跑 | 覆盖用例 |
|---|---|---|
| G6 | 结构标记的后果（少帧、45s 超时）只在真实宿主上出现 | `GT-G06-01..07`、`SIL-02/03` |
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
| **G3b**（v0.2 补） | 越权读计数只能渲中采集，静态扫不出来 | `GT-G03-08` |
| **G10**（v0.2 补） | `statfs` 可用空间与首帧实测大小都是本机事实 | `GT-G10-01..05` |
| **G23**（v0.2 补） | 归因读的是 L7 真实 `report.rules[]`，mock 后等于自证 | `GT-G23-01..03` |
| **G29**（v0.2 补） | `ctx.raw` 是运行期计数，静态不能替代 | `GT-G29-02` |

**不允许「用假 Chrome 代替」的用例**：以上任何一条都不得用 mock 的 `RenderEnv` 或 mock 的 `FrameSet` 充当验收；mock 只能用于**单元层**证明解析逻辑。

### 6.4 可 mock 的清单与 mock 覆盖范围

| 可 mock 的对象 | 允许用在 | 覆盖范围（mock 必须复现什么） | 禁止用在 |
|---|---|---|---|
| `ProcessRunner`（ffmpeg/ffprobe） | L1/L2；G17/G21 的**解析**单测 | 复现真实输出格式（用 `fixtures/gates/g17/positive-probe.json` 抓的真实 JSON） | 门禁验收（`GT-G17-*` 必须真跑） |
| `spawnHyperframes` | `compiler` 相关单测（证明 argv 正确） | 返回可控 exit/log；不伪造帧文件 | G12/G14/G15 验收 |
| `fs`（stat/readdir） | G10/G15 的边界单测（粗粒度 mtime、磁盘不足） | 复现 `granularityNs`、可用空间、缺号 | `SIL-03`（必须真 mtime） |
| `Chrome launcher` | G11a（纯配置判定） | 复现路径变量优先级 | G11b（必须真探针） |
| 时钟 | G15 的 mtime 场景（`--fake-clock`） | 复现 45s 间隔 | 其余全禁 |
| lint 工具 | `SIL-04-c` 专用（`--stub-lint-clean`） | 返回 0 error，证明 G6-e 独立 | 其他用例 |

**三条禁止**（每条都对应一次架构质询的教训）：

| 禁止 | 理由 | 违反后果 |
|---|---|---|
| mock 门禁本身 | 架构 7.11：fixture 必须真的经过待验行为 | 门禁写成「什么都拦」也能全绿 |
| mock 像素 | G18–G22 的判据是像素，mock 后无法证明真实帧上有效（架构 12.3#4 的教训） | 色差/切点在真实帧上误报不会被发现 |
| mock fingerprint | G22 的全部意义是比较真实环境读数 | 会复现「指纹相同、实际参数不同」（架构 8.5） |

### 6.5 fixture 约定

| 目录 | 用途 | 约定 |
|---|---|---|
| `fixtures/gates/<gateId>/must-fail/` | 该门必须失败 | 至少 1 个；文件名以 `ruleId` 末段命名，如 `HOST-ROOT-COUNT/` |
| `fixtures/gates/<gateId>/must-pass/` | 同类合法输入必须通过 | 至少 1 个；覆盖「豁免通道合法值」 |
| `fixtures/gates/<gateId>/positive-*` | X 类否定断言的正向证明 | 必须含工具版本与产出该字符串的最小命令 |
| `fixtures/faults/fx-*` | 六类静默失败（SIL-01..06） | 每个含 `expectations.json`（期望矩阵，含「预期通过」格） |
| `fixtures/plans/*.json` | 冻结 plan 样本 | 用于 G30 兼容与 G4 重算；不含时间戳 |
| `fixtures/pixels/*.png` | 8x8 / 16x16 golden | 用于 L1 的帧差/亮度/色差单测；**没有 `tools/make-pixels.mjs`**，现有 golden 直接入库 |
| `fixtures/browser/*.html` | 页面级 harness | 探针专用；每个 harness 只验证一个就绪信号 |

**X 类正向 fixture 的具体形态**（架构 3.4 规则 2 的可执行形式）：

```json
// fixtures/gates/g12/positive-log.json
{
  "tool": "hyperframes",
  "version": "0.10.17",
  "capturedAt": "2026-12-08",
  "command": "npx hyperframes render --composition fx-no-root.html --format png-sequence --output /tmp/g12 --fps 24 --workers 1 --strict --no-best-effort",
  "strings": {
    "sub_timeline_readiness_timeout": "Error: sub_timeline_readiness_timeout after 45000ms",
    "No composition found": "No composition found in /tmp/g12",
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
| 默认路径 | **只渲一次**（`reproStrategy='none'`，G22 已于 2026-12-08 退役）；指纹照常产出用于留痕 |
| `--register-baseline <id>` | 把本次产物登记为 `baseline/<id>/{fingerprint.json, frame-file-hashes.ndjson, meta.json}`；**只在 C1 条件下允许**（两跑指纹相等），否则 exit 11。G22 退役后仅作留痕能力 |
| baseline 的资格 | 四条件必须与本次相同（`compareFingerprints === 'C1'`），否则 `REP-BASELINE-INVALID` |
| CI 里的 machineId | 容器 hostname 每次不同 → `machineId` 不同 → 只能落 C3。**要跑 C1，必须固定 hostname 并把字体集打进镜像**（架构 8.1 后果 1）。本文要求 CI 显式传 `--fixed-hostname`（v0.2 已登记进 §3.1 参数表；v0.1 引用了一个契约里不存在的开关），并在 `run-manifest.json` 的 `envNotes.ciMachineIdSource = 'ci-image'` 留痕（v0.2 新增字段，见 §3.11） |
| 阈值的稳定性 | baseline 的 `fingerprint.thresholds` 必须与本轮相等，否则不算同一比较 |
| 基线腐化 | 失效**只由比较字段变化**触发（`moduleDigest`/`registryDigest`/工具版本/`chromeFlagsBackend`/`fontDigest` 任一变化），并提示重登记（`UT-EV-04`）。v0.2 删掉 v0.1 的「超过 30 天自动失效」：可复现是**环境同一性**，不是新鲜度；按日历失效会让一份仍然合规的 baseline 无故作废，与 §2.7 的 C1 定义冲突 |
| 基线存放 | `fixtures/baseline/<id>/{fingerprint.json, frame-file-hashes.ndjson, frame-pixel-hashes.ndjson}`；不含像素（像素由镜像重渲得到）。v0.2 拆两份：`frameFileSha256` 供 G22/C1，`framePixelSha256` 供 G18（见 §2.3.3） |

### 6.7 CI 分层与时长预算

| 任务 | 触发 | 内容 | 预算 |
|---|---|---|---|
| `ci:fast` | 每次 push | L1 + L2 + `depcruise` + `spec-sync` + `md-table-lint` | `< 90s` |
| `ci:gates` | 每次 push | L3（无 3D），含六类静默失败 | `< 12 min`，**3 个并行 shard**（v0.2 修正：§6.3 列了 19 道必须真 Chrome 的门，两侧即 ~38 个 fixture；按 240 帧 2D 单次 30.2–30.4s 计，串行 ≥ 15 min，v0.1 的 `< 8 min` 与自己的清单不符。缩短只能靠并行，不得靠删 fixture） |
| `ci:e2e` | 每次 push | L4（2D + Pixi 各一条） | `< 5 min` |
| `ci:regression` | nightly | L5（含 3D 240 帧自比对） | `< 20 min` |
| `ci:3d-smoke` | 每次 push | 3D 24 帧 + G11b WebGL 分支 | `< 2 min` |

**Phase E 落地（2026-12-08）**：本仓没有远端 CI 服务，也没有既有 workflow；上表五行是**预算与分层口径**，不是可执行配置。可执行入口是 `npm run ci:full`（`tools/ci-full.mjs`）：verify → build → test → test:gates → test:silent → test:e2e 顺序执行、失败即停并打印逐步耗时，等于把「每次 push」的三档合成一条本地流水线。nightly 的 3D 项不进 `ci:full`（会撞上表的预算），仍按上面的口径单独跑。单个环节可用 `node tools/ci-full.mjs --only <step>` 只跑一步（未知步骤名按用法错误拒绝，不静默跳过）。

**3D 成本对排期的约束**（架构附录 B 的 〔实测〕数字）：

| 场景 | 单次 | 自比对（2×） | 放进 CI 的方式 |
|---|---|---|---|
| 3D 240 帧软件光栅 | 1:42–2:07 | 3:24–4:14 | nightly only |
| 3D 240 帧 GPU | 35.4s | 1:11 | 可选 nightly（GPU 环境不稳定，不作承诺） |
| 3D 单帧 seek | 6.33s | — | 用于 G14 抽样重放，需单独预算（5 帧 ≈ 32s） |
| 2D 240 帧 | 30.2–30.4s | 1:01 | 每次 push 可接受 |
| PNG 序列 4 worker（对照） | 9.42s | — | 只作 C3 报告，不进判定 |

**因此**：Phase A/B/C 的门禁测试可在每次 push 全跑；Phase D 的 G22 只能 nightly；任何把 3D 自比对塞进 push 流水线的做法会让单次 CI 超过 4 分钟基线，必须显式申请预算。

### 6.8 覆盖率与验收映射

| 要求 | 判据 | 检查方式 |
|---|---|---|
| 29 道门都有两侧 fixture | `fixtures/gates/*/must-fail` 与 `must-pass` 非空 | `UT-FIX-02` |
| 每道门有测试编号 | 本文件 §4.3 每卡都有 `GT-`/`GR-` | **`tools/doc-coverage.mjs` 不存在**（计划中未实现）；当前靠 `tests/gates/two-sided.test.ts` 的 `UT-FIX-06` 机械核对「已实现门必须有两侧夹具」 |
| 六类静默失败有期望矩阵 | `expectations.json` 含 pass 格 | `UT-FIX-03` |
| 契约字段有消费方 | §2.4/§2.5 表与 schema 一致 | `UT-SCHEMA-10` |
| 行覆盖率 | `packages/{schema,sdk,registry,compiler,gates,validator}` `>= 85%`；`runtime/postprocess` `>= 70%`（外部工具路径难覆盖） | `npm run coverage` |
| 门禁分支覆盖 | 每道门的 `block` 与 `pass` 分支都必须被走到 | 由 fixture 两侧保证 |

---

## 7. 未决项处理（八项待裁决 + 三条未解决）

**本节的全部条目都是〔建议默认〕，不是硬约束。** 实现按建议默认推进，用户裁决后按「替换点」单点改。任何一条被写成「必须」都会违反架构 14.4「架构不代决」。

### 7.1 架构 14.4 的八项

#### D1 无 3D 降级档：显式模式还是自动回退

| 项 | 内容 |
|---|---|
| 建议默认 | **显式模式**（`renderMode` 取 `standard` 或 `no-3d`，不自动回退）——与架构 8.4 一致 |
| 理由 | 自动回退会让「3D 组件渲染不了」变成「静默少了 3D 部分且 exit 0」，与 7.8 四类静默失败同类 |
| 影响面 | `sdk/render.ts` 一个分支；G4 `COMP-MODE` 一条判据；G11b 的 `ENV-WEBGL-FAIL` 从 `RefuseError` 改为「自动改模式 + warn」 |
| 若裁「自动回退」 | 必须同时给 `fallbackLog[]` 进 fingerprint，且 `status` 强制 `unverified`（否则回退无声） |
| 阻塞 | 不阻塞 A–E；只影响 `no-3d` 路径的行为 |
| 替换点 | `packages/sdk/src/render.ts` 的 `resolveModeOnEnvFailure()` |

#### D2 Node Skia 是否进 v1

| 项 | 内容 |
|---|---|
| 建议默认 | **不进 v1**，只留 `RenderBackend` 空实现（`id: node-skia` → `RefuseError('BACKEND-NOT-IN-V1')`） |
| 影响面 | 若进：需要第二套字体/颜色管理/组件实现（双栈），Phase D 范围显著扩大，且 3D 仍不可用 |
| 阻塞 | 不阻塞任何阶段 |
| 替换点 | `packages/runtime/src/backends/node-skia.ts` |

#### D3 五项阈值的正式值（含色差与 LUFS/TP）

| 项 | 内容 |
|---|---|
| 建议默认 | 死帧：组件 `maxStillFrames`，未声明取项目默认 0；黑场：未声明纯黑超过 1 帧阻断，亮度阈值 8/255；切点容差：0 帧；**色差：仅 `solid` 区启用 `maxDelta=6`（`maxChannelDelta`，0–255 整数）、space=sRGB、metric=maxChannelDelta，其余 `kind` 与 LUFS/TP 保持 `needs-threshold`** |
| 影响面 | G18/G19 可立即执行；G20 只有 `solid`、`effect`、`notJudged` 可用；G21 永远 `needs-threshold` |
| **强制保留的状态** | 色差（`ramp`/`palette`/`effect` 三类）与 LUFS/TP **必须保留 `needs-threshold`**，不得因为「给了一个默认」就判 pass（架构 12.4 与 DEBATE 末节第 1 条） |
| **v0.2 补充：D3 的边界已从 5 项扩到 13 项** | §2.6 现在是全量阈值表。其中真正属于「需求侧正式值」的仍是五项（死帧/黑场/色差/切点容差/LUFS-TP）；其余 8 项（`lufsTolerance`、静音 0.5s、`cutThreshold`、`dissolveMaxFrames`、`readinessTimeoutMs`、`stallGapMs`、`totalTimeoutMs`、`pixelBudget`/磁盘系数）是**实现期常量**，可在本文内定，不升格为待裁决项——但必须都在表内，替换点仍是 `thresholds-policy.ts` |
| 阻塞 | 不阻塞；只让 G20/G21 走 F2 路径 |
| 替换点 | `packages/gates/src/thresholds-policy.ts` 的 `DEFAULTS` 常量 + `packages/schema/src/manifest.ts` 的 `ColorDeviation` 枚举 |

#### D4 组件库与资产的许可准入规则

| 项 | 内容 |
|---|---|
| 建议默认 | G26 只判「字段齐全 + `redistributable` 一致 + 清单可生成」，**不判「许可可接受」** |
| 影响面 | 若裁「需要白名单 SPDX」，G26 增加一条 `PUB-LICENSE-ACCEPTABLE` 判据与一份 SPDX 白名单 |
| 阻塞 | 不阻塞；只影响对外发布 |
| 替换点 | `packages/gates/src/publish/g26-license.ts` 的 `ACCEPTABLE_SPDX`（默认 `null` = 不判） |

#### D5 `--force` 是否允许在 CI 中使用

| 项 | 内容 |
|---|---|
| 建议默认 | **允许但强制留痕**：`forcedGates[]` 进 fingerprint，`status` 降 `unverified`，publish 拒绝 |
| 影响面 | 若裁「CI 禁止」，加 `--no-force` 开关并在 CI 环境变量存在时拒绝 `--force` |
| 阻塞 | 不阻塞 |
| 替换点 | `packages/cli/src/commands/*.ts` 的参数解析 + `packages/gates/src/registry.ts` 的 `allowForce` |

#### D6 包名与命名空间

| 项 | 内容 |
|---|---|
| 建议默认 | 用 `@render-sdk/*` **占位**（本文全篇如此标注） |
| 影响面 | 三处替换点（§1.1）；组件 id 不带 scope，因此不受影响 |
| 阻塞 | 不阻塞开发；只影响发布与 `import` 路径 |
| 替换点 | `packages/schema/src/naming.ts` |

#### D7 将来是否需要 `patch-package`

| 项 | 内容 |
|---|---|
| 建议默认 | **不需要**（架构 8.5 已确认宿主自行注入 SwiftShader 三项；当前无自定义参数需求） |
| 影响面 | 若将来需要：撞 H3「不改其源码」，必须先取得明确豁免，否则只能换底座 |
| 阻塞 | 不阻塞 |
| 替换点 | 无代码位；只在未来的决策记录里登记 |

#### ~~D8 G22 自比对的 2× 渲染成本是否可接受~~（**G22 已退役，本项关闭**）

| 项 | 内容 |
|---|---|
| 建议默认 | 作废：G22 于 2026-12-08 退役，`full` 默认只渲一次；原「接受 2×」的建议不再适用 |
| 成本口径 | 3D 240 帧软件光栅 1:42–2:07 → 3:24–4:14；4K 长片可能不可行（架构 14.4 第 8 项） |
| 若裁「不接受」 | 允许 `--register-baseline` 作默认路径，首次出片标 `unverified`；此时 G22 的判据改为「与登记 baseline 比较」，且 baseline 必须过四条件检查 |
| 影响面 | `sdk/run.ts` 的默认分支（1 处）；CI 时长（§6.7）；G10 的 2× 预算 |
| 阻塞 | **这是唯一影响「默认行为」的未决项**；不影响正确性实现。Phase A/B 用测试侧 baseline 降 1× 绕开（v0.2 修正：v0.1 一边说「A 完全不被未决项阻塞」，一边把 `--register-baseline`（D8 待裁项）写进 Phase A 的完成路径；现在明确该绕开是**测试侧**，`plan.reproStrategy` 的产品默认仍待 D8） |
| 替换点 | `packages/sdk/src/run.ts` 的 `defaultReproStrategy`（取值 `self-compare` 或 `registered-baseline`），结果写进 `RenderPlan.reproStrategy`（v0.2 新增字段，G10⑤ 与 G22 都读它） |

### 7.2 DEBATE 末节的三条未解决项

| # | 未解决项 | 本文的处理 | 仍待用户/需求侧定什么 | 状态 |
|---|---|---|---|---|
| 1 | **色差与 LUFS/TP 缺正式值** | 色差：只启用 `solid`（`maxDelta 6`（0–255）、sRGB、maxChannelDelta）；`ramp`/`palette`/`effect` 与 LUFS/TP 一律 `needs-threshold`，不得 pass | 正式数值（需求 9.5/9.6）与「色差用哪种度量」 | 保留 `needs-threshold`，**不写成硬约束** |
| 2 | **G22 的 2× 成本没有裁决** | 等同 D8：默认自比对；测试侧用 baseline 降 1×；3D 自比对只进 nightly | 是否接受 2×（4K 长片可能不可行） | 〔待裁决 D8〕 |
| 3 | **`expect.kind` 与 `moduleDigest` 还只是契约** | `moduleDigest`：定死为「L3 输出的单文件 bundle 文本」的 sha256，L4 从落盘重算（§2.4）；`expect.kind`：五种判据族给出伪代码与阈值语义（§4.3 G20），先实现 `solid`/`effect`/`notJudged` | ① `moduleDigest` 的取 hash 范围是否认可「bundle 文本」；② `ramp`/`palette` 是否用同一 `metric`；③ `atom` 与 `registerAtom` 并存是否要合并成「组件薄壳 + 原语内核」 | 已给实现口径，**算法与范围待确认** |

**第 3 条的补充说明**：DEBATE 要求「哪些能力只能做 adapter 原语、哪些必须做可编排组件」的清单在开发文档定。本文已在 **§3.5 逐域给出裁决**（12 行表 + 判定规则），并允许「同一算法两处并存、契约各自独立」。这不是把未决项拍死：并存策略本身可回退（若用户要合并，删掉原语导出即可，组件契约不变）。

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
| D8 | 否 | 测试侧绕开 | 默认行为待定 | 否 | CI 时长 | 否 |

**一句话**：八项里没有一项阻塞 Phase 0 与 Phase A 的开工；D8 决定 B 之后的默认行为，D6 决定发布时的包名，其余都可后置。

---

## 8. 架构缺口与自相矛盾登记

**本节不改 `ARCHITECTURE.md`**（用户约束）。每条给：位置、冲突或缺口、影响、建议修法、本文当前的实现口径。实现时按「本文口径」写，并在代码注释里标 `A<n>`，便于架构下版一并修。

### A1 `instanceSeed` / `planVersion` / `status` 的产出规则未写

| 项 | 内容 |
|---|---|
| 位置 | 架构 3.3.1（字段表列了 `instanceSeed`，未说谁产出）、8.2（`status` 无产出方） |
| 缺口 | 三个字段出现在契约里，但没有责任模块；按 3.4 的反向规则会被判「无消费方」并要求删除 |
| 影响 | G14/G22 的「同 seed」前提与 `status` 判定都没有实现位 |
| 建议修法 | 3.3.1 补责任模块：`instanceSeed` → `registry/seed.ts`（按 `instancePath` 可重算，B 类）；`planVersion` → `sdk/normalize`；`status` → `sdk/run` 汇总 |
| 本文口径 | §2.4 已给产出方与取值域；`status` 只有 `qualified` 与 `unverified` 两值 |

### A2 `FrameAttribution` 的结构未定

| 项 | 内容 |
|---|---|
| 位置 | 架构 3.3.1「`frameAttribution`：帧区间 → 活跃组件 id 列表」 |
| 缺口 | 未说存储形式（长度等于帧数的数组，还是区间表），而 G4 的「区间数上界」判据依赖形式 |
| 影响 | G4 的 `COMP-ATTR-SHAPE` 无法定义；`durationFrames=4800` 时两种形式体积差约 10 倍 |
| 建议修法 | 3.3.1 补一行：结构为 `{kind:'ranges', ranges[]}`，并要求覆盖完备、无空档 |
| 本文口径 | §3.3 已定 `ranges` 形式与四条完备性判据 |

### A3 `ValidationReport.status` 与 `GateVerdict.status` 枚举不一致

| 项 | 内容 |
|---|---|
| 位置 | 架构 9.6「报 `VAL-SELF-001`，状态是 `error` 而不是 `fail`」；7.2 的 `GateVerdict.status` 无 `error` |
| 冲突 | 同一个词 `status` 在两处取值域不同；9.6 又说「`GateVerdict.status` 映射为 `block`」，但映射表未给 |
| 影响 | 实现者会把 `error` 塞进 `GateVerdict`，类型上不成立 |
| 建议修法 | 7.2 补一段：report 用 `pass`/`fail`/`error`/`incomplete`，gate 用 `pass`/`warn`/`block`/`not-implemented`/`needs-threshold`/`needs-evidence`；给四行映射表 |
| 本文口径 | §3.9 给出四行映射；`error` 只存在于 report |

### A4 G18 的死帧聚合在「区间无活跃组件」时未定义，且默认 0 与 HUD 冲突

| 项 | 内容 |
|---|---|
| 位置 | 架构 7.6 G18「取区间内活跃组件的最小值」；12.4「无声明则 0（任何静止帧都算异常）」；13 节「HUD 的 `maxStillFrames` 对静态读数友好」 |
| 缺口与冲突 | ① 归因区间若有空档（无活跃组件），「最小值」不存在；② 默认 0 且取最小值，意味着区间内只要有一个未声明组件，整段任何静止帧都失败——与「HUD 静态读数友好」的意图相反 |
| 影响 | 合法静态 HUD 被误伤，团队会把 `maxStillFrames` 全部调大以绕过，使 G18 退化 |
| 建议修法 | 7.6 补：空档区间的死帧用项目级 `maxStillFramesDefault`；未声明组件取项目默认而非 0；「最小值」只在全部活跃组件都声明时使用 |
| 本文口径 | §4.3 G18 判据 ① 与 §2.6 默认值表。**v0.2 修正**：v0.1 在此登记了修法（未声明取项目默认、只在全部声明时取最小值），却在 §4.3 G18① 原样保留「一律取最小值」——登记了没落地，等于没修。v0.2 已把修法写进判据 |

### A5 G28 与 G11b 构成循环

| 项 | 内容 |
|---|---|
| 位置 | 架构 7.7 G28「G11b 在候选版本上通过」；7.4.1 G11b「`chromeVersion` 等于锁定值」 |
| 冲突 | 在候选版本上跑 G11b 时锁定值仍是旧版本，判据必然失败；若先改锁定值再跑，就绕过了 G28「改之前必须通过」 |
| 影响 | G28 不可执行 |
| 建议修法 | 7.7 补：G28 以 `--candidate-version <v>` 运行，把 G11b 的「期望 Chrome 版本」临时替换为该值；锁定值只在回归通过后才改写 |
| 本文口径 | §4.3 G28 判据 ① 与测试 `GT-G28-03`（专测循环是否被绕开） |

### A6 入口停点表与门禁编号不对应

| 项 | 内容 |
|---|---|
| 位置 | 架构 2/L0「`declare` 停在 S1 之后，做 schema/槽位/主题/嵌套校验」；而槽位/主题/嵌套分别是 G2/G3a/G4，属 L4 且不在 S1 |
| 缺口 | 「停在 S1 之后」与「跑 G2/G3a/G4」不能同时成立：G2 需要 registry manifest，G3a 需要主题包与源码扫描 |
| 影响 | `declare` 要么做不到宣称的事，要么偷偷跑 L4 而文档说它停在 S1 |
| 建议修法 | 2/L0 改为「停在 S1 之后 + 静态段子集 G1/G2/G3a/G4（需要 registry 索引与主题包，不需要浏览器与 ffmpeg）」 |
| 本文口径 | §1.4 的 `run()` 把 `declare` 实现为 S1 加上述四门，并在 CLI 帮助里写明「需要 registry 与 themes 可读」 |

### A7 fingerprint 的 `gates` 字段名与引号

| 项 | 内容 |
|---|---|
| 位置 | 架构 2/L0「fingerprint 里记录 `gates: "skipped"`」（原文引号不闭合） |
| 缺口 | ① 引号错；② `gates` 这个字段名在 8.2 不存在，那里是 `gatesExecuted[]` 与 `forcedGates[]`；③「`render` 入口产物被 publish 拒绝」缺少承载字段 |
| 影响 | G31 无法判「这个产物是不是 `render` 入口出的」 |
| 建议修法 | 8.2 增 `gatesDeclared[]`（本 plan 声明）与 `gatesSkipped[]`（未执行但被跳过）；把 2/L0 的 `gates: skipped` 改为 `gatesSkipped: ["P","PUB"]` |
| 本文口径 | §2.7 用 `gatesExecuted[]` 与 `plan.gates` 的差集推出 `gatesSkipped`，**不新增 fingerprint 字段**（「只允许加字段」是架构硬规则，加字段要等架构下版） |

### A8 `needs-evidence` 被 `--force` 放行后的 `status` 未定义

| 项 | 内容 |
|---|---|
| 位置 | 架构 7.7 G31(5)「`needs-evidence` 阻断但允许 `--force G31 --reason` 留痕放行」；3.2「`needs-evidence` 不能用于交付」；8.2 `status` 只有两值 |
| 冲突 | 放行之后 `status` 是什么？若仍可 `qualified`，3.2 被违反；若一定 `unverified`，G31(3) 的「envDrift 时不得 qualified」需要扩展 |
| 影响 | 与 DEBATE R5 反例同类：状态没有失败语义就等于阻塞点 |
| 建议修法 | 7.7 补一句：任何 `forcedGates` 或存活的 `needs-evidence` 都使 `status = unverified`；G31(3) 扩为「存在 force 或 envDrift 时不得 qualified」 |
| 本文口径 | §4.3 G31 判据 (3) 扩为「`forcedGates.length > 0` 或 `envDriftAllowed` 为真时 `status` 不得为 `qualified`」；用例 `GT-G31-07` |

### A9 色差的 `space` / `metric` 无枚举

| 项 | 内容 |
|---|---|
| 位置 | 架构 5.2 `acceptance.colorDeviation{space,metric,maxDelta,sampleRegions}`；6.3 `solid` 只说「距离不超过 maxDelta」 |
| 缺口 | `space`（sRGB / linear / OKLab）与 `metric`（maxChannelDelta / Euclidean / deltaE2000）没有取值集合，也没有单位 |
| 影响 | 同一个 `maxDelta=6` 在三种度量下含义差一个数量级；G20 不可实现 |
| 建议修法 | 5.2 补枚举：`space` 取 `srgb`/`linear-srgb`/`oklab`，`metric` 取 `max-channel-delta`/`euclidean`/`delta-e-2000`；`maxDelta` 的单位随 `metric` 定 |
| 本文口径 | §2.6 与 §4.3 G20 用「srgb + max-channel-delta（0–255）」〔建议默认〕，schema 里留三值枚举 |

### A10 G10「首帧后复判」的失败语义未定义

| 项 | 内容 |
|---|---|
| 位置 | 架构 7.4.1 G10「渲完首帧后用实测值替换该上界重判一次」 |
| 缺口 | 复判失败时：是否 kill？已渲帧是否保留？退出码？§3.2 未覆盖「渲到一半才发现超预算」这一类 |
| 影响 | 实现者可能选择「告警继续」，直接导致 tmpfs 爆盘（与 12.1 第 7 条同一风险） |
| 建议修法 | 7.4.1 补：复判失败 → F1，立即 kill，保留已渲帧与日志作证据，退出码 10 |
| 本文口径 | §4.3 G10 判据 ④ 与 `GT-G10-04` |

### A11 `unvalidated` 没有对应枚举值

| 项 | 内容 |
|---|---|
| 位置 | 架构 2/L0「产物标记 `unvalidated`」；8.2 `status` 只有 `qualified` 与 `unverified` |
| 冲突 | 无法表达 `render` 入口的产物状态 |
| 影响 | publish 门禁无法区分「验证过但没过」与「根本没验证」 |
| 建议修法 | 8.2 把 `status` 扩为三值 `qualified`/`unverified`/`unvalidated`，或新增 `validationStatus` 字段 |
| 本文口径 | 不新增枚举（避免破 8.2 的「只允许加字段」）；用「`gatesExecuted` 不含 P 段」加 `status:'unverified'` 表达，publish 门禁按「缺 G17–G24 任一」拒绝 |

### A12 G19 的 `dissolve` 与 `cuts[].kind` 比对规则不完整

| 项 | 内容 |
|---|---|
| 位置 | 架构 7.6 G19「dissolve 记为起止两点，`kind: dissolve` 允许两点间连续 `d > 0.02`」 |
| 缺口 | 未说「何时算一个 dissolve（两点间距上限）」「hard 切点落在 dissolve 区间内算缺失还是多余」「多个 dissolve 相邻如何分段」 |
| 影响 | G19 在真实转场素材上会误报；架构 12.3#4 已承认「自动切点未在真实帧上标定」 |
| 建议修法 | 7.6 补三条：dissolve 间距不超过 `max(dissolveMaxFrames, 2)`（默认 24 帧）；hard 落在 dissolve 区间内归 `CUT-KIND-MISMATCH`（warn）；相邻 dissolve 以局部极小点分段 |
| 本文口径 | §4.3 G19 按上述三条实现（v0.2 已补进判据 ③，v0.1 同样只登记在 §8 没落到卡上），`dissolveMaxFrames` 进 §2.6 阈值表；兜底策略是「先 warn 收集误报，Phase B 标定后再升级为 block」（不改判据，只改默认裁决强度） |

### A13 「`schema/` 零运行时依赖」被放宽为「纯 JS 运行依赖」

| 项 | 内容 |
|---|---|
| 位置 | 架构 11.1「`schema/` 零运行时依赖」 |
| 缺口 | 本文为消除「TS 类型 + 手写 JSON Schema」双份漂移，让 `zod` 成为 `schema` 的运行时依赖。架构那条的**理由**是「让 `declare` 能在无浏览器、无 ffmpeg 的机器上跑」——`zod` 是纯 JS，不违此意图，但违反了字面表述 |
| 影响 | 若按字面执行，只能改成反向生成（`json-schema-to-typescript`），构建链多一步且类型以 JSON 为准；若不执行，架构文档的硬表述与实现不一致 |
| 建议修法 | 11.1 把「零运行时依赖」改为「零**原生**依赖、零浏览器/ffmpeg 依赖；允许纯 JS 校验库」 |
| 本文口径 | 用 `zod`，并在 §1.3 显式标注这是放宽字面表述、登记本条目。**注意**：这是「本文对上游的细化」，不是「架构自相矛盾」，因此不参与 §8.1 的「阻塞 Phase 0」语义（那条列说的是会让实现无法落笔的缺口） |

### A14 架构 7.8 的四类静默失败没有覆盖「观测缺失」与「字体回退」

| 项 | 内容 |
|---|---|
| 位置 | 架构 7.8（四类）+ 7.12（盲区） |
| 缺口 | ① 四类全是「输出错了」，没有一类是「观测没来」——而所有 X 类门禁的默认值等价于 pass，被「让宿主少说话」静默击败；② 没有「输出看着对但用了错字体」这一类，而 `document.fonts.ready` 在加载失败时也 resolve（CSS Font Loading §2.2） |
| 影响 | G12/G15/G24 可以在观测通道为空时全部 pass；字体回退完全不可见 |
| 建议修法 | 7.8 增第五、六类，或明确「观测缺失一律 `needs-evidence`」为跨门禁规则 |
| 本文口径 | §2.5 已给每类 X 输入标「缺失时状态」；§4.5 新增 SIL-05（字体回退）与 SIL-06（观测缺失），编号续排、不改 7.8 的四类编号 |

### A15 `--resolution` 把输出尺寸与合成尺寸解耦，而契约只有一个尺寸字段

| 项 | 内容 |
|---|---|
| 位置 | 架构 3.3.1 `RenderPlan.width/height`；7.4.1 G6-b、G14②、G17① 都读它 |
| 缺口 | 〔源码〕宿主 `--resolution` 只接受预设，机制是改 `deviceScaleFactor`（help："The composition is unchanged — Chrome renders at higher DPR"）。因此 **合成尺寸**（`data-width/height`）与 **输出帧尺寸**（PNG/ffprobe）可以是两个值，而契约只有一个 `width/height` |
| 影响 | 传 `--resolution` 时 G6-b（比对 `data-width`）、G14②（帧尺寸）、G17①（ffprobe 分辨率）对同一字段的期望必然冲突；不传时又如「任意尺寸」不可表达 |
| 建议修法 | 3.3.1 拆成 `compositionWidth/Height` 与 `outputWidth/Height`，并写明二者何时相等 |
| 本文口径 | §2.3.1 已拆；`resolutionPresetFor()` 匹配不到就不传 `--resolution`（按合成尺寸出片），调用方要别的输出尺寸走 `RefuseError('RES-NOT-SUPPORTED')` |

### A16 fingerprint 没有承载「入口」与「因前段阻断而跳过」的字段

| 项 | 内容 |
|---|---|
| 位置 | 架构 8.2 `status` 只有 `qualified`/`unverified`；2/L0 提到 `gates: "skipped"`（A7） |
| 缺口 | G31(1) 用 `gatesExecuted ⊇ plan.gates` 判跳门，但**无法区分**「入口本来不跑这段」与「前段 block 导致没跑」。后者是正常结果，报成跳门会产生不可执行的 remediation（"run the missing gates"） |
| 影响 | 任一 A 段阻断的 run 都会附赠一条假跳门错误，掩盖真正的首因 |
| 建议修法 | 8.2 增 `gatesSkipped: Array<{ gate: GateId; cause: 'entry' 或 'upstream-block' }>` |
| 本文口径 | 不新增 fingerprint 字段（只增允许，但要等架构下版），改由 `RunManifest.entry` + `GateVerdict[].stage` 推导：`skippedByChoice`（入口未声明）阻断，`skippedByBlock`（前段 block）只记录（§4.3 G31(1)） |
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
| A13 | 否（选型已定） | 否 | 是 | 是（改字面表述） |
| A14 | 否 | 否 | 是 | 是（7.8 增类） |
| A15 | 是（类型拆分） | 否 | 是 | 是 |
| A16 | 否 | 否 | 是 | 是 |

**结论**：A1/A2/A3/A7/A9/A11 在 Phase 0 就会碰到（都是类型与枚举），本文口径必须进 schema；其余在对应阶段按本文口径实现即可。**没有一条需要暂停开发等架构改版**。

---

## 9. 风险与顺序取舍

### 9.1 3D 渲染成本对排期的影响

〔实测〕（架构附录 B）：

| 场景 | 单次耗时 | ~~自比对（2×，G22 已退役）~~ | 单帧 seek | 峰值 RSS |
|---|---|---|---|---|
| 3D 240 帧 · 软件光栅（SwiftShader） | 1:42.1–2:07.10 | **3:24–4:14** | 6.33s | 约 270 MB |
| 3D 240 帧 · GPU | 35.4s | 1:11 | — | 约 255 MB |
| 2D 240 帧 · 软件光栅 | 30.2–30.4s | 1:01 | — | 渲染子进程约 298 MB |
| PNG 序列 1 / 4 worker / 独立进程 | 82.40 / 9.42 / 124.20s | — | — | 约 219 MB |

**排期结论**：

| 结论 | 依据 |
|---|---|
| Phase A/B/C 的门禁测试可以每次 push 跑（无 3D） | 四类 fixture 合计少于 6 分钟 |
| Phase D 的 G22 只能在 nightly 跑 | 3D 自比对 3:24–4:14，塞进 push 会破 5 分钟基线 |
| Phase D 的 push 级冒烟只跑 24 帧加 1 次 seek | 24 帧约 12–14s，seek 6.33s，合计少于 25s |
| G14 的抽样重放（首帧/末帧/切点/随机 2 帧）在 3D 上是隐藏成本 | 5 次 seek 约 32s，必须显式计入 G10 预算 |
| 4K 长片的 2× 自比对可能不可行 | 240 帧 1080p 已 4 分钟；4K 像素量 4 倍，须由 D8 裁决 |

### 9.2 顺序取舍：为什么先做 A，不先做 D

| 选择 | 理由 |
|---|---|
| 先 A（静态 + 六类静默失败） | 四类失败是已实测的真实损失（少帧、45s 超时、全黑、lint 不阻断），拦截成本低（静态解析 + 帧计数）。先做它们能立刻打掉「exit 0 就算成功」这个最危险的假设 |
| 不在 A 之前做 D（3D） | 3D 的失败模式（偏色、非确定性）需要 B 的 Validator 才能判；先做 D 会得到「能出 3D 片但没法判断对不对」的中间态，且每次验证 4 分钟起 |
| B 与 C 并行 | 产物不相交（B 改 validator/postprocess，C 改 registry/themes/components），两者都依赖 A 的编译链路 |
| E 最后 | G31 需要真实产物与 C1 结论才有东西可留痕；提前做会变成空转的字段检查 |
| P0 必须最先 | 12 个缺口里有 6 个是类型与枚举问题（§8.1）；P0 不先固化契约，后面每道门都要改类型 |

### 9.3 风险表

| 风险 | 等级 | 影响 | 缓解（本文落点） |
|---|---|---|---|
| SwiftShader 自动回退弃用 → WebGL context 创建直接失败 | 高 | 3D 在 Chrome 升级后不可用 | G11b 判 context 真能创建（不是「参数对」）；G28 升级回归；D1 的 `no-3d` 显式模式 |
| 宿主 0.x 版本开关漂移 | 中 | 命令静默失效 | G11c 硬断言四项；G27 锁版本 + 回归 |
| 宿主改日志措辞 → X 类门禁静默变 no-op | 中 | G12 永远通过 | 每条否定断言配正向 fixture（§6.5），版本不匹配即失败 |
| tmpfs / 磁盘预算算错 | 中 | 渲到一半爆盘 | G10 双预算 + 首帧复判（A10 口径） |
| 文件系统 mtime 粒度粗（容器/网络挂载 1s） | 中 | G15 失效 | 实测 `granularityNs`，粗则 `needs-evidence`（不静默 pass） |
| CI 里 `machineId` 每次不同 → 永远落 C3 | 中 | CI 无法证明 C1 | 固定 hostname + 字体进镜像；报告记 `machineIdSource` |
| Validator 全段缓存导致 6.72 GB | 高 | OOM | 单遍 + NDJSON + 内存上界测试（`UT-VAL-02`） |
| G24 未实现（v0.1 告警） | 中 | 组件偷拉资源不可复现 | 默认 warn；严格模式 block；服务器日志为权威 |
| G22 的 2× 成本 | 中 | 4K 长片不可行 | D8；测试侧 baseline 降 1×；G10 按 2× 预算 |
| 双栈（Node Skia）成本 | 中 | 两套字体/颜色/组件 | D2 建议不进 v1；只留接口 |
| 文档与 schema 漂移 | 中 | 判据与实现对不上 | `tools/spec-sync.mjs` + `md-table-lint`（DEBATE R5-a 的教训） |
| `--debug` 的中间产物撑爆磁盘 | 中 | 承诺模式必须带 `--debug` 才有观测，但它保留中间产物 | G10 的磁盘预算按「含 debug 产物」重算（§4.3 G10② 的 `freeBytes×0.9` 已按 2× 计一次；`--debug` 的增量在 Phase A 实测后写进 §2.6 表） |
| 组件 bundle 内联宿主类依赖（three/pixi/gsap） | 中 | 组件包变成分发物 → 撞「依赖只作本机工具」的裁决，且 `moduleDigest` 随宿主版本全库失配 | `bundle.ts` 强制 `external: ['three','pixi.js','pixi-filters','gsap']` + 单份 `vendor/*.js`；`GT-G25-07` |
| `--resolution` 语义被误解为「任意尺寸」 | 中 | 输出尺寸与合成尺寸解耦，G6-b/G14②/G17① 三处期望分裂 | §3.7 `resolutionPresetFor` + §2.3.1 尺寸拆字段（A15） |
| 观测通道被静默关闭 | 中 | G12/G15/G24 全部 pass | 每类 X 输入标「缺失时状态」+ SIL-06（A14） |
| 「字段必须有消费方」把 fingerprint 当万能消费方 | 中 | 契约退化成元数据堆 | §2.4/§2.5 逐字段列消费方，禁止通配；G25 机械核对 |
| 三份上游文档与本文对同一字段的不同叫法 | 低 | 实现者照旧的写 | §0.3 锚点表 + 附录 D 术语差异 |

### 9.4 可以先做而不依赖未决项的部分（明确清单）

| 可立即开工 | 依赖的未决项 | 如何处理 |
|---|---|---|
| Phase 0 全部 | 无（D6 用占位） | `naming.ts` 单点 |
| Phase A 的 14 道门 | 无 | D8 只在测试侧用 baseline |
| Phase B 的 L6/L7 链路 | D3（阈值） | `needs-threshold` 路径 |
| Phase C 的 registry/themes/closure | 无 | — |
| Phase D 的 3D 正确性 | D8（成本） | nightly + 24 帧冒烟 |
| Phase E 的 G26/G27/G30/G31 | D4/D5 | 字段齐全 + 默认允许 force |

---

## 10. 交付自查（对照验收标准）

| # | 验收标准 | 本文落点 | 自查 |
|---|---|---|---|
| 1 | 存在 DEVELOPMENT.md，覆盖六部分 | §1 目录与文件清单；§5 分阶段；§3 模块接口；§4 门禁规格；§6 测试策略；§7 未定项 | 六节齐备 |
| 2 | 每道门写明实现位置、输入及 B/S/X/D、可执行判据、失败信息格式、测试用例编号 | §4.2 总表（位置/段/等级/裁决/用例前缀）加 §4.3 逐门卡（六项齐全） | 29 道逐门覆盖 |
| 3 | §7.8 四类静默失败各有具体测试（v0.2 扩到六类） | §4.5 SIL-01..06，每类含构造、期望矩阵（含「预期拦不住」格）、执行命令、用例编号；SIL-05/06 为本文新增并登记 §8 A14 | 六类齐备 |
| 4 | 八项待裁决 + 三条未解决逐项给建议默认并标注待用户裁决 | §7.1（D1–D8）、§7.2（三条）、§7.3（影响矩阵） | 全标〔建议默认〕与〔待裁决〕 |
| 5 | 除新增 DEVELOPMENT.md 外无其它文件变动 | 只写了本文件 | 见收尾核对 |
| 6 | 与四份上游文档无冲突，四项已裁决决定与可复现口径一致 | §0.1/§0.3 锚点；§2.4（B/S/X/D）；§2.7（C1/C2/C3）；§3.7（WebGL/SwiftShader 锁） | 无改动上游结论 |

**v0.2 追加自查（本轮质询新增的六项机械核对）**：

| # | 核对项 | 判据 | 现状 |
|---|---|---|---|
| 7 | §2.5 输入表覆盖每张卡的「输入」列 | `UT-GATE-07`（按别名表比对 §4.3 全部卡的输入项） | v0.1 缺 12 类，v0.2 已补并加断言 |
| 8 | 阈值只在 §2.6 出现 | `UT-SCHEMA-12` 扫 `gates/**`、`validator/**` 的数值常量 | v0.1 散落 10 个，v0.2 全表 13 项 |
| 9 | 测试 id 全部可解析 | 手工复核 + `grep` 正则查 `GT-`/`GR-`/`GN-` 前缀（**`doc-coverage.mjs` 不存在**） | v0.1 存在 `GT-GR-G31-01`，v0.2 已改为 `GT-G31-08` |
| 10 | 表格列数一致 | `md-table-lint.mjs` | v0.1 的 §5.8 G28 行多一列，v0.2 已修 |
| 11 | 宿主 argv 的每个开关都在锁定版本里存在 | `--strict`/`--no-best-effort`/`--experimental-fast-capture=false`/`--no-browser-gpu`/`--debug` 逐项对 dist 与实跑核实 | 五项均存在；且实测确认「只有 `--debug` 会输出结构化 trace」 |
| 13 | 结构化观测的值按实测写，不按字段名猜 | 实跑 3 次（默认 / `--json` / `--debug`）比对 trace 字段 | 默认与 `--json` 均为 0 命中；`--debug` 下 `captureMode="screenshot"`、`forceScreenshot=true` 恒真、`heartbeatIndex` 未发出 —— 三条已按实测改写 G11b/G12/G15 |
| 12 | 契约字段都有产出方与消费方 | §2.4/§2.5 表逐行 | v0.1 的 `captureModeRequested`/`ProbeReport` 无产出规则，v0.2 已补 |

**四项已裁决决定的落地位置**（逐条核对，不改口径）：

| 裁决 | 本文位置 | 是否被改动 |
|---|---|---|
| 可复现 = 同机 + 同 Chrome + 同后端 + 单 worker 的 PNG 逐位比对 | §2.7 fingerprint 等字段、§6.6 C1 口径、§4.3 G22 | 否 |
| v1 含 3D 与游戏类 | §5.6 Phase D、§3.5 游戏原语分工 | 否 |
| 底座封装不 fork | §1.11 依赖形态（宿主进 devDependencies、不进分发包）、§3.7 | 否 |
| 依赖只作本机工具、不核许可条款 | §1.11、§3.10（依赖与资产按「是否进入分发物」分界） | 否 |

**可复现口径的一致性核对**：

| 架构 8.6 的不承诺项 | 本文是否新增承诺 | 说明 |
|---|---|---|
| 跨机 / 跨 Chrome / 跨后端 / 多 worker | 否 | §6.3 只要求 C3 对照报告；§4.3 G22 明令条件不同禁止下结论 |
| MP4 字节级一致 | 否 | §2.7 的 `compareFingerprints` 不返回 C2；C2 只由调用者显式指定 |
| 字体集变化后一致 | 否 | `fontDigest` 参与 `machineId`（§2.7） |
| 色彩管理变化后一致 | 否 | 未做新承诺；G17 只判 `encodeSpec` 的三元组 |

**保持 WebGL、不引入 WebGPU 的核对**：

| 检查项 | 结果 |
|---|---|
| 是否有 `rasterBackend` 取值指向 WebGPU | 否。三值：`chrome-swiftshader`、`chrome-gpu`、`node-skia` |
| 是否有 adapter 走 WebGPURenderer | 否。`adapter-three` 只依赖 `three.WebGLRenderer` |
| 是否把 WebGPU 写进扩展点 5 | 否。`RenderBackend` 的 `id` 联合不含 WebGPU |
| CPU 3D 光栅 | 无。D2 的 Skia 仅 2D（且默认不进 v1） |

---

## 附录 D：本文与架构的术语差异

| 架构用词 | 本文用词 | 说明 |
|---|---|---|
| `renderEnv.chromeFlagsBackend[]` | 同 | 只含后端决定项，集合比较 |
| `hostDerivedFlags[]` | 同 | 只记录不比较 |
| `timingObserved` | 同 | L4 从 mtime 重算 |
| 「四级入口」 | 五个 entry 加 `stopAt` | 架构 2/L0 列了五个（declare/preflight/probe/render/full）却称「四级」；本文按五个实现，属表述差异，不改架构 |
| 「29 道门」 | 29 | G1–G12、G14、G15、G17–G31 |
| 「五项阈值」 | 同 | 死帧、黑场、色差、切点容差、LUFS/TP |

（本节只记录用词，不构成缺口。）
