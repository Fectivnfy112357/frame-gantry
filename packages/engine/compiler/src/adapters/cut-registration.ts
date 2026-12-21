import type { InstanceEffects, LensTrack } from '../shot-effects.ts'
import { solidSurface } from './passage.ts'

export type CutPose = {
  span: [number, number]
  position: [LensTrack, LensTrack, LensTrack]
  rotationDeg?: [LensTrack, LensTrack, LensTrack]
}
export type CutSurface = { renderer: any; select: (target: object, name: string) => void }
export type MarkBinding = { object: any; local: number[]; fixed: boolean }
type Marks = Extract<InstanceEffects['cuts'][number], { mode: 'alignCut' }>['from']
type Inputs = {
  check(id: string): void
  mark(id: string): MarkBinding
  add(extra: Partial<InstanceEffects['limits']>): void
  at(track: LensTrack, frame: number): number
}
function reject(why: string): never {
  throw Error('E_ALIGNMENT: ' + why)
}
function validTrack(track: LensTrack, span: number[]) {
  if (!Array.isArray(track) || track.length < 2) return false
  return (
    track.every(
      (k, i) =>
        k &&
        Number.isFinite(k.frame) &&
        Number.isFinite(k.value) &&
        (i === 0 || track[i - 1]!.frame < k.frame) &&
        ['linear', 'smooth'].includes(k.ease)
    ) &&
    track[0]!.frame <= span[0]! &&
    track.at(-1)!.frame >= span[1]! - 1
  )
}

