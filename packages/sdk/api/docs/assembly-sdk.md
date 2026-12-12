# FrameGantry SDK 1.0（候选，只读安装自述）

本文件随包安装，描述 **qpa/1.0.0 装配契约** 这一个入口。引擎事实（阶段、求解级别、原子目录、字段与空值口径）以包内运行时生成的 `DESCRIBE.json` 为准（由 `describe()` 的同一份数据导出），本文不复制它。

## 入口

- 唯一 CLI：`framegantry <render|preflight> --assembly <file.json> [--out <dir>] [--json]`；`inspect` 是显式诊断，不是入口。
- 唯一 SDK 面：`compileAssembly`（强制候选面）/ `renderArtifact` / `buildHyperframesArgv` / `inspectFilm` / `describe` / `checkDoc` / `loadTheme` / `SdkError` / `RefuseError` / `InternalError`。
- 没有 `--project` / `--stdin` / `--components-dir` / `--primitive`；没有发布门禁编排（候选装配链只返回 12）。
- 退出码：0 体检完成；11 图不可解释/被移除组件；12 捕获成功但不可标合格；20 用法错；13 成片不可解码（inspect）。

## 根优先级

**工程根 = 当前工作目录（`process.cwd()`），不是装配图文件所在目录**（候选 CLI 与旧 Project 入口同一条口径；实测从别的目录用同一份装配图渲染会报 `E_ASM_COMPONENT_MISSING`）。

1. 装配图 `roots.extras`（相对工程根解析；必须落在工程根内部；只补充、不覆盖；同 id 冲突即拒绝）。
2. 工程根的 `components/`（如存在）。
3. 随包根 `node_modules/@framegantry/sdk/components`。

装配图不在当前工作目录时，组件不会从装配图旁边找：请在工程根目录运行，或把装配图移到工程根，或把项目组件根写进 `roots.extras`（同样必须在工程根内）。3D/游戏/主题不改变上述顺序；旧 Project 输入不再解析。

## 组件表达

- 一个节点 = `{ path, component:{id,version}, stage, slots?, children?, startFrame?, durationFrames?, rect? }`；`path` 在树内唯一。
- `slots` 键必须在该组件清单 `inputs` 里；类型/范围在声明期拒绝（未知键不静默忽略）。
- `children` 只用于清单声明了容器的组件；实例路径按树位置规范化。
- 被移除的旧组件：见包内 `components/registry/rejected.json`（id、原因、缺哪个原子、归属工作项）；引用即 11。

## 帧、时间与坐标

- `composition.durationFrames` 是绝对帧数；`fps` 唯一来源是计划。
- 实例 `startFrame` 是绝对帧起点，`durationFrames` 是长度；镜头的 `from/to` 是绝对帧闭区间（响应窗口同为闭区间）。
- 组件 `ctx.frameIndex` 是**实例内**偏移；`filmTime` 是绝对秒。
- 坐标单位：DOM 为合成画幅像素；three 为声明场景单位（`scale.unit` 只是标签，不做米制换算）。

## 资产与主题

- 资产由 `manifest.assets[].path` 声明，`ctx.asset(logicalPath)` 取用；未声明即拒绝。
- 外观只来自主题 token；候选面不向组件暴露宿主元素或作者 raw，DOM 内容只能经 `ctx.dom` 的盒子声明（`box/text`），three/pixi 仍经 `opts.three` / `opts.pixi`。
- 主题来自 `components/themes/<id>`；覆盖只接受 token 名。

## 阶段与空值

- 阶段由清单 `modality/capabilities` 决定；three 需要 `requiresThree`。未知阶段不换臂。
- 求解级别 `solve.level` 的字段与预算见 `DESCRIBE.json`；解不出时不回落默认值。
- 缺声明写 `null`/未声明，不填 0。

## 拒绝与诊断

- 装配拒绝抛 `RefuseError`（`E_ASM_*` / `E_COMPONENT_REMOVED`），CLI 退出 11，并给声明内指针与替代建议。
- 成功也只返回 12（`status:"unverified"`、`deliverable:false`）；不产生发布合格结论。
- `inspect --media <film>` 只读成片：0 完成 / 20 用法 / 13 不可解码；不改出片、不给门禁。
