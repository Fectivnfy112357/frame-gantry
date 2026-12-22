const air = `
uniform sampler2D uField;
vec3 sun=normalize(vec3(.29,.141,-1.));
vec3 sunset(vec3 v){
 float d=length(v-sun);
 float a=clamp(v.y*1.9,0.,1.);
 vec3 c=mix(vec3(.071,.174,.217),vec3(.002,.009,.031),sqrt(a));
 return c+vec3(.87,.34,.154)*(.5*exp(-d*5.6)+.38*exp(-d*12.));
}
vec3 haze(vec3 col,vec3 P){
 vec3 ray=P-cameraPosition;
 float h=max(0.,P.y+abs(cameraPosition.y))*.5;
 float sea=exp(-h*.008);
 float distanceToEye=length(ray);
 float density=.00042+.00172*sea;
 float t=exp(-max(0.,distanceToEye-6.)*density);
 vec3 fog=mix(sunset(normalize(ray)),vec3(.014,.068,.093),.88*sea);
 return col*t+fog*(1.-t);
}
`
export const skyVertex = `
varying vec3 ray;
void main(){
 ray=position;
 gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+position,1.);
 gl_Position.z=gl_Position.w*.999999;
}`
export const sky =
  `
varying vec3 ray;
` +
  air +
  `
void main(){
 vec3 v=normalize(ray);
 vec2 p=v.xz*.075/(max(v.y,0.)+.055);
 p.y*=1.6;
 float n=texture2D(uField,p).r*.68+texture2D(uField,p*1.6+.4).r*.3+texture2D(uField,p*5.).g*.13;
 float d=length(v-sun);
 vec3 c=sunset(v);
 c=mix(c,c*vec3(.41,.48,.61),smoothstep(.42,.78,n)*smoothstep(.0,.16,v.y));
 c+=vec3(1.,.58,.28)*exp(-d*8.)*(5.8*(1.-smoothstep(.047,.049,d))+.75)*(1.-smoothstep(.55,.86,n)*.95);
 gl_FragColor=vec4(c,1.);
}`
export const vertex = `
attribute vec2 info;
varying vec3 P,N,C;
varying vec2 tag,U;
void main(){
 vec4 w=modelMatrix*instanceMatrix*vec4(position,1.);
 P=w.xyz; U=uv; tag=info; C=instanceColor;
 mat3 m=mat3(instanceMatrix);
 vec3 n=normal/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]));
 N=normalize(mat3(modelMatrix)*m*n);
 gl_Position=projectionMatrix*viewMatrix*w;
}`
export const city =
  air +
  `
varying vec3 P,N,C;
varying vec2 tag,U;
uniform sampler2D uGlass,uAds;
uniform float uTime;
float line(float x,float width){
 float a=fwidth(x)*.52+.0001;
 return 1.-smoothstep(width-a,width+a,abs(fract(x+.5)-.5));
}
vec3 glow(vec3 n){
 float k=.5+.5*sin(P.z*.079+P.x*.142);
 vec3 light=mix(vec3(.005,.62,.98),vec3(1.,.048,.076),k*k);
 return light*(.012+.065*pow(abs(n.x),2.))*(1.+2.*pow(max(.0,sin(P.z*.44)),6.))*exp(-abs(P.y-8.)*.061);
}
void main(){
 vec3 n=normalize(N);
 vec3 V=normalize(cameraPosition-P),R=reflect(-V,n);
 float side=abs(n.x)>.64?1.:0.;
 vec2 q=abs(n.y)>.64?P.xz:vec2(mix(P.x,P.z,side),P.y);
 float rnd=tag.y;
 vec3 c;
 if(tag.x>2.5 && tag.x<3.5){
   vec2 at=vec2(mod(floor(rnd+.5),4.),7.-floor((rnd+.5)/4.));
   vec2 uv=(at+clamp(U,.004,.996))*vec2(.25,.125);
   c=texture2D(uAds,uv).rgb*C;
   c*=1.-.2*line(U.y*174.,.2)*(1.-smoothstep(.2,.8,fwidth(U.y)*174.));
   c*=.96+.23*exp(-abs(fract(uTime*.23+rnd*.321)-U.y)*33.);
 }else if(tag.x>1.5 && tag.x<2.5){
   c=C;
 }else if(tag.x>4.5){
   vec2 boxDist=abs(U-.5)*2.;
   gl_FragColor=vec4(.001,.003,.005,.9*(1.-smoothstep(.49,.99,max(boxDist.x,boxDist.y))));
   return;
 }else{
   float fres=.042+.958*pow(1.-clamp(dot(n,V),0.,1.),4.);
   float ao=.4+.6*smoothstep(.0,115.,P.y);
   float key=max(0.,dot(n,sun))*(.09+.91*smoothstep(55.,295.,P.y));
   float dirt=texture2D(uField,q*vec2(.028,.006)).r;
   float grain=texture2D(uField,q*.11).g;
   float joints=max(line(q.x*.45,.009),line(q.y*.77,.013));
   vec3 base=vec3(.024,.051,.063)*(.57+.43*n.y)+vec3(.27,.098,.045)*key;
   vec3 neon=glow(n);
   vec3 env=sunset(R)*(.16+.84*smoothstep(-.08,.25,R.y))*ao;
   vec3 lit=base*ao+neon;
   float strip=max(0.,sin(P.y*.32+P.z*.036));
   vec3 scatter=mix(vec3(.01,.5,.85),vec3(1.,.04,.014),.5+.5*sin(P.x*.032+P.z*.024));
   lit+=scatter*(.012+.073*pow(strip,9.))*smoothstep(25.,120.,P.y);
   float gloss=pow(max(0.,dot(R,sun)),180.)*(.05+ao*.85);
   c=C*lit*(.13+.68*dirt+.65*grain)*(1.-joints*.64);
   float seam=max(line(q.x*.081,.013),line(q.y*.17,.026));
   c*=1.-.53*seam;
   c+=vec3(.015,.025,.034)*line(q.y*.17+.03,.007);
   c+=env*(.025+.21*fres)+vec3(1.,.56,.26)*gloss*.36;
   if(tag.x>.5 && tag.x<1.5 && abs(n.y)<.66){
     vec2 st=q*vec2(.004+.012*rnd,.005+.008*fract(rnd*7.))+rnd;
     vec3 rooms=texture2D(uGlass,st).rgb;
     float stack=texture2D(uField,q*vec2(.005,.002)+rnd).r;
     rooms*=mix(.018,1.28,smoothstep(.33,.68,stack))*mix(.25,1.0,fract(rnd*3.));
     float rail=line(q.y*.256,.012);
     float mullion=line(q.x*.57,.018);
     float pane=(1.-rail*.7)*(1.-mullion*.58);
     vec3 reflection=texture2D(uGlass,st*vec2(-.73,.78)+R.xy*.2).rgb;
     c=c*.43+pane*(rooms*vec3(1.1,1.16,1.21)+env*(.05+.32*fres)+reflection*.14+gloss*vec3(.9,.58,.27));
     c+=vec3(.016,.025,.032)*rail*ao;
   }else if(tag.x>3.5){
     vec3 cityLights=texture2D(uGlass,R.xy*.56+P.xz*.008).rgb;
     c+=env*(.12+fres*.52)+vec3(1.,.68,.33)*gloss+cityLights*.13+neon*(.41+1.8*fres);
   }
 }
 gl_FragColor=vec4(haze(c,P),1.);
}`
export const pavementVertex = `
varying vec3 P;
void main(){
 P=(modelMatrix*vec4(position,1.)).xyz;
 gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`
