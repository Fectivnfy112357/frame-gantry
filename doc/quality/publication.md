# 交付证据契约

`PUB` 是[引擎检查注册表](../../packages/engine/gates/src/registry.ts)保留的阶段，不是产品发布入口。调用方注册规则后，把实际收集的 [`GateContext`](../../packages/engine/gates/src/index.ts) 交给 `await runGates('PUB', ctx)`。引擎不代运行捕获、不补造证据、不发布内容，也不判定素材授权。

如果只需核对一次捕获产出的 MP4，使用[媒体接纳流程](../rendering/media.md#选帧与交付核验)。`queryDelivery` 的 `accepted` 表示对应请求的回执与核验已被接纳。此处的 `PUB` 另行检查组件、依赖、浏览器、契约和运行清单，不能用该状态填补缺项。

## 组件定义证据

依据为入库报告、组件与槽值、组件索引。

[G25](../../packages/engine/gates/src/publish/component-publication.ts) 核对调用方的清单、实际消费方、索引、构建输入和模块摘要。要求对照时，应有两种主题和两种实质不同的内容；现在没有内置组件库替调用方产生报告。

## 依赖回归

依据为依赖变更。

[G27](../../packages/engine/gates/src/publish/dependency-regression.ts) 对照明确基线和锁文件差异。触发检查时，调用方提供的 `publish.regressionReport` 需要真实覆盖顺序复渲、独立 seek、规格核验和 Validator；不能用静态检查输出代替。

## 候选浏览器

依据为浏览器回归、锁定工具。

[G28](../../packages/engine/gates/src/publish/browser-upgrade.ts) 检查候选浏览器的实际探测、后端、捕获及回归。缺项和失败分别归为 `G28/REPORT-INCOMPLETE` 和 `G28/REPORT-FAILED`。

## 主题隔离

依据为执行和主题对照、主题覆盖、入库报告、主题源码检查。

[G29](../../packages/engine/gates/src/publish/theme-isolation.ts) 从组件和样式的主题使用、本次执行摘要及实际换主题的像素对照判断隔离。主题声明本身无法证明执行时读取了主题。证据和豁免登记统一使用仓库相对路径，目录分隔符为 `/`，例如 `components/layouts/badge/src/index.ts`。

## 契约版本

依据为契约版本。

[G30](../../packages/engine/gates/src/publish/contract-version.ts) 对照冻结快照、运行时 schema、字段说明和[版本记录](../reference/releases.md)。检查绑定的是引擎契约，不代表本仓保留 SDK 发布流程。

## 交付证据

依据为渲染事件、预期检查、渲染指纹、运行清单。

[G31](../../packages/engine/gates/src/publish/delivery-evidence.ts) 以原计划核对摘要、画幅、帧率、种子、阈值和输入，再从[捕获返回值](../../packages/engine/runtime/src/index.ts)核对环境、退出状态和帧数。后续未执行只能记录为未执行；强制放行、环境漂移与故障注入不会变成合格。未观测的设备身份与字体回退保持缺失。

[返回文档目录](../README.md)
