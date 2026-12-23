import { rngStream } from '@framegantry/det'
import type { ThreeInstanceConfig } from './three.ts'

// 从这一趟实际写入的深度恢复视空间位置。在深度跳变处取较近的一侧差分，
// 避免用前后两层的位置拼出一个与真实平面无关的法向。
const resolveFragment = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSource, uHistory, uDepth;
uniform mat4 uInverse;
uniform vec2 uTexel;
uniform float uMix, uSpin, uRadius, uAmount;
#ifdef FG_SAMPLE_LENS
uniform vec4 uLens;
#endif
vec3 positionAt(vec2 uv, float z) {
  vec4 h = uInverse * vec4(vec3(uv,z)*2.0-1.0,1.0);
  return h.xyz/h.w;
}
vec3 tangentAt(vec3 p, vec2 stepUV) {
  vec2 hi = vUv+stepUV, lo = vUv-stepUV;
  // 越界的夹边深度并不属于画幅外的位置。无邻居时不能重建法线。
  float forward = all(lessThan(hi,vec2(1.0))) ? texture2D(uDepth,hi).r : 1.0;
  float back = all(greaterThanEqual(lo,vec2(0.0))) ? texture2D(uDepth,lo).r : 1.0;
  vec3 a = forward<1.0 ? positionAt(hi,forward)-p : vec3(0.0);
  vec3 b = back<1.0 ? p-positionAt(lo,back) : vec3(0.0);
  if (dot(a,a)==0.0) return b;
  if (dot(b,b)==0.0) return a;
  return abs(a.z)<abs(b.z)?a:b;
}
float occlusion(){
  float center = texture2D(uDepth,vUv).r;
  if(center>=1.0) return 0.0;
  vec3 p = positionAt(vUv,center);
  vec3 dx = tangentAt(p,vec2(uTexel.x,0.0));
  vec3 dy = tangentAt(p,vec2(0.0,uTexel.y));
  vec3 n = cross(dx,dy);
  if(!(dot(n,n)>0.0)) return 0.0;
  n = normalize(n);
  vec2 reach = uTexel * uRadius / max(vec2(abs(dx.x),abs(dy.y)),vec2(1.e-8));
  float total=0.0;
  for(int i=0;i<16;i++){
    float angle=uSpin+float(i)*2.39996323;
    vec2 uv = vUv + vec2(cos(angle),sin(angle))*reach*((float(i)+0.5)/16.0);
    if(any(lessThan(uv,vec2(0.0)))||any(greaterThanEqual(uv,vec2(1.0)))) continue;
    uv=(floor(uv/uTexel)+0.5)*uTexel;
    float depth = texture2D(uDepth,uv).r;
    if(depth>=1.0) continue;
    vec3 delta=positionAt(uv,depth)-p;
    float r=length(delta);
    if(r>0.0 && r<uRadius) total+=max(0.0,dot(n,delta)/r-0.02)*(1.0-r/uRadius);
  }
  return total/16.0;
}
void main() {
  vec4 sampleColor=texture2D(uSource,vUv);
  if(uRadius>0.0 && sampleColor.a>0.0) sampleColor.rgb*=1.0-uAmount*occlusion();
  #ifdef FG_SAMPLE_LENS
  // 只借本次子视图的深度和逆投影。在预乘空间同时模糊颜色与覆盖率。
  if(uLens.z>0.0){
    float dist=-positionAt(vUv,texture2D(uDepth,vUv).r).z;
    float coc=min(max(max(uLens.x-dist,dist-uLens.y),0.0)*uLens.z,uLens.w);
    if(coc>0.0){
      vec4 sum=vec4(0.);
      for(int i=0;i<8;i++){
        float angle=float(i)*0.7853981634;
        sum+=texture2D(uSource,vUv+vec2(cos(angle),sin(angle))*uTexel*coc*4.);
      }
      sampleColor=mix(sampleColor,sum*.125,clamp(coc,0.,1.));
    }
  }
  #endif
  gl_FragColor = mix(texture2D(uHistory,vUv),sampleColor,uMix);
}
`

const filterFragment = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel, uAxis;
uniform float uSigma;
uniform int uBlock, uRadius;
void main() {
  vec4 sum=vec4(0.0);
  float weights=0.0;
  if(uBlock>0){
    ivec2 first=ivec2(gl_FragCoord.xy)*uBlock;
    for(int y=0;y<uBlock;y++) for(int x=0;x<uBlock;x++){
      vec2 uv=(vec2(first+ivec2(x,y))+0.5)*uTexel;
      if(any(greaterThanEqual(uv,vec2(1.0)))) continue;
      sum+=texture2D(uSource,uv);
      weights+=1.0;
    }
  }else{
    for(int i=-uRadius;i<=uRadius;i++){
      float r=float(i)/uSigma;
      float weight=exp(-0.5*r*r);
      sum+=texture2D(uSource,vUv+uAxis*float(i))*weight;
      weights+=weight;
    }
  }
  gl_FragColor=sum/weights;
}
`

