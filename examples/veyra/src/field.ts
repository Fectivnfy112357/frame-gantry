import { scene } from './score.mjs'
export function ambience(T, s, shared) {
  const v = { ...shared, idx: { value: 0 }, phase: { value: 0 } }
  const sky = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: v,
      depthWrite: false,
      depthTest: false,
      vertexShader: `varying vec2 st;varying vec3 rd;
 void main(){st=uv;
 vec4 v=inverse(projectionMatrix)*vec4(position.xy,1.,1.);
 rd=mat3(inverse(viewMatrix))*v.xyz;
 gl_Position=vec4(position.xy,.9999,1.);}`,
      fragmentShader: `varying vec2 st;varying vec3 rd;uniform float idx,time,phase,energy;
 float dust(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711,.00584))));}
 float shadow(vec2 p,float h){
  float d=length(p)-1.21;
  float s=exp(-max(0.,d)*6./(.64+h*4.))*.71*exp(-h*4.);
  float q=length((p+vec2(.56,-.45))*vec2(1.,1.04));
  return min(.93,s+.43*exp(-q*q*.28-h*.83));
 }
 void main(){
  vec2 p=(st-.5)*vec2(1.77778,1.);
  float a=length(p-vec2(.32*cos(.65*time),-.095));
  vec3 col=vec3(.017,.019,.023)+vec3(.137,.153,.180)*exp(-a*a*2.6);
  float b=dot(p,vec2(-.38,.9))-.21*sin(.95*time);
  col+=vec3(.076,.089,.103)*exp(-9.*b*b);
  col*=.88-.42*p.y;
  if(idx==0.)col*=.38;
  if(idx==1.)col*=.55;
  if(idx==2.)col*=1.09;
  if(idx==4.)col=col*.6+vec3(.21,.063,.009)*exp(-a*a*3.);
  if(idx==5.||idx==6.)col=vec3(.026,.018,.025)+vec3(.167,.041,.012)*exp(-a*a*4.)+vec3(.107,.026,.007)*energy*exp(-p.y*p.y*13.);
  if(idx>=7.){
    vec3 d=normalize(rd);
    vec2 q=cameraPosition.xz+d.xz*((-.605-cameraPosition.y)/min(-.0001,d.y));
    float s=idx==8.?max(shadow(q-vec2(1.56,.59),.14*(1.-phase)),shadow(q-vec2(-1.56,-.53),.46*(1.-phase))):shadow(q,0.);
    col=mix(vec3(.80,.804,.807),vec3(1.,.993,.982),smoothstep(-1.,.75,p.x*.42+p.y*.9+.3*cos(2.*p.x+time*.36)));
    col*=1.-s;
    col+=.018*exp(-dot(p,p)*3.);
  }
  if(idx==6.){
     float blaze=smoothstep(20.04,20.49,time);
     float sweep=exp(-pow(abs(p.x+1.45-2.3*blaze)*1.77,2.));
     col+=blaze*blaze*(vec3(.73,.60,.51)+vec3(.7,.43,.26)*sweep);
  }
  col+=.011*(dust(gl_FragCoord.xy)-.5);
  vec3 v=pow(max(vec3(0.),col),vec3(2.18));
  gl_FragColor=vec4(v/max(.065,1.-.985*dot(v,vec3(.21,.72,.07))),1.);
 }`
    })
  )
  sky.frustumCulled = false
  sky.renderOrder = -300
  s.add(sky)
  return (t) => {
    const { i, e } = scene(t)
    v.idx.value = i
    v.phase.value = e
  }
}
// 空间声场。沿每根曲线成对取样，屏幕法向只决定丝线宽度，深度仍取自三维轨迹。
export function waves(T, s, shared) {
  const pulse = { value: 0 },
    act = { value: 0 }
  const vs = `
 uniform float time,act,pulse;
 varying float across,power,hue,hot;
 #define TAU 6.283185307
 vec3 form(float a,float b){
    if(act<.5){
      float phi=TAU*a,t=time-15.24;
      float r=1.7+b*5.6;
      float w=exp(-.6*b)*sin(11.*b+3.*sin(phi*2.+b*4.-t)-t*7.);
      float h=.05+(.33+.22*sin(phi*3.+t*2.))*w+.26*sin(phi+4.*b+t*2.);
      h+=.16*cos(8.*phi+15.*b-3.*t)*b;
      h*=smoothstep(-.08,.28,b);
      return vec3(sin(phi)*r,h,cos(phi)*r);
    }
    float t=time-17.,x=(a-.5)*15.;
    float twist=x*.72+3.4*b+.94*t;
    float h=.5*sin(1.9*x+b*4.-2.5*t)+.37*sin(x*2.6-b*5.+1.38*t);
    float amp=.34+1.26*pow(abs(sin(.48*x+.4*t-.15)),1.8);
    float y=amp*(.9*sin(twist)+.32*h)+.18*cos(4.*x+7.*b+t)*(b*b);
    y+=.27*sin(1.3*x+3.*t)+.25*sin(b*3.14)+.04*x;
    float z=1.84*cos(twist)+.38*h+.6*sin(x*1.14-t);
    return vec3(x,y-.38,z);
 }
 void main(){
   float u=position.x,b=position.y;
   across=position.z;
   vec3 p=form(u,b);
   vec4 clip=projectionMatrix*viewMatrix*vec4(p,1.);
   vec4 p2=projectionMatrix*viewMatrix*vec4(form(u+.0004,b),1.);
   vec2 dir=normalize((p2.xy/p2.w-clip.xy/clip.w)*vec2(1.77778,1.));
   float t=time-15.22;
   float m=fract(129.*b);
   float v=sin(14.*b+u*TAU*4.-time*3.1);
   float w=act<.5?.022:.024;
   float rnd=fract(b*647.742);
   float spark=pow(max(0.,cos(44.*u-time*6.+b*28.)),20.);
   hue=.5+.5*v;
   if(act<.5){
      float ripple=cos((b*2.05-t)*12.56);
      hot=pow(max(0.,ripple),8.);
      power=(.07+hot*.8+.09*spark)*smoothstep(b*.62,.12+b*.62,t)*(1.-smoothstep(.72,1.,b));
   }else{
      hot=pow(max(0.,v),5.);
      power=(.08+spark*.24+hot*.40+.18*rnd)*(.5+.5*sin(b*3.14));
      power*=.08+.92*smoothstep(.15,2.35,abs(p.x));
   }
   power*=1.14+1.43*rnd;
   w*=.65+.45*rnd+.24*hot;
   clip.xy+=vec2(-dir.y*.5625,dir.x)*position.z*w;
   gl_Position=clip;
 }`
  const fs = `
 varying float across,power,hue,hot;
 void main(){
  float a=abs(across);
  float x=power*(.85*exp(-9.*a*a)+.088*exp(-2.5*a*a));
  vec3 c=mix(vec3(1.,.055,.004),vec3(1.,.34,.075),hue)+hot*vec3(.53,.28,.24);
  gl_FragColor=vec4(c,x);
 }`
  function bundle(lines, steps) {
    const pos = [],
      idx = []
    for (let k = 0; k < lines; k++) {
      for (let j = 0; j <= steps; j++) {
        const n = pos.length / 3
        pos.push(j / steps, k / lines, -1, j / steps, k / lines, 1)
        if (j < steps) idx.push(n, n + 1, n + 2, n + 1, n + 2, n + 3)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    const mat = new T.ShaderMaterial({
      vertexShader: vs,
      fragmentShader: fs,
      uniforms: { ...shared, pulse, act },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide
    })
    mat.forceSinglePass = true
    const mesh = new T.Mesh(g, mat)
    mesh.frustumCulled = false
    mesh.renderOrder = 20
    s.add(mesh)
    return mesh
  }
  const rings = bundle(172, 384),
    ribbon = bundle(186, 480)
  return (t) => {
    act.value = t >= 17 ? 1 : 0
    rings.visible = t >= 15.23 && t < 17
    ribbon.visible = t >= 17 && t < 20.5
  }
}
