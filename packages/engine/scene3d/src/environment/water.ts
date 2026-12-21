import { ID, fail, int, isObject, onlyKeys, num, token, vec } from '../validate.ts'
import { centeredWaterFootprint } from './water-footprint.ts'
import { WATER_WAVE_LIFE_SECONDS } from './wave-window.ts'
import type { Vec3 } from '@framegantry/schema'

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
#include <fog_pars_vertex>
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
#ifdef FG_WATER_ROTATION
  vNormalW = mat3(modelMatrix) * vNormalW;
#endif
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
#ifdef USE_FOG
  vec4 mvPosition = viewMatrix * wp;
#endif
  #include <fog_vertex>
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
#include <fog_pars_fragment>
#ifdef USE_FOG
uniform vec3 uDirectFogColor;
#endif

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
  #if defined(USE_FOG) && defined(FG_PLANAR)
  vec3 reflectedColor=vec3(0.0);
  float mirrorWeight=0.0;
  #endif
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
#ifdef USE_FOG
    reflectedColor=mirror;
    mirrorWeight=coverage*reflectance;
#else
    col=mix(col,mirror,coverage*reflectance);
#endif
  }
#endif
  #if defined(USE_FOG) && defined(FG_PLANAR)
  col*=1.0-mirrorWeight;
  #endif
  col+=uSunColor*glint*smoothstep(0.,.14,light);
  float grain=ripples(p*52.+uPhase*1.6).x;
  float bubbles=chop.x*.23+capillary.x*.35+grain*.42;
  float foam=clamp(vAeration*(.13+1.65*smoothstep(.34,.69,bubbles)),0.,.96);
  vec3 froth=mix(uColor,vec3(1.),.88)*(.53+.6*light*uSunColor);
  vec3 outgoingLight=mix(col,froth,foam);
#ifdef USE_FOG
  // Same view-depth transfer as the host's Fog or FogExp2; scale just the
  // direct contribution. The virtual camera already fogged the mirror path.
  #ifdef FOG_EXP2
  float fogFactor=1.0-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
  #else
  float fogFactor=smoothstep(fogNear,fogFar,vFogDepth);
  #endif
  #ifdef FG_PLANAR
  float reflectedWeight=(1.0-foam)*mirrorWeight;
  outgoingLight=mix(outgoingLight,uDirectFogColor*(1.0-reflectedWeight),fogFactor)+reflectedColor*reflectedWeight;
  #else
  outgoingLight=mix(outgoingLight,uDirectFogColor,fogFactor);
  #endif
#endif
  gl_FragColor=vec4(outgoingLight,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const WATER_KEYS = [
  'reflection',
  'level',
  'size',
  'color',
  'amplitude',
  'wavelength',
  'angularSpeed',
  'segments',
  'rotation',
  'translation'
]

/** Horizontal, fixed-pivot motion distinct from the visual wave phase. */
export type WaterRotation = {
  initialYaw: number
  radiansPerSecond: number
  stationaryPoints: { id: string; point: Vec3; maxRoots: number }[]
}

function parseRotation(raw: unknown, where: string): WaterRotation {
  if (!isObject(raw)) fail('E_DOMAIN_WATER_MOTION', where, 'expected fixed-center yaw declaration')
  onlyKeys(raw, ['initialYaw', 'radiansPerSecond', 'stationaryPoints'], where)
  const initialYaw = num(raw.initialYaw, where + '/initialYaw', { min: -Math.PI, max: Math.PI })
  const radiansPerSecond = num(raw.radiansPerSecond, where + '/radiansPerSecond')
  return { initialYaw, radiansPerSecond, stationaryPoints: parseStationaryPoints(raw.stationaryPoints, where) }
}

function parseStationaryPoints(raw: unknown, where: string): WaterRotation['stationaryPoints'] {
  if (!Array.isArray(raw))
    fail('E_DOMAIN_WATER_MOTION', where + '/stationaryPoints', 'expected declared stationary world points')
  const seen = new Set<string>()
  const stationaryPoints = Array.from(raw, (entry, i) => {
    const path = where + '/stationaryPoints/' + i
    if (!isObject(entry)) fail('E_DOMAIN_WATER_MOTION', path, 'expected stationary point declaration')
    onlyKeys(entry, ['id', 'point', 'maxRoots'], path)
    const id = entry.id
    if (typeof id !== 'string' || !ID.test(id) || seen.has(id))
      fail('E_DOMAIN_WATER_MOTION', path + '/id', 'expected unique point identity')
    seen.add(id)
    return {
      id,
      point: vec(entry.point, 3, path + '/point') as Vec3,
      maxRoots: int(entry.maxRoots, path + '/maxRoots', 0, Number.MAX_SAFE_INTEGER)
    }
  })
  stationaryPoints.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return stationaryPoints
}

export type WaterTranslation = {
  offset: Vec3
  velocity: Vec3
  stationaryPoints: WaterRotation['stationaryPoints']
}

function parseTranslation(raw: unknown, where: string): WaterTranslation {
  if (!isObject(raw)) fail('E_DOMAIN_WATER_MOTION', where, 'expected bounded translation declaration')
  onlyKeys(raw, ['offset', 'velocity', 'stationaryPoints'], where)
  return {
    offset: vec(raw.offset, 3, where + '/offset') as Vec3,
    velocity: vec(raw.velocity, 3, where + '/velocity') as Vec3,
    stationaryPoints: parseStationaryPoints(raw.stationaryPoints, where)
  }
}

export interface WaterBodySpec {
  /** 水面世界高度（米） */
  level: number
  /** 水面平面尺寸 [x, z] */
  size: [number, number]
  color: string
  /** 波高与波长（世界单位）；默认值只影响观感，不影响确定性 */
  amplitude?: number
  wavelength?: number
  /** 角速度（弧度/秒）；相位 = 局部秒 × 它，不按视频帧数放大，不做跨帧累加 */
  angularSpeed: number
  segments?: number
  rotation?: WaterRotation
  translation?: WaterTranslation
}
export interface WaterChannelDemands {
  reflection?: { kind: 'planar'; id: string; scale?: number }
}

export function parseWaterAsset(
  raw: unknown,
  where: string
): { body: WaterBodySpec; channelDemands: WaterChannelDemands } {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'water must be an object')
  onlyKeys(raw, WATER_KEYS, where)
  const size = vec(raw.size, 2, where + '/size') as [number, number]
  size.forEach((axis, index) => num(axis, where + '/size/' + index, { positive: true }))
  const body: WaterBodySpec = {
    level: num(raw.level, where + '/level'),
    size,
    color: token(raw.color, where + '/color'),
    angularSpeed: num(raw.angularSpeed, where + '/angularSpeed', { positive: true })
  }
  const channelDemands: WaterChannelDemands = {}
  if (raw.reflection !== undefined) {
    const r = raw.reflection
    if (!isObject(r)) fail('E_SCENE_SHAPE', where + '/reflection', 'expected planar reflection')
    onlyKeys(r, ['kind', 'id', 'scale'], where + '/reflection')
    if (r.kind !== 'planar' || typeof r.id !== 'string' || !ID.test(r.id))
      fail('E_SCENE_SHAPE', where + '/reflection', 'expected planar reflection id')
    channelDemands.reflection = { kind: 'planar', id: r.id }
    if (r.scale !== undefined)
      channelDemands.reflection.scale = num(r.scale, where + '/reflection/scale', { positive: true, max: 1 })
  }
  if (raw.translation !== undefined && raw.rotation !== undefined)
    fail('E_DOMAIN_WATER_MOTION', where, 'translation and fixed-center rotation are mutually exclusive')
  if (raw.translation !== undefined) body.translation = parseTranslation(raw.translation, where + '/translation')
  if (raw.rotation !== undefined) body.rotation = parseRotation(raw.rotation, where + '/rotation')
  if (raw.amplitude !== undefined) body.amplitude = num(raw.amplitude, where + '/amplitude', { min: 0, max: 20 })
  if (raw.wavelength !== undefined) body.wavelength = num(raw.wavelength, where + '/wavelength', { positive: true })
  if (raw.segments !== undefined) body.segments = int(raw.segments, where + '/segments', 8, 256)
  return { body, channelDemands }
}

