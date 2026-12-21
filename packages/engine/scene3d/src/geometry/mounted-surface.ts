import type { Vec3 } from '@framegantry/schema'
import { sceneInputSignature } from '../scene-preparation.ts'
import { sampledHeightField } from '../terrain/field.ts'
import { terrainGridGeometry, terrainVertexSlopes } from '../terrain/mesh.ts'
import { selectedTriangleRanges } from './intersections.ts'
import { admitStaticSurface } from './recorded-ray.ts'
import { bindSurfaceQueries } from './surface-selection.ts'

type HeightInput = {
  kind: 'elevation'
  order: 'z-x'
  origin: [number, number]
  size: [number, number]
  datum: number
  segments: number
  samples: number[]
  controls?: { x: number; z: number; height: number }[]
  colorRange?: [number, number]
}
type RawInput = {
  kind: 'triangles'
  position: number[]
  index?: number[]
  normal?: number[]
  uv?: number[]
  tangent?: number[]
  groups?: { start: number; count: number; materialIndex: number }[]
  drawRange?: { start: number; count: number }
}
type Registration = {
  surfaceId: string
  units: 'm'
  source: HeightInput | RawInput | { kind: 'mounted'; mesh: any }
  material?: any
  parent?: any
  anchors?: Record<string, Vec3>
  expectedSignature?: string
}
const refuse = (reason: string): never => {
  throw Error('E_SURFACE_INPUT: ' + reason)
}
const finite = (x: number[]) => Array.isArray(x) && Array.from(x).every(Number.isFinite)

function elevation(T: any, input: HeightInput) {
  const { segments: n, size, origin, datum, samples } = input
  if (
    !Number.isSafeInteger(n) ||
    n < 8 ||
    n > 256 ||
    input.order !== 'z-x' ||
    'seed' in input ||
    'heightScale' in input ||
    !Number.isFinite(datum) ||
    !finite(size) ||
    size.length !== 2 ||
    size.some((s) => s <= 0) ||
    !finite(origin) ||
    origin.length !== 2 ||
    !finite(samples) ||
    samples.length !== (n + 1) ** 2
  )
    refuse('expected a finite row-major elevation grid, 8..256 cells per axis')
  const values = Float32Array.from(samples, (s) => datum + s)
  if (!values.every(Number.isFinite)) refuse('height exceeds Float32')
  let min = Infinity,
    max = -Infinity
  for (const y of values) {
    min = Math.min(min, y)
    max = Math.max(max, y)
  }
  if (max - min > 500) refuse('terrain height span exceeds 500 m')
  const field = sampledHeightField(input, values, [...origin])
  for (const { x, z, height } of input.controls ?? []) {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(z) ||
      !Number.isFinite(height) ||
      x < origin[0] ||
      z < origin[1] ||
      x > origin[0] + size[0] ||
      z > origin[1] + size[1] ||
      Math.fround(field.heightAt(x, z)) !== Math.fround(height)
    )
      refuse('elevation control mismatch')
  }
  if (input.colorRange !== undefined) {
    const r = input.colorRange
    if (!finite(r) || r.length !== 2 || r[0] >= r[1] || min < r[0] || max > r[1]) refuse('invalid shading range')
  }
  const geometry = terrainGridGeometry(T, input, values, origin)
  if (input.colorRange) {
    const [low, high] = input.colorRange
    geometry.setAttribute(
      'elevationRatio',
      new T.BufferAttribute(
        Float32Array.from(values, (y) => (y - low) / (high - low)),
        1
      )
    )
  }
  return { geometry, heightAt: field.heightAt }
}

function triangles(T: any, raw: RawInput) {
  const geometry = new T.BufferGeometry()
  const n = raw.position.length / 3
  for (const [key, size] of [
    ['position', 3],
    ['normal', 3],
    ['uv', 2],
    ['tangent', 4]
  ] as const) {
    const src = raw[key]
    if (src === undefined) continue
    if (!finite(src) || src.length !== n * size) refuse(key + ' length or finite values')
    const data = new Float32Array(src)
    if (!data.every(Number.isFinite)) refuse(key + ' exceeds Float32')
    geometry.setAttribute(key, new T.BufferAttribute(data, size))
  }
  if (raw.index !== undefined) {
    if (!finite(raw.index) || raw.index.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= n))
      refuse('invalid triangle index')
    geometry.setIndex([...raw.index])
  }
  if (!raw.normal) geometry.computeVertexNormals()
  for (const group of raw.groups ?? []) geometry.addGroup(group.start, group.count, group.materialIndex)
  if (raw.drawRange) geometry.setDrawRange(raw.drawRange.start, raw.drawRange.count)
  return { geometry, heightAt: undefined }
}

