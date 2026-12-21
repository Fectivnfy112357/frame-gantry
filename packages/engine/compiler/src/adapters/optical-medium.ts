import type { createChannelLedger } from './channel-ledger.ts'
import type { Volume } from './lamp-stage.ts'
import type { ThreeInstanceConfig } from './three.ts'

type Frost = { mesh: any; material: any; radius: number }
type Input = {
  T: any
  renderer: any
  cfg: ThreeInstanceConfig
  ledger: ReturnType<typeof createChannelLedger>
  select: (target: any, key: string) => void
  pass: (uniforms: Record<string, { value: any }>, fragment: string) => any
  draw: (scene: any) => void
}
const refuse = (message: string): never => {
  throw Error('E_OPTICAL_MEDIUM: ' + message)
}
const prefix = `
varying vec2 vUv;
uniform sampler2D uMain,uDepth;
uniform mat4 uInverse;
vec3 viewAt(vec2 uv,float depth){
  vec4 p=uInverse*vec4(2.*vec3(uv,depth)-1.,1.);
  return p.xyz/p.w;
}
`
// 背景和前景都来自同一深度附件。前景像素不入滤波核，玻璃外保持原来颜色。
const frost =
  prefix +
  `
uniform sampler2D uSurface,uSurfaceDepth;
uniform float uRadius,uThickness,uEta,uGain;
uniform vec2 uTexel;
uniform vec3 uTint;
uniform mat4 uProjection;
void main(){
  vec4 main=texture2D(uMain,vUv);
  float depth=texture2D(uSurfaceDepth,vUv).r;
  float behind=texture2D(uDepth,vUv).r;
  if(depth>=behind){gl_FragColor=vec4(main.rgb,0.);return;}
  vec3 n=normalize(2.*texture2D(uSurface,vUv).xyz-1.);
  vec3 pos=viewAt(vUv,depth);
  vec3 incoming=normalize(pos);
  vec3 refracted=refract(incoming,n,uEta);
  vec4 clip=uProjection*vec4(pos+refracted*uThickness,1.);
  vec2 center=clamp(clip.xy/clip.w*.5+.5,uTexel*.5,1.-uTexel*.5);
  vec3 sum=vec3(0.);
  float weight=0.;
  for(int i=0;i<49;i++){
    vec2 delta=vec2(mod(float(i),7.)-3.,floor(float(i)/7.)-3.)/3.;
    vec2 uv=clamp(center+delta*uTexel*uRadius,uTexel*.5,1.-uTexel*.5);
    if(texture2D(uDepth,uv).r<=depth)continue;
    float w=exp(-1.5*dot(delta,delta));
    sum+=texture2D(uMain,uv).rgb*w;
    weight+=w;
  }
  gl_FragColor=vec4(mix(main.rgb,(weight>0.?sum/weight:main.rgb)*uTint,uGain),behind<1.?1.:0.);
}
`
const shaft =
  prefix +
  `
uniform highp sampler2DShadow uShadow;
uniform mat4 uShadowMatrix,uCamera;
uniform vec3 uLow,uHigh,uLight;
uniform int uSteps;
uniform float uDensity,uBias;
void main(){
  vec4 main=texture2D(uMain,vUv);
  vec3 p=viewAt(vUv,texture2D(uDepth,vUv).r);
  vec3 eye=uCamera[3].xyz;
  vec3 ray=normalize(mat3(uCamera)*p);
  vec3 denom=mix(ray,vec3(1.e-12),lessThan(abs(ray),vec3(1.e-12)));
  vec3 a=(uLow-eye)/denom,b=(uHigh-eye)/denom;
  vec3 low=min(a,b),high=max(a,b);
  float start=max(0.,max(low.x,max(low.y,low.z)));
  float stop=min(length(p),min(high.x,min(high.y,high.z)));
  if(stop<=start||uDensity==0.){gl_FragColor=main;return;}
  float stepSize=(stop-start)/float(uSteps);
  float trans=exp(-uDensity*stepSize);
  float remaining=1.,scatter=0.;
  for(int i=0;i<uSteps;i++){
    vec3 pos=eye+ray*(start+(float(i)+.5)*stepSize);
    vec4 s=uShadowMatrix*vec4(pos,1.);
    vec3 coord=s.xyz/s.w;
    coord.z+=uBias;
    float visible=0.;
    if(all(greaterThanEqual(coord,vec3(0.)))&&all(lessThanEqual(coord,vec3(1.))))
      visible=texture(uShadow,coord);
    scatter+=remaining*(1.-trans)*visible;
    remaining*=trans;
  }
  gl_FragColor=vec4(main.rgb*remaining+uLight*scatter,main.a);
}
`

