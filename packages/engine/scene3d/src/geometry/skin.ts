import type { Vec3 } from '@framegantry/schema'
import { validateMaterials } from './recorded-ray.ts'
import { validateTopology } from './mounted-surface.ts'

type Joint = { id: string; parent?: string; position: Readonly<Vec3> }
type SkinSpec = {
  geometry: any
  material: any
  joints: readonly Joint[]
  parent?: any
  weights?(point: Readonly<Vec3>, index: number): readonly (readonly [string, number])[]
}
type Rotation = readonly [number, number, number, number]
function refuse(detail: string): never {
  throw Error('E_SKIN: ' + detail)
}
function contains(root: any, node: any) {
  while (node && node !== root) node = node.parent
  return node === root
}
function finitePosition(p: unknown): p is Vec3 {
  return (
    Array.isArray(p) &&
    p.length === 3 &&
    [p[0], p[1], p[2]].every((x) => Number.isFinite(x) && Number.isFinite(Math.fround(x)))
  )
}
function prepare(T: any, input: SkinSpec) {
  const { geometry, material, joints, weights } = input
  const attrs = geometry?.attributes
  if (
    !(geometry instanceof T.BufferGeometry) ||
    geometry.isInstancedBufferGeometry ||
    attrs.skinWeight ||
    attrs.skinIndex ||
    attrs.position?.itemSize !== 3 ||
    attrs.normal?.itemSize !== 3 ||
    attrs.normal.count !== attrs.position.count ||
    !Array.isArray(joints) ||
    !joints.length ||
    joints.length > 65536 ||
    (weights !== undefined && typeof weights !== 'function')
  )
    refuse('expected unbound geometry, joints and optional weight function')
  validateMaterials(T, [material])
  validateTopology(T, { geometry, material })
  const ids = new Map<string, number>(),
    bones: any[] = [],
    rest: any[] = [],
    parents: number[] = []
  for (let i = 0; i < joints.length; i++) {
    const joint = joints[i]
    if (typeof joint?.id !== 'string' || !joint.id.trim() || ids.has(joint.id) || !finitePosition(joint.position))
      refuse('invalid joint ' + i)
    const p = ids.get(joint.parent)
    if (i === 0 ? joint.parent !== undefined : p === undefined) refuse('one root and parent-first order required')
    const bone = new T.Bone()
    bone.name = joint.id
    bone.position.fromArray(joint.position)
    rest.push(bone.position.clone())
    if (p !== undefined) {
      bone.position.sub(rest[p])
      if (!bone.position.lengthSq()) refuse('zero length segment')
      bones[p].add(bone)
    }
    parents.push(p ?? -1)
    bones.push(bone)
    ids.set(joint.id, i)
  }
  const count = attrs.position.count
  const indices = new Uint16Array(count * 4),
    values = new Float32Array(count * 4)
  const point = new T.Vector3(),
    direction = new T.Vector3(),
    delta = new T.Vector3(),
    normal = new T.Vector3()
  for (let i = 0; i < count; i++) {
    point.fromBufferAttribute(attrs.position, i)
    normal.fromBufferAttribute(attrs.normal, i)
    if (!Number.isFinite(point.lengthSq()) || !Number.isFinite(normal.lengthSq()) || !normal.lengthSq())
      refuse('invalid vertex ' + i)
    const base = i * 4
    if (weights) {
      const row = weights(point.toArray(), i)
      if (!Array.isArray(row) || !row.length || row.length > 4) refuse('expected one to four influences')
      const used = new Set<number>()
      let sum = 0
      for (let k = 0; k < row.length; k++) {
        const pair = row[k]
        if (!Array.isArray(pair) || pair.length !== 2) refuse('invalid influence')
        const joint = ids.get(pair[0])
        if (joint === undefined || used.has(joint) || !Number.isFinite(pair[1]) || pair[1] < 0)
          refuse('invalid joint or weight')
        used.add(joint)
        indices[base + k] = joint
        sum += pair[1]
      }
      if (!Number.isFinite(sum) || sum === 0) refuse('invalid total weight')
      for (let k = 0; k < row.length; k++) values[base + k] = row[k]![1] / sum
    } else {
      // 同距时保留先声明的骨段，确保分支交点在不同捕获段上采用相同的权重。
      let nearest = Infinity
      values[base] = 1
      for (let j = 1; j < rest.length; j++) {
        const p = parents[j]!
        direction.subVectors(rest[j], rest[p])
        delta.subVectors(point, rest[p])
        const fraction = Math.min(1, Math.max(0, delta.dot(direction) / direction.lengthSq()))
        const distance = delta.addScaledVector(direction, -fraction).lengthSq()
        if (distance < nearest) {
          nearest = distance
          indices[base] = p
          indices[base + 1] = j
          values[base] = 1 - fraction
          values[base + 1] = fraction
        }
      }
    }
  }
  return { indices, values, bones, parents }
}

export function bindSkin(
  T: any,
  input: SkinSpec,
  readScene: () => unknown,
  retain: (resource: { dispose(): void }) => void
) {
  const scene = readScene(),
    parent = input?.parent ?? scene
  if (!scene || !input || !(parent instanceof T.Object3D) || !contains(scene, parent)) refuse('expected mounted parent')
  const { indices, values, bones, parents } = prepare(T, input)
  const geometry = input.geometry.clone()
  geometry.setAttribute('skinIndex', new T.BufferAttribute(indices, 4))
  geometry.setAttribute('skinWeight', new T.BufferAttribute(values, 4))
  const mesh = new T.SkinnedMesh(geometry, input.material)
  mesh.add(bones[0])
  // 局部空间建立逆绑定矩阵。挂入父级以后保持 Three 的 attached 模式。
  mesh.updateMatrixWorld(true)
  const skeleton = new T.Skeleton(bones)
  mesh.bind(skeleton, new T.Matrix4())
  let live = true
  const valid = () =>
    readScene() === scene &&
    contains(scene, parent) &&
    mesh.parent === parent &&
    mesh.geometry === geometry &&
    mesh.skeleton === skeleton &&
    bones.every((bone, i) => skeleton.bones[i] === bone && bone.parent === (i ? bones[parents[i]!] : mesh))
  function update() {
    parent.updateWorldMatrix(true, false)
    mesh.updateMatrixWorld(true)
    skeleton.update()
    mesh.computeBoundingBox()
    mesh.computeBoundingSphere()
  }
  function setPose(rotations: readonly Rotation[]) {
    if (!live || !valid()) refuse('stale binding')
    if (!Array.isArray(rotations) || rotations.length !== bones.length) refuse('expected a complete pose')
    const pose = bones.map((_, i) => {
      const q = rotations[i]
      if (!Array.isArray(q) || q.length !== 4 || !Array.from(q).every(Number.isFinite))
        refuse('invalid joint rotation ' + i)
      const length = Math.hypot(...q)
      if (!Number.isFinite(length) || !length) refuse('invalid quaternion length')
      return new T.Quaternion(q[0] / length, q[1] / length, q[2] / length, q[3] / length)
    })
    for (let i = 0; i < bones.length; i++) bones[i].quaternion.copy(pose[i])
    update()
  }
  // 以克隆几何为唯一释放入口，宿主也会遍历并回收在场网格的几何。
  function release() {
    live = false
    geometry.removeEventListener('dispose', release)
    mesh.removeFromParent()
    skeleton.dispose()
  }
  function dispose() {
    if (live) geometry.dispose()
  }
  geometry.addEventListener('dispose', release)
  try {
    parent.add(mesh)
    if (!valid()) refuse('stale mount')
    update()
    retain(geometry)
    return { mesh, setPose, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
