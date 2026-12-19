/** A lower bound for the projection of every addressed rigid target vertex.
 * A linear-fractional projection with strictly positive w attains its extrema
 * at vertices; this also bounds triangles cut by the clipping planes.
 */
export function nearestRigidDepth(
  modelView: readonly number[],
  projection: readonly number[],
  vertices: Iterable<readonly number[]>
): number | null {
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
  for (const vertex of vertices) {
    const v = [...vertex, 1]
    if (v.length !== 4 || !v.every(Number.isFinite)) return null
    const transformed = [0, 1, 2, 3].map((r) => row(modelView, r, v, [0, 0, 0, 0]))
    const eye = transformed.map(([value]) => value),
      errors = transformed.map(([, margin]) => margin)
    const [z, ez] = row(projection, 2, eye, errors),
      [w, ew] = row(projection, 3, eye, errors)
    if (![z, ez, w, ew].every(Number.isFinite) || w <= ew || z - ez <= -(w - ew)) return null
    const minZ = z - ez
    lower = Math.min(lower, (minZ / (minZ < 0 ? w - ew : w + ew) + 1) / 2)
  }
  return Number.isFinite(lower) && lower > 0 && lower <= 1 ? lower : null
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
