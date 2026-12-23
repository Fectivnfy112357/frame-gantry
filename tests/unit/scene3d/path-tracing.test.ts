import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import * as tracing from 'three-gpu-pathtracer'
import { graphPlan, type PathTrace } from '../../../packages/engine/scene3d/src/render/graph-plan.ts'
import { mountedGraph } from '../../../packages/engine/scene3d/src/render/graph.ts'
import { pathBatches } from '../../../packages/engine/scene3d/src/render/path-integrator.ts'
import { pathGeometry } from '../../../packages/engine/scene3d/src/render/path-geometry.ts'
import { traceInventory } from '../../../packages/engine/scene3d/src/render/path-input.ts'

const kit = { ...T, ...tracing }
function sceneSpec() {
  const scene = new T.Scene()
  const sphere = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial())
  scene.add(sphere)
  const pass: PathTrace & { id: string } = {
    id: 'room',
    kind: 'pathTrace',
    scene,
    samples: 2,
    bounces: 3,
    seed: 10,
    maxTriangles: 24,
    textureSize: 8,
    maxTextures: 1,
    denoise: { threshold: 0.22, outlierRatio: 3 },
    lens: { focusDistance: 4, apertureMm: 8, blades: 6 }
  }
  const spec = { width: 32, height: 16, passes: [pass], maxBytes: 32 * 16 * 36 + 8 * 8 * 4, output: 'room' }
  return { scene, sphere, pass, spec }
}
test('光追图预算含累积、纹理和可选滤波缓冲，编译和宿主授权在挂载前检查', () => {
  const { spec, pass } = sceneSpec()
  assert.equal(graphPlan(spec).bytes, spec.maxBytes)
  assert.throws(() => graphPlan({ ...spec, maxBytes: spec.maxBytes - 1 }), /budget/)
  assert.equal(graphPlan({ ...spec, passes: [{ ...pass, denoise: false }] }).bytes, spec.maxBytes - 32 * 16 * 8)
  for (const fields of [
    { seed: -1 },
    { seed: 2147483647 },
    { bounces: 0 },
    { samples: 1.5 },
    { maxBatchWork: 5 },
    { maxBatchWork: 6.5 },
    { maxBatchWork: null },
    { maxTriangles: 0 },
    { textureSize: 0 },
    { maxTextures: 0 },
    { lens: { ...pass.lens, blades: 2 } },
    { lens: { ...pass.lens, focusDistance: 0 } },
    { lens: { ...pass.lens, apertureMm: '1' } },
    { denoise: null },
    { denoise: { threshold: 0.2, outlierRatio: 1 } },
    { denoise: { threshold: NaN, outlierRatio: 2 } },
    { reads: {} },
    { prepare() {} }
  ]) {
    assert.throws(() => graphPlan({ ...spec, passes: [{ ...pass, ...fields } as typeof pass] }), /E_RENDER_GRAPH/)
  }
  const root = new T.Scene()
  assert.throws(
    () =>
      mountedGraph(
        T,
        () => root,
        () => {}
      )(spec),
    /pathTracing enabled/
  )
  assert.throws(
    () =>
      mountedGraph(
        kit,
        () => root,
        () => {},
        () => {
          throw Error('AO conflict')
        }
      )(spec),
    /AO conflict/
  )
  assert.equal(root.children.length, 0)
})

test('高光压缩拒绝不可表示的阈值、扩散半径和冲突的滤色符号', () => {
  const { spec } = sceneSpec()
  const highlights = { threshold: 1, shoulder: 2, scatter: 0.1, radius: 3 }
  assert.equal(graphPlan({ ...spec, highlights }).bytes, spec.maxBytes)
  for (const bad of [
    { threshold: 0 },
    { shoulder: 1e-40 },
    { shoulder: 1e40 },
    { radius: 33 },
    { scatter: -1 },
    { scatter: 1.1 }
  ]) {
    assert.throws(() => graphPlan({ ...spec, highlights: { ...highlights, ...bad } }), /highlight response/)
  }
  const mount = mountedGraph(
    kit,
    () => new T.Scene(),
    () => {}
  )
  assert.throws(
    () =>
      mount({
        ...spec,
        highlights,
        filter: { fragment: 'uniform vec3 fgHighlights;vec4 fgFilter(vec2 uv,vec4 c,vec3 ray,float z){return c;}' }
      }),
    /reserved highlight/
  )
})

