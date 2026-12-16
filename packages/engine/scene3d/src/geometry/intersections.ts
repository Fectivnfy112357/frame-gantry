import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import { unitDirection } from './unit-direction.ts'

type DrawWindow = { start: number; count: number }
type LocalView = { geometry: any; position: any; version: number | undefined; THREE: any }

// CPU-only query views share the actual drawing attributes and index, never upload
// GPU resources, and die with their owning drawing geometry. Only the conservative
// local bound is retained; active groups and draw ranges are read on each query.
const localViews = new WeakMap<object, LocalView>()

function drawableWindow(draw: DrawWindow, rows: number) {
  const { start, count } = draw
  if (!Number.isSafeInteger(start) || start < 0 || (count !== Infinity && (!Number.isSafeInteger(count) || count < 0)))
    throw new Error('E_SURFACE_RAY: invalid triangle draw range')
  return { start: Math.min(rows, start), end: Math.min(rows, start + count) }
}

function localGeometry(THREE: any, source: any, material: any) {
  const { position, normal } = source.attributes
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
  if (!ranges.length) return null

  const version = position.version ?? position.data?.version
  let view = localViews.get(source)
  if (!view || view.position !== position || view.version !== version || view.THREE !== THREE) {
    const geometry = new THREE.BufferGeometry().setAttribute('position', position)
    view = { geometry, position, version, THREE }
    localViews.set(source, view)
  }
  const { geometry } = view
  geometry.setAttribute('normal', normal)
  geometry.setIndex(source.index)
  geometry.clearGroups()
  if (grouped) {
    geometry.setDrawRange(0, rows)
    for (const range of ranges) geometry.addGroup(range.start, range.count, 0)
  } else geometry.setDrawRange(ranges[0]!.start, ranges[0]!.count)
  return { geometry, grouped }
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
  if (
    !surfaceId ||
    !mesh?.isMesh ||
    mesh.isSkinnedMesh ||
    mesh.isInstancedMesh ||
    !mesh.geometry?.attributes?.position ||
    !mesh.geometry.attributes.normal ||
    !mesh.matrixWorld ||
    mesh.morphTargetInfluences?.some((weight: number) => weight !== 0) ||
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

  const local = localGeometry(THREE, mesh.geometry, mesh.material)
  if (!local) return []
  // Intersect the actual local triangles. A world sphere scaled by only its
  // longest basis column can underbound an affine-sheared surface.
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  const queryMesh = new THREE.Mesh(local.geometry, local.grouped ? [material] : material)
  const ray = new THREE.Raycaster(localOrigin, localDirection)
  let hits
  try {
    hits = ray.intersectObject(queryMesh, false)
  } finally {
    material.dispose()
  }

  const normalMatrix = new THREE.Matrix3().getNormalMatrix(transform)
  const results: SurfaceHit[] = []
  const faces = new Set<number>()
  for (const hit of hits) {
    if (!hit.face || !hit.normal || !Number.isSafeInteger(hit.faceIndex)) throw new Error('E_SURFACE_HIT')
    if (faces.has(hit.faceIndex)) continue
    faces.add(hit.faceIndex)
    const [x, y, z] = hit.point.applyMatrix4(transform).toArray()
    const distance = Math.hypot(x - origin[0], y - origin[1], z - origin[2])
    if (!Number.isFinite(distance)) throw new Error('E_SURFACE_HIT')
    if (distance > maxDistance) continue
    const geometric = hit.face.normal.clone()
    const smooth = hit.normal.clone()
    if (geometric.dot(smooth) < 0) smooth.negate()
    const normal = unitDirection(geometric.applyMatrix3(normalMatrix))
    const normalSmooth = unitDirection(smooth.applyMatrix3(normalMatrix))
    if (!normal || !normalSmooth) throw new Error('E_SURFACE_HIT')
    results.push({
      surfaceId,
      faceId: hit.faceIndex,
      worldPoint: [x, y, z],
      worldNormal: normal.toArray(),
      worldNormalSmooth: normalSmooth.toArray(),
      distance
    })
  }
  return results.sort((a, b) => a.distance - b.distance || a.faceId - b.faceId)
}
