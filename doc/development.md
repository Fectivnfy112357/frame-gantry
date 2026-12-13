# FrameGantry 开发规格

接口与文件位置以工作区源码为准。修改冻结契约先核对 §2，开发验证见 §6。产品范围见 [requirements](requirements.md)，架构边界见 [architecture](architecture.md)。

## 1. 包、目录与文件清单

### 1.1 命名空间

当前工作区包名用 `@framegantry/*`。`packages/engine/schema/src/naming.ts` 定义 `PACKAGE_SCOPE`、`scopedName` 与浏览器注册名 `RUNTIME_GLOBAL`。组件 id 不带包名前缀。CT-SCHEMA-09 检查命名常量的来源。外部分发名称留待发布时决定。

### 1.2 目录职责

目录与包的对应关系见 [code-map](code-map.md)。工作区清单由根 `package.json` 管理。

### 1.3 `packages/engine/schema`（§2 的类型与 JSON Schema）

| 文件 | 职责 | 导出符号 | 允许依赖 | 不做什么 |
|---|---|---|---|---|
| `src/naming.ts` | 工作区命名 | `PACKAGE_SCOPE`、`scopedName` | 无 | 不导出任何业务常量 |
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
| `src/evidence.ts` | G31 跨层运行留痕 | `RunManifest` 与阶段、产物、证据引用字段 | `verdict.ts`、`invoke.ts` | 不拥有 SDK 的 evidence index / delivery package 类型 |
| `src/docs/define.ts` | 作者文档结构解析 | 11 个 canonical `define*Doc` 与统一错误指针处理 | `docs/schemas.ts`、`internal/errors.ts` | 不做语义闭包检查（`docs/check.ts`）；SDK 显式重导出这些入口 |
| `src/docs/check.ts` | 作者文档语义闭包预检 | `docIssues`、`checkDocResult`、`DocCheckResult` | 文档 schemas 与 asset checks | 不提供 SDK 唯一用户入口；`checkDoc` / `assertDoc` 由 SDK 暴露 |
| `src/validate.ts` | schema 校验（ajv） | `validateProject`、`validateManifest`、`validatePlan`、`validateArtifactFact`、`SchemaError`（带 `instancePath`） | `json-schema/*.json`、`ajv` | 不实现门禁裁决（G1 只调用 `validateProject`，判定在 `gates/pre/g01`） |
| `src/json-schema/*.schema.json` | 机器可校验 schema（schema 形态见本文 §2.3） | — | 无 | 不手写第二份字段语义；由 §2.5 的生成器从 zod 导出，CI 断言双向一致 |
| `src/digest.ts` | 稳定序列化与 hash | `stableStringify`、`sha256Hex`、`digestOf`、`sortedDigest` | `node:crypto` | 不做业务字段筛选（各消费方明列字段） |

`schema` 使用 `zod` 描述字段并生成 JSON Schema，校验不启动浏览器或 ffmpeg。

### 1.4 `packages/sdk/api` 装配接口

`runAssembly(compiled, { check: true })` 与 CLI 共用 `packages/sdk/api/src/quality.ts`。普通渲染核对 G4 和 G14，有颜色或音频目标时追加对应检查，`auditPublication(ctx)` 单独执行 PUB。开发报告保留各段证据与错误提示，单独调用发布检查。组件声明的推荐时长不强制截断。误差扩散使用逐帧 Floyd–Steinberg，保留透明度与区域边界。

装配编译可附独立的 quality 项目配置。预算在编译前拒绝超限，隔离按实例路径输出透明诊断画面，网点按指定步长或自由角处理。音频目标交给封装器，颜色按原始 PNG 逐帧比较。未配置不追加全局阈值。发布样本固定种子，记录内容、主题、浏览器执行模块与目标像素摘要。场景内容对照与组件槽位对照分开标识。

`preflight` 与 `render` 使用 `--quality <file.json>`，SDK 使用 `compileAssembly(doc, { ...options, quality })`。格式由 `schema/src/quality.ts` 定义。以下各项均可省略。

| 字段 | 约束与作用 |
|---|---|
| `maxInstances`、`maxPerComponent`、`maxPixelFrames` | 分别限制总实例数、按组件 ID 分组的实例数和宽 × 高 × 帧数。超过预算拒绝编译。 |
| `isolatePath` | 选择一个实例路径，保留原时间和布局，隐藏背景及其他实例，输出透明 PNG 序列。 |
| `screenStep` | 正数步长须整除 180，`"free"` 保留任意角，未设时沿用 15° 吸附。 |
| `colors` | 键为 `组件ID@版本#区域ID`，值含 `maxDelta`（0–255）、`maxOutlierRatio`（0–1）。渐变另给 `axis`（`x` 或 `y`）。 |
| `audio` | MP4 使用 `src`、`lufs`、`truePeakDbtp`、`toleranceLu`。CLI 按进程工作目录读取音源，归一化并解码成片复测。 |

CLI 对显式配置的颜色和音频超限返回 10，缺证据返回 12，配置不合法返回 11。调用编译器只生成装配产物，音频封装与颜色采样分别在封装器和校验器执行。


公共导出只由 `src/index.ts` 声明。`compileAssembly` 按 §3.15 解析装配图并生成 `plan`、`artifact` 和 `credentialDigest`。`loadTheme` 加载主题，`buildHyperframesArgv` 构造捕获参数，`assembly-render.ts` 中的 `renderArtifact` 校验凭据、执行捕获和调色，调用方从 `finalFrames` 读最终帧。`describe`、`checkDoc` 和 `inspectFilm` 分别提供能力说明、文档检查和成片诊断。错误类型为 `SdkError`、`RefuseError` 和 `InternalError`。

### 1.5 `packages/engine/registry`

`assembly-resolve.ts` 解析装配根，`loader.ts` 发现组件，`validate-manifest.ts` 校验清单，`instance-tree.ts` 和 `resolve.ts` 生成实例。`seed.ts` 根据项目种子与实例路径派生种子。`index-build.ts` 生成生产索引。`consumers.ts` 为字段登记消费点，测试在源码中独立查找判据或符号。

### 1.6 `packages/engine/compiler`

`assembly.ts` 负责装配解释、配置检查、时序及捕获凭据。`index.ts` 编排主题解析、资源复制、字体注入和宿主页生成。`bundle.ts` 构建组件模块，`closure.ts` 收集依赖。`host-template.ts` 负责浏览器内注册、逐帧调用和观测。模态实现位于 `adapters/`，受控原语位于 `primitives/`。颜色、字形、曝光、响应曲线和相机求解分别见 `color/`、`font-file.ts`、`exposure.ts`、`response-track.ts`、`shot-camera.ts`。

### 1.7 `packages/engine/runtime`

`argv.ts` 组装宿主参数。`probe.ts` 逐族检查主题声明的字体，核对加载状态、可用性与资源就绪。`driver.ts` 与 `watchdog.ts` 负责进程生命周期，`render-segments.ts` 负责分段。`meta.ts`、`render-env.ts` 和 `render-counts.ts` 解析宿主观测。透明捕获与整屏不透明捕获共用 PNG 通道。

### 1.8 后处理、校验、门禁与命令行

