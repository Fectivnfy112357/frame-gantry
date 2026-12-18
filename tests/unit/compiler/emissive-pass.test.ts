import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { emissivePass } from '../../../packages/engine/compiler/src/adapters/emissive-pass.ts'

test('实际 draw 通过原非发光材质遮挡，发光变体保留贴图及透明设置，失败后还原', () => {
  const scene = new T.Scene()
  const oldBackground = new T.Color('white')
  scene.background = oldBackground
  const g = new T.PlaneGeometry()
  const emitter = new T.MeshPhysicalMaterial({ emissive: 'red', emissiveIntensity: 5 })
  emitter.emissiveMap = new T.Texture()
  emitter.opacity = 0.6
  emitter.transparent = true
  emitter.depthWrite = false
  const ordinary = new T.MeshBasicMaterial({ color: 'white' })
  const screen = new T.MeshBasicMaterial({ color: 'white', transparent: true, opacity: 0.5, depthWrite: false })
  const a = new T.Mesh(g, emitter)
  const b = new T.Mesh(g, ordinary)
  const c = new T.Mesh(g, screen)
  scene.add(a, b, c)
  const target = new T.WebGLRenderTarget(32, 16)
  const view = new T.PerspectiveCamera()
  const initialColor = new T.Color('blue')
  let color = initialColor
  let alpha = 0.7
  let variant: InstanceType<typeof T.MeshPhysicalMaterial> | undefined
  let during: unknown[][] = []
  let fail = true
  const selected: unknown = target
  const renderer = {
    getRenderTarget: () => selected,
    info: { render: { calls: 0, triangles: 0, lines: 0 } },
    getClearColor: (out: InstanceType<typeof T.Color>) => out.copy(color),
    getClearAlpha: () => alpha,
    setClearColor(c: InstanceType<typeof T.Color> | number, a: number) {
      color = c instanceof T.Color ? c : new T.Color(c)
      alpha = a
    },
    shadowMap: { autoUpdate: true, needsUpdate: true },
    renderBufferDirect(_v: unknown, _s: unknown, _g: unknown, material: any, _object: unknown, _group: unknown) {
      renderer.info.render.calls++
      renderer.info.render.triangles++
      during.push([material, material.blendDst, material.blendSrc, material.depthWrite])
      if (material !== emitter && material.isMeshPhysicalMaterial) {
        variant = material
        const shader = { fragmentShader: '#include <opaque_fragment>\n#include <fog_fragment>' }
        material.onBeforeCompile(shader, renderer)
        assert.match(shader.fragmentShader, /outgoingLight = totalEmissiveRadiance/)
        assert.match(shader.fragmentShader, /gl_FragColor.rgb \* \( 1.0 - fogFactor \)/)
        assert.equal(material.emissiveMap, emitter.emissiveMap)
        assert.equal(material.opacity, 0.6)
        assert.equal(material.depthWrite, false)
        if (fail) throw new Error('GPU witness failure')
      }
    }
  }
  const initialDirect = renderer.renderBufferDirect
  const pass = emissivePass(T, scene, renderer, 'probe')
  assert.equal(pass.hasSource(), false)
  const adopt = () => pass.adoptMain(view, target, () => renderer.renderBufferDirect(view, scene, g, emitter, a, null))
  adopt()
  assert.equal(pass.hasSource(), true)
  assert.equal(during.length, 1)
  during = []
  const draw = () => {
    assert.equal(scene.background, null)
    assert.equal(alpha, 0)
    const direct = renderer.renderBufferDirect
    direct(view, scene, g, ordinary, b, null)
    direct(view, scene, g, screen, c, null)
    direct(view, scene, g, emitter, a, null)
  }
  assert.throws(() => pass.draw(view, target, draw), /GPU witness failure/)
  assert.equal(scene.background, oldBackground)
  assert.equal(renderer.renderBufferDirect, initialDirect)
  assert.deepEqual(renderer.shadowMap, { autoUpdate: true, needsUpdate: true })
  assert.deepEqual(color.toArray(), initialColor.toArray())
  assert.equal(alpha, 0.7)
  assert.equal(ordinary.blending, T.NormalBlending)
  assert.deepEqual(during.slice(0, 2), [
    [ordinary, T.ZeroFactor, T.ZeroFactor, true],
    [screen, T.OneMinusSrcAlphaFactor, T.ZeroFactor, false]
  ])

  const originalVariant = variant
  let disposed = 0
  originalVariant!.addEventListener('dispose', () => disposed++)
  fail = false
  during = []
  emitter.emissiveIntensity = 12
  adopt()
  emitter.emissiveIntensity = 7
  pass.draw(view, target, draw)
  assert.equal(variant, originalVariant)
  assert.equal(variant!.emissiveIntensity, 12)
  assert.notEqual(variant, emitter)
  a.visible = false
  pass.endFrame()
  assert.equal(pass.hasSource(), false, 'prior draws expire at the frame boundary')
  pass.releaseUnused()
  pass.releaseUnused()
  assert.equal(disposed, 1)
})

