out vec3 world,N,local;
out vec4 info;
uniform float surfaceId;
uniform vec3 instanceData;
uniform mat4 bones[11];
void deform(inout vec3 p,inout vec3 n,vec3 pos,vec4 mat){
 if(mat.x==5.&&pos.y<6.1&&pos.z>5.38&&abs(pos.x)<5.5){
  float t=age-.17-.082*sin(pos.x*2.)-.13*sin(1.1*pos.x);
  float e=smoothstep(5.38,5.91,pos.z)*smoothstep(0.,.39,t);
  p.z-=.102*e;p.y-=.032*e;
 }
 if(mat.x>=20.){
  float u=clamp(pos.x/21.,0.,8.);
  int k=min(7,int(u));float w=u-float(k);
  mat4 bone=bones[k]*(1.-w)+bones[k+1]*w;
  if(mat.x==26.)bone=bones[pos.z<0.?9:10];
  if(mat.x==27.)bone=bones[8];
  p=(bone*vec4(p,1.)).xyz;
  n=normalize(mat3(bone)*n);
  if(mat.x==20.)p+=n*(fieldNoise(pos*.39)-.5)*.35;
 }
 if(mat.x==10.&&pos.y<-1.)p+=n*(fieldNoise(pos*1.2)-.5)*.41;
 if(mat.x==14.)p+=n*(fieldNoise(pos*4.)-.5)*.14;
}
