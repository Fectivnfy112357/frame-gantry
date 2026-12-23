import { intactLayeredSurface } from '../materials/layered-surface.ts'
import type { Vec3 } from '@framegantry/schema'
import type { WorldRayRecord } from '../motion/world-motion.ts'
import type { ArchivedSurface } from './archived-ray.ts'
import { sealStationaryRaySurface, selectedTriangleRanges } from './intersections.ts'
import { bindSurfaceQueries } from './surface-selection.ts'
import { unitDirection } from './unit-direction.ts'

type Options = { record: string; units: 'm'; archive?: boolean }
type Scope = {
  readScene?: () => unknown
  recordRay?: (record: WorldRayRecord, sample?: object, verify?: () => void) => void
  retainResource?: (resource: { dispose(): void }) => void
}

export function validateMaterials(T: any, materials: any[]) {
  for (const material of materials) {
    if (
      !(material instanceof T.Material) ||
      material.isShaderMaterial ||
      material.displacementMap ||
      material.clippingPlanes?.length ||
      material.alphaTest > 0 ||
      material.alphaHash ||
      material.wireframe ||
      (material.onBeforeCompile !== T.Material.prototype.onBeforeCompile && !intactLayeredSurface(material))
    )
      throw Error('E_SURFACE_RECORD: unsupported material or vertex deformation')
  }
}

// 普通回查只保留请求和结果，仍需发现跳过 needsUpdate 的改写。
function sealAttribute(attribute: any, size: number, count: number) {
  if (!Number.isSafeInteger(count) || count <= 0 || attribute.itemSize !== size || attribute.count !== count)
    throw Error('E_SURFACE_RECORD: inconsistent buffer length')
  const array = attribute.array
  const values = array.slice()
  if (!values.every(Number.isFinite)) throw Error('E_SURFACE_RECORD: nonfinite buffer')
  return () =>
    attribute.array === array &&
    array.length === values.length &&
    values.every((x: number, index: number) => x === array[index])
}

function vertexArray(attribute: any) {
  if (!(attribute.array instanceof Float32Array) || attribute.normalized || attribute.isFloat16BufferAttribute)
    throw Error('E_SURFACE_ARCHIVE: expected Float32 positions and normals')
  const result = new Float32Array(attribute.count * 3)
  for (let i = 0; i < attribute.count; i++) {
    result[3 * i] = attribute.getX(i)
    result[3 * i + 1] = attribute.getY(i)
    result[3 * i + 2] = attribute.getZ(i)
  }
  return result
}

export function admitStaticSurface(T: any, scene: unknown, mesh: any, surfaceId: string, revision: number) {
  if (!(mesh instanceof T.Mesh) || !(mesh.geometry instanceof T.BufferGeometry) || mesh.isBatchedMesh)
    throw Error('E_SURFACE_RECORD: expected a local Three mesh')
  const stationary = sealStationaryRaySurface(mesh, surfaceId)
  const geometry = mesh.geometry
  const { position, normal } = geometry.attributes
  const index = geometry.index
  const data = [sealAttribute(position, 3, position.count), sealAttribute(normal, 3, position.count)]
  if (index) data.push(sealAttribute(index, 1, index.count))
  if ((index ?? position).count % 3) throw Error('E_SURFACE_RECORD: truncated triangles')
  const materials = Array.isArray(mesh.material) ? [...mesh.material] : [mesh.material]
  const parents: any[] = []
  for (let node = mesh; node && node !== scene; node = node.parent) parents.push(node)
  const verify = () => {
    const current = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    validateMaterials(T, materials)
    if (
      !parents.length ||
      parents.some((p, i) => p.parent !== (parents[i + 1] ?? scene)) ||
      materials.length !== current.length ||
      materials.some((m, i) => current[i] !== m) ||
      !stationary() ||
      !data.every((check) => check())
    )
      throw Error('E_SURFACE_RECORD: changed or foreign surface ' + surfaceId)
  }
  verify()
  return {
    evidence: { surfaceId, revision, worldMatrix: mesh.matrixWorld.toArray() as number[] },
    archive(): ArchivedSurface {
      return {
        surfaceId,
        revision,
        instanceId: null,
        worldMatrix: mesh.matrixWorld.toArray(),
        position: vertexArray(position),
        normal: vertexArray(normal),
        index: index ? Uint32Array.from({ length: index.count }, (_, i) => index.getX(i)) : null,
        ranges: selectedTriangleRanges(geometry, mesh.material),
        space: 'local-m',
        algorithm: 'triangle-bvh-1',
        mode: 'static'
      }
    },
    verify,
    parents,
    resources: [geometry, ...materials]
  }
}

