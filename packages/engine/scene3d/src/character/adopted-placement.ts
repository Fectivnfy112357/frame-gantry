import type * as Three from 'three'
import type { Vec3 } from '@framegantry/schema'
import type { AdoptedCharacterSample } from './pose.ts'

/**
 * Aquatic calculations run in the detached rig basis. A mounted owner may
 * place those painted matrices in a fixed similarity, but it may not make
 * an unknown parent motion count as a physical derivative.
 */
export function bindFixedActorBasis(T: typeof import('three'), root: InstanceType<typeof Three.Object3D>) {
  const identity = new T.Matrix4()
  let first: { parent: typeof root; matrix: InstanceType<typeof Three.Matrix4> } | undefined
  let retired = false
  function snapshot() {
    root.updateWorldMatrix(true, false)
    if (retired) return null
    const matrix = root.matrixWorld
    if (!root.parent) {
      if (first) retired = true
      if (retired || !matrix.equals(identity)) return null
      return () => {
        root.updateWorldMatrix(true, false)
        return root.parent || !root.matrixWorld.equals(identity)
          ? null
          : { noTransform: true, point: (v: Vec3) => v, velocity: (v: Vec3) => v, orientation: new T.Quaternion() }
      }
    }
    if (!first) first = { parent: root.parent, matrix: matrix.clone() }
    if (first.parent !== root.parent || !first.matrix.equals(matrix)) {
      retired = true
      return null
    }
    const bound = first
    // A projective transform has a position-dependent derivative. Never
    // include its homogeneous row in a similarity tolerance scaled by its
    // linear part: large valid scales could otherwise admit perspective.
    const elements = matrix.elements
    if (
      !elements.every(Number.isFinite) ||
      elements[3] !== 0 ||
      elements[7] !== 0 ||
      elements[11] !== 0 ||
      elements[15] !== 1
    )
      return null
    const determinant = matrix.determinant()
    if (!Number.isFinite(determinant) || !(determinant > 0)) return null
    const position = new T.Vector3()
    const orientation = new T.Quaternion()
    const scale = new T.Vector3()
    matrix.decompose(position, orientation, scale)
    const relative = Number.EPSILON * 32
    if (
      !Number.isFinite(scale.x) ||
      !(scale.x > 0) ||
      Math.abs(scale.y - scale.x) > relative * scale.x ||
      Math.abs(scale.z - scale.x) > relative * scale.x
    )
      return null
    const reconstructed = new T.Matrix4().compose(position, orientation, scale)
    if (
      matrix.elements.some(
        (v: number, i: number) => Math.abs(v - reconstructed.elements[i]!) > relative * Math.max(scale.x, Math.abs(v))
      )
    )
      return null
    const noTransform = matrix.equals(identity)
    const linear = new T.Matrix3().setFromMatrix4(bound.matrix)
    const point = (source: Vec3): Vec3 => new T.Vector3(...source).applyMatrix4(bound.matrix).toArray()
    const velocity = (source: Vec3): Vec3 => new T.Vector3(...source).applyMatrix3(linear).toArray()
    return () => {
      root.updateWorldMatrix(true, false)
      if (retired || root.parent !== bound.parent || !root.matrixWorld.equals(bound.matrix)) {
        retired = true
        return null
      }
      return { noTransform, point, velocity, orientation }
    }
  }
  return snapshot
}

export function bindFixedActorPlacement(T: typeof import('three'), root: InstanceType<typeof Three.Object3D>) {
  const snapshot = bindFixedActorBasis(T, root)
  return () => {
    const basis = snapshot()
    if (!basis) return null
    return (value: AdoptedCharacterSample): AdoptedCharacterSample | null => {
      const placed = basis()
      if (!placed) return null
      const { noTransform, point, velocity, orientation } = placed
      if (noTransform) return value
      const rootValue = value.root
      const out = {
        ...value,
        root: {
          ...rootValue,
          position: point(rootValue.position),
          quaternion: new T.Quaternion(...rootValue.quaternion).premultiply(orientation).normalize().toArray(),
          worldVelocity: velocity(rootValue.worldVelocity)
        },
        sample: {
          ...value.sample,
          endpoints: value.sample.endpoints.map((endpoint) => ({
            ...endpoint,
            worldPoint: point(endpoint.worldPoint),
            worldVelocity: velocity(endpoint.worldVelocity)
          }))
        }
      }
      if (
        ![...out.root.position, ...out.root.quaternion, ...out.root.worldVelocity].every(Number.isFinite) ||
        out.sample.endpoints.some(
          ({ worldPoint, worldVelocity }) => ![...worldPoint, ...worldVelocity].every(Number.isFinite)
        )
      )
        return null
      return out
    }
  }
}
