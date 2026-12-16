import type { Vector3 } from 'three'

/** Scale before the length calculation so finite nonzero directions need no length cutoff. */
export function unitDirection(vector: Vector3): Vector3 | null {
  const scale = Math.max(Math.abs(vector.x), Math.abs(vector.y), Math.abs(vector.z))
  if (!Number.isFinite(scale) || scale === 0) return null
  return vector.set(vector.x / scale, vector.y / scale, vector.z / scale).normalize()
}
