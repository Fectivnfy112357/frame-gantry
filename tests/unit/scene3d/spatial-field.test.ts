import { validateMaterials } from '../../../packages/engine/scene3d/src/geometry/recorded-ray.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createMediumKit } from '../../../packages/engine/scene3d/src/environment/medium.ts'

const noise = { seed: 23, size: 17, cells: 2, octaves: 3, gain: 0.6 }
const fog = {
  min: [-2, -2, -4],
  max: [2, 2, -1],
  period: [2, 3, 4],
  velocity: [0.1, 0, 0],
  threshold: [0.12, 0.7],
  extinction: 2,
  steps: 24,
  shadowSteps: 5,
  sun: [1, 1, 0],
  color: 'color.fog',
  ambient: 0.2
} as const
const base = { color: 'color.base', roughness: 0.6, metalness: 0.1 }
const layer = {
  ...base,
  color: 'color.fog',
  period: [1, 2, 1],
  threshold: [0.25, 0.5],
  offset: [0, 0, 0],
  amount: 1,
  wear: 0
} as const
function mount() {
  const theme: Record<string, string> = { 'color.fog': '#ffe', 'color.base': '#667788' }
  const resources: { dispose(): void }[] = []
  const kit = createMediumKit(
    T,
    (name) => theme[name] ?? null,
    (r) => resources.push(r)
  )
  const field = kit.noise3d(noise)
  return { kit, field, resources }
}

test('非二次幂周期场按纹素中心和负坐标插值，种子及频率决定结果', () => {
  const { kit, field } = mount()
  const bytes = field.texture.image.data
  assert.deepEqual(kit.noise3d(noise).texture.image.data, bytes)
  assert.notDeepEqual(kit.noise3d({ ...noise, seed: 24 }).texture.image.data, bytes)
  assert.notDeepEqual(kit.noise3d({ ...noise, octaves: 1 }).texture.image.data, bytes)
  assert.equal(field.texture.unpackAlignment, 1)
  assert.equal(field.texture.format, T.RedFormat)
  assert.equal(field.sampleAt([-0.5, 0.25, -0.125]), field.sampleAt([0.5, -0.75, 1.875]))
  const c = 0.5 / noise.size
  assert.equal(field.sampleAt([c, c, c]), bytes[0] / 255)
  assert.equal(field.sampleAt([0, c, c]), (bytes[0] + bytes[noise.size - 1]) / 510)
  assert.throws(() => field.sampleAt([1, NaN, 0]), /E_NOISE_3D/)
  for (const bad of [{ size: 257 }, { octaves: 4 }, { cells: 0 }, { gain: Infinity }, { seed: 0.5 }]) {
    assert.throws(() => kit.noise3d({ ...noise, ...bad }), /E_NOISE_3D/)
  }
  assert.throws(() => createMediumKit(T).noise3d(noise), /E_NOISE_3D/)
  field.texture.wrapR = T.ClampToEdgeWrapping
  assert.throws(() => field.sampleAt([0, 1, 0]), /E_NOISE_3D/)
  assert.throws(() => kit.volume({ field, ...fog }), /E_NOISE_3D/)
})

test('体积以当前投影重建截断区间，拒绝借用同一输出深度、错误时刻和失效的输入', () => {
  const { kit, field } = mount()
  const volume = kit.volume({ field, ...fog })
  const camera = new T.PerspectiveCamera(45, 0.8, 0.1, 50)
  const depth = new T.DepthTexture(8, 10),
    seconds = 2
  const view = { camera, depth, seconds }
  const inspect = (depthTexture?: unknown) => volume.mesh.onBeforeRender({ getRenderTarget: () => ({ depthTexture }) })
  assert.throws(() => inspect(), /E_VOLUME/)
  volume.setFrame(view)
  inspect()
  assert.throws(() => inspect(depth), /E_VOLUME/)
  const { uniforms } = volume.mesh.material
  assert.equal(uniforms.opaqueDepth.value, depth)
  assert.deepEqual(uniforms.travel.value.toArray(), [0.2, 0, 0])
  camera.position.set(1, 2, 3)
  camera.setViewOffset(80, 100, 0, 0, 40, 50)
  volume.setFrame({ ...view, seconds: 1.25 })
  assert.deepEqual(uniforms.travel.value.toArray(), [0.125, 0, 0])
  assert.deepEqual(uniforms.toWorld.value.elements, camera.matrixWorld.elements)
  assert.deepEqual(uniforms.invProjection.value.elements, camera.projectionMatrixInverse.elements)
  for (const bad of [{ seconds: NaN }, { depth: new T.Texture() }, { camera: new T.Camera() }]) {
    assert.throws(() => volume.setFrame({ ...view, ...bad }), /E_VOLUME/)
    assert.throws(() => inspect(), /E_VOLUME/)
  }
  depth.compareFunction = T.LessCompare
  assert.throws(() => volume.setFrame(view), /E_VOLUME/)
  depth.compareFunction = null
  volume.setFrame(view)
  depth.dispose()
  assert.throws(() => inspect(), /E_VOLUME/)
  camera.projectionMatrix.makeScale(0, 2, 3)
  assert.throws(() => volume.setFrame(view), /E_VOLUME/)
})

