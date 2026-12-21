import type * as Three from 'three'
import type { DomainClock } from '@framegantry/det'
import { localSecondsOf } from '@framegantry/det'
import type { Quat, ResultRef, Vec3 } from '@framegantry/schema'
import { bindSceneObjectLifetime, bindSkeletonBone } from '../bindings.ts'
import { hingePose } from './hinge-pose.ts'
import { endpointResidual, prepareConstraintWindows } from './constraint-window.ts'
import { solveLocalPose, type SolvedJoint } from './pose.ts'
import type { RigidFrame } from './rigid-attachment.ts'
import { claimPose } from './pose-ownership.ts'
import type { GraspAnchorPath } from '../set-pieces.ts'

type Object3D = InstanceType<typeof Three.Object3D>
type Bone = InstanceType<typeof Three.Bone>
type Scene = InstanceType<typeof Three.Scene>
type Vector3 = InstanceType<typeof Three.Vector3>
type Quaternion = InstanceType<typeof Three.Quaternion>

export interface PlanarGrasp {
  id: string
  rig: {
    root: Object3D
    skeleton: { bones: readonly Bone[] }
    /** Logical name of the already mounted asset, for binding diagnostics. */
    asset: string
    joints: readonly [proximal: string, distal: string, grip: string]
  }
  support: ResultRef
  fromSeconds: number
  toSeconds: number
}
type Anchor = (time: number, side: 'left' | 'right') => RigidFrame
const zero: Vec3 = [0, 0, 0]
const identity: Quat = [0, 0, 0, 1]

/** Prepare an owned fixed-base, two-link grasp. This never writes the base,
 * changes the carried target, or emits a contact from a prediction. */
