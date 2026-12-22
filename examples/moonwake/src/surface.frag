in vec3 world,N,local;
in vec4 info;

float lamp(vec3 p,vec3 n,vec3 q,float size){
 vec3 l=q-p;float r=dot(l,l);
 return (.12+.88*max(0.,dot(n,normalize(l))))*size/(.29+r);
}
vec4 paintSurface(out vec3 albedo,out float shade,out vec3 surfaceNormal){
 vec3 p=world,view=eye-p-vec3(0,heave,0);
 float dep=length(view);
 vec3 v=normalize(view),n=normalize(N);
 if(dot(n,v)<0.)n=-n;
 int m=int(info.x+.1);
 vec3 base=vec3(.085,.073,.067),glow=vec3(0.);
 float spec=.12,k=info.y;
 float d=fb(local*1.82),u=fieldNoise(local*71.);
 float warm=0.,ao=1.,moonshine=1.;
 if(m<20){
  vec3 a=abs(p);
  vec3 g1=vec3(min(6.,2.+4.*floor(abs(p.x)*.25)),3.69,4.98);
  warm=lamp(a,n*sign(p),g1,1.34)+lamp(a,n*sign(p),vec3(2.42,3.69,23),2.3);
  warm+=lamp(a,n*sign(p),vec3(3.83,1.55,8.4+4.2*clamp(round((a.z-8.4)/4.2),0.,4.)),.78);
  warm+=lamp(a,n*sign(p),vec3(min(6.,a.x),clamp(a.y,2.,4.2),3.2),.19);
  if(a.x<8.6&&a.z<5.73&&p.y<5.2&&p.y>0.){moonshine=.06;ao=.55;}
  if(m==1||m==2){
   vec3 wooduv=local*vec3(33.,4.,28.);
   if(abs(n.y)>.7||p.y>4.25)wooduv=wooduv.yxz;
   float wood=detail(wooduv+4.*d)+.19*u;
   float split=smoothstep(.59,.81,fb(wooduv*vec3(2.1,.46,1.8)+.96*d));
   wood*=1.-.85*split;
   spec+=split*.09;
   base=(m==2?vec3(.271,.033,.013):vec3(.13,.044,.021))*(.27+1.5*wood)*(.51+d);
   base+=smoothstep(.68,.85,wood)*vec3(.135,.067,.032);
   base*=.66+.65*fb(local*vec3(11.,1.3,11.));
   spec=.083;
  }
  if(m==3||m==12){
   base=m==3?vec3(.58,.318,.082):vec3(.091,.108,.084);
   base*=.32+d*1.12+.26*u;spec=m==3?.88:.37;
   glow=base*vec3(.13,.068,.032)*(.4+d);
  }
  if(m==4){base=vec3(.032,.055,.066)*(.55+d);spec=.24;}
  if(m==5||m==13||m==14||m==11){
   base=vec3(.64,.781,.93)*(.84+.26*d+.07*u);
   if(m==5||m==13){n=normalize(mix(n,vec3(.0,.91,.33),m==13?.48:.2));warm*=.46;}
   spec=.037;
   if(m==11){base*=.76;spec=.94;glow+=vec3(.12,.19,.28)*(.21+.55*d+.37*u);}
   if(m==5){base*=.92+.19*detail(local*14.);glow+=vec3(.105,.19,.29)*(.32+.64*d+.16*u);}
   if(m==13){warm+=.22;ao=1.;}
   if(m==14){warm*=.23;ao*=.71;}
   glow+=vec3(.3,.68,1.)*smoothstep(.96,1.,u)*.11;
  }
  if(m==6){
   float pane=sin(2.82*local.x+.92*sin(4.*local.y));
   glow=vec3(1.,.354,.088)*(.59+.26*d+.22*pane+.052*u)*(.94+.07*sin(tm*4.+p.x));
   if(a.x<7.&&a.z<3.2)glow*=.47+.67*exp(-sq(p.y-2.75));
   if(a.z>6.||p.y>5.)glow*=3.63;
   glow*=1.+9.4*smoothstep(130.,450.,dep);
   if(a.z<4.&&p.y<5.){
    float shadow=smoothstep(.23,.64,fb(vec3(local.x*.96,local.y*.92,3.12)));
    glow*=(.47+.72*shadow)*(.8+.25*sin(local.x*3.14));
   }
  }
  if(m==7){
   float h=(local.y-info.z)/info.w;
   float wire=pow(.5+.5*cos(h*157.),4.);
   glow=mix(vec3(1.13,.037,.002),vec3(6.,1.95,.24),pow(sat(dot(n,v)),2.4)*exp(-h*h*7.))*(.95+.17*d-.39*wire)*(.96+.047*sin(tm*5.+p.x));
   float meridian=pow(sat(.5+.5*sin(12.*atan(n.z,n.x))),52.);
   glow*=(.8+.32*fb(local*49.)-.23*meridian)*mix(vec3(1.),vec3(1.,.64,.47),abs(h)*1.6);
  }
  if(m==8){
    float grit=detail(local*8.1+.42*d);
    base=vec3(.18,.198,.226)*(.21+.72*d+.29*u+.54*grit);
    if(p.y<.2&&p.z>7.){
      float bank=smoothstep(.34,.67,d*.35+grit*.35+abs(p.x)*.165+fb(local*.54)*.31-.13);
      base=mix(base,vec3(.58,.71,.94)*(.69+.54*grit),bank);
      glow+=vec3(.052,.082,.136)*bank;
    }
    spec=.15;
  }
  if(m==9){base=vec3(.013,.037,.035)*(.6+d);spec=.042;}
  if(m==10){
   float strata=detail(p*vec3(.47,1.35,.43)+d*.59);
   float fracture=abs(fb(p*vec3(.22,.82,.28)+.57*d)-.42);
   strata*=.49+.64*smoothstep(.013,.086,fracture);
   float cover=smoothstep(.36,.68,n.y+strata*.82-.227);
   if(p.y>-.32&&length(p.xz*vec2(1.,.67))<19.)cover=1.;
   base=mix(vec3(.048,.057,.062)*(.06+2.1*strata),vec3(.64,.77,.92),cover)*(.6+.7*d);
   if(p.y<-.5){
    base*=.48+.68*smoothstep(-54.,-12.,p.y);
    glow+=vec3(.032,.05,.068)*smoothstep(.38,.71,strata)*(.48+u);
    n=normalize(n+.52*vec3(strata-.5,d-.5,fb(p*.5)-.5));
   }
   spec=.058;
  }
 }else{
  vec3 q=local;
  vec3 st=q*vec3(.164,.59,.47);
  float blotch=detail(q*.083+2.13*d*.14);
  float speckle=detail(st*1.12+.72*blotch);
  float scars=smoothstep(.68,.84,fb(st*vec3(.24,3.,2.5)+blotch));
  n=normalize(n+vec3(d-.5,speckle-.5,blotch-.5)*.154);
  float pale=smoothstep(.05,.47,-n.y*.82+.17+(blotch-.5)*.71+(speckle-.5)*.31);
  float line=smoothstep(.43,.65,blotch*.58+speckle*.42);
  base=mix(vec3(.013,.028,.046),vec3(.064,.119,.14),line);
  base=mix(base,vec3(.37,.48,.51)*(.48+line*.62),pale);
  float groove=cos(106.*atan(abs(q.z),q.y+92.)+1.18*blotch);
  if(q.y<-104.)base*=.83+.163*groove*smoothstep(30.,100.,-q.x+60.);
  base+=scars*.094;
  base+=vec3(.23,.27,.288)*smoothstep(.69,.8,speckle*.64+blotch*.36);
  spec=.2+speckle*.23;
  if(m==21){base=vec3(.002,.003,.004);spec=.035;}
  if(m==22)base*=.52;
  if(m==23){base=vec3(.29,.16,.035);glow=amber*.086;}
  if(m==24){glow=vec3(1.,1.3,1.54);}
  if(m==25)base=vec3(.127,.118,.106);
  if(m==26){base+=.18*smoothstep(.44,.68,blotch*.4+speckle*.6);spec=.21;}
  ao=.96;
 }
 if(m<20){
  vec3 q=parallelView(p+n*.047);
  if(max(abs(q.x),abs(q.y))<.997){
   float lit=0.;
   for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){
    lit+=smoothstep(-.00042,.00014,texture(moonMap,.5+.5*q.xy+vec2(x,y)*.000312).r-q.z+.00041);
   }
   moonshine*=.036+.964*lit/9.;
   ao*=.61+.39*lit/9.;
  }
 }
 float nl=dot(n,moon);
 float edge=pow(1.-sat(dot(v,n)),3.);
 albedo=base*k;
 surfaceNormal=n;
 shade=ao*(.55+.45*moonshine);
 vec3 c=base*(amber*warm*1.74+vec3(.024,.039,.046))+
  vec3(.57,.82,1.)*spec*edge*(.4*ao+moonshine*max(0.,nl))+
  amber*warm*spec*.13+glow;
 if(m<20&&dep>125.){
   float far=smoothstep(125.,470.,dep);
   if(m==6||m==7)c*=1.+far*1.91;
   if(m==10)c+=vec3(.017,.029,.047)*(.28+.92*d)*far;
  }
 if(m>=20){
  c+=vec3(.025,.064,.092)*(.28+.72*sat(n.y))*(.35+1.3*d)*max(0.,n.z);
  c+=base*vec3(.31,.47,.62)*(.42+.58*max(0.,-n.y));
  c+=vec3(.37,.524,.67)*pow(max(0.,dot(n,normalize(v+vec3(-.84,.55,.04)))),24.)*(.13+.45*d);
  c+=vec3(.19,.38,.55)*edge*sat(.25+nl);
  if(m==20&&p.x<-101.&&k!=1.)c*=.67;
  float contact=length(vec2((p.x+8.)*.48,p.z));
  c*=mix(.29,1.,smoothstep(20.,39.,contact));
  c+=vec3(.22,.46,.62)*pow(1.-sat(dot(n,v)),5.)*smoothstep(.06,.9,n.y);
 }
 return vec4(c*k,dep);
}
