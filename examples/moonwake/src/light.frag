in vec2 uv;
out vec4 frag;
vec3 sky(vec3 rd){
 float dis=length(rd-normalize(moon)),y=rd.y;
 vec3 c=mix(vec3(.003,.009,.032),vec3(.065,.137,.252),exp(-abs(y-.025)*4.9));
 c+=vec3(.076,.187,.347)*exp(-dis*5.);
 c+=vec3(.71,.81,.88)*.006/(dis*dis+.009);
 float radius=.126;
 vec2 space=rd.xy/(.3-rd.z);
 vec2 field=space*380.;
 float star=hash(floor(field));
 c+=vec3(1.2,1.37,1.58)*pow(star,112.)*exp(-dot(fract(field)-.5,fract(field)-.5)*22.)*smoothstep(.04,.73,y);
 if(dis<radius){
  vec3 pos=(rd-moon)/radius;
  pos.z=sqrt(sat(1.-sq(dis/radius)));
  float crater=detail(pos*3.41)*.64+detail(pos*13.)*.24+.12*detail(pos*36.);
  for(int i=0;i<34;i++){
   vec2 ctr=vec2(hash(vec2(i,2.)),hash(vec2(i,5.)))*2.-1.;
   float r=length(pos.xy-ctr)/(.02+.107*pow(hash(vec2(i,4.)),3.));
   crater+=.081*exp(-sq((r-.98)*6.))-.069*exp(-sq(r*1.34));
  }
  float v=.54+.96*smoothstep(.39,.59,crater)+.37*fieldNoise(pos*46.)+.29*pos.z;
  c=mix(c,vec3(1.,.955,.799)*v,smoothstep(0.,.002,radius-dis));
 }
 vec3 a=vec3(rd.x,rd.y*3.8,rd.z)*5.61;
 a.x-=tm*.015;
 float clouds=detail(a+.46*fb(a*.72));
 float veilsky=smoothstep(.42,.76,clouds)*.82;
 float silk=detail(vec3(rd.x*8.-tm*.032,rd.y*47.+1.14*clouds,rd.z*6.));
 veilsky+=.56*smoothstep(.48,.76,silk)*exp(-sq((rd.y-.27)*8.));
 c=mix(c,vec3(.028,.071,.142)+vec3(.36,.53,.71)*exp(-dis*7.),veilsky);
 return c;
}
float ao(vec2 coord,float depth){
 float a=0.;vec2 dir=vec2(1,0);
 for(int i=1;i<=16;i++){
  dir=mat2(-.737,.675,-.675,-.737)*dir;
  float d=texture(scene,coord+dir*(float(i)*.0016)*vec2(1.7778,1.)).a;
  float diff=(depth-d)/depth;
  a+=smoothstep(.001,.007,diff)*(1.-smoothstep(.026,.134,diff));
 }
 return exp(-a*.111);
}
void main(){
 vec4 pix=texture(scene,uv);float dep=pix.a;
 vec3 rd=ray(uv),c=pix.rgb;
 if(dep==0.)c=sky(rd);
 else{
  c*=ao(uv,dep);
  vec3 fog=vec3(.071,.148,.24)+vec3(.14,.22,.38)*pow(max(0.,dot(rd,moon)),12.);
  float mist=.0021*min(dep,56.)+.000073*dep;
  if(dep>7.)mist*=.49+.59*fb(rd*6.+tm*.11);
  c=mix(c,fog,1.-exp(-mist));
 }
 vec4 a=texture(air,uv);
 if(tm>6.5){
  // 控制半分辨率云层在鲸体边缘的漏色
  vec4 accum=vec4(0.);float count=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
   vec2 st=uv+vec2(x,y)*1.7/res;
   float w=1.-smoothstep(20.,160.,abs(texture(scene,st).a-dep));
   accum+=w*texture(air,st);count+=w;
  }
  a=accum/max(count,.001);
 }
 c=a.rgb+a.a*c;
 if(tm>7.1){
  float sea=smoothstep(7.1,8.7,tm);
  vec3 p=eye+rd*(190.+54.*rd.x);
  vec3 q=p*vec3(.015,.056,.018)-vec3(.48*tm,0,0);
  float wisp=smoothstep(.38,.72,detail(q+fb(q*.96)*.8))*exp(-sq((p.y+151.+21.*sin(p.x*.012))/25.));
  c=mix(c,vec3(.24,.45,.64),wisp*sea*.35);
 }
 if(tm>6.3&&dep>0.){
  vec3 p=eye+rd*dep-vec3(0,heave,0);
  float layer=exp(-sq((p.y+45.+4.*sin(p.x*.119))/9.)-sq(p.x/89.));
  float w=detail(p*vec3(.041,.14,.053)+vec3(-tm*.36,0,0));
  c=mix(c,vec3(.115,.221,.337),smoothstep(6.3,8.4,tm)*layer*smoothstep(.28,.69,w)*.62);
 }
 if(blow>0.){
  vec3 source=breath;
  vec3 q=eye+rd*dot(source-eye,rd)-source;
  float h=q.y,sz=2.2+max(0.,h)*.30;
  float l=length(q.xz-vec2(.0049*h*h,0));
  float d=detail(q*.13-vec3(0,tm*4.,0));
  float plume=exp(-sq(l/sz))*smoothstep(-5.,7.,h)*(1.-smoothstep(10.,85.*sat((tm-9.3)*1.18)+11.,h))*smoothstep(.25,.67,d);
  c+=plume*blow*vec3(.36,.525,.67);
 }
 if(tm<8.7){
  float len=dep==0.?98.:min(dep,98.);
  float shaft=0.;
  for(int j=0;j<13;j++){
   vec3 p=eye+rd*len*(float(j)+.5)/13.;
   p.y-=heave;
   float fog=fb(p*vec3(.207,.65,.199)+vec3(tm*.26,0,0));
   float y=-6.+3.*sin(p.x*.13);
   shaft+=smoothstep(.34,.75,fog)*exp(-sq((p.y-y)/6.9));
  }
  c=mix(c,vec3(.16,.347,.58),sat(shaft*len*.0014)*(1.-smoothstep(6.7,8.65,tm)));
 }
 if(veil>0.){
  vec3 q=vec3(uv*vec2(2.4,3.9),clockSec*.38);
  q.xy+=vec2(clockSec*.94,-clockSec*.47);
  float v=detail(q+fb(q*1.1)*.79);
  float alpha=smoothstep(.05,.89,veil*1.84+v-.87+.52*(1.-uv.x-uv.y));
  alpha=mix(alpha,1.,smoothstep(.89,.976,veil));
  c=mix(c,mix(vec3(.037,.102,.19),vec3(.773,.87,1.),smoothstep(.16,.94,v)),alpha);
 }
 frag=vec4(c,1.);
}