export function validateTopology(T: any, mesh: any) {
  const g = mesh.geometry
  const { position, normal } = g.attributes
  const rows = g.index?.count ?? position.count
  const slots = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  const interval = (start: number, count: number) => {
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      start % 3 ||
      !Number.isSafeInteger(count) ||
      count < 3 ||
      count % 3 ||
      start + count > rows
    )
      refuse('invalid triangle interval')
  }
  const range = g.drawRange
  interval(range.start, range.count === Infinity ? rows - range.start : range.count)
  let end = 0
  for (const { start, count, materialIndex } of [...g.groups].sort((a, b) => a.start - b.start)) {
    interval(start, count)
    if (start < end || !Number.isSafeInteger(materialIndex) || (Array.isArray(mesh.material) && !slots[materialIndex]))
      refuse('overlapping groups or invalid material slot')
    end = start + count
  }
  const ranges = selectedTriangleRanges(g, mesh.material)
  if (!ranges.length) refuse('no effective triangles')
  const at = (k: number) => (g.index ? g.index.getX(k) : k)
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  for (let i = 0; i < rows; i += 3) {
    const ids = [at(i), at(i + 1), at(i + 2)]
    if (ids.some((j) => !Number.isSafeInteger(j) || j < 0 || j >= position.count)) refuse('out of bounds vertex index')
    a.fromBufferAttribute(position, ids[0])
    b.fromBufferAttribute(position, ids[1])
    c.fromBufferAttribute(position, ids[2])
    if (!b.sub(a).cross(c.sub(a)).lengthSq()) refuse('collapsed triangle ' + i / 3)
    if (ids.some((j) => !a.fromBufferAttribute(normal, j).lengthSq())) refuse('zero normal')
  }
  return ranges
}

export function mountedSurfaces(T: any, readScene?: () => unknown, retain?: (resource: { dispose(): void }) => void) {
  const ids = new Set<string>()
  const owned = new WeakSet<object>()
  return ({ source, surfaceId, units, parent, material, anchors = {}, expectedSignature }: Registration) => {
    const scene = readScene?.()
    if (!scene || !retain || !surfaceId?.trim() || ids.has(surfaceId) || units !== 'm')
      return refuse('scope, units or duplicate surface')
    const root = parent ?? scene
    const data =
      source.kind === 'elevation' ? elevation(T, source) : source.kind === 'triangles' ? triangles(T, source) : null
    const mesh = source.kind === 'mounted' ? source.mesh : data && material ? new T.Mesh(data.geometry, material) : null
    if (!mesh || owned.has(mesh) || (source.kind === 'mounted' && (parent || material)))
      return refuse('invalid or duplicate mesh')
    if (data) root.add(mesh)
    try {
      const bound = admitStaticSurface(T, scene, mesh, surfaceId, 1)
      const g = mesh.geometry
      const ranges = validateTopology(T, mesh)
      if (!Number.isFinite(mesh.matrixWorld.determinant()) || mesh.matrixWorld.determinant() === 0)
        refuse('singular transform')
      const local = structuredClone(anchors)
      if (Object.entries(local).some(([key, p]) => !key.trim() || !finite(p) || p.length !== 3))
        refuse('invalid anchor')
      const signature = sceneInputSignature({
        version: 'mesh-1',
        units,
        source: source.kind === 'mounted' ? source.kind : source,
        anchors: local,
        matrix: mesh.matrixWorld.toArray(),
        ranges,
        groups: g.groups,
        index: g.index ? Array.from(g.index.array) : null,
        attributes: Object.fromEntries(
          Object.entries(g.attributes).map(([name, attr]: [string, any]) => [
            name,
            [attr.itemSize, attr.normalized, attr.array.constructor.name, Array.from(attr.array)]
          ])
        )
      })
      if (expectedSignature !== undefined && signature !== expectedSignature) refuse('stale source ' + surfaceId)
      let live = true
      const lease = new T.EventDispatcher()
      function dispose() {
        if (!live) return
        live = false
        for (const p of bound.parents) p.removeEventListener('removed', dispose)
        for (const r of bound.resources) r.removeEventListener('dispose', dispose)
        lease.dispatchEvent({ type: 'dispose' })
      }
      retain(Object.assign(lease, { dispose }))
      for (const p of bound.parents) p.addEventListener('removed', dispose)
      for (const r of bound.resources) r.addEventListener('dispose', dispose)
      ids.add(surfaceId)
      owned.add(mesh)
      const verify = () => {
        if (!live || readScene?.() !== scene) refuse('stale surface ' + surfaceId)
        bound.verify()
      }
      const query = bindSurfaceQueries(T, [{ surfaceId, mesh }])
      return {
        mesh,
        surfaceId,
        signature,
        ranges,
        ...(data?.heightAt
          ? {
              heightAt: (x: number, z: number) => {
                verify()
                return data.heightAt!(x, z)
              },
              slopes: terrainVertexSlopes(g)
            }
          : {}),
        anchor(key: string) {
          verify()
          if (!Object.hasOwn(local, key)) refuse('unknown anchor ' + key)
          return new T.Vector3(...local[key]!).applyMatrix4(mesh.matrixWorld).toArray() as Vec3
        },
        ray(...args: Parameters<typeof query.ray>) {
          verify()
          return query.ray(...args)
        },
        nearest(...args: Parameters<typeof query.nearest>) {
          verify()
          return query.nearest(...args)
        },
        support(...args: Parameters<typeof query.support>) {
          verify()
          return query.support(...args)
        }
      }
    } catch (error) {
      if (data) {
        mesh.removeFromParent()
        data.geometry.dispose()
      }
      throw error
    }
  }
}
