# 页面就绪与帧捕获

环境和资源探测通过后才启动捕获。运行结束后再核对实际使用的后端、帧和日志。

## 字体与资源就绪

等待页面就绪承诺、图片与字体。字体集合就绪后，还要逐族检查加载状态与可用性。失败时查 `probe.json` 中的字体和请求记录。

依据为页面探针。

实现见 [resource-readiness](../../packages/engine/gates/src/probe/resource-readiness.ts)。

## 浏览器与运行环境

启动前检查锁定版本与实际参数。探针检查浏览器和 WebGL。捕获后读取真实启动标志与捕获模式。各阶段单独提供证据。

依据为页面探针、渲染事件、启动参数、环境要求、锁定工具。

实现见 [capture-arguments](../../packages/engine/gates/src/pre/capture-arguments.ts)、[toolchain-versions](../../packages/engine/gates/src/pre/toolchain-versions.ts)、[browser-backend](../../packages/engine/gates/src/probe/browser-backend.ts)、[captured-backend](../../packages/engine/gates/src/mid/captured-backend.ts)。

## 宿主退出与日志

核对退出码、信号、错误事件、就绪超时和动态文字缺字。退出码为零也可能包含失败事件。日志缺失时保留缺证据结论。

分段运行时 G12 按每段独立日志的事件边界核对对应任务的编译页面摘要。一个段内混入其他任务的摘要、跨段复用同一任务或摘要不符均阻断。某段没有编译页面时保留缺证据结论。

依据为渲染日志、进程结果、渲染事件。

实现见 [render-log](../../packages/engine/gates/src/mid/render-log.ts)。

## 帧序列完整性

核对有效帧数、输出尺寸和声明的重复渲染约束。多帧、少帧、错误尺寸都要定位到具体产物。

G14 对声明逐帧渲染的 Three 实例按绝对帧去重，要求覆盖整个半开活跃区间。缺帧或任一页累计绘制与渲染数不符均阻断，重复定位无法抵消缺口。缺少观测通道时保留缺证据状态。旧日志没有帧号，只能检查最后一条累计值。

依据为帧像素、切点声明、跨页绘制覆盖。

实现见 [frame-integrity](../../packages/engine/gates/src/mid/frame-integrity.ts)。

## 渲染进展

同时观察落盘、结构化心跳与捕获进度。只接受更大的完成帧数。用户级渲染锁可能只通知一次，等待期间仍计总预算，管线启动后恢复停滞检测。G15 只计算同一段内相邻文件的修改时间差，跨段暂停不计入帧间隔。每次捕获另有独立于文件时间的进程监控。

依据为文件修改时间、环境要求、捕获进展。

实现见 [render-progress](../../packages/engine/gates/src/mid/render-progress.ts)。

[返回文档目录](../README.md)