export function waterPhaseAt(seconds: number, angularSpeed: number) {
  if (!Number.isFinite(seconds) || !Number.isFinite(angularSpeed) || angularSpeed < 0)
    throw new Error('E_WATER_SURFACE: expected finite source seconds and angular speed')
  const phase = seconds * angularSpeed
  if (!Number.isFinite(phase)) throw new Error('E_WATER_SURFACE: phase overflow')
  return phase
}

interface PoseMatrix {
  readonly elements: ArrayLike<number>
}

type WaterPoint = readonly [x: number, z: number]

/**
 * Sparse CPU query for the rendered body's reference plane. Dense visual
 * displacement is not a collision surface. The owner supplies the composed
 * transform at the queried source time, never a copied transform in the asset.
 */
export function createWaterSurface(input: {
  size: readonly [number, number]
  angularSpeed: number
  poseAt(seconds: number): PoseMatrix
  groundAt?(worldXZ: WaterPoint, seconds: number, waterHeight: number): number | null
}) {
  const footprint = centeredWaterFootprint(input.size)
  const { angularSpeed, poseAt, groundAt } = input
  if (!Number.isFinite(angularSpeed) || angularSpeed < 0)
    throw new Error('E_WATER_SURFACE: expected a finite angular speed')
  function locate(worldXZ: WaterPoint, seconds: number) {
    if (!Number.isFinite(seconds) || !worldXZ.every(Number.isFinite))
      throw new Error('E_WATER_SURFACE: expected finite position and source seconds')
    const e = poseAt(seconds).elements
    const xx = e[0]!,
      xz = e[8]!,
      zx = e[2]!,
      zz = e[10]!
    const x0 = e[12]!,
      y0 = e[13]!,
      z0 = e[14]!
    const det = xx * zz - zx * xz
    if (
      ![xx, xz, zx, zz, x0, y0, z0, det].every(Number.isFinite) ||
      det === 0 ||
      e[1] !== 0 ||
      e[9] !== 0 ||
      e[3] !== 0 ||
      e[11] !== 0 ||
      e[15] !== 1
    )
      throw new Error('E_WATER_SURFACE: expected a horizontal nonsingular plane')
    const x = worldXZ[0] - x0,
      z = worldXZ[1] - z0
    return footprint.contains((zz * x - xz * z) / det, (xx * z - zx * x) / det) ? y0 : null
  }
  return {
    heightModel: 'still-level' as const,
    phaseAt: (seconds: number) => waterPhaseAt(seconds, angularSpeed),
    inDomain: (worldXZ: WaterPoint, seconds: number) => locate(worldXZ, seconds) !== null,
    heightAt: locate,
    depthAt(worldXZ: WaterPoint, seconds: number) {
      const height = locate(worldXZ, seconds)
      if (height === null || !groundAt) return null
      const ground = groundAt(worldXZ, seconds, height)
      if (ground === null) return null
      if (!Number.isFinite(ground)) throw new Error('E_WATER_SURFACE: invalid ground hit')
      return Math.max(0, height - ground)
    }
  }
}
