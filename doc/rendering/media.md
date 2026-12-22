# 音频、封装与成片诊断

引擎封装的最终 MP4 先写到同一文件系统的独占暂存目录，完成现有音轨与解码帧数核验后才替换目标。失败不留下本次无效的最终 MP4；已有完整成片仍保留。已完成的段编码是独立中间产物，不代表整片已经成功。

## 从帧序列得到影片

普通工程使用 [`postprocess`](../reference/client-api.md#选帧与交付) 传入帧目录与编码参数。需要独立管理分段编码时，[`@framegantry/postprocess` 的 `encodeFrames`](../../packages/engine/postprocess/src/encode.ts) 读取最终帧。编码前核对尺寸、帧率与帧数，分段输入还要检查拼接顺序。封装后由 [媒体探测](../../packages/engine/postprocess/src/probe.ts) 复查视频流、色彩标记、时间基和音轨。文件存在不能替代这些检查。

多音轨先 [混音](../../packages/engine/postprocess/src/mix.ts)，再做 [响度处理](../../packages/engine/postprocess/src/loudnorm.ts)。调用方把[项目要求](../reference/thresholds.md)中的响度和真峰值显式传给 `target`。`audioTracks` 非空时优先使用轨道混音，否则使用 `audio`。有混音轨时，省略 `mixDurationSeconds` 会按实际帧数和帧率计算时长。以最终成片的解码复测为准，输入素材的测量值不能代替输出值。

需要复核分层来源时，调用 `@framegantry/runtime` 的 `queryLayerEvidence(outDir, {runId, composite})`。传入同一进程实际合成回执，核对所选层、合成帧目录及摘要，返回的 `firstFrame` 为第一张合成图对应的绝对帧。

## 导出局部片段

`renderArtifact` 收到的段尾包含末帧。技术分段一同导出时，用返回的 `audioTracks` 在全段归齐后混一次。独立交付部分帧时，仍将返回值直接传给 `postprocess`，使用 `audio:null`。有音轨时选 `encodeSpec.streamLayout: 'video+audio'`，无轨时选 `video`。多个机位共用一次播放的事件，显式重播有独立提示。切段不触发新的声音。

调用方自备混音轨可用 `selectAudioWindow(tracks, fps, start, end)` 一次选取半开绝对帧窗。按 [媒体时钟](../../packages/engine/postprocess/src/media-clock.ts) 分别计算两个绝对边界。音源早于起点时，重采样到 48 kHz，先套原增益和包络，再从 `sourceOffsetSamples` 处裁剪并重置局部起点。交付第 378 至 425 帧时，24 fps 下的绝对样本 756240 对应局部样本 240。独立封装按实际帧数换算时长。与绝对窗相差一个样本时，只在末尾补静音或裁剪，差值见 `endAdjustment`。

## 选帧与交付核验

要保留可回查的交付记录，在[捕获](capture.md#单独导出非零起点的片段)返回后按下例封装。把代码放在捕获调用之后，替换直接封装的部分，合并已有 import 和同名变量。每次重封装都重新申请，原样转交请求、回执及独立核验结论。

```js
import { requestDelivery, acceptDelivery, queryDelivery } from '@framegantry/runtime'
import { gradeLayersAndComposite, postprocess } from '@framegantry/postprocess'
import { verifyDelivery } from '@framegantry/gates'

const { runId, selection, audioTracks = [] } = result
if (!runId || !selection) throw Error('capture has no published selection')
const composite = selection.kind === 'layers' ? await gradeLayersAndComposite(selection.input) : undefined
const request = requestDelivery(outDir, {
  runId, composite,
  encodeSpec: { ...plan.encodeSpec, streamLayout: audioTracks.length ? 'video+audio' : 'video' },
  target: { lufs: null, truePeakDbtp: null }
})
const { receipt } = await postprocess(request)
if (!receipt) throw Error('missing media receipt')
const checks = await verifyDelivery(request, receipt)
const { deliveryId } = acceptDelivery(outDir, { runId, receipt, checks })
console.log(receipt.media.path, queryDelivery(outDir, { runId, deliveryId }))
```

| 选帧 | 封装输入 |
|---|---|
| `ordinary` | 从本次普通主帧留取独立副本，保留逐帧摘要 |
| `exposure` | 只取曝光累积序列。原始整数帧留作对照 |
| `layers` | 按有序输入调色合成，核实实际回执和落盘序列。不能同时使用曝光 |

[交付请求](../../packages/engine/runtime/src/delivery.ts) 按运行绑定时钟、原点、源事件、各轨音源、增益、局部样本窗、选帧、编码和目标。另配 `gains` 数组时，每个已选音轨给一个非负增益，改变增益会产生新 ID。音轨为空时使用纯视频。需要核实独立参考脉冲时，给 `verifyDelivery` 传第三参 `{ pulses: [{ sample, radius, minPeak }] }`，其中位置和半径按 48 kHz 局部样本给出。

同一交付保留原始混音、实际封装输入、解码帧摘要、解码音频和流时间。只有选帧、媒体时钟、解码画面与音频检查齐备且通过才能接纳。相同回执可重复提交。核验和接纳应在同一进程，核验结论不可复制重造。查询省略交付 ID 时按运行列出全部，未接纳为 `pending`，接纳后经重验仍有效为 `accepted`，证据损坏为 `invalid`。保留输出根和被引用的输入资产。

## 从症状选证据

| 症状 | 先查 | 后续判断 |
|---|---|---|
| 视频末尾短了一帧 | 计划时长、帧目录、媒体流帧数 | 确认缺帧发生在捕获还是编码 |
| 音量不合预期 | 最终音轨的综合响度、真峰值和静音区间 | 区分混音结果、填充静音和输出限幅 |
| 画面跳变 | [帧扫描](../../packages/engine/validator/src/scan.ts) 的帧差与切点声明 | 对照异常帧前后的活跃实例 |
| 颜色异常 | 最终帧与中间帧、LUT 作用范围、媒体流颜色标记 | 先确认偏差出现在哪一层，再检查区域容差 |
| 对象不可见 | 结构记录、可见性见证和目标帧 | 结构声明只能说明存在，实际可见还要核对像素 |

[成片诊断](../../packages/engine/postprocess/src/diagnostics.ts) 可按需读取结构记录与图像指标。低分辨率采样适合定位问题，不能保证发现采样间隔内的瞬时缺陷。测量口径不一致时不要套用参考区间。

[返回文档目录](../README.md)
