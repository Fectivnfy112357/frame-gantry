import type { Vec3 } from './model-doc.ts'
import { groundCast, type GroundActor } from './performers.ts'

/** 只使用注入的 THREE。 */
export function createScenery(T: any) {
  /** Three 在连续路径上平行运输截面，避免逐段独立选轴时翻转。 */
  function sweep(path: Vec3[], outline: [number, number][], steps: number) {
    if (
      path.length < 2 ||
      outline.length < 3 ||
      !Number.isSafeInteger(steps) ||
      steps < 1 ||
      path.some(
        (p, i) => p.length !== 3 || !p.every(Number.isFinite) || (i > 0 && p.every((v, k) => v === path[i - 1]![k]))
      ) ||
      outline.some((p) => p.length !== 2 || !p.every(Number.isFinite))
    )
      throw new Error('E_SWEEP_INPUT')
    const section = new T.Shape(outline.map((p) => new T.Vector2(...p)))
    if (T.ShapeUtils.area(section.getPoints()) === 0) throw new Error('E_SWEEP_SECTION')
    const extrudePath = new T.CatmullRomCurve3(path.map((p) => new T.Vector3(...p)))
    return new T.ExtrudeGeometry(section, { steps, extrudePath, bevelEnabled: false })
  }

  /** 仅处理作者显式标为静态、尚未挂载的局部网格，活动和透明对象保持独立。 */
  function staticGroup(meshes: any[]) {
    const group = new T.Group()
    const groups = new Map<string, any[]>()
    if (meshes.some((mesh) => mesh.parent)) throw new Error('E_STATIC_PARENT')
    for (const mesh of meshes) {
      const m = mesh.material,
        g = mesh.geometry
      if (mesh.matrixAutoUpdate) mesh.updateMatrix()
      if (
        mesh.type !== 'Mesh' ||
        mesh.isBatchedMesh ||
        mesh.isInstancedMesh ||
        mesh.children.length ||
        !mesh.visible ||
        Array.isArray(m) ||
        m.transparent ||
        m.transmission > 0 ||
        m.isShaderMaterial ||
        m.onBeforeCompile !== T.Material.prototype.onBeforeCompile ||
        g.isInstancedBufferGeometry ||
        !g.attributes.position ||
        mesh.matrix.determinant() <= 0 ||
        Object.keys(g.morphAttributes).length ||
        g.drawRange.start !== 0 ||
        g.drawRange.count !== Infinity ||
        mesh.customDepthMaterial ||
        mesh.customDistanceMaterial ||
        mesh.onBeforeShadow !== T.Object3D.prototype.onBeforeShadow ||
        mesh.onAfterShadow !== T.Object3D.prototype.onAfterShadow ||
        mesh.onBeforeRender !== T.Object3D.prototype.onBeforeRender ||
        mesh.onAfterRender !== T.Object3D.prototype.onAfterRender
      ) {
        group.add(mesh)
        continue
      }
      const attrs = Object.keys(g.attributes)
        .sort()
        .map((k) => {
          const a = g.attributes[k]
          return [k, a.itemSize, a.normalized, a.array.constructor.name]
        })
      const key = JSON.stringify([
        m.uuid,
        mesh.castShadow,
        mesh.receiveShadow,
        mesh.layers.mask,
        mesh.renderOrder,
        mesh.frustumCulled,
        !!g.index,
        attrs
      ])
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(mesh)
    }
    for (const items of groups.values()) {
      const first = items[0]
      if (items.length === 1) {
        group.add(first)
        continue
      }
      const geometries = [...new Set(items.map((o) => o.geometry))]
      let batch: any
      if (geometries.length === 1) {
        batch = new T.InstancedMesh(first.geometry, first.material, items.length)
        items.forEach((o, i) => batch.setMatrixAt(i, o.matrix))
        batch.instanceMatrix.needsUpdate = true
      } else {
        const vertices = geometries.reduce((s, g) => s + g.attributes.position.count, 0)
        const indices = geometries.reduce((s, g) => s + (g.index?.count ?? 0), 0)
        batch = new T.BatchedMesh(items.length, vertices, indices, first.material)
        const ids = new Map(geometries.map((g) => [g, batch.addGeometry(g)]))
        for (const o of items) batch.setMatrixAt(batch.addInstance(ids.get(o.geometry)), o.matrix)
        batch.perObjectFrustumCulled = first.frustumCulled
      }
      batch.castShadow = first.castShadow
      batch.receiveShadow = first.receiveShadow
      batch.renderOrder = first.renderOrder
      batch.layers.mask = first.layers.mask
      batch.frustumCulled = first.frustumCulled
      group.add(batch)
    }
    return group
  }

  const crowd = (actors: GroundActor[]) => groundCast(T, actors)
  return { sweep, staticGroup, crowd }
}