test('仅复用完全相同的加速结构，重排材质、原位改写、索引和当前属性布局均可区分', () => {
  const { scene, sphere, pass } = sceneSpec()
  const sibling = new T.Mesh(sphere.geometry, sphere.material)
  scene.add(sibling)
  const camera = new T.PerspectiveCamera()
  const collect = traceInventory(T, pass)
  let builds = 0,
    disposed = 0,
    fail = false
  const cache = pathGeometry(kit, {
    bvh: {
      updateFrom() {
        builds++
        if (fail) throw Error('failed upload')
      }
    },
    attributesArray: { updateFrom() {} },
    materialIndexAttribute: { updateFrom() {} }
  })
  const seen = new Set()
  function read() {
    const frame = collect(camera)
    const geometry = cache.prepare(frame.meshes)
    if (!seen.has(geometry)) {
      geometry.addEventListener('dispose', () => disposed++)
      seen.add(geometry)
    }
    return { geometry, ...frame }
  }
  const original = read()
  camera.position.x = 1
  sphere.material.color.set(0x00ff00)
  sphere.material.map = new T.DataTexture(new Uint8Array(4), 1, 1)
  const updated = read()
  assert.equal(updated.geometry, original.geometry)
  assert.equal(updated.textures[0], sphere.material.map)
  assert.equal(builds, 1)
  sibling.material = new T.MeshStandardMaterial()
  const slots = read()
  assert.notEqual(slots.geometry, original.geometry)
  assert.equal(slots.geometry.attributes.materialIndex.getX(sphere.geometry.attributes.position.count), 1)
  ;[sphere.material, sibling.material] = [sibling.material, sphere.material]
  const swapped = read()
  assert.equal(swapped.geometry, slots.geometry)
  assert.equal(swapped.materials[1], sibling.material)
  const { position, uv } = sphere.geometry.attributes
  for (const write of [
    () => position.setX(0, position.getX(0) + 0.1),
    () => uv.setY(1, 0.73),
    () => sphere.geometry.computeTangents(),
    () => sphere.geometry.index.setX(1, 3),
    () => (sibling.position.x = 3)
  ]) {
    const before = read()
    write()
    const after = read()
    assert.notEqual(after.geometry, before.geometry)
    assert.equal(after.geometry, read().geometry)
  }
  fail = true
  sibling.position.x = 2
  assert.throws(read, /failed upload/)
  fail = false
  assert.equal(read().geometry, read().geometry)
  cache.clear()
  cache.clear()
  assert.equal(disposed, seen.size)
  assert.equal(builds, seen.size + 1)
})

test('分批按像素和路径步数约束飞行中的任务，完整覆盖尾块并在失败后清除裁剪', () => {
  const { pass } = sceneSpec()
  const target = new T.WebGLRenderTarget(7, 5)
  let failed = false,
    lost = false
  let trace: string[] = []
  const renderer = {
    setRenderTarget(value: object) {
      assert.equal(value, target)
    }
  }
  const gl = {
    isContextLost: () => lost,
    getError: () => 0,
    NO_ERROR: 0,
    readPixels(x: number, y: number, w: number, h: number, _format: number, _type: number, probe: Float32Array) {
      assert.deepEqual([x, y, w, h], [target.scissor.x, target.scissor.y, 1, 1])
      trace.push('sync')
      if (!failed) probe.fill(1)
    }
  } as unknown as WebGL2RenderingContext
  function frame(pixels: number) {
    const draw = pathBatches({ ...pass, samples: 5, maxBatchWork: pixels * 6 }, target)
    const counts = new Uint8Array(35)
    trace = []
    draw(renderer, gl, (i) => {
      const [x, y, w, h] = target.scissor.toArray()
      trace.push(String(i))
      assert.ok(w * h <= pixels)
      for (let row = y; row < y + h; row++)
        for (let col = x; col < x + w; col++) {
          const k = row * 7 + col
          assert.equal(counts[k], i - 1)
          counts[k] = i
        }
    })
    assert.ok(counts.every((n) => n === 5))
    assert.equal(target.scissorTest, false)
    assert.deepEqual(target.scissor.toArray(), [0, 0, 7, 5])
  }
  frame(70)
  assert.deepEqual(trace, ['1', '2', 'sync', '3', '4', 'sync', '5', 'sync'])
  frame(14)
  assert.equal(trace.filter((v) => v === 'sync').length, 15)
  frame(4)
  assert.equal(trace.filter((v) => v === 'sync').length, 50)
  failed = true
  assert.throws(() => frame(4), /readback failed/)
  assert.equal(target.scissorTest, false)
  assert.deepEqual(target.scissor.toArray(), [0, 0, 7, 5])
  lost = true
  assert.throws(() => frame(4), { code: 'E_GRAPHICS_CONTEXT_LOST' })
  assert.deepEqual(trace, ['1', 'sync'])
  target.dispose()
})