test('跨挂载场、无界消光和退化阈值在分配前拒绝，调用方仍能重建', () => {
  const { kit, field, resources } = mount()
  const foreign = mount().field
  assert.throws(() => kit.volume({ field: foreign, ...fog }), /E_NOISE_3D/)
  assert.throws(() => kit.layeredSurface({ field: foreign, base, layers: [layer] }), /E_NOISE_3D/)
  for (const bad of [
    { min: fog.max },
    { period: [0, 1, 2] as const },
    { extinction: -1 },
    { steps: 0 },
    { shadowSteps: 33 },
    { sun: [0, 0, 0] as const },
    { threshold: [0.5, 0.50000000001] as const },
    { ambient: 2 },
    ...[{ thickness: 0 }, { variation: -1 }, { detail: 1.1 }, { shadowDistance: NaN }, { shadowDistance: 0 }].map(
      (delta) => ({ layer: { thickness: 0.4, variation: 0.7, detail: 0.8, shadowDistance: 2, ...delta } })
    )
  ]) {
    assert.throws(() => kit.volume({ field, ...fog, ...bad }), /E_VOLUME/)
  }
  for (const bad of [
    { amount: 2 },
    { wear: -1 },
    { offset: [0, 0, 1e100] as const },
    { color: 'color.missing' },
    { roughness: -0.1 }
  ]) {
    assert.throws(() => kit.layeredSurface({ field, base, layers: [{ ...layer, ...bad }] }), /E_LAYERED_SURFACE/)
  }
  assert.equal(resources.length, 1)
  kit.volume({ field, ...fog }).dispose()
  assert.equal(resources.length, 2)
})

test('物理材质按层数共享程序，参数快照独立，不缠绕借用纹理的释放', () => {
  const { kit, field, resources } = mount()
  const owned = { ...layer, color: String(layer.color) }
  const paint = kit.layeredSurface({ field, base, layers: [owned] })
  const extra = kit.layeredSurface({ field, base, layers: [layer, layer] })
  assert.notEqual(paint.customProgramCacheKey(), extra.customProgramCacheKey())
  assert.equal(paint.isMeshPhysicalMaterial, true)
  owned.color = 'color.base'
  const program = { ...T.ShaderLib.physical, uniforms: {} as Record<string, any> }
  paint.onBeforeCompile(program)
  assert.equal(program.uniforms.coatField.value, field.texture)
  assert.equal(program.uniforms.coatings.value[0].tint.getHexString(), 'ffffee')
  assert.throws(() => paint.onBeforeCompile({ fragmentShader: '', vertexShader: '' }), /E_LAYERED_SURFACE/)
  const { mesh, dispose, setFrame } = kit.volume({ field, ...fog })
  const scene = new T.Scene()
  scene.add(mesh)
  const depth = new T.DepthTexture(2, 2)
  let dropped = 0,
    depthDrops = 0,
    geometryDrops = 0
  field.texture.addEventListener('dispose', () => dropped++)
  depth.addEventListener('dispose', () => depthDrops++)
  mesh.geometry.addEventListener('dispose', () => geometryDrops++)
  const view = { camera: new T.OrthographicCamera(-1, 1, 1, -1, 0, 10), depth, seconds: 0 }
  setFrame(view)
  dispose()
  dispose()
  assert.equal(scene.children.length, 0)
  assert.equal(geometryDrops, 1)
  assert.equal(depthDrops, 0)
  assert.throws(() => setFrame(view), /E_VOLUME/)
  paint.dispose()
  assert.throws(() => paint.onBeforeRender(), /E_LAYERED_SURFACE/)
  extra.onBeforeRender()
  assert.equal(dropped, 0)
  resources[0]!.dispose()
  field.dispose()
  assert.equal(dropped, 1)
  assert.throws(() => extra.onBeforeRender(), /E_NOISE_3D/)
  assert.throws(() => field.sampleAt([0, 0, 0]), /E_NOISE_3D/)
})

test('表面查询仅接受原生涂层，替换回调、复制到别的材质或启用位移时拒绝', () => {
  const { kit, field } = mount()
  const paint = kit.layeredSurface({ field, base, layers: [layer] })
  validateMaterials(T, [paint])
  const other = new T.MeshPhysicalMaterial()
  other.onBeforeCompile = paint.onBeforeCompile
  assert.throws(() => validateMaterials(T, [other]), /E_SURFACE_RECORD/)
  paint.displacementMap = new T.Texture()
  assert.throws(() => validateMaterials(T, [paint]), /E_SURFACE_RECORD/)
  paint.displacementMap = null
  paint.onBeforeCompile = () => {}
  assert.throws(() => validateMaterials(T, [paint]), /E_SURFACE_RECORD/)
})

test('物理图案拒绝错误函数和覆盖内置绑定，自定义位移不作为表面查询证据', () => {
  const { kit, field } = mount()
  const input = { field, base, layers: [layer] }
  const fragment = 'void fgPaint(inout vec3 c,inout vec3 n,inout vec3 g,inout float l){}'
  for (const pattern of [
    { fragment: 'void main(){}' },
    { fragment, offset: 'void bad(){}' },
    { fragment, uniforms: { coatField: { value: 1 } } }
  ]) {
    assert.throws(() => kit.layeredSurface({ ...input, pattern }), /E_LAYERED_SURFACE/)
  }
  const paint = kit.layeredSurface({ ...input, pattern: { fragment, offset: 'vec3 fgOffset(){return vec3(.2);}' } })
  assert.throws(() => validateMaterials(T, [paint]), /E_SURFACE_RECORD/)
  const conflict = kit.layeredSurface({ ...input, pattern: { fragment, uniforms: { roughness: { value: 1 } } } })
  assert.throws(
    () => conflict.onBeforeCompile({ ...T.ShaderLib.physical, uniforms: { roughness: { value: 0.3 } } }),
    /uniform collision/
  )
})