/** 单一姿态写者。实际绘制和离屏预取都只按同一条数值轨求值。 */
export function cutRegistration(T: any, scene: any, width: number, height: number, h: Inputs, device?: CutSurface) {
  const controls = new Map<any, { spec: CutPose; prior: string }>()
  const names = new Set<string>()
  const signature = (o: any) =>
    JSON.stringify([o.visible, o.position.toArray(), o.quaternion.toArray(), o.scale.toArray()])
  function pose(id: string, object: any, input: CutPose) {
    h.check(id)
    if (
      names.has(id) ||
      controls.has(object) ||
      object?.parent !== scene ||
      !object.matrixAutoUpdate ||
      !object.matrixWorldAutoUpdate
    )
      reject('expected independent scene child ' + id)
    const spec = structuredClone(input)
    const { span, position, rotationDeg } = spec
    if (
      Object.keys(spec).some((k) => !['span', 'position', 'rotationDeg'].includes(k)) ||
      !Array.isArray(span) ||
      span.length !== 2 ||
      !span.every(Number.isSafeInteger) ||
      span[0] < 0 ||
      span[0] >= span[1] ||
      [position, ...(rotationDeg !== undefined ? [rotationDeg] : [])].some(
        (tracks) => !Array.isArray(tracks) || tracks.length !== 3 || !tracks.every((t) => validTrack(t, span))
      )
    )
      reject('invalid pose ' + id)
    h.add({ residentBytes: 24 * [...position, ...(rotationDeg ?? [])].reduce((n, t) => n + t.length, 0) })
    names.add(id)
    controls.set(object, { spec, prior: signature(object) })
  }
  function apply(object: any, spec: CutPose, frame: number) {
    object.visible = frame >= spec.span[0] && frame < spec.span[1]
    object.position.set(...spec.position.map((t) => h.at(t, frame)))
    if (spec.rotationDeg) object.rotation.set(...spec.rotationDeg.map((t) => (h.at(t, frame) * Math.PI) / 180), 'XYZ')
    object.updateMatrix()
  }
  function sample(frame: number) {
    for (const [object, control] of controls) {
      if (
        object.parent !== scene ||
        !object.matrixAutoUpdate ||
        !object.matrixWorldAutoUpdate ||
        signature(object) !== control.prior
      )
        reject('competing pose writer at ' + frame)
      apply(object, control.spec, frame)
      control.prior = signature(object)
    }
  }
  function project(camera: any, marks: MarkBinding[], frame: number) {
    const [a, b] = marks.map(({ object, local }) => {
      const p = new T.Vector3(...local).applyMatrix4(object.matrixWorld).project(camera)
      if (!(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) <= 1)) reject('clipped mark at ' + frame)
      return new T.Vector2(((1 + p.x) * width) / 2, ((1 - p.y) * height) / 2)
    })
    const axis = b.clone().sub(a)
    if (!axis.length()) reject('coincident marks')
    return { frame, a, b, axis }
  }
  function proof<R>(world: any, camera: any, marks: MarkBinding[], paint: () => R) {
    const { renderer } = device ?? reject('no renderer')
    const submitted = new Set<any>()
    const original = renderer.renderBufferDirect
    if (typeof original !== 'function' || !renderer.info?.render) reject('no draw witness')
    try {
      renderer.renderBufferDirect = function (...args: any[]) {
        const [view, root, geometry, material, object] = args
        const n = renderer.info.render.calls
        const result = original.apply(this, args)
        if (
          view === camera &&
          root === world &&
          object?.isMesh &&
          object.geometry === geometry &&
          object.material === material &&
          renderer.info.render.calls === n + 1
        ) {
          for (let p = object; p; p = p.parent) submitted.add(p)
        }
        return result
      }
      const result = paint()
      if (marks.some((m) => !submitted.has(m.object))) reject('marker subtree was not submitted')
      return result
    } finally {
      renderer.renderBufferDirect = original
    }
  }
  let peak = 0,
    vertexPeak = 0,
    indexPeak = 0
  function prefetch(ids: Marks, frame: number, camera: any) {
    const { renderer, select } = device ?? reject('no renderer')
    const originals = ids.map((m) => h.mark(m.id))
    const roots = new Set<any>()
    for (const { object, fixed } of originals) {
      let root = object
      while (root?.parent && root.parent !== scene) root = root.parent
      if (root?.parent !== scene || fixed === controls.has(root) || (!fixed && object !== root))
        reject('expected a fixed or pose-driven root at ' + frame)
      roots.add(root)
    }
    let bytes = 0,
      vertices = 0,
      indices = 0
    for (const root of roots)
      T.Object3D.prototype.traverse.call(root, (o: any) => {
        if (
          !o.matrixAutoUpdate ||
          !o.matrixWorldAutoUpdate ||
          ![T.Group, T.Object3D, T.Mesh].includes(o.constructor) ||
          o.traverse !== T.Object3D.prototype.traverse
        )
          reject('unsupported subtree')
        if (o.isMesh) {
          const p = o.geometry.attributes.position,
            index = o.geometry.index
          if (
            !solidSurface(T, o) ||
            !p ||
            p.itemSize !== 3 ||
            p.normalized ||
            !(p.array instanceof Float32Array) ||
            (index && !(index.array instanceof Uint16Array || index.array instanceof Uint32Array))
          )
            reject('unsupported alignment mesh')
          bytes += 2 * (p.array.byteLength + (index?.array.byteLength ?? 0))
          vertices += p.count
          indices += index?.count ?? 0
        }
      })
    h.add({
      scratchBytes: Math.max(0, bytes - peak),
      vertices: Math.max(0, vertices - vertexPeak),
      indices: Math.max(0, indices - indexPeak)
    })
    peak = Math.max(peak, bytes)
    vertexPeak = Math.max(vertexPeak, vertices)
    indexPeak = Math.max(indexPeak, indices)
    const temporary = new T.Scene(),
      copies = new Map<any, any>()
    const view = camera.clone(false)
    view.updateMatrixWorld(true)
    const owned: any[] = []
    function own(item: any) {
      owned.push(item)
      return item
    }
    function copy(src: any) {
      const dst = src.isMesh
        ? new T.Mesh(own(new T.BufferGeometry()), own(new T.MeshBasicMaterial({ side: src.material.side })))
        : new T.Group()
      if (src.isMesh) {
        const g = src.geometry
        dst.geometry.setAttribute('position', new T.BufferAttribute(g.attributes.position.array.slice(), 3))
        if (g.index) dst.geometry.setIndex(new T.BufferAttribute(g.index.array.slice(), 1))
        dst.geometry.setDrawRange(g.drawRange.start, g.drawRange.count)
      }
      dst.position.copy(src.position)
      dst.quaternion.copy(src.quaternion)
      dst.scale.copy(src.scale)
      dst.layers.mask = src.layers.mask
      dst.visible = src.visible
      dst.frustumCulled = src.frustumCulled
      copies.set(src, dst)
      const control = controls.get(src)
      if (control) apply(dst, control.spec, frame)
      for (const child of src.children) dst.add(copy(child))
      return dst
    }
    // 不挂载组件或派发事件。临时图仅用于验证真实几何提交；保留的配准数据只有数值。
    const previous = renderer.getRenderTarget()
    try {
      scene.updateWorldMatrix(true, false)
      temporary.matrixAutoUpdate = false
      temporary.matrix.copy(scene.matrixWorld)
      for (const root of roots) temporary.add(copy(root))
      const marks = originals.map((m) => ({ ...m, object: copies.get(m.object) }))
      const target = own(new T.WebGLRenderTarget(width, height, { type: T.HalfFloatType }))
      select(target, 'alignment source')
      proof(temporary, view, marks, () => renderer.render(temporary, view))
      if (renderer.getRenderTarget() !== target) reject('lost offscreen target')
      return project(view, marks, frame)
    } finally {
      try {
        renderer.setRenderTarget(previous)
      } finally {
        for (const item of owned.reverse()) item.dispose()
        temporary.clear()
        copies.clear()
      }
    }
  }
  function verify<R>(ids: Marks, expected: ReturnType<typeof project>, camera: any, paint: () => R) {
    const marks = ids.map((m) => h.mark(m.id))
    const result = proof(scene, camera, marks, paint)
    const actual = project(camera, marks, expected.frame)
    if (JSON.stringify(actual) !== JSON.stringify(expected)) reject('adopted projection changed at ' + expected.frame)
    return result
  }
  return {
    pose,
    sample,
    prefetch,
    verify,
    dispose() {
      names.clear()
      controls.clear()
    }
  }
}
