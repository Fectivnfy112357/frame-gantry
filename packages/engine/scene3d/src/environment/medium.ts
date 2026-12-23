import { fieldRegistry, type NoiseField, type Point3 } from './periodic-noise.ts'
import { cameraDepth, cameraPlanes } from '../camera/depth.ts'
import { fieldInput, gpuNumber, unit, type TokenResolver } from '../materials/field-input.ts'
import { makeLayeredSurface, type LayeredSurfaceInput } from '../materials/layered-surface.ts'
import { makeWeatheredSurface, type WeatheredInput } from '../materials/weathered-surface.ts'

type VolumeInput = {
  field: NoiseField
  min: Point3
  max: Point3
  period: Point3
  velocity: Point3
  threshold: readonly [number, number]
  extinction: number
  steps: number
  shadowSteps: number
  sun: Point3
  color: string
  ambient: number
  layer?: { thickness: number; variation: number; detail: number; shadowDistance: number }
}
type FrameInput = { camera: any; depth: any; seconds: number }

const vertexShader = `
varying vec2 st;
void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}
`
const fragmentShader = `
varying vec2 st;
uniform highp sampler3D densityField;
uniform highp sampler2D opaqueDepth;
uniform mat4 toWorld, invProjection;
uniform vec3 lowBound,highBound,lightDir,period,travel,tint;
uniform vec2 edges,clipPlanes;
uniform bool ortho;
uniform float extinction,ambient;
uniform int steps, shadowSteps;
#ifdef FG_LAYER
uniform vec4 layer;
#endif

${cameraDepth.glsl}
// 远近比很大时直接逆投影深度 1 的齐次 w 可能舍入到零。先求近裁面上的射线，再解轴向距离。
vec3 unprojectPoint(float depth){
 vec4 nearPoint=invProjection*vec4(st*2.-1.,-1.,1.);
 float z=fgDistance(depth,clipPlanes,ortho);
 vec2 xy=nearPoint.xy*(ortho?1./nearPoint.w:-z/nearPoint.z);
 return (toWorld*vec4(xy,-z,1.)).xyz;
}
bool interval(vec3 p,vec3 d,inout float first,inout float last){
 for(int i=0;i<3;i++){
   if(d[i]==0.){
     if(p[i]<lowBound[i]||p[i]>highBound[i])return false;
   }else{
     float a=(lowBound[i]-p[i])/d[i],b=(highBound[i]-p[i])/d[i];
     first=max(first,min(a,b));
     last=min(last,max(a,b));
   }
 }
 return last>first;
}
float density(vec3 p){
 vec3 q=(p-travel)/period;
 float value=texture(densityField,q).r;
 #ifdef FG_LAYER
 // 高度包络与细节使用同一平流坐标，采光射线与视线共用密度。
 float y=(p.y-lowBound.y)/(highBound.y-lowBound.y);
 float height=y-.5-(value-.5)*layer.y;
 float shape=1.-abs(height)*2./layer.x;
 if(shape< -layer.z)return 0.;
 vec3 warped=q+value*.072;
 float folds=texture(densityField,warped*4.17).r-.5;
 folds+=.62*(texture(densityField,warped*10.1).r-.5);
 folds+=.34*(texture(densityField,warped*33.1).r-.5);
 value=(shape+layer.z*folds)*smoothstep(0.,.16,min(y,1.-y));
 #endif
 return smoothstep(edges.x,edges.y,value);
}
float illumination(vec3 p){
 if(shadowSteps==0||ambient==1.)return 1.;
 float start=0.,stop=length(highBound-lowBound);
 if(!interval(p,lightDir,start,stop))return 1.;
 #ifdef FG_LAYER
 stop=min(stop,layer.w);
 #endif
 float stride=stop/float(shadowSteps);
 float sum=0.;
 for(int i=0;i<shadowSteps;i++){
   sum+=density(p+lightDir*((float(i)+.5)*stride));
 }
 return mix(exp(-extinction*stride*sum),1.,ambient);
}
void main(){
 gl_FragColor=vec4(0.);
 float depth=texture2D(opaqueDepth,st).r;
 if(extinction==0.||depth<=0.)return;
 vec3 origin=unprojectPoint(0.);
 vec3 delta=unprojectPoint(depth)-origin;
 float first=0.,last=length(delta);
 if(last<=0.)return;
 vec3 ray=delta/last;
 if(!interval(origin,ray,first,last))return;
 float stride=(last-first)/float(steps);
 float trans=1.,sum=0.,offset=.5;
 #ifdef FG_LAYER
 // 分层介质按像素固定样点偏移，抑制低角度条带，跳帧时图样保持稳定。
 offset=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
 #endif
 for(int i=0;i<steps;i++){
   #ifdef FG_LAYER
   if(trans<.003)break;
   #endif
   vec3 p=origin+ray*(first+(float(i)+offset)*stride);
   float absorb=exp(-extinction*density(p)*stride);
   if(absorb<1.)sum+=trans*(1.-absorb)*illumination(p);
   trans*=absorb;
 }
 gl_FragColor=vec4(tint*sum,1.-trans);
}
`

