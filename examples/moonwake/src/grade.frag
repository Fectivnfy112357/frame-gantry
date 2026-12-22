in vec2 uv;
uniform mat4 previous;
out vec4 frag;
vec3 blur(float mip){
 vec3 c=vec3(0.);
 vec2 p=exp2(mip)*.63/res;
 for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)c+=textureLod(composite,uv+vec2(i,j)*p,mip).rgb;
 return c/9.;
}
void main(){
 vec3 c=textureLod(composite,uv,0.).rgb;
 float b=log2(res.y/960.);
 vec3 bloom=.31*blur(2.+b)+.33*blur(4.+b)+.36*blur(6.+b);
 c+=bloom*.193;
 float z=texture(scene,uv).a;
 float focus=mix(6.7,13.9,smoothstep(0.,3.9,tm));
 float coc=abs(1./max(.35,z)-1./focus)*res.y*.014*(1.-smoothstep(4.3,6.4,tm));
 if(coc>.56&&z>0.)c=mix(c,blur(max(.0,log2(coc)))+.19*bloom,smoothstep(.56,1.9,coc));
 if(z>0.&&tm<9.8){
  vec4 prev=previous*vec4(eye+z*ray(uv)-vec3(0,heave,0),1.);
  vec2 vel=(prev.xy/max(.01,prev.w)*.5+.5-uv)*.51;
  float pixels=length(vel*res);
  if(pixels>1.1&&prev.w>.05){
   vel*=min(1.,54./pixels);
   vec3 smear=vec3(0.);
   for(int i=0;i<15;i++)smear+=textureLod(composite,uv+vel*(float(i)-7.)/14.,clamp(log2(pixels/16.),0.,1.3)).rgb;
   c=mix(c,smear/15.+.193*bloom,smoothstep(1.1,4.,pixels)*.92);
  }
 }
 // 保持线性光。曝光、渐晕、颗粒、色调映射及 sRGB 传递由引擎完成。
 c=max(vec3(0.),c-vec3(.012,.017,.017));
 c=c*mix(vec3(.35),vec3(1.54),smoothstep(vec3(.0),vec3(.49),c));
 c+=vec3(.0,.065,.048)*c.r*smoothstep(.12,1.3,c.r);
 frag=vec4(c+vec3(.0009,.0016,.003),1.);
}
