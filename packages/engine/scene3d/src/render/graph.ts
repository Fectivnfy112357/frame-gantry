import { appearance } from '../materials/appearance.ts'
import { cameraDepth, cameraPlanes } from '../camera/depth.ts'
import { graphPlan, invalid, type GraphSpec } from './graph-plan.ts'
import { rayReflections } from './ray-reflections.ts'
import { pathIntegrator } from './path-integrator.ts'

type Owner = (resource: { dispose(): void }) => void
type Image = { color: any; depth: any; viewProjection: any }
const vertexShader = `
varying vec2 coord;
void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}
`
const fragment = `
varying vec2 coord;
#ifndef FG_FILTER
uniform sampler2D frontColor, frontDepth;
#endif
uniform sampler2D backColor, backDepth;
#ifdef FG_HIGHLIGHTS
uniform vec3 fgHighlights;
uniform vec2 fgHalo;
float fgPeak(vec3 c){return max(max(c.r,c.g),c.b);}
vec4 fgExcess(vec4 color){
  float peak=fgPeak(color.rgb);
  return vec4(color.rgb*max(0.,1.-color.a*fgHighlights.x/max(peak,1e-8)),color.a);
}
vec4 fgResponse(vec4 color){
  if(color.a<=0.)return color;
  if(fgHighlights.z>0.){
    // 在未映射的线性颜色上扩散阈值以上的能量，均匀亮面不增亮。
    vec4 spread=vec4(0.);
    for(int i=0;i<8;i++){
      float angle=float(i)*.7853981634;
      vec2 offset=fgHalo*vec2(cos(angle),sin(angle));
      spread+=fgExcess(texture2D(frontColor,coord+offset*.45))*.09;
      spread+=fgExcess(texture2D(frontColor,coord+offset))*.035;
    }
    if(spread.a>0.)color.rgb+=(spread.rgb*(color.a/spread.a)-fgExcess(color).rgb)*fgHighlights.z;
  }
  // 在阈值处斜率为一，亮部仍保留 HDR。三个通道共同缩放，保持原色比。
  float peak=fgPeak(color.rgb)/color.a;
  if(peak>fgHighlights.x){
    float delta=peak-fgHighlights.x;
    float width=fgHighlights.y;
    // 避免过宽肩部下 1+u 舍入成 1，或极窄肩部下直接相除溢出。
    float value;
    if(delta>width){
      value=width*(log(delta)-log(width)+log(1.+width/delta));
    }else{
      float u=delta/width;
      value=u<.001?delta*(1.-.5*u):width*log(1.+u);
    }
    color.rgb*=(fgHighlights.x+value)/peak;
  }
  return color;
}
#endif
void main(){
 vec4 a=texture2D(frontColor,coord);
 float z=texture2D(frontDepth,coord).r;
 #ifdef LAYERS
 vec4 b=texture2D(backColor,coord);
 float d=texture2D(backDepth,coord).r;
 #ifdef NEAREST
 if(a.a<=0. || (b.a>0. && z>d)){
   a=b;
   z=d;
 }
 #else
 a=a+b*(1.-a.a);
 z=d;
 #endif
 #endif
 #ifdef FG_HIGHLIGHTS
 a=fgResponse(a);
 #endif
 #ifdef FG_FILTER
 vec3 v=(fgInverse*vec4(coord*2.-1.,-1.,1.)).xyz;
 vec3 ray=isOrthographic?vec3(0.,0.,-1.):normalize(v);
 float distanceZ=fgDistance(z,fgPlanes,isOrthographic);
 a=fgFilter(coord,a,ray*mat3(viewMatrix),z>=1.?0.:distanceZ/-ray.z);
 #endif
 gl_FragColor=a;
 gl_FragDepth=z;
 #ifndef LAYERS
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 #endif
}
`