test('主色提交只认领实际有图元的材质组，忽略未用材质、相机过滤和同帧其他输出', () => {
  const scene = new T.Scene()
  const view = new T.PerspectiveCamera()
  const otherView = new T.PerspectiveCamera()
  const geometry = new T.PlaneGeometry()
  const emitting = new T.MeshStandardMaterial({ emissive: 'white', emissiveIntensity: 4 })
  const bright = new T.MeshBasicMaterial({ color: new T.Color().setRGB(6, 6, 6) })
  const mixed = new T.Mesh(geometry, [bright, emitting])
  const excluded = new T.Mesh(geometry, emitting)
  excluded.layers.set(3)
  const activeGroup = { start: 0, count: 6, materialIndex: 0 }
  const emissiveGroup = { start: 0, count: 6, materialIndex: 1 }
  scene.add(mixed, excluded)
  const main = {}
  const transmissionProbe = {}
  let selected = main
  const renderer = {
    getRenderTarget: () => selected,
    info: { render: { calls: 0, triangles: 0, lines: 0 } },
    renderBufferDirect(
      _v: unknown,
      _s: unknown,
      _geo: unknown,
      _mat: unknown,
      _object: unknown,
      group: { count: number }
    ) {
      renderer.info.render.calls++
      renderer.info.render.triangles += group.count / 3
    }
  }
  const pass = emissivePass(T, scene, renderer, 'raw')
  pass.adoptMain(view, main, () => {
    renderer.renderBufferDirect(view, scene, geometry, bright, mixed, activeGroup)
    // Renderer culling does not invoke renderBufferDirect for the excluded layer.
    // Draws with 0 primitive count may still increment calls in Three WebGLInfo.
    renderer.renderBufferDirect(view, scene, geometry, emitting, mixed, { ...emissiveGroup, count: 0 })
    renderer.renderBufferDirect(otherView, scene, geometry, emitting, mixed, emissiveGroup)
    renderer.renderBufferDirect(view, new T.Scene(), geometry, emitting, mixed, emissiveGroup)
    selected = transmissionProbe
    renderer.renderBufferDirect(view, scene, geometry, emitting, mixed, emissiveGroup)
    selected = main
  })
  assert.equal(pass.hasSource(), false)
  pass.adoptMain(view, main, () => renderer.renderBufferDirect(view, scene, geometry, emitting, mixed, emissiveGroup))
  assert.equal(pass.hasSource(), true)
  assert.throws(
    () =>
      pass.adoptMain(view, main, () => {
        renderer.renderBufferDirect(view, scene, geometry, emitting, mixed, emissiveGroup)
        throw new Error('main incomplete')
      }),
    /main incomplete/
  )
  assert.equal(pass.hasSource(), false)
})
