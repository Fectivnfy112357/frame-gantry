import { rngStream, type DomainClock } from '@framegantry/det'
import { PARTICLE_BUDGET } from '@framegantry/game'
import type { Vec3 } from '@framegantry/schema'
import type { createPointBudget } from './point-budget.ts'
import { preparePointSurface } from './point-surface.ts'

type Anchor = { node: any; local: Vec3 }
type Part = {
  partition: string
  count: number
  samples:
    | { kind: 'points'; owner: Anchor; positions: Float32Array; ids?: string[] }
    | { kind: 'surfaces'; regions: Parameters<typeof preparePointSurface>[2] }
}
type Field =
  | { kind: 'drift'; direction: Vec3; distance: number }
  | { kind: 'vortex'; center: Vec3; axis: Vec3; turns: number; falloff: number }
type Input = {
  id: string
  sharedSource?: string
  count: number
  seed: number
  span: [number, number]
  frame: Anchor
  referenceFrame: number
  keys: { at: number; parts: Part[] }[]
  map: 'id' | 'index' | 'spatial'
  spread: number
  maxDelayFraction: number
  fields: Field[]
  pointRadiusPx: number
  color: string
}
type Scope = {
  instancePath?: string
  readScene?: () => unknown
  instanceClock?: DomainClock
  retainResource?: (r: { dispose(): void }) => void
}
type Point = { id: string; position: Vec3; source?: ReturnType<ReturnType<typeof preparePointSurface>['sample']> }
const fail = (reason: string): never => {
  throw Error('E_POINT_CLOUD: ' + reason)
}
const finite = (p: Vec3) => p.length === 3 && [p[0], p[1], p[2]].every(Number.isFinite)
const axes = [0, 1, 2] as const

function spatialOrder(keys: Point[][]) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (const points of keys)
    for (const { position: p } of points)
      for (const i of axes) {
        min[i] = Math.min(min[i]!, p[i])
        max[i] = Math.max(max[i]!, p[i])
      }
  // 共用包围盒的 Morton 键。空间重合时保留声明顺序。
  function morton({ position: p }: Point) {
    let code = 0
    for (const i of axes) {
      const q = min[i] === max[i] ? 0 : Math.floor((1023 * (p[i] - min[i]!)) / (max[i]! - min[i]!))
      for (let bit = 0; bit < 10; bit++) code |= ((q >> bit) & 1) << (3 * bit + i)
    }
    return code
  }
  for (const points of keys) points.sort((a, b) => morton(a) - morton(b))
}

