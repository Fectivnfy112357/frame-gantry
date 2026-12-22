import times from './times.ts'
import { flight } from './flight.mjs'
import { build } from './blocks.ts'
import { vertex, city, skyVertex, sky, pavementVertex, pavement } from './light.ts'
export default {
  async mount(el, ctx) {
    const T = ctx.three
    ctx.multisample(4)
    el.aim = new T.Group()
    ctx.scene.add(el.aim)
    ctx.scene3d.bindings.point('course', el.aim)
    const field = await ctx.texture(ctx.asset('aggregate.png'), 'roughness')
    const glass = await ctx.texture(ctx.asset('glass.png'), 'albedo')
    const ads = await ctx.texture(ctx.asset('district.png'), 'albedo')
    for (const tex of [field, glass]) tex.wrapS = tex.wrapT = T.RepeatWrapping
    for (const tex of [field, glass, ads]) tex.anisotropy = 4
    const texture = (tex) => ({ source: 'asset.texture', texture: tex, type: 'sampler2D' })
    const uField = texture(field)
    const mat = ctx.shader({
      vertex,
      fragment: city,
      uniforms: {
        uField,
        uGlass: texture(glass),
        uAds: texture(ads),
        uTime: { source: 'clock.localSeconds', type: 'float' }
      }
    })
    el.animate = build(ctx, mat)
    const cloud = ctx.shader({ vertex: skyVertex, fragment: sky, uniforms: { uField } })
    cloud.side = T.BackSide
    cloud.depthWrite = false
    const dome = new T.Mesh(new T.SphereGeometry(8300, 48, 24), cloud)
    dome.frustumCulled = false
    dome.renderOrder = -2
    ctx.scene.add(dome)
    const ground = new T.Group()
    ctx.scene.add(ground)
    ctx.planarReflection({ surface: ground, normal: [0, 1, 0], id: 'street', scale: 0.5 })
    const road = ctx.shader({
      vertex: pavementVertex,
      fragment: pavement,
      uniforms: {
        uField,
        uTime: { source: 'clock.localSeconds', type: 'float' },
        uMirror: { source: 'pass.viewProjection', pass: 'street', type: 'mat4' },
        uReflection: { source: 'pass.color', pass: 'street', type: 'sampler2D' }
      }
    })
    const deck = new T.Mesh(new T.PlaneGeometry(6250, 8000), road)
    deck.rotation.x = -Math.PI / 2
    ground.add(deck)
  },
  drawAt({ el, clock }) {
    el.aim.position.set(...flight(times[clock.localFrame]).aim)
    el.animate(times[clock.localFrame])
  }
}
