import { isClosedManifold, type CsgAdapter } from '../model-doc.ts'
import { validateMaterials } from './recorded-ray.ts'
import { refuseSolid } from './section.ts'
import type { Band } from './solid-profile.ts'

type BooleanInput = {
  kind: 'boolean'
  op: 'union' | 'subtract' | 'intersect'
  left: any
  right: any
  cutMaterial?: any
  cutSlot?: string
}

// 旧模型文档允许嵌套 CSG 的细分边。新造型的直接输入须能给每条边找到唯一反向边。
function pairedEdges(geometry: any) {
  const p = geometry.attributes.position
  const key = (i: number) => {
    const j = geometry.index?.getX(i) ?? i
    return [p.getX(j), p.getY(j), p.getZ(j)].map((v) => Math.round(v * 1e6)).join(',')
  }
  const seen = new Set<string>()
  const count = geometry.index?.count ?? p.count
  for (let i = 0; i < count; i += 3) {
    for (let k = 0; k < 3; k++) {
      const edge = key(i + k) + '|' + key(i + ((k + 1) % 3))
      if (seen.has(edge)) return false
      seen.add(edge)
    }
  }
  return true
}

/** 借入的操作数不挂入场景。只把带独立来源标记的临时材质和几何交给 CSG。 */
export function solidBoolean(T: any, csg: CsgAdapter, input: BooleanInput) {
  const { left, right, op, cutMaterial, cutSlot } = input
  if (
    !['union', 'subtract', 'intersect'].includes(op) ||
    left === right ||
    (op === 'subtract' ? !(cutMaterial instanceof T.Material) || !cutSlot?.trim() : !!cutMaterial || !!cutSlot)
  )
    refuseSolid('invalid Boolean inputs')
  const tags = new Map<any, { source: string; slot: string; material: any }>()
  const temps: any[] = []
  function brush(mesh: any, name: string) {
    if (
      !(mesh instanceof T.Mesh) ||
      mesh.parent ||
      mesh.isInstancedMesh ||
      mesh.isSkinnedMesh ||
      mesh.morphTargetInfluences ||
      !(mesh.geometry instanceof T.BufferGeometry)
    )
      refuseSolid('expected detached static operand')
    if (mesh.matrixAutoUpdate) mesh.updateMatrix()
    if (!(mesh.matrix.determinant() > 0) || !mesh.matrix.elements.every(Number.isFinite))
      refuseSolid('invalid operand transform')
    const geometry = mesh.geometry.clone()
    temps.push(geometry)
    geometry.applyMatrix4(mesh.matrix)
    const { position, normal, uv } = geometry.attributes
    if (
      ![position, normal, uv].every((attr) => attr?.array.every(Number.isFinite)) ||
      !isClosedManifold(geometry) ||
      !pairedEdges(geometry)
    )
      refuseSolid('open or invalid operand')
    const size = geometry.index?.count ?? position.count
    if (geometry.drawRange.start !== 0 || geometry.drawRange.count < size) refuseSolid('clipped operand')
    const groups = geometry.groups.length
      ? geometry.groups.map((g: any) => ({ ...g }))
      : [{ start: 0, count: size, materialIndex: 0 }]
    geometry.clearGroups()
    let cursor = 0
    const materials = groups.map(({ start, count, materialIndex }: any, i: number) => {
      if (start !== cursor || count <= 0 || count % 3) refuseSolid('incomplete operand groups')
      cursor += count
      geometry.addGroup(start, count, i)
      const material = Array.isArray(mesh.material) ? mesh.material[materialIndex] : mesh.material
      validateMaterials(T, [material])
      if (!material.visible) refuseSolid('hidden operand group')
      const tag = new T.MeshBasicMaterial()
      temps.push(tag)
      const source = name + '/' + i,
        cut = name === 'right' && op === 'subtract'
      tags.set(tag, { source, slot: cut ? cutSlot! : source, material: cut ? cutMaterial : material })
      return tag
    })
    if (cursor !== size) refuseSolid('missing operand groups')
    geometry.computeBoundingBox()
    const operand = new csg.Brush(geometry, materials)
    operand.updateMatrixWorld()
    return operand
  }
  let adopted = false,
    geometry: any
  try {
    const a = brush(left, 'left'),
      b = brush(right, 'right')
    const boxA = a.geometry.boundingBox,
      boxB = b.geometry.boundingBox
    if (!boxA.intersectsBox(boxB)) {
      if (op === 'intersect') return { status: 'empty' as const, proof: 'disjoint bounds' }
    } else
      for (const key of ['x', 'y', 'z']) {
        if ([boxA.min[key], boxA.max[key]].some((x) => x === boxB.min[key] || x === boxB.max[key]))
          refuseSolid('ambiguous coplanar bounds')
      }
    const evaluator = new csg.Evaluator()
    evaluator.attributes = ['position', 'normal', 'uv']
    evaluator.useGroups = true
    const result = evaluator.evaluate(a, b, csg.ops[op])
    geometry = result.geometry
    const groups: Band[] = [],
      materials: any[] = []
    let cursor = 0
    for (const { start, count, materialIndex } of geometry.groups) {
      const tag = tags.get(Array.isArray(result.material) ? result.material[materialIndex] : result.material)
      if (!tag || start !== cursor || count <= 0 || count % 3) throw Error('E_SOLID: untraceable output')
      cursor += count
      groups.push({ start, count, source: tag.source, slot: tag.slot })
      materials.push(tag.material)
    }
    if (!cursor || cursor !== (geometry.index?.count ?? geometry.attributes.position.count))
      refuseSolid('unproven empty or missing faces')
    geometry.clearGroups()
    for (const [i, g] of groups.entries()) geometry.addGroup(g.start, g.count, i)
    adopted = true
    return { status: 'solid' as const, geometry, groups, materials }
  } finally {
    for (const item of temps) item.dispose()
    if (!adopted) geometry?.dispose()
  }
}
