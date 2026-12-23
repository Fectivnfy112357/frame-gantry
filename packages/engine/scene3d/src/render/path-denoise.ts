import { cameraDepth } from '../camera/depth.ts'
import type { PathTrace } from './graph-plan.ts'

// 亮度离群点越亮，普通双边核越难为它找到邻居。先用针孔首表面约束支持域，
// 只处理附近至少六点都明显更暗的孤立像素。轮廓、成片高光和背景保持原样。
const rejectFireflies = /* glsl */ `
uniform sampler2D radiance, firstDepth;
uniform vec2 clip;
uniform float ratio;
${cameraDepth.glsl}
float peak(vec3 c){return max(c.r,max(c.g,c.b));}
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);
 ivec2 bounds=textureSize(firstDepth,0);
 vec4 center=texelFetch(radiance,p,0);
 float depth=texelFetch(firstDepth,p,0).r;
 gl_FragColor=center;
 if(depth>=1.)return;
 float z=fgDistance(depth,clip,false);
 vec3 sum=vec3(0.);
 float count=0.,limit=.0;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
   if(x==0&&y==0)continue;
   ivec2 q=p+ivec2(x,y);
   if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,bounds)))continue;
   float d=texelFetch(firstDepth,q,0).r;
   if(d>=1.||abs(fgDistance(d,clip,false)-z)>.05*z)continue;
   vec3 color=texelFetch(radiance,q,0).rgb;
   sum+=color;
   limit=max(limit,peak(color));
   count+=1.;
 }
 if(count>=6.&&peak(center.rgb)>max(.01,limit*ratio))gl_FragColor.rgb=sum/count;
}
`

export function pathDenoiser(T: any, filter: PathTrace['denoise'], input: any) {
  if (!filter) return
  // 线性空间的阈值。较小的默认核限制低样本下纹理细节的损失。
  const { threshold, outlierRatio } = filter === true ? { threshold: 0.2, outlierRatio: 3 } : filter
  const target = new T.WebGLRenderTarget(input.width, input.height, { type: T.HalfFloatType, depthBuffer: false })
  const uniforms = {
    radiance: { value: input.texture },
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
  return {
    target,
    reject,
    material: new T.DenoiseMaterial({ map: target.texture, sigma: 2, threshold }),
    prepare(camera: any, depth: any) {
      uniforms.clip.value.set(camera.near, camera.far)
      uniforms.firstDepth.value = depth
    }
  }
}
