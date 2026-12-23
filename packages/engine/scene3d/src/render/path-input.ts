import { invalid, type PathTrace } from './graph-plan.ts'
import { checkWeatheredSurface } from '../materials/weathered-surface.ts'
import { gpuNumber, unit } from '../materials/field-input.ts'

function panorama(T: any, map: any, maximum: number) {
  const { width, height, data } = map.image ?? {}
  if (
    !map.isDataTexture ||
    map.format !== T.RGBAFormat ||
    !(
      (map.type === T.FloatType && data instanceof Float32Array) ||
      (map.type === T.HalfFloatType && data instanceof Uint16Array)
    ) ||
    ![T.NoColorSpace, T.LinearSRGBColorSpace].includes(map.colorSpace) ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    Math.max(width, height) > maximum ||
    data.length !== 4 * width * height
  )
    invalid('expected a linear RGBA float equirectangular DataTexture')
}

// 合并时所有输入共用同一种属性布局。RGB、归一化整型和交织属性先按各自的读取规则转成浮点。
function triangleGeometry(T: any, geometry: any) {
  const { position } = geometry.attributes
  const count = position.count
  if (!Number.isSafeInteger(count) || !count) invalid('invalid vertex count')
  if (geometry.index) {
    if (geometry.index.itemSize !== 1 || geometry.index.normalized || geometry.index.isInterleavedBufferAttribute)
      invalid('invalid triangle indices')
    for (let i = 0; i < geometry.index.count; i++) {
      const index = geometry.index.getX(i)
      if (!Number.isSafeInteger(index) || index < 0 || index >= count) invalid('invalid triangle indices')
    }
  }
  let result = geometry
  for (const [key, size] of Object.entries({ position: 3, normal: 3, uv: 2, uv2: 2, tangent: 4, color: 4 })) {
    const a = geometry.attributes[key]
    if (!a) continue
    if (a.count !== count || (a.itemSize !== size && !(key === 'color' && a.itemSize === 3)))
      invalid('invalid vertex ' + key)
    if (!a.isInterleavedBufferAttribute && a.array instanceof Float32Array && a.itemSize === size && !a.normalized) {
      if (!a.array.every(Number.isFinite)) invalid('non-finite vertex ' + key)
      continue
    }
    if (result === geometry) {
      result = new T.BufferGeometry()
      result.setIndex(geometry.index)
      for (const [name, attribute] of Object.entries(geometry.attributes)) result.setAttribute(name, attribute)
    }
    const data = new Float32Array(count * size)
    for (let i = 0; i < count; i++)
      for (let c = 0; c < size; c++) {
        const v = c === a.itemSize ? 1 : c === 0 ? a.getX(i) : c === 1 ? a.getY(i) : c === 2 ? a.getZ(i) : a.getW(i)
        if (!gpuNumber(v)) invalid('non-finite vertex ' + key)
        data[i * size + c] = v
      }
    result.setAttribute(key, new T.BufferAttribute(data, size))
  }
  return result
}

function checkMaterial(T: any, m: any, geometry: any, textures: Set<any>, maximum: number) {
  // 生成器为每个输入网格分配一个材质索引，不能按几何分组猜测槽位。
  if (
    !m?.isMeshStandardMaterial ||
    m.onBeforeCompile !== T.Material.prototype.onBeforeCompile ||
    !m.visible ||
    m.wireframe ||
    m.displacementMap ||
    m.alphaTest ||
    m.alphaHash ||
    m.alphaMap ||
    m.opacity !== 1 ||
    m.transparent ||
    m.envMap ||
    m.envMapIntensity !== 1 ||
    m.aoMap ||
    m.lightMap ||
    m.bumpMap ||
    m.anisotropy ||
    m.anisotropyMap ||
    m.dispersion ||
    m.thicknessMap ||
    m.clippingPlanes?.length ||
    m.normalMapType !== T.TangentSpaceNormalMap ||
    (m.vertexColors && !geometry.attributes.color) ||
    (m.ior !== undefined && m.ior < 1) ||
    ![m.roughness, m.metalness, m.transmission ?? 0, m.clearcoat ?? 0].every(unit) ||
    ![...m.color.toArray(), ...m.emissive.toArray(), m.emissiveIntensity, m.ior ?? 1.5, m.thickness ?? 0].every(
      (n) => gpuNumber(n) && n >= 0
    )
  )
    invalid('expected one Standard or Physical material per mesh; use transmission for glass')
  checkWeatheredSurface(m, geometry)
  for (const texture of Object.values(m) as any[]) {
    if (!texture?.isTexture) continue
    if (
      !geometry.attributes.uv ||
      texture.channel !== 0 ||
      texture.isCubeTexture ||
      texture.isDataArrayTexture ||
      texture.isData3DTexture ||
      texture.isVideoTexture ||
      texture.isRenderTargetTexture ||
      texture.isDepthTexture ||
      !(texture.image?.width > 0 && texture.image?.height > 0) ||
      Math.max(texture.image.width, texture.image.height) > maximum
    )
      invalid('expected loaded two-dimensional maps on uv0')
    textures.add(texture)
  }
}