test('视图只收集当前可见实例，复用对象的材质、变换和可见图层随帧生效', () => {
  const { scene, sphere, pass } = sceneSpec()
  const camera = new T.PerspectiveCamera()
  const collect = traceInventory(T, pass)
  const cluster = new T.InstancedMesh(sphere.geometry, sphere.material, 2)
  const outside = sphere.clone()
  outside.layers.set(1)
  scene.add(cluster, outside)
  cluster.visible = false
  const uuid = sphere.uuid
  assert.deepEqual(
    collect(camera).meshes.map((m) => m.uuid),
    ['path-00000']
  )
  assert.equal(sphere.uuid, uuid)
  cluster.visible = true
  assert.throws(() => collect(camera), /budget/)
  sphere.visible = false
  cluster.position.x = 2
  cluster.setMatrixAt(1, new T.Matrix4().makeTranslation(2, 0, 0))
  assert.equal(collect(camera).meshes[1].matrixWorld.elements[12], 4)
  const replacement = new T.MeshPhysicalMaterial()
  cluster.material = replacement
  assert.equal(collect(camera).meshes[0].material, replacement)
  cluster.count = 3
  assert.throws(() => collect(camera), /instance/)
  cluster.count = 2
  cluster.setColorAt(1, new T.Color())
  assert.throws(() => collect(camera), /instance attributes/)
})

test('RGB 顶点色与缺省颜色合并时保持原值，源属性不被改写', () => {
  const { scene, sphere, pass } = sceneSpec()
  const count = sphere.geometry.attributes.position.count
  const data = new Uint8Array(count * 3)
  for (let i = 0; i < count; i++) data[i * 3 + 1] = 255
  sphere.geometry.setAttribute('color', new T.Uint8BufferAttribute(data, 3, true))
  sphere.material.vertexColors = true
  scene.add(new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial()))
  const { meshes } = traceInventory(T, pass)(new T.PerspectiveCamera())
  const { geometry } = new tracing.PathTracingSceneGenerator(meshes).generate()
  const colors = geometry.getAttribute('color')
  assert.deepEqual([...colors.array.slice(0, 4)], [0, 1, 0, 1])
  assert.deepEqual([...colors.array.slice(-4)], [1, 1, 1, 1])
  assert.equal(sphere.geometry.attributes.color.itemSize, 3)
  geometry.dispose()
})

test('拒绝无法反映在物理积分中的自定义变形、材质槽、光源、纹理及无效输入', () => {
  for (const change of [
    (s: any) => s.scene.add(new T.AmbientLight()),
    (s: any) => s.scene.add(new T.Points()),
    (s: any) => (s.scene.environment = new T.CubeTexture()),
    (s: any) => (s.sphere.material = new T.ShaderMaterial()),
    (s: any) => (s.sphere.material = [s.sphere.material]),
    (s: any) => (s.sphere.material.onBeforeCompile = () => {}),
    (s: any) => (s.sphere.material.roughness = NaN),
    (s: any) => (s.sphere.position.x = NaN),
    (s: any) => (s.sphere.material.transparent = true),
    (s: any) => (s.sphere.material.map = new T.Texture()),
    (s: any) => (s.sphere.material.map = Object.assign(new T.DataTexture(new Uint8Array(4), 1, 1), { channel: 1 })),
    (s: any) => s.sphere.geometry.setDrawRange(0, 3),
    (s: any) => s.sphere.geometry.index.setX(0, 200),
    (s: any) => s.sphere.geometry.attributes.position.setX(2, Infinity),
    (s: any) => {
      const map = new T.DataTexture(new Uint8Array(4), 1, 1)
      s.pass.maxTextures = 2
      s.sphere.material.map = map
      s.sphere.material.roughnessMap = map.clone()
      s.sphere.material.roughnessMap.flipY = !map.flipY
    },
    (s: any) => (s.sphere.morphTargetInfluences = [1]),
    (s: any) => (s.sphere.visible = false)
  ]) {
    const s = sceneSpec()
    change(s)
    assert.throws(() => traceInventory(T, s.pass)(new T.PerspectiveCamera()), /E_RENDER_GRAPH/)
  }
})

