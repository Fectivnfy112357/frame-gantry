# 从装配文档到成片

当前没有打包 SDK 或项目命令行。调用方提供装配、组件根、主题及资产，并在下列阶段显式传递计划和产物。引擎不会替调用方挑选内置项目或组件。

| 顺序 | 源码入口 | 输出与边界 |
|---|---|---|
| 1. 编译 | [`compileAssembly`](../../packages/engine/compiler/src/assembly.ts)，页面组装见 [compiler](../../packages/engine/compiler/src/index.ts) | 验证装配和组件根，解析槽位、引用、时间窗、图层和相机，生成计划、宿主页面、资产和捕获信息 |
| 2. 绘制和取帧 | [浏览器宿主](../../packages/engine/compiler/src/host-template.ts)、[`renderFrames`](../../packages/engine/runtime/src/index.ts) 和 [分段捕获](../../packages/engine/runtime/src/render-segments.ts) | 等待页面就绪，驱动明确的帧或采样时刻，采集实际帧和捕获日志 |
| 3. 合成和编码 | [`postprocess`](../../packages/engine/postprocess/src/index.ts) | 用提供的帧与时间数据合成、调色、混音和编码；没有输入不能假定成片成功 |
| 4. 检查 | [`validateOutput`](../../packages/engine/validator/src/index.ts) 和 [gates](../../packages/engine/gates/src/index.ts) | 对输入、运行产物和证据给出结论；不修改源帧，也不替代发布授权 |

## 编译时保留的边界

相同组件可复用模块源码，不共享实例身份、局部时间或运行资源。着色器、栅格、矢量和三维适配器属于浏览器宿主；定义输入和选择消费行为属于调用方。组件查找和主题声明见 [外部组件与主题](../guides/components.md)。

缺失资产、无效引用、页面未就绪、图形上下文不符或媒体阶段失败，都应在所属阶段暴露，不能拿空帧或不完整媒体冒充完成。见 [捕获与复现](../rendering/capture.md) 与 [质量证据](../quality/evidence.md)。

[返回文档目录](../README.md)
