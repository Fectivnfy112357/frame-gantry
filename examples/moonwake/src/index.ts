import { build } from './world.mjs'
import shader from './shaders.ts'
import movement from './movement.ts'
const W = 1080,
  H = 1920
export default {
  async mount(el, ctx) {
    const T = ctx.three
    ctx.world.motion('swim', { partId: 'body', keys: movement.keys })
    ctx.world.bind('rider')
    el.aim = new T.Group()
    ctx.scene.add(el.aim)
    ctx.scene3d.bindings.point('look', el.aim)
    const { verts, idx, ranges } = build(ctx)
    const buffer = new T.InterleavedBuffer(verts, 10)
    const geo = new T.BufferGeometry()
    for (const [name, size, offset] of [
      ['pos', 3, 0],
      ['norm', 3, 3],
      ['mat', 4, 6]
    ])
      geo.setAttribute(name, new T.InterleavedBufferAttribute(buffer, size, offset))
    geo.setIndex(new T.BufferAttribute(idx, 1))
    const data = new Uint8Array(128 ** 3)
    let seed = 524
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      data[i] = seed >>> 24
    }
    const noise = new T.Data3DTexture(data, 128, 128, 128)
    noise.format = T.RedFormat
    noise.wrapS = noise.wrapT = noise.wrapR = T.RepeatWrapping
    noise.minFilter = noise.magFilter = T.LinearFilter
    noise.needsUpdate = true
    const target = (w, h, options = {}) =>
      new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false, ...options })
    const shadow = target(3072, 3072, { depthBuffer: true })
    const surface = target(W, H, { depthBuffer: true })
    const clouds = target(W / 2, H / 2)
    const lit = target(W, H, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter })
    const uniforms = {
      previous: { value: new T.Matrix4() },
      grain: { value: noise },
      moonMap: { value: shadow.texture },
      scene: { value: surface.texture },
      air: { value: clouds.texture },
      composite: { value: lit.texture },
      res: { value: new T.Vector2(W, H) },
      offsetPx: { value: new T.Vector2() },
      bones: { value: movement.samples[0].bones.map(() => new T.Matrix4()) }
    }
    for (const name of ['eye', 'fw', 'rt', 'up', 'breath']) uniforms[name] = { value: new T.Vector3() }
    for (const name of ['lens', 'tm', 'age', 'clockSec', 'travel', 'heave', 'blow', 'veil'])
      uniforms[name] = { value: 0 }
    const pre =
      'precision highp float;precision highp int;precision highp sampler2D;precision highp sampler3D;\n' +
      shader['common.glsl'] +
      '\n'
    const dummy = (n) =>
      new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(3 * n), 3))
    const triangle = dummy(3)
    function pass(v, f, g = triangle, scene = new T.Scene()) {
      const dust = v === 'dust'
      const material = new T.RawShaderMaterial({
        vertexShader: pre + shader[v + '.vert'],
        fragmentShader: pre + shader[f + '.frag'],
        uniforms,
        glslVersion: T.GLSL3,
        side: T.DoubleSide,
        depthTest: g === geo,
        depthWrite: g === geo,
        transparent: dust
      })
      const mesh = dust ? new T.Points(g, material) : new T.Mesh(g, material)
      mesh.frustumCulled = false
      scene.add(mesh)
      return { mesh, scene }
    }
    const moon = pass('shadow', 'shadow', geo),
      world = pass('world', 'surface', geo)
    const air = pass('screen', 'cloud'),
      light = pass('screen', 'light'),
      dust = pass('dust', 'dust', dummy(34100))
    const finish = pass('screen', 'grade', triangle, ctx.scene)
    let cached = false
    finish.mesh.onBeforeRender = (renderer, scene, camera) => {
      const u = uniforms,
        t = u.tm.value
      u.eye.value.copy(camera.position)
      u.eye.value.x -= u.travel.value
      u.rt.value.setFromMatrixColumn(camera.matrixWorld, 0)
      u.up.value.setFromMatrixColumn(camera.matrixWorld, 1)
      u.fw.value.setFromMatrixColumn(camera.matrixWorld, 2).negate()
      u.lens.value = 1 / camera.projectionMatrix.elements[5]
      const saved = renderer.getRenderTarget(),
        auto = renderer.autoClear,
        color = renderer.getClearColor(new T.Color()),
        alpha = renderer.getClearAlpha()
      renderer.autoClear = false
      function draw(layer, target, clear = true) {
        renderer.setRenderTarget(target)
        if (clear) renderer.clear()
        renderer.render(layer.scene, camera)
      }
      try {
        if (!cached) {
          geo.setDrawRange(0, ranges.leviathan[0])
          renderer.setClearColor(0xffffff, 1)
          draw(moon, shadow)
          cached = true
        }
        renderer.setClearColor(0, 0)
        geo.setDrawRange(0, t < 4.7 ? ranges.leviathan[0] : idx.length)
        draw(world, surface)
        draw(air, clouds)
        draw(light, lit)
        if (t < 6.25 && u.veil.value < 0.4) {
          dust.mesh.geometry.setDrawRange(0, t > 1.72 && t < 5.05 ? 34100 : 3000)
          draw(dust, lit, false)
        }
      } finally {
        renderer.setRenderTarget(saved)
        renderer.autoClear = auto
        renderer.setClearColor(color, alpha)
      }
    }
    el.update = (clock, position) => {
      const m = movement.samples[clock.localFrame]
      const [travel, heave] = position
      el.aim.position.set(m.pan + travel, m.look + heave, 0)
      const root = new T.Matrix4().makeTranslation(...position)
      const source = ctx.scene3d.geom.attachAt(
        { localPosition: [-118, -62, 0], localNormal: [0, 1, 0], localForward: [-1, 0, 0] },
        () => root.elements,
        clock.projectSeconds
      )
      uniforms.breath.value.fromArray(source.position)
      uniforms.breath.value.x -= travel
      for (const [k, value] of Object.entries({
        tm: m.t,
        travel,
        heave,
        age: m.age,
        blow: m.blow,
        veil: m.veil,
        clockSec: clock.projectSeconds
      }))
        uniforms[k].value = value
      uniforms.previous.value.fromArray(m.previous)
      m.bones.forEach((a, i) => uniforms.bones.value[i].fromArray(a))
    }
  },
  drawAt({ el, clock, world }) {
    el.update(clock, world.read('rider')[0].position)
  }
}
