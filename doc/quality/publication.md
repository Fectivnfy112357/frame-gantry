# 发布与交付

发布检查由 `auditPublication` 独立调用。开发检查完成后仍需提供完整的运行和对照证据。

## 组件入库

检查字段消费方、索引和真实模块摘要。每个被审计的组件须在 `publish.bundleInputs` 提供对应版本的非空构建输入。每个组件至少有两个主题与两种实质不同内容的交叉运行，报告中的模块必须与当前源码一致。

依据为入库报告、组件与槽值、组件索引。

实现见 [component-publication](../../packages/engine/gates/src/publish/component-publication.ts)。

## 依赖回归

检查依赖锁差异。依赖改变时要求相应的渲染回归报告，并核对变更范围。依赖变更和候选浏览器升级各自触发时，都要核对报告总状态及 `sequentialRerender`、`seek`、`spec`、`validator` 四项。只有总状态和各项均为 `pass` 才满足报告要求。候选浏览器报告缺项触发 `G28/REPORT-INCOMPLETE`，形态错误或任一项失败触发 `G28/REPORT-FAILED`。

依据为依赖变更。

实现见 [dependency-regression](../../packages/engine/gates/src/publish/dependency-regression.ts)。

## 浏览器升级

用候选浏览器探测目标环境并复跑样本，核对结果与版本。无法执行探测不能推断环境合格。

依据为浏览器回归、锁定工具。

实现见 [browser-upgrade](../../packages/engine/gates/src/publish/browser-upgrade.ts)。

## 主题隔离

将源码和样式检查、浏览器执行记录、同内容换主题的像素差异结合起来。拒绝伪造执行摘要和只改变主题名称的报告。

依据为执行和主题对照、主题覆盖、入库报告、主题源码检查。

实现见 [theme-isolation](../../packages/engine/gates/src/publish/theme-isolation.ts)。

## 契约版本

比较冻结快照、运行时 schema 与文档字段。当前计划、清单、项目和指纹的版本必须与快照及[发布说明](../reference/releases.md)一致。每项变动以列表项中的 `name@version` 代码标记开头，后接变更与重新生成方式。缺少文档时报告缺证据，记录缺项时阻断。

依据为契约版本。

实现见 [contract-version](../../packages/engine/gates/src/publish/contract-version.ts)。

## 交付证据

逐阶段核对实际执行记录。缺少交付指纹时记录缺证据。指纹中完整运行入口、执行编号集合、阻断跳过集合、环境漂移、强制与豁免记录和本次调用不一致时阻断。执行编号集合核对前序检查，G31 自身不需要预先登记。仅当更早阶段确有阻断时，才可解释后续跳过。核对强制操作、豁免、故障注入和资格声明。主题审计和交付检查均要求豁免期限采用三段非负整数版本，截止版本本身仍然有效。发生阻断、强制放行或环境漂移时不得标为合格。

审核以原计划核对摘要、尺寸、帧率、种子、阈值和输入清单，再用捕获阶段的退出状态、帧数与真实环境核对指纹。摘要不包含比较策略。参与审核的检查集合独立取自当前注册表，不能通过修改计划中的检查编号来省略阶段。实测记录取自 `runAssembly` 的 `capture`。启用检查的 MP4 输出记录 ffmpeg 与 ffprobe 版本。文档变体按编译时读取的声明选择，显式主题字体按实际文件字节和字体声明求摘要。系统回退字体与未收集的机器标识保留缺失。开发记录只包含实际取得的字段，缺项标记缺证据，已观测值冲突时阻断。

依据为渲染事件、预期检查、渲染指纹、运行清单。

实现见 [delivery-evidence](../../packages/engine/gates/src/publish/delivery-evidence.ts)。

[返回文档目录](../README.md)
