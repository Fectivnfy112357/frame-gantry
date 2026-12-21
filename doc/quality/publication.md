# 交付证据契约

`PUB` 是[引擎检查注册表](../../packages/engine/gates/src/registry.ts)保留的阶段名，不是产品发布入口。调用方如需核对交付记录，注册规则后以已收集的 [`GateContext`](../../packages/engine/gates/src/index.ts) 调用 `runGates('PUB', ctx)`。该阶段不代调用方运行捕获、补造缺失证据或发布内容，也不判定素材授权。

| 检查 | 核对什么 | 实现 |
|---|---|---|
| G25 组件定义证据 | 调用方定义的清单字段、实际消费方、索引、版本化构建输入与模块摘要；交叉对照至少两种主题和两种实质不同的内容 | [component-publication](../../packages/engine/gates/src/publish/component-publication.ts) |
| G27 依赖回归 | 声明基线和锁文件差异；依赖变更时核对回归记录实际覆盖的行为 | [dependency-regression](../../packages/engine/gates/src/publish/dependency-regression.ts) |
| G28 候选浏览器 | 候选版本真实设备、后端与捕获模式的观测及回归结果 | [browser-upgrade](../../packages/engine/gates/src/publish/browser-upgrade.ts) |
| G29 主题隔离 | 源码、样式、执行摘要、真实令牌读取与同内容换主题的像素结果 | [theme-isolation](../../packages/engine/gates/src/publish/theme-isolation.ts) |
| G30 契约版本 | 冻结快照、运行时 schema、字段说明和[版本记录](../reference/releases.md)的一致性 | [contract-version](../../packages/engine/gates/src/publish/contract-version.ts) |
| G31 交付证据 | 计划、实际运行结果和指纹相符；核对阶段执行集合、因阻断跳过的检查、强制、豁免和资格声明 | [delivery-evidence](../../packages/engine/gates/src/publish/delivery-evidence.ts) |

## 依赖和浏览器对照

G27 和 G28 的回归证据分别提交。触发检查时，报告总状态与 `sequentialRerender`、`seek`、`spec`、`validator` 四项都须为 `pass`，不能由锁文件、启动成功或静态检查输出代替。候选浏览器报告缺项触发 `G28/REPORT-INCOMPLETE`；形态错误或有失败触发 `G28/REPORT-FAILED`。

## 核对运行记录

以原计划复查摘要、画幅、帧率、种子、阈值与输入，再用本次捕获返回的环境、退出状态和帧数核对指纹。调用方可从[捕获返回值](../../packages/engine/runtime/src/index.ts)取观测字段。后续未执行只能记录为未执行，不能把正式证据集合改小来消除缺项。强制放行、环境漂移和故障注入不能标记为合格；未观测的字体回退与设备身份保留缺失，不填臆造值。

[返回文档目录](../README.md)
