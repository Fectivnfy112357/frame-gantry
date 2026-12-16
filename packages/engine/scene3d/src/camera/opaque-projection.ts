import { MAX_OPAQUE_TRIANGLES, type createOpaqueGeometryIndex } from './opaque-index.ts'
import { projectScreenPoint } from './projection.ts'

/** Single-canvas proof. The passed scene must be the renderer's whole scene, not a mesh subset. */
export function projectOpaqueAnchor(
  THREE: any,
  camera: Parameters<typeof projectScreenPoint>[1],
  scene: any,
  point: Parameters<typeof projectScreenPoint>[2],
  viewport: Parameters<typeof projectScreenPoint>[3],
  identity: Parameters<typeof projectScreenPoint>[4],
  geometryIndex?: ReturnType<typeof createOpaqueGeometryIndex>
): ReturnType<typeof projectScreenPoint> {
  const projection = projectScreenPoint(THREE, camera, point, viewport, identity)
  if (
    !projection.point ||
    projection.clip !== 'inside' ||
    !scene?.isScene ||
    scene.overrideMaterial ||
    scene.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
    scene.onAfterRender !== THREE.Object3D.prototype.onAfterRender
  )
    return projection
  const meshes: Array<{ mesh: any; count: number }> = []
  const names = new Set<string>()
  let complete = true
  let triangles = 0
  scene.traverseVisible((mesh: any) => {
    if (!camera.layers.test(mesh.layers) || mesh === scene || mesh.isGroup || mesh.isLight || mesh.isCamera) return
    const material = mesh.material
    const geometry = mesh.geometry
    const position = geometry?.attributes?.position
    const count = geometry?.index?.count ?? position?.count ?? 0
    if (
      !mesh.isMesh ||
      mesh.isInstancedMesh ||
      mesh.isSkinnedMesh ||
      mesh.isBatchedMesh ||
      mesh.frustumCulled ||
      mesh.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow ||
      mesh.onAfterShadow !== THREE.Object3D.prototype.onAfterShadow ||
      mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      mesh.onAfterRender !== THREE.Object3D.prototype.onAfterRender ||
      geometry?.morphAttributes?.position?.length ||
      material?.constructor !== THREE.MeshBasicMaterial ||
      material.visible !== true ||
      material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ||
      material.blending !== THREE.NormalBlending ||
      material.transparent ||
      material.wireframe ||
      material.vertexColors ||
      material.opacity !== 1 ||
      material.alphaTest !== 0 ||
      material.alphaHash ||
      material.alphaToCoverage ||
      material.map ||
      material.alphaMap ||
      material.clippingPlanes?.length ||
      !material.depthTest ||
      !material.depthWrite ||
      !material.colorWrite ||
      material.depthFunc !== THREE.LessEqualDepth ||
      material.polygonOffset ||
      material.stencilWrite ||
      ![THREE.FrontSide, THREE.BackSide, THREE.DoubleSide].includes(material.side) ||
      !position ||
      position.itemSize !== 3 ||
      !(position.array instanceof Float32Array) ||
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      count % 3 !== 0 ||
      geometry.drawRange.start !== 0 ||
      !(geometry.drawRange.count >= count) ||
      !mesh.name ||
      names.has(mesh.name)
    ) {
      complete = false
      return
    }
    names.add(mesh.name)
    triangles += count / 3
    meshes.push({ mesh, count })
  })
  if (!complete || triangles > MAX_OPAQUE_TRIANGLES) return projection

  // Use the host camera at the same sample and live submitted positions, without
  // mutating the borrowed geometry or trusting cached Three bounding volumes.
  scene.updateMatrixWorld(true)
  const [x, y] = projection.point
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(new THREE.Vector2((x / viewport.width) * 2 - 1, 1 - (y / viewport.height) * 2), camera)
  const ray = raycaster.ray
  const maxDistance = new THREE.Vector3(...point).sub(ray.origin).dot(ray.direction)
  if (!Number.isFinite(maxDistance) || maxDistance <= 0) return projection
  const vertices = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const hit = new THREE.Vector3()
  let nearest = maxDistance
  let by: string | undefined
  for (const { mesh, count } of meshes) {
    const matrix = mesh.matrixWorld
    const determinant = matrix.determinant()
    const e = matrix.elements
    if (
      !e.every(Number.isFinite) ||
      e[3] !== 0 ||
      e[7] !== 0 ||
      e[11] !== 0 ||
      e[15] !== 1 ||
      !Number.isFinite(determinant) ||
      determinant === 0
    )
      return projection
    const tree = geometryIndex?.get(mesh)
    if (tree === null) return projection
    if (tree) {
      // A reflection is already accounted for in the inverse ray; Three flips
      // the raster front-face convention for a reflected object as well.
      const localRay = ray.clone().applyMatrix4(matrix.clone().invert())
      for (const candidate of tree.raycast(localRay, mesh.material.side)) {
        const world = candidate.point.applyMatrix4(matrix)
        const distance = world.distanceTo(ray.origin)
        if (!(distance < nearest)) continue
        const z = world.project(camera).z
        if (!Number.isFinite(z)) return projection
        if (z < -1 || z > 1) continue
        nearest = distance
        by = mesh.name
      }
      continue
    }
    const { index, attributes } = mesh.geometry
    const position = attributes.position
    for (let i = 0; i < count; i += 3) {
      for (let j = 0; j < 3; j++) {
        const vertex = vertices[j]!
        const vertexIndex = index ? index.getX(i + j) : i + j
        if (!Number.isSafeInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= position.count) return projection
        vertex.fromBufferAttribute(position, vertexIndex).applyMatrix4(matrix)
        if (![vertex.x, vertex.y, vertex.z].every(Number.isFinite)) return projection
      }
      const flip = (mesh.material.side === THREE.BackSide) !== determinant < 0
      const [a, b, c] = vertices
      if (!ray.intersectTriangle(a, flip ? c : b, flip ? b : c, mesh.material.side !== THREE.DoubleSide, hit)) continue
      const distance = hit.distanceTo(ray.origin)
      if (!(distance < nearest)) continue
      const z = hit.clone().project(camera).z
      if (!Number.isFinite(z)) return projection
      if (z < -1 || z > 1) continue
      nearest = distance
      by = mesh.name
    }
  }
  return { ...projection, visibility: by ? { kind: 'occluded', by: [by], evidence: 'ray' } : { kind: 'visible' } }
}
