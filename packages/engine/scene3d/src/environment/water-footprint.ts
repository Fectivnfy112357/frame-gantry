/** The existing horizontal water mesh is a finite rectangle centered at its local origin. */
export function centeredWaterFootprint(size: readonly [number, number]) {
  const [width, depth] = size
  if (![width, depth].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('E_WATER_FOOTPRINT: invalid rectangle size')
  const halfWidth = width / 2
  const halfDepth = depth / 2
  return {
    halfWidth,
    halfDepth,
    contains: (x: number, z: number) => Math.abs(x) <= halfWidth && Math.abs(z) <= halfDepth
  }
}
