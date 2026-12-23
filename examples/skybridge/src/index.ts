import shot from './shot.mjs'
import { workshop, palette, twilight } from './workshop.mjs'
import { bridge, pedestrians } from './bridge.mjs'
import { district } from './district.mjs'
import { traffic } from './traffic.mjs'

// 车流单独装配，路面和玻璃只接收射线，避免把车流或透明镀层固化到街区索引中。
function avenueReflections(scene, district, materials) {
  const staticMeshes = [],
    receivers = []
  district.traverse((object) => {
    if (!object.isMesh) return
    const material = object.material
    if (!material.transmission && !material.transparent && material !== materials.road) staticMeshes.push(object)
  })
  scene.traverse((mesh) => {
    if (!mesh.isMesh) return
    const m = mesh.material
    if (m === materials.road) receivers.push({ mesh, strength: 0.19, normalScale: 0.14 })
    else if (m.transmission) receivers.push({ mesh, strength: m === materials.glass ? 0.11 : 0.26 })
    else if (m.clearcoat === 1) receivers.push({ mesh, strength: 0.22 })
  })
  return { staticMeshes, receivers, maxTriangles: 1200000, maxDistance: 165 }
}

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
    const buildings = kit.finish()
    scene.add(buildings)
    el.traffic = traffic(ctx, scene, m)
    ctx.camera.position.set(16.7, 9.48, 43)
    ctx.camera.lookAt(-1.88, 6.37, 0)
    const { width, height } = shot
    const pass = { id: 'avenue', kind: 'scene', scene }
    if (shot.mode === 'hybrid') pass.rayReflections = avenueReflections(scene, buildings, m)
    scene.traverse((mesh) => {
      if (!mesh.isMesh) return
      mesh.castShadow = !mesh.material.transmission && !mesh.material.transparent
      mesh.receiveShadow = true
    })
    el.graph = ctx.scene3d.renderGraph({
      width,
      height,
      maxBytes: 512 * 1024 * 1024,
      output: 'avenue',
      passes: [pass],
      highlights: { threshold: 1.4, shoulder: 2.6, scatter: 0.063, radius: 2.5 },
      filter: {
        fragment: `
       vec4 fgFilter(vec2 uv,vec4 rgba,vec3 ray,float distanceToSurface){
          // 用同一亮度增益压低暗部，保留玻璃倒影和发光体的色相。
          float light=dot(rgba.rgb,vec3(.2126,.7152,.0722))/max(rgba.a,1e-6);
          vec3 surface=rgba.rgb*mix(.754,1.104,smoothstep(.015,.38,light));
          // 首表面之前的低空浮尘随高度衰减。天空没有首表面，沿用全景图自身的空气色。
          float path=max(0.,distanceToSurface-55.);
          float rise=ray.y*path/48.;
          float column=abs(rise)<.001?1.-.5*rise:(1.-exp(-rise))/rise;
          float haze=1.-exp(-path*.00089*column*exp(-ray.y*55./48.));
          vec3 air=mix(vec3(.69,.53,.5),vec3(.65,.64,.77),smoothstep(.0,.16,ray.y));
          return vec4(mix(surface,air*rgba.a,haze),rgba.a);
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
