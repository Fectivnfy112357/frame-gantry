import { build } from './world.mjs'
import { finishes } from './finishes.mjs'
import { snow } from './snow.mjs'
import shader from './shaders.ts'
import movement from './movement.ts'

const moon = [0.414, 0.342, -0.843]
function atmosphere(api, T, field) {
  const air = new T.Scene()
  const base = { field, sun: moon, velocity: [0.78, 0, 0.23] }
  const sea = api.volume({
    ...base,
    min: [-2300, -479, -2450],
    max: [2350, -127, 2180],
    period: [2240, 1200, 2240],
    threshold: [0.02, 0.98],
    extinction: 0.086,
    layer: { thickness: 0.48, variation: 0.91, detail: 0.91, shadowDistance: 98 },
    steps: 144,
    shadowSteps: 6,
    ambient: 0.143,
    color: 'color.cloud'
  })
  const fog = api.volume({
    ...base,
    min: [-548, -14, -30],
    max: [78, -0.6, 56],
    period: [84, 22, 88],
    threshold: [0.32, 0.68],
    extinction: 0.009,
    steps: 16,
    shadowSteps: 0,
    ambient: 1,
    color: 'color.haze'
  })
  fog.mesh.renderOrder = 1
  air.add(sea.mesh, fog.mesh)
  return {
    scene: air,
    prepare({ camera, inputs }, t) {
      sea.mesh.visible = t > 5
      fog.mesh.visible = t < 8.6
      for (const layer of [sea, fog])
        if (layer.mesh.visible) layer.setFrame({ camera, depth: inputs.solid, seconds: t })
    }
  }
}

export default {
  mount(el, ctx) {
    const T = ctx.three,
      api = ctx.scene3d
    ctx.world.motion('swim', { partId: 'body', keys: movement.keys })
    ctx.world.bind('rider')
    const aim = new T.Group()
    ctx.scene.add(aim)
    api.bindings.point('look', aim)
    const world = build(ctx, movement.joints)
    const wind = api.environment.wind({
      id: 'drift',
      seed: 417,
      min: [-800, -500, -500],
      max: [800, 500, 500],
      velocity: [0.78, 0, 0.23],
      wavelength: 70,
      periodSeconds: 5.2,
      bendPerSpeed: 0.01
    })
    const field = api.noise3d({ seed: 524, size: 128, cells: 16, octaves: 3, gain: 0.53 })
    const grain = api.noise3d({ seed: 525, size: 128, cells: 64, octaves: 1, gain: 0.5 })
    const uniforms = {
      relief: { value: field.texture },
      grain: { value: grain.texture },
      moonMap: { value: null },
      lightVP: { value: null },
      origin: { value: world.scene.position },
      breath: { value: new T.Vector3() },
      drift: { value: new T.Vector3() },
      gust: { value: new T.Vector3() },
      tm: { value: 0 },
      age: { value: 0 },
      clockSec: { value: 0 },
      blow: { value: 0 },
      veil: { value: 0 }
    }
    const key = new T.DirectionalLight(new T.Color(0.69, 0.86, 1), 3.12)
    key.position.set(...moon)
    world.scene.add(
      key,
      key.target,
      new T.HemisphereLight(new T.Color(0.142, 0.255, 0.454), new T.Color(0.009, 0.026, 0.048), 2.63)
    )
    finishes(ctx, world, field, uniforms)
    const flakes = snow(api)
    const air = atmosphere(api, T, field)
    const moonCamera = new T.OrthographicCamera(-44, 44, 44, -44, 0.1, 220)
    const direction = new T.Vector3(...moon).normalize()
    // 以月光图为尺寸基准，实体和画面为交付尺寸，体积按半分辨率积分。
    const full = 0.5
    api.renderGraph({
      width: ctx.composition.width * 2,
      height: ctx.composition.height * 2,
      maxBytes: 160 * 1024 ** 2,
      output: 'mist',
      filter: { fragment: shader['common.glsl'] + '\n' + shader['light.frag'], uniforms },
      passes: [
        { id: 'moon', kind: 'shadow', scene: world.scene, camera: moonCamera },
        {
          id: 'land',
          kind: 'scene',
          scene: world.scene,
          scale: full,
          reads: {
            light: { pass: 'moon', channel: 'viewProjection' },
            shadow: { pass: 'moon', channel: 'depth' }
          },
          prepare({ inputs }) {
            uniforms.moonMap.value = inputs.shadow
            uniforms.lightVP.value = inputs.light
          }
        },
        {
          id: 'clouds',
          kind: 'scene',
          scale: full / 2,
          scene: air.scene,
          reads: { solid: { pass: 'land', channel: 'depth' } },
          prepare(view) {
            air.prepare(view, uniforms.tm.value)
          }
        },
        { id: 'mist', kind: 'composite', scale: full, mode: 'over', front: 'clouds', back: 'land' }
      ]
    })
    el.update = (clock, position) => {
      const m = movement.samples[clock.localFrame]
      const root = world.scene
      root.position.fromArray(position)
      root.updateMatrix()
      aim.position.set(m.pan, m.look, 0).add(root.position)
      moonCamera.position.copy(root.position).addScaledVector(direction, 110)
      moonCamera.lookAt(root.position)
      // 云幕合拢时不提交背后的实体深度，避免镜头切换后格栅的遮蔽印在云上。
      for (const { mesh } of world.batches) mesh.visible = m.veil < 0.976
      world.body.visible = m.t >= 4.7 && m.veil < 0.976
      if (world.body.visible) world.pose(m.rotations)
      const source = api.geom.attachAt(
        { localPosition: [-118, -62, 0], localNormal: [0, 1, 0], localForward: [-1, 0, 0] },
        () => root.matrix.elements,
        m.time
      )
      uniforms.breath.value.fromArray(source.position).sub(root.position)
      uniforms.tm.value = m.t
      uniforms.age.value = m.age
      uniforms.clockSec.value = m.time
      uniforms.blow.value = m.blow
      uniforms.veil.value = m.veil
      uniforms.drift.value.fromArray(wind.exposureAt([0, 5, 6], -1, m.t))
      uniforms.gust.value.fromArray(wind.sampleAt(source.position, m.time))
      flakes(m, position, wind.sampleAt([0, 5, 6], m.time))
    }
  },
  drawAt({ el, clock, world }) {
    el.update(clock, world.read('rider')[0].position)
  }
}