export function mountedQueries(T: any, scope: Scope) {
  let revision = 0
  return (targets: Parameters<typeof bindSurfaceQueries>[1], options?: Options) => {
    const queries = bindSurfaceQueries(T, targets)
    if (options === undefined) return queries
    const { readScene, recordRay, retainResource } = scope
    const scene = readScene?.()
    if (
      !scene ||
      !recordRay ||
      !retainResource ||
      !targets.length ||
      options?.units !== 'm' ||
      (options.archive !== undefined && typeof options.archive !== 'boolean') ||
      typeof options.record !== 'string' ||
      !options.record.trim()
    )
      throw Error('E_SURFACE_RECORD: recorded rays require mounted targets, metres and a reader key')
    const reader = options.record
    const entries = targets.map(({ surfaceId, mesh }) => admitStaticSurface(T, scene, mesh, surfaceId, ++revision))
    const surfaces = options.archive ? entries.map((entry) => entry.archive()) : undefined
    let live = true
    const lifetime = new T.EventDispatcher()
    const listeners: (() => void)[] = []
    function dispose() {
      if (!live) return
      live = false
      for (const off of listeners.splice(0)) off()
      lifetime.dispatchEvent({ type: 'dispose' })
    }
    function watch(node: any, event: string) {
      node.addEventListener(event, dispose)
      listeners.push(() => node.removeEventListener(event, dispose))
    }
    retainResource(Object.assign(lifetime, { dispose }))
    for (const { parents, resources } of entries) {
      for (const node of parents) watch(node, 'removed')
      for (const node of resources) watch(node, 'dispose')
    }
    function verify() {
      if (!live || readScene?.() !== scene) throw Error('E_SURFACE_RECORD: expired mount')
      for (const entry of entries) entry.verify()
    }
    return {
      ray({ origin, direction, maxDistance }: Parameters<typeof queries.ray>[0], surfaceId?: string) {
        const unit = unitDirection(new T.Vector3(...direction))
        if (
          !unit ||
          origin.length !== 3 ||
          direction.length !== 3 ||
          !origin.every(Number.isFinite) ||
          !direction.every(Number.isFinite) ||
          !Number.isFinite(maxDistance) ||
          maxDistance <= 0
        )
          throw Error('E_SURFACE_RAY')
        const request = {
          reader,
          operation: 'ray' as const,
          origin: [...origin] as Vec3,
          direction: [...direction] as Vec3,
          unitDirection: unit.toArray(),
          maxDistance,
          ...(surfaceId === undefined ? {} : { surfaceId }),
          faceRule: 'effective-triangles-double-sided' as const,
          targets: entries.map((entry) => entry.evidence)
        }
        let hits
        try {
          verify()
          hits = queries.ray(request, surfaceId)
        } catch (error) {
          recordRay({ ...request, complete: false, error: String(error) })
          throw error
        }
        recordRay(
          { ...request, complete: true, hits: structuredClone(hits), ...(surfaces ? { surfaces } : {}) },
          undefined,
          verify
        )
        return hits
      },
      nearest(...args: Parameters<typeof queries.nearest>) {
        verify()
        return queries.nearest(...args)
      },
      support(...args: Parameters<typeof queries.support>) {
        verify()
        return queries.support(...args)
      }
    }
  }
}