export const pavement =
  air +
  `
uniform mat4 uMirror;
uniform sampler2D uReflection;
uniform float uTime;
varying vec3 P;
void main(){
 vec2 q=P.xz;
 vec3 a=texture2D(uField,q*.047).rgb;
 vec3 b=texture2D(uField,q*.23).rgb;
 float wet=smoothstep(.29,.62,a.r+.28*(b.r-.5));
 float dist=length(P-cameraPosition);
 float fade=1.-smoothstep(38.,340.,dist);
 vec4 ref=uMirror*vec4(P,1.);
 vec2 uv=ref.xy/ref.w*.5+.5;
 if(P.z<252. && P.z> -1004. && abs(P.x)<502.){
   vec2 tile=q*vec2(.0017,.018);
   vec2 waves=texture2D(uField,tile+vec2(0.,uTime*.012)).rg-.5;
   waves+=.57*(texture2D(uField,tile*vec2(2.2,.62)-vec2(uTime*.009,0.)).rg-.5);
   vec3 water=texture2D(uReflection,uv+waves*vec2(.015,.132)).rgb;
   gl_FragColor=vec4(haze(water*.63+vec3(.003,.019,.025)*(.65+waves.r),P),1.);
   return;
 }
 float rough=(.14+.86*(1.-wet))*(.3+.7*fade);
 vec2 grain=vec2(b.b,a.g)*.48+b.gr*.44+a.rg*.08-.5;
 uv+=(grain*vec2(.013,.126)+vec2(0.,(b.r-.5)*.05))*rough;
 vec3 mirror=vec3(0.);
 for(int k=-3;k<=3;k++){
  mirror+=texture2D(uReflection,uv+vec2(.00041,.0048)*float(k)*rough).rgb/7.;
 }
 float x=abs(P.x);
 float paint=step(abs(x-10.4),.115)+step(abs(x-10.72),.056)+step(abs(x-.17),.054);
 float dash=step(abs(x-3.58),.083)+step(abs(x-7.1),.075);
 float z=mod(P.z,96.);
 float crosswalk=step(z,4.6)*step(mod(P.x,1.32),.76)*step(x,9.8);
 float marking=clamp(paint+dash*step(mod(P.z,8.),3.4)+crosswalk,0.,1.);
 float wear=smoothstep(.26,.54,b.g+.25*(a.g-.5));
 float fres=pow(1.-abs(normalize(cameraPosition-P).y),3.);
 vec3 c=mix(vec3(.012,.019,.029),x<.45||x>9.9?vec3(.61,.29,.036):vec3(.39,.54,.62),marking*wear*fade);
 c*=.18+a.g*.64+b.b*.59;
 float spec=(.052+.49*wet+.23*fres)*(.58+b.g*.71);
 c+=mirror*spec;
 gl_FragColor=vec4(mix(c,haze(c,P),.53),1.);
}`
export function glowMaterial(T) {
  return new T.ShaderMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    vertexShader: `
 attribute vec2 info;
 varying vec3 radiance;
 varying vec2 xy;
 void main(){
  vec4 p=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
  radiance=instanceColor*info.y*exp(-length(p.xyz)*.0015);
  xy=position.xy*2.;
  p.xy+=position.xy*vec2(instanceMatrix[0].x,instanceMatrix[1].y);
  gl_Position=projectionMatrix*p;
 }`,
    fragmentShader: `
 varying vec3 radiance;
 varying vec2 xy;
 void main(){
  float r=length(xy);
  float glow=pow(max(0.,1.-r),3.)+.16*exp(-abs(xy.y)*46.)*max(.0,1.-r);
  gl_FragColor=vec4(radiance*glow,1.);
 }`
  })
}
