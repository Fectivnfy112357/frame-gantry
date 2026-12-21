import { buildTriangleIndex, type TriangleIndex } from './bvh.ts'
import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import { unitDirection } from './unit-direction.ts'

type DrawWindow = { start: number; count: number }
function drawableWindow(draw: DrawWindow, rows: number) {
  const { start, count } = draw
  if (!Number.isSafeInteger(start) || start < 0 || (count !== Infinity && (!Number.isSafeInteger(count) || count < 0)))
    throw new Error('E_SURFACE_RAY: invalid triangle draw range')
  return { start: Math.min(rows, start), end: Math.min(rows, start + count) }
}

function drawingRanges(source: any, material: any) {
  const { position } = source.attributes
  const rows = source.index?.count ?? position.count
  const draw = drawableWindow(source.drawRange, rows)
  const selected = (start: number, end: number) => {
    if (end - start < 3) return null
    if (start % 3 !== 0) throw new Error('E_SURFACE_RAY: draw start must preserve triangle identity')
    return { start, count: Math.floor((end - start) / 3) * 3 }
  }

  const grouped = Array.isArray(material)
  const ranges: DrawWindow[] = []
  if (grouped) {
    for (const group of source.groups) {
      if (!material[group.materialIndex]?.visible) continue
      const range = drawableWindow(group, rows)
      const clipped = selected(Math.max(draw.start, range.start), Math.min(draw.end, range.end))
      if (clipped) ranges.push(clipped)
    }
  } else {
    if (!material?.visible) return null
    const clipped = selected(draw.start, draw.end)
    if (clipped) ranges.push(clipped)
  }
  return ranges.length ? ranges : null
}

export function selectedTriangleRanges(source: any, material: any) {
  const ranges = drawingRanges(source, material)
  if (!ranges) return []
  // Adjacent, duplicate and overlapping material groups identify the same
  // physical triangles. Use their union, independent of group order or paint.
  const union: DrawWindow[] = []
  for (const range of ranges.sort((a, b) => a.start - b.start || a.count - b.count)) {
    const prior = union.at(-1)
    if (prior && range.start <= prior.start + prior.count)
      prior.count = Math.max(prior.count, range.start + range.count - prior.start)
    else union.push({ ...range })
  }
  return union
}

const attributeVersion = (attribute: any) => attribute?.version ?? attribute?.data?.version

/** A prepared consumer's proof uses exactly the admitted local triangles and committed world transform. */
export function sealStationaryRaySurface(mesh: any, surfaceId: string): () => boolean {
  const snapshot = () => {
    requireStaticRaySurface(mesh, surfaceId)
    mesh.updateWorldMatrix(true, false)
    const geometry = mesh.geometry
    const { position, normal } = geometry.attributes
    const index = geometry.index
    return [
      mesh.parent,
      geometry,
      position,
      attributeVersion(position),
      index,
      attributeVersion(index),
      normal,
      attributeVersion(normal),
      JSON.stringify(selectedTriangleRanges(geometry, mesh.material)),
      ...mesh.matrixWorld.elements
    ]
  }
  const original = snapshot()
  return () => {
    try {
      return snapshot().every((input, i) => input === original[i])
    } catch {
      return false
    }
  }
}

/** Check the same admitted geometry even when a consumer can reuse a ray result. */
export function requireStaticRaySurface(mesh: any, surfaceId: string) {
  if (
    !surfaceId ||
    !mesh?.isMesh ||
    mesh.isSkinnedMesh ||
    mesh.isInstancedMesh ||
    !mesh.geometry?.attributes?.position ||
    !mesh.geometry.attributes.normal ||
    !mesh.matrixWorld ||
    mesh.morphTargetInfluences?.some((weight: number) => weight !== 0)
  )
    throw new Error('E_SURFACE_RAY: ' + surfaceId + ' has no stationary ray surface')
}