export function createMediumKit(T: any, resolve?: TokenResolver, retain?: (resource: { dispose(): void }) => void) {
  const { noise3d, check } = fieldRegistry(T, retain)
  function own<TResource extends { dispose(): void }>(resource: TResource) {
    try {
      if (!retain) throw Error('E_NOISE_3D: missing mount')
      retain(resource)
      return resource
    } catch (error) {
      resource.dispose()
      throw error
    }
  }
  function volume(spec: VolumeInput) {
    const { fail, vector, threshold, tint } = fieldInput(T, resolve, 'E_VOLUME')
    if (!spec) fail('missing volume')
    const { field, extinction, steps, shadowSteps, ambient } = spec
    check(field)
    const min = vector(spec.min, 'min'),
      max = vector(spec.max, 'max'),
      sun = vector(spec.sun, 'sun')
    const speed = vector(spec.velocity, 'velocity')
    if (
      spec.min.some((x, i) => Math.fround(x) >= Math.fround(spec.max[i]!)) ||
      !sun.length() ||
      !gpuNumber(extinction) ||
      extinction < 0 ||
      !unit(ambient) ||
      !Number.isInteger(steps) ||
      steps < 1 ||
      steps > 256 ||
      !Number.isInteger(shadowSteps) ||
      shadowSteps < 0 ||
      shadowSteps > 32
    )
      fail('invalid bounds, light or integration options')

    const { layer } = spec
    if (
      layer !== undefined &&
      (!layer ||
        !unit(layer.thickness) ||
        Math.fround(layer.thickness) <= 0 ||
        !unit(layer.variation) ||
        !unit(layer.detail) ||
        !gpuNumber(layer.shadowDistance) ||
        Math.fround(layer.shadowDistance) <= 0)
    )
      fail('invalid density layer')
    const uniforms = {
      ...(layer
        ? { layer: { value: new T.Vector4(layer.thickness, layer.variation, layer.detail, layer.shadowDistance) } }
        : {}),
      densityField: { value: field.texture },
      opaqueDepth: { value: null as any },
      toWorld: { value: new T.Matrix4() },
      invProjection: { value: new T.Matrix4() },
      clipPlanes: { value: new T.Vector2() },
      ortho: { value: false },
      lowBound: { value: min },
      highBound: { value: max },
      lightDir: { value: sun.normalize() },
      period: { value: vector(spec.period, 'period', true) },
      travel: { value: new T.Vector3() },
      edges: { value: threshold(spec.threshold) },
      tint: { value: tint(spec.color) },
      extinction: { value: extinction },
      steps: { value: steps },
      shadowSteps: { value: shadowSteps },
      ambient: { value: ambient }
    }
    const geometry = new T.PlaneGeometry(2, 2)
    const material = new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      defines: layer ? { FG_LAYER: 1 } : {},
      uniforms,
      transparent: true,
      premultipliedAlpha: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false
    })
    const mesh = new T.Mesh(geometry, material)
    mesh.frustumCulled = false
    let disposed = false
    function clearDepth() {
      uniforms.opaqueDepth.value?.removeEventListener('dispose', clearDepth)
      uniforms.opaqueDepth.value = null
    }
    material.addEventListener('dispose', () => {
      if (disposed) return
      disposed = true
      clearDepth()
      geometry.dispose()
      mesh.removeFromParent()
    })
    function dispose() {
      if (!disposed) material.dispose()
    }
    function ready() {
      if (disposed) fail('disposed volume')
      check(field)
    }
    mesh.onBeforeRender = (renderer: any) => {
      ready()
      const depth = uniforms.opaqueDepth.value
      if (
        !depth ||
        depth.compareFunction !== null ||
        renderer.getRenderTarget()?.depthTexture === depth ||
        renderer.capabilities?.logarithmicDepthBuffer ||
        renderer.capabilities?.reversedDepthBuffer
      )
        fail('invalid or aliased depth')
    }
    function setFrame(input: FrameInput) {
      ready()
      clearDepth()
      if (!input) fail('missing view')
      const { depth, camera, seconds } = input
      if (
        !(depth instanceof T.DepthTexture) ||
        depth.compareFunction !== null ||
        depth.isArrayTexture ||
        depth.image?.depth !== 1 ||
        ![depth.image.width, depth.image.height].every((n) => Number.isInteger(n) && n > 0) ||
        !(camera instanceof T.PerspectiveCamera || camera instanceof T.OrthographicCamera) ||
        camera.isArrayCamera ||
        camera.coordinateSystem !== T.WebGLCoordinateSystem ||
        !Number.isFinite(seconds) ||
        !gpuNumber(camera.near) ||
        !gpuNumber(camera.far) ||
        Math.fround(camera.far) <= Math.fround(camera.near)
      )
        fail('invalid depth, camera or time')
      try {
        const { near, far, ortho } = cameraPlanes(camera)
        uniforms.clipPlanes.value.set(near, far)
        uniforms.ortho.value = ortho
      } catch (cause) {
        throw Error('E_VOLUME: invalid camera planes', { cause })
      }
      camera.updateWorldMatrix(true, false)
      // 使用当前投影，保留本样本相机的非对称视锥。近平面起算也适用于正交机位和盒内观察。
      uniforms.toWorld.value.copy(camera.matrixWorld)
      uniforms.invProjection.value.copy(camera.projectionMatrix).invert()
      uniforms.travel.value.copy(speed).multiplyScalar(seconds)
      if (
        !uniforms.travel.value.toArray().every(gpuNumber) ||
        [uniforms.toWorld.value, uniforms.invProjection.value].some(
          (m) => !m.determinant() || !m.elements.every(gpuNumber)
        )
      )
        fail('invalid matrix or offset')
      uniforms.opaqueDepth.value = depth
      depth.addEventListener('dispose', clearDepth)
    }
    own(material)
    return { mesh, setFrame, dispose }
  }
  function layeredSurface(input: LayeredSurfaceInput) {
    return own(makeLayeredSurface(T, resolve, input, check))
  }
  function weatheredSurface(input: WeatheredInput) {
    return own(makeWeatheredSurface(T, resolve, input, check))
  }
  return { noise3d, volume, layeredSurface, weatheredSurface }
}