// 每次只读当前姿态。提供无子树的网格视图，避免生成器把隐藏后代或其它相机图层重复纳入 BVH。
export function traceInventory(T: any, spec: PathTrace) {
  return (camera: any, maximum = Infinity) => {
    const { scene } = spec
    if (scene.fog || scene.overrideMaterial || scene.backgroundBlurriness)
      invalid('unsupported path fog, override or blurred background')
    if (scene.background && !scene.background.isColor) panorama(T, scene.background, maximum)
    if (scene.environment) panorama(T, scene.environment, maximum)
    if (![scene.environmentIntensity, scene.backgroundIntensity].every((n) => gpuNumber(n) && n >= 0))
      invalid('invalid environment intensity')
    scene.updateMatrixWorld(true)
    const meshes: any[] = [],
      lights: any[] = [],
      textures = new Set<any>()
    const geometries = new Map<any, any>()
    let triangles = 0
    scene.traverseVisible((object: any) => {
      if (!object.layers.test(camera.layers)) return
      if (object.isLight) {
        if (
          !(object.isDirectionalLight || object.isRectAreaLight || object.isPointLight || object.isSpotLight) ||
          object.iesMap ||
          object.map ||
          !gpuNumber(object.intensity) ||
          object.intensity < 0
        )
          invalid('unsupported path light ' + object.type)
        object.target?.updateWorldMatrix(true, false)
        lights.push(object)
        return
      }
      if (object.isLine || object.isPoints || object.isSprite || object.isBatchedMesh || object.isLOD)
        invalid('unsupported path object ' + object.type)
      if (!object.isMesh) return
      const { geometry, material } = object
      const count = object.isInstancedMesh ? object.count : 1
      const vertices = geometry.index?.count ?? geometry.attributes.position?.count
      triangles += (count * vertices) / 3
      if (
        !Number.isSafeInteger(count) ||
        count < 0 ||
        count > object.instanceMatrix?.count ||
        !Number.isSafeInteger(triangles) ||
        triangles > spec.maxTriangles ||
        meshes.length + count > 65535
      )
        invalid('triangle, instance or material budget exceeded at ' + object.name)
      if (!count) return
      if (
        geometry.isInstancedBufferGeometry ||
        geometry.attributes.position?.itemSize !== 3 ||
        !vertices ||
        vertices % 3 ||
        object.instanceColor ||
        object.morphTexture ||
        object.morphTargetInfluences ||
        geometry.drawRange.start !== 0 ||
        geometry.drawRange.count < vertices
      )
        invalid('unsupported instance attributes, morph or partial triangle geometry')
      checkMaterial(T, material, geometry, textures, maximum)
      if (textures.size > spec.maxTextures) invalid('path texture budget exceeded')
      if (!geometries.has(geometry)) geometries.set(geometry, triangleGeometry(T, geometry))
      const prepared = geometries.get(geometry)
      if (
        object.isSkinnedMesh &&
        (!object.skeleton || !geometry.attributes.skinIndex || !geometry.attributes.skinWeight)
      )
        invalid('incomplete skin')
      for (let i = 0; i < count; i++) {
        const part = object.isSkinnedMesh ? new T.SkinnedMesh(prepared, material) : new T.Mesh(prepared, material)
        // 库按 UUID 排序。使用私有副本自身的遍历次序，令共面三角形次序不依赖页面随机数。
        part.uuid = 'path-' + String(meshes.length).padStart(5, '0')
        if (object.isSkinnedMesh) {
          // 生成器会更新骨骼纹理。仅共享当前骨骼姿态，避免创建或覆盖源骨架的 GPU 资源。
          part.skeleton = object.skeleton.clone()
          part.bindMatrix.copy(object.bindMatrix)
          part.bindMatrixInverse.copy(object.bindMatrixInverse)
        }
        if (object.isInstancedMesh) {
          object.getMatrixAt(i, part.matrixWorld)
          part.matrixWorld.premultiply(object.matrixWorld)
        } else part.matrixWorld.copy(object.matrixWorld)
        if (!part.matrixWorld.elements.every(gpuNumber) || !part.matrixWorld.determinant())
          invalid('invalid path mesh transform')
        meshes.push(part)
      }
    })
    if (!triangles) invalid('expected visible path triangles')
    // 物理材质按源与色彩空间查找图集层。共享源的不同采样方式无法同时表示。
    const sources = new Map<string, any>()
    for (const map of textures) {
      const key = map.source.uuid + ':' + map.colorSpace
      const previous = sources.get(key)
      if (
        previous &&
        ['flipY', 'premultiplyAlpha', 'minFilter', 'magFilter', 'format', 'type'].some((k) => previous[k] !== map[k])
      )
        invalid('conflicting texture views of one source')
      sources.set(key, map)
    }
    // 单材质网格按稳定编号平铺，与生成器的排序相同。材质和图集槽每次重新枚举。
    return { meshes, lights, materials: meshes.map((m) => m.material), textures: [...textures] }
  }
}
