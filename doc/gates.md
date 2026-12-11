# 门禁目录

本文件拥有**每道门的可执行判据**：它读什么输入（含可信等级）、在哪个段执行、什么状态下阻断、失败说什么话、以及用哪条用例证明它真的会拦。分层原则、裁决哲学与「什么算重复门禁」在 [architecture](architecture.md) §6，本文不重复。

门禁**编号 29 个、在役 26 道**：编号在 G1–G31 之间；G13 与 G16 并入其它门、G22/G24/G26 已退役，编号一律保留、不复用。段与编号的唯一来源是 `packages/engine/gates/src/registry.ts`。

## 1. 裁决模型与消息格式

### 1.1 裁决对象

```ts
// packages/engine/schema/src/verdict.ts
export type GateId =
  | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7' | 'G8' | 'G9' | 'G10' | 'G11' | 'G12'
  | 'G14' | 'G15' | 'G17' | 'G18' | 'G19' | 'G20' | 'G21' | 'G22' | 'G23' | 'G24'
  | 'G25' | 'G26' | 'G27' | 'G28' | 'G29' | 'G30' | 'G31'
// G13/G16 不在联合里：它们已并入 G11c/G4，且编号不复用（见 packages/engine/gates/src/registry.ts）。试图构造 'G13' 是类型错误。

export type GateStatus =
  | 'pass' | 'warn' | 'block'
  | 'not-implemented' | 'needs-threshold' | 'needs-evidence'

export type InputTrust = 'B' | 'S' | 'X' | 'D'

export type GateStage = 'A' | 'B' | 'C' | 'M' | 'P' | 'PUB'
// A 静态 / B 构造期 / C 探针 / M 渲染中 / P 渲染后 / PUB 发布（架构 §6.2 的六段）

export type FailSemantic = 'F1' | 'F2' | 'F3' | 'F4'

export type ObjectKind =
  | 'project' | 'component' | 'instance' | 'asset' | 'frame-range' | 'media' | 'env' | 'gate' | 'contract'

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

三条**必须由类型或运行期断言守住**的规则（否则架构 §6.3 的意图落空）：

| 规则 | 守住方式 | 用例 |
|---|---|---|
| `status==='pass'` 且 `inputTrust` 含 `'S'` 时，必须同时存在一条同 `ruleId` 前缀的 B 类复核结论 | `runGates` 在汇总阶段做交叉检查，违反即把该 verdict 降为 `needs-evidence` 并追加 `ruleId: GATE-TRUST-DOWNGRADE` | `UT-GATE-03` |
| `status==='block'` 必须有 `remediation`，且不得是无对象短语（`please check`、`fix the issue`、`检查一下` 三者任一命中即失败） | `formatGateError` 抛 `InternalError` | `UT-GATE-04` |
| `status==='warn'`的`ruleId` 必须在封闭白名单内（每条白名单项写明「为什么它不影响承诺边界」） | `registry.ts` 的白名单常量 | `UT-GATE-05` |

### 1.2 消息格式

```
[<gateId>/<ruleId>] object=<kind>:<id> field=<path> current=<v> limit=<v> remediation=<action> evidence=<ref> measuredBy=<tool@version>
```

| `evidence` 形态 | 适用 | 生成者 | 示例 |
|---|---|---|---|
| `<file>#<JSON pointer>` | 产物类 | 门禁自身 | `out/plan.json#/components/12` |
| `<file>:<line>` | 源码类 | 静态扫描 | `components/shots/sprite-runner/src/index.ts:41` |
| `<file>` | 整份日志/报告 | 日志类 | `out/hyperframes.log` |
| `<file>#L<offset>` | 日志偏移 | X 类 | `out/hyperframes.log#L1832` |

`current` 超 64 字符截断为 `"<前 61 字符>…"` 并追加 `(len=N)`；对象型值必须 `stableStringify` 后再截断，禁止 `[object Object]`（架构 §4.3 反例）。**格式化是纯函数**，实现位置 `gates/src/messages.ts`，测试 `UT-GATE-01/02`（含真实样例的快照）。


---

## 2. 逐输入标注与 S 类复核配对表

架构 §3.3 只给了可信分级规则（S 类须配 B 类复核），没有逐门列出哪些输入需要复核。下表补成**逐门禁输入的全量表**——每道门读的每个输入都必须在此出现，未出现的新输入按架构 §3.3 的默认规则处理（未标注 = S 类，禁止 pass）。§5 的逐门卡片引用本表，不重复解释。

**这张表必须逐门全量**：缺行的输入一律按 S 类处理且禁止 `pass`，一旦缺 12 类关键输入（`ProbeReport`、`argv`、`report`、`ctx.raw` 计数、`sampleRegions`、`cuts`、`statfs`、contract test、lockfile diff、候选探针、三个版本号、发布包清单），G8/G19/G20/G23/G25/G27/G28/G29/G30/G31 就会永久 `needs-evidence`，进而撞 G31(5) 无法交付。机械保证见下表之后的 `UT-GATE-07`。

| 输入 | 等级 | 来源 | 已配的 B 类复核（若为 S） | 复核实现位置 | 未配复核的后果 |
|---|---|---|---|---|---|
| `Project` 原始对象 | B | 调用者输入（落盘可重读） | — | — | — |
| `NormalizedProject` | B | 归一化结果，可重算 | — | `schema/normalize.ts` 幂等：`normalize(normalize(x)) == normalize(x)`，用例 `UT-SCHEMA-NORMALIZE-03` | — |
| `structureFacts` | S | 编译器自报 | 从落盘 `index.html` 复扫（G6） | `gates/pre/g06.ts` `rescanHostHtml` | 无复核则 G6 不得 pass（架构已裁） |
| `injectedResources[]` | S | 编译器自报 | 从落盘 HTML/CSS/JS 重扫 URL 集合（G9） | `gates/pre/g09.ts` `scanDiskRefs` | 同上 |
| `lintFindings[]` | S | 编译器自报 | **不作裁决证据**；L4 自跑 lint（G7） | `gates/pre/g07.ts` 调 `hyperframes lint` | 只作交叉比对，不一致记 `G7/LINT-CROSSWARN`（warn） |
| `frameAttribution` | S | 计划期计算 | 从 `plan.components[]` 重算（G4） | `gates/pre/g04.ts` `recomputeAttribution` | 无复核则 G4 不得 pass |
| `themeResolved` | S | 编译器注入 | 从主题包 + overrides 独立重算（G3a、G20） | `gates/pre/g03.ts`、`gates/post/g20.ts` `recomputeTheme`（共用 `compiler/src/theme-resolve.ts` 的纯函数，但**输入只取主题包**，不读 artifact） | 同上 |
| `componentClosure[]` | S | 编译器自报 | 从落盘 bundle 目录重算 id/moduleDigest（G4）；bundle 内 import 扫描（G25） | `gates/pre/g04.ts`、`gates/publish/g25.ts` | 同上 |
| `assetFiles[]` | S | 编译器自报 | 重算落盘 sha256/bytes（G5） | `gates/pre/g05.ts` | 同上 |
| PNG 帧字节 | B | 落盘 | — | — | — |
| 帧文件 mtime | B | 落盘 stat | — | — | 粒度粗则 `needs-evidence`（见 development §2.4） |
| 打包后 bundle 文本 | B | 落盘 | — | — | — |
| `renderLog` 文本 | X | 宿主产物 | 需正向基线证明锁定版本会发出该字符串（development §6.3）；当前基线是**内联常量表**，没有 `positive-log.txt` 文件 | `packages/engine/gates/src/mid/g12-exit.ts`（四个字符串与对应 ruleId） | 无正向 fixture 则该否定断言不得 pass，状态 `needs-evidence` |
| `ffprobe` 输出 | X | ffprobe（版本入 fingerprint） | 同上（真实 ffprobe 结构样例） | `tests/fixtures/gates/g17/must-pass/ok.json` | 同上 |
| 服务器访问日志 | X | 宿主本地服务器 | 同上（真实访问日志样例） | `tests/fixtures/gates/g24/live/clean.log` | 同上 |
| 退出码/退出信号 | X | 进程 | 同上（退出码/信号样例） | `tests/fixtures/gates/g12/must-pass/ok.json` | 同上 |
| `thresholds` | D | 调用者/组件声明 | 必须有声明豁免通道 + 进 fingerprint | 见 development §2.5 | 无通道的阈值走 `needs-threshold`（色差、LUFS/TP） |
| `acceptance.*` | D | 组件作者 | 合理性约束 + G23 归因 + fingerprint | `packages/engine/registry/src/validate-manifest.ts` `checkAcceptance` | 缺 `acceptance` 的组件拒绝入库（G25） |
| `expectedBlack[]` | D | 调用者 | 必须带 `reason`；G18 只豁免其覆盖的区间 | `gates/post/g18.ts` | 无 `reason` 的区间不豁免（阻断） |
| `ProbeReport` | **X** | `runtime/src/probe.ts`（Chrome 内探针） | G8 全部判据、G11b的`webglContextCreated` | 见 development §2.3.4；`webglContextCreated` 必须为布尔真值才算证据 | 字段缺失 → `needs-evidence`（不得当 false 判）；`timedOut:true` → 全部子判据转 `needs-evidence` |
| `RenderMetaEvent[]` | **X**（结构化，非自由文本） | `runtime/src/meta.ts` 解析 `--debug`的`[INFO] [Render:trace]` 行；正向 fixture = 一次真实 render 的 trace（本机实测已取得） | G12（`status`/`phase`）、G15（`framesCompleted` 推进）、G11b（`captureMode`） | 见 development §2.3.4 | **两分**：argv 不含 `--debug`（通道未启用）→ `G11c` 阻断；argv 含但 trace 缺失/截断 → `needs-evidence`。不得合并成一种，否则「缺失即 needs-evidence」在通道未启用时会自锁 |
| `argv`（将发给宿主的参数数组） | **B** | `runtime/src/argv.ts` `buildHyperframesArgv` 的返回值 | G11c（四项硬断言）、fingerprint | `string[]`，唯一产源 | 任何绕过该函数的参数追加 → `UT-RT-01` 失败（单测层，不进运行期） |
| `plan.gates` | **B** | `registry/resolve.ts` 按 `entry` 写入 | G31(1)（跳门判定） | `GateId[]` | 为空 → `G31/DELIVER-GATE-SKIP`；`entry` 本身也进 `RunManifest.entry`（见 §8 A16） |
| `report.rules[]` | **S** | `validator` 自报 | G23（归因完备） | `RuleResult[]`，每条带 `objectRef` | 无 `objectRef` 即 `G23/ATTR-MISSING`；G23 同时从 `plan.components` 重算归因表做交叉 |
| `fingerprint` 逐字段 | **S**（逐字段断言，交叉来源是 `plan.gates` 与 `RunManifest`） | `sdk/run.ts`的`buildFingerprint` | G22（两份指纹比较）、G31(1)(2)(3)(4)(5) | 见 development §2.7 | 任一字段缺失 → `G31/DELIVER-FINGERPRINT-INCOMPLETE`（补 ruleId） |
| `ctx.raw` 调用计数 | **X** | 注入的计数桩 + 宿主哨兵 `__renderSdk:raw-calls-channel`，落盘 `raw-calls.json` | G29②（`=== 0` 或三要素 waiver） | `Array<{ instancePath: string; file: string; line: number; count: number }>`；`file:line` 由组件 inline sourcemap 从运行期栈帧映射，映射不到写 `file:'unmapped'` | 计数缺失（无哨兵）→ `needs-evidence`（不得当 0） |
| `themeOverrides` 及计数 | **D** | 调用者 | G29③④（只记录 + 必带 `reason`） | `{ digest: string; count: number; perToken: Record<string, number> }` | 缺 `reason` → `G29/OVERRIDE-NO-REASON`（记录项，不阻断） |
| 主题包原文 `theme.json` | **B** | registry | G3a（独立重算）、G20（期望色重算） | 见 development §2.3 `Theme` | 不可读 → `G3/THEME-UNAVAILABLE`（转 `needs-evidence`） |
| `cuts[]` / `cutPointsDeclared` | **B / D** | 计划（B）／组件声明（D） | G19（双向比对）、G14（抽样点） | 见 development §2.3.1；`kind` 取 `hard` 或 `dissolve` | 声明缺失 → G19 只判「多余切点」，不判「缺失」（避免无声明即阻断） |
| `sampleRegions[]` | **D** | 组件 `acceptance.colorDeviation` | G20 | 见 development §2.4 `expect.kind` 行 | 区域缺 `expect` → `G20/COL-NOTJUDGED-MISSING` 阻断 |
| `statfs` 可用空间 | **B** | `node:fs` `statfs` | G10② | `bytes` | 取不到 → `needs-evidence`（不按「无限空间」放行） |
| contract test 报告 | **X** | `npm run test:contract` 产物 | G25④（跨 ≥2 主题 × ≥2 题材） | JSON，含每主题每题材的 pass/fail | 缺报告 → `G25/PUB-CONTRACT-MISSING` 阻断 |
| lockfile diff + 回归报告 | **X** | `git diff`（对本地 main 的 HEAD）+ 调用者提供的回归报告（`--regression-report`，缺省 `components/registry/regression-report.json`；**没有 `test:regression` 脚本**） | G27 | 见 §5 G27 | 有 diff 无报告 → 阻断；main 不可用时 → `needs-evidence` |
| 候选版本探针 + 回归报告 | **X** | `--candidate-version` 模式 | G28 | 含 `webglContextCreated` | 缺 `webglContextCreated` → 阻断（唯一硬证据） |
| `SCHEMA_VERSION`/`PLAN_VERSION`/`MANIFEST_VERSION` | **B** | `schema/src/version.ts` 常量 | G30①、fingerprint | semver 字符串 | 与 lockfile/package.json 不一致 → `G30/VERSION-DRIFT` 阻断 |
| 发布包文件清单 | **B** | 打包步骤落盘 | G26③（不可分发资产不得进包） | `string[]` 相对路径 | 清单缺失 → `G26/PUB-MANIFEST-MISSING` 阻断 |

**「缺失时状态」的落点**：本表最后一列「未配复核的后果」同时承担 X/D 类输入**缺失或不可解析时**的裁决（例如「log 读不到 → `needs-evidence`」「statfs 取不到 → `needs-evidence`」「计数缺失 → 不得当 0」）。默认规则：**任何观测类输入缺失 ⇒ `needs-evidence`，绝不 pass**；唯一例外是主判据已独立成立时的辅助信号（G8 的 pending 请求 → `warn`）。用户的 `--force` 可以把它转成 `unverified` 交付，但不可能变成 `qualified`。

