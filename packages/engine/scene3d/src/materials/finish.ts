import { TOKEN } from '../validate.ts'

type Token<T> = { key: string; as: T }
type Scalar = Token<'number'>
type MapInput = { assetId: string; uvSet: number; data: 'normal' | 'brush' | 'thickness' }
type Glass = {
  kind: 'glass'
  color: Token<'srgb'>
  roughness: Scalar
  transmission: Scalar
  thickness: Scalar
  ior: Scalar
}
export type Finish = {
  base:
    | Glass
    | {
        kind: 'metal'
        color: Token<'srgb'>
        roughness: Scalar
        metalness: Scalar
        brush?: { amount: Scalar; radians: Scalar; direction?: MapInput }
      }
    | {
        kind: 'frost'
        glass: Glass
        diffusion: Scalar
        normalMap?: MapInput
        mode: 'transmission' | 'screen'
        maxRadiusPx?: number
      }
  clear?: { amount: Scalar; roughness: Scalar }
  film?: { strength: Scalar; ior: Scalar; thicknessNm: readonly [Scalar, Scalar]; map?: MapInput }
}
type Scope = {
  readScene?: () => unknown
  resolveToken?: (token: string) => number | string | null
  retainResource?: (resource: { dispose(): void }) => void
  finishTexture?: (id: string, channel: 'normal' | 'roughness') => Promise<unknown>
  registerFinish?: (mesh: any, slot: number, material: any, radius?: number) => () => void
}
const refuse = (reason: string): never => {
  throw Error('E_SURFACE_FINISH: ' + reason)
}
const only = (value: object, keys: string[]) => {
  if (!value || typeof value !== 'object' || Object.keys(value).some((k) => !keys.includes(k)))
    refuse('unknown finish option')
}
function basis(T: any, g: any, uv: number, needsMap: boolean) {
  const { normal, position } = g.attributes
  if (!normal || normal.count !== position.count) return refuse('missing shading normals')
  let tangent = g.attributes.tangent
  if (!tangent) {
    if (!g.attributes.uv || !g.index) return refuse('missing tangent or indexed UV')
    // 计算所需属性的私有副本，不能改动共享几何上的原始参数。
    g.computeTangents()
    tangent = g.attributes.tangent
  }
  if (!tangent || tangent.itemSize !== 4 || tangent.count !== normal.count || (needsMap && uv !== 0))
    refuse('invalid tangent basis')
  const n = new T.Vector3(),
    t = new T.Vector3()
  const used = g.index ? new Set(g.index.array) : null
  for (let i = 0; i < tangent.count; i++) {
    // 球极处保留了没有索引引用的缝合顶点，它们不会插值到有效三角面。
    if (used && !used.has(i)) continue
    n.fromBufferAttribute(normal, i).normalize()
    t.fromBufferAttribute(tangent, i)
    const sign = tangent.getW(i)
    t.addScaledVector(n, -n.dot(t)).normalize()
    if (!n.lengthSq() || !t.lengthSq() || Math.abs(sign) !== 1) refuse('degenerate tangent')
    tangent.setXYZW(i, t.x, t.y, t.z, sign)
  }
  tangent.needsUpdate = true
}