export const glassFragment = /* glsl */ `
uniform sampler2D uGlass;
uniform vec4 uGlassBounds;
uniform vec2 uGlassScale, uGlassOffset;
vec4 sceneAt(vec2 uv){
  vec2 p = vec2(uv.x,1.0-uv.y);
  if (all(greaterThanEqual(p,uGlassBounds.xy)) && all(lessThan(p,uGlassBounds.zw)))
    return texture2D(uGlass,(uv+uGlassOffset)*uGlassScale);
  return texture2D(uScene,uv);
}
`

type Target = { texture: unknown; depthTexture?: unknown; width: number; height: number; dispose(): void }
type Uniforms = Record<string, { value: any }>

// 太阳圆盘按等面积环交错取样，半周的每个样本都有反向伙伴。
// 独立打乱提交顺序，避免把光照方向锁在投影扰动的旋转副本上。
function sunDisk(count: number) {
  const pairs = Math.floor(count / 2)
  const rings = Math.floor(Math.sqrt(pairs))
  const points = Array.from({ length: count }, (_, i) => {
    const sector = i % pairs
    const angle = ((sector + (pairs % 2 ? 0.25 : 0.5)) * Math.PI) / pairs
    const radius = Math.sqrt(((sector % rings) + 0.5) / rings)
    const r = i < pairs ? radius : i < pairs * 2 ? -radius : 0
    return { x: r * Math.cos(angle), y: r * Math.sin(angle) }
  })
  const random = rngStream(count, 'sun')
  for (let i = count - 1; i > 0; i--) {
    const j = random.int(0, i)
    const swap = points[i]!
    points[i] = points[j]!
    points[j] = swap
  }
  return points
}

