import type { Vec3 } from '@framegantry/schema'

type Three = typeof import('three')
type Matrix = InstanceType<Three['Matrix4']>
type Geometry = InstanceType<Three['BufferGeometry']>
type Material = InstanceType<Three['Material']>
type LocalTrs = Readonly<{ position: Vec3; rotation: Vec3; scale: Vec3 }>

/** Adopt one ordered static matrix buffer. Keep source geometry and material shared, not cloned or disposed. */
export function buildInstanceBatch(
  T: Three,
  source: Readonly<{ geometry: Geometry; material: Material | Material[] }>,
  count: number,
  matrixAt: (index: number) => Matrix
) {
  const mesh = new T.InstancedMesh(source.geometry, source.material, count)
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, matrixAt(i))
  mesh.instanceMatrix.needsUpdate = true
  return mesh
}

/** Compose normalized, parent-local TRS; input documents still own unit and field validation. */
export function buildTrsInstanceBatch(
  T: Three,
  source: Parameters<typeof buildInstanceBatch>[1],
  count: number,
  placementAt: (index: number) => LocalTrs
) {
  const local = new T.Matrix4()
  const position = new T.Vector3()
  const euler = new T.Euler()
  const orientation = new T.Quaternion()
  const scale = new T.Vector3()
  return buildInstanceBatch(T, source, count, (index) => {
    const value = placementAt(index)
    position.set(...value.position)
    orientation.setFromEuler(euler.set(...value.rotation))
    scale.set(...value.scale)
    return local.compose(position, orientation, scale)
  })
}
