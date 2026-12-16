interface MutableDirection {
  x: number
  y: number
  z: number
  set(x: number, y: number, z: number): unknown
  normalize(): unknown
}

/** Scale before the length calculation so finite nonzero directions need no length cutoff. */
export function unitDirection<T extends MutableDirection>(vector: T): T | null {
  const scale = Math.max(Math.abs(vector.x), Math.abs(vector.y), Math.abs(vector.z))
  if (!Number.isFinite(scale) || scale === 0) return null
  vector.set(vector.x / scale, vector.y / scale, vector.z / scale)
  vector.normalize()
  return vector
}
