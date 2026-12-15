import { attachPointSchema, type AttachPoint, type Vec3 } from '@framegantry/schema'

/** 几何侧登记的局部连接点是数据，不传可变场景对象。 */
export function defineAttachPoint(input: unknown): AttachPoint {
  const parsed = attachPointSchema.safeParse(input)
  if (!parsed.success) throw new Error('E_ATTACH_POINT', { cause: parsed.error })
  return parsed.data
}

/** 一个采样只读取一次完整父变换；点、方向与法线分别变换。 */
export function attachWorldAt(
  THREE: any,
  point: AttachPoint,
  transformAt: (seconds: number) => ReadonlyArray<number>,
  seconds: number
): { position: Vec3; normal: Vec3; forward: Vec3 } {
  if (!Number.isFinite(seconds)) throw new Error('E_ATTACH_TIME')
  const elements = transformAt(seconds)
  if (
    !elements ||
    elements.length !== 16 ||
    !Array.from(elements).every(Number.isFinite) ||
    elements[3] !== 0 ||
    elements[7] !== 0 ||
    elements[11] !== 0 ||
    elements[15] !== 1
  )
    throw new Error('E_ATTACH_TRANSFORM')
  const matrix = new THREE.Matrix4().fromArray(elements)
  const determinant = matrix.determinant()
  if (!Number.isFinite(determinant) || determinant === 0) throw new Error('E_ATTACH_TRANSFORM')
  if (
    !point ||
    !Array.isArray(point.localPosition) ||
    point.localPosition.length !== 3 ||
    !point.localPosition.every(Number.isFinite)
  )
    throw new Error('E_ATTACH_POINT')
  if (
    !Array.isArray(point.localNormal) ||
    point.localNormal.length !== 3 ||
    !point.localNormal.every(Number.isFinite) ||
    !Array.isArray(point.localForward) ||
    point.localForward.length !== 3 ||
    !point.localForward.every(Number.isFinite)
  )
    throw new Error('E_ATTACH_DIRECTION')
  const localNormal = new THREE.Vector3(...point.localNormal)
  const localForward = new THREE.Vector3(...point.localForward)
  if (localNormal.clone().cross(localForward).lengthSq() === 0) throw new Error('E_ATTACH_DIRECTION')
  const normal = localNormal.applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix))
  const forward = localForward.transformDirection(matrix)
  forward.addScaledVector(normal, -forward.dot(normal))
  if (!Number.isFinite(forward.lengthSq()) || forward.lengthSq() === 0) throw new Error('E_ATTACH_DIRECTION')
  forward.normalize()
  const position = new THREE.Vector3(...point.localPosition).applyMatrix4(matrix).toArray() as Vec3
  if (!position.every(Number.isFinite) || !normal.toArray().every(Number.isFinite))
    throw new Error('E_ATTACH_TRANSFORM')
  return {
    position,
    normal: normal.toArray() as Vec3,
    forward: forward.toArray() as Vec3
  }
}