**表格完备性的机械断言**：`UT-GATE-07` 解析 §5 每张卡「输入」行的每一项（按 `、`/`；` 切分），要求它能在本表第一列找到匹配行（别名表 `src/tooling/data/input-alias.json` 允许 `manifest`→`manifest.inputs[]` 这类同义词）；缺一项即测试失败。这条断言让「自称全量」变成可检验，而不是靠读文档的人相信。

**S 类降级规则的实现点**：`gates/src/index.ts`的`assertTrustSatisfied`。凡本次 `verdict.inputTrust` 含 `'S'` 且该 `ruleId` 在 §2 表中无复核行、或复核未执行（复核步骤抛错），一律把 `pass` 降为 `needs-evidence`，并在 `evidence` 写 `gates-spec:2.5/<input>`。**这是防「孤儿断言」的唯一机械保证**（架构 §6.1 补充决定），用例 `UT-GATE-06`。


---

## 3. 执行框架

```ts
// packages/engine/gates/src/index.ts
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
  renderMeta?: RenderMetaEvent[]  // ：宿主结构化观测（M 段起可用；缺失 ⇒ 相关判据 needs-evidence）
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
| **不短路** | 同一段内某道门 block 后**继续跑完本段**，最后一次汇总 | 否则调用者要跑 N 次才能拿到全部错误；架构 §4.3 的消息五要素要求一次给全 |
| 跨段短路 | A 段有 block 则不进 B/C/M；M 段 block 则不进 P（但 PUB 的 G30/G31 仍跑，只判「留痕完整性」） | 无产物可判时继续跑会把「没有输入」误报成内容错 |
| 并发 | 门禁之间不并发。理由：G10 要 stat 磁盘、G15 要 stat mtime，并发会让读数互相干扰 | — |
| 时长 | 每条 verdict 记 `durationMs`；`--json` 输出含它 | 门的成本要可见（3D 场景下 G22 是主要成本） |
| 重试 | **无重试**。架构 §6.1：门禁不重试任何操作 | 重试会把瞬时故障美化成通过 |

**`GATE_IDS` 常量与 `RenderPlan.gates` 的关系**（G31(1) 的判据基础）：

| 情形 | 行为 |
|---|---|
| `plan.gates` 缺某道门 | 该门不跑；G31(1) 断言 `gatesExecuted ⊇ plan.gates` 仍成立（因为 plan 自己没声明）——**这正是跳过门禁的攻击面**，所以 `plan.gates` 由 `sdk/compile` 从 `entry` 推导，调用者不能直接写 |
| `entry==='full'` | `plan.gates` = 全部**在役 26 道**（含 PUB 段；G22/G24/G26 已退役，不在 `ALL_GATES` 里） |
| `entry==='render'` | `plan.gates` = A/B/C/M 段（不含 P/PUB），fingerprint `status:'unverified'` |
| 调用者声明「严格隔离」 | `plan.gates` 追加 G24，且 G24 从 warn 升为 block（按需加载层三的承诺切换，见 development §3.3） |

## 4. 门禁总表：编号 29 个、在役 26 道（实现位置 / 段 / 输入等级 / 裁决 / 用例前缀）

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
| ~~G22 复渲~~（**已退役 **；代码保留为退役能力，未注册进任何段） | `gates/src/post/g22-repro.ts` | —（原 P） | 两份指纹(S 比较)、两份 `frameFileSha256`(B) | 不参与交付裁决 | `GT-G22-*` / `GR-G22-*` / `GN-G22-*` |
| G23 归因 | `gates/src/post/g23-attr.ts` | P | `report`(S)、归因表(B 重算) | block | `GT-G23-*` / `GR-G23-*` |
| ~~G24 请求白名单~~（**已退役 **；入口 `--access-log`/`--strict-isolation` 保留但不参与裁决） | `gates/src/post/g24-requests.ts` | —（原 M/P） | 服务器访问日志(X)、`manifest.assets`(B) | 不参与交付裁决 | `GT-G24-*` / `GR-G24-*` / `GN-G24-*` |
| G25 组件入库 | `gates/src/publish/g25-publish.ts` | PUB | manifest(B)、contract test(X)、index(B)、源码 diff(X) | block | `GT-G25-*` / `GR-G25-*` |
| ~~G26 许可准入~~（**已退役 **：资产不需要许可信息；**没有实现文件**，原 `g26-license.ts` 从未落地） | —（原计划 `gates/src/publish/g26-license.ts`，不存在） | — | 许可清单(B)、资产(B) | 不参与交付裁决；许可字段由 registry 索引 `licenseSummary` 消费 | `GT-G26-*` / `GR-G26-*` |
| G27 依赖版本（**已实现 **：① lockfile 有 diff 无报告 → block；② 报告缺四项之一 → block；③ 新依赖缺许可字符串 → block；④ 宿主依赖变更需 3D/Pixi 链路） | `gates/src/publish/g27-deps.ts` | PUB | `lockfile diff`（对本地 main 的 HEAD）(X)、回归报告(X，`--regression-report`，缺省 `components/registry/regression-report.json`) | block / `needs-evidence`（main 不可用） | `GT-G27-*` / `GR-G27-*` |
| G28 Chrome 升级（**已实现 **：Phase D 落地 `--candidate-version` 候选探针） | `gates/src/publish/g28-chrome.ts` | PUB | 候选版本探针(X)、回归报告(X) | block（阻断改锁定值）/ `needs-evidence`（探针未跑起来） | `GT-G28-*` / `GR-G28-*` |
| G29 主题审计 | `gates/src/publish/g29-theme-audit.ts` | PUB | 组件库源码(B)、`ctx.raw` 计数(X)、overrides(D) | block / 记录 | `GT-G29-*` / `GR-G29-*` / `GN-G29-*` |
| G30 契约破坏（**已实现 **：冻结快照 + 显式迁移 + 文档↔schema 共用比对 + package.json 版本） | `gates/src/publish/g30-version.ts`（快照 `packages/engine/schema/contracts/*.json`、迁移 `schema/src/migrations.ts`、比对 `gates/src/publish/contract-sync.ts`） | PUB | 三个版本号与根 `package.json`(B)、契约快照(B)、旧 plan(B)、设计文档(B) | block（①②③④）/ `needs-evidence`（快照或文档不可读） | `GT-G30-*` / `GR-G30-*` |
| G31 交付留痕 | `gates/src/publish/g31-deliver.ts` | PUB | `fingerprint`(S，逐字段断言) | block | `GT-G31-*` / `GR-G31-*` / `GN-G31-*` |

## 5. 逐门规格

每张卡给六项：**实现位置 / 输入与等级 / 可执行判据 / 裁决与语义 / 失败消息样例 / 用例编号**。消息样例按 §1.2 模板生成，是实现快照测试的期望值（`UT-GATE-02` 用它们做 golden）。

**用例编号分两种，不要混读**：`GT-/GR-/GN-/E2E-` 是**用例编号**；其中「已经在 `tests/` 或 `tests/fixtures/` 落地」与「只是本卡定义的规格项、尚无测试」不是一回事。是否落地由 `npm run docs:cases`（`src/tooling/scripts/docs-case-audit.mjs`，只读）机械区分：落地编号必须能在 tests/fixtures 里查到；未落地的登记在 `src/tooling/data/docs-case-gaps.json`，登记项一旦有测试就必须删除（脚本会判过期登记）。新增编号先写测试，或用登记表明确它是规格项。

#### G1 输入结构（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g01-schema.ts`，调用 `schema/src/validate.ts` `validateProject` |
| 输入 | `Project/NormalizedProject`（**B**，结构化输入可重读可重算）；JSON Schema（**B**，落盘） |
| 判据 | `errors.length === 0`；`fps > 0` 且 `Number.isFinite`；`width/height` 为偶且 `>= 320`，且**必须落在「合成可渲染尺寸」上**（宿主 `--resolution` 只接受预设，无 720p、无 320×240、无任意 WxH，见 development §3.7 `resolutionPresetFor`。因此「任意尺寸」只能靠**合成自身尺寸**实现——`data-width/height` 写成目标值，且此时**不得传** `--resolution`，否则输出尺寸与合成尺寸会被 deviceScaleFactor 解耦，G6-b/G14②/G17① 三处对同一字段的期望分裂）；`durationFrames >= 1` 且为整数；所有时间点已映射为整数帧（`roundingLog.length` 覆盖所有秒值输入）；未知字段（`strict`）拒绝 |
| 裁决 | block（F1）。schema 自身加载失败 → `status:'block'` + `ruleId:'G1/SCHEMA-UNAVAILABLE'` + 消息写「工具异常」 |
| 消息样例 | `[G1/SCHEMA-DIM-ODD] object=project:demo-open field=width current=1921 limit=even integer >= 320 remediation=set width to 1920 or another even value evidence=project.json#/width measuredBy=zod@<lockfile>` |
| 用例 | `GT-G01-01` 奇宽 / `GT-G01-02` 未知字段 / `GT-G01-03` `fps=0` / `GT-G01-04` `durationFrames=0` / `GT-G01-05` 秒值未落帧 / `GR-G01-01` 合法工程（1920×1080，映射到 `landscape`）/ `GR-G01-02` 最小合法（320×240，1 帧；**仅单元层**——宿主无该预设，端到端由 `E2E-02` 用 720×480 的合成尺寸验证，不传 `--resolution`）/ `GR-G01-03` 非预设尺寸（1000×1000）走合成尺寸路径且 `argv` 不含 `--resolution`（`UT-RT-05` 覆盖映射本身） |

#### G2 槽位（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g02-slot.ts`；纯函数在 `packages/engine/registry/src/validate-manifest.ts` `checkInputs`（G2 与 `declare` 入口共用同一函数，**但 G2 自己调用**，不读 L1 的结果） |
| 输入 | 实例 `slots`（**B**，来自 Project，可重读）；`manifest.inputs[]`（**B**，落盘 manifest） |
| 判据 | 对每个实例、每个 `inputs[]`：类型匹配（`text/number/series/color-role/enum/asset-ref/component-ref`）；`required` 存在；`maxItems`（series/array）；`maxLength`（text，按 Unicode 码点计，不按 UTF-16 单元）；`range`（number 闭区间）；`enum` 成员；**递归到所有子组件**（子实例的 `slots` 用子组件的 `inputs` 校验） |
| 裁决 | block（F1）。溢出**不得**截断后继续（架构需求 4 硬要求）。本门属**可构造候选**：`render` / `renderFrames` 入口照常出片、`status` 记 `unverified`、退出码 10，**不得**用「不出帧」判本门生效——「不出帧」只用于硬错误（G1/G4/G5 与 `ASSET-` / `COMP-` 类规则），口径见 [development](development.md) §3.1.1，两侧用例 `CT-SLOT-MAXLEN-02` / `CT-BLOCK-HARD-01` |
| 消息样例 | `[G2/SLOT-MAXLEN] object=component:shot.title-push@1.2.0 field=manifest.inputs[0].maxLength current="XXX…(29 chars)" limit=28 remediation=shorten slots.title to at most 28 characters evidence=plan.json#/components/3 measuredBy=internal@0.1.0` |
| 用例 | `GT-G02-01` 超长（含 emoji 计数）/ `GT-G02-02` 缺必填 / `GT-G02-03` `maxItems` 溢出 / `GT-G02-04` 类型错 / `GT-G02-05` `range` 越界 / `GT-G02-06` `enum` 非成员 / `GT-G02-07` 嵌套子组件槽位错 / `GR-G02-01` 四类合法值 / `GR-G02-02` `series` 恰好 `maxItems` |

**为什么用码点而不是 `length`**〔设计决定〕：中文与 emoji 在 UTF-16 下长度不同，用 `String.length` 会让「28 个字」对中文与英文含义不同。架构 §4.3 的实测样例写 `(29 chars)`，本文把它定义为码点数，并在消息里带 `(unit=code points)`。

#### G3 主题（A：3a / M：3b）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g03-theme.ts`（3a）、`gates/src/mid/g03b-guard.ts`（3b）、重算在 `compiler/src/theme-resolve.ts` 的纯函数 |
| 输入 | 主题包 `theme.json`（**B**）、`themeOverrides`（**B**）、组件源码与 CSS（**B**，L4 自跑 `LINT-THEME-*`）、`manifest.themeTokens.consumes/optional`（**B**）、运行期越权读计数（**X**，由注入的 guard 记录并落盘；**必须先看到哨兵 `__renderSdk:theme-guard-channel`**） |
| 判据（3a） | ① 全部 semantic token 可解析（`resolveTheme` 无 `UNRESOLVED`）；② 无循环引用（`chain.length < 32` 且无重复 token）；③ `overrides` 的键 ⊆ 主题已有 semantic token（不得新增）；④ 每个组件的 `consumes` ⊆ 主题 token 键；⑤ `LINT-THEME-001..006` 未登记命中数 == 0；⑥ **独立重算**的 `resolvedTheme` 与 `artifact.themeResolved` 深等（不等即 `THEME-MISMATCH`，说明编译器注入与主题包不一致；用例编号 `GT-G03-11`，**原写 `GT-G03-09` 已改**——测试侧 `GT-G03-09` 指 `THEME-GUARD-UNOBSERVED`，此处改号避免复用） |
| 判据（3b） | 渲染期读 `resolvedTheme`的token 必须 ∈ 该实例的 `consumes`；越权读计数 `=== 0`。**观测口径**：日志缺失或没有哨兵 → `THEME-GUARD-UNOBSERVED` 判 `needs-evidence`，**不得**把「没有观测到」当成「0 次越权读」给 pass |
| 裁决 | block（F1）。3a的`LINT-THEME-001` 命中若带三要素 waiver → warn（架构 §6.6） |
| 消息样例 | `[G3/THEME-UNRESOLVED] object=component:shot.stat-panel@2.0.0 field=manifest.themeTokens.consumes[2] current=color.accentAlt limit=must exist in theme.dark-grid remediation=add color.accentAlt to theme.dark-grid semantic tokens or remove it from consumes evidence=components/shots/open/manifest.json:17 measuredBy=internal@0.1.0` |
| 用例 | `GT-G03-01` 未解析 token / `GT-G03-02` 循环引用 / `GT-G03-03` override 新增 token / `GT-G03-04` `consumes` 缺 token / `GT-G03-05` 字面色值（001）/ `GT-G03-06` 字体族字面量（002）/ `GT-G03-07` three 参数直写（006）/ `GT-G03-08` 越权读（3b）/ `GT-G03-11` 注入值与主题包不一致（MISMATCH；**原编号 `GT-G03-09`，因测试侧已占用而改为 `GT-G03-11`**；本项目前无测试断言）/ `GT-G03-09` 哨兵缺失 → `THEME-GUARD-UNOBSERVED`（`needs-evidence`）/ `GT-G03-10` 哨兵存在且有越权行 → `THEME-UNAUTHORIZED-READ`（block）/ `GR-G03-04` 哨兵存在且无越权 → pass / `GR-G03-01` 合法两主题 / `GR-G03-02` 合法 waiver / `GR-G03-03` generic family 允许（`type.family.*` 解析为 `serif` 时允许 `serif`） |

#### G4 组件契约（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g04-comp.ts`；重算函数 `recomputeAttribution(plan)` 与 `recomputeModuleDigest(artifact)` 在本文件内，**不复用** `packages/engine/registry/src/instance-tree.ts` |
| 输入 | `plan.components[]`（**S**，自报 → 用 `instancePath/startFrame/endFrame/parent` 独立重建树后重算）、`manifest`（**B**）、落盘 bundle 目录（**B**） |
| 判据 | ① manifest schema 合法（18 字段 = 16 必填 + `layout`/`slots` 可选，development §2.4/§2 全覆盖）；② `manifestVersion` 与 `MANIFEST_VERSION` 兼容（主版本相等），且**旧版本清单声明新类型即拒绝**：`manifestVersion` 低于该 `kind` 取值的引入版本时，出现 `assets[].kind` → `G4/COMP-VERSION-NEWTYPE` 阻断（不得静默当 `other`）。**按取值判**：`kind` 字段自 1.1.0 引入、`character`/`timeline`/`camera-plan`/`palette` 四个取值自 1.2.0 引入，两行版本都取自 `schema/src/manifest.ts` 的 `ASSET_KIND_SINCE` 与 `ASSET_KIND_INTRODUCED`（不在此另抄数字）——一刀切到最新版本会把 1.1.0 清单声明旧 kind 也判红；③ `granularity` 嵌套合法：父的 `children.allowedGranularity` 含子的 `granularity`，且 `atom` 只能是叶子；④ 深度 `<= 4`（根 depth=1）；⑤ `parentStart <= childStart` 且 `childEnd <= parentEnd`；⑥ `maxInstancesPerProject` 未超；⑦ `modality × renderMode`：`no-3d` 下不得有 `modality==='three'`（`COMP-MODE`，**F3**）；⑧ **归因完备**：从 `components[]` 重算的区间表覆盖 `[0, durationFrames)`、无空档、每项 `active ⊆ components`、区间数 `<= 2*N+1`；⑨ `moduleDigest` 与落盘 bundle 重算值相等；⑩ 每个 `components[].id` 能在 registry 解析到 manifest（原语不在其中，development §3.5） |
| 裁决 | block（F1）；⑦ 为 `RefuseError` → F3，退出码 11，消息必须给两条路（改模式 / 去掉 three 组件） |
| 消息样例 | `[G4/COMP-MODE] object=component:effect.particles-3d@1.0.0 field=manifest.modality current=three limit=dom or pixi when renderMode=no-3d remediation=remove the three component or set renderMode to standard evidence=plan.json#/components/7 measuredBy=internal@0.1.0` |
| 用例 | `GT-G04-01` 深度 5 / `GT-G04-02` 子区间越界 / `GT-G04-03` `no-3d` 引用 three / `GT-G04-04` 归因空档 / `GT-G04-05` `moduleDigest` 不符 / `GT-G04-06` 未知 id（原语误用）/ `GT-G04-07` `atom` 作父节点 / `GT-G04-08` 归因区间形状异常 / `GT-G04-09` `maxInstances` 超限 / `GT-G04-KIND-01` 1.0.0 清单声明 `kind` → `COMP-VERSION-NEWTYPE` / `GR-G04-KIND-02` 1.1.0 清单声明旧 kind 不触发 / `GT-G04-KIND-04` 1.1.0 清单声明 `palette`（1.2.0 引入）→ 阻断 / `GR-G04-KIND-05` 1.2.0 清单声明 `palette` 不触发 / `GR-G04-KIND-06` 1.1.0 清单声明 `texture` 仍不触发 / `GR-G04-01` 合法四层嵌套 / `GR-G04-02` 合法 `atom` 叶子 / `GR-G04-03` 合法 `no-3d` 全 DOM |

#### G5 资产（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g05-asset.ts` |
| 输入 | `artifact.assetFiles[]`（**S**）、落盘字节（**B**，重算 sha256/bytes）、`manifest.assets[]` + `manifest.license`（**B**） |
| 判据 | ① 每个被引用资产文件存在；② 重算 sha256 == 声明；③ 重算 bytes == 声明；④ `required:true` 的资产全在；⑤ **资产类型与扩展名自洽**（`kind` 决定加载器，十三种取值都要能裁决：`model`→`.glb/.gltf`；`scene`、`model-doc`、`animation`、`character`、`timeline`、`camera-plan`、`palette` 七者都是 `.json`（`animation` 的命名约定是 `*.anim.json` / `*.clip.json`，后四者是 1.2.0 新增的文档资产）；`environment`→`.hdr/.exr`；`texture`→位图（`.png/.jpg/.webp/.avif/.ktx2/.basis/.bmp/.tga`）；`font`→`.woff/.woff2/.ttf/.otf`；`audio`→`.mp3/.wav/.ogg/.m4a/.aac/.flac`；`other` 不限。**这条门禁只判扩展名，不读内容**：`scene` 与 `model-doc` 的区分靠清单里声明的 `kind`，靠内容嗅探区分只发生在迁移（`schema/src/manifest.ts` 的 `inferAssetKind`），不是判据）；⑥ **不得就地改写声明**——不符时磁盘保持原样（用 `mtime` 与 `digest` 双证）。**许可要求已在 2026-12-08 退役**：`G5/ASSET-LICENSE` 整条删除，`license` 可选、只作来源溯源，缺它不阻断 |
| 裁决 | block（F1） |
| 消息样例 | `[G5/ASSET-HASH] object=asset:assets/modelA.gltf field=manifest.assets[0].sha256 current=9f2c…a41b limit=8c10…77de remediation=restore the original asset or bump the component version with the new sha256 evidence=components/shots/asset3d/manifest.json#/assets/0 measuredBy=internal@0.1.0` |
| 用例 | `GT-G05-02` sha 不符（`tests/gates/two-sided.test.ts`）/ `GT-G05-05` `kind` 与扩展名不符（`tests/unit/gates/g05-license.test.ts`，夹具 `tests/fixtures/gates/g05/must-fail/kind-mismatch.json`）/ `GT-G05-06` 四个新 kind 声在位图上 → 阻断 / `GR-G05-07` 四个新 kind 声在 `.json` 上 → 不报 `ASSET-KIND` / `GR-G05-01` sha 与 bytes 一致 → pass / `GT-G5-LICENSE-03` bytes 不符 / `GT-G5-LICENSE-05` 资产不在盘上 / `GR/GT-G05-FIXTURES` 两侧夹具（含**没有 license 字段**的去许可回归） |

#### G6 宿主结构（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g06-host.ts`，`rescanHostHtml(outDir)` 用独立的 HTML 解析器（不复用 compiler 的模板字符串） |
| 输入 | 落盘 `index.html` + CSS + JS（**B**）、`artifact.structureFacts`（**S**，仅用于交叉比对，不作为判据来源） |
| 判据 | a：`data-composition-id` 恰好 1 次且值 == `plan.compositionId`；b：四个 `data-*` 与 Plan 完全一致；c：`hasTimeline` 时 `window.__timelines` 为按 id 键控的对象且键存在（数组/缺键均拒）；d：`!hasTimeline` 时根元素有 `data-no-timeline`；e：每个 `audio/video` 有唯一 `id` 且不与组件内部 id 冲突；f：`workDir/index.html` 存在；**g：复扫结果与 `structureFacts` 不一致 → `HOST-MISMATCH`** |
| 裁决 | block（F1）。g 的语义是「编译器自报与落盘不符」，即使单看两边都合法也阻断 |
| 消息样例 | `[G6/HOST-ROOT-COUNT] object=project:demo-open field=index.html[main][data-composition-id] current=0 limit=exactly 1 remediation=emit a single <main data-composition-id> from compiler/src/host-template.ts and recompile evidence=out/demo/index.html:14 measuredBy=parse5@<lockfile>`<br>（补 `remediation`：该样例缺这一项，而 §1.1 规定 block 必须有 remediation，`UT-GATE-04` 会判它自己不合格） |
| 用例 | `GT-G06-01` 缺组合根（`tests/fixtures/faults/fx-no-root`）/ `GT-G06-02` `data-fps` 不符 / `GT-G06-03` `__timelines` 为数组 / `GT-G06-04` 缺 `data-no-timeline`（`fx-no-notimeline`）/ `GT-G06-05` 媒体缺 id（`fx-lint-error`）/ `GT-G06-06` 缺 `index.html` / `GT-G06-07` 自报与落盘不一致（手工改 HTML 制造）/ `GR-G06-01` 六条全合法的宿主页 |

#### G7 lint（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g07-lint.ts`，调 `runTool('npx', ['hyperframes','lint',...])`，**不读** `artifact.lintFindings` |
| 输入 | lint stdout（**X**）+ 工具 id/版本（**X**）+ 正向 fixture（证明锁定版本会发该错误） |
| 判据 | error 数 `=== 0`；warning 按**封闭白名单**分类（枚举，不是模式匹配）：`gpu_stall_readpixels`、`pcfsoft_deprecated`、`favicon_404` 三项允许 warn，其余 warning 一律 block；lint 工具不可用 → `not-implemented`（不得 pass）；与 `artifact.lintFindings` 交叉比对，不一致记 `G7/LINT-CROSSWARN`（warn，以 L4 为准） |
| 裁决 | block（F1）/ warn（白名单）/ `not-implemented`（工具缺失） |
| 消息样例 | `[G7/LINT-ERROR] object=project:demo-open field=lint.currentFile current=tests/fixtures/gates/g07/must-fail/page.html limit=0 errors remediation=add an id to the audio element flagged by missing_media_id evidence=out/hyperframes-lint.log#L42 measuredBy=hyperframes@<lockfile>` |
| 用例 | `GT-G07-01` lint error（`fx-lint-error`）/ `GT-G07-02` 白名单外 warning / `GN-G07-03` lint 工具缺失（`not-implemented`）/ `GT-G07-04` **确定性静态扫描 findings 非 0**（DET-001/002/003/005/008 的裁决在 G7，本卡的 `GT-G07-04` 就是它的必失败用例）/ `GR-G07-01` 干净页面 / `GR-G07-02` 三项白名单 warning 只告警 / `SIL-04-*` 见 §7 |

#### G8 资源就绪（C）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/probe/g08-ready.ts`；数据来自 `runtime/src/probe.ts` 一次浏览器访问（不渲帧） |
| 输入 | 探针回报（**X**）：`fonts.ready` 状态与耗时、全部 `window.__ready` Promise 结果、图片 `naturalWidth`、pending 请求清单、探针超时 |
| 判据 | ① `document.fonts.ready` 在 `readinessTimeoutMs`（默认 15000）内 resolve，**且**每个被 `theme.type.family.*` 声明引用的族满足 `document.fonts.check('16px "<family>"') === true` **且** 该 `FontFace.status === 'loaded'`（仅 `ready` 不足，见下）；② 每个 `drawContract.awaitReady` 的实例其 `__ready` resolve；③ 所有 `<img>` `naturalWidth > 0`；④ 主判据全过、但 `performance.getEntriesByType('resource')` 中有未 `responseEnd` 条目 → `warn`（`READY-RESOURCE-PENDING`，进 §1.1 的 warn 白名单；**不得**升 `needs-evidence`，否则 G31(5) 会让交付死锁，且 G28 在候选 Chrome 上跑 G8 时跨版本差异会误伤）；⑤ 探针本身超时 → `needs-evidence` 而非 block（无法区分「环境慢」与「页面坏」） |
| 裁决 | block（F1）/ `needs-evidence`（探针超时） |
| 消息样例 | `[G8/READY-FONTS-TIMEOUT] object=instance:shot.title-push@1.2.0/children[0] field=drawContract.awaitReady current=timeout after 15000ms limit=resolved within 15000ms remediation=await document.fonts.ready in mount() or mark drawContract.awaitReady=false evidence=out/probe/report.json#/ready/fonts measuredBy=chrome@<observed-version>` |
| 用例 | `GT-G08-01` 字体未就绪 / `GT-G08-02` `__ready` 不 resolve / `GT-G08-03` 图片 0 宽 / `GT-G08-04` 就绪时仍有 pending → `warn`（不是 block） / `GN-G08-05` 探针超时 → `needs-evidence` / `GT-G08-06` **字体 404 但 `fonts.ready` 正常 resolve** → 仍必须 block（`FONT-FALLBACK`，新增；这是 SIL-05 的单测形态） / `GR-G08-01` 全部就绪 / `GR-G08-02` `awaitReady:false` 的纯同步组件不被要求 |

**为什么仅 `document.fonts.ready` 不足以判「字体就绪」**〔规范〕：CSS Font Loading §1.2 规定，`FontFace` 加载**失败**时把它移入 `[[FailedFonts]]`、并从 `LoadingFonts` 移除，若该列表已空则「switch the FontFaceSet to loaded」——也就是**失败也会让 `ready` resolve**。因此的G8① 在字体 404 时会通过，组件静默回退到 `serif`，而这正是架构 §4.4 想拦的「看起来对、实际换字体」类失败。改成 `check()` + `status==='loaded'` 双条，并把该场景补成 SIL-05（§7）。

#### G9 引用与声明一致性（A）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g09-refs.ts`，`scanDiskRefs(workDir)` 独立扫三种文件 |
| 输入 | 落盘 HTML/CSS/JS（**B**）、`manifest.assets[]`（**B**）、CDN 登记表（**B**，项目内 `allowlist.json`）；**不读** `injectedResources`（S 类，只作交叉） |
| 判据 | (a) 扫出的 URL 集合与 `injectedResources` 交叉比对（差异只告警，因 (a) 的权威是落盘）；(b) 全部为本地相对路径或已登记 CDN；无 `http://`；无越出项目根的绝对路径（`path.relative` 不以 `..` 开头）；(c) 入口三文件的实际引用集合 ⊆ 被引用组件 `assets[]` 声明集合；(d) **按归属扫组件产物**：`required:true` 资产的逻辑路径必须出现在**该资产所属组件**的 bundle 里（`artifact.componentClosure` 定位；别的组件里的同一字符串不能替它作证）→ `G9/REF-DECLARED-UNUSED`；无法定位所属组件 bundle → `G9/REF-OWNER-UNVERIFIED`（`needs-evidence`，不当 0）；(e) **资产映射与预取双向**：映射键 ⊆ 计划资产、`required` ⊆ 映射（`REF-MAP-UNDECLARED` / `REF-MAP-MISSING`），required 的 URL 必须出现在 `<link rel="preload">` 资源条目里（`REF-PRELOAD-MISSING`） |
| 裁决 | block（F1） |
| 消息样例 | `[G9/REF-UNDECLARED] object=component:hud.status@1.0.0 field=manifest.assets[] current=./assets/font.woff2 limit=declared in assets[] remediation=declare font.woff2 in the component manifest or remove the @font-face rule evidence=out/demo/index.css:12 measuredBy=internal@0.1.0` |
| 用例 | `GT-G09-01` `http://` 外链 / `GT-G09-02` 绝对路径越界 / `GT-G09-03` 未声明引用 / `GT-G09-04` `required` 声明未被引用 / `GT-G9-OWNER-01` required 不在所属组件产物（`tests/unit/gates/g09-artifact-refs.test.ts`）/ `GT-G9-OWNER-02` 只出现在别的组件产物 → 仍阻断（归属）/ `GT-G9-PRELOAD-01` 缺预取条目 / `GT-G9-MAP-01` 映射含未声明键 / `GT-G9-MAP-02` required 不在映射 / `GR-G9-OWNER-03` 所属产物 + 预取 + 映射齐全 / `GR-G9-MAP-03` 非 required 不要求预取 / `GR-G09-01` 本地相对 + 已登记 CDN / `GR-G09-02` `favicon.ico` 不计入（宿主自身请求） |

#### G10 规模与预算（A + M 复判）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g10-scale.ts`（渲前）＋ `gates/src/mid/g10b-recheck.ts`（首帧后复判，仍归 G10） |
| 输入 | `plan`（**B**）、`statfs` 可用空间（**B**）、首帧实测文件大小（**B**） |
| 判据 | ① `durationFrames * width * height <= pixelBudget`（默认 4800×3840×2160）；② `frames * ceil(width*height*4*1.05) <= freeBytes * 0.9`；③ `fps ∈ {24, 30, 60}`（**刻意窄于宿主能力**：宿主收 1–240 的整数或 `30000/1001` 类有理数；本文只承诺这三档，其余走 F3 拒绝，理由是可复现口径要求单一时基）；分辨率必须是「合成自身尺寸」或宿主预设集合 `{1080p, 1440p, 2160p} × {landscape, portrait, square}`（`720p` 在宿主无对应预设，见 development §3.7）；④ 首帧渲出后用实测大小替换单帧上界重判一次，仍超 → block 并 kill（保留已渲帧与日志，退出码 10，§8 A10）；⑤ `plan.reproStrategy !== 'none'` 时磁盘与耗时预算按 **2×** 计（新增字段：写「若本次启用 G22」但 plan 里没有这个开关，判据不可执行） |
| 裁决 | block（超预算）/ warn（`>= 80%` 预算，F4） |
| 消息样例 | `[G10/SCALE-DISK-BUDGET] object=project:demo-open field=workDir current=41.2GB limit=32.0GB free remediation=reduce durationFrames to 3200 or render to a larger volume evidence=statfs:/home (32.0GB) measuredBy=internal@0.1.0` |
| 用例 | `GT-G10-01` 像素超限 / `GT-G10-02` 磁盘不足 / `GT-G10-03` 不支持分辨率 / `GT-G10-04` 首帧后复判超限（实测值远大于上界）/ `GT-G10-05` 2× 预算未计导致中途爆盘（回归）/ `GR-G10-01` 接近上限只告警 |

#### G11 环境（a：B 段 / b：C 段 / c：B 段）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/pre/g11a-env.ts`、`gates/src/probe/g11b-backend.ts`、`gates/src/pre/g11c-argv.ts` |
| 输入 | a：`LOCKED_VERSIONS` 与 lockfile（**B**）、`plan.envRequirement`（**B**）、`plan.renderMode`（**B**）；b：探针回报（**X**）；c：`buildHyperframesArgv` 的输出（**B**） |
| 判据 a | 锁定 Chrome 版本与 lockfile 一致；ffmpeg/ffprobe/HyperFrames 版本同锁；承诺模式下 `workers === 1`（否则要求 `envDrift`）；`renderMode` 与 `plan.components[].modality` 相容（计划层复核，与 G4 同源但独立执行） |
| 判据 b | `chromeVersion == LOCKED.chrome`（**`--candidate-version <v>` 模式下期望值临时替换为 <v>**，否则与 G28 构成循环，见 §8 A5；实现见 `gates/src/probe/g11b-backend.ts`）；`chromeFlagsBackend` **集合恰好等于**按分支算出的期望集（三分支见下）；`captureModeActual === 'screenshot'`〔实测〕（`--experimental-fast-capture=false` 下宿主自报 `captureMode: "screenshot"`；`beginframe` 是**快照路径**的名字，不是承诺模式的值）；`requiresWebGL` 时 WebGL context 真能创建（**`requiresThree` 的工程只认 WebGL2**：锁定的 three 不回落 WebGL1，实测 `--disable-webgl2` 下 `WebGLRenderer` 直接抛 `Error creating WebGL context`；非 3D 工程保持「任一 WebGL 上下文」口径，见 development §5.1 的 D6）；`browserPathVar` 已记录；`workers` 以宿主元数据的 `workerCount` 为准（不用「我们写进 argv 的值」自证） |

**期望 flag 集的三分支（源码核实）**：`getBrowserGpuArgs('software')` 与 `getBrowserGpuArgs('auto')` 返回**相同的三项** `--use-gl=angle`/`--use-angle=swiftshader`/`--enable-unsafe-swiftshader`；`--disable-gpu-compositing` 只在 `browserGpuMode === 'software' && !softwareWebGpu` 时追加（`dist/chunk-CJZDRHX3.js:2291`）。

| 分支 | 条件 | 期望集 |
|---|---|---|
| S1 强制软件（承诺模式唯一合法分支） | argv 含 `--no-browser-gpu` 且组件不声明 `requiresWebGpu` | 三项 + `--disable-gpu-compositing` |
| S2 auto 回退到软件 | argv 缺 `--no-browser-gpu`（G11c 已阻断，仅在对照运行出现） | **三项，无** `--disable-gpu-compositing` |
| S3 `requiresWebGpu` 为真 | 组件声明 `requiresWebGpu`（schema 层已拒绝，仅用于证明宿主行为） | 三项**加** `WEBGPU_FLAG`、**无** `--disable-gpu-compositing` |

**因此「单一期望集」在 S2/S3 上必然误 block**；`captureMode` 在三分支下都期望 `screenshot`（承诺参数固定走截图路径，实测）；要求 G11b 按 `(argv 含 --no-browser-gpu) × (requiresWebGpu)` 选分支，且 S1 是承诺模式的唯一通过分支。用例：`GR-G11-04`（S1 通过）、`GN-G11-10`（S2 → 期望集不匹配而 block）、`GN-G11-11`（S3 → 命中 `requiresWebGpu` 时 `RefuseError`，不进比对）。

| 项 | 内容 |
|---|---|
| 判据 c | `argv` 含全部 `REQUIRED_FLAGS` 四项；`workers>1` 时 `envDrift===true`；缺项由构造层抛错，**不发命令** |
| 裁决 | block（承诺模式）/ 降级 C3（`envDrift`）/ `RefuseError`（WebGL 创建失败，F3） |
| 消息样例 | `[G11/ENV-FLAG-MISMATCH] object=env:chrome@<observed-version> field=chromeFlagsBackend current=["--use-gl=angle","--disable-gpu-compositing"] limit=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--disable-gpu-compositing"] remediation=set PRODUCER_BROWSER_GPU_MODE=software via --no-browser-gpu and keep all four flags evidence=out/render-env.json#/chromeFlagsBackend measuredBy=chrome@<observed-version>` |
| 用例 | `GT-G11-01` Chrome 版本不符 / `GT-G11-02` `workers>1` 无 drift / `GT-G11-03` `renderMode` 冲突 / `GT-G11-04` flag 集合少一项 / `GT-G11-05` 多 worker 带 drift → 落 C3 / `GT-G11-06` captureMode 回退 / `GT-G11-07` WebGL 创建失败（F3）/ `GT-G11-08` 缺 `--no-browser-gpu` / `GT-G11-09` 缺 `--strict` / `GT-G11-10` 缺 `--debug`（trace 通道未启用）/ `GN-G11-11` S2 分支（auto 回退）期望集不匹配 → block / `GN-G11-12` S3 分支（`requiresWebGpu`）→ `RefuseError` / `GR-G11-01` 全部匹配 / `GR-G11-02` `hostDerivedFlags` 变化不误伤（架构 §5.4 的「同光栅后端」的反向证明）/ `GR-G11-03` `browserPathVar` 三种优先级各一次 |

#### G12 退出与日志（M）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/mid/g12-exit.ts` |
| 输入 | 退出码/信号（**X**）、完整日志（**X**）、每个匹配模式的正向 fixture（**X** 的准入条件） |
| 判据 | ① `exitCode === 0` 且 `signal === null`；② **元数据优先**（B 类输入，来自 `--debug`的`[INFO] [Render:trace] {json}` 行）：`RenderMetaEvent[].status` 不得出现 `'error'`，`phase` 不得停在 `browser_probe`（卡在探针）；**`forceScreenshot` 不作判据**——实测在承诺参数下它恒为 `true`（它是「已解析为截图路径」的标记，不是失败信号），只作记录；`captureMode` 见 G11b；③ 元数据与 `artifact.hostHtmlDigest` 交叉：`meta.compositionHash` 必须能对应本次编译产物（新增 `META-COMPOSITION-MISMATCH`——这是唯一能证明「宿主真的渲了我们编译的那份 HTML」的证据，完全没有）；④ 文本日志仍作交叉证据，**只保留已证实会出现的 4 条**（`sub_timeline_readiness_timeout`、`No composition found`、`falling back to screenshot`、`Failed to load`），且 `Failed to load` **必须带豁免集**（`favicon.ico`、`/__ready` 探针请求），否则与 G9 `GR-G09-02`/G24 `GR-G24-01`的favicon 豁免冲突；⑤ 白名单两项（`GPU stall due to ReadPixels`、`PCFSoftShadowMap deprecated`，后者由 three 经宿主转发）只告警；⑥ trace 缺失按两分处理：`argv` 不含 `--debug` → 这是构造缺陷，由 G11c 阻断（不在 G12 判）；含 `--debug` 但 trace 行缺失/截断 → `needs-evidence`（见 §7 SIL-06）；trace 在、日志缺失 → 以 trace 为准，不阻断；⑦ 超时只记不重复报（归属 G15） |
| 裁决 | block（F1）/ warn（白名单两模式）/ `needs-evidence`（日志丢失） |
| 消息样例 | `[G12/CAPTURE-FALLBACK] object=media:frames field=renderMeta.captureMode current=beginframe at phase capture_strategy limit=screenshot (REQUIRED_FLAGS --experimental-fast-capture=false) remediation=keep --experimental-fast-capture=false and check the Chrome version lock evidence=out/hyperframes.log#L49 measuredBy=hyperframes@<lockfile>` |
| 用例 | `GT-G12-01` exit 1 / `GT-G12-02` 日志含 readiness timeout / `GT-G12-03` 元数据 `phase` 停在 `browser_probe` / `GT-G12-04` 元数据 `status==='error'` 而 exit 0 / `GN-G12-05` trace 缺失 → `needs-evidence` / `GT-G12-06` `compositionHash` 与产物不符 / `GR-G12-01` 仅 GPU stall 告警 / `GR-G12-02` exit 0 且元数据与日志都干净 / `GR-G12-03` favicon 404的`Failed to load` 被豁免 |

#### G14 帧数、尺寸与幂等（M）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/mid/g14-frames.ts`；重放在 `runtime/src/driver.ts`的`seekReplay`（从 `capture.ts` 移出：`capture.ts` 只依赖 `node:fs`、职责是目录扫描，起不了浏览器。隔离级别改为**独立进程 + 独立 browser 实例**——宿主无 `connect` 能力，架构 §5.4 已证 `browserURL`/`browserWSEndpoint`/`connect` 在 dist 零命中，故「同一实例内 seek」不可达，的写法是空承诺） |
| 输入 | `FrameSet`（**B**）、抽样帧重放 hash（**B**）、`plan.cuts[]`（**B**，决定抽样点） |
| 判据 | ① `count === durationFrames`；② 每帧尺寸 == **`plan.outputWidth/Height`**（拆分字段，见 development §2.3.1：传 `--resolution` 时输出尺寸由 deviceScaleFactor 决定，与合成尺寸不同）；③ 命名 `frame_%06d.png` 连续无缺号（`gaps.length === 0`）；④ **抽样集合固定**：首帧、末帧、每个切点帧、随机 2 帧（随机源 = `plan.seed`，可复现）；每个抽样帧用 `--start/--end`（帧→秒换算，development §3.7）**独立渲一次，同一帧渲两次**，比较 `frameFileSha256` 全等（`drawAt` 幂等）；⑤ 文件 mtime 单调不减，并与宿主元数据的 `framesCompleted` 序列双源交叉（`heartbeatIndex` **在锁定版本的实测里不存在**，不要引用它；`framesCompleted` 单调递增才说明渲染在推进）。`--debug` 未启用 → G11c 已阻断；`--debug` 启用但 trace 行缺失 → `needs-evidence`（区分「通道未启用」与「通道启用但事件缺失」，见 §2）；⑥ 重放请求的帧数超过 `durationFrames` 时 `FRM-RANGE`；⑦ **P1 追加**：`GT-G14-06` 随机 20 个帧号各自独立 seek（nightly，架构 §7.3 的「自动切点未标定」的验收条件；只固定 4~5 个抽样点，窄于上游验收项）；⑧ **DET-007（Phase D；适用范围见下）**：**three 实例**（`modality === 'three'` 或 `capabilities.requiresThree === true`）且 `drawContract.perFrameRender === true` 时，宿主每帧输出的 `__renderSdk:render-count` 必须满足 `renders === draws` 且 `renders >= 活跃帧数`；通道缺失 → `needs-evidence`（不得当 0 判 pass）。**为什么加 three 限定**：DET-007 的失败模式是「three 未每帧显式 `renderer.render`」，只有 three 通道存在这个调用；而 DOM 组件也把 `drawContract.perFrameRender` 设为 true（语义是「宿主每帧调用 drawAt」），照字面按该字段判会让既有 DOM 工程（`SIL-01-a/d`、`E2E-01`）在根本没有 three 调用的情况下被判 `needs-evidence`（实测变红）。收窄只排除不可能发生的失败模式，**three 实例上仍然强制 `renders === draws`**；本条判据是 Phase D 新增，此前不存在，因此不存在「原本能抓、现在放过」的缺口 |
| 裁决 | block（F1） |
| 消息样例 | `[G14/FRM-COUNT] object=media:frames current=213 limit=240 remediation=fix the composition root marker so all frames are captured and re-render evidence=out/demo/frames (213 files) measuredBy=internal@0.1.0` |
| 用例 | `GT-G14-01` 帧数少（`fx-no-root`，**仅 `--force G6` 路径可达**，见 SIL-02）/ `GT-G14-02` 输出尺寸与 `outputWidth/Height` 不符 / `GT-G14-03` 缺号 / `GT-G14-04` 非幂等（专造跨帧累加状态的组件）/ `GT-G14-05` 抽样集合漏末帧（回归：证明集合是固定的）/ `GT-G14-06` 随机 20 帧独立 seek（nightly）/ `GR-G14-01` 240 帧全合法 / `GR-G14-02` `--resolution` 生效时输出尺寸 == 预设尺寸且合成尺寸不变 / `GT-G14-07` `renders != draws` → `DET-007-PER-FRAME-RENDER` block / `GR-G14-07` 每帧各渲染一次不报 / `GN-G14-07` 无观测通道 → `needs-evidence` / `GR-G14-08` `perFrameRender=false` 的实例不参与 |

**帧数少为何归 G14 而不是 G6**：G6 判「标记在不在」，G14 判「产出够不够」。两者独立性来源不同（落盘 HTML vs 输出文件计数），构成架构 §4.4 的「缺结构标记 → 静默少帧」那一类的主拦 + 兜底。

#### G15 超时与静默失败（M）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/mid/g15-stall.ts`；`timingObserved` **由 L4 重新 stat**（不读 `timingReported`） |
| 输入 | `timingObserved`（**B**）、文件系统粒度实测（**B**）、`plan.durationFrames`（**B**） |
| 判据 | ① `granularityNs < 1000000`（1ms）；否则 `needs-evidence` 并登记（架构 §7.3 盲区）；② `maxGapMs <= stallGapMs`（默认 45000）；③ `totalMs <= totalTimeoutMs`（默认 `frames * 1000 / fps * 3 + 60000`）；④ 超时即 kill（由 `watchdog` 执行，G15 只判结果） |
| 裁决 | block（F1）；① 为 `needs-evidence` |
| 消息样例 | `[G15/STALL-GAP] object=media:frames field=mtime-interval current=45012ms at frame 12 limit=45000ms remediation=add data-no-timeline to the composition root or register window.__timelines keyed by composition id evidence=out/demo/frames/frame_000012.png (mtime delta) measuredBy=internal@0.1.0` |
| 用例 | `GT-G15-01` stall 间隔（卡顿夹具 `tests/fixtures/components/shots/stallframe`）/ `GT-G15-02` 总时长超限 / `GN-G15-03` 粗粒度 mtime → `needs-evidence` / `GR-G15-01` 正常间隔 / `GR-G15-02` `timingReported` 造假但 `timingObserved` 正常 → 不误伤（证明不读自报） |

#### G17 完整性（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g17-int.ts` |
| 输入 | `ffprobe -show_streams -show_format -of json` 输出（**X**，带工具版本标识）、`plan.encodeSpec`（**B**） |
| 判据 | 八项逐一相等：时长（`duration` 与 `durationFrames/fps` 误差 <= 1/2 帧）、分辨率、**fps（按有理数解析 `avgFrameRate`，如 `30000/1001` → 29.97；与 `plan.fps` 偏差 > 0.01 → block；不可解析 → `needs-evidence`）**、帧数（`nb_frames`）、流数量（`encodeSpec.streamLayout` 决定 1 或 2）、codec（**映射表只认 h264/hevc；`encodeSpec.codec` 写其它值 → `INT-SPEC-UNSUPPORTED`，不再报误导的 `INT-CODEC`**）、`pix_fmt`、色彩三元组（`color_primaries/color_transfer/color_space` 对应 `colorPrimaries/colorTransfer/colorMatrix`） |
| 裁决 | block（F1） |
| 消息样例 | `[G17/INT-COLOR-SPACE] object=media:out/demo.mp4 field=streams[0].color_space current=bt470bg limit=bt709 per encodeSpec.colorMatrix remediation=add -colorspace bt709 to the ffmpeg encode step evidence=out/probe.json#/streams/0 measuredBy=ffprobe@<lockfile>` |
| 用例 | `GT-G17-01` 时长不符 / `GT-G17-02` 分辨率不符 / `GT-G17-03` fps 不符 / `GT-G17-04` 帧数不符 / `GT-G17-05` 流数量不符 / `GT-G17-06` codec 不符 / `GT-G17-07` `pix_fmt` 不符 / `GT-G17-08` 色彩不符 / `GT-G17-09` `encodeSpec` 缺失 / `GR-G17-01` 八项全等 |

#### G18 死帧与黑场（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g18-black.ts`，数据来自 `validator`的`VAL-DFR-001/002`、`VAL-BLK-001/002` 观测值 |
| 输入 | 帧原始像素（**B**）、`acceptance.maxStillFrames`（**D**）、`expectedBlack[]` 与 `reason`（**D**）、`plan.frameAttribution`（**B** 重算） |
| 判据 | ① 连续相同帧（**`framePixelSha256` 相等**；文件字节与解码像素不可互替，见 development §2.3.3）长度 `<=` 该区间的死帧上限：区间内**全部**活跃组件都已声明 `maxStillFrames` 时取最小值；否则取 `max(项目 maxStillFramesDefault, 已声明值的最小值)`（落地 §8 A4：「一律取最小值 + 项目默认 0」会误伤合法静态 HUD，团队会整体调大阈值使 G18 退化；区间无活跃组件时同样走该式）；② 连续平均亮度 `< 8/255` 的帧长度 `<=` 黑场上限（默认 1 帧）；③ 纯黑区间若被 `expectedBlack[]` 覆盖**且带非空 `reason`** → 豁免；④ 未声明纯黑直接 block（「稳定地黑」的唯一硬拦截，架构 §4.4 的「后段全黑仍正常退出」那一类） |
| 裁决 | block（超声明：`G18/DFR-EXCEEDED`、`G18/BLK-UNDECLARED`）/ warn（到达 80% 阈值：`G18/DFR-NEAR-LIMIT`、`G18/BLK-NEAR-LIMIT`，两条已在 warn 封闭白名单里登记理由） |
| 消息样例 | `[G18/BLK-UNDECLARED] object=frame-range:frames 120-239 field=acceptance.expectedBlack current=120 consecutive black frames (luma 0) limit=1 unless declared remediation=declare frames 120-239 in expectedBlack with a reason, or fix the clip/animation that hides the content evidence=validate-scan.ndjson#L120 measuredBy=internal@0.1.0` |
| 用例 | `GT-G18-01` 后段 120 帧纯黑（`fx-silent-black`）/ `GT-G18-02` 死帧超声明 / `GT-G18-03` 已声明黑场通过 / `GT-G18-04` `expectedBlack` 无 `reason` 不豁免 / `GT-G18-05` 区间无活跃组件 → 用项目默认 / `GR-G18-01` 合法静态 HUD（`maxStillFrames 大`）/ `GR-G18-02` 两帧黑场转场并声明 |

#### G19 切点（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g19-cut.ts`；帧差在 `validator/src/rules/cut.ts` 单遍产出 |
| 输入 | 相邻帧差序列 `d(i)`（**B**，由原始像素算）、`plan.cuts[]`（**B**）、`thresholds.cutToleranceFrames` 与 `cutThreshold`（**D**） |
| 判据 | ① `d(i) = mean(abs(p_i - p_{i-1})) / 255`（逐通道、同位置）；② 候选切点：`d(i) >= 0.15` 且为 `[i-3, i+3]` 窗口局部极大；③ `kind:'dissolve'` 记为起止两点，允许两点之间连续 `d > 0.02`，且（落地 §8 A12）：两点间距 `<= dissolveMaxFrames`（默认 24，见 development §2.6）；**dissolve 必须在观测上成立**：起点须在 `cutToleranceFrames` 容差内被观测到，且起点之后的区间内至少一帧 `d > DISSOLVE_BAND_THRESHOLD`，否则 `CUT-DISSOLVE-MISSING` block（只判声明侧会放过「声明了 dissolve 但整段从未发生」）；hard 切点落在 dissolve 区间内记 `CUT-KIND-MISMATCH`（warn，不判缺失）；相邻 dissolve 以 `d` 的局部极小点分段；④ 与 `cuts[]` 双向比对：缺失（`VAL-CUT-001`）、多余（`002`）、错位超容差（`003`）；⑤ `thresholds` 覆盖时用项目值并写进 fingerprint |
| 裁决 | block（错位 > 容差、缺失、多余）/ warn（容差内错位） |
| 消息样例 | `[G19/CUT-MISSING] object=component:shot.open@1.0.0 field=manifest.timing.cutPointsDeclared current=observed cuts [96,150] limit=declared [96] remediation=declare the cut at frame 150 in timing.cutPointsDeclared or remove it from the edit evidence=validate-scan.ndjson#L150 measuredBy=internal@0.1.0` |
| 用例 | `GT-G19-01` 缺失切点 / `GT-G19-02` 多余切点 / `GT-G19-03` 错位超容差 / `GT-G19-04` dissolve 两点 / `GT-G19-05` 容差内错位只告警 / `GT-G19-06` 阈值覆盖生效并进 fingerprint / `GR-G19-01` 三个硬切点全对 |

#### G20 主题色（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g20-color.ts`；期望值由 `recomputeTheme(theme, overrides)` 独立算出，不读 `artifact.themeResolved` |
| 输入 | 帧像素（**B**）、`acceptance.colorDeviation.sampleRegions[]`（**D**）、每个区域的 `expect.kind`（**D**）、主题包与 overrides（**B**） |
| 判据 | **帧采样策略（定义「95% 占比」的分母）**：区域按**该组件区间内的每一帧**逐帧判定（`sampleRegions[].frames` 默认 `'all'`），单帧内按像素算比例，**取最差帧**作该区域结论；任一无过即 block。理由：若按整段聚合，SIL-01 的「120 帧全黑」会被平均成 50%，是否 block 取决于区间长度，用例不可复现。**单遍扫描**：区域统计由同一次 `scanSequence` 产出（`ctx.regionStats`），G20 复用该结果，不得二次解码 PNG（不得二次解码）。<br>`solid(token)`：该帧区域内与期望色距离 `<= maxDelta` 的像素占比 `>= 95%`；`ramp(a,b)`：每像素到 A→B 线性插值色带距离 `<= maxDelta`；`palette(tokens)`：落在任一套容差球内，集合外占比 `<= maxOutOfPalette`（默认 0.02）；`effect`：区域非空且非纯黑；`notJudged(reason)`：不判，但必须写 `reason` 并进 fingerprint。**至少一个可判区**：声明了采样区但一个都没被实际判定（全部 `notJudged`）→ `G20/COL-NO-JUDGEABLE` 阻断——判据没有输入时不得以「判了 0 个区」通过；组件完全不声明采样区不走这条。度量默认 `space='srgb'`、`metric='maxChannelDelta'`（0–255 整数，见 development §2.6）〔建议默认〕 |
| 裁决 | block；**实现范围（统一口径）**：`solid`/`effect`/`notJudged` 已实现，`ramp`/`palette` 判据已定但**未实现** → `needs-threshold`（自相矛盾：development §2.4 说「只有 solid」，本卡说「solid/effect/notJudged」，却又给 ramp/palette 写了「必须 block」的用例）；区域缺 `expect` → block（`COL-NOTJUDGED-MISSING`） |
| 消息样例 | `[G20/COL-SOLID] object=component:shot.title-push@1.2.0 field=acceptance.colorDeviation.sampleRegions[0].expect current=mean maxChannelDelta 41 over 61% of pixels limit=maxDelta 6 over <= 5% of pixels remediation=use ctx.style('color.surface') instead of a literal background color evidence=frame 0 region (120,80,640,200) measuredBy=internal@0.1.0` |
| 用例 | `GT-G20-01` solid 偏色（取最差帧）/ `GN-G20-02` ramp 越界 → `needs-threshold`（未实现；写成 `GT-` 必失败） / `GN-G20-03` palette 占比超限 → `needs-threshold` / `GT-G20-08` 区域内只有 1 帧越界也必须 block（证明取最差帧而非平均）/ `GT-G20-04` effect 区纯黑 / `GT-G20-05` 区域无 `expect` / `GN-G20-06` `kind` 未实现 → `needs-threshold` / `GT-G20-07` `notJudged` 缺 `reason` / `GT-G20-JUDGE-01` 全部区域 `notJudged` → `COL-NO-JUDGEABLE` / `GR-G20-JUDGE-02` 一个可判区 + 一个不判区 → 通过且理由进留痕 / `GR-G20-01` 三区全对 / `GR-G20-02` `notJudged` 必须**与至少一个可判区同时存在**才通过，理由进留痕 |

#### G21 音频（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g21-audio.ts`；测量在 `postprocess/src/measure.ts`（对最终 mux 文件解码） |
| 输入 | 解码复测（**X**：LUFS、TP、静音段、采样率、声道、时长）、`thresholds.lufs/truePeakDbtp`（**D**，可来自项目或组件） |
| 判据 | ① `abs(lufs - target) <= lufsTolerance`（默认 1.0 LU）；② `truePeakDbtp <= tpLimit`；③ 有声区域（有音轨且非声明静音段）不得出现 `>= 0.5s` 静音；④ 采样率/声道/时长与**音频声明（`AudioTrack.sampleRate/channels/durationSeconds`）**一致（`encodeSpec` 里没有这两个字段）；采样率未声明时按下限 48000 判；⑤ 目标缺值 → `needs-threshold`（**永不给 pass**，[gates](gates.md) §5 G21）；⑥ 几乎全静音（`silenceRatio > 0.99`）→ `block`（`AUD-SILENCE-INPUT`，卡上只允许 block / needs-threshold，由 warn 改回） |
| 裁决 | block / `needs-threshold` |
| 消息样例 | `[G21/AUD-THRESHOLD-MISSING] object=project:demo-open field=thresholds.lufs current=<missing> limit=explicit -16 LUFS from requirements ruling remediation=set thresholds.lufs and thresholds.truePeakDbtp, or accept status unverified evidence=out/audio-measure.json measuredBy=ffmpeg@<lockfile>` |
| 用例 | `GT-G21-01` LUFS 偏离 / `GT-G21-02` TP 超限 / `GT-G21-03` 有声区静音 / `GT-G21-04` 无阈值 → `needs-threshold` / `GT-G21-05` 采样率不符 / `GR-G21-01` 目标内 / `GR-G21-02` 声明静音段不误伤 |

#### G22 复渲一致（P）——**已退役，判据与代码保留**

> 退役原因：逐位复现不再是交付判据（用户裁决）。`g22-repro.ts` 保留为退役能力，未注册进任何段；`analyzeFingerprints` 仍供 future 使用。以下判据文本只作历史与复用参考。

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g22-repro.ts`；重渲由 `sdk/render.ts` 起**新 browser 实例**第二次渲染（不是同实例、不是新 node 进程，[gates](gates.md) §5 G22 明令） |
| 输入 | 两份 `RenderFingerprint`（**S**，逐字段比较）、两份逐帧 SHA-256 序列（**B**） |
| 判据 | ① `compareFingerprints(a,b) === 'C1'`（development §2.7）；② `frameFileSha256` 逐帧全等（**文件字节**，不是像素 hash——H2 承诺的是无损 PNG 逐位），帧数相等；新增 `REP-FILE-NONDETERMINISM`：若像素全等而文件字节不等，这是 H2 被破坏的**独立故障**，必须单列阻断，不得落进 C3 统计；③ 条件不满足 C1 → **禁止下结论**，只作 C3 差异统计（差异帧数、差异像素、差异通道字节、最大通道差）；④ baseline 路径：`baseline.fingerprint` 必须过同一 `compareFingerprints` 检查，否则 `REP-BASELINE-INVALID`；⑤ 首次出片的第二份由自比对产生（架构裁决，不采用「首片自动登记 baseline」） |
| 裁决 | block（C1 内不一致）/ C3 标注 + `unverified`（条件不同）/ block（baseline 条件不符） |
| 消息样例 | `[G22/REP-FRAME-DIFF] object=frame-range:frames 200-239 field=frames[200].sha256 current=3a91… limit=3a91…(baseline run) remediation=remove cross-frame mutable state from drawAt or seed it from frameIndex evidence=out/run-b/frames/frame_000200.png measuredBy=internal@0.1.0` |
| 用例 | `GT-G22-01` 单帧不同（注入跨帧累加）/ `GN-G22-02` 条件不同（workers 2 vs 1）→ C3 / `GT-G22-03` baseline 条件不符 / `GT-G22-04` 帧数不等 / `GR-G22-01` 自比对全等 / `GR-G22-02` `hostDerivedFlags` 不同但 C1 成立（证明不误伤） |

#### G23 归因（P）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g23-attr.ts`；归因表从 `plan.components[]` 重算（复用 G4的`recomputeAttribution`，但独立调用） |
| 输入 | `ValidationReport.rules[]`（**S**）、重算的归因表（**B**）、`manifest.acceptance`（**D**） |
| 判据 | ① 每个 `fail/error` 规则都有 `objectRef{kind,id,frameRange}`；② 画面类失败必须带 `frameRange`；③ 无法归因 → 标 `project-level` 并附编排空隙说明（`VAL-ATT-001`）；④ 归因区间与重算表**逐段深比**（`{start,end,active[]}` 与重算一致）或 `objectRef` 指向的组件不在该帧区间活跃 → `ATTR-OVERLAP`（只比段数会放过「段数对、边界全错」与「指到空气」两种）；`objectRef.kind==='project'` 一律 block（比卡上更严，fail-closed）；⑤ **归因缺失本身是失败**（架构 §4.5） |
| 裁决 | block（产物不合格）/ block（归因缺失） |
| 消息样例 | `[G23/ATTR-MISSING] object=frame-range:frames 88-92 field=report.rules[3].objectRef current=<project-level, no active component> limit=component id and version from frameAttribution remediation=declare a component covering frames 88-92, or extend the neighbouring shot range evidence=out/validation-report.json#/rules/3 measuredBy=internal@0.1.0` |
| 用例 | `GT-G23-01` 失败无归因 / `GT-G23-02` 归因区间矛盾 / `GT-G23-03` 嵌套时归到最内层 / `GR-G23-01` 三条失败各自归因正确 |

#### G24 运行期请求白名单（M/P）——**已退役，代码保留**

> 退役原因：客户端本就可加载任意外网素材，该检查不再是交付判据。`g24-requests.ts` 与 `runtime/src/requests.ts` 保留为退役能力，不再注册进任何段；`--access-log` / `--strict-isolation` 入口保留，但不参与交付裁决。以下判据文本只作历史参考。

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/post/g24-requests.ts`；采集在 `runtime/src/requests.ts` |
| 输入 | 服务器访问日志（**X**，权威来源）、页面侧 `PerformanceObserver` 记录（**X**，第二来源，只作交叉）、`manifest.assets[]` 与被引用组件集合（**B**） |
| 判据 | 实际请求集合 ⊆ （被引用组件声明的资产 ∪ `components/shared/` 声明 ∪ 宿主自身白名单 `index.html/CSS/JS/favicon`）；两个来源不一致时以服务器日志为准并记 `REQ-SOURCE-DIVERGE`（warn）；外网请求（非 `127.0.0.1`/`localhost`）单独报 `REQ-EXTERNAL` |
| 裁决 | **默认 warn**（现状）；当 `plan.gates` 含 G24 且项目声明「严格隔离」时 **block**（按需加载层三的 v1 目标，见 development §3.3） |
| 消息样例 | `[G24/REQ-UNDECLARED] object=component:hud.status@1.0.0 field=manifest.assets[] current=GET /assets/extra-frame.png 4 times limit=declared asset set remediation=declare extra-frame.png in assets[] or remove the runtime fetch evidence=out/access.log#L88 measuredBy=node@<lockfile>` |
| 用例 | `GT-G24-01` 未声明本地请求 / `GT-G24-02` 外网请求 / `GT-G24-03` `shared/` 共享代码被引用（合法）/ `GT-G24-04` 两来源分歧 / `GR-G24-01` `favicon.ico` 不计 / `GR-G24-02` 严格模式开关生效 |

#### G25 组件入库（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g25-publish.ts` |
| 输入 | `manifest.json`（**B**）、contract test 报告（**X**，`--contract-tests`，缺省 `components/registry/contract-tests.json`，**每个被审计组件都要有**）、`components/registry/index.json`（**B**）、相对**本地 main 的 HEAD** 的源码 diff 清单（**X**） |
| 判据 | ① manifest 全字段合法；② **每个字段至少有一个消费方**（门禁/校验器/fingerprint 三类，按 development §2.4.1/§2.4.2 的表机械核对，消费者清单是常量表不是人工判断）；③ `acceptance` 可被同一 Validator 消费（用 `validateOutput` 的规则集合做可行性检查）；④ 跨 ≥2 主题 × ≥2 题材的 contract test 通过（**每个被审计组件都要有报告**，`--contract-tests`，缺省 `components/registry/contract-tests.json`）；⑤ 索引项 == manifest 摘要；⑥ 「为适配新题材改框架源码次数」= 触及**框架源码根**的 diff 文件数 `=== 0`（框架源码根 = `packages/**`：引擎内核包在 `packages/engine/<pkg>/`、SDK 在 `packages/sdk/{api,cli}/`；组件库 `components/**` 与脚本 `src/tooling/**` 不计入——把它们也算进去等于把判据从「改了多少框架源码」换成「改了多少文件」）。**取法**：基准取**本地 main 分支的 HEAD**——main 只在验收合并时前进，语义上就是「上一个已验收状态」；统计 `git diff --name-only <main HEAD>` 并上 `git ls-files --others --exclude-standard`（忽略 `.gitignore` 命中路径）中触及框架源码根 `packages/**` 的文件数，必须为 0。目标前缀只有一个：**历史说明（这些路径现已不存在）**——M1 期间引擎与 SDK 曾分处 `src/engine/**`、`src/sdk/**`，判据当时必须双写前缀才不至于搬完静默变绿；引擎与 SDK 搬回同一根后收敛为 `packages/**`，不再保留过渡前缀——多认一个前缀就是放宽判据。判据语义未变（仍是「改框架源码的 diff 文件数为 0」）。**不再有版本基线标签**：开发阶段「每次提交一个标签」的机制已按用户要求移除（标签已全部删除，仓库无远端、提交历史未动）；标签只在真正发布时出现，且不参与任何门禁判据。**fail-closed 与不空转**：main 不可用（非 git 仓库 / 没有 main 分支）→ `G25/PUB-BASELINE-UNAVAILABLE` needs-evidence，不得把「算不出来」读成「0 个改动」；分支上**已提交**的改动同样计入（基准是 main 而不是 HEAD），所以「提交一次就消音」的空转不再存在；反过来，在 main 上运行且工作树干净时 diff 为 0、G25⑥ 合法通过——那正是「相对上一个已验收状态什么都没改」的正确结论。**已知边界（fail-closed 方向）**：若本地分支**落后**于 main，且 main 上又有触及 `packages/**` 的提交，`git diff main` 会把这些**已合并进 main 的改动反向算成本分支的改动**，G25⑥ 会误阻断——方向是收紧而不是放行（先 `git merge main` 同步，或在该提交上重跑审计即可恢复）；不为此引入额外状态 |
| 判据（续） | ⑧ **资产引用的静态可枚举性**：组件源码里 `*.asset(<arg>)` 的参数必须是字符串字面量，或同一文件里字面量集合（`string[]` / `{k: string}`）的成员访问；拼接、模板串插值、裸变量 → `G25/PUB-ASSET-REF-DYNAMIC` 阻断（运行期拼路径让「声明的资产」与「实际取用的资产」无法对应，required 语义与预取同时失效）。判据实现在 `compiler/src/lint-asset-refs.ts`，G25 只负责把命中转成裁决 |
| 裁决 | block（F1） |
| 消息样例 | `[G25/PUB-CONSUMER] object=component:shot.stat-panel@2.0.0 field=manifest.vignetteStrength current=<no consumer> limit=each field consumed by a gate, the validator, or the fingerprint remediation=remove the field or add it to a gate criterion with a test id evidence=components/shots/open/manifest.json#/vignetteStrength measuredBy=internal@0.1.0` |
| 用例 | `GT-G25-01` 字段无消费方 / `GT-G25-02` index 与 manifest 不同步 / `GT-G25-03` 缺 `acceptance` / `GT-G25-04` 只在一个主题下通过 / `GT-G25-05` 改了框架源码 / `GT-G25-06` 目录名与 id 不符 / `GT-G25-07` 组件 bundle 内联了宿主类依赖（`three`/`pixi.js`/`gsap`，新增：不标 `external` 时 esbuild 会把它们打进组件包，而组件包是分发物，撞「依赖只作本机工具」的裁决） / `GT-G25-08` 缺 main 基准导致 diff 不可算 → `needs-evidence` / `GR-G25-01` 合法组件入库 / `GR-G25-02` 身份类字段（`modality` 等）被判有消费方 / `GT-G25-DIFF-04` 分支上已提交的改动仍计入（基准是 main，不是 HEAD，提交一次不会消音） / `GR-G25-DIFF-04` 分支只改组件时触及 `packages/**` 为 0 / `GT-G25-DIFF-05` 判据只认 `packages/**` 一个根（历史旧前缀 `src/engine/**`、`src/sdk/**` 现已不存在；`components/**`、`src/tooling/**` 也都不计入，`tests/unit/sdk/git-baseline.test.ts`） / `GT-G25-ASSETREF-01` 拼接路径 / `GT-G25-ASSETREF-02` 模板串插值 / `GT-G25-ASSETREF-03` 裸变量 / `GR-G25-ASSETREF-04` 字面量与字面量集合成员访问放行（`tests/unit/gates/g25-asset-ref-literal.test.ts`） |

#### G26 许可准入（PUB）——**已退役，编号保留、无实现文件**

> 退役原因：资产不需要许可信息（用户裁决）。原计划文件 `gates/src/publish/g26-license.ts` **从未落地**；许可字段改由 `components/registry/index.json`的`licenseSummary.sources/kinds/redistributable` 消费。以下判据文本只作历史参考。

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g26-license.ts` |
| 输入 | `LicenseManifest`（**B**）、资产声明（**B**）、发布包文件清单（**B**） |
| 判据 | ① 每个资产有 `source` + 许可标识（`spdx` 或 `custom`）+ `redistributable`；② 整体清单可生成（`buildLicenseManifest` 不抛）；③ `redistributable:false` 的资产**不得**出现在发布包（用发布包文件清单比对）；④ 组件级许可同判；⑤ `source` 非空且可解析（URL 或具名作者） |
| 裁决 | block（F1）。**「许可可接受性」不判**——那是需求 §9 的「许可策略」待裁决项（D4），本文只判字段齐全与可分发标志 |
| 消息样例 | `[G26/PUB-LICENSE-DISTRIBUTABLE] object=asset:assets/font-display.woff2 field=releaseManifest.files[] current=present in release bundle limit=absent when license.redistributable=false remediation=remove the asset from the release bundle or replace it with a redistributable font evidence=out/release/assets/font-display.woff2 measuredBy=internal@0.1.0`<br>（`current`/`limit` 必须表达**文件是否在包里**，不能表达许可标志的值；否则会出现「`current` 满足 `limit` 仍判阻断」，消息本身无法定位） |
| 用例 | `GT-G26-01` `source` 缺失 / `GT-G26-02` 不可分发资产进包 / `GT-G26-03` 清单生成失败 / `GT-G26-04` `source` 为「自有」无出处 / `GR-G26-01` 两处清单一致 / `GR-G26-02` SPDX 与 custom 混排 |

#### G27 依赖与版本（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g27-deps.ts` |
| 输入 | `package-lock.json` diff（**X**）、回归报告（**X**：240 帧顺序复渲 + 独立 seek + 规格核验 + Validator 全套）、新增依赖记录（**X**） |
| 判据 | ① lockfile 有变更时必须附回归报告且报告 `status==='pass'`；② 报告含四项（缺一项即失败）；③ 新增依赖记录了包名/版本/许可字符串；④ 宿主类依赖（hyperframes/three/pixi/gsap）版本变更时，回归报告必须含 3D 与 Pixi 两条链路（若项目含对应模态） |
| 裁决 | block（F1） |
| 消息样例 | `[G27/PUB-REGRESSION-MISSING] object=component:package-lock.json field=packages.hyperframes.version current=<旧锁定值> -> <新锁定值> limit=regression report attached remediation=attach regression-report.json covering sequential re-render, seek, spec check and validator suite evidence=package-lock.json#/packages/node_modules/hyperframes measuredBy=npm@<lockfile>` |
| 用例 | `GT-G27-01` 有 diff 无报告 / `GT-G27-02` 报告缺 seek 项 / `GT-G27-03` 新依赖无许可字符串 / `GR-G27-01` 无 diff（不动则免检）/ `GR-G27-02` 报告四类齐全 |

#### G28 Chrome 升级回归（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g28-chrome.ts` |
| 输入 | 候选版本上的探针回报（**X**）、候选版本回归报告（**X**）、当前锁定值（**B**） |
| 判据 | **触发条件是「修改锁定版本」这件事，不是每次渲染**。① 候选版本上 G11b 的**全部子判据**通过——用 `--candidate-version <v>` 模式把「期望值」临时改为候选值（否则「G11b 要求 `chromeVersion==` 锁定值」与「在候选版本上跑」构成循环，见 §8 A5）；② 回归报告覆盖四类（顺序复渲 / 独立 seek / 规格 / Validator）；③ 报告明确记录 `webglContextCreated: true`（SwiftShader 弃用风险的唯一硬证据） |
| 裁决 | block（阻断的是「改锁定值」这个动作） |
| 消息样例 | `[G28/ENV-CANDIDATE-PROBE] object=env:chrome@<candidate-version> field=chromeFlagsBackend current=webglContextCreated=false limit=true on the candidate version remediation=do not change LOCKED_VERSIONS.chrome until a candidate passes G11b with a created WebGL context evidence=out/g28/candidate-probe.json measuredBy=chrome@<candidate-version>` |
| 用例 | `GT-G28-01` 候选版本 context 创建失败 / `GT-G28-02` 缺回归报告 / `GT-G28-03` 无候选流程 → `NOT-TRIGGERED`（回归：证明「锁定值未改」不构成循环）/ `GR-G28-01` 候选版本全通过并改锁定值 / `GT-G28-04` 实测版本与候选值不符 / `GT-G28-05` 候选版本跑成 beginframe / `GT-G28-06` 候选探针未跑起来 → `needs-evidence` |
| 实现说明（Phase D） | 报告落在 `out/g28/candidate-probe.json`（`CandidateProbeReport`）；`probeAvailable=false` 时判 `needs-evidence` 而不是「context 创建失败」——探针没跑起来不构成失败证据 |

#### G29 主题不写死审计（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g29-theme-audit.ts`；扫描复用 `compiler/src/lint-theme.ts`，但**库尺度**跑全部组件 |
| 输入 | 全部组件源码与 CSS（**B**）、`ctx.raw` 运行期计数（**X**）、`themeOverrides` 与数量（**D**） |
| 判据 | ① 全库 `LINT-THEME-001..007` 未登记命中 `=== 0`（**证据路径是仓库相对真实路径 `components/<group>/<name>/src/...`**，非目录名拼出的伪路径）。其中 **`LINT-THEME-007`（直接构造三维材质）**：材质构造（`new *Material(...)`）与外观属性赋值里出现数值或十六进制色值即命中；只判封闭白名单里的外观参数（颜色、自发光、强度、粗糙度、金属度、不透明度、透射），`ShaderMaterial`/`RawShaderMaterial` 整段豁免（着色器源码必然是数值），几何尺寸与 uniform 初值不判；扫描覆盖跨行构造，**扫不到 vendor**（只扫组件源码）；② `ctx.raw` 调用次数 `=== 0`，非 0 时每个调用点必须有三要素 waiver（登记主体/审批方/到期版本，且主体 ≠ 审批方；**登记文件为 `components/registry/lint-waivers.json`，或 `--lint-waivers`/`--waivers` 传入**，按 `file:line` 命中，`file:line` 由组件 inline sourcemap 从运行期栈帧映射）；③ `themeOverrides` **只记录**比值与 `themeOverridesDigest`，**不设阈值、不阻断**（override 没有安全基准，理由见 development §3.4）；④ 每个 override 必须带 `reason`（见本文件 §5 的 G31 卡） |
| 裁决 | block（①②）/ 记录（③④） |
| 消息样例 | `[G29/PUB-THEME-RAW-CALLS] object=component:effect.glitch@1.4.0 field=src/index.ts:22 ctx.raw current=2 calls limit=0 or 3-element waiver remediation=replace ctx.raw with ctx.fill('color.accent') or register a waiver approved by the theme maintainer evidence=tests/fixtures/components/effects/rawprobe/src/index.ts:10 measuredBy=internal@0.1.0` |
| 用例 | `GT-G29-01` 库内字面色值 / `GT-G29-02` `ctx.raw` 无 waiver / `GT-G29-03` waiver 过期 / `GT-G29-04` override 无 `reason` / `GT-G29-3D-01` 单行裸色构造材质 / `GT-G29-3D-02` 跨行构造的外观数值 / `GT-G29-3D-05` 门禁层面记成 `G29/PUB-THEME-LITERAL` / `GR-G29-3D-03` 着色器数值不误伤 / `GR-G29-3D-04` 受控入口 `material(token)` 不误伤 / `GR-G29-01` 全库干净 / `GR-G29-02` 合规三项 waiver |

#### G30 契约破坏（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g30-version.ts` |
| 输入 | `manifestVersion/planVersion/sdkVersion`（**B**）、旧产物或旧 plan（**B**）、迁移说明（**X**） |
| 判据 | ① 破坏性变更（删字段/改语义/改枚举取值）必须升主版本；② 提供 `migration.md` 或迁移函数；③ 旧 `planVersion`的plan 必须被拒绝或显式迁移（不得「尽力解析」）；④ schema 与本文 development §2.3/development §2.4 的字段集合一致（`src/tooling/scripts/spec-sync.mjs`） |
| 裁决 | block（F1） |
| 消息样例 | `[G30/DELIVER-VERSION-BREAK] object=project:demo-open field=plan.planVersion current=0.1.0 limit=0.2.0 (breaking: encodeSpec.colorMatrix added) remediation=bump PLAN_VERSION and add migration note, or regenerate the plan with the current compiler evidence=out/plan.json#/planVersion measuredBy=internal@0.1.0` |
| 用例 | `GT-G30-01` 改字段不升版本（含 `GT-G30-01a/b/c` 的删字段/枚举减少/类型变更三支） / `GT-G30-02` 旧 plan 被尽力解析（含 `GT-G30-02b` 无迁移路径的版本） / `GT-G30-03` schema 与文档字段集合漂移（含 `GT-G30-03b/c/d` 版本漂移、文档漂移、文档缺失） / `GR-G30-01` 快照+版本+文档三处一致 |
| 实现说明（Phase E） | ① 判据① 的实现是「冻结快照 vs live schema」：`packages/engine/schema/contracts/{plan,manifest,project}.json` 记录字段集合/枚举取值/字段类型，live 侧从 zod 现推；删字段、枚举取值变少、类型变化都判破坏性。② 判据② 走 `schema/src/migrations.ts`：`PLAN_MIGRATIONS` 是逐跳登记表（每跳带 `breaking[]` 与 `note`），`CONTRACT_MIGRATION_NOTES` 覆盖 manifest/schema 两条版本线；登记了却没有实现的跳会被 `E_PLAN_MIGRATION_NOT_IMPLEMENTED` 拒绝。③ 判据③ 由 `readPlanStrict` 落实：当前版本原样通过，旧版本直接 `RefuseError('E_PLAN_VERSION_REQUIRES_MIGRATION')`，显式迁移走 `migratePlan`（0.1.0→0.2.0 是一个真实步骤）；交付包的 `render-plan.json` 就是经它读出来的。④ 判据④ 与 `npm run spec:sync` 共用 `gates/src/publish/contract-sync.ts`，避免两份解析各自漂移。另按 development §2.4 的 G30 行校验根 `package.json`的`version === SDK_VERSION`。 |


#### G31 交付一致性与留痕（PUB）

| 项 | 内容 |
|---|---|
| 实现位置 | `gates/src/publish/g31-deliver.ts` |
| 输入 | `RenderFingerprint`的`gatesExecuted[]`、`forcedGates[]`、`waivers[]`、`envDriftAllowed`、`status`（**S**，但逐字段断言的是「与其它产物的一致性」，交叉来源是 `plan.gates`（B）与 `run-manifest`（B）） |
| 判据 | (1) `gatesExecuted ⊇ plan.gates`，**但区分两种缺项**：`skippedByChoice`（入口未声明该段）→ 阻断；`skippedByBlock`（前段已 block 导致该段未执行）→ 只记录、不重复报 `DELIVER-GATE-SKIP`（会把「因为 G6 block 而没渲」误报成「跳门」，且 remediation「run the missing gates」不可执行）；(2) 每个 `forcedGates` 有 `reason` + `operator`；(3) `forcedGates.length > 0` **或** `envDriftAllowed === true` 时 `status !== 'qualified'`（按 §8 A8 扩展）；(4) 每个 waiver 有三要素且未过期；(5) `status==='qualified'` 时不存在 `not-implemented/needs-threshold/needs-evidence` 项：前两者一律阻断，`needs-evidence` 阻断但允许 `--force G31 --reason` 留痕放行；(6) `faultInjectionFlags.length > 0` → **一律拒绝**（不论 force），因为这类 run 为了复现故障故意关掉了 `--strict`/`--no-best-effort`，它的产物不能当交付物；(7) `entry === 'render'`（`gatesExecuted` 不含 P 段）→ 拒绝（§8 A11 的落地形式） |
| 裁决 | block（`needs-evidence` 可 force 留痕） |
| 消息样例 | `[G31/DELIVER-GATE-SKIP] object=project:demo-open field=fingerprint.gatesExecuted current=["G1","G2","G3","G4","G5","G6","G7","G9","G10"] limit=must include G8, G11, G12, G14, G15, G17-G24, G25-G31 per plan.gates remediation=run the missing gates or record them in forcedGates with a reason evidence=out/fingerprint.json#/gatesExecuted measuredBy=internal@0.1.0` |
| 用例 | `GT-G31-01` 跳门（`skippedByChoice`）/ `GT-G31-02` force 无 reason / `GT-G31-03` envDrift 且 qualified / `GT-G31-04` waiver 过期 / `GT-G31-05` qualified 且有 `not-implemented` / `GT-G31-06` qualified 且有 `needs-threshold` / `GT-G31-07` `needs-evidence` 被 force 放行（断言 status 变 unverified）/ `GT-G31-08` **`entry==='render'` 的产物被 publish 拒绝**（新增：与原交付计划的两处引用共用一个不存在的 id `GT-GR-G31-01`，本 id 是它的正名）/ `GT-G31-09` 带 `faultInjectionFlags`的run 被拒绝 / `GR-G31-01` `skippedByBlock` 不报跳门（前段 block 时 G31 仍 pass）/ `GR-G31-02` 合法交付产物全过 |

## 6. X 类与 D 类的夹具要求

```
tests/fixtures/gates/g12/
  must-fail/exit-1.json   # 非 0 退出
  must-pass/ok.json       # 合法退出 + 结构化 meta
# 注意：本文件曾写 must-fail/{exit1.log,...} 与 positive-log.txt / probe.json，
# 这些路径在盘上不存在（当前 g12 只有上面两个文件）。正向基线现以内联常量
# 形式落在 packages/engine/gates/src/mid/g12-exit.ts；`positive-*` 目录约定
# 与 UT-FIX-01/03/04 尚未落地，见 development §5.2 的 E25。
```

| 要求 | 判据 | 用例 |
|---|---|---|
| 每个否定断言都有正向 fixture（**未落地**：当前无 `tests/fixtures/gates/*/positive-*`，也无 `UT-FIX-01`/`assertLiteralProduced`；现状由内联常量与真实样本承担，见 development §5.2 的 E25） | `positive-*.{log,json,txt}` 里的字符串必须能在锁定工具版本的真实输出中找到；测试用 `assertLiteralProduced` 检查 | `UT-FIX-01`（规格项，无测试） |
| **白名单（允许出现）项不要求正向 fixture**（澄清） | 正向 fixture 只约束「否定断言」（判「不得出现」的字符串）。白名单是「出现了也只告警」，若也要求正向捕获，等于把 `three`的console 警告当成必须复现的宿主行为。但白名单项必须钉住**产生方 + 版本**（`PCFSoftShadowMap deprecated` → `three` 经宿主转发），否则无法区分「永不着火的白名单」与「已腐烂的规则」 | `UT-FIX-03`（白名单项必须写 `producedBy`） |
| X 类输入的**缺失/截断**必须有 fixture | 每类 X 输入（宿主日志、元数据流、探针回报、访问日志、ffprobe、mtime）各一个「通道为空/截断/不可解析」的样例，断言对应门禁是 `needs-evidence` 而**不是 pass** | `UT-FIX-04` + §7 SIL-06 |
| 正向 fixture 随工具升级更新 | `G27` 的报告必须含「正向 fixture 已重跑」一项 | `GT-G27-04` |
| D 类必须有豁免通道 fixture | 每类阈值：一个「合法值不误伤」+ 一个「未声明值必失败」 | `GT-G18-03/04`、`GT-G19-05`、`GT-G20-05` |
| fixture 必须真的经过待验行为 | `tests/fixtures/gates/**` 里的项目由 CLI 真跑，不允许 mock 门禁本身（架构 §6.7） | `src/tooling/scripts/gate-selftest.mjs` 强制：跑 `framegantry full`，不直接调门禁函数 |
| **PUB 段例外** | G25/G27/G28 的输入（main 基准 diff、lockfile diff、候选 Chrome 探针）不是 `full` 能产出的；要求它们也走 `full` 等于要求一件造不出来的事 | PUB 段的 `gate-selftest` 走 `framegantry declare` + 注入 PUB 输入（`--inject publish-input.json`），并显式记录「未经过渲染链路」；仍不得直接调门禁函数 |

## 7. 宿主静默失败 → 具体测试（四类宿主失败 + 字体回退 + 观测缺失）

每类给：构造方法、期望矩阵（**含「预期拦不住」的格子**）、执行命令、断言点。

#### SIL-01 exit 0 但后段全黑（`tests/fixtures/faults/fx-silent-black`）

| 项 | 内容 |
|---|---|
| 构造 | 一个 `shot` 组件的 `drawAt` 在 `frameIndex >= 120` 时命中一个布置错误的分支（例如把 `endFrame` 写成排他却当包含用），使 120–239 帧什么都不画 → 纯黑，命令照常 exit 0。**不得用「CSS 显隐动画」构造**：`DET-005` 禁止组件 CSS 里出现 `animation`/非 `none`的`transition`，那样 fixture 会在 A 段就被 DET 扫描或 G7 lint 拦下，根本到不了 P 段，SIL-01 的期望矩阵永远无法观测（架构 §5.2 记录的原案确实是 CSS 动画，但那是**缺陷成因**，不是**可复现的构造**） |
| 期望矩阵 | 必须失败：**G18**（`BLK-UNDECLARED`，未声明黑场）、**G20**（采样区落进黑色区，`solid` 距离远超 `maxDelta`）<br>必须通过：**G14**（帧数 240 够）、**G19**（切点已声明且无额外候选）、**G22**（两次一样地黑，逐帧 hash 全等）、**G12**（exit 0 且日志干净）、**G17**（规格正确） |
| 关键断言 | `G22.status === 'pass'` 且 `G18.status === 'block'` 同时成立——这正是「稳定地黑是合格」的反例，证明 G22 不能替代 G18（架构 §6.5 的正交与有序） |
| 执行 | `node src/tooling/scripts/gate-selftest.mjs --fixture fx-silent-black --expect G18,G20 --expect-pass G14,G19,G22,G12,G17` |
| 用例编号 | `SIL-01-a`（G18 阻断）、`SIL-01-b`（G20 阻断）、`SIL-01-c`（G22 通过）、`SIL-01-d`（G14 通过）、`SIL-01-e`（G19 通过） |
| 残留风险 | 黑场若落在无 `sampleRegions` 的区域，G20 也看不见 → `SIL-01-f` 专测该情形：断言 G18 仍阻断、G20 通过（记录为已知残留，架构 §4.4 末段） |

#### SIL-02 缺组合根标记 → 静默少帧且 exit 0（`fx-no-root`）

| 项 | 内容 |
|---|---|
| 构造 | 去掉 `<main data-composition-id>`（其余结构完好） |
| 期望矩阵 | 必须失败：**G6-a**（`HOST-ROOT-COUNT`）、**G14**（`FRM-COUNT`，因为输出帧数 < `durationFrames`）<br>必须通过：G19（少帧不改变切点数）、G18（少帧未必全黑） |
| 执行 | 路径 1（先拦）：`node src/tooling/scripts/gate-selftest.mjs --fixture fx-no-root --expect G6`，断言 `spawnCalls === 0`（G6-a 在 A 段就阻断，浏览器不起）<br>路径 2（兜底）：`... --fixture fx-no-root --force G6 --expect G14`，断言输出帧数 < `durationFrames` 且 G14 阻断<br>（两条路径分开跑：G6 在 A 段阻断后不会渲染，G14 没有观测对象） |
| 用例编号 | `SIL-02-a`（G6-a 阻断且不起浏览器）、`SIL-02-b`（force 后 G14 帧数不足）、`SIL-02-c`（G18 通过，少帧未必全黑） |

#### SIL-03 缺 `data-no-timeline` → 渲前阻断（`fx-no-notimeline`；45 秒超时在锁定版本上已不可复现）

| 项 | 内容 |
|---|---|
| 构造 | 路径 1：无 GSAP timeline 且不写 `data-no-timeline`（`--inject no-notimeline`）。**实测漂移**：锁定版本的宿主在 dropFlags `--strict/--no-best-effort` 下**不再卡住**——24 帧全部产出、`maxGap=0ms`，G15 因此 pass；现象改由 G18 死帧拦住。3s watchdog 的覆盖改由路径 2 的卡顿夹具承担（见下） |
| 期望矩阵 | `SIL-03-a`：必须失败 **G6-d**（静态阻断，渲前，`spawnCalls===0`）。`SIL-03-b/c`：宿主不再卡住 → **G18 block**（24 帧死帧）+ **G15 pass**。`SIL-03-d/e`（用 `stallframe` 夹具）：夹具组件 `tests/fixtures/components/shots/stallframe` 在第 1 帧做一次纯 CPU 循环（无时钟/随机，避免 G7 `non_deterministic_code`）→ **G15/STALL-GAP block**（watchdog 在 3s 杀掉进程，整次约 4s） |
| 双路径断言 | 路径 1：正常 `full` → G6-d 在 A 段阻断，浏览器不起（`spawnCalls === 0`）；路径 2：`--force G6` 放行后用卡顿夹具 → G15 以 `mtime` 间隔阻断（`killed after stall timeout`），耗时 < 60s。**不能再用「缺 timeline 会等待 45s」作为断言**：该现象在锁定版本上已不可复现 |
| 执行 | `node src/tooling/scripts/gate-selftest.mjs --fixture fx-no-notimeline`（a/b/c/d/e 五格；b/c 不设 `--stall-gap`，d/e 用 3000） |
| 用例编号 | `SIL-03-a`..`SIL-03-e`；e 复用 d 并断言只起一次 browser |

#### SIL-04 lint error 默认不阻断（`fx-lint-error`）

| 项 | 内容 |
|---|---|
| 构造 | `<audio>` 缺 `id`，触发 `missing_media_id`（实测为 1 error 且默认仍渲染） |
| 期望矩阵 | 必须失败：**G7**（`LINT-ERROR`，L4 自跑 lint）、**G6-e**（媒体唯一 id 的**独立结构复扫**，不依赖 lint 实现）<br>必须通过：G18（媒体静音不影响画面）<br>**必须证明不是兜底**：G11c（只保证命令带 `--strict`）在 lint 假阴性时什么都不做 → `SIL-04-c` 用假 lint（stub 返回 0 error）验证 G6-e 仍阻断而 G7 通过 |
| 执行 | `node src/tooling/scripts/gate-selftest.mjs --fixture fx-lint-error --expect G7,G6 --expect-pass G18 --stub-lint-clean` |
| 用例编号 | `SIL-04-a`、`SIL-04-b`、`SIL-04-c`（stub lint 后 G6-e 仍阻断） |

#### SIL-05 字体回退静默（`fx-font-fallback`，**新增，架构 §4.4 四类之外**）

| 项 | 内容 |
|---|---|
| 为什么新增 | 架构 §4.4 的四类都是「输出错了」，没有一类是「输出看着对、但用了错的字体」。字体 404 时 `document.fonts.ready` **仍会 resolve**（CSS Font Loading §1.2：加载失败也把 FontFaceSet 切到 loaded），G8① 因此会放过它，片子静默回退到 `serif`——这正是「外观可复现」最容易翻车的一类 |
| 构造 | `fx-font-fallback`：组件声明 `theme.type.family.display`，主题包指向 `assets/font-display.woff2`，fixture 里删掉该文件（或让 `@font-face` 指向不存在的路径），其余完全合法 |
| 期望矩阵 | 必须失败：**G8**（`FONT-FALLBACK`）<br>**必须通过（本类的价值所在）**：**G22**（两次渲染以相同方式回退，逐帧 hash 全等）、G14、G19、G12（exit 0、元数据干净）<br>**可能通过**：G20（若采样区是纯色背景，回退只改字形不改底色）——这一格显式记录为「预期拦不住」 |
| 关键断言 | `probe.fonts.readyResolved === true` 与 `probe.fonts.families.display.checkOk === false` **同时成立**：前者证明「ready 不足以判就绪」，后者是 G8 的唯一阻断依据；并断言 `G22.status === 'pass'`，证明「可复现」不等于「正确」 |
| 执行 | `node src/tooling/scripts/gate-selftest.mjs --fixture fx-font-fallback --expect G8 --expect-pass G22,G14,G19,G12` |
| 用例编号 | `SIL-05-a`（G8 阻断）/ `SIL-05-b`（G22 通过，证明不能替代 G8）/ `SIL-05-c`（ready 已 resolve，防止实现退回用 ready 判）/ `SIL-05-d`（声明的族全部正常 → 不误伤） |

#### SIL-06 观测缺失静默（`fx-no-observation`，**新增**）

| 项 | 内容 |
|---|---|
| 为什么新增 | 的每道 X 类门禁都只定义「观测到坏东西」怎么裁，**没有定义「观测没来」怎么裁**，而默认值等价于 pass。于是「让宿主少说话」（截断元数据、清空日志、访问日志不可读）就能静默击败 G12/G15/G24，与四类静默失败同族 |
| 构造 | `fx-no-observation`：宿主正常出片（240 帧、exit 0），但 ① 元数据流被截断成一行 `status:start`；② 日志文件为空；③ 访问日志目录不可读 |
| 期望矩阵 | 必须以 **`needs-evidence`** 形式失败（不是 pass）：**G12**、**G24**<br>必须通过：G14（帧数与命名可判）、G17（ffprobe 仍可用）<br>单独一格：**G15** 在元数据缺失但 mtime 可用时**仍应可判**，不得一律降级<br>必须阻断交付：**G31(5)** |
| 关键断言 | `G12.status === 'needs-evidence'` 且 `G12.status !== 'pass'`（这才是本类的唯一目的）；`--force G31 --reason` 后 `status === 'unverified'` 且 `forcedGates` 留痕 |
| 执行 | `node src/tooling/scripts/gate-selftest.mjs --fixture fx-no-observation --expect-status G12=needs-evidence,G24=needs-evidence --expect-pass G14,G17` |
| 用例编号 | `SIL-06-a`（G12 缺元数据）/ `SIL-06-b`（G24 访问日志不可读）/ `SIL-06-c`（G15 元数据缺失但 mtime 可用 → 仍可判）/ `SIL-06-d`（G31 阻断交付） |

**六类 fixture 的分工**：SIL-01..04 是 **Phase A 的第一批验收**（阶段计划归事项目录，本仓只留判据），SIL-05 随 G8 进 Phase A，SIL-06 随 G12/G24 进 Phase A/C——门禁先证明能拦住这些类，才允许写其他门。SIL-05（字体回退）与 SIL-06（观测缺失）是架构 §4.4 四类之外的两类，**登记 [development](development.md) §8 的 A14**，不改架构 §4.4 的划分。

## 8. 门禁自测框架

```
src/tooling/scripts/gate-selftest.mjs
  --fixture <name>            跑 tests/fixtures/faults 或 tests/fixtures/gates 下的项目
  --expect G6,G14             必须 block 的门禁（可逗号分隔）
  --expect-pass G18,G19       必须 pass 的门禁
  --expect-warn G12           必须 warn 的门禁
  --expect-status G12=needs-evidence   必须产生指定非 pass 状态（可重复；新增，SIL-06 需要）
  --force <gateId> --reason <text>     透传给被测 CLI（SIL-02/03 的双路径需要）
  --stall-gap <ms>            覆盖 stall 阈值（仅测试）
  --fake-clock                注入 mtime 时钟（仅 G15 粗粒度场景）
  --stub-lint-clean           把 lint 工具替换为「0 error」（仅 SIL-04-c）
  --expect-absent G22         该门不得产生任何裁决（退役门/阶段跳过用）
  --case <id,...>             只跑指定格（否定路径自测用；未知 id 直接失败，不会静默跑 0 格）
  输出：{ fixture, verdicts: GateVerdict[], ok: boolean, diffs: string[] }
  并发：自测与 tests/gates 的真渲染用例共用一套跨进程渲染池（out/.render-pool，**固定 4 槽位，
        不跟 CPU 数走**）。分工按「是否对时序敏感」而不是按资源分组：
        · 只断言像素/裁决/退出码的用例（phaseC/phaseD 契约矩阵、CLI 退出码、probe）取 1 个槽位并行；
        · 单元数量多的契约矩阵（phaseP5 的 32 次、phaseP5b 的 84 次真渲染）把整组包进**一个开并发的父用例**，
          子用例全部注册后统一等待，走异步版 `pooledSpawn`（同步等槽会卡住事件循环，不能用于并发组）；
          用例名、断言与产物目录不变，只是「谁在等谁」变了；
        · 时序类门（G19 切点、G3b 守卫）与自测矩阵（带 maxDurationMs / --stall-gap 预算）
          取满 4 个槽位「独占」——等价于原来的全局串行，只等干净在跑的渲染，不再让新渲染插进来。
        每次运行独占自己的产物根目录 out/selftest/p<pid>-<ts>/，不再用会被并发撞车的固定目录。
  缓存（可随时删，不影响判据）：测试与门禁进程统一 NODE_COMPILE_CACHE=out/.node-cache（V8 代码缓存）；
        UT-VAL-02 的 240 张 PNG 夹具按「生成器源码摘要 + 张数 + 宽高」内容寻址缓存在
        out/.fixture-cache/png/，命中时逐张比对 sha256，不符即重建。
  实测量级（20 vCPU，暖编译缓存，同一台机器前后各跑一次，用例与断言不变）：
        新增的两组契约矩阵是 test:gates 的成本大头，并发化后
        `phaseP5b`（21 组件 × 2 主题 × 2 题材 = 84 次真渲染）**274.5s → 137.3s**（−50.0%，86/86 通过）、
        `phaseP5`（8 组件 × 2 × 2 = 32 次真渲染）**91.7s → 43.2s**（−52.9%，36/36 通过），两组合计省 ≈ 3.1 分钟；
        这两组的耗时不随「判据」变化，省下来的是同一条判据的墙钟。
        其余量级：`npm test` ≈ 11.5s、`test:e2e` ≈ 20.2s、`test:silent` ≈ 46s（独占不并发，故与串行时持平）。
        整套 `test:gates` 的端到端读数由合并后的唯一一次全量运行复测（分支上不重复跑全量）。
        这些数字只用来判断预算是否够用，不作为任何判据。
  用例数口径：`node --test` 打印的 `tests` 是**运行时**计数，静态 `test(` 声明行数不等于用例数：
        差额来自循环生成的矩阵格（phaseC-contract 3 行声明 → 30 格，phaseD-contract 2 行 → 13 格），
        以及并发化后每组矩阵新增的**父用例**本身（phaseP5 36 例、phaseP5b 86 例，各含 1 个父用例）。
        「用例变多」不代表判据变多：判据仍是同一批矩阵格。
```

| 规则 | 内容 |
|---|---|
| 不允许直接调门禁函数 | 必须走 CLI 全链路，保证「经过待验行为」（架构 §6.7） |
| 期望矩阵是数据 | 每个 fixture 一个 `expectations.json`；新增门禁时同步补格，缺格即失败（`UT-FIX-02`） |
| 只允许两个 stub + 两个通道改写 | `--stub-lint-clean`（证明兜底独立）、`--fake-clock`（G15 的 mtime 场景）；另有 `--stall-gap`（阈值覆盖）与 `--force` 透传（双路径）。其余一律真跑。明确：**带 `--force` 或 `faultInjection` 的产物一律不得登记为 baseline** |
| 运行时长上限 | 单个 fixture `< 90s`（除 3D fixture）；超时即视为失败，防止把超时当通过 |
| 报告 | 输出 NDJSON 供 CI 归档；每行含 `gateId/status/ruleId/evidence` |

## 9. 新增或修改门禁的流程

| 步骤 | 要求 | 缺了会怎样 |
|---|---|---|
| 1 | 写「它拦住了哪道旧门拦不住的失败」一段，并按 §4 四条件逐条判定是否重复 | 会造出重复门禁（架构 §6.7 最后一条） |
| 2 | 写 `independenceSource`（B/S/X/D 哪一类，以及来源文件），填进 `registry.ts` | 与已有门无法区分主拦/兜底 |
| 3 | 提供 `tests/fixtures/gates/<gateId>/must-fail` 与 `must-pass` 两侧 | 只测失败会把门写成「什么都拦」 |
| 4 | 若为 X 类否定断言，提供 `positive-*` fixture | 宿主换措辞后静默变 no-op |
| 5 | 若为 D 类，提供豁免通道两侧 fixture | 阈值会误伤合法片 |
| 6 | 把测试 id 登记进本文件 §5 对应卡（文档与代码同 PR） | 文档与代码的门数对不上时，验收无法对账 |

---