/** 基于已提交的静态网格变换采样；距离按世界米排序，不用默认高度代替未命中。 */
export function raySurface(
  THREE: any,
  surfaceId: string,
  mesh: any,
  origin: Vec3,
  direction: Vec3,
  maxDistance: number
): SurfaceHit[] {
  requireStaticRaySurface(mesh, surfaceId)
  if (
    !Array.isArray(origin) ||
    origin.length !== 3 ||
    !origin.every(Number.isFinite) ||
    !Array.isArray(direction) ||
    direction.length !== 3 ||
    !direction.every(Number.isFinite) ||
    !Number.isFinite(maxDistance) ||
    maxDistance <= 0
  )
    throw new Error('E_SURFACE_RAY')
  const transform = mesh.matrixWorld
  const e = transform.elements
  const determinant = transform.determinant()
  const vector = unitDirection(new THREE.Vector3(...direction))
  if (
    !vector ||
    !e.every(Number.isFinite) ||
    e[3] !== 0 ||
    e[7] !== 0 ||
    e[11] !== 0 ||
    e[15] !== 1 ||
    !Number.isFinite(determinant) ||
    determinant === 0
  )
    throw new Error('E_SURFACE_RAY')

  const inverse = transform.clone().invert()
  const localOrigin = new THREE.Vector3(...origin).applyMatrix4(inverse)
  const localDirection = unitDirection(vector.applyMatrix3(new THREE.Matrix3().setFromMatrix4(inverse)))
  if (!localDirection || !localOrigin.toArray().every(Number.isFinite)) throw new Error('E_SURFACE_RAY')

  const prepared = surfaceIndex(THREE, mesh.geometry, mesh.material)
  if (!prepared) return []
  // The local ray is normalized independently of the world ray, so its
  // distance is not a world distance. Filter with the committed matrix below.
  const hits = prepared.tree.raycast(new THREE.Ray(localOrigin, localDirection), THREE.DoubleSide)

  const normalMatrix = new THREE.Matrix3().getNormalMatrix(transform)
  const results: SurfaceHit[] = []
  for (const hit of hits) {
    const faceId = prepared.triangleIds[hit.faceIndex ?? -1]
    if (!hit.face || faceId === undefined) throw new Error('E_SURFACE_HIT')
    const localHit = hit.point
    const [x, y, z] = localHit.clone().applyMatrix4(transform).toArray()
    const distance = Math.hypot(x - origin[0], y - origin[1], z - origin[2])
    if (!Number.isFinite(distance)) throw new Error('E_SURFACE_HIT')
    if (distance > maxDistance) continue
    const geometric = hit.face.normal.clone()
    const triangle = sourceTriangle(THREE, mesh.geometry, faceId)
    const smooth = smoothNormal(
      THREE,
      mesh.geometry,
      faceId,
      triangle.getBarycoord(localHit, new THREE.Vector3()),
      geometric
    )
    const normal = unitDirection(geometric.applyMatrix3(normalMatrix))
    const normalSmooth = unitDirection(smooth.applyMatrix3(normalMatrix))
    if (!normal || !normalSmooth) throw new Error('E_SURFACE_HIT')
    results.push({
      surfaceId,
      faceId,
      worldPoint: [x, y, z],
      worldNormal: normal.toArray(),
      worldNormalSmooth: normalSmooth.toArray(),
      distance
    })
  }
  return results.sort((a, b) => a.distance - b.distance || a.faceId - b.faceId)
}

interface SurfaceIndex {
  triangleIds: number[]
  tree: TriangleIndex
}

interface GeometryRevision {
  position: unknown
  index: unknown
  version: string
  variants: Map<string, SurfaceIndex>
}

// CPU-only. Ray and nearest queries share the local mesh revision, while
// meshes sharing that geometry may legitimately select different groups.
const surfaceIndices = new WeakMap<object, GeometryRevision>()
const maxRangeVariants = 4
const watchedGeometries = new WeakSet<object>()

function watchSurfaceLifetime(source: any) {
  if (watchedGeometries.has(source)) return
  const retire = () => {
    // Existing synchronous reads still own their local index reference.
    // New reads must not use a tree from a disposed/reused drawing geometry.
    surfaceIndices.delete(source)
    watchedGeometries.delete(source)
    source.removeEventListener('dispose', retire)
  }
  source.addEventListener('dispose', retire)
  watchedGeometries.add(source)
}

function surfaceIndex(THREE: any, source: any, material: any): SurfaceIndex | null {
  const ranges = selectedTriangleRanges(source, material)
  if (!ranges.length) return null
  const position = source.attributes.position
  const index = source.index
  const version = JSON.stringify([attributeVersion(position), attributeVersion(index)])
  let revision = surfaceIndices.get(source)
  if (!revision || revision.position !== position || revision.index !== index || revision.version !== version) {
    revision = { position, index, version, variants: new Map() }
    watchSurfaceLifetime(source)
    surfaceIndices.set(source, revision)
  }
  // Normalize only actual visible ranges. Rearrangement of equivalent group
  // declarations cannot change the triangle identities or expire the index.
  const rangeKey = JSON.stringify(ranges)
  const cached = revision.variants.get(rangeKey)
  if (cached) {
    revision.variants.delete(rangeKey)
    revision.variants.set(rangeKey, cached)
    return cached
  }
  // A compact CPU index preserves the identity of drawing triangles.
  // Indirect BVH construction does not reorder the drawing index.
  const triangleIds = [
    ...ranges.flatMap(({ start, count }) => Array.from({ length: count / 3 }, (_, i) => start / 3 + i))
  ]
  const draw = triangleIds.flatMap((id) =>
    [0, 1, 2].map((corner) => (index ? index.getX(3 * id + corner) : 3 * id + corner))
  )
  if (!draw.every((vertex) => Number.isSafeInteger(vertex) && vertex >= 0 && vertex < position.count))
    throw new Error('E_SURFACE_INDEX: invalid triangle vertex')
  const cpu = new THREE.BufferGeometry().setAttribute('position', position).setIndex(draw)
  const prepared = { triangleIds, tree: buildTriangleIndex(cpu) }
  // Eviction drops only the cache's reference. Existing synchronous readers
  // keep the local tree until they finish. No GPU resource belongs to this map.
  if (revision.variants.size >= maxRangeVariants) revision.variants.delete(revision.variants.keys().next().value!)
  revision.variants.set(rangeKey, prepared)
  return prepared
}

