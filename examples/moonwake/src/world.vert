varying vec3 local;
varying vec4 info;
uniform float surfaceId;
uniform vec3 instanceData;
// 身体纹路锁在静止空间，檐口的小幅收缩对应第一排落雪的起始位置。
vec3 fgOffset(){
 #if defined(USE_INSTANCING_COLOR) || defined(USE_BATCHING_COLOR)
   info=vec4(surfaceId,fgInstance);
 #else
   info=vec4(surfaceId,instanceData);
 #endif
 #ifdef USE_SKINNING
   local=fgRest;
 #else
   local=fgWorld-origin;
 #endif
 vec3 p=local,n=fgNormal;
 if(surfaceId==5.&&p.y<6.1&&p.z>5.38&&abs(p.x)<5.5){
  float t=age-.17-.082*sin(p.x*2.)-.13*sin(1.1*p.x);
  return vec3(0.,-.032,-.102)*smoothstep(5.38,5.91,p.z)*smoothstep(0.,.39,t);
 }
 if(surfaceId==20.)return n*(fieldNoise(p*.39)-.5)*.35;
 if(surfaceId==10.&&p.y<-1.)return n*(fieldNoise(p*1.2)-.5)*.41;
 if(surfaceId==14.)return n*(fieldNoise(p*4.)-.5)*.14;
 return vec3(0.);
}