| 落点 | 职责 |
|---|---|
| `postprocess/src/encode.ts`、`mux.ts` | 编码和封装，以视频为准给短音轨补静音。双轨解码见 E2E-MIX-01。 |
| `postprocess/src/mix.ts`、`loudnorm.ts` | 混音与响度处理，测量取自最终成片。 |
| `validator/src/scan.ts`、`rules/col.ts`、`project-color.ts` | 按实例路径和采样区 ID 聚合，核对实际采样数量与项目容差。 |
| `gates/src/registry.ts`、`all.ts` | 声明阶段与编号，注册执行器。执行证据按阶段和编号核对。 |
| `sdk/api/src/quality.ts` | 开发检查、封装和独立发布审计。检查结果写入 `verdicts.json`，浏览器探针结果写入 `probe.json`。 |
| `sdk/cli/src/index.ts` | 解析参数、调用 SDK、输出结果及退出码。 |

### 1.9 依赖方向：可执行形式

层级禁入的唯一判据是 `.dependency-cruiser.cjs` 的 `forbidden` 数组：规则条数、每条 `from`/`to` 都以该文件为准，本文既不复制摘要也不记数（抄一份就会与实现漂移）。方向与理由见 [architecture](architecture.md) §2.3；CI 跑 `npx depcruise --config .dependency-cruiser.cjs packages/engine packages/sdk components`（与 `package.json` 的 `depcruise` 脚本一致），违规即失败。

其中两条规则的理由值得单独留下（实现细节仍归那个文件）：

| 规则 | 理由 | 怎么证明 |
|---|---|---|
| `sdk` 不得被 `gates` 依赖（双向禁入） | 门禁若 import sdk 就能拿到编译中间态，「只读产物」退化为「读内存」 | 构造负例，见 `tests/unit/deps/dep-rules.test.ts` |
| `runtime` 与 `validator` 互不 import | 复查一致性的独立性来源是「新 browser 实例重渲」，两条路径交叉会让「谁重渲」不可辨 | 同上 |

### 1.10 扩展方式

项目组件通过装配图的 `roots.extras` 引入。组件只使用注入的能力。内置原语由编译器注册，主题按项目与随包根查找。采集模式只影响透明预算。

### 1.11 构建与自测

工作区命令由 `package.json` 定义。验证范围按 [AGENTS.md](../AGENTS.md) §7 选择。本地 SDK 打包由 `src/tooling/scripts/package-sdk.mjs` 完成，仓外安装与实渲由 E2E-SDK-EXTERNAL-01 检查。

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
  envDrift: boolean             // 对应 --env-drift；G11a 写入，G11c 读，G31(3) 断言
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
  frameFileSha256?: string[]               // sha256(PNG 文件字节)；文件逐位比较依据（H2 承诺「无损 PNG 逐位」）
  framePixelSha256?: string[]              // sha256(解码后 RGBA 原始像素)；G18 死帧判定的唯一依据
}
// 两者都惰性计算：G18 只用 framePixelSha256。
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

#### 2.3.4 运行观测类型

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
  renderJobId?: string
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
| `moduleDigest` | **B**（L4 从落盘 bundle 重算） | `compiler/src/bundle.ts` 先算；G4 用 `sha256Hex(读落盘 bundle)` 重算 | G4（组件同一性）、fingerprint `moduleDigest` | `string`，sha256 小写 hex，64 字符 | 缺失 → `G4/COMP-DIGEST-MISSING` 阻断；重算不等 → `G4/COMP-DIGEST-MISMATCH` 阻断。**取值范围必须定死为「该组件在 L3 输出的单文件 bundle 文本」**、不含 sourcemap、不含时间戳。 |
| `encodeSpec` | **B**（值来自 plan，落盘可由 ffprobe 复核） | `registry/src/resolve.ts` 从 `AssemblyDoc.composition.encode` + 默认 profile 生成 | G17（八项比对）、L6 `mux` | `{ codec: h264 或 hevc; pix_fmt: yuv420p 或 yuv422p 或 yuv444p; colorPrimaries: bt709 或 bt2020; colorTransfer: bt709 或 smpte2084; colorMatrix: bt709 或 bt2020nc; streamLayout: video+audio 或 video }` | 缺失 → `G17/INT-SPEC-MISSING` 阻断（早期判据无字段可读） |
| `timingObserved` | **B**（L4 从帧文件 mtime 重算） | `runtime/src/watchdog.ts` 采集，但**由 L4 重新 stat 一遍生成**，不读 L5的`timingReported` | G15（stall 与总时长） | `TimingObserved`；`intervalsMs` 长度 = 帧数-1；`granularityNs` 实测 | `granularityNs ≥ 1e6` → `G15/STALL-GRANULARITY` 转 `needs-evidence` 并登记（架构的盲区表），不得误判为 pass |
| `granularity` | **S**（manifest 自报，但由 G4 从 `plan.components` 重算嵌套合法性） | 组件作者（`manifest.json`） | G4（嵌套/深度）、G25（分类规约）、fingerprint `registryDigest` | 8 值封闭枚举：`atom、asset、effect、shot、segment、layout、dataviz、hud` | 非法值 → `G4/COMP-SCHEMA` 阻断；`atom` 出现在非叶子位置 → `G4/COMP-DEPTH` 阻断 |
| `expect.kind` | **D**（声明基线），但期望值本身是 **B**（L4 从主题包重算） | 组件作者声明 `kind` 与参数；期望色由 `gates/post/g20` 从 `theme.json + overrides` 重算 | G20（每个采样区域）、G23（归因）、fingerprint（`notJudged` 进 fingerprint） | 判别式联合：`{kind:'solid', token}` ｜ `{kind:'ramp', from, to}` ｜ `{kind:'palette', tokens[], maxOutOfPalette}` ｜ `{kind:'effect'}` ｜ `{kind:'notJudged', reason}` | 区域无 `expect` → `G20/COL-NOTJUDGED-MISSING` 阻断；**已实现 `solid` / `effect` / `notJudged` 三种**（`notJudged` 必须有非空 reason）；`ramp` / `palette` 的色差阈值未裁决 → `G20/COL-KIND-UNSUPPORTED` 转 `needs-threshold`（不静默放过）；所有区域都 `notJudged` 时 `G20/COL-NO-JUDGEABLE` 阻断（判据没有输入，不得以「判了 0 个区」通过） |
| `chromeFlagsBackend[]` | **X** | `runtime/src/render-env.ts` 提取宿主启动日志的 GL 参数 | G11、fingerprint | `string[]` | 无观测时为空，来源为 `none`，报 `G11/ENV-FLAGS-UNOBSERVED` |
| `hostDerivedFlags[]` | 无独立观测 | `runtime/src/render-env.ts` | 记录 | 空数组 | 不作为观测证据 |
| `captureModeActual` | **B**（宿主 trace 行，落盘可重读） | `runtime/src/meta.ts` 读 `[INFO] [Render:trace]`的`captureMode`（需 `--debug`）；缺失时退回日志解析（X，需正向 fixture） | G11b、fingerprint、G12 | `string`；**承诺模式期望 `screenshot`**〔实测〕，`beginframe` 与未知值视为异常 | ≠ `screenshot` → `G11/ENV-CAPTURE-MODE` 阻断；trace 行整体缺失 → 见 [gates](gates.md) §2「通道未启用 vs 事件缺失」两分 |
| `captureModeRequested` | **B** | `runtime/src/argv.ts` 的 `classifyCaptureMode` | G11 | `REQUIRED_FLAGS` 请求 `screenshot` | 无法判定时抛出 `E_CAPTURE_MODE_UNSPECIFIED` |
| `fixedHostFlags[]` | 无独立观测 | `runtime/src/render-env.ts` | 不参与 G11 判定 | 空数组 | 不推断实际参数 |