export function mountedPoints(T: any, budget: ReturnType<typeof createPointBudget>, scope: Scope) {
  return (input: Input) => {
    const {
      id,
      count,
      span: [from, to],
      referenceFrame,
      frame,
      keys,
      map,
      seed,
      spread,
      maxDelayFraction,
      pointRadiusPx
    } = input
    const { instancePath, instanceClock, retainResource } = scope
    const scene: any = scope.readScene?.()
    if (!scene || !instancePath || !instanceClock || !retainResource) throw Error('E_POINT_CLOUD: missing mount')
    const owner = input.sharedSource ?? instancePath
    if (
      !id.trim() ||
      !owner.trim() ||
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      count > PARTICLE_BUDGET ||
      ![from, to, referenceFrame, seed, spread, maxDelayFraction, pointRadiusPx].every(Number.isFinite) ||
      from >= to ||
      from < instanceClock.instanceStartFrame ||
      to > instanceClock.instanceStartFrame + instanceClock.validFrames ||
      referenceFrame < from ||
      referenceFrame >= to ||
      spread < 0 ||
      maxDelayFraction < 0 ||
      maxDelayFraction >= 1 ||
      pointRadiusPx <= 0 ||
      !['id', 'index', 'spatial'].includes(map) ||
      keys.length < 2 ||
      keys[0]!.at > from ||
      keys.at(-1)!.at < to ||
      keys.some(({ at }, i) => !Number.isFinite(at) || (i && at <= keys[i - 1]!.at))
    )
      fail('invalid window or count')
    const fields = structuredClone(input.fields)
    for (const field of fields) {
      if (field.kind === 'vortex') {
        if (
          !finite(field.center) ||
          !finite(field.axis) ||
          !(Math.hypot(...field.axis) > 0) ||
          !Number.isFinite(field.turns) ||
          !Number.isFinite(field.falloff) ||
          field.falloff < 0
        )
          fail('invalid vortex')
      } else if (
        field.kind !== 'drift' ||
        !finite(field.direction) ||
        !(Math.hypot(...field.direction) > 0) ||
        !Number.isFinite(field.distance)
      )
        fail('invalid drift')
    }
    const source = JSON.stringify([owner, id])
    const checks: (() => void)[] = []
    const nodes = new Set<any>(),
      resources = new Set<any>()
    function anchor({ node, local }: Anchor) {
      if (!(node instanceof T.Object3D) || !finite(local)) fail('invalid anchor')
      let parent = node
      while (parent && parent !== scene) {
        nodes.add(parent)
        parent = parent.parent
      }
      if (parent !== scene) fail('foreign anchor')
      node.updateWorldMatrix(true, false)
      const snapshot = node.matrixWorld.clone()
      if (!Number.isFinite(snapshot.determinant()) || snapshot.determinant() === 0) fail('singular anchor')
      checks.push(() => {
        node.updateWorldMatrix(true, false)
        if (!snapshot.equals(node.matrixWorld)) fail('changed reference')
      })
      return snapshot.clone().multiply(new T.Matrix4().makeTranslation(...local))
    }
    const matrix = anchor(frame)
    const rotation = new T.Matrix4().extractRotation(matrix)
    if (
      Math.abs(rotation.determinant() - 1) > 1e-10 ||
      !axes.every((i) => Math.abs(new T.Vector3().setFromMatrixColumn(matrix, i).length() - 1) <= 1e-10)
    )
      fail('expected rigid frame')
    const inverse = matrix.clone().invert()
    const labels = keys[0]!.parts.map((part) => part.partition).sort()
    if (
      new Set(labels).size !== labels.length ||
      keys[0]!.parts.reduce((n, p) => n + p.count, 0) !== count ||
      keys.some((k) => k.parts.length !== labels.length)
    )
      fail('incomplete partitions')
    const frames = keys.map((k) => k.at)
    const paths = labels.flatMap((label) => {
      const parts = keys.map((k) => k.parts.find((p) => p.partition === label) ?? fail('missing partition'))
      const n = parts[0]!.count
      if (!label.trim() || !Number.isSafeInteger(n) || n <= 0 || n > count || parts.some((p) => p.count !== n))
        fail('wrong partition count')
      const samples = parts.map(({ samples: s }): Point[] => {
        if (s.kind === 'points') {
          if (
            !(s.positions instanceof Float32Array) ||
            s.positions.length !== 3 * n ||
            !s.positions.every(Number.isFinite) ||
            (map === 'id' && !s.ids) ||
            (s.ids && (s.ids.length !== n || new Set(s.ids).size !== n || s.ids.some((name) => !name.trim())))
          )
            fail('invalid points or labels')
          const transform = inverse.clone().multiply(anchor(s.owner))
          const points = Array.from({ length: n }, (_, i) => ({
            id: s.ids?.[i] ?? String(i),
            position: new T.Vector3()
              .fromArray(s.positions, i * 3)
              .applyMatrix4(transform)
              .toArray() as Vec3
          }))
          if (map === 'id') points.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          return points
        }
        if (s.kind !== 'surfaces' || map === 'id') fail('labels require explicit points')
        const surface = preparePointSurface(T, scene, s.regions)
        checks.push(surface.verify)
        for (const r of surface.resources) resources.add(r)
        for (const node of surface.nodes) nodes.add(node)
        const random = rngStream(seed, JSON.stringify([source, label, 'surface']))
        return Array.from({ length: n }, (_, i) => {
          const sample = surface.sample(random.at(i * 3), random.at(i * 3 + 1), random.at(i * 3 + 2))
          return {
            id: String(i),
            source: sample,
            position: new T.Vector3(...sample.position).applyMatrix4(inverse).toArray()
          }
        })
      })
      if (map === 'spatial') spatialOrder(samples)
      return samples[0]!.map((point, i) => {
        const id = JSON.stringify([label, map === 'id' ? point.id : i])
        const random = rngStream(seed, JSON.stringify([source, id, 'spread']))
        const z = 2 * random.at(0) - 1,
          r = Math.sqrt(1 - z * z),
          angle = 2 * Math.PI * random.at(1)
        const path = samples.map((rows) => rows[i]!)
        if (path.some((p) => !finite(p.position) || (map === 'id' && p.id !== point.id)))
          fail('inconsistent point identities')
        const direction: Vec3 = [r * Math.cos(angle), r * Math.sin(angle), z]
        return { id, path, direction, delay: random.at(2) * maxDelayFraction }
      })
    })
    const version = JSON.stringify([referenceFrame, matrix.elements, frames, source, fields, paths, spread])
    let live = true
    const geometry = new T.BufferGeometry()
    const positions = new T.BufferAttribute(new Float32Array(3 * count), 3)
    geometry.setAttribute('position', positions)
    const material = new T.PointsMaterial({ color: input.color, size: pointRadiusPx * 2, sizeAttenuation: false })
    const batch = new T.Points(geometry, material)
    batch.matrixAutoUpdate = false
    // 锚点快照在世界空间，作为场景子节点时只保留相对变换。
    batch.matrix.copy(scene.matrixWorld).invert().multiply(matrix)
    batch.frustumCulled = false
    batch.visible = false
    function sampleAt(at: number) {
      if (!live || scene !== scope.readScene?.() || !(at >= from && at < to)) fail('stale or inactive point set')
      for (const check of checks) check()
      const b = frames.findIndex((f) => f > at),
        a = b - 1
      const u = (at - frames[a]!) / (frames[b]! - frames[a]!)
      return paths.map(({ id, path, direction, delay }) => {
        const t = Math.max(0, (u - delay) / (1 - delay)),
          weight = 4 * t * (1 - t)
        const p = new T.Vector3(...path[a]!.position).lerp(new T.Vector3(...path[b]!.position), t * t * (3 - 2 * t))
        if (weight) {
          p.addScaledVector(new T.Vector3(...direction), weight * spread)
          for (const field of fields) {
            if (field.kind === 'drift')
              p.addScaledVector(new T.Vector3(...field.direction).normalize(), weight * field.distance)
            else {
              const axis = new T.Vector3(...field.axis).normalize(),
                center = new T.Vector3(...field.center)
              p.sub(center)
              const radial = p.clone().addScaledVector(axis, -axis.dot(p))
              p.applyAxisAngle(
                axis,
                (2 * Math.PI * field.turns * weight) / (1 + field.falloff * radial.lengthSq())
              ).add(center)
            }
          }
        }
        const position = p.toArray() as Vec3
        if (!position.every((v) => Number.isFinite(Math.fround(v)))) fail('invalid output')
        return { id, position }
      })
    }
    function drawAt(at: number) {
      if (!live || !Number.isFinite(at) || batch.parent !== scene) fail('detached batch')
      batch.visible = at >= from && at < to
      if (!batch.visible) return []
      const points = sampleAt(at)
      points.forEach(({ position }, i) => positions.setXYZ(i, ...position))
      positions.needsUpdate = true
      return points
    }
    const lease = new T.EventDispatcher()
    let release: (() => void) | undefined
    function dispose() {
      if (!live) return
      live = false
      release?.()
      for (const node of nodes) node.removeEventListener('removed', dispose)
      for (const r of resources) r.removeEventListener('dispose', dispose)
      batch.removeFromParent()
      geometry.dispose()
      material.dispose()
      lease.dispatchEvent({ type: 'dispose' })
    }
    try {
      release = budget.reserve(instancePath, source, { from, to, count, version })
      for (const node of nodes) node.addEventListener('removed', dispose)
      for (const r of resources) r.addEventListener('dispose', dispose)
      scene.add(batch)
      retainResource(Object.assign(lease, { dispose }))
      return Object.freeze({
        sampleAt,
        drawAt,
        version,
        reference: () => structuredClone(paths),
        usage: budget.measure
      })
    } catch (error) {
      dispose()
      throw error
    }
  }
}
