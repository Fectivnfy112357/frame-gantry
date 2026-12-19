/** A lower bound for the projection of every addressed rigid target vertex.
 * A linear-fractional projection with strictly positive w attains its extrema
 * at vertices; this also bounds triangles cut by the clipping planes.
 */
export function nearestRigidDepth(
  modelView: readonly number[],
  projection: readonly number[],
  vertices: Iterable<readonly number[]>
): number | null {
  return rigidDepthExtent(modelView, projection, vertices)?.lower ?? null
}

export function rigidDepthExtent(
  modelView: readonly number[],
  projection: readonly number[],
  vertices: Iterable<readonly number[]>
) {
  if (
    modelView.length !== 16 ||
    projection.length !== 16 ||
    !modelView.concat(projection).every((value) => Number.isFinite(Math.fround(value)))
  )
    return null
  // Bound binary32 uniforms, products and sums; the magnitude term retains
  // cancellation, unlike an epsilon relative to the final depth alone.
  const epsilon = 16 * 2 ** -23
  const row = (m: readonly number[], r: number, v: readonly number[], error: readonly number[]) => {
    let value = 0,
      magnitude = 0,
      propagated = 0
    for (let i = 0; i < 4; i++) {
      const a = m[r + i * 4]!,
        b = v[i]!
      value += a * b
      magnitude += Math.abs(a * b)
      propagated += Math.abs(a) * error[i]!
    }
    return [value, epsilon * (magnitude + propagated) + propagated + 1e-36] as const
  }
  let lower = Infinity
  const mins = [Infinity, Infinity],
    maxs = [-Infinity, -Infinity]
  for (const vertex of vertices) {
    const v = [...vertex, 1]
    if (v.length !== 4 || !v.every(Number.isFinite)) return null
    const transformed = [0, 1, 2, 3].map((r) => row(modelView, r, v, [0, 0, 0, 0]))
    const eye = transformed.map(([value]) => value),
      errors = transformed.map(([, margin]) => margin)
    const [z, ez] = row(projection, 2, eye, errors),
      [w, ew] = row(projection, 3, eye, errors)
    if (![z, ez, w, ew].every(Number.isFinite) || w <= ew || z - ez <= -(w - ew)) return null
    for (let axis = 0; axis < 2; axis++) {
      const [a, ea] = row(projection, axis, eye, errors)
      const lo = a - ea,
        hi = a + ea
      mins[axis] = Math.min(mins[axis]!, lo / (lo < 0 ? w - ew : w + ew))
      maxs[axis] = Math.max(maxs[axis]!, hi / (hi < 0 ? w + ew : w - ew))
    }
    const minZ = z - ez
    lower = Math.min(lower, (minZ / (minZ < 0 ? w - ew : w + ew) + 1) / 2)
  }
  return Number.isFinite(lower) && lower > 0 && lower <= 1 && [...mins, ...maxs].every(Number.isFinite)
    ? { lower, mins, maxs }
    : null
}

export function depthProvesForeground(sample: number, depthBits: number, targetLower: number) {
  // Two staging steps allow for conversion to bytes and float texel
  // representation; also account for target depth buffer quantization.
  return (
    Number.isInteger(sample) &&
    sample >= 0 &&
    sample < 65535 &&
    Number.isInteger(depthBits) &&
    depthBits >= 1 &&
    depthBits <= 32 &&
    Number.isFinite(targetLower) &&
    (sample + 2) / 65535 + 1 / (2 ** Math.min(depthBits, 24) - 1) < targetLower
  )
}

/** Cover all framebuffer pixels which could receive any target triangle. */
export function rigidDepthRectangle(
  extent: NonNullable<ReturnType<typeof rigidDepthExtent>>,
  { width, height }: { width: number; height: number }
): readonly [number, number, number, number] | null {
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0)) return null
  const left = Math.max(0, Math.floor(((extent.mins[0]! + 1) * width) / 2))
  const right = Math.min(width, Math.floor(((extent.maxs[0]! + 1) * width) / 2) + 1)
  const top = Math.max(0, Math.floor(((1 - extent.maxs[1]!) * height) / 2))
  const bottom = Math.min(height, Math.floor(((1 - extent.mins[1]!) * height) / 2) + 1)
  return right > left && bottom > top ? [left, top, right - left, bottom - top] : null
}
