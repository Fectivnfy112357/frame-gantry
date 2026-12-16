import { WATER_WAVE_LIFE_SECONDS } from './environment/wave-window.ts'

/** 网格只求长波、冲击和实体接触。短波的解析坡度逐像素求值，开销与波源数量无关。 */
export const WATER_VERT = `
uniform float uPhase;
#ifdef FG_CONTACTS
uniform highp sampler2D uContacts;
uniform vec2 uWaterHalfSize;
#endif
#ifdef FG_IMPACTS
uniform vec4 uImpacts[FG_IMPACTS];
#endif
uniform float uAmp;
uniform float uWaveLength;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vAeration;
void main(){
  vec3 p = position;
  vAeration = 0.0;
  float k1 = 6.2831853 / uWaveLength;
  float h = sin(p.x * k1 + uPhase) * uAmp + sin((p.z * 1.37 + p.x * 0.41) * k1 + uPhase * 1.7) * uAmp * 0.5;
  float dhdx = cos(p.x * k1 + uPhase) * uAmp * k1;
  float dhdz = cos((p.z * 1.37 + p.x * 0.41) * k1 + uPhase * 1.7) * uAmp * 0.5 * k1 * 1.37;
  dhdx += dhdz * (0.41 / 1.37);
#ifdef FG_IMPACTS
  for(int i=0;i<FG_IMPACTS;i++){
    vec4 e = uImpacts[i];
    if(e.z < 0.0 || e.z >= ${WATER_WAVE_LIFE_SECONDS.toFixed(1)}) continue;
    vec2 delta=p.xz-e.xy;
    float d=length(delta);
    // 深水重力波相速 sqrt(g/k)，初始冲击叠加快速衰减的径向速度。
    float burst=min(1.,e.w*7.);
    float front=d-sqrt(9.81/11.)*e.z-.58*burst*(1.-exp(-3.*e.z));
    if(abs(front)>2.4 && d>2.4) continue;
    float envelope=e.w*exp(-3.2*front*front-1.5*e.z)/sqrt(1.+2.*d);
    float crest=exp(-18.0*front*front-1.6*e.z);
    float plume=exp(-2.6*d*d/(0.14+e.z)-1.75*e.z);
    vAeration+=burst*(.72*crest+2.0*plume);
    h+=cos(front*11.0)*envelope;
    vec2 slope=delta/max(d,0.0001)*envelope*(-11.0*sin(front*11.0)-(6.4*front+1./(1.+2.*d))*cos(front*11.0));
    dhdx+=slope.x; dhdz+=slope.y;
  }
#endif
#ifdef FG_CONTACTS
  vec3 wp0=(modelMatrix*vec4(p,1.0)).xyz;
  mat4 waterLocal=inverse(modelMatrix);
  for(int i=0;i<textureSize(uContacts,0).x;++i){
    vec4 e=texelFetch(uContacts,ivec2(i,0),0);
    vec2 contactXZ=(waterLocal*vec4(e.xyz,1.0)).xz;
    if(any(greaterThan(abs(contactXZ),uWaterHalfSize)))continue;
    float immersion=wp0.y-e.y;
    if(e.w==0.0 || immersion<0.0 || immersion>=0.5)continue;
    vec2 delta=wp0.xz-e.xz;
    float d=length(delta);
    float envelope=0.055*exp(-3.0*d*d)*(1.0-smoothstep(0.0,0.5,immersion));
    vAeration+=envelope*12.0;
    float phase=12.0*d-3.0*uPhase;
    h+=cos(phase)*envelope;
    vec2 slope=delta/max(d,0.0001)*envelope*(-12.0*sin(phase)-6.0*d*cos(phase));
    dhdx+=slope.x; dhdz+=slope.y;
  }
#endif
  p.y += h;
  vNormalW = vec3(-dhdx, 1.0, -dhdz);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

export const WATER_FRAG = `
uniform vec3 uColor;
uniform vec3 uSun;
uniform vec3 uSunColor;
uniform float uPhase;
uniform float uAmp;
uniform float uWaveLength;
#ifdef FG_PLANAR
uniform sampler2D uMirror;
uniform mat4 uMirrorVP;
#endif
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vAeration;

