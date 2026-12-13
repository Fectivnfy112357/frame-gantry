# 画面与音频

从解码帧和媒体流中读取事实。帧号须与同一份渲染计划对应。

## 媒体流与封装

核对流布局、时长、帧率、尺寸、帧数、颜色标记和编码要求。只导出帧序列时不能宣称通过媒体检查。

依据为媒体探测、环境要求。

实现见 [media-integrity](../../packages/engine/gates/src/post/media-integrity.ts)。

## 静帧与黑场

统计连续重复帧，应用活跃实例的静帧预算。黑场仅在已声明且有理由的范围内允许。回查异常区间两端的帧。

依据为帧归属、帧像素、组件验收声明、允许黑场。

实现见 [frame-continuity](../../packages/engine/gates/src/post/frame-continuity.ts)。

## 镜头切点

把相邻帧差异与声明切点和容差对齐。缺失或多出的跳变都要检查，尤其注意实例重启造成的首尾不连续。

G19 对缺失、错位或额外硬切给出目标帧差、阈值和前后三帧范围内的最大值及位置。若目标帧差已过阈值但附近有更强的运动，先回看该窗口。相似背景的主体入画也可能低于阈值。这些读数只反映像素跳变，不能判断剪辑意图。

启用完整检查并运行到帧扫描时，SDK 会在输出目录写入 `validate-scan.ndjson`。每行对应一个实际样本，行号从 1 开始，帧号从 0 开始。异常切点附带局部窗口读数和对应扫描行。

依据为帧像素、质量阈值、切点声明。

实现见 [scene-cuts](../../packages/engine/gates/src/post/scene-cuts.ts)。

## 区域颜色

按实例路径和区域名独立取样。纯色核对令牌颜色，渐变和调色板按项目配置判断。效果区要求至少一个采样帧内存在非黑像素。免判区必须有理由，不能把全部区域都设为免判。

依据为帧像素、主题原文、颜色采样。

实现见 [region-colors](../../packages/engine/gates/src/post/region-colors.ts)。

## 音轨与响度

从最终成片解码复测响度、真峰值、静音区间和音频格式。未提供目标、无法取得有限读数、没有音轨分别记录，均不构成音频合格证据。

依据为媒体探测、质量阈值。

实现见 [audio-quality](../../packages/engine/gates/src/post/audio-quality.ts)。

## 失败定位

校验失败须能定位到项目、组件、实例或媒体对象。缺少对象引用时先修复记录来源。

依据为组件验收声明、校验结果。

实现见 [failure-attribution](../../packages/engine/gates/src/post/failure-attribution.ts)。

[返回文档目录](../README.md)