/** 等待所有数据纹理准备后才交换一个槽位。失败与卸载只撤销仍属于本次登记的替换。 */
export function mountedFinish(T: any, scope: Scope) {
  const claims = new WeakMap<object, Set<number>>()
  type Basis = { geometry: any; source: any; readers: number; dropped: boolean }
  const bases = new WeakMap<object, Basis>()
  function token(value: Scalar | Token<'srgb'>, as: string) {
    only(value, ['key', 'as'])
    if (value.as !== as || !TOKEN.test(value.key)) refuse('invalid token role')
    return scope.resolveToken?.(value.key)
  }
  function scalar(key: Scalar, min = 0, max = 1) {
    const value = token(key, 'number')
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return refuse('invalid ' + key.key)
    const n = Number(value)
    if (!Number.isFinite(n) || n < min || n > max) return refuse('out of range ' + key.key)
    return n
  }
  return async (mesh: any, slot: number, input: Finish) => {
    const scene = scope.readScene?.()
    if (!scene || !scope.retainResource || !(mesh instanceof T.Mesh) || !Number.isSafeInteger(slot) || slot < 0)
      return refuse('foreign mesh or slot')
    const read = () => (Array.isArray(mesh.material) ? mesh.material[slot] : slot === 0 ? mesh.material : undefined)
    const write = (material: any) => {
      if (Array.isArray(mesh.material)) {
        const slots = [...mesh.material]
        slots[slot] = material
        mesh.material = slots
      } else mesh.material = material
    }
    const old = read(),
      original = mesh.geometry
    const slots = claims.get(mesh) ?? new Set<number>()
    if (
      !(old instanceof T.Material) ||
      !(original instanceof T.BufferGeometry) ||
      slots.has(slot) ||
      (Array.isArray(mesh.material) && !original.groups.some((g: any) => g.materialIndex === slot && g.count))
    )
      return refuse('slot missing, unused or already bound')
    const check = () => {
      let root = mesh
      while (root.parent) root = root.parent
      if (root !== scene || scope.readScene?.() !== scene || read() !== old || mesh.geometry !== original)
        refuse('stale mesh')
    }
    check()
    only(input, ['base', 'clear', 'film'])
    const { base, clear, film } = input
    if (!['glass', 'metal', 'frost'].includes(base.kind)) return refuse('unknown finish')
    const substrate = base.kind === 'frost' ? base.glass : base
    const raw = token(substrate.color, 'srgb')
    if (typeof raw !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return refuse('invalid tint')
    const material = new T.MeshPhysicalMaterial({ color: raw, side: old.side, roughness: scalar(substrate.roughness) })
    const lease = new T.EventDispatcher()
    let live = true,
      shared: Basis | undefined,
      unregister: (() => void) | undefined
    let freed = false
    material.addEventListener('dispose', () => {
      freed = true
    })
    const dispose = () => {
      if (!live) return
      live = false
      slots.delete(slot)
      unregister?.()
      if (read() === material) write(old)
      // 同一几何的不同槽可能按任意次序解绑。仅最后一位读者恢复原件。
      if (shared && --shared.readers === 0) {
        if (bases.get(mesh) === shared) bases.delete(mesh)
        if (mesh.geometry === shared.geometry) mesh.geometry = shared.source
        if (!shared.dropped) shared.geometry.dispose()
      }
      if (!freed) material.dispose()
      lease.dispatchEvent({ type: 'dispose' })
    }
    slots.add(slot)
    claims.set(mesh, slots)
    const texture = async (map: MapInput, data: MapInput['data']) => {
      only(map, ['assetId', 'uvSet', 'data'])
      const uv = original.attributes[map.uvSet ? 'uv' + map.uvSet : 'uv']
      if (
        data !== map.data ||
        !map.assetId?.trim() ||
        !Number.isSafeInteger(map.uvSet) ||
        map.uvSet < 0 ||
        map.uvSet > 3 ||
        uv?.itemSize !== 2 ||
        uv.count !== original.attributes.position.count ||
        !scope.finishTexture
      )
        return refuse('invalid data texture or UV for ' + data)
      for (let i = 0; i < uv.count; i++)
        if (!Number.isFinite(uv.getX(i)) || !Number.isFinite(uv.getY(i))) refuse('invalid UV')
      const t = await scope.finishTexture(map.assetId, data === 'normal' ? 'normal' : 'roughness')
      if (!(t instanceof T.Texture) || (t as any).colorSpace !== T.NoColorSpace)
        return refuse('expected local linear texture')
      ;(t as any).channel = map.uvSet
      return t
    }
    try {
      scope.retainResource(Object.assign(lease, { dispose }))
      let radius: number | undefined
      if (base.kind === 'metal') {
        only(base, ['kind', 'color', 'roughness', 'metalness', 'brush'])
        material.metalness = scalar(base.metalness)
        if (base.brush) {
          only(base.brush, ['amount', 'radians', 'direction'])
          material.anisotropy = scalar(base.brush.amount)
          material.anisotropyRotation = scalar(base.brush.radians, -Infinity, Infinity)
          const map = base.brush.direction
          if (material.anisotropy > 0) {
            const existing = bases.get(mesh)
            if (existing) {
              if (existing.geometry !== original || existing.dropped || (map && map.uvSet !== 0))
                refuse('stale tangent basis or invalid UV')
              shared = existing
              existing.readers++
            } else {
              const entry: Basis = { geometry: original.clone(), source: original, readers: 1, dropped: false }
              shared = entry
              entry.geometry.addEventListener('dispose', () => {
                entry.dropped = true
              })
              basis(T, entry.geometry, map?.uvSet ?? 0, !!map)
            }
          }
          if (map) material.anisotropyMap = await texture(map, 'brush')
        }
      } else {
        const glass = base.kind === 'frost' ? base.glass : base
        only(glass, ['kind', 'color', 'roughness', 'ior', 'transmission', 'thickness'])
        if (glass.kind !== 'glass') refuse('expected glass')
        material.transmission = scalar(glass.transmission)
        material.thickness = scalar(glass.thickness, 0, Infinity)
        material.ior = scalar(glass.ior, 1, 2.333)
        if (base.kind === 'frost') {
          only(base, ['kind', 'glass', 'diffusion', 'mode', 'normalMap', 'maxRadiusPx'])
          const amount = scalar(base.diffusion)
          if (base.normalMap) material.normalMap = await texture(base.normalMap, 'normal')
          if (base.mode === 'screen') {
            if (
              !scope.registerFinish ||
              !Number.isSafeInteger(base.maxRadiusPx) ||
              !(base.maxRadiusPx! > 0) ||
              clear ||
              film
            )
              refuse('screen diffusion requires a finite radius and one uncoated reader')
            radius = Math.round(amount * base.maxRadiusPx!)
          } else if (base.mode === 'transmission' && base.maxRadiusPx === undefined)
            material.roughness = 1 - (1 - material.roughness) * (1 - amount)
          else refuse('incompatible frost mode')
        }
      }
      if (clear) {
        only(clear, ['amount', 'roughness'])
        material.clearcoat = scalar(clear.amount)
        material.clearcoatRoughness = scalar(clear.roughness)
      }
      if (film) {
        only(film, ['strength', 'ior', 'thicknessNm', 'map'])
        material.iridescence = scalar(film.strength)
        material.iridescenceIOR = scalar(film.ior, 1, 2.333)
        const range = film.thicknessNm.map((k) => scalar(k, 0, Infinity))
        if (range.length !== 2 || range[0]! > range[1]!) refuse('invalid film thickness')
        material.iridescenceThicknessMinimum = range[0]
        material.iridescenceThicknessMaximum = range[1]
        if (film.map) material.iridescenceThicknessMap = await texture(film.map, 'thickness')
      }
      check()
      if (!live || shared?.dropped) refuse('disposed before upload')
      unregister = scope.registerFinish?.(mesh, slot, material, radius)
      scope.retainResource(old)
      if (shared && shared.geometry !== original) {
        scope.retainResource(original)
        bases.set(mesh, shared)
        mesh.geometry = shared.geometry
      }
      write(material)
      return { material, dispose }
    } catch (error) {
      dispose()
      throw error
    }
  }
}
