import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { mountedGraph } from '../../../packages/engine/scene3d/src/render/graph.ts'
import { graphPlan, type GraphSpec, type Pass } from '../../../packages/engine/scene3d/src/render/graph-plan.ts'
import { cameraDepth } from '../../../packages/engine/scene3d/src/camera/depth.ts'

test('轴向距离与透视、正交投影的裁剪空间一致，拒绝区间外与反向深度', () => {
  for (const camera of [new T.PerspectiveCamera(52, 1.7, 0.1, 6000), new T.OrthographicCamera(-2, 2, 1, -1, 0, 6000)]) {
    for (const d of [camera.near, 0.5, 50, 3512, camera.far]) {
      const z = cameraDepth.encode(camera, d)
      const projected = new T.Vector3(0.3, 1, -d).project(camera).z * 0.5 + 0.5
      assert.ok(Math.abs(projected - z) < 1e-12)
      assert.ok(Math.abs(cameraDepth.decode(camera, z) - d) < 1e-7)
    }
    for (const v of [-1, NaN, Infinity, 7000]) {
      assert.throws(() => cameraDepth.encode(camera, v), /E_CAMERA_DEPTH/)
      assert.throws(() => cameraDepth.decode(camera, v), /E_CAMERA_DEPTH/)
    }
    camera.far = camera.near
    assert.throws(() => cameraDepth.decode(camera, 0.1), /E_CAMERA_DEPTH/)
  }
  assert.throws(
    () => cameraDepth.encode({ isCamera: true, isPerspectiveCamera: true, reversedDepth: true, near: 1, far: 10 }, 5),
    /E_CAMERA_DEPTH/
  )
})

function setup() {
  const scene = new T.Scene(),
    light = new T.OrthographicCamera(-2, 2, 1, -1, 0.2, 10)
  light.position.z = 4
  const caster: Pass = { id: 'light', kind: 'shadow', camera: light, scene, scale: 0.5 }
  const mesh: Pass = {
    id: 'mesh',
    kind: 'scene',
    scene,
    reads: { z: { pass: 'light', channel: 'depth' }, vp: { pass: 'light', channel: 'viewProjection' } },
    prepare() {}
  }
  const air: Pass = {
    id: 'air',
    kind: 'scene',
    scene: new T.Scene(),
    reads: { z: { pass: 'mesh', channel: 'depth' } },
    prepare() {}
  }
  const output: Pass = { id: 'out', kind: 'composite', mode: 'over', front: 'air', back: 'mesh' }
  const spec: GraphSpec = {
    width: 5,
    height: 3,
    maxBytes: (3 * 15 + 6) * 12,
    output: 'out',
    passes: [output, air, mesh, caster]
  }
  return { scene, light, caster, mesh, air, output, spec }
}

test('渲染图按依赖排序，半尺寸向上取整，预算包含每一张深度图', () => {
  const { spec, mesh } = setup()
  const { order, bytes } = graphPlan(spec)
  assert.deepEqual(
    order.map((n) => n.pass.id),
    ['light', 'mesh', 'air', 'out']
  )
  assert.equal(bytes, spec.maxBytes)
  mesh.reads!.z!.pass = 'changed'
  const plan = order[1]!.pass
  assert.ok(plan.kind === 'scene' && plan.reads!.z!.pass === 'light')
  assert.throws(() => graphPlan({ ...setup().spec, maxBytes: bytes - 1 }), /budget/)
})

test('渲染图拒绝不闭合的依赖、未消费的资源和跨视图误合成', () => {
  const { spec, mesh, air, output, caster } = setup()
  const fails = (passes: Pass[], error: RegExp) =>
    assert.throws(() => graphPlan({ ...spec, maxBytes: 5000, passes }), error)
  fails([...spec.passes, air], /duplicate/)
  fails([...spec.passes, { ...air, id: 'extra' }], /unused/)
  fails([output, mesh, air], /missing source/)
  fails([output, mesh, caster, { ...air, reads: { x: { pass: 'out', channel: 'depth' } } }], /cyclic/)
  fails([{ ...output, front: 'light' }, mesh, caster], /light view/)
  fails([output, air, mesh, { ...caster, scale: 0 }], /scale/)
  fails([output, air, caster, { ...mesh, reads: { x: { pass: 'light', channel: 'color' } } }], /light view/)
  fails(
    [output, air, caster, { ...mesh, reads: { x: { pass: 'light', channel: 'other' as 'color' } } }],
    /invalid channel/
  )
  fails([output, air, caster, { ...mesh, prepare: undefined }], /missing reader/)
  assert.throws(() => graphPlan({ ...spec, output: 'light' }), /main view/)
})

