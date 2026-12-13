# 捕获、分段与复现

## 确定时间和环境

- 取帧以 `fps` 和绝对帧为基准。局部帧等于绝对帧减实例起点。镜头声明的闭区间和编译后实例的半开区间不能混用。
- [启动参数构造器](../../packages/engine/runtime/src/argv.ts) 负责把帧区间转换成宿主接受的时间值，固定严格模式和截图路径。分段与子帧采样都从这里构建参数。
- [浏览器选择](../../packages/engine/runtime/src/chrome-lock.ts) 按 `HYPERFRAMES_BROWSER_PATH`、`PRODUCER_HEADLESS_SHELL_PATH`、`PUPPETEER_EXECUTABLE_PATH` 的顺序处理路径。检查最终选中的版本与宿主日志，避免探针和实际捕获使用不同环境。
- 多 worker 对照需要显式允许 `--env-drift`。声明环境偏离后不得沿用基准环境的合格结论。

## 分段与续渲

高层入口的选项与示例见 [SDK 手册](../../packages/sdk/api/docs/assembly-sdk.md)。分段捕获遇到进程失败、帧号缺失或图层不完整时停止，不写入该段完成凭据。复用前还要检查原日志和并行配置。处理完成后由引擎按绝对帧顺序汇总，统一执行检查和封装。

[分段规划](../../packages/engine/runtime/src/segments.ts) 检查边界、顺序、覆盖与切点。[捕获执行器](../../packages/engine/runtime/src/render-segments.ts) 用绝对帧调度，逐段记录证据。续渲前核对 [捕获凭据](../../packages/engine/runtime/src/credential.ts) 和盘上帧。即便帧数相同，页面摘要或分层集合改变也不能复用。

保留每段的日志来源。复用帧但没有原日志时，不得把缺少错误记录解释为本次没有发生错误。静默检测同时观察落盘帧与宿主进度。等待渲染锁与渲染中停滞应分开诊断。

## 如何比较两次运行

先对比 [指纹字段](../../packages/engine/schema/src/fingerprint.ts) 中参与比较的内容，再检查相同帧的像素。相同声明不保证运行环境相同。改变浏览器、驱动、并行度、尺寸或后端时，记录变更，并把结果限定在对照条件内。

对于镜头随机跳转，单独捕获目标帧并与顺序播放结果对照。端点误差先检查秒与帧的转换，间歇性差异先检查异步资源和跨帧累积状态。

[返回文档目录](../README.md)