// 只在同一挂载的场景目标绘制期间运行。临时图永不传给组件，也不把帧号当作缓存键。
export function createSceneSampler(
  cfg: ThreeInstanceConfig,
  gpu: {
    T: any
    scene: unknown
    select: (target: Target, label: string) => void
    draw: (scene: unknown) => void
    pass: (uniforms: Uniforms, fragment: string) => unknown
    composite: Uniforms
    lens?: { near: number; far: number; cocScale: number; limit: number }
  }
) {
  const {
    width,
    height,
    post: { sampling, occlusionRadius, glass }
  } = cfg
  const { T, composite, lens } = gpu
  const fail = (reason: string): never => {
    throw new Error('E_SCENE_SAMPLING: ' + cfg.instancePath + ' ' + reason)
  }
  const size = glass?.downsample ?? 1
  const reducedW = Math.ceil(width / size),
    reducedH = Math.ceil(height / size)
  const area = glass
    ? [glass.x / width, glass.y / height, (glass.x + glass.width) / width, (glass.y + glass.height) / height]
    : []
  if (glass)
    Object.assign(composite, {
      uGlass: { value: null },
      uGlassBounds: { value: area },
      uGlassScale: { value: [width / (reducedW * size), height / (reducedH * size)] },
      uGlassOffset: { value: [glass.dx / width, -glass.dy / height] }
    })
  const buffers = new Map<string, Target>()
  function target(name: string, w: number, h: number): Target {
    let out = buffers.get(name)
    if (!out) {
      const fresh: Target = new T.WebGLRenderTarget(w, h, {
        type: T.HalfFloatType,
        depthBuffer: false,
        stencilBuffer: false
      })
      buffers.set(name, fresh)
      out = fresh
    }
    gpu.select(out, name)
    return out
  }
  const count = sampling?.count ?? 1
  const sun = sampling?.sun ? sunDisk(count) : undefined
  const radius = Math.ceil((glass?.radius ?? 0) / size)
  const bindings = {
    uSource: { value: null },
    uTexel: { value: [1 / width, 1 / height] },
    uHistory: { value: null },
    uDepth: { value: null },
    uInverse: { value: null },
    uMix: { value: 1 },
    uSpin: { value: 0 },
    uRadius: { value: lens ? 0 : (occlusionRadius ?? 0) },
    uLens: { value: [0, 0, 0, 0] },
    uAmount: { value: cfg.post.occlusion ?? 0 }
  } as Uniforms
  const filter = {
    uSource: { value: null },
    uTexel: { value: [1 / width, 1 / height] },
    uAxis: { value: [0, 0] },
    uRadius: { value: radius },
    uSigma: { value: Math.max(0.5, radius / 3) },
    uBlock: { value: size }
  } as Uniforms
  const occlude =
    lens && occlusionRadius
      ? gpu.pass(
          { ...bindings, uMix: { value: 1 }, uRadius: { value: occlusionRadius }, uHistory: bindings.uSource! },
          resolveFragment
        )
      : undefined
  const resolve =
    sampling || occlusionRadius
      ? gpu.pass(bindings, (lens ? '#define FG_SAMPLE_LENS\n' : '') + resolveFragment)
      : undefined
  const blur = glass ? gpu.pass(filter, filterFragment) : undefined
  function dispose() {
    bindings.uSource!.value = bindings.uHistory!.value = bindings.uDepth!.value = bindings.uInverse!.value = null
    filter.uSource!.value = null
    if (glass) composite.uGlass!.value = null
    for (const b of buffers.values()) b.dispose()
    buffers.clear()
  }
  function reduce(input: Target) {
    filter.uSource!.value = input.texture
    filter.uBlock!.value = size
    const a = target('downsample', reducedW, reducedH)
    gpu.draw(blur)
    if (radius > 0) {
      filter.uBlock!.value = 0
      filter.uAxis!.value = [1 / reducedW, 0]
      filter.uSource!.value = a.texture
      const b = target('horizontal', reducedW, reducedH)
      gpu.draw(blur)
      filter.uAxis!.value = [0, 1 / reducedH]
      filter.uSource!.value = b.texture
      gpu.select(a, 'vertical')
      gpu.draw(blur)
    }
    composite.uGlass!.value = a.texture
  }

  return {
    dispose,
    render(input: Target, main: any, key: any, paint: (camera: any) => void) {
      if (input.width !== width || input.height !== height || !input.texture) fail('missing full-size source')
      if ((occlusionRadius || lens) && !input.depthTexture) fail('missing sample depth')
      if (
        (occlusionRadius || lens) &&
        (!main.projectionMatrixInverse?.elements.every(Number.isFinite) ||
          main.projectionMatrixInverse.determinant() === 0 ||
          main.reversedDepth)
      )
        fail('invalid depth projection')
      if (
        sampling?.sun &&
        (!key?.visible ||
          key.parent !== gpu.scene ||
          !key.parent.visible ||
          !main.layers.test(key.layers) ||
          (key.target.parent && key.target.parent !== gpu.scene))
      )
        fail('requires a visible key light and target in scene coordinates')
      const origin = sampling?.sun ? key.position.clone() : null
      const axis = origin?.clone().sub(key.target.position)
      const length = axis?.length()
      const right = axis
        ?.clone()
        .set(Math.abs(axis.y) < 0.9 * length ? 0 : 1, Math.abs(axis.y) < 0.9 * length ? 1 : 0, 0)
        .cross(axis)
        .normalize()
      const up = axis?.clone().normalize().cross(right)
      let result: Target = input
      try {
        for (let i = 0; i < count; i++) {
          // 成对、中心对称的圆盘样本。单独开关某个维度不改变另两个维度的序列。
          const pair = Math.floor(i / 2)
          const radial =
            i === count - 1 && count % 2 === 1
              ? 0
              : Math.sqrt((pair + 0.5) / Math.floor(count / 2)) * (i % 2 === 0 ? 1 : -1)
          const angle = pair * 2.39996323 + Math.PI / 4
          let view = main
          if (sampling?.pixel) {
            view = main.clone(false)
            const m = view.projectionMatrix.elements
            for (let k = 0; k < 16; k += 4) {
              m[k] += (m[k + 3] * 2 * sampling.pixel * radial * Math.cos(angle)) / width
              m[k + 1] += (m[k + 3] * 2 * sampling.pixel * radial * Math.sin(angle)) / height
            }
            view.projectionMatrixInverse.copy(view.projectionMatrix).invert()
          }
          if (sun) {
            const delta = length * Math.tan((sampling!.sun * Math.PI) / 180)
            key.position
              .copy(origin)
              .addScaledVector(right, delta * sun[i]!.x)
              .addScaledVector(up, delta * sun[i]!.y)
          }
          gpu.select(input, 'main')
          paint(view)
          if (resolve) {
            bindings.uSource!.value = input.texture
            bindings.uHistory!.value = result.texture
            bindings.uDepth!.value = input.depthTexture ?? input.texture
            bindings.uInverse!.value = view.projectionMatrixInverse
            bindings.uMix!.value = 1 / (i + 1)
            bindings.uSpin!.value = ((((sampling?.occlusion ?? 0) * Math.PI) / 180) * (i + 0.5)) / count
            if (lens) {
              bindings.uLens!.value = [lens.near, lens.far, lens.cocScale, lens.limit]
              if (occlude) {
                const shaded = target('occluded', width, height)
                gpu.draw(occlude)
                bindings.uSource!.value = shaded.texture
              }
            }
            result = target('integrate-' + (i % 2), width, height)
            gpu.draw(resolve)
          }
        }
        if (blur) reduce(result)
        return result.texture
      } catch (e) {
        dispose()
        throw e
      } finally {
        if (origin) {
          key.position.copy(origin)
          key.updateMatrixWorld(true)
        }
      }
    }
  }
}