test('阴影和读者故障后恢复宿主状态，可重绘，释放不接管借入场景', () => {
  const { scene, light, spec, mesh } = setup()
  const root = new T.Scene(),
    camera = new T.PerspectiveCamera(),
    original = new T.MeshBasicMaterial()
  root.add(scene)
  scene.overrideMaterial = original
  let lease: any,
    mode = 'shadow',
    rendered = 0
  const mount = mountedGraph(
    T,
    () => root,
    (r) => (lease = r)
  )
  assert.throws(() => mount(spec), /hidden child/)
  scene.visible = false
  const saved = {},
    color = new T.Color(0x222233)
  let current = saved,
    alpha = 0.6,
    face = 2,
    level = 1
  const renderer = {
    capabilities: { maxTextureSize: 64 },
    autoClear: true,
    getRenderTarget: () => current,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => level,
    setRenderTarget(t: any, f = 0, m = 0) {
      current = t
      face = f
      level = m
    },
    getClearColor: (c: any) => c.copy(color),
    getClearAlpha: () => alpha,
    setClearColor(c: any, a: number) {
      color.set(c)
      alpha = a
    },
    clear() {},
    render(s: any, c: any) {
      rendered++
      if (c === light) {
        assert.equal(s.visible, true)
        assert.equal(s.overrideMaterial.isMeshDepthMaterial, true)
        if (mode === 'shadow') throw Error('caster failure')
      }
    }
  }
  mesh.prepare = ({ inputs }) => {
    assert.equal(inputs.z.isDepthTexture, true)
    assert.ok(inputs.vp.equals(new T.Matrix4().multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse)))
    if (mode === 'mesh') throw Error('reader failure')
    if (mode === 'recursive') paint()
  }
  const graph = mount(spec)
  const screen = root.children[1] as any
  function paint() {
    screen.onBeforeRender(renderer, root, camera)
  }
  for (const [m, err] of [
    ['shadow', /caster failure/],
    ['mesh', /reader failure/],
    ['recursive', /recursive/]
  ] as const) {
    mode = m
    assert.throws(paint, err)
    assert.equal(current, saved)
    assert.deepEqual([face, level, alpha, color.getHex(), renderer.autoClear], [2, 1, 0.6, 0x222233, true])
    assert.equal(scene.visible, false)
    assert.equal(scene.overrideMaterial, original)
  }
  mode = 'ok'
  rendered = 0
  paint()
  assert.equal(rendered, 4)
  let released = 0
  lease.addEventListener('dispose', () => released++)
  lease.dispose()
  graph.dispose()
  assert.equal(released, 1)
  assert.deepEqual(root.children, [scene])
  assert.throws(paint, /inactive/)
})

test('输出滤色禁止覆盖原始深度和图内纹理，非法函数在挂载前拒绝', () => {
  const { spec } = setup(),
    root = new T.Scene()
  const mount = mountedGraph(
    T,
    () => root,
    () => assert.fail('unexpected resource')
  )
  const fragment = 'vec4 fgFilter(vec2 uv,vec4 c,vec3 ray,float d){return c;}'
  for (const filter of [
    { fragment: 'void main(){}' },
    { fragment: fragment.replace('return c;', 'gl_FragDepth=1.;return c;') },
    { fragment, uniforms: { frontDepth: { value: 1 } } },
    { fragment, uniforms: { fgPlanes: { value: 1 } } },
    { fragment, uniforms: { shade: 1 } }
  ])
    assert.throws(() => mount({ ...spec, filter: filter as GraphSpec['filter'] }), /E_RENDER_GRAPH/)
  assert.equal(root.children.length, 0)
})
