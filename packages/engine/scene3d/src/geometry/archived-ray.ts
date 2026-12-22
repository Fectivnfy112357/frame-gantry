import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import * as T from 'three'
import { bindSurfaceQueries } from './surface-selection.ts'

/** 索引保留原始绘制面顺序。ranges 是已裁剪、去重的有效三角范围。 */
export interface ArchivedSurface {
  surfaceId: string
  revision: number
  instanceId: number | null
  worldMatrix: number[]
  position: Float32Array
  normal: Float32Array
  index: Uint32Array | null
  ranges: { start: number; count: number }[]
  space: 'local-m'
  algorithm: 'triangle-bvh-1'
  mode: 'static' | 'deformed'
}

function restore(surface: ArchivedSurface, material: unknown) {
  const { worldMatrix, position, normal, index, ranges, surfaceId, revision, instanceId } = surface
  const refuse = (): never => {
    throw Error('E_SURFACE_ARCHIVE: invalid surface ' + surfaceId)
  }
  if (
    surface.space !== 'local-m' ||
    surface.algorithm !== 'triangle-bvh-1' ||
    !['static', 'deformed'].includes(surface.mode) ||
    !Number.isSafeInteger(revision) ||
    revision <= 0 ||
    (instanceId !== null && (!Number.isSafeInteger(instanceId) || instanceId < 0)) ||
    !Array.isArray(worldMatrix) ||
    worldMatrix.length !== 16 ||
    !worldMatrix.every(Number.isFinite) ||
    !(position instanceof Float32Array) ||
    !(normal instanceof Float32Array) ||
    !position.length ||
    position.length % 3 ||
    normal.length !== position.length ||
    !position.every(Number.isFinite) ||
    !normal.every(Number.isFinite) ||
    (index !== null && (!(index instanceof Uint32Array) || index.some((i) => i >= position.length / 3))) ||
    !Array.isArray(ranges)
  )
    refuse()
  const rows = index?.length ?? position.length / 3
  if (!rows || rows % 3) refuse()
  let end = -1
  for (const { start, count } of ranges) {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(count) ||
      start % 3 ||
      count % 3 ||
      start <= end ||
      count <= 0 ||
      start + count > rows
    )
      refuse()
    end = start + count
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.BufferAttribute(normal, 3))
  if (index) geometry.setIndex(new T.BufferAttribute(index, 1))
  for (const { start, count } of ranges) geometry.addGroup(start, count, 0)
  const mesh = new T.Mesh(geometry, [material])
  mesh.matrixWorld.fromArray(worldMatrix)
  return { surfaceId, mesh }
}

/** 复算只依赖运行端已验证的存档，不能访问现场材质、相机或挂载对象。 */
export function queryArchivedSurface(
  surfaces: readonly ArchivedSurface[],
  request: { origin: Vec3; direction: Vec3; maxDistance: number; surfaceId?: string }
): SurfaceHit[] {
  if (!surfaces.length) throw Error('E_SURFACE_ARCHIVE: missing targets')
  const material = new T.MeshBasicMaterial()
  const targets: ReturnType<typeof restore>[] = []
  try {
    for (const surface of surfaces) targets.push(restore(surface, material))
    return bindSurfaceQueries(T, targets).ray(request, request.surfaceId)
  } finally {
    for (const { mesh } of targets) mesh.geometry.dispose()
    material.dispose()
  }
}
