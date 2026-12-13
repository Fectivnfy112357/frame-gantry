/**
 * 栅格适配层。
 *
 * 依赖方向：schema → det → {authoring, raster} → {scene3d, game} → compiler。
 * 本包只依赖 @thi.ng/* 与 pngjs，不依赖任何其它 @framegantry 包，也不 import node: 之外的宿主能力
 * （png.ts 用 node: 的 Buffer 走工具与诊断路径，不进页面 bundle —— 接线只取这里的纯像素能力）。
 *
 * 6 个 adapter 函数（raster.grid / sample / quantize / threshold、field.value / flow）在此实现；
 * 另外提供 6 枚栅格原子实际需要的像素算子（pixelate / dither / halftone / channelOffset /
 * scanlines / grain），以及 /对账能力（coverageMask / encodePng）。
 * **这些都不进 builtin.ts**：它们是 adapter 级能力，不是原语（原语只吃帧号/帧率/token 名）。
 */
export * from './image.ts'
export * from './color.ts'
export * from './grid.ts'
export * from './sample.ts'
export * from './quantize.ts'
export * from './threshold.ts'
export * from './pixelate.ts'
export * from './dither.ts'
export * from './halftone.ts'
export * from './channel.ts'
export * from './scanline.ts'
export * from './curvature.ts'
export * from './grain.ts'
export * from './field.ts'
export * from './polygon.ts'
export * from './material.ts'
export { renderIllustration } from './illustration.ts'
export * from './png.ts'