/** 每挂载只允许一种介质。通道账本持有实际输出及单物体法线/深度，样本内仅读一次已完成主图。 */
export function bindMedium(input: Input, kind: 'screen' | 'shaft') {
  const { T, renderer, cfg, ledger, select, pass, draw } = input
  const { width, height, instancePath } = cfg
  const resident = width * height * (kind === 'screen' ? 24 : 12)
  const budget = cfg.effects?.limits
  if (
    !T.HalfFloatType ||
    !T.DepthTexture ||
    !budget ||
    !Number.isSafeInteger(resident) ||
    resident > budget.residentBytes ||
    !cfg.post.enabled ||
    cfg.captureAlpha ||
    cfg.camera.orthographicHeight !== undefined ||
    cfg.post.glass ||
    cfg.post.sampling ||
    cfg.post.occlusion ||
    cfg.post.occlusionRadius ||
    cfg.post.dof?.aperture ||
    cfg.effects!.views.some((v) => v.focus) ||
    cfg.effects!.cuts.length
  )
    return refuse('missing depth, budget or incompatible view')
  const id = instancePath + '/medium'
  const reader = instancePath + '/medium-read'
  const uniformNames = [
    'uMain',
    'uDepth',
    'uInverse',
    ...(kind === 'screen'
      ? ['uSurface', 'uSurfaceDepth', 'uTint', 'uTexel', 'uRadius', 'uThickness', 'uGain', 'uEta', 'uProjection']
      : ['uCamera', 'uShadow', 'uShadowMatrix', 'uLow', 'uHigh', 'uDensity', 'uLight', 'uSteps', 'uBias'])
  ]
  const uniforms = Object.fromEntries(uniformNames.map((k) => [k, { value: null as unknown }]))
  const shader = pass(uniforms, kind === 'screen' ? frost : shaft)
  function set(values: Record<string, unknown>) {
    for (const [key, value] of Object.entries(values)) uniforms[key]!.value = value
  }
  ledger.register(id, {
    channels: ['post.target'],
    order: 'before-main',
    create() {
      const output = new T.WebGLRenderTarget(width, height, { type: T.HalfFloatType, depthBuffer: false })
      let mask: any, normal: any
      const dispose = () => {
        normal?.dispose()
        mask?.dispose()
        output.dispose()
      }
      try {
        if (kind === 'screen') {
          mask = new T.WebGLRenderTarget(width, height, {
            type: T.HalfFloatType,
            depthTexture: new T.DepthTexture(width, height)
          })
          normal = new T.MeshNormalMaterial()
        }
        return { draw() {}, value: () => ({ mask, normal, output }), dispose }
      } catch (error) {
        dispose()
        throw error
      }
    }
  })
  const lease = ledger.request({
    id,
    channel: 'post.target',
    reader,
    size: { width, height, pixelRatio: 1 },
    colorSpace: 'linear-bt709',
    order: 'before-main',
    lifetime: 'instance'
  })
  let pixels = 0
  return {
    resident,
    coverage: () => (kind === 'screen' ? pixels : undefined),
    draw(main: any, camera: any, source?: Frost, volume?: Volume) {
      if (!source && !volume) return main.texture
      if (
        !main.depthTexture ||
        main.samples ||
        !camera.isPerspectiveCamera ||
        main.width !== width ||
        main.height !== height
      )
        return refuse('incompatible main depth')
      const { mask, normal, output } = lease.read() as any
      if (output.texture === main.texture || output === main || mask === main || !!source === !!volume)
        return refuse('feedback or mixed media')
      set({ uMain: main.texture, uDepth: main.depthTexture, uInverse: camera.projectionMatrixInverse })
      if (source) {
        const { mesh, material, radius } = source
        for (let p = mesh; p; p = p.parent) if (!p.visible) return refuse('hidden screen owner')
        mesh.updateWorldMatrix(true, false)
        if (
          !material.visible ||
          mesh.material !== material ||
          !mesh.geometry.attributes.normal ||
          mesh.geometry.drawRange.count < 3 ||
          !mesh.layers.test(camera.layers) ||
          !mesh.visible ||
          mesh.isSkinnedMesh ||
          mesh.isInstancedMesh ||
          mesh.morphTargetInfluences?.length ||
          !new T.Frustum()
            .setFromProjectionMatrix(
              new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
            )
            .intersectsObject(mesh)
        )
          return refuse('unavailable screen surface')
        const scene = new T.Scene()
        normal.side = material.side
        normal.normalMap = material.normalMap
        const plate = new T.Mesh(mesh.geometry, normal)
        plate.layers.mask = camera.layers.mask
        plate.matrixAutoUpdate = false
        plate.matrix.copy(mesh.matrixWorld)
        plate.matrixWorldNeedsUpdate = true
        scene.add(plate)
        select(mask, 'glass-normal-depth')
        renderer.render(scene, camera)
        set({
          uSurface: mask.texture,
          uSurfaceDepth: mask.depthTexture,
          uTexel: [1 / width, 1 / height],
          uRadius: radius,
          uProjection: camera.projectionMatrix,
          uTint: material.color,
          uThickness: material.thickness,
          uEta: 1 / material.ior,
          uGain: material.transmission
        })
      } else if (volume) {
        const { light, cue } = volume
        const shadow = light.shadow
        if (
          !light.castShadow ||
          !shadow.camera.layers.test(camera.layers) ||
          !shadow.map?.depthTexture?.compareFunction ||
          !Number.isSafeInteger(cue.steps * width * height)
        )
          return refuse('missing light depth or invalid step cost')
        // 对正交光源，八个角同时在图内，即可证明凸包内全部射线采样点均有对应的阴影深度。
        for (let mask = 0; mask < 8; mask++) {
          const q = new T.Vector3(
            cue.bounds[mask & 1]![0],
            cue.bounds[(mask >> 1) & 1]![1],
            cue.bounds[mask >> 2]![2]
          ).applyMatrix4(shadow.matrix)
          q.z += shadow.bias
          if (!q.toArray().every((v: number) => v >= 0 && v <= 1)) return refuse('volume outside fitted shadow')
        }
        set({
          uCamera: camera.matrixWorld,
          uShadow: shadow.map.depthTexture,
          uShadowMatrix: shadow.matrix,
          uBias: shadow.bias,
          uLow: cue.bounds[0],
          uHigh: cue.bounds[1],
          uDensity: cue.density,
          uSteps: cue.steps,
          uLight: light.color.clone().multiplyScalar(light.intensity)
        })
      }
      select(output, 'medium-linear')
      draw(shader)
      if (source) {
        // 该路径仅输出不透明底图。线性目标的 A 暂存单槽的有效覆盖位，最终显示仍由合成器写入 A=1。
        // 不从包围盒推断贡献，至少一个片元须实际位于有深度后景的前方。
        const data = new Uint16Array(width * height * 4)
        renderer.readRenderTargetPixels(output, 0, 0, width, height, data)
        pixels = 0
        for (let i = 3; i < data.length; i += 4) if (data[i] === 0x3c00) pixels++
        if (!pixels) return refuse('no visible screen coverage over opaque background')
      }
      return output.texture
    },
    release() {
      ledger.release(reader)
    }
  }
}
