# 画面与音频

从 [`scanSequence`](../../packages/engine/validator/src/scan.ts) 和[媒体测量](../../packages/engine/postprocess/src/pixel-metrics.ts)读取解码证据，再按相同的渲染计划核对。[`validateOutput`](../../packages/engine/validator/src/index.ts)接收实际扫描结果和可选媒体测量，返回结构化报告。

以下代码在普通捕获后运行。`openFrameSource` 按文件名排序，非空目录的 `consume()` 只调用一次。`scanSequence` 将文件序号减一作为扫描帧号，局部导出还要加回捕获起点才能与工程切点对照。

```js
import { openFrameSource, scanSequence } from '@framegantry/validator'

const source = openFrameSource(result.first.frames.dir)
const stats = scanSequence(source.consume())
console.log(stats.frames.length, stats.frames[0]?.frame)
```

`validateOutput` 必需 `frames,plan,manifests,toolVersions`。帧统计传 `stats.frames`，清单集合取 `compiled.resolved.manifests`。区域、媒体和重复渲染分别用 `regions,media,rep` 补充。曝光或分层项目先核对[最终选帧](../rendering/media.md#选帧与交付核验)，避免把主序列扫描当成交付序列扫描。

## 媒体流与封装

核对流布局、时长、帧率、尺寸、帧数、颜色标记和编码要求。只导出帧序列时不能宣称通过媒体检查。

依据为媒体探测、环境要求。

`measureFilm` 用 ffprobe 读取时间戳，逐块处理 ffmpeg 输出的 RGB24 帧。`timeoutMs` 限制单个工具进程，`signal` 取消探测或解码。启动失败、超时、主动取消和外部终止信号分别记录，残缺的末帧不能作为完整测量。

实现见 [media-integrity](../../packages/engine/gates/src/post/media-integrity.ts)。

## 静帧与黑场

统计连续重复帧，按实例起止边界分段应用活跃实例的静帧预算。进入新窗口的首帧与上一帧完全相同时，计入新窗口的一次重复。黑场仅在已声明且有理由的范围内允许。回查异常区间两端的帧。

依据为帧归属、帧像素、组件验收声明、允许黑场。

实现见 [frame-continuity](../../packages/engine/gates/src/post/frame-continuity.ts)。

## 镜头切点

调用 `scanSequence` 时指定 `ndjsonPath` 可保留逐帧记录，例如 `validate-scan.ndjson`；不指定时仍可读取函数返回的扫描结果。第 n 帧从零计数，对应第 n+1 行。`diffPrev` 记录相邻帧 RGB 绝对差均值，`diffRms` 记录均方根，两者均除以 255。G19 先在前后各三帧寻找均值达到切点阈值的峰，零帧差把短闪两端分开。

画面报告和此阶段的检查共享峰值分析。硬切逐一匹配，先保留精确命中，再分配容差内峰值，最后定位超差峰值。每个峰只分配一次。缺失、多出或超容差的跳变会报告失败。检查还保留两类可复核的判断。

- 对齐声明且一个镜头结束、另一个开始时，若均值是局部峰且均方根达到同一阈值，可补验大面积静止背景下的局部跳变，记为 `localized`。低于均值阈值的未声明切换仍可能漏检。
- 同一镜头内没有实例边界，峰后两帧的帧差连续衰减且仍在变化带内，平均亮度也同向减速时，结合峰值相对下一帧的增量判断镜内运动，记为 `motion`。缺帧、孤立跳变和实例重启不作此解释。这是启发式判断，硬切后恰好同向运动时仍需回看原帧。

依据为帧像素、帧归属、质量阈值、切点声明。

实现见 [scene-cuts](../../packages/engine/gates/src/post/scene-cuts.ts)。

## 区域颜色

从原始捕获帧按实例路径、帧范围和区域名独立取样。项目配置的区域与帧差可共用一次解码；规则按独立读取的主题核对取样条件。没有所需证据时不能把区域标成通过；是否继续编码由调用方决定。纯色核对令牌颜色，渐变和调色板按项目配置判断。效果区要求至少一个采样帧内存在非黑像素。免判区必须有理由，不能把全部区域都设为免判。

依据为帧像素、主题原文、颜色采样。

实现见 [region-colors](../../packages/engine/gates/src/post/region-colors.ts)。

## 音轨与响度

从最终成片解码复测响度、真峰值、静音区间和音频格式。未提供目标、无法取得有限读数、没有音轨分别记录，均不构成音频合格证据。

G1 在输入阶段逐轨检查[终片采样率声明](../reference/contracts.md#项目输入)。G21 用独立解码的最终音频核对固定编码目标，每次测量不符只报一次 `G21/AUD-FORMAT`。声道、时长、静音和响度仍分别核对。

归一化时开启限幅器的前瞻延迟补偿。响度检查不证明音画同步，复查同步时需比较输入和解码输出的节拍位置。

依据为媒体探测、质量阈值。

实现见 [audio-quality](../../packages/engine/gates/src/post/audio-quality.ts)。

## 失败定位

校验失败须能定位到项目、组件、实例或媒体对象。实例路径的活动窗口必须覆盖整个失败区间，同组件的另一实例不能替代。缺少对象引用时先修复记录来源。

依据为组件验收声明、校验结果。

实现见 [failure-attribution](../../packages/engine/gates/src/post/failure-attribution.ts)。

[返回文档目录](../README.md)