下表说明三个字段的产出规则：

| 字段 | 等级 | 产出方 | 消费方 | 取值域 |
|---|---|---|---|---|
| `instanceSeed` | **B**（可从 `instancePath` 重算） | `packages/engine/registry/src/seed.ts` | G14、组件 PRNG、fingerprint | `uint32`；`deriveInstanceSeed = trunc32(sha256(projectSeed + ':' + instancePath))` |
| `planVersion` | **S** | `registry/src/resolve.ts` 写入常量 | G30、fingerprint | semver；与 `PLAN_VERSION` 不等时 G30 要求迁移说明或拒绝 |
| `status`（fingerprint） | **S**（由门禁结论推导） | 发布检查读取调用方提交的指纹 | G31、publish 门禁、交付包 | `qualified 或 unverified`；**不允许第三种**（架构 §5.5） |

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
| 死帧上限 | 有 | 组件 `maxStillFrames`；区间内**全部**活跃组件都已声明时取最小值，否则取 `max(项目 maxStillFramesDefault, 已声明值的最小值)`；项目默认 `0` | `acceptance.maxStillFrames` | 可执行 | `gates/src/thresholds-policy.ts` |
| 黑场上限与亮度阈值 | 有 | 未声明纯黑 > 1 帧即阻断；亮度阈值 `8`（0–255） | `expectedBlack[]`、`blackFrameAllowed` | 可执行 | 同上 |
| 切点容差 | 有 | `0` 帧（整数帧，架构 §5.1） | `thresholds.cutToleranceFrames` | 可执行 | 同上 |
| 色差上限 `maxDelta` | **无安全默认** | `6`（`maxChannelDelta`，0–255 单位；误写 `6/255`，与 G20 消息样例的 `maxDelta 6` 冲突，统一为 0–255 整数） | 需 `expect.kind` 落地 | `needs-threshold`（`ramp/palette/effect`） | `gates/post/g20.ts` |
| 色差 `space` / `metric` | **无** | `srgb` / `maxChannelDelta`〔建议默认〕 | 同上 | 同上 | 同上 |
| `maxOutOfPalette` | 有 | `0.02` | `expect.kind:palette` 自带 | 可执行（仅 palette 已实现时） | 同上 |
| LUFS / TP | **无** | 不设默认（交付规格，不是质量门限） | 无 | `needs-threshold`（恒） | `gates/post/g21.ts` |
| `lufsTolerance` | 有 | `1.0` LU（只在 G21 判据里硬编码） | 项目 `thresholds.lufsTolerance` | 可执行（仍需 LUFS 目标值） | 同上 |
| 音频最短静音段 | 有 | `0.5` 秒 | 声明静音段 | 可执行 | 同上 |
| 切点判定阈值 `cutThreshold` | 有 | `0.15`（帧差均值/255） | 项目 `thresholds.cutThreshold` | 可执行 | `gates/post/g19.ts` |
| dissolve 最大跨度 `dissolveMaxFrames` | 有 | `24` 帧 | 组件 `timing` | 可执行 | 同上 |
| 就绪超时 `readinessTimeoutMs` | 有 | `15000` ms | 项目 `thresholds.readinessTimeoutMs` | 可执行 | `runtime/src/probe.ts` |
| stall 间隔 `stallGapMs` | 有 | `45000` ms（stall 判定阈值，取自宿主历史上 45s readiness 等待的观测值） | `--stall-gap`（仅测试） | 可执行 | `runtime/src/watchdog.ts` |
| 总时长上限 `totalTimeoutMs` | 有 | `frames/fps*1000*3 + 60000` | 项目 `thresholds.totalTimeoutMs` | 可执行 | 同上 |
| 磁盘安全系数 | 有 | 可用空间 `× 0.9`；单帧上界 `w*h*4*1.05` | 无 | 可执行 | `gates/pre/g10-scale.ts` |
| 像素预算 `pixelBudget` | 有 | `4800 × 3840 × 2160` | 项目 `thresholds.pixelBudget` | 可执行 | 同上 |

**为什么色差可以给一个保守默认而 LUFS 不行**：色差有声明豁免通道（`notJudged` / `effect` 把未知区域显式排除），误伤面可控；LUFS 没有「这块音频不判」的通道，给了值就等于替需求侧定交付规格。这条判断沿阈值三态的口径（本文 §2.5），本文不改。

**复刻类任务不适用单一色差合格线**：以参考图逐格复刻为目标时（[requirements](requirements.md) §7 最后一条），完全相同的格恒为 0，色差也只能逼近到 9–20（三通道最大差），把 `maxDelta` 当合格线会让这类任务永远不可标合格，也会诱导实现去凑一个局部区域的数。这类任务改用 §6.9 的指标组；`maxDelta` 仍只用于「成片颜色与主题/声明色板的一致性」这一件事。两类判据的差别是**判定对象不同**，不是阈值松紧不同：前者判「内容与参考图有多近」，后者判「内容与自己的声明是否自洽」。

阈值变更需同步 `packages/engine/schema/src/threshold-defaults.ts` 和对应测试。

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

**比较规则表**（`validator/src/rules/rep.ts`，实现为一个纯函数 `compareFingerprints(a, b): CompareMode`）：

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

```bash
node packages/sdk/cli/src/index.ts preflight --assembly tests/fixtures/assemblies/contract-a.json --json
node packages/sdk/cli/src/index.ts render --assembly tests/fixtures/assemblies/contract-a.json --format mp4 --out out/example --json
node packages/sdk/cli/src/index.ts inspect --media out/example/out.mp4 --json
```

`preflight` 编译并跑 A 段，未捕获的模块摘要保留缺证据状态。`render --check` 跑 A、B、C、M、P，阻断时停止后续渲染。`render` 默认输出 PNG 序列，使用 `--format mp4` 可追加编码。两者均只接受 qpa/1.1.0 装配图，成功返回 12，`deliverable` 恒为 false。`framesDir` 指向最终序列，`outFile` 只在实际编码后返回。退出码见 [架构](architecture.md) §4.3。

### 3.2 门禁内部的 ProjectInput 字段表

以下接口用于 G1 输入结构和 G30 文档同步检查。SDK 和 CLI 无此输入路径。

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

