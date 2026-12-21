# 捕获、分段与复现

## 确定时间和环境

- 取帧以 `fps` 和绝对帧为基准。局部帧等于绝对帧减实例起点。镜头声明的闭区间和编译后实例的半开区间不能混用。
- [启动参数构造器](../../packages/engine/runtime/src/argv.ts) 负责把帧区间转换成宿主接受的时间值，固定严格模式、硬件浏览器参数 `--browser-gpu` 和截图路径。分段与子帧采样都从这里构建参数。
- [浏览器选择](../../packages/engine/runtime/src/chrome-lock.ts) 按 `HYPERFRAMES_BROWSER_PATH`、`PRODUCER_HEADLESS_SHELL_PATH`、`PUPPETEER_EXECUTABLE_PATH` 的顺序处理路径。显式指定的程序探测失败时保留路径和原始错误。没有覆盖值时优先使用已缓存的锁定版本。已选路径只在捕获子进程中生效。实际版本取宿主启动行，缺少启动证据时版本和路径均记为 `unknown`。
- 多 worker 对照须通过引擎 `RenderOptions.envDrift` 明示允许环境偏离。声明环境偏离后不得沿用基准环境的合格结论。

## 分段与续渲

[分段规划](../../packages/engine/runtime/src/segments.ts) 检查边界、顺序、覆盖与切点。[`@framegantry/runtime` 的 `renderArtifact(artifact, plan, options)`](../../packages/engine/runtime/src/render-segments.ts) 用绝对帧调度，逐段记录证据。续渲前核对 [捕获凭据](../../packages/engine/runtime/src/credential.ts) 和盘上帧。即便帧数相同，页面摘要或分层集合改变也不能复用。

分段独立记录退出码、信号、主帧摘要、各层证据、日志摘要与运行环境。仅当宿主正常退出且出帧齐全才写入完成凭据。复用时预探测当前浏览器和设备，与实际捕获记录逐段核对。缺失日志、内容改变或设备不同都需要重新捕获。静默检测同时观察落盘帧与宿主进度。等待渲染锁与渲染中停滞应分开诊断。

## 排查证据不全

- `FG_LOG_DAMAGED` 指出日志文件、首个损坏行和该通道损坏条数。有效实例仍参与核对。主题与求解降级事件全部损坏时按缺证据处理，不会报告零违规。
- `watch.malformedHeartbeat` 记录首个损坏心跳的位置。跨批次的半行等待下次读取，零帧或反复报告相同帧数都不延长停滞时限。独占进程锁等待与渲染停滞分别记账；排队仍计入总预算。
- `FG_SEGMENT_DAMAGED` 指明损坏的段元数据或帧。文件读取失败、图层验证错误和内部异常仍保留原始原因。
- 探针的 `fonts.families[].loadError` 保存主动加载失败的原因，同时保留字体的 `status` 和 `checkOk` 供回退检查。

## 如何比较两次运行

先对比 [指纹字段](../../packages/engine/schema/src/fingerprint.ts) 中参与比较的内容，再检查相同帧的像素。相同声明不保证运行环境相同。改变浏览器、驱动、并行度、尺寸或后端时，记录变更，并把结果限定在对照条件内。

对于镜头随机跳转，单独捕获目标帧并与顺序播放结果对照。端点误差先检查秒与帧的转换，间歇性差异先检查异步资源和跨帧累积状态。

[返回文档目录](../README.md)
