# 检查结果与证据来源

从 [`@framegantry/gates`](../../packages/engine/gates/src/index.ts) 返回的判定中，先按 `stage` 找到阶段，再用 `ruleId` 和 `objectId` 查找问题。调用方先用 [`registerAllGates`](../../packages/engine/gates/src/all.ts) 注册规则，再以该阶段的上下文调用 `await runGates(stage, ctx)`。它返回判定数组；落盘路径和跨阶段编排由调用方决定，不要求存在固定的总报告文件。

```js
import { registerAllGates } from '@framegantry/gates/all'
import { runGates } from '@framegantry/gates'

registerAllGates()
const verdicts = await runGates(stage, { ...context, stage })
```

`context` 至少提供 `plan`、归一化的 `project` 与 `manifestSet`。按阶段补入 `artifact,probe,frameStage,report,media` 等证据。`project` 的类型为 `NormalizedProject`，直接传 `AssemblyDoc` 会混淆字段来源。检查前核对 [GateContext](../../packages/engine/gates/src/index.ts)。

| 运行阶段 | 查阅内容 |
|---|---|
| 编译与结构（A）、工具版本和捕获参数（B） | [输入、组件与资源](input.md)与[环境探测](capture.md) |
| 就绪探测（C）、捕获运行（M） | [页面就绪与帧捕获](capture.md) |
| 帧序列和成片（P） | [画面与音频](output.md) |
| 调用方显式提供交付证据时（PUB） | [交付证据契约](publication.md) |

## 世界运行的可选核验

对[世界装配](../guides/world.md)，调用方在 `registerAllGates()` 后执行 `await runGates(stage, ctx)`，用可选的 [`ctx.worldChecks`](../../packages/engine/gates/src/world-evidence.ts) 传入 `{outDir,runId,reference?,layers?,composite?,delivery?}`。未传此上下文的调用沿用原检查。下列分项沿用原有阶段和编号，报告对象、期望值、实测值和证据位置，时序冲突定位到首个异常帧。单独诊断可用 `worldFrameVerdicts(worldChecks, undefined, frameStage)` 或 `worldMediaVerdicts(worldChecks, media.path)`。

| 阶段 | 独立参照 | 核验内容与边界 |
|---|---|---|
| 捕获后 G14 | [运行参照](../../packages/engine/validator/src/world-observation.ts) `reference` 指定 `object,playbackId,fps,clock:{frames,sourceStartSeconds,rate},readers:[{instancePath,key,frames}],tolerance:{seconds,metres,speed}` | 帧窗左闭右开。逐帧检查发布图像和提交、同一源秒、读者。静帧可复用像素，提交必须不同。传入 `frameStage` 时同时比对实际捕获档案 |
| 捕获后 G14 | `reference.trajectory:{positionAtZero,velocity,surfaceId,axis,min,max,seconds}` 和 `reference.projection:{instancePath,marker,radiusPx}` | 从独立匀速直线与单轴静止区间重算穿越时刻及坐标。可按实际投影与原帧 RGB 色标最近像素核对误差。缺轨迹参照或容差时单列，不能用生成器自身输出代替 |
| 捕获后 G14 | `layers:[{frame,x,y,front,back,expectedFront,expectedBack,expectedComposite?}]` 和本次调色合成的 `composite` 原件 | 以绝对帧号和前后层 ID 查到同次运行的三张图，核对顺序、摘要与指定点的 RGBA。仅覆盖可区分的全不透明图层，未指定合成色时使用前层色 |
| 成片 G17 | `delivery:{receipt,checks,expectedSamples,pulses?}` | 复查同一次请求与输出目录、媒体路径及下列签发文件。独立给出本段混音样本数。有声交付缺脉冲窗口时，事件实响项报告缺阈值 |

两种签发入口按项写出 JSON、摘要和判定。接纳时传本进程签发原件，不以自行填写的结果覆盖缺项。

- [`verifyDelivery(request, receipt, {pulses})`](../../packages/engine/gates/src/post/delivery.ts) 对照请求、原帧散列与成片，重新探测全部视频和音频包，按容器时基核对展示区间。当前音轨限 48 kHz AAC-LC，预滚一包，解码填充排除在试听窗外。逐帧和 PCM 对照同一工具链按相同输入重建的输出，可识别错片、换轨和遗漏，无法独立证明混音算法本身正确。
- 已知孤立脉冲的位置时，给每项传 `{sample, radius, minPeak}`，分别表示本段样本号、容许误差和峰值下限。解码 PCM 在相应区间必须有独立峰值。无参照时音频证据把事件时序记为未知，即使重建一致也不能声明声音按预定时刻实响。非孤立声音需另提供可区分的证据。
- [`verifyRevision(revision, scope)`](../../packages/engine/gates/src/mid/revision.ts) 核对同一捕获窗的变更前后版本、反向应用、事件和逐帧读取、色标位移与指定保护区原始像素、已接纳成片的混音和解码 PCM。区域查询只能筛选候选来源，实际归因另做撤层对照。窗口外、未指定保护区和有损成片的像素均不在此项保证内。

