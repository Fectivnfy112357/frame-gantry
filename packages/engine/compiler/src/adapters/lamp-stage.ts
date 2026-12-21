import {
  prepareStudioIntent,
  solveStudioLights,
  requireStudioSourceDistance
} from '@framegantry/scene3d/internal/studio'
import type { ThreeInstanceConfig } from './three.ts'
import type { LampCue } from '../shot-lamps.ts'
import { at, type mountOptics } from './optics.ts'

type Cards = Extract<LampCue, { kind: 'sweep' }>
type Shaft = Extract<LampCue, { kind: 'shaft' }>
export type Volume = { cue: Shaft; light: any }
type Card = { center: any; normal: any; right: any; up: any; tint: any; extent: any }
const fail = (reason: string): never => {
  throw Error('E_SHOT_LAMP: ' + reason)
}
const deg = Math.PI / 180

// 在锁定版物理着色器的已有镜面项上叠加矩形卡。卡无直射灯，反射锥按粗糙度平方展宽。
function reflection(count: number) {
  return `
struct FgCard {vec3 center;vec3 normal;vec3 right;vec3 up;vec3 tint;vec2 extent;};
uniform FgCard fgCards[${count}];
vec3 fgReflection(vec3 origin,vec3 eye,vec3 n,float roughness,vec3 f0){
  vec3 r=reflect(-eye,n);
  vec3 a=normalize(cross(r,abs(r.y)<0.91?vec3(0.,1.,0.):vec3(1.,0.,0.)));
  vec3 b=cross(r,a);
  vec3 result=vec3(0.);
  for(int i=0;i<${count};i++){
    FgCard card=fgCards[i];
    vec3 delta=card.center-origin;
    float plane=dot(delta,card.normal);
    if(plane>=0.)continue;
    float visible=0.;
    for(int k=0;k<32;k++){
      float phase=2.39996323*float(k);
      float u=(float(k)+0.5)/32.;
      float width=roughness*roughness*sqrt(u/(1.-u));
      vec3 dir=normalize(r+width*(a*cos(phase)+b*sin(phase)));
      float incidence=dot(dir,card.normal);
      if(incidence>=-0.000001||dot(dir,n)<=0.)continue;
      vec3 point=dir*(plane/incidence)-delta;
      vec2 uv=vec2(dot(point,card.right),dot(point,card.up));
      if(all(lessThanEqual(abs(uv),card.extent)))visible+=1./32.;
    }
    result+=card.tint*visible;
  }
  return result*mix(f0,vec3(1.),pow(1.-clamp(dot(n,eye),0.,1.),5.));
}
`
}

function installCards(cards: Card[], materials: Set<any>) {
  const cleanup: (() => void)[] = []
  const anchor = 'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;'
  const extra = `
    vec3 fgEye=normalize(inverseTransformDirection(vViewPosition,viewMatrix));
    vec3 fgPos=cameraPosition-inverseTransformDirection(vViewPosition,viewMatrix)*length(vViewPosition);
    vec3 fgN=normalize(inverseTransformDirection(normal,viewMatrix));
    totalSpecular+=fgReflection(fgPos,fgEye,fgN,material.roughness,material.specularColor);
  `
  if (cards.length)
    for (const material of materials) {
      const prior = material.onBeforeCompile,
        key = material.customProgramCacheKey
      material.onBeforeCompile = function (shader: any) {
        if (!shader.fragmentShader.includes(anchor)) fail('unsupported physical shader')
        shader.uniforms.fgCards = { value: cards }
        shader.fragmentShader = reflection(cards.length) + shader.fragmentShader.replace(anchor, extra + anchor)
      }
      material.customProgramCacheKey = () => key.call(material) + '/fg-card-' + cards.length
      material.needsUpdate = true
      cleanup.push(() => {
        material.onBeforeCompile = prior
        material.customProgramCacheKey = key
        material.needsUpdate = true
      })
    }
  return () => cleanup.forEach((fn) => fn())
}