test('纹理上传失败恢复原绘制状态，重试重建图集且按当前姿态记录首表面', () => {
  const { spec, scene, sphere } = sceneSpec()
  const map = new T.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1)
  map.offset.x = 0.25
  sphere.material.map = map
  const initial = map.matrix.clone()
  const root = new T.Scene()
  scene.visible = false
  const graph = mountedGraph(
    kit,
    () => root,
    () => {}
  )(spec)
  const camera = new T.PerspectiveCamera(35, 2, 0.1, 100)
  const original = {},
    color = new T.Color(0.1, 0.2, 0.8)
  let output: any = original,
    face = 2,
    level = 1,
    clear = color.clone(),
    alpha = 0.7
  let fail = true,
    copies = 0,
    atlasDisposals = 0
  const seeds: number[] = [],
    first: number[] = []
  const gl = {
    FRAMEBUFFER_COMPLETE: 1,
    NO_ERROR: 0,
    getParameter: () => 8,
    readPixels: (...args: any[]) => args.at(-1).fill(1),
    checkFramebufferStatus: () => 1,
    getError: () => 0,
    isContextLost: () => false
  }
  const renderer = {
    capabilities: { maxTextureSize: 4096 },
    extensions: { has: () => true },
    getContext: () => gl,
    getRenderTarget: () => output,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => level,
    getClearColor: (c: typeof color) => c.copy(clear),
    getClearAlpha: () => alpha,
    autoClear: true,
    setRenderTarget: (target: object, f = 0, l = 0) => {
      output = target
      face = f
      level = l
    },
    setClearColor: (c: typeof color | number, a: number) => {
      clear = new T.Color(c)
      alpha = a
    },
    clear() {},
    render(mesh: any) {
      if (output.isWebGLArrayRenderTarget) {
        if (++copies === 1) output.addEventListener('dispose', () => atlasDisposals++)
        if (fail) throw Error('copy failed')
      }
      if (mesh.geometry.attributes.materialIndex && mesh.material.depthWrite)
        first.push(mesh.geometry.attributes.position.getX(0))
      if (mesh.material.uniforms?.seed) seeds.push(mesh.material.seed)
    }
  }
  const draw = () => (root.children[0] as any).onBeforeRender(renderer, root, camera)
  assert.throws(draw, /copy failed/)
  assert.deepEqual([output, face, level, clear, alpha, renderer.autoClear], [original, 2, 1, color, 0.7, true])
  assert.equal(scene.visible, false)
  assert.equal(scene.overrideMaterial, null)
  assert.deepEqual(map.matrix, initial)
  fail = false
  draw()
  sphere.position.x += 1
  draw()
  assert.equal(copies, 2)
  assert.deepEqual(seeds, [11, 12, 11, 12])
  assert.equal(first[1]! - first[0]!, 1)
  renderer.extensions.has = () => false
  assert.throws(draw, /float blending/)
  graph.dispose()
  graph.dispose()
  assert.equal(root.children.length, 0)
  assert.equal(atlasDisposals, 1)
})

test('蒙皮骨骼的当前矩阵决定光追首表面，未写入原始顶点', () => {
  const geometry = new T.PlaneGeometry()
  const bone = new T.Bone()
  const source = new T.SkinnedMesh(geometry, new T.MeshStandardMaterial())
  geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Uint16Array(16), 4))
  geometry.setAttribute('skinWeight', new T.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4))
  source.add(bone)
  source.bind(new T.Skeleton([bone]))
  const { scene, pass } = sceneSpec()
  scene.clear()
  scene.add(source)
  const first = () => {
    const { meshes } = traceInventory(T, pass)(new T.PerspectiveCamera())
    const { geometry: baked } = new tracing.PathTracingSceneGenerator(meshes).generate()
    const x = baked.getAttribute('position').getX(0)
    baked.dispose()
    meshes[0].skeleton.dispose()
    assert.equal(source.skeleton.boneTexture, null)
    return x
  }
  const initial = first()
  bone.position.x = 3
  assert.equal(first() - initial, 3)
  assert.equal(geometry.getAttribute('position').getX(0), initial)
  bone.position.x = 0
  assert.equal(first(), initial)
  source.skeleton.dispose()
})