// 图内只借用源场景。嵌套渲染时切回原目标即可恢复该目标的视区与裁剪。
export function mountedGraph(T: any, readScene?: () => unknown, retain?: Owner, checkPathTracing?: () => void) {
  return (spec: GraphSpec) => {
    const root: any = readScene?.()
    if (!root?.isScene || !retain) invalid('no active scene')
    const { order, bytes } = graphPlan(spec)
    if (order.some(({ pass }) => pass.kind === 'pathTrace' || (pass.kind === 'scene' && pass.rayReflections)))
      checkPathTracing?.()
    const filter = spec.filter === undefined ? undefined : appearance(spec.filter, 'fgFilter', invalid)
    if (
      filter &&
      spec.highlights &&
      /\b(?:fgHighlights|fgHalo|fgPeak|fgExcess|fgResponse|FG_HIGHLIGHTS)\b/.test(filter.fragment)
    )
      invalid('reserved highlight binding in filter')
    function sourceCheck(scene: any) {
      if (!(scene instanceof T.Scene) || scene === root || (scene.parent && (scene.parent !== root || scene.visible)))
        invalid('source must be detached or a hidden child of this scene')
    }
    for (const { pass } of order) if (pass.kind !== 'composite') sourceCheck(pass.scene)
    const resources: any[] = []
    const own = (value: any) => {
      resources.push(value)
      return value
    }
    const images = new Map<string, Image>()
    const lease = new T.EventDispatcher()
    let closed = false,
      busy = false,
      screen: any
    function dispose() {
      if (closed) return
      if (busy) invalid('cannot release a drawing graph')
      closed = true
      screen?.removeFromParent()
      for (const item of resources.reverse()) item.dispose()
      resources.length = 0
      images.clear()
      lease.dispatchEvent({ type: 'dispose' })
    }
    const geometry = own(new T.PlaneGeometry(2, 2))
    const planes = new T.Vector2(),
      inverse = new T.Matrix4()
    function quad(front: Image, back?: Image, nearest = false) {
      const effect = back ? undefined : filter
      const optics = back ? undefined : spec.highlights
      const material = own(
        new T.ShaderMaterial({
          vertexShader,
          fragmentShader: effect
            ? '#define FG_FILTER\n' +
              'uniform mat4 fgInverse;uniform vec2 fgPlanes;uniform sampler2D frontColor, frontDepth;\n' +
              cameraDepth.glsl +
              effect.fragment +
              '\n' +
              fragment
            : fragment,
          defines: {
            ...(back ? { LAYERS: 1 } : {}),
            ...(nearest ? { NEAREST: 1 } : {}),
            ...(optics ? { FG_HIGHLIGHTS: 1 } : {})
          },
          uniforms: {
            ...(optics
              ? {
                  fgHighlights: { value: [optics.threshold, optics.shoulder, optics.scatter] },
                  fgHalo: { value: [optics.radius / spec.width, optics.radius / spec.height] }
                }
              : {}),
            ...(effect ? { ...effect.uniforms, fgPlanes: { value: planes }, fgInverse: { value: inverse } } : {}),
            frontColor: { value: front.color },
            frontDepth: { value: front.depth },
            backColor: { value: back?.color },
            backDepth: { value: back?.depth }
          },
          blending: T.NoBlending,
          depthTest: true,
          depthWrite: true,
          toneMapped: !back
        })
      )
      const mesh = new T.Mesh(geometry, material)
      mesh.frustumCulled = false
      return mesh
    }
    try {
      const draws = order.map(({ pass, width, height }) => {
        const trace = pass.kind === 'pathTrace' ? own(pathIntegrator(T, pass, width, height)) : undefined
        const reflections =
          pass.kind === 'scene' && pass.rayReflections
            ? own(rayReflections(T, pass.scene, pass.rayReflections))
            : undefined
        const depth = new T.DepthTexture(width, height, T.UnsignedIntType)
        depth.minFilter = depth.magFilter = T.NearestFilter
        const target = own(
          new T.WebGLRenderTarget(width, height, {
            type: T.HalfFloatType,
            depthTexture: depth,
            depthBuffer: true,
            generateMipmaps: false
          })
        )
        const image = { color: target.texture, depth: target.depthTexture, viewProjection: new T.Matrix4() }
        images.set(pass.id, image)
        const inputs: Record<string, any> = Object.create(null)
        if (pass.kind === 'scene')
          for (const [name, source] of Object.entries(pass.reads!))
            inputs[name] = images.get(source.pass)![source.channel]
        Object.freeze(inputs)
        const scene = pass.kind === 'composite' ? new T.Scene() : pass.scene
        if (pass.kind === 'composite')
          scene.add(quad(images.get(pass.front)!, images.get(pass.back)!, pass.mode === 'depth'))
        const shadow =
          pass.kind === 'shadow' ? (pass.material ?? own(new T.MeshDepthMaterial({ side: T.DoubleSide }))) : null
        return (renderer: any, view: any) => {
          if (pass.kind !== 'composite') sourceCheck(scene)
          const camera = pass.kind === 'shadow' ? pass.camera : view
          if (pass.kind === 'shadow') {
            cameraPlanes(camera)
            camera.updateWorldMatrix(true, false)
          }
          image.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
          if (pass.kind === 'scene' && pass.prepare) {
            const result: unknown = pass.prepare({ camera, inputs })
            if (result && typeof (result as any).then === 'function') invalid('reader must be synchronous')
          }
          const visible = scene.visible,
            override = scene.overrideMaterial
          try {
            scene.visible = true
            if (shadow) scene.overrideMaterial = shadow
            if (trace) trace.draw(renderer, camera, target)
            else {
              renderer.setRenderTarget(target)
              renderer.clear()
              renderer.render(scene, camera)
              reflections?.draw(renderer, camera)
            }
          } finally {
            scene.overrideMaterial = override
            scene.visible = visible
          }
        }
      })
      screen = quad(images.get(spec.output)!)
      screen.onBeforeRender = (renderer: any, scene: any, camera: any) => {
        if (busy || closed || readScene!() !== root || scene !== root || screen.parent !== root)
          invalid('recursive or inactive graph')
        cameraPlanes(camera)
        if (filter) {
          inverse.copy(camera.projectionMatrixInverse)
          planes.set(camera.near, camera.far)
        }
        if (renderer.capabilities.logarithmicDepthBuffer || renderer.capabilities.reversedDepthBuffer)
          invalid('unsupported depth convention')
        if (order.some((n) => Math.max(n.width, n.height) > renderer.capabilities.maxTextureSize))
          invalid('target exceeds texture size')
        const target = renderer.getRenderTarget(),
          face = renderer.getActiveCubeFace(),
          level = renderer.getActiveMipmapLevel()
        const clear = renderer.getClearColor(new T.Color()),
          alpha = renderer.getClearAlpha(),
          auto = renderer.autoClear
        busy = true
        try {
          renderer.autoClear = false
          renderer.setClearColor(0, 0)
          for (const draw of draws) draw(renderer, camera)
        } finally {
          busy = false
          renderer.autoClear = auto
          renderer.setClearColor(clear, alpha)
          renderer.setRenderTarget(target, face, level)
        }
      }
      retain(Object.assign(lease, { dispose }))
      root.add(screen)
      return Object.freeze({ bytes, order: Object.freeze(order.map((n) => n.pass.id)), dispose })
    } catch (error) {
      dispose()
      throw error
    }
  }
}
