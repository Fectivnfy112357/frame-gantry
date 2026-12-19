import type { WorldBounds } from '@framegantry/schema'
import { snapshotDrawnBounds } from '../geometry/drawn-bounds.ts'
import { trackingPixels } from './tracking.ts'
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
  geometryIndex?: ReturnType<typeof createOpaqueGeometryIndex>,
  paint?: {
    target: object | undefined
    size: () => number
    contains: (mesh: object) => boolean
    depthBits?: number | null
    onVisibleDepth?: (axisDistance: number) => void
    tracking?: {
      draws: readonly object[]
      member(mesh: object): boolean
      witness(bounds: WorldBounds, pixel: [number, number], axisDistance: number): void
    }
  }
): ReturnType<typeof projectScreenPoint> {
  const projection = projectScreenPoint(THREE, camera, point, viewport, identity)
  const depthBits = paint?.depthBits
  if (
    depthBits !== undefined &&
    (depthBits === null || !Number.isSafeInteger(depthBits) || depthBits < 1 || depthBits > 32)
  )
    return projection
  // A witnessed draw is evidence for the explicitly enrolled, still-named
  // subject, not for a stale name left by a renamed or replaced object.
  if (paint && (paint.target as { name?: string } | undefined)?.name !== identity.objectId) return projection
  if (
    (!paint?.tracking && (!projection.point || projection.clip !== 'inside')) ||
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
  const admitMesh = (mesh: any) => {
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
      // In the certified path the paint ledger below independently requires this
      // mesh and every possible occluder to be submitted in the adopted view.
      // An uncaptured survey/readback has no such proof of a cullable draw.
      (mesh.frustumCulled && !paint) ||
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
  }
  if (paint?.tracking) for (const mesh of paint.tracking.draws) admitMesh(mesh)
  else scene.traverseVisible(admitMesh)
  // Compare refreshed transforms to the actual paint receipt. Reading a
  // result cannot make a late edit into evidence for the preceding draw.
  if (paint?.tracking) {
    for (const { mesh } of meshes) {
      let parent = mesh
      while (parent && parent !== scene && parent.visible === true) parent = parent.parent
      if (parent !== scene) return projection
      mesh.updateWorldMatrix(true, false)
    }
  } else scene.updateMatrixWorld(true)
  if (!complete || triangles > MAX_OPAQUE_TRIANGLES) return projection

  const tracking = paint?.tracking
  const projectionMatrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const makeRay = ([x, y]: [number, number]) => {
    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(new THREE.Vector2((x / viewport.width) * 2 - 1, 1 - (y / viewport.height) * 2), camera)
    return raycaster.ray
  }
  const anchor =
    projection.point &&
    (paint
      ? ([Math.floor(projection.point[0]) + 0.5, Math.floor(projection.point[1]) + 0.5] as [number, number])
      : projection.point)
  function validPixel(p: [number, number]) {
    return p[0] >= 0 && p[0] < viewport.width && p[1] >= 0 && p[1] < viewport.height
  }
  if (!tracking && (!anchor || !validPixel(anchor))) return projection
  const anchorRay = !tracking && anchor ? makeRay(anchor) : undefined
  if (paint) {
    const frustum = new THREE.Frustum().setFromProjectionMatrix(projectionMatrix)
    const box = new THREE.Box3()
    const vertex = new THREE.Vector3()
    let submitted = 0
    for (let i = meshes.length - 1; i >= 0; i--) {
      const { mesh, count } = meshes[i]!
      if (paint.contains(mesh)) {
        submitted++
        continue
      }
      if (tracking || mesh === paint.target || !mesh.frustumCulled) return projection
      // Absence from the paint ledger alone proves nothing. Bound the actual
      // eligible triangles after the refreshed world transform: a culled mesh
      // can be ignored only if outside the view AND off the witness ray.
      const matrix = mesh.matrixWorld
      const e = matrix.elements
      if (!e.every(Number.isFinite) || e[3] !== 0 || e[7] !== 0 || e[11] !== 0 || e[15] !== 1) return projection
      const {
        index,
        attributes: { position }
      } = mesh.geometry
      box.makeEmpty()
      for (let at = 0; at < count; at++) {
        const id = index ? index.getX(at) : at
        if (!Number.isSafeInteger(id) || id < 0 || id >= position.count) return projection
        vertex.fromBufferAttribute(position, id).applyMatrix4(matrix)
        if (![vertex.x, vertex.y, vertex.z].every(Number.isFinite)) return projection
        box.expandByPoint(vertex)
      }
      const extent = Math.max(1, ...box.min.toArray().map(Math.abs), ...box.max.toArray().map(Math.abs))
      box.expandByScalar(extent * 1e-10)
      if (frustum.intersectsBox(box) || anchorRay!.intersectsBox(box)) return projection
      meshes.splice(i, 1)
    }
    if (submitted !== paint.size() || (!tracking && !meshes.some(({ mesh }) => mesh === paint.target)))
      return projection
  }
  const members = tracking ? new Set(meshes.flatMap(({ mesh }) => (tracking.member(mesh) ? [mesh] : []))) : undefined
  const bounds = members && snapshotDrawnBounds(identity.objectId, identity.seconds, [...members])
  if (tracking && !bounds) return projection
  const pixels = tracking && bounds ? trackingPixels(bounds, projectionMatrix.elements, viewport) : [anchor!]
  const surfaces: Array<
    (typeof meshes)[number] & {
      matrix: any
      determinant: number
      tree: ReturnType<NonNullable<typeof geometryIndex>['get']>
      inverse: any
    }
  > = []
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
    if (tree === null || (paint && !tree)) return projection
    surfaces.push({
      mesh,
      count,
      matrix,
      determinant,
      tree: tree ?? null,
      inverse: tree ? matrix.clone().invert() : null
    })
  }
  const depthQuantum = typeof depthBits === 'number' ? 1 / (2 ** Math.min(depthBits, 24) - 1) : undefined
  const vertices = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const hit = new THREE.Vector3()
  function sample(pixel: [number, number]): ReturnType<typeof projectScreenPoint> {
    const ray = makeRay(pixel)
    const maxDistance = new THREE.Vector3(...point).sub(ray.origin).dot(ray.direction)
    if (!paint && (!Number.isFinite(maxDistance) || maxDistance <= 0)) return projection
    const isTarget = (mesh: object) => (members ? members.has(mesh) : mesh === paint?.target)
    let nearest = paint ? Infinity : maxDistance
    let by: string | undefined
    let nearestMesh: object | undefined
    let targetHit = false
    let nextDistance = Infinity
    let meshDistance = Infinity
    let nearestDepth = Infinity
    let nextDepth = Infinity
    let meshDepth = Infinity
    function admit(candidate: any) {
      const distance = candidate.distanceTo(ray.origin)
      if (!Number.isFinite(distance)) return false
      if (!paint && !(distance < nearest)) return true
      const z = candidate.project(camera).z
      if (!Number.isFinite(z)) return false
      if (z < -1 || z > 1) return true
      if (distance < meshDistance) {
        meshDistance = distance
        meshDepth = (z + 1) / 2
      }
      return true
    }
    function acceptMesh(mesh: any) {
      if (meshDistance === Infinity) return
      if (paint && isTarget(mesh)) targetHit = true
      if (meshDistance < nearest) {
        nextDistance = nearest
        nextDepth = nearestDepth
        nearest = meshDistance
        nearestDepth = meshDepth
        nearestMesh = mesh
        by = mesh.name
      } else if (meshDistance < nextDistance) {
        nextDistance = meshDistance
        nextDepth = meshDepth
      }
    }
    for (const { mesh, count, matrix, determinant, tree, inverse } of surfaces) {
      meshDistance = Infinity
      meshDepth = Infinity
      if (tree) {
        // A reflection is already accounted for in the inverse ray; Three flips
        // the raster front-face convention for a reflected object as well.
        const localRay = ray.clone().applyMatrix4(inverse)
        for (const candidate of tree.raycast(localRay, mesh.material.side)) {
          if (!admit(candidate.point.applyMatrix4(matrix))) return projection
        }
        acceptMesh(mesh)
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
        if (!ray.intersectTriangle(a, flip ? c : b, flip ? b : c, mesh.material.side !== THREE.DoubleSide, hit))
          continue
        if (!admit(hit)) return projection
      }
      acceptMesh(mesh)
    }
    // Compare distinct objects against the actual global minimum. Near equality
    // is not transitive; skipping a hit while streaming can lose the runner-up.
    const tied = nextDistance - nearest <= 1e-6 * Math.max(1, nearest)
    // LessEqualDepth can let the later draw win when the projected values
    // collapse to one depth step. Use attachment precision capped by the raster's
    // single-precision significand as a refusal floor, not an error bound or
    // a depth-pixel readback.
    const indistinguishable = depthQuantum !== undefined && nextDepth - nearestDepth <= depthQuantum
    if (paint && (!targetHit || tied || indistinguishable || !nearestMesh)) return projection
    if (paint && nearestMesh && isTarget(nearestMesh)) {
      if (paint.onVisibleDepth || (tracking && bounds)) {
        const axisDistance = -ray.at(nearest, new THREE.Vector3()).applyMatrix4(camera.matrixWorldInverse).z
        if (!Number.isFinite(axisDistance) || axisDistance <= 0) return projection
        paint.onVisibleDepth?.(axisDistance)
        if (tracking && bounds) tracking.witness(bounds, pixel, axisDistance)
      }
      return { ...projection, visibility: { kind: 'visible' } }
    }
    return { ...projection, visibility: by ? { kind: 'occluded', by: [by], evidence: 'ray' } : { kind: 'visible' } }
  }
  if (!tracking) return sample(pixels[0]!)
  // Failure at a finite set of pixels is not evidence of whole-object occlusion.
  for (const pixel of pixels) {
    const result = sample(pixel)
    if (result.visibility.kind === 'visible') return result
  }
  return projection
}
