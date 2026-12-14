import type { Vec3 } from './model-doc.ts'

type Finish = 'wood' | 'metal' | 'glass' | 'cloth' | 'stone'
interface Surface {
  kind: Finish
  color: string
  scale?: number
  seed?: number
  wear?: number
}
interface Actor {
  position: Vec3
  height: number
  seed: number
  pose: 'stand' | 'sit' | 'walk'
  outfit: any
  skin: any
  path?: Vec3[]
  speed?: number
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

  /** 以足底为原点的体块人群。每位演员独立的局部时相从种子取得。 */
  function crowd(actors: Actor[]) {
    const root = new T.Group()
    const limb = new T.BoxGeometry(1, 1, 1)
    const head = new T.SphereGeometry(0.078, 14, 10)
    const samples = actors.map(({ height, seed, position, pose, outfit, skin, path, speed = 1 }) => {
      if (
        !Number.isFinite(height) ||
        height <= 0 ||
        !Number.isSafeInteger(seed) ||
        position.length !== 3 ||
        !position.every(Number.isFinite) ||
        !['stand', 'sit', 'walk'].includes(pose) ||
        !Number.isFinite(speed) ||
        speed <= 0 ||
        !skin?.isMaterial ||
        !outfit?.isMaterial
      )
        throw new Error('E_ACTOR_INPUT')
      const actor = new T.Group()
      const rng = random(seed)
      const phase = rng() * Math.PI * 2,
        width = 0.92 + 0.16 * rng()
      root.add(actor)
      actor.position.set(...position)
      actor.scale.set(height * width, height, height)
      const seated = pose === 'sit'
      const hip = seated ? 0.25 : 0.5
      const pathCurve = path && new T.CatmullRomCurve3(path.map((p) => new T.Vector3(...p)))
      if (
        path &&
        (pose !== 'walk' ||
          path.length < 2 ||
          path.some((p) => p.length !== 3 || !p.every(Number.isFinite)) ||
          !(pathCurve.getLength() > 0))
      )
        throw new Error('E_ACTOR_PATH')
      function part(parent: any, geometry: any, mat: any, x: number, y: number, z: number) {
        const mesh = new T.Mesh(geometry, mat)
        mesh.position.set(x, y, z)
        mesh.castShadow = true
        parent.add(mesh)
        return mesh
      }
      part(actor, limb, outfit, 0, hip + 0.17, 0).scale.set(0.22, 0.34, 0.14)
      const face = part(actor, head, skin, 0, hip + 0.415, 0)
      const sides = [-1, 1].map((side) => {
        const arm = new T.Group(),
          leg = new T.Group()
        arm.position.set(side * 0.15, hip + 0.295, 0)
        leg.position.set(side * 0.062, hip, 0)
        actor.add(arm, leg)
        part(arm, limb, skin, 0, -0.18, 0).scale.set(0.066, 0.36, 0.075)
        part(leg, limb, outfit, 0, -0.125, 0).scale.set(0.094, 0.25, 0.115)
        const knee = new T.Group()
        knee.position.y = -0.25
        leg.add(knee)
        part(knee, limb, outfit, 0, -0.125, 0).scale.set(0.083, 0.25, 0.095)
        return { side, arm, leg, knee }
      })
      return (seconds: number) => {
        const time = pathCurve ? Math.max(0, Math.min(seconds, pathCurve.getLength() / speed)) : seconds
        const t = (time * speed * 2 * Math.PI) / height + phase
        if (pathCurve) {
          const u = Math.min(1, (time * speed) / pathCurve.getLength())
          actor.position.copy(pathCurve.getPointAt(u)).add(new T.Vector3(...position))
          const tangent = pathCurve.getTangentAt(u)
          actor.rotation.y = Math.atan2(tangent.x, tangent.z)
        }
        face.rotation.y = 0.15 * Math.sin(t * 0.4)
        for (const { side, arm, leg, knee } of sides) {
          const swing = pose === 'walk' ? side * Math.sin(t) : 0
          arm.rotation.x = seated ? -0.8 : swing * 0.43 + 0.04 * Math.sin(t)
          leg.rotation.x = seated ? -Math.PI / 2 : -swing * 0.4
          knee.rotation.x = seated ? Math.PI / 2 : Math.max(0, swing) * 0.45
        }
      }
    })
    function setTime(seconds: number) {
      if (!Number.isFinite(seconds)) throw new Error('E_ACTOR_TIME')
      for (const sample of samples) sample(seconds)
    }
    setTime(0)
    return { root, setTime }
  }
  return { surface, sweep, staticGroup, crowd }
}
