import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import { unitDirection } from './unit-direction.ts'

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
    !mesh.geometry?.attributes?.normal ||
    !mesh.matrixWorld ||
    mesh.morphTargetInfluences?.some((weight: number) => weight !== 0) ||
    !mesh.matrixWorld.elements.every(Number.isFinite) ||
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
  const determinant = mesh.matrixWorld.determinant()
  const vector = unitDirection(new THREE.Vector3(...direction))
  if (!vector || !Number.isFinite(determinant) || determinant === 0) throw new Error('E_SURFACE_RAY')
  const ray = new THREE.Raycaster(new THREE.Vector3(...origin), vector, 0, maxDistance)
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld)
  // 物理面不随绘制材质的单双面设置改变；只复用几何和已提交的世界矩阵。
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  const queryMesh = new THREE.Mesh(mesh.geometry, material)
  queryMesh.matrixWorld.copy(mesh.matrixWorld)
  let hits
  try {
    hits = ray.intersectObject(queryMesh, false)
  } finally {
    material.dispose()
  }
  return hits.map((hit: any) => {
    if (!hit.face || !hit.normal || !Number.isSafeInteger(hit.faceIndex)) throw new Error('E_SURFACE_HIT')
    const geometric = hit.face.normal.clone()
    const smooth = hit.normal.clone()
    if (geometric.dot(smooth) < 0) smooth.negate()
    const normal = unitDirection(geometric.applyMatrix3(normalMatrix))
    const normalSmooth = unitDirection(smooth.applyMatrix3(normalMatrix))
    if (!normal || !normalSmooth) throw new Error('E_SURFACE_HIT')
    return {
      surfaceId,
      faceId: hit.faceIndex,
      worldPoint: hit.point.toArray(),
      worldNormal: normal.toArray(),
      worldNormalSmooth: normalSmooth.toArray(),
      distance: hit.distance
    } as SurfaceHit
  })
}