function bindPlanarGrasp(T: typeof Three, scene: Scene, instance: string, duration: number, spec: PlanarGrasp) {
  const { id, rig, support, fromSeconds: from, toSeconds: to } = spec
  const error = (code: string, detail: string) => Error(code + ': ' + instance + '/' + id + ': ' + detail)
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    !support ||
    support.instancePath !== instance ||
    !support.objectId ||
    !support.resultName ||
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    from < 0 ||
    to <= from ||
    to > duration ||
    !rig?.root?.isObject3D ||
    !Array.isArray(rig.joints) ||
    rig.joints.length !== 3 ||
    new Set(rig.joints).size !== 3
  )
    throw error('E_POSE_GRASP', 'expected three unique named joints and an in-range phase')
  const [proximal, distal, grip] = rig.joints.map((name) =>
    bindSkeletonBone(instance, id, rig.skeleton, name, rig.asset)
  ) as [Bone, Bone, Bone]
  const declaredBase = proximal.parent
  const unit = (v: Vector3) => v.x === 1 && v.y === 1 && v.z === 1
  const rest = (q: Quaternion) => q.x === 0 && q.y === 0 && q.z === 0 && Math.abs(q.w) === 1
  const link = (p: Vector3) => p.x === 0 && p.z === 0 && Number.isFinite(p.y) && p.y < 0
  if (
    !declaredBase ||
    distal.parent !== proximal ||
    grip.parent !== distal ||
    !link(distal.position) ||
    !link(grip.position) ||
    ![proximal, distal, grip].every((joint) => unit(joint.scale) && rest(joint.quaternion))
  )
    throw error('E_POSE_GRASP', 'expected direct rigid joints with rest links on local -Y')
  const base = declaredBase
  const fixedBaseInputs: Object3D[] = []
  for (let reader: Object3D | null = base; reader && reader !== scene; reader = reader.parent)
    fixedBaseInputs.push(reader)
  function checkAncestry() {
    let node: Object3D | null = base
    while (node && node !== rig.root) node = node.parent
    if (node !== rig.root) throw error('E_POSE_GRASP', 'joints are not owned by the declared rig')
    rig.root.updateWorldMatrix(true, false)
    base.updateWorldMatrix(true, false)
    const e = base.matrixWorld.elements
    const x = new T.Vector3(e[0], e[1], e[2]),
      y = new T.Vector3(e[4], e[5], e[6]),
      z = new T.Vector3(e[8], e[9], e[10])
    const metric = [
      x.lengthSq() - 1,
      y.lengthSq() - 1,
      z.lengthSq() - 1,
      x.dot(y),
      x.dot(z),
      y.dot(z),
      x.clone().cross(y).dot(z) - 1
    ]
    if (metric.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e-10))
      throw error('E_POSE_GRASP', 'fixed base must have a proper rigid transform')
  }
  checkAncestry()
  const life = [
    bindSceneObjectLifetime(rig.root, scene, id + '/root'),
    bindSceneObjectLifetime(proximal, base, id + '/proximal'),
    bindSceneObjectLifetime(distal, proximal, id + '/distal'),
    bindSceneObjectLifetime(grip, distal, id + '/grip'),
    ...fixedBaseInputs
      .filter((node) => node !== rig.root)
      .map((node, i) => bindSceneObjectLifetime(node, node.parent!, id + '/fixed-base-' + i))
  ]
  const basis = base.matrixWorld.clone()
  const basePosition = base.getWorldPosition(new T.Vector3())
  const baseRotation = base.getWorldQuaternion(new T.Quaternion()).normalize()
  const inverse = baseRotation.clone().invert()
  const offsets = [proximal.position.clone(), distal.position.clone(), grip.position.clone()] as const
  const [upper, lower] = [-offsets[1].y, -offsets[2].y]
  const axis = new T.Vector3(1, 0, 0)
  const rotation = (angle: number): Quat => new T.Quaternion().setFromAxisAngle(axis, angle).toArray()
  const eps = Math.max(upper + lower, 1) * 1e-10
  const minimum = Math.abs(upper - lower)
  const maximum = upper + lower
  const relative = (frame: RigidFrame) =>
    new T.Vector3(...frame.position).sub(basePosition).applyQuaternion(inverse).sub(offsets[0])
  function reachFailure(reason: string, local: Vector3, seconds: number) {
    const radius = Math.hypot(local.y, local.z)
    const distance = Math.max(minimum, Math.min(maximum, radius))
    const reachable = radius
      ? new T.Vector3(0, (local.y / radius) * distance, (local.z / radius) * distance)
      : new T.Vector3(0, -distance, 0)
    const world = (v: Vector3): Vec3 =>
      v.clone().add(offsets[0]).applyQuaternion(baseRotation).add(basePosition).toArray()
    return error(
      'E_POSE_GRASP_REACH',
      reason +
        ' ' +
        JSON.stringify({
          seconds,
          space: 'world',
          satisfied: false,
          actualKind: 'nearest-geometric-candidate',
          ...endpointResidual(world(local), world(reachable))
        })
    )
  }
  const names = { upper: rig.joints[0], lower: rig.joints[1], grip: rig.joints[2] }
  return {
    joints: [proximal, distal, grip] as const,
    fixedBaseInputs,
    signature: [
      id,
      rig.asset,
      [...rig.joints],
      support,
      from,
      to,
      basis.elements.slice(),
      offsets.map((v) => v.toArray())
    ],
    prepare(at: Anchor, path: GraspAnchorPath) {
      for (const read of life) read()
      const startFrame = at(from, 'right')
      const a = relative(startFrame)
      const b = relative(at(to, 'left'))
      for (const [point, seconds] of [
        [a, from],
        [b, to]
      ] as const)
        if (!Number.isFinite(point.x) || Math.abs(point.x) > eps)
          throw reachFailure('the registered target leaves the binding plane', point, seconds)
      const detail = 'phase is unreachable or singular'
      const verifyReach = (point: Vector3, seconds: number) => {
        const radius = Math.hypot(point.y, point.z)
        if (!Number.isFinite(radius) || radius <= minimum + eps || radius >= maximum - eps)
          throw reachFailure(detail, point, seconds)
      }
      if (path.kind === 'segment') {
        a.x = b.x = 0
        const segment = b.clone().sub(a)
        const nearest = segment.lengthSq() ? Math.min(1, Math.max(0, -a.dot(segment) / segment.lengthSq())) : 0
        const near = a.clone().addScaledVector(segment, nearest)
        if (!(near.length() > minimum + eps)) throw reachFailure(detail, near, from + (to - from) * nearest)
        const far = a.lengthSq() >= b.lengthSq() ? a : b
        if (!(far.length() < maximum - eps)) throw reachFailure(detail, far, far === a ? from : to)
      } else {
        // The set-piece producer certifies a single fixed world axis and pivot.
        // Use its actual mounted anchor and phase; no per-frame interpolation.
        const worldAxis = new T.Vector3().setComponent(path.axis, Math.sign(path.rate))
        const initial = new T.Vector3(...path.localPoint).applyQuaternion(new T.Quaternion(...startFrame.quaternion))
        const axial = worldAxis.clone().multiplyScalar(initial.dot(worldAxis))
        const radial = initial.clone().sub(axial)
        const center = new T.Vector3(...path.pivot)
          .sub(basePosition)
          .add(axial)
          .applyQuaternion(inverse)
          .sub(offsets[0])
        const u = radial.clone().applyQuaternion(inverse)
        const v = worldAxis.clone().cross(radial).applyQuaternion(inverse)
        const omega = Math.abs(path.rate)
        const endAngle = (to - from) * omega
        const pointAt = (phase: number) =>
          center.clone().addScaledVector(u, Math.cos(phase)).addScaledVector(v, Math.sin(phase))
        if (
          !Number.isFinite(endAngle) ||
          endAngle <= 0 ||
          !(pointAt(0).distanceTo(a) <= eps) ||
          !(pointAt(endAngle).distanceTo(b) <= eps)
        )
          throw reachFailure('declared turn cannot be represented by the adopted anchor', a, from)
        // It suffices to check endpoints and first near/far extrema:
        // both the normal coordinate and (for a circle) squared distance
        // have just one sine/cosine pair, even over many complete revolutions.
        const extrema = (cosine: number, sine: number) => {
          const phase = Math.atan2(sine, cosine)
          return [phase, phase + Math.PI].flatMap((raw) => {
            const normalized = raw < 0 ? raw + 2 * Math.PI : raw
            return normalized < endAngle ? [{ point: pointAt(normalized), seconds: from + normalized / omega }] : []
          })
        }
        for (const { point, seconds } of extrema(u.x, v.x))
          if (Math.abs(point.x) > eps)
            throw reachFailure('the rotating target leaves the binding plane', point, seconds)
        verifyReach(a, from)
        verifyReach(b, to)
        for (const { point, seconds } of extrema(center.dot(u), center.dot(v))) verifyReach(point, seconds)
      }
      return {
        sample(seconds: number | null) {
          for (const read of life) read()
          let node: Object3D | null = base
          while (node && node !== rig.root) node = node.parent
          base.updateWorldMatrix(true, false)
          if (
            node !== rig.root ||
            !rest(grip.quaternion) ||
            !basis.equals(base.matrixWorld) ||
            ![proximal, distal, grip].every((joint, i) => unit(joint.scale) && joint.position.equals(offsets[i]!))
          )
            throw error('E_POSE_GRASP', 'bound rig moved, scaled or changed parent; prepare a new phase')
          if (seconds === null) return null
          const target = at(seconds, 'right')
          const local = relative(target)
          const velocity = new T.Vector3(...target.worldVelocity).applyQuaternion(inverse)
          const [forward, down] = [local.z, -local.y]
          const [vForward, vDown] = [velocity.z, -velocity.y]
          const angles = hingePose(upper, lower, forward, down)
          if (Math.abs(local.x) > eps || angles.residual > eps)
            throw reachFailure('unreachable target after preparation', local, seconds)
          const distance = Math.hypot(forward, down)
          const lengthRate = (forward * vForward + down * vDown) / distance
          const bearing = -Math.atan2(forward, down)
          const bearingRate = (forward * vDown - down * vForward) / (distance * distance)
          const bend1 = bearing - angles.first
          const bend2 = angles.second - bend1
          // Differentiate the same cosine rule as hingePose. The prepared
          // interval excludes straight/folded singularities, not just endpoints.
          const bendRate = (l1: number, l2: number, bend: number) =>
            (-(1 - (l1 * l1 - l2 * l2) / (distance * distance)) * lengthRate) / (2 * l1 * Math.sin(bend))
          const r1 = bendRate(upper, lower, bend1),
            r2 = bendRate(lower, upper, bend2)
          const joint = (
            name: string,
            parent: string | null,
            offset: Vec3,
            angle: number,
            rate: number
          ): SolvedJoint => ({
            id: name,
            parent,
            localPosition: offset,
            localRotation: rotation(angle),
            localVelocity: zero,
            angularVelocity: [rate, 0, 0]
          })
          const pose = solveLocalPose(
            T,
            {
              objectId: id,
              seconds,
              position: basePosition.toArray(),
              quaternion: baseRotation.toArray(),
              worldVelocity: zero
            },
            zero,
            [
              joint(names.upper, null, offsets[0].toArray(), angles.first, bearingRate - r1),
              joint(names.lower, names.upper, offsets[1].toArray(), angles.second, r1 + r2)
            ],
            [{ id: names.grip, joint: names.lower, localPosition: offsets[2].toArray(), localVelocity: zero }]
          )
          const endpoint = pose.endpoints[0]!
          for (const [actual, expected] of [
            [endpoint.worldPoint, target.position],
            [endpoint.worldVelocity, target.worldVelocity]
          ] as const) {
            if (
              actual.some((value, i) => Math.abs(value - expected[i]!) > eps * Math.max(1, ...expected.map(Math.abs)))
            )
              throw error(
                'E_POSE_GRASP_REACH',
                'the final end-effector position or velocity did not reach its target ' +
                  JSON.stringify({
                    seconds,
                    space: 'world',
                    actualKind: 'solved-geometric-candidate',
                    satisfied: false,
                    ...endpointResidual(target.position, endpoint.worldPoint),
                    velocity: endpointResidual(target.worldVelocity, endpoint.worldVelocity)
                  })
              )
          }
          return pose
        },
        adopt(pose: ReturnType<typeof solveLocalPose> | null) {
          proximal.quaternion.fromArray(pose?.joints[0]?.localRotation ?? identity)
          distal.quaternion.fromArray(pose?.joints[1]?.localRotation ?? identity)
        }
      }
    }
  }
}

