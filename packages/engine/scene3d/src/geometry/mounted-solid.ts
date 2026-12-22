import type { CsgAdapter } from '../model-doc.ts'
import type { Vec3 } from '@framegantry/schema'
import { solidBoolean } from './solid-boolean.ts'
import { profileGeometry, solidAxis, type ProfileInput } from './solid-profile.ts'
import { refuseSolid } from './section.ts'
import { arrayOf } from './array.ts'
import { admitStaticSurface } from './recorded-ray.ts'

type ArrayInput = {
  kind: 'array'
  source: any
  pattern: 'linear' | 'radial'
  count: number
  axis: Vec3
  pitch: number
  pivot: Vec3
  followRotation: boolean
  mode: 'instances' | 'separate'
}
type Input = { id: string } & (
  ArrayInput | Parameters<typeof solidBoolean>[2] | (ProfileInput & { material: any; slots?: Record<string, any> })
)
type Scope = { retainResource?: (r: { dispose(): void }) => void; readScene?: () => unknown }

export function pattern(T: any, id: string, request: ArrayInput) {
  const { source, pattern, count, axis, pitch, pivot, followRotation, mode } = request
  if (
    !(source instanceof T.Mesh) ||
    source.parent ||
    source.isInstancedMesh ||
    source.isSkinnedMesh ||
    source.children.length ||
    !Number.isSafeInteger(count) ||
    count <= 0 ||
    !Number.isSafeInteger(count * 16) ||
    !Number.isFinite(pitch) ||
    pitch === 0 ||
    !['linear', 'radial'].includes(pattern) ||
    !['instances', 'separate'].includes(mode) ||
    pivot.length !== 3 ||
    !pivot.every(Number.isFinite) ||
    typeof followRotation !== 'boolean'
  )
    refuseSolid('invalid array template or placement')
  if (source.matrixAutoUpdate) source.updateMatrix()
  const initial = source.matrix.clone()
  if (!initial.elements.every(Number.isFinite) || !(initial.determinant() > 0))
    refuseSolid('invalid template transform')
  const direction = solidAxis(T, axis),
    center = new T.Vector3(...pivot),
    start = new T.Vector3().setFromMatrixPosition(initial)
  const occupied = new Set<string>()
  const placements = Array.from({ length: count }, (_, i) => {
    const matrix = initial.clone()
    const pos = start.clone()
    if (pattern === 'linear') pos.addScaledVector(direction, i * pitch)
    else {
      const angle = (((pitch * i) % 360) * Math.PI) / 180
      const rotation = new T.Matrix4().makeRotationAxis(direction, angle)
      pos.sub(center).applyMatrix4(rotation).add(center)
      if (followRotation) matrix.premultiply(rotation)
    }
    const values = pos.toArray().map(Math.fround)
    const key = JSON.stringify(values)
    if (occupied.has(key) || !values.every(Number.isFinite)) refuseSolid('coincident or unrepresentable placements')
    occupied.add(key)
    return { id: id + '/' + i, matrix: matrix.setPosition(pos) }
  })
  if (mode === 'instances') {
    const result = arrayOf(T, source, placements)
    return { ...result, placements }
  }
  const object = new T.Group()
  for (const placement of placements) {
    const mesh = source.clone(false)
    mesh.name = placement.id
    mesh.matrix.copy(placement.matrix)
    mesh.matrixAutoUpdate = false
    object.add(mesh)
  }
  return { object, placements, ids: placements.map((p) => p.id) }
}

export function mountedSolid(T: any, csg: CsgAdapter, scope: Scope) {
  const ids = new Set<string>()
  return (input: Input) => {
    const { id } = input
    const scene: any = scope.readScene?.()
    if (!id?.trim() || ids.has(id) || !scope.retainResource || !scene) throw Error('E_SOLID: invalid mount or id')
    const objectLease = new T.EventDispatcher()
    let live = true
    const cleanup: (() => void)[] = []
    function dispose() {
      if (!live) return
      live = false
      for (const fn of cleanup.reverse()) fn()
      objectLease.dispatchEvent({ type: 'dispose' })
    }
    function register(object: any) {
      scene.add(object)
      cleanup.push(() => object.removeFromParent())
      scope.retainResource!(Object.assign(objectLease, { dispose }))
      ids.add(id)
    }
    try {
      if (input.kind === 'array') {
        const result = pattern(T, id, input)
        if (input.mode === 'instances') cleanup.push(() => result.object.dispose())
        register(result.object)
        return { ...result, status: 'array' as const }
      }
      const result =
        input.kind === 'boolean'
          ? solidBoolean(T, csg, input)
          : { status: 'profile' as const, ...profileGeometry(T, input) }
      if (result.status === 'empty') {
        ids.add(id)
        return result
      }
      const { geometry, groups } = result
      cleanup.push(() => geometry.dispose())
      const materials =
        result.status === 'solid'
          ? result.materials
          : groups.map((group) => {
              if (input.kind === 'boolean') return refuseSolid('missing slot')
              return input.slots && Object.hasOwn(input.slots, group.slot) ? input.slots[group.slot] : input.material
            })
      const object = new T.Mesh(geometry, materials)
      object.name = id
      register(object)
      const bound = admitStaticSurface(T, scene, object, id, 1)
      const bands = JSON.stringify(geometry.groups)
      const stale = () => dispose()
      object.addEventListener('removed', stale)
      cleanup.push(() => object.removeEventListener('removed', stale))
      const verify = () => {
        if (!live || scope.readScene?.() !== scene || JSON.stringify(geometry.groups) !== bands)
          refuseSolid('stale mesh')
        bound.verify()
      }
      for (const resource of bound.resources) {
        resource.addEventListener('dispose', stale)
        cleanup.push(() => resource.removeEventListener('dispose', stale))
      }
      return {
        status: 'solid' as const,
        object,
        groups: structuredClone(groups),
        sourceAt(faceId: number) {
          verify()
          if (!Number.isSafeInteger(faceId) || faceId < 0) refuseSolid('invalid face id')
          return structuredClone(
            groups.find((g) => g.start <= faceId * 3 && faceId * 3 < g.start + g.count) ?? refuseSolid('unknown face')
          )
        }
      }
    } catch (error) {
      dispose()
      throw error
    }
  }
}
