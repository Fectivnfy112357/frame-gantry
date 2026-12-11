type Size = readonly [number, number]
export function containPanel([width, height]: Size, [designWidth, designHeight]: Size, inset: number) {
  if (
    ![width, height, designWidth, designHeight, inset].every(Number.isFinite) ||
    inset < 0 ||
    designWidth <= 0 ||
    designHeight <= 0 ||
    width <= 2 * inset ||
    height <= 2 * inset
  ) {
    throw new Error('E_PANEL_FIT: invalid viewport, design size or inset')
  }
  const scale = Math.min((width - 2 * inset) / designWidth, (height - 2 * inset) / designHeight)
  const w = designWidth * scale
  const h = designHeight * scale
  return { scale, bounds: [(width - w) / 2, (height - h) / 2, w, h] as const }
}
