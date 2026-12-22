import { prepareContourSpans } from '@framegantry/det'
import { effectCapacity } from '../shot-capacity.ts'
import { cutRegistration, type CutSurface, type MarkBinding } from './cut-registration.ts'
import type { InstanceEffects, LensTrack } from '../shot-effects.ts'
import type { ThreeInstanceConfig } from './three.ts'
import { boundaryOf, inside, solidSurface, type XY } from './passage.ts'

type Cue = InstanceEffects['cuts'][number]
type Ring = { id: string; hole: boolean; parent: string | null; points: XY[] }
type Wall = { mesh: any; rings: XY[][] }
type Hooks = {
  add(extra: Partial<InstanceEffects['limits']>): void
  check(id: string): void
  opening(id: string, world?: any): Wall
  witness(id: string, world: any, camera: any, frame: number, renderer: any, paint: () => void): void
  mark(id: string): MarkBinding
  device?: CutSurface
  at(t: LensTrack, f: number): number
}

export const transitionInputs = `
uniform int uTransition;
uniform sampler2D uSecond;
uniform sampler2D uMask;
uniform vec4 uBand;
uniform vec4 uTint;
uniform vec4 uAlignment;
uniform vec4 uCutBackground;
`
export const transitionColor = `
if (uTransition==1) {
  vec2 d=(vec2(vUv.x,1.0-vUv.y)-uBand.xy)*vec2(uTexel.y/uTexel.x,1.0);
  float q=dot(d,uBand.zw)/uTint.w;
  base.rgb+=uTint.xyz*exp(-q*q)*texture2D(uMask,vUv).r*base.a;
} else if(uTransition==2){
  base=mix(base,texture2D(uSecond,vUv),texture2D(uMask,vUv).r);
} else if(uTransition==3){
  float fence=texture2D(uMask,vUv).r;
  if(fence>=0.0 && (fence==0.0||texture2D(uDepth,vUv).x>fence))base=texture2D(uSecond,vUv);
} else if(uTransition==4){
  vec2 px=(vec2(vUv.x,1.0-vUv.y)/uTexel-uAlignment.zw);
  vec2 uv=mat2(uAlignment.x,uAlignment.y,-uAlignment.y,uAlignment.x)*px*uTexel;
  base=any(lessThan(uv,vec2(0.0)))||any(greaterThanEqual(uv,vec2(1.0))) ? uCutBackground : texture2D(uScene,vec2(uv.x,1.0-uv.y));
}`
function mask(
  values: Float32Array,
  width: number,
  height: number,
  rings: XY[][],
  grid: number,
  rule: 'evenodd' | 'nonzero'
) {
  values.fill(0)
  const scan = prepareContourSpans(rings, rule)
  const counts = new Float64Array(width)
  for (let j = 0; j < height; j++) {
    counts.fill(0)
    for (let t = 0; t < grid; t++) {
      if (
        !scan(j + (t + 0.5) / grid, (a, b) => {
          for (
            let x = Math.max(0, Math.ceil(a * grid - 0.5));
            x < Math.min(width * grid, Math.ceil(b * grid - 0.5));
            x++
          ) {
            const i = Math.floor(x / grid)
            counts[i] = counts[i]! + 1
          }
        })
      )
        throw Error('E_TRANSITION: invalid scanline')
    }
    for (let x = 0; x < width; x++) values[(height - 1 - j) * width + x] = counts[x]! / (grid * grid)
  }
}
const isolated = new WeakMap<object, object>()
export function registerHostView(root: object) {
  isolated.set(root, root)
}
export function createTransition(T: any, scene: any, cfg: ThreeInstanceConfig, h: Hooks) {
  const { cuts, limits } = cfg.effects!
  const { width, height } = cfg
  const views = new Map<string, any>(),
    layers = new Map<string, string>(),
    outputs = new Map<string, string>()
  const contours = new Map<string, { node: any; rings: Ring[] }>()
  const token = {}
  const registration = cutRegistration(T, scene, width, height, h, h.device)
  type Projection = ReturnType<typeof registration.prefetch>
  const alignment = new Map<
    Cue,
    { angle: number; scale: number; dx: number; dy: number; view: string; before: Projection; after: Projection }
  >()
  const size = width * height
  const two = cuts.some((c) => 'inputs' in c)
  const { residentBytes: bytes, scratchBytes, points } = effectCapacity(cfg.effects!, width, height)
  function invalid(message: string): never {
    throw Error('E_TRANSITION: ' + cfg.instancePath + ' ' + message)
  }
  if (
    !cfg.post.enabled ||
    cfg.post.sampling ||
    cfg.post.occlusionRadius ||
    cfg.post.glass ||
    !T.DataTexture ||
    !T.HalfFloatType ||
    !Number.isSafeInteger(bytes) ||
    bytes > limits.residentBytes ||
    scratchBytes > limits.scratchBytes ||
    points > limits.points
  )
    invalid('incompatible post or budget')
  if (
    two &&
    (cfg.captureAlpha || cfg.post.dof?.aperture || cfg.post.bloom.strength || cfg.effects!.views.some((v) => v.focus))
  )
    invalid('dual input requires a single opaque unblurred pass')
  const uniforms = {
    uTransition: { value: 0 },
    uSecond: { value: null as any },
    uMask: { value: null as any },
    uBand: { value: [0, 0, 0, 0] },
    uTint: { value: [0, 0, 0, 1] },
    uAlignment: { value: [1, 0, 0, 0] },
    uCutBackground: { value: [0, 0, 0, 0] }
  }
  let target: any, maskTexture: any, prepareMorph: any
  function ensureMask(): Float32Array {
    if (!maskTexture) {
      maskTexture = new T.DataTexture(new Float32Array(size), width, height, T.RedFormat, T.FloatType)
      uniforms.uMask.value = maskTexture
    }
    maskTexture.needsUpdate = true
    return maskTexture.image.data
  }
  function layer(id: string) {
    const key = layers.get(id) ?? invalid('missing layer ' + id)
    return views.get(key) ?? invalid('missing view ' + key)
  }
  function dual(c: Extract<Cue, { inputs: unknown }>) {
    const keys = c.inputs.map((i) => outputs.get(i.id) ?? invalid('image not registered ' + i.id))
    const [a, b] = keys.map(layer)
    if (a !== scene || b === scene || b.parent || isolated.get(b) !== token) invalid('expected isolated view')
    const resources = new Set<any>()
    a.traverse((o: any) => {
      if (o.isMesh) {
        resources.add(o.geometry)
        resources.add(o.material)
      }
    })
    b.traverse((o: any) => {
      if (o.isMesh && (resources.has(o.geometry) || resources.has(o.material))) invalid('shared secondary resources')
    })
    if (c.kind === 'portal' && c.views.some((v, i) => v.id !== layers.get(keys[i]!))) invalid('foreign portal input')
    return b
  }
  function project(ring: string, camera: any) {
    const { node, rings } = contours.get(ring) ?? invalid('missing rings ' + ring)
    let root = node
    while (root?.parent) root = root.parent
    if (root !== scene) invalid('foreign contour')
    node.updateWorldMatrix(true, false)
    return rings.map((r) => ({
      ...r,
      points: r.points.map(([x, y]) => {
        const p = new T.Vector3(x, y, 0).applyMatrix4(node.matrixWorld).project(camera)
        if (!(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) <= 1)) invalid('clipped contour')
        return { x: ((1 + p.x) * width) / 2, y: ((1 - p.y) * height) / 2 }
      })
    }))
  }
  function pose(camera: any) {
    return JSON.stringify([camera.matrixWorld.elements, camera.projectionMatrix.elements])
  }
  function align(c: Extract<Cue, { mode: 'alignCut' }>, camera: any) {
    camera.updateMatrixWorld(true)
    const observed = pose(camera)
    const before = registration.prefetch(c.from, c.cutFrame - 1, camera),
      after = registration.prefetch(c.to, c.cutFrame, camera)
    const scale = before.axis.length() / after.axis.length()
    const angle = Math.atan2(after.axis.cross(before.axis), after.axis.dot(before.axis))
    const mapped = after.a.clone().rotateAround(new T.Vector2(), angle).multiplyScalar(scale)
    const delta = before.a.clone().sub(mapped)
    alignment.set(c, { angle, scale, dx: delta.x, dy: delta.y, view: observed, before, after })
    console.info(
      '__renderSdk:alignment ' +
        JSON.stringify({
          instance: cfg.instancePath,
          before,
          after,
          scale,
          angle,
          delta,
          view: JSON.parse(observed),
          width,
          height
        })
    )
  }
  function opaque(world: any) {
    if (
      world.onBeforeRender !== T.Object3D.prototype.onBeforeRender ||
      world.onAfterRender !== T.Object3D.prototype.onAfterRender
    )
      invalid('uncontrolled view')
    if (world.fog || world.overrideMaterial || (world.background && !world.background.isColor))
      invalid('unsupported view')
    world.traverse((o: any) => {
      if (!o.material) return
      if (!solidSurface(T, o)) invalid('unsupported view surface')
    })
  }
  // 全局裁剪会将正好在平面上的墙三角形随机裁掉。只对其他实体启用局部裁剪。
  function clip(world: any, wall: Wall, view: any, clear: boolean) {
    const plane = new T.Plane(new T.Vector3(0, 0, 1), 0).applyMatrix4(wall.mesh.matrixWorld)
    const surfaces = new Set<any>()
    world.updateMatrixWorld(true)
    world.traverseVisible((o: any) => {
      if (!o.isMesh || o === wall.mesh || !o.layers.test(view.layers)) return
      if (o.material === wall.mesh.material) invalid('shared wall material')
      surfaces.add(o.material)
      if (!clear) return
      // 半空间分离证明。任一不相交面即可排除整个三角网格，否则保守拒绝。
      const p = o.geometry.attributes.position
      const q = new T.Vector3(),
        clip = new T.Vector4()
      let outside = 127
      for (let i = 0; i < p.count && outside; i++) {
        q.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld)
        const behind = plane.distanceToPoint(q) < 0
        q.applyMatrix4(view.matrixWorldInverse)
        clip.set(q.x, q.y, q.z, 1).applyMatrix4(view.projectionMatrix)
        outside &=
          (behind ? 1 : 0) |
          (q.z > 0 ? 2 : 0) |
          (-q.z > view.near ? 4 : 0) |
          (clip.x < -clip.w ? 8 : 0) |
          (clip.x > clip.w ? 16 : 0) |
          (clip.y < -clip.w ? 32 : 0) |
          (clip.y > clip.w ? 64 : 0)
      }
      if (!outside) invalid('foreground intersects near protection')
    })
    return <R>(draw: () => R) => {
      const saved = [...surfaces].map((m) => m.clippingPlanes)
      try {
        for (const m of surfaces) m.clippingPlanes = [plane]
        return draw()
      } finally {
        let i = 0
        for (const m of surfaces) m.clippingPlanes = saved[i++]
      }
    }
  }
  function portal(c: Extract<Cue, { kind: 'portal' }>, camera: any, second: any, data: Float32Array) {
    const a = h.opening(c.entrance.id),
      b = h.opening(c.exit.id, second)
    const mirrored = a.rings.map((r) => r.map(([x, y]) => [-x, y]).reverse())
    if (JSON.stringify(mirrored) !== JSON.stringify(b.rings)) invalid('unmatched openings')
    const inverse = a.mesh.matrixWorld.clone().invert()
    const map = b.mesh.matrixWorld.clone().multiply(new T.Matrix4().makeRotationY(Math.PI)).multiply(inverse)
    const next = camera.clone()
    const pose = map.clone().multiply(camera.matrixWorld)
    pose.decompose(next.position, next.quaternion, next.scale)
    next.updateMatrixWorld(true)
    const local = inverse.multiply(camera.matrixWorld).elements,
      p = camera.projectionMatrix.elements
    const eye = local[14]
    const speed = [-1, 1].flatMap((x) =>
      [-1, 1].map((y) => local[10] - (local[2] * (x + p[8])) / p[0] - (local[6] * (y + p[9])) / p[5])
    )
    if (!(Math.min(...speed) > 0)) invalid('viewport looks back at opening')
    const near = eye >= 0 && eye <= camera.near * Math.max(...speed)
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const x = ((2 * (i + 0.5)) / width - 1 + p[8]) / p[0],
          y = ((2 * (j + 0.5)) / height - 1 + p[9]) / p[5]
        const dz = local[2] * x + local[6] * y - local[10]
        if (!(dz < 0)) invalid('backward ray')
        if (eye <= 0) {
          data[j * width + i] = 0
          continue
        }
        const distance = -eye / dz
        const point: XY = [
          local[12] + distance * (local[0] * x + local[4] * y - local[8]),
          local[13] + distance * (local[1] * x + local[5] * y - local[9])
        ]
        const through = inside(point, a.rings[0]!) && !a.rings.slice(1).some((r) => inside(point, r))
        // 正投影深度只与入口贴图同域比较，接触平面上的实体优先。
        data[j * width + i] = through
          ? distance < camera.near
            ? 0
            : Math.min(1, (1 - p[10] + p[14] / distance) / 2 + 2 ** -23)
          : -1
      }
    return { next, primary: clip(scene, a, camera, near), other: clip(second, b, next, near) }
  }
  return {
    uniforms,
    sample: registration.sample,
    bindings: {
      pose: registration.pose,
      view(id: string, root: any, role: 'primary' | 'mapped') {
        h.check(id)
        if (
          views.has(id) ||
          !root?.isScene ||
          root.parent ||
          [...views.values()].includes(root) ||
          (root === scene ? role !== 'primary' : role !== 'mapped' || isolated.has(root))
        )
          invalid('invalid view ' + id)
        if (root !== scene) isolated.set(root, token)
        views.set(id, root)
      },
      layer(id: string, viewId: string, scope: 'full') {
        h.check(id)
        if (layers.has(id) || scope !== 'full' || !views.has(viewId)) invalid('expected isolated full view')
        layers.set(id, viewId)
      },
      output(id: string, layerId: string, phase: 'linear') {
        h.check(id)
        if (outputs.has(id) || phase !== 'linear' || !layers.has(layerId)) invalid('invalid image')
        outputs.set(id, layerId)
      },
      rings(id: string, node: any, records: Ring[]) {
        h.check(id)
        if (
          contours.has(id) ||
          !Array.isArray(records) ||
          !records.length ||
          !node?.isObject3D ||
          records.some((r) => typeof r.id !== 'string' || !r.id.trim() || typeof r.hole !== 'boolean') ||
          records[0]!.hole ||
          records[0]!.parent !== null ||
          records.slice(1).some((r) => !r.hole || r.parent !== records[0]!.id) ||
          new Set(records.map((r) => r.id)).size !== records.length
        )
          invalid('expected one root and named holes')
        const count = records.reduce((n, r) => n + r.points.length, 0)
        h.add({ vertices: count, residentBytes: 16 * count })
        boundaryOf({ outer: records[0]!.points, islands: records.slice(1).map((r) => r.points) })
        contours.set(id, { node, rings: structuredClone(records) })
      }
    },
    seal(morph: any, camera: any) {
      prepareMorph = morph
      for (const c of cuts) {
        if ('inputs' in c) {
          const second = dual(c)
          opaque(second)
          if (c.kind === 'portal') h.opening(c.exit.id, second)
          else if (
            !Number.isSafeInteger(c.grid * c.grid * size) ||
            c.grid * c.grid * size > limits.points ||
            !contours.has(c.from.id) ||
            !contours.has(c.to.id)
          )
            invalid('invalid contour or sample budget')
        } else if (layer(c.layer.id) !== scene) invalid('expected primary layer')
        if (c.kind === 'match' && c.mode === 'alignCut') align(c, camera)
        if (
          c.kind === 'leak' &&
          (!Object.hasOwn(cfg.tokens, c.tint.key) ||
            !/^#[\da-f]{6}$/i.test(cfg.tokens[c.tint.key]!) ||
            (c.mask && !contours.has(c.mask.id)))
        )
          invalid('invalid leak tint or mask')
      }
    },
    render(frame: number, camera: any, renderer: any, select: (target: any, name: string) => void, main: () => any) {
      // 首尾可分别直接捕获。实际提交时只查本侧锚点及机位，不借切点另一侧的现场状态。
      for (const [cut, fit] of alignment) {
        if (cut.kind !== 'match' || cut.mode !== 'alignCut' || (frame !== cut.cutFrame - 1 && frame !== cut.cutFrame))
          continue
        if (pose(camera) !== fit.view) invalid('alignment requires static camera')
        const before = frame < cut.cutFrame
        const draw = main
        main = () => registration.verify(before ? cut.from : cut.to, before ? fit.before : fit.after, camera, draw)
      }
      const c = cuts.find((c) => c.span[0] <= frame && c.span[1] > frame)
      uniforms.uTransition.value = 0
      uniforms.uSecond.value = null
      if (!c) return main()
      const saved = renderer.localClippingEnabled
      let primary: any
      try {
        if (c.kind === 'leak') {
          const data = ensureMask()
          if (c.mask) {
            const rings = project(c.mask.id, camera).map((r) => r.points.map(({ x, y }): XY => [x, y]))
            mask(data, width, height, rings, 1, 'evenodd')
          } else data.fill(1)
          const tint = new T.Color(cfg.tokens[c.tint.key]).multiplyScalar(h.at(c.gain, frame))
          const n = Math.hypot(...c.normalXY)
          uniforms.uBand.value = [...c.centerUV.map((t) => h.at(t, frame)), ...c.normalXY.map((x) => x / n)]
          uniforms.uTint.value = [tint.r, tint.g, tint.b, c.widthUV]
          uniforms.uTransition.value = 1
        } else if ('inputs' in c) {
          const second = dual(c)
          opaque(scene)
          opaque(second)
          const data = ensureMask()
          let view = camera.clone(),
            other: any
          if (c.kind === 'portal') {
            const result = portal(c, camera, second, data)
            view = result.next
            primary = result.primary
            if (renderer.clippingPlanes.length || saved) invalid('foreign clipping')
            renderer.localClippingEnabled = true
            other = result.other
            uniforms.uTransition.value = 3
          } else {
            const from = project(c.from.id, camera),
              to = project(c.to.id, camera)
            if (
              c.pairs.length !== from.length ||
              c.pairs.length !== to.length ||
              new Set(c.pairs.map((p) => p.fromRing)).size !== from.length ||
              new Set(c.pairs.map((p) => p.toRing)).size !== to.length
            )
              invalid('incomplete pairing')
            const pairs = c.pairs
              .map((p) => {
                const a = from.find((r) => r.id === p.fromRing),
                  b = to.find((r) => r.id === p.toRing)
                if (!a || !b || a.hole !== p.hole || b.hole !== p.hole) return invalid('mismatched hole')
                return { from: a.points, to: b.points, hole: p.hole, anchor: p.anchor }
              })
              .sort((a, b) => Number(a.hole) - Number(b.hole))
            const rings: XY[][] = prepareMorph(pairs)(h.at(c.progress, frame)).map((r: { x: number; y: number }[]) =>
              r.map(({ x, y }) => [x, y])
            )
            boundaryOf({ outer: rings[0]!, islands: rings.slice(1) })
            mask(data, width, height, rings, c.grid, c.rule)
            uniforms.uTransition.value = 2
          }
          target ??= new T.WebGLRenderTarget(width, height, { type: T.HalfFloatType })
          select(target, 'isolated transition view')
          const drawSecond = () => renderer.render(second, view)
          if (c.kind === 'portal') other(() => h.witness(c.exit.id, second, view, frame, renderer, drawSecond))
          else drawSecond()
          uniforms.uSecond.value = target.texture
        } else {
          const fit = alignment.get(c) ?? invalid('missing alignment')
          if (pose(camera) !== fit.view) invalid('alignment requires static camera')
          if (!cfg.captureAlpha && !scene.background?.isColor) invalid('alignment requires a solid clear color')
          if (!cfg.captureAlpha) uniforms.uCutBackground.value = [...scene.background.toArray(), 1]
          const remaining = 1 - h.at(c.release, frame)
          const a = -fit.angle * remaining,
            k = Math.pow(fit.scale, -remaining)
          uniforms.uAlignment.value = [Math.cos(a) * k, Math.sin(a) * k, fit.dx * remaining, fit.dy * remaining]
          uniforms.uTransition.value = 4
        }
        return primary ? primary(main) : main()
      } finally {
        renderer.localClippingEnabled = saved
      }
    },
    dispose() {
      registration.dispose()
      alignment.clear()
      target?.dispose()
      maskTexture?.dispose()
      for (const world of views.values())
        if (world !== scene) {
          isolated.delete(world)
          world.traverse((o: any) => {
            o.geometry?.dispose()
            o.material?.dispose?.()
          })
        }
      views.clear()
      outputs.clear()
      layers.clear()
      contours.clear()
    }
  }
}