```

装配节点的 `rect` 由实例树写入 `PlanComponent.rect`。Pixi 纹理直接使用合成坐标，宿主不再叠加同一矩形的偏移与缩放。省略时使用整帧。

### 3.3 L2 registry：索引、发现、种子

组件发现走 `registry/src/loader.ts`，`index-build.ts` 的 `buildRegistryIndex` 生成索引，`checkIndexSync` 比对磁盘。装配入口由 `assembly-resolve.ts` 的 `resolveAssembly` 解析组件。`instance-tree.ts` 的 `buildInstanceTree` 和 `computeAttribution` 负责实例树和帧归属，`seed.ts` 的 `deriveInstanceSeed` 从项目种子与实例路径派生种子。同一组件重复挂载时保留每个实例的路径。

### 3.4 L3 compiler：编译、结构、闭包、主题注入

`compiler/src/assembly.ts` 的 `compileAssembly` 解析装配声明、主题和字体，调用 `compiler/src/index.ts` 的 `compilePlan`。主题覆盖由 `theme-resolve.ts` 的 `resolveTheme` 处理。`bundle.ts` 的 `moduleDigestOf` 计算编译模块摘要，捕获后的 G4 再与真实加载记录核对。

**宿主结构生成**（架构 §7.1 的 INV-2：宿主结构由编译器唯一生成）——六条结构标记的唯一产源，逐条对应 G6 子判据：

| 标记 | 生成规则 | 对应子判据 | 若生成错 |
|---|---|---|---|
| `data-composition-id="<plan.compositionId>"` | 在 `<main>` 上恰好一次 | G6-a | 静默少帧（架构 §4.4 的「缺结构标记 → 静默少帧」那一类） |
| `data-width/height/fps/duration` | 取自 `RenderPlan`的**`compositionWidth/compositionHeight`**（不是 `outputWidth/Height`——宿主 `--resolution` 会改输出 DPR，合成尺寸必须固定），**不取 Project**（Plan 已归一化） | G6-b | 帧数/尺寸错 |
| `window.__timelines = { "<id>": tl }` | 有 timeline 时必须为对象且键存在 | G6-c | 数组形式不被识别 → 走快照路径（实测单次 49.4s，改成对象键控后 3.6s） |
| `data-no-timeline` | `hasTimeline===false` 时置于组合根 | G6-d | 缺它则宿主行为不可控（锁定版本上不再卡 45 秒，但会静默产出错帧）；本卡在渲前静态阻断 |
| `id` on `<audio>/<video>` | `media_<n>_<role>`，与组件内部 id 前缀隔离 | G6-e | lint 判媒体静音 |
| `index.html` | 必在 `workDir` 根 | G6-f | No composition found + favicon 404 |

宿主尺寸取自归一化后的 RenderPlan。`compiler/src/host-template.ts` 和 `adapters/` 负责向组件注入绘制上下文。组件只使用注入能力，原语边界见下节。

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


**原语接入**：

- **原语清单 21 → 25**：新增 `audio.beat-quantize`（帧 → 拍子，nearest/floor/ceil，偏差保留浮点帧）、`audio.duck`（触发帧表 → 本帧增益，顺序无关、无跨帧状态）、`audio.align`（cue → 帧 + 拍子偏差毫秒）、`det.spring-config`（名字闭集 → (frequency, damping)）。`det.spring` 签名不变，四域词条仍是 `draw`／`composite`／`audio`／`det`，不开第五域。
- **`det` 迁出**：`det.*` 的实现在 `packages/engine/det/`（`rng`／`ease`／`spring`／`time` 四个模块）；compiler 不再保留兼容转发文件，也不从 compiler 根导出这些符号。依赖顺序：schema → det → {raster, authoring} → {scene3d, game} → compiler。
- **adapter 级能力落新包**：`packages/engine/raster/` 承载 6 个 adapter 函数（`grid`／`sample`／`quantize`／`threshold`、`field.value`／`field.flow`）与 6 枚栅格原子要用的像素算子；页面侧入口是 `vendor/raster.min.js`（`window.__renderSdkRaster.api`），宿主注入 `extras.raster`／`ctx.raster`，组件仍不 import `@framegantry/*`。**不进 `builtin.ts`、不进 registry 索引**。`compiler/src/adapters/raster.ts` 只做接线，其中面板定序 `resolvePanel`（rect → 整帧）是唯一实现。
- **装配文档骨架**：canonical 文档 schema、`define*Doc` 解析与闭包预检均由 `packages/engine/schema/src/docs/` 拥有（JSON Schema 生成至 `schema/src/json-schema/docs/*.json`）；SDK 根显式重导出 canonical `define*Doc`，并由 `packages/sdk/api/src/check-doc.ts` 提供唯一用户侧 `checkDoc` / `assertDoc` 入口。`ctx.ease` 同期直接使用 `det.ease`，宿主不再自带 inOut 降级表。

**内部受控矢量绘制接缝**：`compiler/src/adapters/vector-atom.ts` 消费引擎生成的几何/样式数据，产出独立 DOM/SVG 绘制，不接作者脚本、任意 SVG 或原生句柄。闭合轮廓按 even-odd 填洞（可消费造型布尔输出），裁剪限制实绘区域；圆环/弧、宽虚线与线性/径向色标使用显式参数，不变更各适配器 AA。颜色当前仅为本地 SVG 的 sRGB 行为，不承诺跨模态、线性合成或媒体标记。`vector-lanes.ts` 的重复按顶点预算先拒绝再分配，线芯/光晕共轨，输出含裁剪框。相对容器由 authoring 的 `geometry/relative-panel.ts` 拥有；`typography/glyph-cells.ts` 只接明确版本 ID 的夹具字形，并区分缺字体、缺字及溢出，不偷偷回退系统字体；`det/src/retime.ts` 用现有时基保持停留帧和末帧终态。由 UT-QP1-01 至 UT-QP1-08 与显式启动 Chrome 的 CT-QP1-01 核对。以上只从测试入口消费，不注册组件、不扩四域公开原语、不变更 SDK、通用字体或冻结契约。

内部绘制续接：锚点路由从具名面板框取端点及边方向，正交接线，不退回猜测缺失锚点（UT-QP1-09）；Pixi/Three 可消费同一经验证的矢量光栅作为局部透明层（CT-QP1-02），不声称原生矢量或跨模态像素相等。Three 另有受控盒线网、均匀盒体介质和匹配的不透明盒遮挡（CT-QP1-03）；固定相机视线下积分至遮挡首交点，不是 bloom、体积雾、历史累积或任意场景通用阴影。此接缝仍不改变生产入口、冻结契约及采样策略。

**声明式作者测试入口（测试夹具路径）**：`tests/fixtures/quality-qp1/declaration.ts` 把作者写的一份 JSON 声明（带洞面板、圆环弧、宽虚线折线、盒相对的线性/径向渐变、合成字形串、水面线簇）解析成上面那些引擎原子；几何与布尔、字形度量、停留重定时、顶点预算全部走 authoring/det 成员，夹具不复制数学。作者的坐标只到「盒/圆心/折点」这一层：不写轮廓顶点、不写弧端点、不换算渐变绝对端点、不排字形格位、不列每根水线。`candidate-decl.ts` 是出片入口，`probes.ts` 是候选侧的可见行为判据（与 CT-QP1-04 同一产源）。由 UT-QP1-10 与显式启动 Chrome 的 CT-QP1-04 核对。这是 QP1-04 规定的「候选原子出片路径」加 QP1-02 的内部接缝：不是公开 SDK 面、不加选路开关、不与旧宿主并行、不改冻结字段/快照/门禁判据；组件级作者面仍归 QP2-02，真实字体仍归 U-A。渲染基准有两个、差在采样不在几何：默认按设计尺寸出 SVG 再 CSS 放大（与既有夹具 CT-QP1-01 同口径），`composition` 基准让 SVG 自己按合成尺寸光栅化（`viewBox` 仍是设计尺寸）。后者用于与「直接在合成尺寸画布上绘制」的历史侧对齐：同一份声明在两基准下的字形掩码与水线中心行完全一致，只有描边边缘的 AA 与分数倍放大差异。

### 3.6 L5 runtime

`runtime/src/render-segments.ts` 的 `renderArtifact` 编排捕获，`runtime/src/index.ts` 的 `renderFrames` 返回 `FrameStageResult`。`driver.ts` 启动宿主，`meta.ts` 解析运行事件，`capture.ts` 从实际帧文件取证，`watchdog.ts` 观测进展。分段日志缺失时不能推断没有错误。

### 3.7 后端锁定与 argv（架构 §5.4 的可执行形式）

`runtime/src/chrome-lock.ts` 的 `LOCKED_VERSIONS` 是版本正本。`resolveBrowserPath` 按 `BROWSER_PATH_VARS` 优先级选择路径并报告需清除的变量。`runtime/src/argv.ts` 的 `buildHyperframesArgv` 统一构建参数，捕获模式由 `classifyCaptureMode` 解析。固定开关见 `REQUIRED_FLAGS`，分段与子帧采样同样走此入口。多 worker 未显式设置 `envDrift` 时拒绝启动（`G11/WORKERS-DRIFT`）。G11 在启动前、探针和捕获后分别核对配置、浏览器与实际执行环境。

### 3.8 L6 postprocess

`postprocess/src/encode.ts` 的 `encodeFrames` 从帧序列封装影片。`index.ts` 的 `postprocess` 接收 `PostprocessInput`，音频混合、响度与测量分别见 `mix.ts`、`loudnorm.ts` 和 `measure.ts`。`probe.ts` 读取媒体信息，输出质量判据见 [gates](gates.md) 的 G17 和 G21。

### 3.9 L7 validator

`validator/src/index.ts` 的 `validateOutput` 消费 `ValidateInput`。`scan.ts` 的 `scanSequence` 扫描帧序列，`regionSampleKey` 以实例路径和区域标识共同定位采样结果。项目可为同一个组件声明一套颜色规则，每个实例仍须独立取得规定帧的样本。具体规则在 `validator/src/rules/`，检查结果与整次交付的状态分开记录。

### 3.10 L8 资产接入（**不含许可**）

`compiler/src/asset-support.ts` 的 `classifyAsset` 和 `assertAssetUsable` 判断资产类型及是否可用。`assets.ts` 的 `planAssets` 核对源文件和声明摘要，不符时拒绝编译，禁止就地改写声明。`copyAssets` 按内容摘要去重，`assetMapOf` 建立引用映射。使用授权由调用方负责。

### 3.11 装配证据

组件矩阵逐项覆盖生产索引的 id 和版本。两套主题各运行两份输入，按同一装配图与捕获凭据复核主题声明、运行时越权读取和最终帧采样区。报告只记录 G3a、G3b、G20 的实测结果，不代表其它门禁已经执行。使用 `npm run registry:contracts` 重新生成组件契约报告，缺行或测试失败时保留原报告。故障构造在正常片段和故障窗口分别测试。

装配产物使用编译凭据绑定，结构记录与按需诊断见 §3.17。SDK 不执行发布门禁，也不生成发布合格报告。

### 3.12 错误类型总表

`packages/sdk/cli/src/index.ts` 直接返回装配结果的 `exitCode`。装配检查阻断返回 10，未取得交付资格返回 12。异常路径中，`QualityError` 使用自身的错误码，`RefuseError` 返回 11，`SdkError` 的 `E_DISK` 返回 10，其余未分类异常返回 1。详见 [architecture](architecture.md) §4.3。

### 3.13 作者声明造型（2D 点阵）的能力面与状态

作者用形状、调色板和呈现参数声明点阵画面。几何由 authoring 求解，栅格包按图层、覆盖率和材质采样着色。能力范围以 §3.14 的成员表为准。测试见 `tests/unit/authoring/` 与 `tests/unit/raster/`。

**页侧 L1 查询通道（EXT-09）**：`ctx.authoring.query` 现在有第三个入口 `path`——路径的**归一化弧长**采样（`pathAtPhase`），相位取引擎的唯一时钟 `motionPhase`，逐帧纯查询、无跨帧状态。组件不 import 任何 `packages/*`，只能经这条通道拿到弧长位置：沿路径运动的元素（夹具组件 `shot.pathrunner`）在 `drawAt` 里按 `ctx.authoring.query.path({points}, clock, ctx.frameIndex)` 取位置，判据是**沿路径等距**（不是直线等距——拐角处直线距离会短于弧长）与首尾边界。证据 `UT-EXT-09-08`（通道形态）、`UT-EXT-09-09`（组件逐帧位置）、`CT-EXT-09-01`（真 CLI + 真 Chrome：逐帧质心沿路径折行）。`query` 通道不是 §3.14 的求解成员表（那些是 `authoring` 命名空间成员），所以该口径不因 EXT-09 改动。

**容器锚点路由的生产消费（EXT-08）**：authoring 新增成员 `anchor.route`（几何域，L1 纯查询）——输入是**容器 rect 列表 + 两个端口声明**（容器名/边/比例），输出是正交直角折线点列；容器 rect 变了折线就跟着变，不退化成左上角固定位置。同一成员走两条通道：挂载期 `opts.authoring.solve.anchor`（建几何一次）与逐帧 `ctx.authoring.query.anchor`（纯查询）。成员进 `MEMBER_NAMES` 与 `catalog.json`（成员数 31 → 32；生成物由 `npm run authoring:catalog` 重生成，不手改）。`routeAnchors` 的错误码统一到 `E_AUTHORING_ANCHOR_*` 前缀（成员错误码前缀口径，`UT-AUTHORING-000b` 判前缀统一）。

**矢量原子的跨模态消费（EXT-08）**：组件只写**声明**（点列／弧参数／token 化的颜色），引擎把声明翻译成受控原子（同一套 `vector-atom.ts` 的 `pathAtom`／`annularAtom`），再经既有 `vector-surface.ts` 的**受控栅格表面**光栅化成**可信纹理**进 three 合成——不新写 SVG→three 几何转换器，也不把绘制职责塞进纯函数原语表。受控入口是 `ctx.vectorLayer`（宿主挂载期注入，three 适配器实现）：`width/height/scale/position/clip` + `atoms[]`（`kind: 'path' | 'arc'`，`fill` 可为 solid/linear/radial 渐变，`stroke` 可带 dash）。颜色只写 token 名，实际色值由宿主按本实例解析（未知 token 显式拒绝 `E_VECTOR_TOKEN`）。逐类覆盖：实心路径、**带洞路径**（同一原子两条闭合轮廓 → evenodd）、**矩形裁剪**（受控 clip，只作用于目标层）、**圆环弧**、**宽虚线**（描边 dash）、**线性渐变**、**径向渐变**。证据 `CT-EXT-08-03`（真 CLI + 真 Chrome：逐类像素判据，分类按通道关系而非绝对色值——场景层过公共色彩 v1 后颜色会被映射）。**DOM 目标臂**（不降级给 three／Pixi）由受控 DOM 原子补齐：`dom-atom.ts` 的 `attrs.fillRule`（带洞填充规则 → `fill-rule`）、`tree` 节点的 `clip`（矩形裁剪：宿主建 `<clipPath>` 并只挂在目标节点上，不影响同级层）、`tree` 节点的 `defs`（线性／径向渐变：宿主建 `<defs>` 与渐变元素，`fill`/`stroke` 用 `url(#id)` 引用；映射按**最近的 `<svg>` 容器**隔离，同一容器内重复声明同一个 id 显式拒绝，引用未声明的渐变报 `E_DOM_PAINT_UNKNOWN`）；作者仍只能声明，不能自己画 SVG／HTML／画布。

**DOM 侧原子路径的边界**：DOM 受控元素闭集（`svg`/`path`/`polyline`/`line`/`circle`/`rect`/`text` + 固定属性集）本来就能承载**实心路径、宽虚线、圆环弧**（`d` 里带弧命令）。`dom-atom.ts` 实现带洞填充、矩形裁剪和渐变（`attrs.fillRule` → `fill-rule`；`tree` 节点 `clip` → 宿主建 `<clipPath clipPathUnits=userSpaceOnUse>` 且只挂目标节点；`tree` 节点 `defs` → 宿主建 `<defs>` 与渐变元素、`fill`/`stroke` 用 `url(#id)` 引用）。**当前调用边界**：引用与声明用同一 id 语法（`[A-Za-z0-9_-]+`，与 `url(#id)` 一致）；映射是**无原型表**且按**最近的 `<svg>` 容器**隔离，未声明的 id 不会命中原型键、仍报 `E_DOM_PAINT_UNKNOWN`；同一容器重复声明同一 id 属歧义，报 `E_DOM_SPEC_UNKNOWN`；`set()` 静态更新沿用元素所在容器的映射。判据仍按「通道关系」而不是「已出图」记（真帧证据见 `CT-EXT-08-03`）。

生产消费有两处，都是既有受控通道，不新造绘制职责：**DOM 侧**（夹具组件 `shot.anchorroute`）把折线交给引擎受控的 SVG 路径闭集（`ctx.dom.tree` 的 `svg`/`path` 元素）；**三维侧**（夹具组件 `shot.anchorroute3d`）把折线交给受控的模型描述通道（`ctx.scene3d.build` → ModelDoc 的 `tube` 节点）。证据：`UT-EXT-08-06`（SVG 层的 `abs` 生效）、`UT-EXT-08-07`（成员语义与反例）、`CT-EXT-08-01`（DOM 真帧：路线落在两个声明容器之间，且随容器 rect 变化）、`CT-EXT-08-02`（三维真帧：同一路由在 three 出帧，长宽比随容器间距变化，判据不依赖相机参数）。

绝对定位的 DOM 和 SVG 原子遵守相同的层叠规则。

#### 3.13.1 像素人物

调用方声明具名锚点、相对位置、截面两侧宽度、材质色标和图层关系。组件可从现有 `opts.authoring` 和 raster 通道取得能力。raster 沿用 Pixi 项目的注入条件，冻结文档与包根的运行期导出维持现有契约。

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

**可观察行为**。几何与材质用例应覆盖以下行为。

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

### 3.15 装配契约、解释器与捕获凭据

`compileAssembly` 是唯一编译入口。装配图经解析、解释和组件解析后生成捕获产物，输入错误直接拒绝。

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
| 全片调色接线 | `packages/engine/postprocess/src/{mux,encode,index}.ts`、`packages/sdk/api/src/assembly-render.ts` | 编码滤镜链带 `lut3d`（`muxArgs` 的 `lutCube` → `-vf lut3d=`）：逐段施加与整片施加等价（同 LUT 同域）；只有计划声明了 film 作用域 LUT 才接上；**单段与分段两条路径都接**（`run.ts` 的分段分支走 `encodeFrames` 的 `grade`，单段分支走 `postprocess` 的 `grade`，两者同一个 `.cube`）；`renderArtifact` 读取产物绑定的作用链 |
| 层组调色与分层合成（EXT-04） | `packages/engine/compiler/src/color/grade.ts`（1.1.0 声明）、`packages/engine/schema/src/internal/{layer-ids,layer-capture}.ts`（层标识与产物绑定）、`packages/engine/compiler/src/{index,host-template}.ts`（分层合成页）、`packages/engine/runtime/src/{layers,render-segments,credential}.ts`（逐层捕获、续用、拒绝错配）、`packages/engine/postprocess/src/layers.ts`（逐层调色 → 按序合成） | LUT 资产 `fglut/1.1.0` 带 `layers`（`backdrop`/`three`/`pixi`/`dom` 的非空子集）；碰到显示参考层（`pixi`/`dom`）必须 `includesDisplayReference: true`（`E_GRADE_LAYERS_DISPLAY_REF`）；层集合与每页摘要绑在构建产物上（不可枚举，不进冻结凭据）；编译期按实际用到的层产出 `capture-pages/index.layer-<id>.html`（未声明层组时一个文件都不多产）；runtime 同段同绝对帧逐层捕获（`<段目录>/layers/<层>`），续用看层计划摘要与每层帧数（`segmentReuseVerdict` 的 `layers` 原因）；postprocess 逐层 `lut3d`（只改 RGB，源 alpha 由 `alphaextract`/`alphamerge` 保留）后按宿主 z 序 `overlay` 合成。捕获层标记用 `data-fg-layer`，与宿主数值轨道分开。只要 three 存在且调色涉及 three 或 backdrop，就为活动 three 实例启用透明捕获，空窗口逐帧验证透明，没有空窗口记 unproven。普通捕获留给门禁，最终合成帧用于编码和交付。合成输出每次新建唯一目录（`<base>`、`<base>-1`…，不复用、不删除已存在目录），调用方只认返回路径。链与分层绑定必须同时成立：一份有一份无时报 `E_GRADE_LAYERS_CHAIN_MISSING`／`BINDING_MISSING`／`BINDING_INCONSISTENT`／`BINDING_INCOMPLETE`；有分层绑定时必须校验产物上的原链（不回算掩盖缺链），无绑定时才回算并拒绝「有声明无绑定」；作用链在 run 内只解算一次 |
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

内部曝光采样按 plan.cuts 的 hard 帧拆镜，切点归新镜。单段编码和交付共用曝光结果，普通捕获仍供门禁。内部组合请求逐层独立采样后按层调色与合成。采样时间由编译页的专用位置传递，避免宿主把秒区间量化成整数帧。此路径只覆盖 SDR 捕获，不承诺 HDR 线性场景重建。

**曝光窗（默认关闭）**：`MOTION_BLUR_DEFAULT_ENABLED` 恒为 `false`，`assertMotionBlurAllowed` 对未授权请求抛 `E_MOTION_BLUR_NOT_AUTHORIZED`。窗口按整数帧的 `shutter` 比例取 `frame ± shutter/2`；只有镜头起点/终点/已声明停点裁窗，分片与局部导出边界不是参数，因此结构上不可能被当成裁窗理由；裁窗后权重归一（不因裁窗变暗），退化到 0 长时退回当前时刻单样本。采样是 `(frame, fps, shutter, shot)` 的纯函数，固定步长、固定相位、不抖动。

**素材与标签**：`model/scene/model-doc/animation/character/timeline/camera-plan/palette` 只按数据解释；`texture/environment/audio` 按媒体加载；`font` 按真实字体文件加载（只判扩展名、字节完整性与可执行内容；不要求许可声明、授权证明或审批）；`other` 是 schema 的合法「未分类」枚举，只走通用判据（哈希/大小/脚本），不因未分类被拒。带 `<script`／`javascript:`（ASCII 大小写不敏感）／带引号的内联事件处理器（`on*="…"`）的资产、声明 `extensionsRequired` 的 glTF、kind 与扩展名不自洽的条目都在规划期拒绝；字节级扫描不区分扩展名，二进制资产也扫。无标签 SDR 静帧按约定视为 sRGB 并标 `labeled:false`；带非 sRGB `iCCP` 的静帧明示不支持。视频颜色标记从码流读回（primaries/transfer/space 三项照 `encodeSpec`，range 必须 `tv`）。

**用例**：`UT-QC-03`（参考向量、透明黑、预乘、灰阶与通道单调、GLSL 与 TS 同源）、`UT-QC-04`（LUT 校验、三线性、作用链与拒绝）、`UT-QC-05`（曝光窗裁窗/采样/累加/默认关闭）、`UT-QC-06`（13 kind 支持表与分发判据）、`UT-QC-07`（合并日志由段明细派生）、`CT-QC-08`（真捕获浏览器：三模态色板、场景两路、留出向量、重复波动、错配反例、输出标签）、`CT-QC-09`（真 Chrome 曝光窗等价：静止/速度/裁窗/透明/清晰层/冷 seek）、`CT-QC-10`（场景 LUT 只改场景层；ffmpeg 全片 LUT 与三线性参考逐格对齐）、`CT-QC-11`（素材：哈希/缺失/字节数/脚本/扩展名/字体未声明）。

**未证**：U-A 未到，首版真实素材与字体范围、许可与随包分发未承诺。调色的生产声明面是**组件清单的 `assets[]`**（按内容认 LUT，不新增资产 kind）：装配图 本身不带 LUT 字段，
但组件可以把 LUT 资产随组件目录带出（清单声明 path/sha256/bytes/kind，G5 按同一口径判哈希与字节）。
全片调色臂**已接通单段与分段两条编码路径**（真 CLI + 真 Chrome + 真 ffmpeg 判据见 `CT-EXT-04-01`），
场景臂在无 three 实例时编译期拒（`E_GRADE_SCENE_NO_THREE`，`CT-EXT-04-02`）。层组通过独立捕获、逐层 LUT 和按宿主顺序合成实现。候选宿主的分层、遮罩和合成对照见 `CT-VECTOR-PAGE-01`，其中分层输入由测试直接指定，未覆盖完整 CLI。运动模糊限内部授权路径。峰值内存按捕获进程树各进程 VmHWM 求和，不能代表整机同时峰值。

### 3.17 结构证据、按需体检与安装检查（QP4）：内部记录、320 px 指标、诊断入口与安装态覆盖

**状态**：内部记录与体检都是**旁证**，不在渲染/创作主路径上、不进 fingerprint、不给门禁读；安装态覆盖证据是候选包（`0.1.1-local.13`）的取证结果，不表示已切生产入口。

| 落点 | 文件 | 拥有的事实 |
| --- | --- | --- |
| 内部结构记录 | `packages/engine/schema/src/internal/structure-record.ts` | 记录契约 `qps/1.0.0`：四栏（已证实／已声明未证实／未声明／不适用）、七节（实体、相机、操作、字幕、字号、合成时刻、输出摘要）、按「实例/实体 ID + 绝对帧」归并（同值去重、不同值记冲突且不择一，并**把该节降级为已声明未证实**；相机计划与镜绑定轨在装配编译时归并。R1 在装配输入端拒绝重复操作 ID。内部合并操作记录或同一操作窗口内的逐帧可见性见证时，读数不一致则写入冲突并降级。见 CT-EXT-03-01 和 UT-EXT-03-05）、产物绑定（不可枚举字段）、读回校验只认本版本 |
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

结构记录由正式装配入口 `compileAssembly` 与 `renderArtifact` 产出。**未证**：字幕轨与字号两节在候选声明面没有字段（`undeclared`），机器可证的只有「声明值」这一层；投影框与解析字号要等排版结果进编译。相机位姿在两条路之一成立：调用方提供可求解相机计划，或装配镜同时给出 `scale`（由镜绑定解出 `confirmed/solve`）；只有 `subject/reference` 没有 `scale` 时仍不产生位姿（已声明未证实）。首次可见的 `confirmed` 只在调用方**显式跑过见证**（双份渲染 + 整帧逐像素差）时成立；`compileAssembly` 自身不渲染，生产装配线仍产出 `declared-unconfirmed`。见证区分不开「完全遮没」与「未进入画面」，也不覆盖半透明目标的「透出多少」。

**安装包**除页面入口外，安装态适配器也需要 glyph-cells 与 vector-lanes 两个独立模块。外部安装测试直接运行 A04、A05 的正反例，检查像素与拒绝原因。包内随附 `SDK.md` 和 `DESCRIBE.json`，命令行和编程接口与仓内使用相同入口。额外组件根在装配图的 `roots.extras` 声明。

**A03 的边（本轮落地，安装态证据见 QP4 回执）**：装配镜可声明 `scale`（主体/参照高度、单位、取景比例）与 `view`（方向），`shot-camera.ts` 由此解出逐帧机位并让结构记录 camera 节变成 `confirmed(solve)`；声明了绑定曲线（`response.curve`）却没有 `scale` 会被 `E_ASM_R4_SCALE_MISSING` 拒绝。`response` 另有 `binds`（速度/高度）与 `source`（主体实例的数值输入，缺省等于 `binds`）：`response-track.ts` 按声明算出逐帧响应值并注入 `ctx.response`，尾迹长度/不透明度与材质自发光强度、粗糙度偏移由它驱动，组件不再自带封顶常量；绑定源不存在时 `E_ASM_R4_RESPONSE_SLOT_MISSING` 拒绝。随包 `shot.scale-flight`（three）画 1.0 单位参照杆、响应驱动的尾迹、固定位置的材质响应板与遮挡响应标记。仍不覆盖：真实三维附件（模型/贴图/环境，U-A 未到）、半透明与曝光窗里的遮挡整合（QP3-04）、三维物理尺度与真实米制的换算（声明 `unit` 只是单位标签，不做跨单位换算）；「声明改了画面必须变」只在调用方按 `auditResponseRealization` 自查时成立，引擎本身不重渲。

## 5. 规格与实现的一致性

### 5.1 核对方法

公开入口以 `packages/sdk/api/src/index.ts` 与 `packages/sdk/cli/src/index.ts` 为准。冻结字段用 `npm run spec:sync` 双向核对，组件字段由 `MANIFEST_CONSUMERS` 逐项登记。门禁输入依照 [gates](gates.md) §2 与 §5 核对。

### 5.2 差异登记

能当场统一的偏差直接修改所属规格和实现。确需保留的差异在下表记录，解决后移除。

| 文档约定 | 实现行为 | 当前取舍理由 | 统一条件 |
|---|---|---|---|

## 6. 测试策略（开发自测）

### 6.1 五层

| 层 | 目的 | 是否起浏览器 | 是否起 ffmpeg | 典型时长 |
|---|---|---|---|---|
| L1 单元 | 纯函数正确性（schema、消息格式、种子派生、帧差、主题求值、指纹比较） | 否 | 否 | `< 5s` |
| L2 契约 | 组件 manifest 契约、跨主题/跨题材、API 形状（brand、五动词） | 否（`declareOnly`） | 否 | `< 15s` |
| L3 门禁 | 在役 26 道门的必失败/必通过两侧 + 静默失败矩阵 | **是** | 部分（G17/G21） | `3–12 min`（无 3D，3 shard，见 §6.7） |
| L4 端到端 | 声明式 project → 编译 → 渲染 → 后处理 → 校验 → 交付 | **是** | **是** | `1–3 min`（2D）、`5–10 min`（3D） |
| L5 回归基线 | C1 逐位复渲、C3 对照报告、fingerprint 稳定 | **否（G22 已退役）** | 否 | 不再有 2× 成本 |

各层的执行入口与脚本清单只在 [AGENTS.md](../AGENTS.md) §3 维护，本表不复述。

**分层原则**：能用 L1 证明的不用 L3；L3 只证明「门禁会拦」，不证明「画面好看」。**任何一层都不允许用「跳过」当通过**——跳过必须产出 `status:'not-implemented'`的verdict 并进报告（架构 §6.1）。

**P1 收口后的入口变化（2026-12-09）**：默认 `npm test` 显式带上 `tests/e2e/asset3d.test.ts`（`E2E-ASM-3D-01`）——三维资产链路进默认套件，代价是默认套件需要真 Chrome；`npm run verify` 末尾追加 `npm run blender:verify`，跑的是 Blender 管线的**可移植层**（只读已提交产物的 sha256/字节数/GLB 结构，不需要 Blender，也不改变任何门禁判据）。完整管线自检（二进制、版本三元组、导出算子、最小场景导出、异常非零退出）挂在显式入口 `npm run blender:verify:full`，**不进默认流水线**：没有 Blender 的机器不该因此全红（CI 分层理由见 [design-3d-and-game](design-3d-and-game.md) 的 Blender 管线一节）。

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
| G7 | lint 的 error 分类与版本强相关 | `GT-G07-01..02`、`GN-G07-03`、`SIL-04` |
| G8 | `fonts.ready`/`__ready` 的行为是浏览器实现 | `GT-G08-01..03`、`GN-G08-04`、`GN-G08-05` |
| G11a/G11b/G11c | 参数是否被宿主接受、后端是否生效只能实测 | `GT-G11-01..09`、`GR-G11-02/03` |
| G12 | 日志措辞由宿主决定（X 类） | `GT-G12-01..04`、`GN-G12-05`、`GR-G12-01` |
| G14 | 帧数与命名由捕获路径决定 | `GT-G14-01..05` |
| G15 | mtime 间隔由真实写入决定 | `GT-G15-01..02`、`GN-G15-03` |
| G17/G21 | ffprobe/ffmpeg 的真实输出 | `GT-G17-*`、`GT-G21-*` |
| G28 | 候选版本探针 | `GT-G28-01..03` |
| **G3b** | 越权读计数只能渲中采集，静态扫不出来 | `GT-G03-08` |
| **G10** | `statfs` 可用空间与首帧实测大小都是本机事实 | `GT-G10-01..05` |
| **G23** | 归因读的是 L7 真实 `report.rules[]`，mock 后等于自证 | `GT-G23-01..03` |
| **G29** | 同一内容换主题时对照浏览器执行记录和真实目标像素 | `GT-G29-PIXELS` |

**不允许「用假 Chrome 代替」的用例**：以上任何一条都不得用 mock的`RenderEnv` 或 mock的`FrameSet` 充当验收；mock 只能用于**单元层**证明解析逻辑。

### 6.4 可 mock 的清单与 mock 覆盖范围

| 可 mock 的对象 | 允许用在 | 覆盖范围（mock 必须复现什么） | 禁止用在 |
|---|---|---|---|
| `ProcessRunner`（ffmpeg/ffprobe） | L1/L2；G17/G21 的**解析**单测 | 复现真实输出格式（用 `tests/fixtures/gates/g17/must-pass/ok.json` 抓的真实 JSON） | 门禁验收（`GT-G17-*` 必须真跑） |
| `spawnHyperframes` | `compiler` 相关单测（证明 argv 正确） | 返回可控 exit/log；不伪造帧文件 | G12/G14/G15 验收 |
| `fs`（stat/readdir） | G10/G15 的边界单测（粗粒度 mtime、磁盘不足） | 复现 `granularityNs`、可用空间、缺号 | `SIL-03`（必须真 mtime） |
| `Chrome launcher` | G11a（纯配置判定） | 复现路径变量优先级 | G11b（必须真探针） |
| 时钟 | G15 的 mtime 场景 | 复现 `stallGapMs` 间隔 | 其余全禁 |

**三条禁止**（每条都对应一次评审中发现的失败）：

| 禁止 | 理由 | 违反后果 |
|---|---|---|
| mock 门禁本身 | 架构 §6.7：fixture 必须真的经过待验行为 | 门禁写成「什么都拦」也能全绿 |
| mock 像素 | G18–G20 的判据是像素，mock 后无法证明真实帧上有效（架构 §7.3 的「自动切点未标定」） | 色差/切点在真实帧上误报不会被发现 |
| mock fingerprint | 无法证明实际参数一致 | 只能验证比较函数 |

### 6.5 fixture 约定

| 目录 | 用途 | 约定 |
|---|---|---|
| `tests/fixtures/gates/<gateId>/must-fail/` | 该门必须失败 | 至少 1 个；文件名以 `ruleId` 末段命名，如 `HOST-ROOT-COUNT/` |
| `tests/fixtures/gates/<gateId>/must-pass/` | 同类合法输入必须通过 | 至少 1 个；覆盖「豁免通道合法值」 |
| `tests/fixtures/gates/<gateId>/positive-*` | 正向信号 | 记录工具版本和采集命令，合成样本单独标记 |
| `tests/silent/assembly.test.ts` | 装配静默故障 | 直接检查装配产物与门禁观测 |
| `tests/fixtures/plans/*.json` | 冻结 plan 样本 | 用于 G30 兼容与 G4 重算；不含时间戳 |
| `tests/fixtures/pixels/*.png` | 小尺寸像素基准 | 扩散抖动用手算棋盘对照 |
| `tests/fixtures/browser/<harness>/index.html` | 页面级 harness | 探针专用；每个 harness 只验证一个就绪信号（当前只有 `smoke2/`，HTML 在 harness 子目录里） |

`tests/fixtures/gates/g12/positive-log.json` 中 captured 是实际宿主日志片段，syntheticErrors 仅测匹配逻辑。UT-FIX-01 核对锁定版本和 trace 解析，无法证明宿主会触发每个错误。

### 6.6 回归基线与 C1 口径

装配默认只渲一次，不提供登记基线入口。单次开发报告不能证明跨次逐位一致。

### 6.7 CI 执行与耗时

`src/tooling/scripts/ci-full.mjs` 定义执行顺序。开发自测保留退出码、用例数和耗时。阶段失败后按 [AGENTS.md](../AGENTS.md) §7.2 只复查发生变化的输入。

### 6.8 覆盖范围

契约测试检查字段与入口，门禁测试同时覆盖合法和非法输入，静默故障测试检查成功退出却产生错误画面的场景。成片结论需要实际解码证据。

### 6.9 逐格画面比对

同一次报告固定参考图、分辨率、网格原点、采样点、背景判定和色彩空间。以所有格的可见结果计算轮廓交并比、漏画格和多画格；在共同覆盖的格上另算通道误差、容差内格数及分母。单独报告整图与局部结果，记录不可比较的区域。参考图只供对照，不导入生产画面的几何或调色数据。

## 7. 项目配置与证据边界

全局阈值取自 `packages/engine/schema/src/threshold-defaults.ts`，项目配置见 §1.4。没有配置的待定值保持空，缺阈值和缺观测分别报告。开发检查不能据此认定交付合格。产品边界见 [non-goals](non-goals.md)。