export function sourceTriangle(THREE: any, source: any, faceId: number) {
  const vertex = (corner: number) => {
    const row = faceId * 3 + corner
    return new THREE.Vector3().fromBufferAttribute(
      source.attributes.position,
      source.index ? source.index.getX(row) : row
    )
  }
  return new THREE.Triangle(vertex(0), vertex(1), vertex(2))
}

function smoothNormal(THREE: any, source: any, faceId: number, barycentric: any, geometric: any) {
  const smooth = geometric.clone()
  const attribute = source.attributes.normal
  if (!barycentric || !attribute) return smooth
  smooth.set(0, 0, 0)
  for (const [corner, weight] of [barycentric.x, barycentric.y, barycentric.z].entries()) {
    const row = faceId * 3 + corner
    smooth.addScaledVector(
      new THREE.Vector3().fromBufferAttribute(attribute, source.index ? source.index.getX(row) : row),
      weight
    )
  }
  if (smooth.dot(geometric) < 0) smooth.negate()
  return smooth
}

/** Read the nearest point on drawn triangles in world metres, not in scaled mesh coordinates. */
export function closestSurface(
  THREE: any,
  surfaceId: string,
  mesh: any,
  point: Vec3,
  maxDistance: number
): SurfaceHit | null {
  const source = mesh?.geometry
  const matrix = mesh?.matrixWorld
  if (
    !surfaceId ||
    !mesh?.isMesh ||
    mesh.isSkinnedMesh ||
    mesh.isInstancedMesh ||
    mesh.morphTargetInfluences?.some((weight: number) => weight !== 0) ||
    !source?.attributes?.position ||
    !matrix ||
    !Array.isArray(point) ||
    point.length !== 3 ||
    !point.every(Number.isFinite) ||
    !Number.isFinite(maxDistance) ||
    maxDistance < 0
  )
    throw new Error('E_SURFACE_POINT')
  const matrixElements = matrix.elements
  const determinant = matrix.determinant()
  if (
    !matrixElements.every(Number.isFinite) ||
    matrixElements[3] !== 0 ||
    matrixElements[7] !== 0 ||
    matrixElements[11] !== 0 ||
    matrixElements[15] !== 1 ||
    !Number.isFinite(determinant) ||
    determinant === 0
  )
    throw new Error('E_SURFACE_POINT')

  const prepared = surfaceIndex(THREE, source, mesh.material)
  if (!prepared) return null

  const world = new THREE.Vector3(...point)
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix)
  let best: SurfaceHit | null = null
  prepared.tree.shapecast({
    intersectsBounds(box) {
      const worldBox = box.clone().applyMatrix4(matrix)
      const gap = worldBox.clampPoint(world, new THREE.Vector3()).sub(world)
      const lowerBound = Math.hypot(gap.x, gap.y, gap.z)
      // Near a representational edge keep the node; the exact candidate
      // comparison below still uses the requested world-distance limit.
      const scale = Math.max(
        ...world.toArray().map(Math.abs),
        ...worldBox.min.toArray().map(Math.abs),
        ...worldBox.max.toArray().map(Math.abs)
      )
      return !Number.isFinite(lowerBound) || lowerBound - scale * Number.EPSILON * 16 <= (best?.distance ?? maxDistance)
    },
    intersectsTriangle(_, triangleIndex) {
      const faceId = prepared.triangleIds[triangleIndex]
      if (faceId === undefined) throw new Error('E_SURFACE_POINT: unknown source triangle')
      const triangle = sourceTriangle(THREE, source, faceId)
      const localNormal = triangle.getNormal(new THREE.Vector3())
      const normal = unitDirection(localNormal.clone().applyMatrix3(normalMatrix))
      if (!normal) return false // A degenerate triangle has no usable support normal.
      const worldTriangle = new THREE.Triangle(
        triangle.a.clone().applyMatrix4(matrix),
        triangle.b.clone().applyMatrix4(matrix),
        triangle.c.clone().applyMatrix4(matrix)
      )
      const target = worldTriangle.closestPointToPoint(world, new THREE.Vector3())
      const delta = target.clone().sub(world)
      const distance = Math.hypot(delta.x, delta.y, delta.z)
      if (!Number.isFinite(distance)) throw new Error('E_SURFACE_POINT: invalid distance')
      if (
        distance > maxDistance ||
        (best && (distance > best.distance || (distance === best.distance && faceId >= best.faceId)))
      )
        return false
      const barycentric = worldTriangle.getBarycoord(target, new THREE.Vector3())
      const smooth = smoothNormal(THREE, source, faceId, barycentric, localNormal)
      const smoothWorld = unitDirection(smooth.applyMatrix3(normalMatrix)) ?? normal
      best = {
        surfaceId,
        faceId,
        distance,
        worldPoint: target.toArray(),
        worldNormal: normal.toArray(),
        worldNormalSmooth: smoothWorld.toArray()
      }
      return false
    }
  })
  return best
}
