# 图层、色彩与曝光

## 颜色与顺序

Three 场景在线性光中整合后按 [v1 场景映射](../../packages/engine/compiler/src/color/v1.ts) 映射并编码一次。场景 LUT 只修改它所绑定的三维输出；矢量、栅格、Pixi 和显示参考为 sRGB。光照域不是画布读回色域：8 位显示数据不能用作线性 HDR 源。

[层捕获](../../packages/engine/runtime/src/layers.ts) 保留图层身份，[后处理合成](../../packages/engine/postprocess/src/layers.ts) 按绑定的层序消费它们。不把跨画布层序当成跨视口深度。透明空窗必须有实际像素证据；没有空窗是未证实，不是通过。LUT 由[调色解析](../../packages/engine/compiler/src/color/grade.ts)核查指定作用域；文件摘要证明原文件，而非色格的解释结果。

编译器从声明的资产读取含 `lutVersion` 的 JSON。[作用域解析](../../packages/engine/compiler/src/color/grade.ts)将恒等 LUT 跳过。同一输出层只能由一个有效 LUT 写入。`scope:'layers'` 激活[分层页面](../../packages/engine/compiler/src/index.ts)，按 [backdrop → three → pixi → dom](../../packages/engine/schema/src/internal/layer-ids.ts) 的固定顺序合成。涉及 Pixi 或 DOM 时须声明 `includesDisplayReference:true`。`scope:'film'` 也必须明确包含显示参考层。脚本接法见[分层捕获](../reference/client-api.md#捕获和恢复)。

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
| 栅格 | [`ctx.raster.effects(image, chain, emissive?)`](../../packages/engine/compiler/src/adapters/raster-page.ts) 只处理本次签发、同尺寸的发光图；返回图像与裁剪后位置 |
| Pixi 纹理 | [`ctx.pixi.texture({ width, height, effects })`](../../packages/engine/compiler/src/adapters/pixi-page.ts) 用本挂载上传的纹理，泛光需和底图一起提交 `emissive`；实际滤波在本精灵所有的原生渲染目标上做 |
| Three 合成目标 | [Three 组件的 `ctx.layerEffects(chain, { emissive: [mesh] })`](../../packages/engine/compiler/src/adapters/three-page.ts) 读取本场景实际合成目标；泛光只读点名且采用的自发光网格 |

裁剪用半开整数矩形，持续约束整条链。先裁再模糊不读取被裁像素，先模糊再裁能在可见区保留来自邻近像素的柔边。模糊足迹是每轴原生像素的最大读距，颜色在线性光中按预乘透明度处理。泛光为 `{kind:'glow', footprintPx, gain}`，只消费显式发光源；缺源、跨挂载或超原生容量会拒绝。关闭效果不分配中间目标。GPU 路径按需复用暂存目标并随挂载释放；Pixi 缓存只在原纹理、裁界和挂载仍有效时复用。不包含通用拖影、深度／速度滤镜或任意屏幕输出读取。

## 单次栅格处理

在提交纹理前，用同一挂载准备的底图或当前绘制产生的图调用 [ctx.raster.passes](../../packages/engine/compiler/src/adapters/raster-passes.ts)。下面将 128 × 72 的底图缩小后模糊，只将覆盖率指定的部分混回原尺寸。最后一步的输出为 `image`。

```ts
const { image, peakBytes } = ctx.raster.passes(base, {
  byteLimit: 1024 * 1024,
  passes: [
    { id: 'small', from: 'source', kind: 'resize', width: 64, height: 36 },
    { id: 'soft', from: 'small', kind: 'blur', radius: 2 },
    { id: 'full', from: 'soft', kind: 'resize', width: 128, height: 72 },
    { id: 'glass', from: 'source', kind: 'mix', over: 'full', mask: coverage }
  ]
})
```

输入为 sRGB 字节图。中间步骤在线性光中使用预乘 Float32，最后才编码。缩小按面积平均，放大按像素中心双线性取样，任一轴不得超过初始图。模糊按当前尺寸使用整数半径的可分离高斯核。混合使用同尺寸图和每像素一个字节的 `Uint8Array`，255 取 `over`，0 取 `from`。

- `warp` 在目标位置加上 `dx,dy` 后读取源图。每轴传常数或逐像素行主序 `Float64Array`，单位为当前像素，越界夹边。
- `chroma` 沿 `dx,dy` 指定方向扩散色度，`length` 为正整数像素长度。保留中心亮度和覆盖率，编码时裁到可表示颜色。
- `clip` 将 `rect: [x,y,width,height]` 以外清为透明。后续操作仍可将像素扩散到矩形外，要限制最终边界应在末尾裁剪。

名字唯一，只读此前结果，每个中间结果都须有消费者。空链复用原图。无效尺寸或依赖报 `E_RASTER_PASS`。按最后一次读取计算活跃缓冲的峰值 `peakBytes`，含解码、中间像素、模糊暂存与核、输出字节，不计调用方的源图、遮罩、位移场和运行时开销。超出正整数 `byteLimit` 在分配前报 `E_RASTER_MEMORY`。

同一挂载在 `mount` 时准备的图可反复使用。宿主在动态求值前开始一次新采样。动态结果回调和随后的 `drawAt` 共享本次采样生成的图。下一次求值时这些图失效，即使再次读取同一帧。[栅格通道](../../packages/engine/compiler/src/adapters/raster-page.ts)在读取、改写、裁切和滤镜处理前检查图的来源，过期图报 `E_RASTER_PASS`，其他挂载的图报 `E_DOMAIN_LAYER_EFFECT`。Pixi 纹理提交遇到这两种情况都报 `E_PIXI_TEXTURE_SOURCE_OWNER`。

## 快门曝光与显示参考

[`exposureCapturePlan`](../../packages/engine/compiler/src/exposure.ts) 由帧、镜头边界和快门生成取样时间。[运行时曝光采集](../../packages/engine/runtime/src/exposure-capture.ts) 在独立目录逐样本取帧，进行 sRGB 解码和线性预乘累加；不同子帧不会舍入到同一整数帧。技术段只决定该段交付的帧，不改变绝对取样或冒充硬切；复用要求产物、参数、环境和所有帧证据一致。

引擎按 [`AssemblyCompileOptions.displayReferenceInstances`](../../packages/engine/compiler/src/assembly.ts) 将显式选中的显示参考实例独立成页。通过 [`renderArtifact`](../../packages/engine/runtime/src/render-segments.ts) 执行时，显示参考不进快门积分，在输出整帧时刻独立捕获，再在线性光中后叠。场景 LUT 不应用到这些参考层；显式包含显示参考的全片 LUT 仍可最后处理。

整景快门只接受有证据的覆盖和层序，如合格的不透明 Three 画布、纯色 DOM 及受支持的 SVG 填充。Pixi、任意文字、未知滤镜和跨画布共享深度未获支持；分层 LUT 与该快门路径同时启用返回 `E_EXPOSURE_LAYER_ORDER`。真正改变像素的 Three 局部滤镜不能冒充不透明曝光源，也不能与同帧依赖最终可见主体的自动对焦同时使用；将其作为独立图层处理。覆盖全画幅的无效裁剪保留直接画面和对焦证据。

若报 `E_EXPOSURE_LINEAR_COMPOSITION` 或 `no current opaque Three receipt`，先查[不透明曝光检查](../../packages/engine/compiler/src/adapters/three-page.ts)收到的实际绘制。输出看似全不透明仍可能提交透明材质。透明例外只允许满足专门约束的单次平面绘制。用[产品片曝光小样](../guides/veyra.md#中断后从哪里继续)可对照实际路径。只对确实不贡献画面的装饰剔除绘制，不能靠改透明标志伪造覆盖。

独立、可按给定时间重绘的 DOM 实例可在编译时传 `{ subframe: true, instanceShutter: { short: 0.5, still: 0 } }`。键为实例路径。取样时间为输出帧加上子帧偏差乘比例，合法范围 [0,1]，缺省为 1。端点裁窗仍以原输出帧为中心。比例 0 的对象仍参与原层序的遮挡和曝光合成。调用方需保证绘制不依赖上次调用的私有状态。显示参考、显式跨实例依赖、受求解或响应轨迹控制的目标及非 DOM 目标会触发 `E_EXPOSURE_INSTANCE`。运行时仍需按整景曝光要求提供采样和授权参数。

即便省略装配的 `solve` 声明，宿主也会在挂载完成后核对 `instanceShutter` 指定的实例。若该实例通过 `domain.add` 注册了随时间读取的节点，曝光页在准备前以 `E_EXPOSURE_INSTANCE` 拒绝。仅在准备时读取的静态节点可以保留。未指定独立快门的实例仍按全片采样时钟求值。

## 视图遮挡查证

[深度规约](../../packages/engine/compiler/src/adapters/camera-depth-reduction.ts) 只读取当前主视图的已采用深度附件。每块取最大深度；只要一个像素仍可见，就不能证明完全遮挡。采样须绑定同一已提交视图和实际对象；对滤镜改写、附件不可靠或不能证实的输出报告未知。临时目标按需分配、逐次清零、卸载释放，不拿上一帧读回冒充。

[返回文档目录](../README.md)
