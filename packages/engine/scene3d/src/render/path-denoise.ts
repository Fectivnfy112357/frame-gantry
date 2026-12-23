import { cameraDepth } from '../camera/depth.ts'
import type { PathTrace } from './graph-plan.ts'

// 亮度离群点越亮，普通双边核越难为它找到邻居。先用针孔首表面约束支持域，
// 剔除一个最亮邻点以识别相邻的两颗离群点，保留有两个邻点支持的连续亮线。
const rejectFireflies = /* glsl */ `
uniform sampler2D radiance, firstDepth, surface;
uniform vec2 clip;
uniform float ratio;
${cameraDepth.glsl}
float peak(vec3 c){return max(c.r,max(c.g,c.b));}
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);
 ivec2 bounds=textureSize(firstDepth,0);
 vec4 center=texelFetch(radiance,p,0);
 float depth=texelFetch(firstDepth,p,0).r;
 vec4 guide=texelFetch(surface,p,0);
 // 中间目标的 alpha 为双边滤波支持标志。直接看到的灯丝、窗格轮廓和背景保留原值。
 gl_FragColor=vec4(center.rgb,0.);
 if(depth>=1.||guide.a>.5)return;
 float z=fgDistance(depth,clip,false);
 vec3 sum=vec3(0.),brightest=vec3(0.);
 bool edge=false;
 int aligned=0,similar=0;
 bool line=false;
 float value=peak(center.rgb);
 float count=0.,limit=.0;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
   if(x==0&&y==0)continue;
   ivec2 q=p+ivec2(x,y);
   if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,bounds)))continue;
   float d=texelFetch(firstDepth,q,0).r;
   vec4 neighbor=texelFetch(surface,q,0);
   if(d>=1.||abs(fgDistance(d,clip,false)-z)>.05*z||neighbor.a>.5||peak(abs(neighbor.rgb-guide.rgb))>.08){
     edge=true;
     continue;
   }
   vec3 color=texelFetch(radiance,q,0).rgb;
   // 细线两侧同方向延伸，双点只在一侧得到支持。避免双边核把真实细线摊薄。
   if(abs(peak(color)-value)<=.3*max(value,.005)){
     int index=(y+1)*3+x+1;
     if((aligned&(1<<(8-index)))!=0)line=true;
     aligned|=1<<index;
     similar++;
   }
   if(peak(color)>peak(brightest)){
     sum+=brightest;
     limit=peak(brightest);
     brightest=color;
   }else{
     sum+=color;
     limit=max(limit,peak(color));
   }
   count+=1.;
 }
 if(count>=6.&&line&&similar<=3)return;
 if(count>=6.&&value>max(.01,limit*ratio))gl_FragColor.rgb=sum/(count-1.);
 gl_FragColor.a=edge?0.:1.;
}
`

export function pathDenoiser(T: any, filter: PathTrace['denoise'], input: any) {
  if (!filter) return
  // 线性空间的阈值。较小的默认核限制低样本下纹理细节的损失。
  const { threshold, outlierRatio } = filter === true ? { threshold: 0.2, outlierRatio: 3 } : filter
  const target = new T.WebGLRenderTarget(input.width, input.height, { type: T.HalfFloatType, depthBuffer: false })
  const uniforms = {
    radiance: { value: input.texture },
    surface: { value: null },
    firstDepth: { value: null },
    clip: { value: new T.Vector2() },
    ratio: { value: outlierRatio }
  }
  const reject = new T.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: T.NoBlending,
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: rejectFireflies
  })
  const guide = new T.ShaderMaterial({
    side: T.DoubleSide,
    vertexShader:
      'attribute vec4 fgSurface;varying vec4 marker; void main(){marker=fgSurface;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec4 marker;void main(){gl_FragColor=marker;}'
  })
  // DenoiseMaterial 对内部覆盖率预乘。原始路径积分已读完，用同一张浮点目标存放滤波结果。
  const restore = new T.ShaderMaterial({
    uniforms: { uncut: { value: target.texture }, clean: { value: input.texture } },
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `
      uniform sampler2D uncut,clean;
      void main(){
        ivec2 p=ivec2(gl_FragCoord.xy);
        vec4 original=texelFetch(uncut,p,0);
        vec4 filtered=texelFetch(clean,p,0);
        gl_FragColor=vec4(original.a>.5&&filtered.a>0.?filtered.rgb/filtered.a:original.rgb,1.);
      }
    `
  })
  return {
    target,
    guide,
    restore,
    reject,
    material: new T.DenoiseMaterial({ map: target.texture, sigma: 2, threshold }),
    prepare(camera: any, output: any, geometry: any, materials: any[]) {
      uniforms.clip.value.set(camera.near, camera.far)
      uniforms.firstDepth.value = output.depthTexture
      uniforms.surface.value = output.texture
      // 材质可能在几何缓存命中时变化，按当前槽位更新首表面参考，不触碰借入的几何。
      const { materialIndex, color } = geometry.attributes
      if (!geometry.attributes.fgSurface)
        geometry.setAttribute('fgSurface', new T.BufferAttribute(new Uint8Array(materialIndex.count * 4), 4, true))
      const attribute = geometry.attributes.fgSurface
      for (let i = 0; i < materialIndex.count; i++) {
        const m = materials[materialIndex.getX(i)]
        const base = m.color
        const emission = m.emissive
        const luminous = m.emissiveIntensity > 0 && Math.max(emission.r, emission.g, emission.b) > 0
        attribute.setXYZW(
          i,
          Math.min(1, base.r * (m.vertexColors ? color.getX(i) : 1)),
          Math.min(1, base.g * (m.vertexColors ? color.getY(i) : 1)),
          Math.min(1, base.b * (m.vertexColors ? color.getZ(i) : 1)),
          Number(luminous)
        )
      }
      attribute.needsUpdate = true
    }
  }
}
