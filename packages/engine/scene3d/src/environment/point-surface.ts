import { admitStaticSurface } from '../geometry/recorded-ray.ts'
import { selectedTriangleRanges } from '../geometry/intersections.ts'
import type { Vec3 } from '@framegantry/schema'

type Region = { surfaceId: string; mesh: any; faces?: readonly number[] }
function fail(reason: string): never {
  throw Error('E_POINT_SURFACE: ' + reason)
}
export function preparePointSurface(T: any, scene: unknown, regions: readonly Region[]) {
  const triangles: { a: any; b: any; c: any; end: number; surfaceId: string; faceId: number; revision: number }[] = []
  const checks: (() => void)[] = []
  const resources = new Set<any>()
  const nodes = new Set<any>()
  const ids = new Map<string, object>()
  const byMesh = new Map<object, Set<number>>()
  let area = 0
  const order = [...regions].sort((a, b) => (a.surfaceId < b.surfaceId ? -1 : a.surfaceId > b.surfaceId ? 1 : 0))
  for (const { mesh, surfaceId, faces } of order) {
    if (!surfaceId.trim() || (ids.has(surfaceId) && ids.get(surfaceId) !== mesh)) fail('ambiguous surface')
    ids.set(surfaceId, mesh)
    const admitted = admitStaticSurface(T, scene, mesh, surfaceId, 1)
    checks.push(admitted.verify)
    for (const resource of admitted.resources) resources.add(resource)
    for (const node of admitted.parents) nodes.add(node)
    const g = mesh.geometry
    const used = byMesh.get(mesh) ?? new Set<number>()
    byMesh.set(mesh, used)
    const selected = new Set<number>()
    for (const { start, count } of selectedTriangleRanges(g, mesh.material))
      for (let i = start; i < start + count; i += 3) selected.add(i / 3)
    const vertex = (offset: number) =>
      new T.Vector3()
        .fromBufferAttribute(g.attributes.position, g.index ? g.index.getX(offset) : offset)
        .applyMatrix4(mesh.matrixWorld)
    for (const faceId of faces ?? selected) {
      if (!selected.has(faceId) || used.has(faceId)) fail('unavailable or duplicated face')
      used.add(faceId)
      const a = vertex(faceId * 3),
        b = vertex(faceId * 3 + 1),
        c = vertex(faceId * 3 + 2)
      const size = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2
      if (size === 0) continue
      triangles.push({ a, b, c, end: size, surfaceId, faceId, revision: admitted.evidence.revision })
    }
  }
  triangles.sort((a, b) => (a.surfaceId < b.surfaceId ? -1 : a.surfaceId > b.surfaceId ? 1 : a.faceId - b.faceId))
  for (const face of triangles) {
    if (!(area + face.end > area) || !Number.isFinite(area + face.end)) fail('unrepresentable cumulative area')
    area += face.end
    face.end = area
  }
  if (!area) fail('no area')
  function sample(draw: number, u: number, v: number) {
    if (![draw, u, v].every((q) => q >= 0 && q < 1)) fail('invalid variate')
    let lo = 0,
      hi = triangles.length
    const target = draw * area
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (triangles[mid]!.end <= target) lo = mid + 1
      else hi = mid
    }
    const chosen = triangles[lo] ?? fail('area precision')
    const { a, b, c, surfaceId, faceId, revision } = chosen
    const r = Math.sqrt(u)
    const weights: Vec3 = [1 - r, r * (1 - v), r * v]
    return {
      surfaceId,
      faceId,
      revision,
      weights,
      position: a
        .clone()
        .multiplyScalar(weights[0])
        .addScaledVector(b, weights[1])
        .addScaledVector(c, weights[2])
        .toArray() as Vec3
    }
  }
  return { area, sample, verify: () => checks.forEach((check) => check()), nodes, resources }
}
