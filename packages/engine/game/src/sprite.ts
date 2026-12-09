export interface SpriteSheetSpec {
  frameWidth: number
  frameHeight: number
  columns: number
  /** 图集里的帧总数；帧号按它回绕（不是按 columns*rows） */
  count: number
}

export interface SpriteFrameRect {
  x: number
  y: number
  width: number
  height: number
  index: number
}

/**
 * 精灵表帧 → 图集矩形。
 * 帧号是唯一时间输入：同一个 frameIndex 永远得到同一矩形（不受「已经画了多少帧」影响）。
 */
export function spriteFrame(sheet: SpriteSheetSpec, frameIndex: number): SpriteFrameRect {
  const count = Math.max(1, Math.trunc(sheet.count))
  const index = ((Math.trunc(frameIndex) % count) + count) % count
  const columns = Math.max(1, Math.trunc(sheet.columns))
  return {
    x: (index % columns) * sheet.frameWidth,
    y: Math.floor(index / columns) * sheet.frameHeight,
    width: sheet.frameWidth,
    height: sheet.frameHeight,
    index
  }
}
