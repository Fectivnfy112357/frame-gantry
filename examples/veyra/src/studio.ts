export const vert = `
 varying vec3 P,N,L;
 void main(){
   P=(modelMatrix*vec4(position,1.)).xyz;
   N=normalize(mat3(modelMatrix)*normal);
   L=position;
   gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
 }`
export const metal = `
 varying vec3 P,N,L;
 uniform float time,part,pearl,shine,energy,open,level;
 uniform sampler2D label;
 #define TAU 6.2831853
 float sat(float v){return clamp(v,0.,1.);}
 float bell(float v){return exp(-v*v);}
 float aa(float d){float w=max(.00005,fwidth(d)*.6);return 1.-smoothstep(-w,w,d);}
 float grain(vec2 p){vec3 v=fract(p.xyx*vec3(.1031,.1030,.0973));v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z);}
 float strip(float a,float b,float w,float q){return 1.-smoothstep(w,w+q,abs(sin((a-b)*.5)*2.));}
 float seg(vec2 p,vec2 a,vec2 b,float w){vec2 h=b-a;return length(p-a-h*sat(dot(p-a,h)/dot(h,h)))-w;}
 vec2 cell(vec2 p){
  vec2 s=vec2(1.,1.7320508);
  vec2 a=mod(p+s*.5,s)-s*.5,b=mod(p,s)-s*.5;
  return dot(a,a)<dot(b,b)?a:b;
 }
 void main(){
   vec3 n=normalize(N),eye=normalize(cameraPosition-P);
   if(!gl_FrontFacing)n=-n;
   float f=1.-sat(dot(n,eye)),fr=f*f;
   float r=length(L.xz),a=atan(L.x,L.z);
   float h=L.y;
   vec3 R=reflect(-eye,n);
   float phi=atan(R.x,R.z)+shine;
   float y=R.y;
   float q=atan(n.x,n.z)+shine*.5;
   float rand=grain(floor(gl_FragCoord.xy));
   float brush=grain(vec2(floor(a*60.),floor(h*980.)));
   float edge=smoothstep(.0,.9,1.-abs(n.y));
   float side=.12+.15*(.5+.5*cos(phi+1.1))+
    .61*bell(sin(.5*(phi+1.02))*3.5)+.25*strip(phi,-1.06,.18,.23)
    +.54*strip(phi,1.8,.24,.40)+.22*strip(phi,1.52,.04,.07)
    +.25*bell(sin(.5*(phi-3.14))*5.)+.14*strip(phi,-2.38,.035,.12)
    -.15*strip(phi,.35,.087,.35);
   float plane=.17+.6*bell((y-.87)*3.2)+.24*sin(phi+.5)*(.75-.55*y)+.15*y;
   float reflectance=mix(side,plane,smoothstep(.28,.92,abs(y)));
   float spot=bell((P.x*.5-P.z*.28+shine*.9+.1)*1.13);
   float radial=pow(abs(cos(a+shine*.62+.6)),8.);
   float top=.39+.22*spot+.07*sin(P.z+shine)+.14*radial+.10*bell((dot(n,normalize(vec3(-.4,.83,-.36)))-.84)*13.);
   float light=mix(top,reflectance,edge);
   float twinkle=strip(phi,-1.03,.35,.04)*bell((y-.74)*5.)+strip(phi,1.65,.2,.2)*bell((y-.48)*2.);
   light=light*.93+.22*fr+.18*twinkle;
   vec3 orange=vec3(1.,.305,.043),white=vec3(.99,.97,.944),steel=vec3(.955,.97,1.);
   float ink=mix(.29,.99,pearl);
   vec3 c=mix(steel,white,pearl)*(mix(light*.35+.14*light*light,.21+.84*light,pearl)+.13*fr);
   c+=.019*(brush-.5)+.026*(rand-.5);
   if(pearl==0.) c=vec3(.009)+c*1.34;
   // 机身只叠印矢量铭牌、状态灯与灯带溢光，底色和反射来自引擎物理材质。
   if(part==1.){
     vec2 st=vec2(.5+a*1.65/1.035,.5+(h-.079)/.186);
     float text=texture2D(label,clamp(st,0.,1.)).a * step(abs(a),.31)*step(abs(h-.079),.09);
     float d=length(vec2(max(0.,abs(a*1.65)-.032),h+.074));
     float shineLED=energy*(.41*bell(d*27.)+.33*exp(-abs(h-.376)*38.)*(1.-smoothstep(.05,.46,open)));
     float bar=aa(d-.014);
     float alpha=max(text,max(bar,min(.78,shineLED)));
     vec3 col=mix(vec3(.012),vec3(2.1,.47,.018)*energy,aa(d-.008));
     col=mix(vec3(1.1,.21,.023),col,bar);
     if(text>0.)col=vec3(mix(.19+1.85*smoothstep(.2,1.32,time),.004,pearl));
     gl_FragColor=vec4(col,alpha);return;
   }
   // 声学孔的倒角、孔壁和自遮蔽
   if(part==2.){
     vec2 p=L.xz/.047,uv=cell(p);
     float radius=length(uv);
     float mask=smoothstep(.47,.54,r)*(1.-smoothstep(1.49,1.548,r));
     float H=.326*sqrt(mask);
     float pixel=length(fwidth(p));
     float hole=1.-smoothstep(-max(.015,pixel*.29),max(.015,pixel*.29),radius-H);
     float rim=bell((radius-H-.005)/(.031+.19*pixel));
     float glint=dot(normalize(uv+vec2(.00001)),vec2(-.74,-.67));
     c+=rim*(.28*glint-.055)*mask;
     vec3 inside=vec3(.019,.022,.026)+(.5-.47*glint)*vec3(.22)*smoothstep(.10,.31,radius)*ink;
     inside+=orange*(.008+.60*energy*bell((r-level*1.58)*14.)*(1.-smoothstep(0.,.2,open)))*mask;
     c=mix(c,inside,hole*step(.001,H));
     c=mix(c,vec3(.55*ink),smoothstep(.85,1.55,pixel)*mask*.6);
     c*=1.-.57*bell((r-.451)*22.);
     c*=1.-.19*bell((r-1.585)*90.);
   }
   if(part==7.){
     c=mix(vec3(.12,.03,.002),orange,energy)+vec3(1.,.8,.64)*(.09+.44*energy)*bell((h-.376)*190.);
   }
   if(part==8.){
     float radialLine=sin(1910.*r)*.01;
     c=steel*(.085+.16*light+.145*radial+radialLine+.023*(rand-.5));
     c*=.86+.14*bell((r-.34)*13.);
     vec2 p=L.xz;
     float v=min(seg(p,vec2(-.145,-.079),vec2(-.034,.098),.019),seg(p,vec2(.0,.098),vec2(.115,-.08),.019));
     v=min(v,seg(p,vec2(-.043,-.078),vec2(.01,.007),.019));
     c=mix(c,white*.94,aa(v));
     float b=atan(p.x,-p.y);
     float tick=abs(fract(b*60./TAU+.5)-.5);
     float tickmask=aa(tick-.056)*aa(abs(r-.337)-.016)*step(abs(b),2.56);
     c=mix(c,white*.72,tickmask);
     float ring=aa(abs(r-.384)-.006)*aa(abs(b)-2.63);
     c=mix(c,vec3(.055),ring);
     float val=level*4.95-2.52;
     c=mix(c,vec3(1.,.39,.09),ring*aa(b-val)*energy);
     c=mix(c,orange,aa(length(p-.296*vec2(sin(val),-cos(val)))-.013));
   }
   if(part==11.){
     float line=sin(488.*r);
     c=steel*(.04+.34*light+.14*radial+.019*line+.026*(rand-.5));
     c*=1.-.48*bell((r-.54)*19.);
     c+=orange*.23*energy*bell((r-.66)*12.);
   }
   if(part==2.){
      c+=orange*energy*.31*exp(-abs(h-.376)*38.)*(1.-smoothstep(.05,.46,open));
   }

   if(time<3.){
     float on=smoothstep(-.32,1.92,time);
     float hot=bell((P.x+1.55-time*1.39)*2.1);
     c*=.37+.64*on+.76*hot+.14*fr;
     c+=steel*.44*hot*bell((h-.335)*44.);
   }
   if(time>=9.&&time<15.5)c*=1.-.33*(1.-smoothstep(-.7,.08,P.y))*open*.48;
   c+=.014*(rand-.5);
   c=max(c,vec3(0.));
   // 保留灯光的高动态范围，交给宿主统一映射
   vec3 lin=pow(c,vec3(1.94));
   gl_FragColor=vec4(lin/max(.19,1.-dot(lin,vec3(.21,.72,.07))*.72),1.);
 }`
