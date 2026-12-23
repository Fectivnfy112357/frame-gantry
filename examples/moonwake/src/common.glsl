uniform highp sampler3D grain, relief;
uniform vec3 origin,breath,drift,gust;
uniform float clockSec,tm,blow,veil,age;
const vec3 moon=vec3(.414,.342,-.843);
const vec3 amber=vec3(1.,.302,.063);
float sat(float a){return clamp(a,0.,1.);}
float sq(float x){return x*x;}
float hash(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float fieldNoise(vec3 p){return textureLod(grain,p/64.,0.).r;}
float fb(vec3 p){return textureLod(relief,p/16.,0.).r;}
float detail(vec3 p){return .93*fb(p)+.07*fieldNoise(p*16.4);}
