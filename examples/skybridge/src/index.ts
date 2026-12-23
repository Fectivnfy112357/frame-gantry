import shot from './shot.mjs'
import { workshop, palette, twilight } from './workshop.mjs'
import { bridge, pedestrians } from './bridge.mjs'
import { district } from './district.mjs'
import { traffic } from './traffic.mjs'

export default {
  mount(el, ctx) {
    const scene = new ctx.three.Scene()
    const kit = workshop(ctx)
    const m = palette(ctx, shot.mode === 'clay')
    el.sun = twilight(ctx.three, scene, shot.mode)
    const random = ctx.prim.det.rng(714, 'district').next
    district(ctx, kit, m, random)
    bridge(ctx, kit, m)
    pedestrians(kit, m)
    scene.add(kit.finish())
    el.traffic = traffic(ctx, scene, m)
    ctx.camera.position.set(14, 9.25, 41.8)
    ctx.camera.lookAt(-2.1, 6.7, 0)
    const { width, height, samples, bounces, denoise } = shot
    const pass =
      shot.mode === 'trace'
        ? {
            id: 'avenue',
            kind: 'pathTrace',
            scene,
            samples,
            bounces,
            denoise: denoise && { threshold: 0.077, outlierRatio: 3 },
            seed: 1024,
            maxTriangles: 700000,
            maxTextures: 12,
            textureSize: 256,
            lens: { focusDistance: 43, apertureMm: 2.2, blades: 7 }
          }
        : { id: 'avenue', kind: 'scene', scene }
    el.graph = ctx.scene3d.renderGraph({
      width,
      height,
      maxBytes: 512 * 1024 * 1024,
      output: 'avenue',
      passes: [pass],
      filter: {
        fragment: `
       vec4 fgFilter(vec2 uv,vec4 rgba,vec3 ray,float distanceToSurface){
          float haze=1.-exp(-max(0.,distanceToSurface-63.)*.0032);
          return vec4(mix(rgba.rgb,vec3(.95,.73,.61),haze),rgba.a);
       }
     `
      }
    })
  },
  drawAt({ el, clock }) {
    el.traffic(clock.projectSeconds)
    if (el.sun.castShadow) el.sun.shadow.needsUpdate = true
  }
}