float cell(vec2 p) {
  vec3 r=fract(p.xyx*vec3(0.1031,0.11369,0.13787));
  r+=dot(r,r.yzx+19.19);
  return fract((r.x+r.y)*r.z);
}

// Hermite 插值的值与偏导。纹理足迹超过一个噪声单元时收敛到均值，避免远处闪烁。
vec3 ripples(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  float a=cell(i), b=cell(i+vec2(1.,0.)), c=cell(i+vec2(0.,1.)), d=cell(i+1.);
  vec2 t=f*f*(3.-2.*f);
  float k=a-b-c+d;
  float h=mix(a,b,t.x)+(c-a+k*t.x)*t.y;
  vec2 dh=6.*f*(1.-f)*(vec2(b-a,c-a)+k*t.yx);
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  return mix(vec3(h,dh),vec3(.5,0.,0.),smoothstep(.36,1.2,footprint));
}

void main(){
  vec2 p=vWorld.xz/uWaveLength;
  vec3 swell=ripples(p*vec2(1.7,3.4)+uPhase*vec2(.31,-.43));
  vec3 chop=ripples(p*vec2(6.,8.)+uPhase*vec2(-.63,.52));
  vec3 capillary=ripples(p*19.-uPhase*.89);
  float slope=min(.14,4.5*uAmp/uWaveLength);
  vec2 fine=swell.yz*vec2(.55,1.)+chop.yz*vec2(.48,.64)+capillary.yz*.32;
  vec3 n=normalize(vNormalW-vec3(fine.x,0.,fine.y)*slope);
  vec3 view=normalize(cameraPosition-vWorld);
  float grazing=1.-clamp(dot(n,view),0.,1.);
  float fresnel=.021+.979*pow(grazing,5.);
  vec3 outgoing=reflect(-view,n);
  float solar=clamp(dot(outgoing,uSun),0.,1.);
  float glint=pow(solar,96.)*.38+pow(solar,560.)*1.25;
  float light=clamp(dot(n,uSun),0.,1.);
  vec3 col=uColor*(.48+.32*light+.22*(swell.x-.5)*smoothstep(0.,.06,slope));
#ifdef FG_PLANAR
  vec4 clip=uMirrorVP*vec4(vWorld,1.);
  if(clip.w>0.){
    // 用平面镜摄影视角投影反射方向的变化，避免沿固定屏幕轴扭曲。
    vec3 deviation=outgoing-reflect(-view,vec3(0.,1.,0.));
    vec4 offset=uMirrorVP*vec4(deviation,0.);
    vec2 ndc=clip.xy/clip.w;
    vec2 shift=(offset.xy-ndc*offset.w)*.045;
    vec2 uv=ndc*.5+.5+shift/(1.+10.*length(shift));
    vec2 edge=min(uv,1.-uv);
    float coverage=smoothstep(0.,.022,min(edge.x,edge.y));
    vec3 mirror=texture2D(uMirror,clamp(uv,0.,1.)).rgb;
    float reflectance=.23+.73*sqrt(fresnel);
    col=mix(col,mirror,coverage*reflectance);
  }
#endif
  col+=uSunColor*glint*smoothstep(0.,.14,light);
  float grain=ripples(p*52.+uPhase*1.6).x;
  float bubbles=chop.x*.23+capillary.x*.35+grain*.42;
  float foam=clamp(vAeration*(.13+1.65*smoothstep(.34,.69,bubbles)),0.,.96);
  vec3 froth=mix(uColor,vec3(1.),.88)*(.53+.6*light*uSunColor);
  gl_FragColor=vec4(mix(col,froth,foam),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`
