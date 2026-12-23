// 只有一个当前场景的快照。禁止用对象 UUID、指针或版本号代替内容相等，
// 因为替换属性或原位写入并不保证版本递增，且可见顺序影响共面三角形和材质索引。
function describe(meshes: any[]) {
  const geometrySlots = new Map<object, number>()
  const materialSlots = new Map<object, number>()
  const assignment = new Uint32Array(meshes.length * 2)
  const transforms = new Float64Array(meshes.length * 16)
  function slot(slots: Map<object, number>, key: object) {
    if (!slots.has(key)) slots.set(key, slots.size)
    return slots.get(key)!
  }
  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i]
    // 骨骼的世界姿态、权重和绑定矩阵共同决定实际顶点，由生成器重新求解。
    if (m.isSkinnedMesh) return
    assignment[2 * i] = slot(geometrySlots, m.geometry)
    assignment[2 * i + 1] = slot(materialSlots, m.material)
    transforms.set(m.matrixWorld.elements, 16 * i)
  }
  // 输入已经规范为浮点布局，仅索引保留原整数类型。缺少某属性也参与比较。
  const arrays: (Uint8Array | Uint16Array | Uint32Array | Float32Array | Float64Array | undefined)[] = [
    assignment,
    transforms
  ]
  for (const g of geometrySlots.keys() as Iterable<any>) {
    arrays.push(g.index?.array)
    for (const key of ['position', 'normal', 'tangent', 'uv', 'uv2', 'color']) arrays.push(g.attributes[key]?.array)
  }
  return arrays
}
type Signature = ReturnType<typeof describe>
function identical(now: Signature, prior: Signature) {
  if (!now || !prior || now.length !== prior.length) return false
  for (let i = 0; i < now.length; i++) {
    const x = now[i],
      y = prior[i]
    if (!x && !y) continue
    if (!x || !y || x.constructor !== y.constructor || x.length !== y.length) return false
    for (let j = 0; j < x.length; j++) if (!Object.is(x[j], y[j])) return false
  }
  return true
}

export function pathGeometry(T: any, integrator: any) {
  let merged: any, signature: Signature
  function clear() {
    merged?.dispose()
    signature = undefined
    merged = undefined
  }
  return {
    clear,
    prepare(meshes: any[]) {
      const current = describe(meshes)
      if (identical(current, signature)) return merged
      clear()
      // 按完整当前姿态重建，不依赖上一帧的树划分或旧属性的索引位宽。
      const generator = new T.PathTracingSceneGenerator(meshes)
      merged = generator.geometry
      try {
        const { geometry, bvh } = generator.generate()
        const a = geometry.attributes
        integrator.bvh.updateFrom(bvh)
        integrator.attributesArray.updateFrom(a.normal, a.tangent, a.uv, a.color)
        integrator.materialIndexAttribute.updateFrom(a.materialIndex)
        signature = current?.map((v, i) => (i < 2 ? v : v?.slice()))
        return geometry
      } catch (error) {
        clear()
        throw error
      }
    }
  }
}
