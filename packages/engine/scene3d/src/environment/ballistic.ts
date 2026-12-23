import { rngStream } from '@framegantry/det'

type V = readonly [number, number, number]
type Emitter = {
  id: string
  seed: number
  count: number
  startSeconds: number
  spreadSeconds: number
  lifeSeconds: number
  origin: V
  extent: V
  velocity: V
  jitter: V
  gravity: number
  radius: number
  color: string
  opacity: number
  groundY?: number
  restitution?: number
  impact?: { count: number; lifeSeconds: number; speed: number; radius: number; color: string }
}
type Input = { maxInstances: number; maxBytes: number; emitters: readonly Emitter[] }

// 每个实例十个浮点数。接触解只依赖初始纵向速度与高度，水平风场无需重建缓冲。
const quad = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]
const vertex = /* glsl */ `
attribute vec3 launch,velocity;
attribute vec4 timing;
uniform float seconds,gravity,groundY,restitution;
uniform vec2 wind,radii;
varying vec2 coord;
varying float progress,child;
void main(){
  coord=position.xy;
  float t=seconds-timing.x;
  child=step(0.,timing.w);
  progress=0.;
  if(t<0.||t>=timing.y){gl_Position=vec4(2.,2.,2.,1.);return;}
  progress=t/timing.y;
  vec3 p=launch+velocity*t;
  p.xz+=wind*(t+max(0.,timing.w));
  p.y-=.5*gravity*t*t;
  if(t>=timing.z){
    float after=t-timing.z;
    float rebound=(gravity*timing.z-velocity.y)*restitution;
    p.y=groundY+after*(rebound-.5*gravity*after);
  }
  vec4 eye=modelViewMatrix*vec4(p,1.);
  eye.xy+=coord*mix(radii.x,radii.y,child);
  gl_Position=projectionMatrix*eye;
}
`
const fragment = /* glsl */ `
varying vec2 coord;
varying float progress,child;
uniform vec3 primaryTint,impactTint;
uniform float opacity;
void main(){
  float coverage=1.-smoothstep(.25,1.,dot(coord,coord));
  if(coverage<=0.)discard;
  gl_FragColor=vec4(mix(primaryTint,impactTint,child),coverage*opacity*(1.-smoothstep(.5,1.,progress)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`
function fail(detail: string): never {
  throw Error('E_BALLISTIC_PARTICLES: ' + detail)
}
const finite = (v: number) => Number.isFinite(v) && Number.isFinite(Math.fround(v))
const positive = (v: number) => finite(v) && Math.fround(v) > 0
const count = (v: number) => Number.isSafeInteger(v) && v > 0
const color = (v: string) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const vector = (v: V) => Array.isArray(v) && v.length === 3 && finite(v[0]) && finite(v[1]) && finite(v[2])
function plan(input: Input) {
  if (
    !input ||
    !count(input.maxInstances) ||
    !count(input.maxBytes) ||
    !Array.isArray(input.emitters) ||
    !input.emitters.length
  )
    fail('limits')
  const ids = new Set<string>()
  let instances = 0
  for (const e of input.emitters as readonly Emitter[]) {
    if (
      !e ||
      typeof e.id !== 'string' ||
      !e.id.trim() ||
      ids.has(e.id) ||
      !Number.isSafeInteger(e.seed) ||
      !count(e.count)
    )
      fail('identity or count')
    ids.add(e.id)
    if (
      !finite(e.startSeconds) ||
      !finite(e.spreadSeconds) ||
      e.spreadSeconds < 0 ||
      !positive(e.lifeSeconds) ||
      !positive(e.gravity) ||
      !positive(e.radius) ||
      !color(e.color) ||
      !finite(e.opacity) ||
      e.opacity < 0 ||
      e.opacity > 1
    )
      fail(e.id + ' timing or appearance')
    if (
      !vector(e.origin) ||
      !vector(e.velocity) ||
      !vector(e.extent) ||
      !vector(e.jitter) ||
      e.extent.some((v) => v < 0) ||
      e.jitter.some((v) => v < 0)
    )
      fail(e.id + ' launch')
    if (
      e.groundY === undefined
        ? e.restitution !== undefined || e.impact !== undefined
        : !finite(e.groundY) || e.origin[1] - e.extent[1] < e.groundY
    )
      fail(e.id + ' ground')
    if (e.restitution !== undefined && (!finite(e.restitution) || e.restitution < 0 || e.restitution > 1))
      fail(e.id + ' restitution')
    const m = e.impact
    if (
      m !== undefined &&
      (!m ||
        !count(m.count) ||
        !positive(m.lifeSeconds) ||
        !positive(m.speed) ||
        !positive(m.radius) ||
        !color(m.color))
    )
      fail(e.id + ' impact')
    instances += e.count * (1 + (m?.count ?? 0))
  }
  const bytes = 4 * (instances * 10 + input.emitters.length * quad.length)
  if (
    !Number.isSafeInteger(bytes) ||
    instances > input.maxInstances ||
    bytes > input.maxBytes ||
    instances > 2147483647
  )
    fail('budget')
  return { instances, bytes }
}

