# 从装配文档到成片

一段视频由装配文档描述时间、层次与内容。组件清单声明每个节点能接受的输入，主题提供外观。编译器把这些声明落实为宿主页面，运行时采集帧，后处理生成最终输出。

```mermaid
flowchart TD
  input[装配文档和质量参数] --> compile[解析组件、主题和资产]
  compile --> plan[渲染计划与捕获凭据]
  compile --> page[宿主页面与资源]
  plan --> capture[浏览器捕获]
  page --> capture
  capture --> png[帧序列与运行记录]
  png --> finish[图层合成与调色]
  finish --> frames[最终帧目录]
  frames --> encode[混音与编码]
  encode --> media[成片]
  png --> checks[检查报告]
  media --> checks
```

## 谁负责什么

画面能力层提供组件、主题和原语。渲染内核层负责求解、编译、捕获与封装。SDK 负责把它们连接成调用入口。校验器独立读取产物，检查模块把观测转换成结果，不反向修改帧。包目录与这些职责的对应关系见 [代码地图](packages.md)。

## 编译时保留哪些区别

[装配解释器](../../packages/engine/compiler/src/assembly.ts) 校验装配版本、组件根、实例路径、槽位、图层与相机。`compileAssembly` 生成 [渲染计划](../reference/contracts.md)、页面产物和捕获凭据。相同组件可在不同时间出现，模块摘要可以相同，实例路径和局部帧仍须分别计算。

[宿主页](../../packages/engine/compiler/src/host-template.ts) 负责组合根、媒体标识、时间线、初始绘制和就绪承诺。组件通过 `mount` 准备资源，`drawAt` 消费给定帧。布局、字体和资源尚未就绪时不能把空白截图报告成有效首帧。

## 执行与资格

[SDK 编排](../../packages/sdk/api/src/quality.ts) 在 `preflight` 时只进行静态检查。普通渲染核对实际组件与帧。开启 `check` 后按阶段收集 [质量证据](../quality/evidence.md)，出现阻断时不再启动下游阶段。`auditPublication` 独立检查交付记录。

最终帧、媒体、诊断和发布资格各有用途。`inspectFilm` 读取现有成片，不产生发布决定。需要可重复产物时查 [捕获与复现](../rendering/capture.md)。

[返回文档目录](../README.md)
