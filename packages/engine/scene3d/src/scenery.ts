import type { Vec3 } from './model-doc.ts'
import { groundCast, type GroundActor } from './performers.ts'

type Finish = 'wood' | 'metal' | 'glass' | 'cloth' | 'stone'
interface Surface {
  kind: Finish
  color: string
  scale?: number
  seed?: number
  wear?: number
}
const finishes: Record<Finish, [number, number, number]> = {
  wood: [0.68, 0, 0.035],
  metal: [0.24, 0.9, 0.01],
  glass: [0.08, 0, 0.002],
  cloth: [0.94, 0, 0.045],
  stone: [0.86, 0, 0.07]
}

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

/** 只使用注入的 THREE。表面颜色由实例的主题解析器读取。 */
export function createScenery(T: any, resolveToken?: (key: string) => string | number | null) {
  function surface({ kind, color, scale = 1, seed = 1, wear = 0 }: Surface) {
    if (
      !Object.hasOwn(finishes, kind) ||
      !Number.isFinite(scale) ||
      scale <= 0 ||
      !Number.isFinite(wear) ||
      wear < 0 ||
      wear > 1 ||
      !Number.isInteger(seed)
    )
      throw new Error('E_SURFACE_INPUT')
    const base = resolveToken?.(color)
    if (typeof base !== 'string') throw new Error('E_MODEL_TOKEN_MISSING: ' + color)
    const [roughness, metalness, bumpScale] = finishes[kind]
    const size = 128,
      bytes = new Uint8Array(size * size * 4)
    const noise = random(seed)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = (x * Math.PI * 2) / size,
          v = (y * Math.PI * 2) / size
        const grain =
          kind === 'wood'
            ? Math.sin(u * 14 + Math.sin(v * 2) + 0.7 * Math.sin(3 * u + v))
            : kind === 'cloth'
              ? Math.sin(u * 32) * Math.sin(v * 32)
              : kind === 'metal'
                ? Math.sin(v * 49)
                : kind === 'stone'
                  ? Math.sin(3 * v + Math.cos(4 * u)) * Math.sin(7 * u + Math.sin(5 * v))
                  : 0
        const scratch = noise() < wear * 0.12
        const h = 0.5 + 0.25 * grain + 0.4 * (noise() - 0.5)
        const i = (x + y * size) * 4
        bytes[i] = Math.round(255 * (scratch ? 0.1 : h))
        bytes[i + 1] = Math.round(255 * (scratch ? 1 : 0.76 + 0.24 * h))
        bytes[i + 2] = Math.round(255 * (scratch ? 0.15 : 1))
        bytes[i + 3] = 255
      }
    const map = new T.DataTexture(bytes, size, size)
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.repeat.set(scale, scale)
    map.magFilter = T.LinearFilter
    map.minFilter = T.LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.needsUpdate = true
    const material = new T.MeshPhysicalMaterial({
      color: base,
      roughness,
      metalness,
      bumpScale,
      bumpMap: map,
      roughnessMap: map,
      metalnessMap: map,
      ...(kind === 'glass' ? { transparent: true, opacity: 0.33, depthWrite: false, clearcoat: 1 } : {})
    })
    material.addEventListener('dispose', () => map.dispose())
    return material
  }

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
  return { surface, sweep, staticGroup, crowd }
}