function prepare(e: Emitter) {
  const m = e.impact,
    n = e.count * (1 + (m?.count ?? 0))
  const launch = new Float32Array(n * 3),
    velocity = new Float32Array(n * 3),
    timing = new Float32Array(n * 4)
  const random = rngStream(e.seed, 'particles:' + e.id)
  const g = e.gravity,
    bounce = e.restitution ?? 0
  for (let i = 0; i < e.count; i++) {
    const j = i * 3
    for (const k of [0, 1, 2] as const) {
      launch[j + k] = e.origin[k] + e.extent[k] * (2 * random.at(i * 7 + k) - 1)
      velocity[j + k] = e.velocity[k] + e.jitter[k] * (2 * random.at(i * 7 + k + 3) - 1)
    }
    const born = e.startSeconds + e.spreadSeconds * random.at(i * 7 + 6)
    const vy = velocity[j + 1]!,
      height = Math.max(0, launch[j + 1]! - (e.groundY ?? 0))
    const speed = Math.sqrt(vy * vy + 2 * g * height)
    // 初速向下时用等价的根，避免速度很大时两个近似数相减。
    const hit = e.groundY === undefined ? e.lifeSeconds : vy < 0 ? (2 * height) / (speed - vy) : (vy + speed) / g
    const life = Math.min(e.lifeSeconds, hit + (2 * speed * bounce) / g)
    timing.set([born, life, Math.min(hit, life), -1], i * 4)
    if (!m || hit >= e.lifeSeconds) continue
    for (let k = 0; k < m.count; k++) {
      const q = e.count + i * m.count + k,
        angle = random.at(e.count * 7 + 2 * q) * Math.PI * 2
      const y = 0.2 + 0.8 * random.at(e.count * 7 + 2 * q + 1)
      const lateral = m.speed * Math.sqrt(1 - y * y)
      launch.set([launch[j]! + velocity[j]! * hit, e.groundY!, launch[j + 2]! + velocity[j + 2]! * hit], q * 3)
      velocity.set([lateral * Math.cos(angle), m.speed * y, lateral * Math.sin(angle)], q * 3)
      const end = Math.min(m.lifeSeconds, (2 * m.speed * y) / g)
      timing.set([born + hit, end, end, hit], q * 4)
    }
  }
  if (!launch.every(finite) || !velocity.every(finite) || !timing.every(finite)) fail('sample overflow')
  return { launch, velocity, timing, n }
}

export function mountedParticles(T: any, readScene?: () => unknown, retain?: (r: { dispose(): void }) => void) {
  return (input: Input) => {
    const scene = readScene?.() as any
    if (!scene || !retain) return fail('inactive owner')
    const usage = plan(input)
    const object = new T.Group()
    object.visible = false
    const seconds = { value: 0 },
      wind = { value: new T.Vector2() }
    const resources = new Set<any>(),
      lease = new T.EventDispatcher()
    let disposed = false,
      lost = false
    function dispose() {
      if (disposed) return
      disposed = true
      object.removeEventListener('removed', dispose)
      object.removeFromParent()
      for (const r of resources) r.dispose()
      object.clear()
      lease.dispatchEvent({ type: 'dispose' })
    }
    try {
      for (const e of input.emitters) {
        const { launch, velocity, timing, n } = prepare(e)
        const geometry = new T.InstancedBufferGeometry()
        resources.add(geometry)
        geometry.setAttribute('position', new T.Float32BufferAttribute(quad, 3))
        geometry.setAttribute('launch', new T.InstancedBufferAttribute(launch, 3))
        geometry.setAttribute('velocity', new T.InstancedBufferAttribute(velocity, 3))
        geometry.setAttribute('timing', new T.InstancedBufferAttribute(timing, 4))
        geometry.instanceCount = n
        const material = new T.ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: fragment,
          transparent: true,
          depthWrite: false,
          uniforms: {
            seconds,
            wind,
            gravity: { value: e.gravity },
            groundY: { value: e.groundY ?? 0 },
            restitution: { value: e.restitution ?? 0 },
            primaryTint: { value: new T.Color(e.color) },
            impactTint: { value: new T.Color(e.impact?.color ?? e.color) },
            opacity: { value: e.opacity },
            radii: { value: new T.Vector2(e.radius, e.impact?.radius ?? e.radius) }
          }
        })
        resources.add(material)
        const mesh = new T.Mesh(geometry, material)
        mesh.frustumCulled = false
        object.add(mesh)
      }
      object.addEventListener('removed', dispose)
      // 宿主可能在归还租约前已遍历并释放树内资源。仅清理尚未释放的部分。
      for (const r of resources) {
        function released() {
          lost = true
          resources.delete(r)
          r.removeEventListener('dispose', released)
        }
        r.addEventListener('dispose', released)
      }
      scene.add(object)
      retain(Object.assign(lease, { dispose }))
      return {
        object,
        usage: () => ({ ...usage }),
        dispose,
        drawAt(time: number, velocity: V = [0, 0, 0]) {
          if (disposed || lost || object.parent !== scene || readScene?.() !== scene) fail('inactive owner')
          if (!finite(time) || !vector(velocity)) fail('time or wind')
          seconds.value = time
          wind.value.set(velocity[0], velocity[2])
          object.visible = true
        }
      }
    } catch (error) {
      dispose()
      throw error
    }
  }
}
