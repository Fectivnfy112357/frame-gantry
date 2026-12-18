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
  const initialColor = new T.Color('blue')
  let color = initialColor
  let alpha = 0.7
  let variant: InstanceType<typeof T.MeshPhysicalMaterial> | undefined
  let during: unknown[][] = []
  let fail = true
  const renderer = {
    getClearColor: (out: InstanceType<typeof T.Color>) => out.copy(color),
    getClearAlpha: () => alpha,
    setClearColor(c: InstanceType<typeof T.Color> | number, a: number) {
      color = c instanceof T.Color ? c : new T.Color(c)
      alpha = a
    },
    shadowMap: { autoUpdate: true, needsUpdate: true },
    renderBufferDirect(_v: unknown, _s: unknown, _g: unknown, material: any) {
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
  assert.equal(pass.hasSource(), true)
  const draw = () => {
    assert.equal(scene.background, null)
    assert.equal(alpha, 0)
    const direct = renderer.renderBufferDirect
    direct(null, scene, g, ordinary)
    direct(null, scene, g, screen)
    direct(null, scene, g, emitter)
  }
  assert.throws(() => pass.draw(draw), /GPU witness failure/)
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
  pass.draw(draw)
  assert.equal(variant, originalVariant)
  assert.equal(variant!.emissiveIntensity, 12)
  assert.notEqual(variant, emitter)
  a.visible = false
  assert.equal(pass.hasSource(), false, 'ordinary bright colors never qualify')
  pass.releaseUnused()
  pass.releaseUnused()
  assert.equal(disposed, 1)
})
