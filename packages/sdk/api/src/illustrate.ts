import { composeIllustration, prepareIllustrationPaint, type IllustrationDesign } from '@framegantry/authoring/internal'
import { renderIllustration, encodePng } from '@framegantry/raster'
export type { IllustrationDesign }

/** 单幅 PNG。装配渲染沿用组件挂载通道，不改变成片状态。 */
export function illustrate(design: IllustrationDesign): Uint8Array {
  return encodePng(renderIllustration(composeIllustration(design)))
}

/** Repaint a fixed illustration. Palette role colors may change; geometry and material choices may not. */
export function prepareIllustration(design: IllustrationDesign): Readonly<{
  paint(colors?: IllustrationDesign['colors']): Uint8Array
}> {
  const repaint = prepareIllustrationPaint(design)
  return Object.freeze({
    paint: (colors?: IllustrationDesign['colors']) => encodePng(renderIllustration(repaint(colors)))
  })
}
