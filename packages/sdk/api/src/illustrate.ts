import { composeIllustration, type IllustrationDesign } from '@framegantry/authoring/internal'
import { renderIllustration, encodePng } from '@framegantry/raster'
export type { IllustrationDesign }

/** 单幅 PNG。装配渲染沿用组件挂载通道，不改变成片状态。 */
export function illustrate(design: IllustrationDesign): Uint8Array {
  return encodePng(renderIllustration(composeIllustration(design)))
}
