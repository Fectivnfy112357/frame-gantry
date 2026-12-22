uniform sampler3D grain;
uniform sampler2D scene;
uniform sampler2D air;
uniform sampler2D composite;
uniform vec3 eye,fw,rt,up;
uniform float clockSec,lens,tm,heave,blow,veil,age;
uniform vec2 res,offsetPx;
const float aspect=.5625;
const vec3 moon=vec3(.414,.342,-.843);
const vec3 amber=vec3(1.,.302,.063);
float sat(float a){return clamp(a,0.,1.);}
float sq(float x){return x*x;}
float hash(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float fieldNoise(vec3 p){return textureLod(grain,p/128.,0.).r;}
float fb(vec3 p){
 float k=fieldNoise(p);p=p*2.11+3.91;k+=.51*fieldNoise(p);p=p*2.13+1.7;k+=.26*fieldNoise(p);p=p*2.15+3.2;k+=.14*fieldNoise(p);return k*.524;
}
float detail(vec3 p){return fb(p)*.93+.07*fb(p*16.4);}
vec3 ray(vec2 uv){uv-=offsetPx/res;return normalize(fw+((uv.x*2.-1.)*rt*aspect+(uv.y*2.-1.)*up)*lens);}
vec2 project(vec3 p){vec3 d=p-eye;return .5+.5*vec2(dot(rt,d)/aspect,dot(up,d))/(dot(fw,d)*lens);}
uniform sampler2D moonMap;
vec3 parallelView(vec3 p){
 vec3 axis=normalize(cross(moon,vec3(0.,1.,0.)));
 return vec3(dot(p,axis),dot(p,cross(axis,moon)),-dot(p,moon)) / vec3(44.,44.,110.);
}
uniform float travel;
uniform vec3 breath,drift,gust;
