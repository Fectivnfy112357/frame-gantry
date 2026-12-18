import { ModelDocError, type Vec3 } from '../model-doc.ts'
import { unitDirection } from './unit-direction.ts'

/** 单位梁沿局部 Y 轴展开。备选轴避免垂直梁退化。 */
export function beamPose(T: any, from: Vec3, to: Vec3, section: [number, number], reference: Vec3 = [0, 0, 1]) {
  for (const [name, point] of [
    ['from', from],
    ['to', to],
    ['reference', reference]
  ] as const) {
    if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite))
      throw new ModelDocError('E_BEAM_VECTOR', '/' + name, 'expected three finite coordinates')
  }
  if (!Array.isArray(section) || section.length !== 2 || !section.every((n) => Number.isFinite(n) && n > 0))
    throw new ModelDocError('E_BEAM_SECTION', '/section', 'expected positive width and depth')
  const p = new T.Vector3(...from),
    q = new T.Vector3(...to)
  const y = q.clone().sub(p),
    length = Math.hypot(y.x, y.y, y.z)
  if (!Number.isFinite(length) || length === 0)
    throw new ModelDocError('E_BEAM_LENGTH', '/to', 'expected a finite nonzero segment')
  y.set(y.x / length, y.y / length, y.z / length)
  const x = unitDirection(new T.Vector3(...reference))
  const right = x ? y.clone().cross(x) : new T.Vector3()
  if (right.lengthSq() < 1e-10)
    right.crossVectors(y, Math.abs(y.x) < 0.8 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0))
  right.normalize()
  const z = right.clone().cross(y)
  return new T.Matrix4()
    .makeBasis(right, y, z)
    .scale(new T.Vector3(section[0], length, section[1]))
    .setPosition(p.multiplyScalar(0.5).addScaledVector(q, 0.5))
}

function checked(matrix: { elements: ArrayLike<number>; determinant(): number }) {
  const e = matrix?.elements
  if (
    !e ||
    e.length !== 16 ||
    !Array.from(e).every(Number.isFinite) ||
    e[3] !== 0 ||
    e[7] !== 0 ||
    e[11] !== 0 ||
    e[15] !== 1
  )
    throw new ModelDocError('E_LOCAL_AXES_MATRIX', '/matrix', 'expected a finite affine transform')
  const det = matrix.determinant()
  if (!Number.isFinite(det) || det === 0)
    throw new ModelDocError('E_LOCAL_AXES_SINGULAR', '/matrix', 'transform has no invertible local basis')
  return { e, det }
}

export function isMirrored(matrix: Parameters<typeof checked>[0]): boolean {
  return checked(matrix).det < 0
}

/** Unit directions of the original columns: preserves reflection and shear instead of changing the transform. */
export function axesOf(matrix: Parameters<typeof checked>[0]): { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 } {
  const { e } = checked(matrix)
  const axis = (i: number): Vec3 => {
    const v: Vec3 = [e[i]!, e[i + 1]!, e[i + 2]!]
    const length = Math.hypot(...v)
    if (!Number.isFinite(length) || !length)
      throw new ModelDocError('E_LOCAL_AXES_SINGULAR', '/matrix', 'basis direction cannot be normalized')
    return [v[0] / length, v[1] / length, v[2] / length]
  }
  return { origin: [e[12]!, e[13]!, e[14]!], x: axis(0), y: axis(4), z: axis(8) }
}
