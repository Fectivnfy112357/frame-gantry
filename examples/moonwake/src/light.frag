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
 a.x-=drift.x*.04;
 float clouds=detail(a+.46*fb(a*.72));
 float veilsky=smoothstep(.42,.76,clouds)*.82;
 float silk=detail(vec3(rd.x*8.-drift.x*.08,rd.y*47.+1.14*clouds,rd.z*6.));
 veilsky+=.56*smoothstep(.48,.76,silk)*exp(-sq((rd.y-.27)*8.));
 c=mix(c,vec3(.028,.071,.142)+vec3(.36,.53,.71)*exp(-dis*7.),veilsky);
 return c;
}
vec4 fgFilter(vec2 uv,vec4 image,vec3 rd,float dep){
 vec3 eye=cameraPosition-origin;
 vec3 c=image.rgb;
 // 体积已经在线性光中预乘，空处透出月面和星空。
 if(dep==0.)c+=sky(rd)*(1.-image.a);
 else{
   vec3 fog=vec3(.071,.148,.24)+vec3(.14,.22,.38)*pow(max(0.,dot(rd,moon)),12.);
  float mist=.0021*min(dep,56.)+.000073*dep;
  if(dep>7.)mist*=.49+.59*fb(rd*6.+drift*.26);
  c=mix(c,fog,1.-exp(-mist));
 }
 if(tm>7.1){
  float sea=smoothstep(7.1,8.7,tm);
  vec3 p=eye+rd*(190.+54.*rd.x);
  vec3 q=p*vec3(.015,.056,.018)-drift*1.2;
  float wisp=smoothstep(.38,.72,detail(q+fb(q*.96)*.8))*exp(-sq((p.y+151.+21.*sin(p.x*.012))/25.));
  c=mix(c,vec3(.24,.45,.64),wisp*sea*.35);
 }
 if(tm>6.3&&dep>0.){
  vec3 p=eye+rd*dep;
  float layer=exp(-sq((p.y+45.+4.*sin(p.x*.119))/9.)-sq(p.x/89.));
  float w=detail(p*vec3(.041,.14,.053)+(-drift*.9));
  c=mix(c,vec3(.115,.221,.337),smoothstep(6.3,8.4,tm)*layer*smoothstep(.28,.69,w)*.62);
 }
 if(blow>0.){
  vec3 source=breath;
  vec3 q=eye+rd*dot(source-eye,rd)-source;
  float h=q.y,sz=2.2+max(0.,h)*.30;
  float l=length(q.xz-gust.xz*.011*h*h);
  float d=detail(q*.13-vec3(0,tm*4.,0));
  float plume=exp(-sq(l/sz))*smoothstep(-5.,7.,h)*(1.-smoothstep(10.,85.*sat((tm-9.3)*1.18)+11.,h))*smoothstep(.25,.67,d);
  c+=plume*blow*vec3(.36,.525,.67);
 }
 if(veil>0.){
  vec3 q=vec3(uv*vec2(2.4,3.9),clockSec*.38);
  q.xy+=vec2(clockSec*.94,-clockSec*.47);
  // 斜穿噪声场，避开与画幅平行的纹素轴。
  q=mat3(.8,.48,.36,-.6,.64,.48,0.,-.6,.8)*q;
  float v=detail(q+vec3(fb(q*1.1),fb(q.yzx+4.2),fb(q.zxy-2.3))*.93);
  float alpha=smoothstep(.05,.89,veil*1.84+v-.87+.52*(1.-uv.x-uv.y));
  alpha=mix(alpha,1.,smoothstep(.89,.976,veil));
  c=mix(c,mix(vec3(.037,.102,.19),vec3(.773,.87,1.),smoothstep(.16,.94,v)),alpha);
 }
 c=max(vec3(0.),c-vec3(.012,.017,.017));
 c*=mix(vec3(.35),vec3(1.54),smoothstep(vec3(.0),vec3(.49),c));
 c+=vec3(.0,.065,.048)*c.r*smoothstep(.12,1.3,c.r);
 return vec4(c+vec3(.0009,.0016,.003),1.);
}
