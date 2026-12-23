import times from './times.ts'
import shot from './shot.mjs'
import { flight } from './flight.mjs'
import { build } from './blocks.ts'
import { citySurfaces } from './materials.mjs'
import { waterfront } from './waterfront.mjs'
import { dusk, cityGraph } from './light.ts'

export default {
  async mount(el, ctx) {
    const T = ctx.three
    // 摄影机约束由宿主求解。只有独立场景内的可见网格进入光追加速结构。
    el.aim = new T.Group()
    ctx.scene.add(el.aim)
    ctx.scene3d.bindings.point('course', el.aim)
    const scene = new T.Scene()
    const field = await ctx.texture(ctx.asset('aggregate.png'), 'roughness')
    const glass = await ctx.texture(ctx.asset('glass.png'), 'albedo')
    const ads = await ctx.texture(ctx.asset('district.png'), 'albedo')
    for (const tex of [field, glass]) tex.wrapS = tex.wrapT = T.RepeatWrapping
    el.animate = build(ctx, scene, citySurfaces(ctx, { field, glass, ads }, shot.hybrid), shot.hybrid)
    el.waves = waterfront(ctx, scene, shot.hybrid)
    dusk(ctx, scene, shot.hybrid)
    el.graph = cityGraph(ctx, scene, shot)
    console.log((shot.hybrid ? 'estuary:hybrid ' : 'estuary:pathTrace ') + JSON.stringify(shot))
  },
  drawAt({ el, clock }) {
    const t = times[clock.localFrame]
    el.aim.position.set(...flight(t).aim)
    el.animate(t)
    el.waves(t)
  }
}