/** Group declaration windows by the actual bound bone chain, not by asset name. */
export function bindPlanarGraspSet(
  T: typeof Three,
  scene: Scene,
  instance: string,
  duration: number,
  specs: readonly PlanarGrasp[],
  readPath: (ref: ResultRef) => GraspAnchorPath
) {
  const names = new Set<string>()
  type Binding = ReturnType<typeof bindPlanarGrasp>
  type Member = { spec: PlanarGrasp; bound: Binding; path: GraspAnchorPath }
  const owners = new Map<Object3D, Member[]>()
  const groups: Member[][] = []
  const bindings = [...specs]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((spec) => {
      if (names.has(spec.id)) throw Error('E_POSE_GRASP: duplicate constraint owner ' + spec.id)
      names.add(spec.id)
      const bound = bindPlanarGrasp(T, scene, instance, duration, spec)
      const known = bound.joints.map((joint) => owners.get(joint)).find((owner) => owner !== undefined)
      if (known && !known[0]!.bound.joints.every((joint, i) => joint === bound.joints[i]))
        throw Error('E_POSE_GRASP: multiple writers for one joint in partially shared chains')
      const path = readPath(spec.support)
      const member = { spec, bound, path }
      if (known) known.push(member)
      else {
        const chain = [member]
        groups.push(chain)
        for (const joint of bound.joints) owners.set(joint, chain)
      }
      return { bound, path }
    })
  for (const members of groups) {
    if (members[0]!.bound.fixedBaseInputs.some((input) => owners.has(input)))
      throw Error('E_POSE_GRASP: another constraint writes a fixed-base ancestor')
  }
  const chains = groups.map((members) => ({
    members,
    activeAt: prepareConstraintWindows(
      instance,
      members.map(({ spec }) => ({
        id: spec.id,
        joint: spec.rig.joints[2],
        kind: 'grip' as const,
        from: spec.fromSeconds,
        to: spec.toSeconds,
        priority: 0,
        hard: true,
        target: JSON.stringify([spec.support.instancePath, spec.support.objectId, spec.support.resultName])
      })),
      { exclusiveWriter: true }
    )
  }))
  return {
    signature: bindings.map(({ bound, path }) => [bound.signature, path]),
    prepare(resolve: (ref: ResultRef) => Anchor) {
      const prepared = chains.map(({ members, activeAt }) => {
        const schedule = new Map(
          members.map(({ spec, bound, path }) => [spec.id, bound.prepare(resolve(spec.support), path)])
        )
        return { activeAt, schedule, writer: schedule.get(members[0]!.spec.id)! }
      })
      const ownership = claimPose(
        instance + '/planarGrasps',
        groups.flatMap(([member]) => {
          const { joints, fixedBaseInputs } = member!.bound
          return [
            ...joints.map((node, i) => ({
              node,
              access: i < 2 ? ('write' as const) : ('fixed' as const),
              name: node.name
            })),
            ...fixedBaseInputs.map((node) => ({ node, access: 'fixed' as const, name: node.name || 'fixed base' }))
          ]
        }),
        groups.flatMap(([member]) => [...member!.bound.fixedBaseInputs, ...member!.bound.joints])
      )
      const sample = (clock: DomainClock) => {
        ownership.verify()
        const seconds = localSecondsOf(clock)
        const states = prepared.map(({ activeAt, schedule, writer }) => {
          const active = activeAt(seconds)[0]
          return active ? schedule.get(active.id)!.sample(seconds) : writer.sample(null)
        })
        // Do not reset an active chain with a later declaration's inactive sample.
        return () => {
          ownership.verify()
          prepared.forEach(({ writer }, index) => writer.adopt(states[index]!))
        }
      }
      return Object.assign(sample, { release: ownership.release })
    }
  }
}
