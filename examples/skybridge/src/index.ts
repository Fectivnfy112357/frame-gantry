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
    el.sun = twilight(ctx, scene, shot.mode)
    const random = ctx.prim.det.rng(714, 'district').next
    district(ctx, kit, m, random)
    bridge(ctx, kit, m)
    pedestrians(kit, m)
    scene.add(kit.finish())
    el.traffic = traffic(ctx, scene, m)
    ctx.camera.position.set(14, 9.6, 43)
    ctx.camera.lookAt(-2.2, 6.52, 0)
    const { width, height, samples, bounces, denoise } = shot
    const pass =
      shot.mode === 'trace'
        ? {
            id: 'avenue',
            kind: 'pathTrace',
            scene,
            samples,
            bounces,
            denoise: denoise && { threshold: 0.127, outlierRatio: 3 },
            seed: 1024,
            maxTriangles: 950000,
            maxTextures: 12,
            textureSize: 512,
            lens: { focusDistance: 43, apertureMm: 2.2, blades: 7 }
          }
        : { id: 'avenue', kind: 'scene', scene }
    el.graph = ctx.scene3d.renderGraph({
      width,
      height,
      maxBytes: 512 * 1024 * 1024,
      output: 'avenue',
      passes: [pass],
      highlights: { threshold: 1, shoulder: 2, scatter: 0.092, radius: 3 },
      filter: {
        fragment: `
       vec4 fgFilter(vec2 uv,vec4 rgba,vec3 ray,float distanceToSurface){
          float haze=1.-exp(-pow(max(0.,distanceToSurface-72.)*.0034,1.5));
          return vec4(mix(rgba.rgb,vec3(.98,.79,.72),haze),rgba.a);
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
