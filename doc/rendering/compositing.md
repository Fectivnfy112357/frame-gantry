# 图层、色彩与曝光

## 颜色与顺序

Three 场景在线性光中整合后按 [v1 场景映射](../../packages/engine/compiler/src/color/v1.ts) 映射并编码一次。场景 LUT 只修改它所绑定的三维输出；矢量、栅格、Pixi 和显示参考为 sRGB。光照域不是画布读回色域：8 位显示数据不能用作线性 HDR 源。

[层捕获](../../packages/engine/runtime/src/layers.ts) 保留图层身份，[后处理合成](../../packages/engine/postprocess/src/layers.ts) 按绑定的层序消费它们。不把跨画布层序当成跨视口深度。透明空窗必须有实际像素证据；没有空窗是未证实，不是通过。LUT 由[调色解析](../../packages/engine/compiler/src/color/grade.ts)核查指定作用域；文件摘要证明原文件，而非色格的解释结果。

## 局部原生图层效果

[效果计划](../../packages/engine/compiler/src/adapters/layer-effects.ts) 的图层说明包括实际尺寸、像素密度、局部到输出变换、色域、透明度、有效边界和所有者。操作作用于同一挂载的原生输出，不对普通 DOM 截图，也不让邻层的像素充当输入。

```ts
const effects = [
  { kind: 'crop', rect: [20, 12, 80, 48] },
  { kind: 'blur', footprintPx: 4 }
] as const
```

| 原生输出 | 引擎适配器 |
| --- | --- |
| 矢量原子 | [局部矢量画面](../../packages/engine/compiler/src/adapters/vector-surface.ts) 直接绘制图元；发光用同坐标的 `emissive` 原子 |
| 栅格 | [`bindRasterPage(owner).applyEffects(image, chain, emissive?)`](../../packages/engine/compiler/src/adapters/raster-page.ts) 只处理本次签发、同尺寸的发光图；返回图像与裁剪后位置 |
| Pixi 纹理 | [`texture({ width, height, effects })`](../../packages/engine/compiler/src/adapters/pixi-page.ts) 用本挂载上传的纹理，泛光需和底图一起提交 `emissive`；实际滤波在本精灵所有的原生渲染目标上做 |
| Three 合成目标 | [Three 适配器的 `layerEffects(chain, { emissive: [mesh] })`](../../packages/engine/compiler/src/adapters/three-page.ts) 读取本场景实际合成目标；泛光只读点名且采用的自发光网格 |

裁剪用半开整数矩形，持续约束整条链。先裁再模糊不读取被裁像素，先模糊再裁能在可见区保留来自邻近像素的柔边。模糊足迹是每轴原生像素的最大读距，颜色在线性光中按预乘透明度处理。泛光为 `{kind:'glow', footprintPx, gain}`，只消费显式发光源；缺源、跨挂载或超原生容量会拒绝。关闭效果不分配中间目标。GPU 路径按需复用暂存目标并随挂载释放；Pixi 缓存只在原纹理、裁界和挂载仍有效时复用。不包含通用拖影、深度／速度滤镜或任意屏幕输出读取。

## 快门曝光与显示参考

[`exposureCapturePlan`](../../packages/engine/compiler/src/exposure.ts) 由帧、镜头边界和快门生成取样时间。[运行时曝光采集](../../packages/engine/runtime/src/exposure-capture.ts) 在独立目录逐样本取帧，进行 sRGB 解码和线性预乘累加；不同子帧不会舍入到同一整数帧。技术段只决定该段交付的帧，不改变绝对取样或冒充硬切；复用要求产物、参数、环境和所有帧证据一致。

引擎按 [`CompileOptions.displayReferenceInstances`](../../packages/engine/compiler/src/index.ts) 将显式选中的显示参考实例独立成页。通过 [`renderArtifact`](../../packages/engine/runtime/src/render-segments.ts) 执行时，显示参考不进快门积分，在输出整帧时刻独立捕获，再在线性光中后叠。场景 LUT 不应用到这些参考层；显式包含显示参考的全片 LUT 仍可最后处理。

整景快门只接受有证据的覆盖和层序，如合格的不透明 Three 画布、纯色 DOM 及受支持的 SVG 填充。Pixi、任意文字、未知滤镜和跨画布共享深度未获支持；分层 LUT 与该快门路径同时启用返回 `E_EXPOSURE_LAYER_ORDER`。真正改变像素的 Three 局部滤镜不能冒充不透明曝光源，也不能与同帧依赖最终可见主体的自动对焦同时使用；将其作为独立图层处理。覆盖全画幅的无效裁剪保留直接画面和对焦证据。

## 视图遮挡查证

[深度规约](../../packages/engine/compiler/src/adapters/camera-depth-reduction.ts) 只读取当前主视图的已采用深度附件。每块取最大深度；只要一个像素仍可见，就不能证明完全遮挡。采样须绑定同一已提交视图和实际对象；对滤镜改写、附件不可靠或不能证实的输出报告未知。临时目标按需分配、逐次清零、卸载释放，不拿上一帧读回冒充。

[返回文档目录](../README.md)
