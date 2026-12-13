# FrameGantry 发布说明

## Unreleased

当前版本用于本地开发，尚未对外发布。

### 装配与运行

- CLI 和 SDK 接受 `qpa/1.1.0`。项目组件根写入 `roots.extras`。安装包提供 `framegantry` 命令、内置组件和主题。
- `preflight` 编译并执行静态检查。`render` 默认输出 PNG 序列，`--format mp4` 追加封装，`--check` 启用完整开发检查。SDK 使用 `compileAssembly` 与 `runAssembly`，底层捕获接口为 `renderArtifact`。
- `inspect` 与 `inspectFilm` 按需诊断成片。`describe` 查询支持范围，`checkDoc` 校验声明文档。

- 原语目录与实现不一致时，SDK 报 `E_PRIMITIVE_CATALOG_MISMATCH`。按错误码分支的调用方应使用该名称。

### 质量与证据

- `--quality` 提供项目预算、实例隔离、颜色、音轨和网点设置。字段见 [开发规格](development.md) §1.4。
- 同一组件的不同实例独立统计颜色，探针按实际声明的字体族检查加载状态。组件声明与执行记录冲突会阻断，失败时保留已有检查结论。
- `verdicts.json` 记录检查明细。发布审计单独调用 `auditPublication`，按阶段与编号核对证据。更新组件后用 `npm run registry:contracts` 生成双主题、双内容对照。
- 检查阻断返回 10，装配拒绝返回 11，开发结果返回 12 并保持 `deliverable: false`。完整返回值见 [架构](architecture.md) §4.3。

### 画面与音频

- 调色后帧序列由 `framesDir` 指定。编码使用明确的色彩标记和 limited range。透明层按实例隔离，分段日志合并后保留各段记录。
- `atom.dither` 支持有序抖动、Floyd–Steinberg 误差扩散与渐变。材质、字体覆盖、曝光和捕获凭据边界见 [开发规格](development.md) §3。
- 多轨先混音再处理响度，短音轨补静音至视频末尾。音频质量依据最终成片的解码结果判断。