function basis(T: any, matrix: any) {
  const [right, up, back] = [0, 1, 2].map((i) => new T.Vector3().setFromMatrixColumn(matrix, i).normalize())
  if (!(
    Math.abs(right.dot(up)) <= 1e-9 &&
    Math.abs(right.dot(back)) <= 1e-9 &&
    Math.abs(up.dot(back)) <= 1e-9 &&
    right.clone().cross(up).dot(back) > 1 - 1e-9
  ))
    fail('non-orthogonal basis')
  return { right, up, back }
}

export function mountLamps(T: any, scene: any, cfg: ThreeInstanceConfig, optics: ReturnType<typeof mountOptics>) {
  const lamps = cfg.effects!.lamps
  const lights = new Map<string, any>()
  const required = new Map<
    any,
    { target: any; volume?: { min: [number, number, number]; max: [number, number, number] } }
  >()
  const cards: Card[] = []
  let restore = () => {}
  let volume: Volume | undefined
  function source(name: string) {
    let lamp = lights.get(name)
    if (!lamp) {
      lamp = new T.DirectionalLight()
      lamp.name = 'shot-' + name
      lamp.shadow.mapSize.set(cfg.shadows.mapSize, cfg.shadows.mapSize)
      lamp.shadow.radius = cfg.shadows.softness * 4
      scene.add(lamp, lamp.target)
      lights.set(name, lamp)
    }
    return lamp
  }
  return {
    required,
    update(camera: any, frame: number, legacy: boolean) {
      required.clear()
      cards.length = 0
      volume = undefined
      for (const lamp of lights.values()) lamp.visible = false
      const active = lamps.filter((l) => frame >= l.span[0] && frame < l.span[1])
      const materials = new Set<any>()
      const view = basis(T, camera.matrixWorld)
      for (const cue of active) {
        if (cue.kind === 'shaft') continue
        if (legacy && cue.kind === 'studio') fail('competing key light')
        const node = optics.node(cue.target.id)
        for (let p = node; p; p = p.parent) if (!p.visible) fail('hidden target')
        if (!node.layers.test(camera.layers)) fail('invisible target')
        const target = optics.point(cue.target.id)
        const axes =
          cue.frameOfReference === 'world'
            ? basis(T, new T.Matrix4())
            : cue.frameOfReference === 'object'
              ? basis(T, node.matrixWorld)
              : view
        const world = (x: number, y: number, z: number) =>
          axes.right.clone().multiplyScalar(x).addScaledVector(axes.up, y).addScaledVector(axes.back, z).normalize()
        const direction = (yaw: number, pitch: number) => {
          const c = Math.cos(deg * pitch)
          return world(c * Math.sin(yaw * deg), Math.sin(pitch * deg), c * Math.cos(yaw * deg))
        }
        const color = cfg.tokens[cue.tint.key]
        if (!color || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)) return fail('missing tint ' + cue.tint.key)
        const gain = at(cue.gain as Parameters<typeof at>[0], frame) * cfg.light.key.intensity
        const place = (role: string, position: any, aim: any, tint: string, intensity: number, shadow: boolean) => {
          const light = source((cue.id ?? cue.kind) + '/' + role)
          light.visible = true
          light.layers.mask = camera.layers.mask
          light.shadow.camera.layers.mask = camera.layers.mask
          light.position.copy(position)
          light.target.position.copy(aim)
          light.color.set(tint)
          light.intensity = intensity
          light.castShadow = shadow
          if (shadow && (!cfg.shadows.enabled || !node.castShadow || !node.receiveShadow))
            fail('missing caster or receiver')
          if (shadow) required.set(light, { target: node })
        }
        if (cue.kind === 'studio') {
          const d = world(...cue.keyDirection)
          const intent = prepareStudioIntent({
            keyDirection: [d.dot(view.right), d.dot(view.up), d.dot(view.back)],
            sourceRange: cue.sourceRange,
            fillRatio: cue.fillRatio,
            rimRatio: cue.rimRatio
          })
          const box = new T.Box3().setFromObject(node, true)
          const rig = solveStudioLights(
            T,
            intent,
            { min: box.min.toArray(), max: box.max.toArray() },
            { right: view.right.toArray(), up: view.up.toArray(), back: view.back.toArray() },
            gain,
            { key: color, fill: cfg.light.fill.color, rim: color },
            cue.keyShadow
          )
          for (const l of rig)
            place(l.role, new T.Vector3(...l.position), new T.Vector3(...l.target), l.color, l.intensity, l.castShadow)
        } else if (cue.kind === 'rim') {
          const d = direction(
            at(cue.yawDeg as Parameters<typeof at>[0], frame),
            at(cue.pitchDeg as Parameters<typeof at>[0], frame)
          )
          if (d.dot(view.back) >= 0) fail('rim must be behind the subject')
          const pos = target.clone().addScaledVector(d, cue.distance)
          requireStudioSourceDistance('rim', [cue.distance, cue.distance], pos.distanceTo(target))
          place('rim', pos, target, color, gain, true)
        }
        const list = cue.kind === 'studio' ? (cue.cards ?? []) : cue.kind === 'sweep' ? [cue as Cards] : []
        for (const card of list) {
          const d = direction(
            at(card.yawDeg as Parameters<typeof at>[0], frame),
            card.pitchDeg ? at(card.pitchDeg as Parameters<typeof at>[0], frame) : 0
          )
          const right = axes.up.clone().cross(d)
          if (!(right.lengthSq() > 1e-12)) fail('degenerate card basis')
          right.normalize()
          const up = d.clone().cross(right)
          cards.push({
            center: target.clone().addScaledVector(d, card.distance),
            normal: d.negate(),
            right,
            up,
            extent: new T.Vector2(card.width / 2, card.height / 2),
            tint: new T.Color(color).multiplyScalar(gain)
          })
          node.traverseVisible((object: any) => {
            if (!object.isMesh) return
            for (const m of Array.isArray(object.material) ? object.material : [object.material]) {
              if (!m.isMeshStandardMaterial || m.onBeforeCompile !== T.Material.prototype.onBeforeCompile)
                fail('card target requires a native physical response')
              materials.add(m)
            }
          })
          if (!materials.size) fail('empty card target')
        }
      }
      for (const cue of active)
        if (cue.kind === 'shaft') {
          const light = lights.get(cue.source.id + '/' + cue.source.role)
          if (!light?.visible || !light.castShadow || !(light.intensity > 0)) fail('inactive shadow source')
          volume = { light, cue }
          const proof = required.get(light)
          if (!proof) return fail('unregistered shadow source')
          proof.volume = { min: [...cue.bounds[0]], max: [...cue.bounds[1]] }
        }
      restore = installCards(cards, materials)
      return volume
    },
    report() {
      const rows = []
      for (const [name, l] of lights)
        if (l.visible) {
          if (
            required.has(l) &&
            (!l.castShadow ||
              !l.shadow.map?.depthTexture ||
              !l.shadow.camera.layers.test(required.get(l)!.target.layers))
          )
            fail('missing shadow attachment ' + name)
          rows.push({
            name,
            position: l.position.toArray(),
            target: l.target.position.toArray(),
            gain: l.intensity,
            shadow: l.castShadow
          })
        }
      return { lights: rows, cards: cards.map((c) => ({ center: c.center.toArray(), normal: c.normal.toArray() })) }
    },
    restore() {
      restore()
      restore = () => {}
    },
    dispose() {
      restore()
      for (const lamp of lights.values()) {
        scene.remove(lamp, lamp.target)
        lamp.dispose()
      }
      lights.clear()
    }
  }
}