## 如何处理结果

- `block` 表示明确冲突。引擎同阶段继续收集结果；调用方决定是否启动后续阶段，并保留已取得的记录。
- `needs-evidence` 表示缺独立证据。`needs-threshold` 表示没有可用判据。`not-implemented` 可能来自当前输出没有相应媒体、工具缺失或该阶段缺少实现。三种状态均不得当作通过。
- `warn` 仅用于允许告警的规则。`pass` 只代表该项符合要求。相同检查在不同阶段执行时，每个阶段都要单独核对。

## 来源如何复核

可复核数据可从文件或输入重算。自报数据必须有独立复核。外部观测要能重现故障信号，不能仅凭日志未出现错误就判定通过。声明值只在明确允许的范围内使用。

| 证据 | 取值来源 | 复核方式 |
|---|---|---|
| 项目输入 | 调用方提交的原始字段 | 独立重算 |
| 归一化项目 | 将秒数和尺寸换算为计划字段后的对象 | 独立重算 |
| 宿主结构 | 从生成页面重新提取组合根、媒体标记和时间线 | 核对自报 |
| 页面依赖 | 生成页面中的脚本、样式和预加载资源 | 核对自报 |
| 静态检查结果 | 宿主检查工具的标准输出和退出状态 | 核对自报 |
| 帧归属 | 重新遍历实例的起止帧和父子关系 | 核对自报 |
| 解析后的主题 | 用原始主题与覆盖值重新解析 | 核对自报 |
| 组件闭包 | 将实际加载记录与编译依赖集对照 | 核对自报 |
| 资产文件 | 重新读取文件长度和内容摘要 | 核对自报 |
| 帧像素 | 从 PNG 解码观察亮度、颜色和帧间差异。切点复查用[逐帧扫描记录](output.md#镜头切点) | 独立重算 |
| 文件修改时间 | 读取产物的文件系统时间 | 独立重算 |
| 编译模块 | 重新构建源码并与实际执行摘要对照 | 独立重算 |
| 渲染日志 | 从宿主进程收集完整输出 | 运行观测 |
| 媒体探测 | ffprobe 的媒体流与容器信息 | 运行观测 |
| 进程结果 | 宿主退出码与终止信号 | 运行观测 |
| 质量阈值 | 项目显式配置和可用默认值 | 核对声明 |
| 组件验收声明 | 清单中的静帧、颜色和场景约束 | 核对声明 |
| 允许黑场 | 声明的黑场区间及原因 | 核对声明 |
| 页面探针 | 浏览器报告的资源、字体、图形上下文状态 | 运行观测 |
| 渲染事件 | 宿主运行时记录的进度、捕获模式与异常 | 运行观测 |
| 启动参数 | 实际传给渲染宿主的参数列表 | 独立重算 |
| 预期检查 | 将渲染计划与检查注册表对照 | 独立重算 |
| 校验结果 | 各规则返回的状态和问题对象 | 核对自报 |
| 渲染指纹 | 核对环境、强制记录、豁免与声明状态 | 核对自报 |
| 执行和主题对照 | 浏览器的模块记录、多主题和多内容渲染结果 | 运行观测 |
| 主题覆盖 | 调用方指定的覆盖字段及数量 | 核对声明 |
| 主题原文 | 组件实际使用的主题包文件 | 独立重算 |
| 切点声明 | 允许转场的时间和范围 | 独立重算、核对声明 |
| 颜色采样 | 区域、指定帧、预期类型及对应样本 | 核对声明 |
| 可用空间 | 目标文件系统报告的剩余空间 | 独立重算 |
| 入库报告 | 用当前源码重建后核对调用方组件的实际核对记录 | 运行观测 |
| 依赖变更 | 锁文件差异和同环境回归报告 | 运行观测 |
| 浏览器回归 | 候选版本的实际设备探测、捕获记录与[候选浏览器回归结果](publication.md#候选浏览器) | 运行观测 |
| 契约版本 | 字段表、快照、版本常量和发布说明 | 独立重算 |
| 组件与槽值 | 组件作者声明的输入及实际传值 | 核对声明 |
| 环境要求 | 计划中声明的模态、编码和运行环境 | 核对自报 |
| 捕获进展 | 从落盘帧与宿主进度事件复核 | 运行观测 |
| 锁定工具 | 将本机版本与锁定版本表比较 | 独立重算 |
| 组件索引 | 磁盘清单重新生成的条目 | 独立重算 |
| 资源允许列表 | 项目允许引用的外部资源 | 核对声明 |
| 主题源码检查 | 扫描组件和样式中绕开主题的表达 | 独立重算 |
| 运行清单 | 核对运行记录与此前实际发生的检查 | 核对自报 |

入口页的静态资产映射按 JSON 字符串解码。键或 URL 的转义非法时，引用闭包检查阻断并报告出错行。其余映射继续与计划核对。

清单版本统一由 `G4/COMP-VERSION` 核对。`G4/COMP-VERSION-NEWTYPE` 随旧格式分派退役。

[返回文档目录](../README.md)
