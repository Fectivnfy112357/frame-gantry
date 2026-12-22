import type { LensTrack, ViewCue } from '../shot-effects.ts'
import { createTransition } from './transition.ts'
import type { CutSurface } from './cut-registration.ts'
import type { ThreeInstanceConfig } from './three.ts'
import type { CameraPose } from './box-effects.ts'
import { boundaryOf, preparePassage, verifyOpening, type Boundary } from './passage.ts'

export type PlanePoint = [number, number]
type Mark = ViewCue['aim']
type ThreeBudget = NonNullable<ThreeInstanceConfig['effects']>['limits']
type Focus = (spec: { focus: number; aperture: number; range: number }) => NonNullable<CameraPose['depthOfField']>
const rad = Math.PI / 180
export function at(track: LensTrack, frame: number) {
  const i = track.findIndex((k) => k.frame >= frame)
  if (i < 0) return track.at(-1)!.value
  const b = track[i]!
  if (i === 0 || b.frame === frame) return b.value
  const a = track[i - 1]!,
    s = (frame - a.frame) / (b.frame - a.frame)
  const t = a.ease === 'linear' ? s : s * s * (3 - 2 * s)
  return a.value * (1 - t) + b.value * t
}
function draft(c: any) {
  return JSON.stringify([
    c.position.toArray(),
    c.quaternion.toArray(),
    c.up.toArray(),
    c.near,
    c.far,
    c.fov,
    c.aspect,
    c.zoom,
    c.view,
    c.filmOffset,
    c.projectionMatrix.elements
  ])
}
type Evidence = {
  kind: string
  frame: number
  focus?: number
  target: number[]
  roll: number
  fov: number
  shift: number[]
  fraction?: number
}
/** 每个适配器持有独立的登记表。对象只在挂载后至销毁前有效，不从上一次绘制读取镜头姿态。 */
export function mountOptics(
  T: any,
  scene: any,
  componentCamera: any,
  cfg: ThreeInstanceConfig,
  add: (extra: Partial<ThreeBudget>) => void = () => {},
  device?: CutSurface
) {
  const { views, lamps, cuts } = cfg.effects!
  const initial = draft(componentCamera)
  const points = new Map<string, { object: any; local: number[]; fixed: boolean; initial?: number[] }>()
  type Wall = { mesh: any; rings: PlanePoint[][]; matrix?: number[]; snapshot?: () => boolean }
  const openings = new Map<string, Wall>()
  const paths = new Map<ViewCue, ReturnType<typeof preparePassage>>()
  function opening(id: string, world = scene, camera = componentCamera) {
    const wall = openings.get(id) ?? fail('missing opening ' + id)
    const { mesh, rings } = wall
    if (wall.snapshot && !wall.snapshot()) fail('wall geometry or material changed ' + id)
    const matrix = verifyOpening(T, mesh, rings, world, camera)
    if (!wall.matrix) {
      const { geometry, material } = mesh
      const valid = [geometry.attributes.position, geometry.index].map((attribute) => {
        const array = attribute?.array,
          data = array?.slice(),
          version = attribute?.version
        return (current: any) =>
          current === attribute &&
          current?.version === version &&
          current?.array === array &&
          (!array || (array.length === data.length && array.every((v: number, i: number) => v === data[i])))
      })
      wall.snapshot = () =>
        mesh.geometry === geometry &&
        mesh.material === material &&
        valid[0]!(geometry.attributes.position) &&
        valid[1]!(geometry.index)
      wall.matrix = matrix
    } else if (wall.matrix.some((v, i) => v !== matrix[i])) fail('opening moved ' + id)
    return wall
  }
  // 即便门面已在机位后侧，也显式提交同一实墙，让后验能区分裁剪与缺少绘制。
  function witness<R>(id: string, world: any, camera: any, frame: number, renderer: any, paint: () => R) {
    const { mesh } = opening(id, world, camera)
    const draw = renderer.renderBufferDirect,
      culled = mesh.frustumCulled
    if (typeof draw !== 'function' || !renderer.info?.render) fail('missing wall submission witness')
    const view = JSON.stringify([camera.matrixWorld.elements, camera.projectionMatrix.elements])
    let draws = 0
    try {
      mesh.frustumCulled = false
      renderer.renderBufferDirect = function (...args: any[]) {
        if (args[4] !== mesh || args[0] !== camera || args[1] !== world) return draw.apply(this, args)
        if (
          args[2] !== mesh.geometry ||
          args[3] !== mesh.material ||
          args[5] ||
          JSON.stringify([camera.matrixWorld.elements, camera.projectionMatrix.elements]) !== view
        )
          fail('foreign wall submission ' + id)
        opening(id, world, camera)
        const n = renderer.info.render.calls
        const result = draw.apply(this, args)
        if (renderer.info.render.calls !== n + 1) fail('missing wall triangles ' + id)
        draws++
        return result
      }
      const result = paint()
      if (draws !== 1) fail('expected one wall submission ' + id)
      console.info(
        '__renderSdk:opening ' +
          JSON.stringify({ instance: cfg.instancePath, id, frame, draws, view: JSON.parse(view) })
      )
      return result
    } finally {
      mesh.frustumCulled = culled
      renderer.renderBufferDirect = draw
    }
  }
  let live = true,
    sealed = false,
    focusAt: Focus
  let evidence: Evidence | undefined
  function fail(reason: string): never {
    throw Error('E_SHOT_VIEW: ' + cfg.instancePath + ' ' + reason)
  }
  function check(id: string) {
    if (!live || sealed || typeof id !== 'string' || !id.trim()) fail('late or empty registration ' + id)
  }
  function node(id: string) {
    const item = points.get(id)
    if (!live || !item) return fail('missing point ' + id)
    let root = item.object
    while (root?.parent) root = root.parent
    if (root !== scene || !item.object?.isObject3D) fail('detached point ' + id)
    item.object.updateWorldMatrix(true, false)
    const m = item.object.matrixWorld.elements
    if (!m.every(Number.isFinite) || !item.object.matrixWorld.determinant()) fail('singular point ' + id)
    if (item.fixed) {
      if (!item.initial) item.initial = [...m]
      else if (item.initial.some((v, i) => v !== m[i])) fail('static point moved ' + id)
    }
    return item.object
  }
  function point(id: string) {
    const object = node(id)
    return new T.Vector3(...points.get(id)!.local).applyMatrix4(object.matrixWorld)
  }
  function requireStatic(id: string) {
    if (!points.get(id)?.fixed) fail('expected static point ' + id)
    return point(id)
  }
  function solve(cue: ViewCue, f: number, camera: any) {
    const { move, lens } = cue
    const aim = point(cue.aim.id)
    const position = new T.Vector3()
    if (move.kind === 'orbit') {
      const a = rad * at(move.yawDeg, f),
        e = rad * at(move.pitchDeg, f)
      position
        .set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
        .multiplyScalar(at(move.radius, f))
        .add(aim)
    } else if (move.kind === 'dolly') {
      position
        .set(...move.axis)
        .normalize()
        .multiplyScalar(at(move.distance, f))
        .add(aim)
    } else if (move.kind === 'whip') {
      position.set(...move.at)
      const zero = aim.clone().sub(position)
      if (!Math.hypot(zero.x, zero.z)) fail('invalid whip reference')
      const a = Math.atan2(zero.x, zero.z) + rad * at(move.yawDeg, f)
      const e = Math.atan2(zero.y, Math.hypot(zero.x, zero.z)) + rad * at(move.pitchDeg, f)
      if (!(Math.abs(e) < Math.PI / 2)) fail('invalid whip pitch')
      aim.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).add(position)
    } else {
      opening(move.opening.id)
      const path = paths.get(cue) ?? fail('missing passage proof')
      const state = path(at(move.progress, f))
      position.copy(state.position)
      aim.copy(state.target)
    }
    const forward = aim.clone().sub(position)
    if (!forward.lengthSq() || !Number.isFinite(forward.lengthSq())) fail('invalid aim')
    forward.normalize()
    const right = forward.clone().cross(new T.Vector3(0, 1, 0))
    if (!right.lengthSq()) fail('singular direction')
    right.normalize()
    const roll = cue.rollDeg ? at(cue.rollDeg, f) : 0
    const up = right
      .clone()
      .cross(forward)
      .applyAxisAngle(forward, -roll * rad)
    function depth(p: any): number {
      const z = p.dot(forward)
      if (!(z > camera.near && z < camera.far)) fail('anchor outside depth interval')
      return z
    }
    function offset(a: Mark) {
      return point(a.id).sub(position)
    }
    let fov: number
    if (lens.kind === 'fov') fov = at(lens.verticalDeg, f)
    else {
      const height = (m: Mark) => {
        const p = offset(m)
        return p.dot(up) / depth(p)
      }
      const ratio = Math.abs(height(lens.points[0]) - height(lens.points[1]))
      fov = (2 * Math.atan(ratio / (2 * lens.fraction))) / rad
      if (!(fov >= lens.fovRangeDeg[0] && fov <= lens.fovRangeDeg[1])) fail('height lock outside FOV range')
    }
    const pose: CameraPose = { position: position.toArray(), target: aim.toArray(), fov, roll, frame: f }
    let distance: number | undefined
    if (cue.focus) {
      const { from, to, mix, aperture, range } = cue.focus
      const a = depth(offset(from)),
        b = depth(offset(to)),
        u = at(mix, f)
      distance = u === 0 ? a : u === 1 ? b : 1 / ((1 - u) / a + u / b)
      pose.depthOfField = focusAt({ focus: distance, aperture, range })
    }
    const shift = cue.shift?.map((t) => at(t, f)) ?? [0, 0]
    evidence = { kind: move.kind, frame: f, focus: distance, target: [...pose.target], roll, fov, shift }
    return pose
  }
  const transition = cuts.length
    ? createTransition(T, scene, cfg, {
        check,
        opening,
        mark(id) {
          node(id)
          return points.get(id)!
        },
        at,
        witness,
        add,
        device
      })
    : undefined
  return {
    transition,
    node,
    point,
    paint<R>(frame: number, camera: any, renderer: any, draw: () => R) {
      const cue = views.find((v) => v.span[0] <= frame && frame < v.span[1])
      return cue?.move.kind === 'pass' ? witness(cue.move.opening.id, scene, camera, frame, renderer, draw) : draw()
    },
    bindings: {
      ...transition?.bindings,
      opening(id: string, mesh: any, boundary: Boundary) {
        check(id)
        if (openings.has(id) || [...openings.values()].some((w) => w.mesh === mesh)) fail('duplicate opening ' + id)
        if (!mesh?.geometry?.attributes?.position) fail('invalid opening ' + id)
        const { position } = mesh.geometry.attributes
        const budget = cfg.effects!.limits
        if (position.count > budget.vertices || (mesh.geometry.index?.count ?? position.count) > budget.indices)
          fail('opening budget exceeded')
        const count = boundary.outer.length + boundary.islands.reduce((n, r) => n + r.length, 0)
        add({
          vertices: position.count + count,
          indices: mesh.geometry.index?.count ?? position.count,
          residentBytes: 16 * count + 3 * (position.array.byteLength + (mesh.geometry.index?.array.byteLength ?? 0))
        })
        openings.set(id, { mesh, rings: boundaryOf(boundary) })
      },
      point(id: string, object: any, local: number[] = [0, 0, 0], fixed = false) {
        check(id)
        if (
          points.has(id) ||
          !Array.isArray(local) ||
          local.length !== 3 ||
          !local.every(Number.isFinite) ||
          typeof fixed !== 'boolean'
        )
          fail('invalid point ' + id)
        add({ points: 1, residentBytes: 24 + (fixed ? 16 * 8 : 0) })
        points.set(id, { object, local: [...local], fixed })
      }
    },
    seal(dof: Focus, morph: any) {
      if (!live || sealed) fail('invalid seal')
      sealed = true
      focusAt = dof
      for (const lamp of lamps) if (lamp.kind !== 'shaft') node(lamp.target.id)
      for (const v of views) {
        if (v.move.kind === 'pass' || v.move.kind === 'whip') requireStatic(v.aim.id)
        else node(v.aim.id)
        if (v.move.kind === 'pass') {
          const { mesh, rings } = opening(v.move.opening.id)
          paths.set(v, preparePassage(T, v, point(v.aim.id), mesh, rings, componentCamera))
        }
        if (v.focus) {
          node(v.focus.from.id)
          node(v.focus.to.id)
        }
        if (v.lens.kind === 'lockHeight') for (const m of v.lens.points) node(m.id)
      }
      transition?.seal(morph, componentCamera)
    },
    sample(f: number, camera: any) {
      if (!live || !sealed) fail('not sealed')
      transition?.sample(f)
      evidence = undefined
      const cue = views.find((v) => v.span[0] <= f && f < v.span[1])
      if (!cue) return
      if (initial !== draft(componentCamera)) fail('competing camera draft at ' + f)
      return solve(cue, f, camera)
    },
    project(camera: any) {
      if (!evidence) return
      const [x, y] = evidence.shift
      if (x || y) camera.setViewOffset(cfg.width, cfg.height, -x! * cfg.width, -y! * cfg.height, cfg.width, cfg.height)
      camera.updateMatrixWorld(true)
      const f = evidence.frame
      const lens = views.find((v) => v.span[0] <= f && f < v.span[1])!.lens
      if (lens.kind === 'lockHeight') {
        const projected = lens.points.map((m) => point(m.id).project(camera))
        if (projected.some((p) => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > 1))
          fail('lock mark outside viewport')
        const measured = Math.abs(projected[0].y - projected[1].y) / 2
        if (Math.abs(measured - lens.fraction) > 64 * Number.EPSILON) fail('height lock missed')
        evidence.fraction = measured
      }
    },
    report(camera: any, frame: number) {
      if (!evidence) return
      if (evidence.frame !== frame) fail('stale view')
      console.info(
        '__renderSdk:adopted-view ' +
          JSON.stringify({
            ...evidence,
            instance: cfg.instancePath,
            matrix: camera.matrixWorld.elements,
            projection: camera.projectionMatrix.elements,
            width: cfg.width,
            height: cfg.height
          })
      )
    },
    dispose() {
      live = false
      points.clear()
      openings.clear()
      paths.clear()
      transition?.dispose()
    }
  }
}
