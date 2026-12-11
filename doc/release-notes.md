# Release notes

本页记录面向调用方的行为变化与兼容提醒。当前仓库仍为 private；标为 Unreleased 的内容是发布草案，不表示已经对外发布。

## Unreleased

### 捕获接纳需要编译凭据（候选装配线）

`compile` / `compileAssembly` 产出的 BuildArtifact 现在带一枚不透明捕获凭据（不可枚举字段，不进 fingerprint / run-manifest）。`renderArtifact` 在接纳时重算约束、组件 bundle、vendor、资产字节与宿主页摘要，任一不符即抛 `RefuseError`：`E_CAPTURE_CREDENTIAL_ABSENT`（产物不是本仓库编译产出）或 `E_CAPTURE_CREDENTIAL_MISMATCH`（编译后被替换）。该拒绝不是门禁裁决，`--force` / waiver 不能放行。分段续渲的段元数据新增 `credentialDigest`，缺该字段的旧段不续用（重渲该段，不把来历不明的帧当成功）。既有产物需重新编译后再捕获。

### CLI 新增 `--assembly`（候选装配图）

`framegantry <render|preflight> --assembly <file>` 读取独立版本线 `qpa/1.0.0` 的装配图，经生产 resolver 编译并（render 时）捕获。图不可解释返回 11（F3，`reason` 为 `E_ASM_*`，带阶段/组件版本/声明指针），旗标互斥或输入不是 JSON 返回 20；成功也只返回 12（候选链不跑发布门禁，不产出发布合格结论）。该开关与 `--project`/`--stdin`、`--components-dir`/`--primitive`、`--range`/`--segments` 互斥。生产入口与退出码语义未改。

### SDK 本地 tarball 直接使用随包组件与主题

SDK 根据自身安装位置解析包内 `components/`，外部工程不再需要手工复制内置组件。工程自己的 `components/` 与主题文件优先；缺失的组件或主题由包内内容补充。工程目录没有 `packages/engine` 源码也可调用 SDK 流程。该说明是本地包行为记录，不表示仓库已对外发布。

### 栅格通道增加连续材质合成

组件可在 mount 期使用 `opts.authoring.solve.ribbon(scene)` 把具名锚点、宽度曲线和相对附着位置展开为轮廓。已有 raster 通道的组件可通过 `opts.raster.compositeMaterials(scene)` 合成色标、遮罩、开口、定向补光和接触阴影，并通过 `opts.raster.inspectMaterials(scene, layerId)` 检查指定层的可见覆盖贡献。详见 [development](development.md) §3.13.1。

### 阶段实现归位至 engine owner，SDK 根仅保留流程入口

S1–S9 的归一化、解析与计划、gate 映射、分段策略/渲染、编码、作者文档解析、PlayDoc 装配和颜色 token 转换由对应 engine 包拥有。SDK 根不再暴露这些内部阶段 helper，也不再转发 `encodeFrames`；使用方应调用 SDK 高层流程入口。`RunManifest` 与 `OutputArtifact` 等跨层契约仍归 schema。`checkDoc` / `assertDoc` 的唯一用户入口归 SDK；`@framegantry/authoring` 不再额外导出 `checkDoc`。

### 移除遗留的确定性原语转发与 authoring 类型别名

`@framegantry/compiler` 不再导出 `det.*` 的转发符号；调用方应从 `@framegantry/det` 导入确定性函数。`@framegantry/authoring` 不再导出 `MotionDoc` 别名，运动求解入参类型为 `MotionDocLike`。这两项均移除旧入口，不提供过渡别名。

### Project timeline 节点支持 rect

Project 的 `timeline[]` 节点可选声明 `rect: { x, y, w, h }`，以合成画幅像素定位实例；该值传入对应 RenderPlan 组件并供栅格面板解析。旧项目不需要迁移数据，缺省仍按整帧渲染；SDK 契约版本由 0.2.0 升至 0.3.0。

### ModelDoc 工具名单缺省时 fail-closed

`ModelDoc.tool` 现在必须属于注入的 authoring 工具名单。`createModelDoc()` 未收到 `toolNames` 时名单为空，因此任何已声明的 `tool` 都会在 `validate` / `build` 阶段以 `E_MODEL_TOOL_UNKNOWN` 拒绝；不含 `tool` 的 ModelDoc 不受影响。编译宿主会注入 authoring 派生名单；直接调用者如需使用 `tool`，必须显式提供名单，或删除该字段。

这项变化只闭合名称校验，不执行 `params` 中声明的求解工具。此前未注入名单时可接受未知工具名的调用方，需要按上述规则调整。此说明尚未发布。
