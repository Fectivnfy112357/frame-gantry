# 图层、色彩与曝光

## 显示层与场景层

DOM、Pixi 和显示参考素材按 sRGB 处理。三维场景在线性空间整合光照，再映射与编码一次。场景层调色只作用于相应三维输入，全片调色对已合成的帧执行。没有匹配场景时须拒绝场景级 LUT。

[场景映射](../../packages/engine/compiler/src/color/v1.ts) 用亮度 `Y = dot(C, [0.2126, 0.7152, 0.0722])` 求 `L = Y / (1 + Y)` 和 `C1 = C / (1 + Y)`。若最大通道超过 1，按 `L + (C1 - L) × (1 - L) / (max(C1) - L)` 收回色域。保留高亮中间值，防止映射前被八位缓冲裁掉。透明像素输出透明黑，在输出端重新预乘。

## 分层合成

[层捕获](../../packages/engine/runtime/src/layers.ts) 保留实例与图层绑定。[后处理合成](../../packages/engine/postprocess/src/layers.ts) 应用图层顺序和调色。检查透明捕获时需要窗口内确有空帧才能证明背景透明。没有空窗口时结论仍为未证实。

LUT 只接受 `fglut/1.1.0`。`scope` 明示作用于 `scene`、`film` 或 `layers`，仅 `layers` 允许且必须指定非空图层列表。全片或选中显示参考层时必须声明 `includesDisplayReference: true`。

LUT 文件摘要核对原始文件内容，解析器对条目字节的摘要用途不同。更改文件名或内部名称时核对清单中的路径、字节数与文件摘要。参见 [全片与场景调色测试](../../tests/contract/layer-grading.test.ts)。

## 曝光采样

[曝光计划](../../packages/engine/compiler/src/exposure.ts) 根据帧、镜头边界和快门定义采样窗口。[捕获执行](../../packages/engine/runtime/src/exposure-capture.ts) 在独立目录保存子帧。不能把多个子帧时间舍入为同一个整帧。检查快速运动时同时查看镜头内的位移和镜头边界，区分拖影与跨镜污染。

曝光执行对每个时刻已合成的画面解码、线性预乘并累加。现有分层调色需要分别捕获图层，不能在每个采样时刻把正确调色的层合成后再积分，因此与快门曝光同时使用会在捕获前返回 `E_EXPOSURE_LAYER_ORDER`。可以分层调色而不启用曝光，或用整片合成页执行曝光而不做分层调色；全片调色仍可在曝光帧之后执行。

[返回文档目录](../README.md)
