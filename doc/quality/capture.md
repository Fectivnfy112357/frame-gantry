# 页面就绪与帧捕获

调用方使用 [`probePage`](../../packages/engine/runtime/src/probe.ts) 探测页面就绪，用 [`renderArtifact`](../../packages/engine/runtime/src/render-segments.ts) 捕获，并经实际反馈核对后端、帧和日志。先取就绪和工具证据，再开始正式捕获；捕获日志中的后端信息不能由探针结果替代。

## 字体与资源就绪

从编译结果取 `artifact.entry` 和 `fontFamilies`，传给 `await probePage({indexHtml:artifact.entry,readinessTimeoutMs,families:fontFamilies,requiresThree})`。含 Three 时传 `requiresThree:true`，此时探针要求 WebGL2。等待页面就绪承诺、图片与字体。字体集合就绪后，还要逐族检查加载状态与可用性。失败时查探针返回的字体状态、未完成请求和就绪错误；若调用方将该结果落盘，再按证据引用定位文件。

依据为页面探针。

实现见 [resource-readiness](../../packages/engine/gates/src/probe/resource-readiness.ts)。

## 浏览器与运行环境

启动前检查锁定版本与实际参数。探针检查浏览器和 WebGL。捕获后读取宿主启动标志与捕获模式。只有使用 WebGL 的页面才要求实际上下文记录。Three 和 Pixi 以 `__renderSdk:graphics` 上报实例、设备、厂商和版本。仅有硬件启动参数不足以证明实际使用硬件。要求硬件而实际软件回落、设备冲突或缺观测时，按对应规则报告，不能用启动参数或另一页面的观测放行。各阶段单独提供证据。

依据为页面探针、渲染事件、启动参数、环境要求、锁定工具。

实现见 [capture-arguments](../../packages/engine/gates/src/pre/capture-arguments.ts)、[toolchain-versions](../../packages/engine/gates/src/pre/toolchain-versions.ts)、[browser-backend](../../packages/engine/gates/src/probe/browser-backend.ts)、[captured-backend](../../packages/engine/gates/src/mid/captured-backend.ts)。

## 宿主退出与日志

核对退出码、信号、错误事件、就绪超时和动态文字缺字。退出码为零也可能包含失败事件。日志缺失时保留缺证据结论。

依据为渲染日志、进程结果、渲染事件。

实现见 [render-log](../../packages/engine/gates/src/mid/render-log.ts)。

## 帧序列完整性

先对照 `first.frames.count`、`first.frames.naming.gaps` 与分段范围。非零起点仍从文件序号 1 编号。核对有效帧数、输出尺寸和声明的重复渲染约束。跨页面和多 worker 时通过绝对帧号核对每个实例的绘制覆盖，证据仅来自本次产物。重复定位不会补齐缺帧或覆盖已有的绘制失败。多帧、少帧、错误尺寸都要定位到具体产物。

依据为帧像素、切点声明。

实现见 [frame-integrity](../../packages/engine/gates/src/mid/frame-integrity.ts)。

## 渲染进展

同时观察落盘进展、宿主 trace 与 capture 的单调进度。落盘间隔过长但监控正常完成时不重复判定停滞。没有足够监控证据则返回缺证据。停滞时保留最后进展及时间间隔，区分等待锁和真正停止出帧。

项目锁按周期打印提示，账号渲染槽仅在持有者变化时打印。排队时保留任务总时限。观察到流水线启动、帧数心跳或首帧落盘就结束排队计时，后续锁提示不能重置静默计时。普通浏览器日志和等待字体不算渲染槽提示。

依据为文件修改时间、环境要求、捕获进展。

实现见 [render-progress](../../packages/engine/gates/src/mid/render-progress.ts)。

[返回文档目录](../README.md)
