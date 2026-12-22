out vec4 tint;
out float dist;
out vec3 shape;
void main(){
 float id=float(gl_VertexID);
 float a=hash(vec2(id,57.1)),b=hash(vec2(id,31.5)),c=hash(vec2(id,7.6)),d=hash(vec2(id,18.3)),e=hash(vec2(id,1.4));
 vec3 p;
 float size;
 shape=vec3(a,b,0.);
 if(id<3000.){
  // 树梢和屋瓦上剩下的浮雪
  p=vec3((a-.5)*34.+.6*sin(tm*.73+b*17.)+tm*.35,b*15.-tm*(.19+d*.34),c*41.);
  size=.002+e*e*.018;
  tint=vec4(mix(vec3(.45,.71,1.),vec3(1.,.72,.43),.48),(.16+.62*d)*(1.-smoothstep(4.,6.25,tm)));
 }else{
  float x=(a-.5)*11.+.28*sin(a*29.)+.119*sin(a*87.);
  float delay=.17+.082*sin(x*2.)+.13*sin(1.1*x)+.38*pow(b,3.);
  float t=age-delay;
  bool powder=id>19200.;
  float f=pow(d,3.);
  float y=5.5+.21*c-4.91*t*t*(powder?.28+.74*f:.72+.32*f)+t*(e-.45);
  p=vec3(x+t*(c-.38)*(powder?1.92:.97),y,5.87+t*(.56+1.44*e)+b*.11);
  if(y<.16){
   float k=.16-y;
   p.y=.16+abs(sin(k*.61))*exp(-k*.33)*.66*c;
   p.z+=k*.12;
  }
  size=powder?.093+.42*b*t:.007+.052*pow(e,5.);
  shape=vec3(a*400.+tm*1.5,c*224.+t*4.,powder?.0:1.);
  if(!powder&&e>.97)size*=1.63;
  float nearLamp=exp(-sq((abs(p.x)-2.)*.93)-sq((p.y-3.69)*.76));
  tint=vec4(mix(vec3(.19,.32,.52),vec3(.93,.52,.2),nearLamp)*(.59+d*.72),
    (powder?.0041:.86)*smoothstep(0.,.096,t)*(1.-smoothstep(1.,powder?2.64:1.4,t)));
  if(t<0.)p.y=-100.;
 }
 p.y+=heave;
 vec3 v=p-eye;
 float z=dot(v,fw);
 dist=length(v);
 gl_Position=vec4(dot(v,rt)/(lens*aspect),dot(v,up)/lens,z-.14,z);
 gl_Position.xy+=2.*offsetPx*gl_Position.w/res;
 float diameter=size*res.y/(max(.1,z)*lens);
 float coc=min(37.,abs(1./max(z,.15)-.12)*res.y*.026);
 gl_PointSize=max(1.,diameter+coc);
 tint.a*=(1.-smoothstep(.01,.39,veil))*min(1.,(diameter+1.)/gl_PointSize);
}
