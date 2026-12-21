import type { RootSample, Vec3 } from '@framegantry/schema'
import { descendingGapEntry } from '../motion/continuous-crossing.ts'
import { prepareReleasedFlight } from '../motion/released-flight.ts'
import { adoptActorRoot } from '../motion/actor-root.ts'
import { blendPose, type ActionClip, type JointPose } from './blend.ts'
import { solveLocalPose, type AdoptedCharacter, type SolvedEndpoint, type SolvedJoint } from './pose.ts'
import { rigidPointVelocity } from './rigid-attachment.ts'
import {
  certifyDiveClearance,
  diveTerminalTrack,
  resolvePalmClearance,
  type ArmRotations
} from './terminal-clearance.ts'
import type { DiveConstraint } from './dive-constraint-sources.ts'
import type { bindHumanAppearance } from './human-appearance.ts'
import { adoptedEffectorMotion } from './rig.ts'

type Actor = ReturnType<ReturnType<typeof bindHumanAppearance>>
const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** The existing illustration's takeoff, turn and settle rhythm. This is not a physics constant. */
const preset = Object.freeze({
  followThrough: 1.3,
  pitchRadians: Math.PI * 0.91,
  turnFraction: 0.88,
  crouchDepth: 0.15,
  crouchSeconds: 0.38,
  ankleRadians: 1.26,
  ankleSeconds: 0.18,
  gazeRadians: 0.17
})

/** A bounded illustrative pose supplies an endpoint track; it neither owns a surface nor publishes contact. */
export function prepareDiveAction(
  T: typeof import('three'),
  actor: Actor,
  input: {
    id: string
    launch: Vec3
    velocity: Vec3
    takeoffSeconds: number
    fps: number
    level: number
    diveKeepouts: readonly DiveConstraint[]
  }
) {
  const { id, launch, velocity, takeoffSeconds, fps, level, diveKeepouts } = input
  if (actor.rig.id !== id) throw Error('E_CHARACTER_RIG: dive subject does not own the bound rig ' + id)
  const yaw = Math.atan2(velocity[0], velocity[2])
  const hips = actor.dimensions.pelvisHeight,
    handAngle = actor.dimensions.diveHandAngle
  const reach =
    actor.dimensions.shoulderHeight +
    (actor.dimensions.upperArm + actor.dimensions.palmCenter + actor.dimensions.palmRadius) * Math.cos(handAngle)
  const gravity = 9.81,
    scale = actor.scale
  const flight =
    (velocity[1] + Math.sqrt(velocity[1] ** 2 + 2 * gravity * (launch[1] - level + hips * scale))) / gravity
  const end = flight * preset.followThrough
  const angleLimit = preset.pitchRadians
  const rotationTime = flight * preset.turnFraction
  const pitch = (t: number) => angleLimit * clamp(t / rotationTime)
  const span = reach * scale
  const gap = (t: number) =>
    launch[1] - level + hips * scale + t * (velocity[1] - (gravity * t) / 2) + span * Math.cos(pitch(t))
  function projectedHand(t: number): Vec3 {
    const r = span * Math.sin(pitch(t))
    return [
      launch[0] + velocity[0] * t + Math.sin(yaw) * r,
      level + gap(t),
      launch[2] + velocity[2] * t + Math.cos(yaw) * r
    ]
  }
  const zero: Vec3 = [0, 0, 0]
  const diveArms = actor.sides.map(({ side, arm, elbow, hand, palm }) => ({
    arm,
    elbow,
    wristOffset: elbow.position.clone().multiplyScalar(scale).toArray() as Vec3,
    shoulder: arm.position.clone().multiplyScalar(scale).toArray() as Vec3,
    palmTip: [0, (hand.position.y + palm.position.y - palm.scale.y) * scale, 0] as Vec3,
    rotation: new T.Quaternion().setFromEuler(new T.Euler(-Math.PI, 0, -side * handAngle))
  }))
  const joints: SolvedJoint[] = []
  const tips: SolvedEndpoint[] = []
  for (const [i, arm] of diveArms.entries()) {
    const shoulder = 'arm-' + i
    const wrist = 'wrist-' + i
    joints.push(
      {
        id: shoulder,
        parent: null,
        localPosition: arm.shoulder,
        localRotation: arm.rotation.toArray(),
        localVelocity: zero,
        angularVelocity: zero
      },
      {
        id: wrist,
        parent: shoulder,
        localPosition: arm.wristOffset,
        localRotation: [0, 0, 0, 1],
        localVelocity: zero,
        angularVelocity: zero
      }
    )
    tips.push({ id: 'palm-' + i, joint: wrist, localPosition: arm.palmTip, localVelocity: zero })
  }
  // The authored launch already supplies the motion origin and velocity.
  // Pose processing reads that trajectory; it never integrates root state.
  const rootFlight = prepareReleasedFlight(
    T,
    {
      objectId: id,
      seconds: 0,
      position: [launch[0], launch[1] + hips * scale, launch[2]],
      linearVelocity: velocity,
      angularVelocity: zero,
      quaternion: [0, 0, 0, 1]
    },
    [0, -gravity, 0]
  )
  const midpoint = (a: Vec3, b: Vec3): Vec3 => a.map((coordinate, i) => coordinate / 2 + b[i]! / 2) as Vec3
  // Before the ballistic apex t <= flight/2, so the minimum rotated
  // hand height above the launch is scale*(hips + reach*cos(angleLimit/1.76)) > 0.
  // After the apex both ballistic height and the clamped cosine decrease.
  const apex = velocity[1] / gravity
  if (
    !Number.isFinite(end) ||
    Math.abs(takeoffSeconds * fps) > Number.MAX_SAFE_INTEGER ||
    Math.abs((takeoffSeconds + end) * fps) > Number.MAX_SAFE_INTEGER ||
    !projectedHand(0).every(Number.isFinite) ||
    !projectedHand(end).every(Number.isFinite) ||
    !(apex < end) ||
    !(gap(apex) > 0) ||
    !(gap(end) < 0)
  )
    throw new Error('E_DIVE_CONTACT: unsupported analytic root bracket')
  // 05 predicts the unconstrained point, with no result publication.
  const candidate = descendingGapEntry({ from: apex, to: end, gap })
  if (!candidate) throw Error('E_DIVE_CONTACT: analytic root is outside the flight')
  const widthScale = actor.root.scale.x / scale
  const trajectory = {
    launch: rootFlight(0).position,
    velocity,
    gravity,
    yaw,
    angleLimit,
    rotationTime,
    end,
    widthScale,
    prelaunchDip: preset.crouchDepth * scale
  }
  function solvePalms(rotations?: readonly ArmRotations[]) {
    const result = solveLocalPose(
      T,
      { objectId: id, seconds: takeoffSeconds, position: zero, quaternion: [0, 0, 0, 1], worldVelocity: zero },
      zero,
      rotations
        ? joints.map((joint, index) => ({
            ...joint,
            localRotation: index % 2 ? rotations[index >> 1]!.elbow : rotations[index >> 1]!.shoulder
          }))
        : joints,
      tips
    )
    return result.endpoints.map(({ worldPoint }) => worldPoint)
  }
  function certify(palms: Vec3[]) {
    return certifyDiveClearance(
      [...palms, midpoint(palms[0]!, palms[1]!)].map((p) => diveTerminalTrack(trajectory, p)),
      diveKeepouts
    )
  }
  let palms = solvePalms()
  // An obstacle may be encountered on the way to the original predicted
  // water crossing, not just at that mathematical root. No collision cue
  // is published from this prediction. 04 re-solves from the same launch.
  const blockedBy = diveKeepouts.length ? certify(palms) : null
  const constraint =
    blockedBy &&
    resolvePalmClearance(
      T,
      diveArms,
      launch,
      yaw,
      widthScale,
      diveKeepouts,
      (poses) => {
        const candidate = solvePalms(poses)
        const point = midpoint(candidate[0]!, candidate[1]!)
        if (point[2] !== 0 || !(point[1] > 0 && point[1] <= span))
          return 'no certified descending bracket for the final pose'
        const problem = certify(candidate)
        if (problem === null) palms = candidate
        return problem
      },
      blockedBy
    )
  const localPoint = midpoint(palms[0]!, palms[1]!)
  const finalGap = constraint
    ? (seconds: number) => rootFlight(seconds).position[1] + localPoint[1] * Math.cos(pitch(seconds)) - level
    : gap
  const rotationAt = (t: number) => new T.Quaternion().setFromEuler(new T.Euler(pitch(t), yaw, 0, 'YXZ'))
  const angularAt = (rate: number): Vec3 => [Math.cos(yaw) * rate, 0, -Math.sin(yaw) * rate]
  function palmTrack(point: Vec3, root: RootSample, angularVelocity: Vec3) {
    const rotation = new T.Quaternion(...root.quaternion)
    const offset = new T.Vector3(point[0] * widthScale, point[1], point[2]).applyQuaternion(rotation)
    return {
      point: offset
        .clone()
        .add(new T.Vector3(...root.position))
        .toArray() as Vec3,
      velocity: rigidPointVelocity(root.worldVelocity, angularVelocity, offset.toArray(), zero)
    }
  }
  function finalHand(seconds: number) {
    // Contact retains its existing one-sided analytic convention. Pose
    // publication rejects a derivative at an actual discontinuity instead.
    const root = { ...rootFlight(seconds), objectId: id, seconds, quaternion: rotationAt(seconds).toArray() }
    return palmTrack(localPoint, root, angularAt(seconds <= rotationTime ? angleLimit / rotationTime : 0))
  }
  const xAxis = new T.Vector3(1, 0, 0)
  const aroundX = (angle: number) => new T.Quaternion().setFromAxisAngle(xAxis, angle)
  const crouchAt = (t: number) =>
    t < 0 ? preset.crouchDepth * Math.sin(Math.PI * clamp(1 + t / preset.crouchSeconds)) ** 2 : 0
  const localPoseBase = Object.fromEntries(
    diveArms.flatMap(({ arm, elbow, rotation }, i) => [
      [arm.name, constraint ? new T.Quaternion().fromArray(constraint[i]!.shoulder) : rotation],
      [elbow.name, constraint ? new T.Quaternion().fromArray(constraint[i]!.elbow) : new T.Quaternion()]
    ])
  ) as JointPose
  // Arms hold the already-certified palm pose throughout. Only the moving
  // local channels are clips; outside each window use its pre/settled pose.
  const head = actor.head.name
  const feet = actor.sides.map(({ foot }) => foot.name)
  const legLength = actor.dimensions.upperLeg + actor.dimensions.lowerLeg
  const sampleLegs = (legAngle: number) =>
    Object.fromEntries(
      actor.sides.flatMap(({ thigh, knee, foot }) => [
        [thigh.name, aroundX(legAngle)],
        [knee.name, aroundX(-2 * legAngle)],
        [foot.name, aroundX(legAngle)]
      ])
    )
  const clips: ActionClip[] = [
    {
      id: 'crouch',
      from: -preset.crouchSeconds,
      to: 0,
      joints: actor.sides.flatMap(({ thigh, knee, foot }) => [thigh.name, knee.name, foot.name]),
      mode: 'override',
      weight: () => 1,
      sample(t) {
        return sampleLegs(-Math.acos(clamp(1 - crouchAt(t) / legLength)))
      }
    },
    {
      id: 'turn-gaze',
      from: 0,
      to: rotationTime,
      joints: [head],
      mode: 'override',
      weight: () => 1,
      sample: (t) => ({ [head]: aroundX(preset.gazeRadians * Math.sin(pitch(t))) })
    },
    {
      id: 'point-ankles',
      from: 0,
      to: preset.ankleSeconds,
      joints: feet,
      mode: 'override',
      weight: () => 1,
      sample: (t) =>
        Object.fromEntries(feet.map((foot) => [foot, aroundX(-preset.ankleRadians * (t / preset.ankleSeconds))]))
    }
  ]
  const neutralLegs = sampleLegs(0)
  const neutralHead = aroundX(0)
  const settledHead = aroundX(preset.gazeRadians * Math.sin(angleLimit))
  const settledFeet = Object.fromEntries(feet.map((foot) => [foot, aroundX(-preset.ankleRadians)]))
  function poseAt(t: number) {
    const base = {
      ...localPoseBase,
      ...neutralLegs,
      ...(t >= preset.ankleSeconds ? settledFeet : undefined),
      [head]: t >= rotationTime ? settledHead : neutralHead
    }
    return blendPose(
      T,
      actor.rig.id,
      base,
      clips.map((clip) => ({ clip, seconds: t }))
    ).pose
  }

  const sceneBasis = new T.Matrix4()
  function apply(seconds: number): { point: Vec3; verify(): void; adopted?: AdoptedCharacter } {
    const t = seconds - takeoffSeconds
    const source = Math.max(0, Math.min(end, t))
    const flight = rootFlight(source)
    const bend = crouchAt(t)
    const position: Vec3 = [flight.position[0], flight.position[1] - bend * scale, flight.position[2]]
    const quaternion = rotationAt(t).toArray()
    adoptActorRoot(actor.root, { position, quaternion })
    actor.rig.adopt(poseAt(t))
    // The two palms are fixed on the solved shoulders/elbows. Their exact
    // derivative is the root derivative plus the pitch cross lever arm;
    // this is not a frame-to-frame difference of displayed points.
    const offsets = actor.sides.map(({ side, palm }) => ({
      name: side < 0 ? 'palmL' : 'palmR',
      offset: [0, palm.position.y - palm.scale.y, 0] as Vec3
    }))
    const phase = t < 0 ? 'prelaunch' : t < end ? 'flight' : 'settled'
    const derivativeAvailable = t !== 0 && t !== end && t !== rotationTime
    const angular = t > 0 && t < rotationTime ? angleLimit / rotationTime : 0
    const rootVelocity: Vec3 =
      phase === 'flight'
        ? flight.worldVelocity
        : phase === 'prelaunch' && t > -preset.crouchSeconds
          ? [
              0,
              ((-preset.crouchDepth * scale * Math.PI) / preset.crouchSeconds) *
                Math.sin(2 * Math.PI * (1 + t / preset.crouchSeconds)),
              0
            ]
          : [0, 0, 0]
    const root: RootSample = { objectId: id, seconds, position, quaternion, worldVelocity: rootVelocity }
    const parent = actor.root.parent
    parent?.updateWorldMatrix(true, false)
    if (!derivativeAvailable || (parent && !parent.matrixWorld.equals(sceneBasis))) {
      const { points, verify } = actor.rig.capturePositions(seconds, offsets)
      const local = parent ? points.map((point) => parent.worldToLocal(new T.Vector3(...point)).toArray()) : points
      return { point: midpoint(local[0]!, local[1]!), verify }
    }
    const rootSpin = new T.Vector3(...angularAt(angular))
    const palmReceipts = offsets.map((effector, index) => {
      const expected = palmTrack(palms[index]!, root, angularAt(angular))
      return { ...effector, expectedPoint: expected.point, velocity: expected.velocity }
    })
    const footReceipts = actor.sides.flatMap(({ side, thigh, knee, foot, shoe }) => {
      // The crouch joint angles start with a one-sided derivative, and the
      // ankle clip stops with a discontinuous rate. Palms remain defined.
      if (
        t === -preset.crouchSeconds ||
        seconds === takeoffSeconds - preset.crouchSeconds ||
        t === preset.ankleSeconds ||
        seconds === takeoffSeconds + preset.ankleSeconds
      )
        return []
      const cosine = clamp(1 - bend / legLength)
      const sine = Math.sqrt((1 - cosine) * (1 + cosine))
      const isCrouching = t > -preset.crouchSeconds && t < 0
      if (isCrouching && (sine === 0 || bend === legLength)) return []
      const legRate = isCrouching && bend < legLength ? rootVelocity[1] / (scale * legLength * sine) : 0
      const footRate = t > 0 && t < preset.ankleSeconds ? -preset.ankleRadians / preset.ankleSeconds : legRate
      const offset: Vec3 = [0, shoe.position.y - shoe.scale.y, shoe.position.z + shoe.scale.z * 0.5]
      const motion = adoptedEffectorMotion(T, actor.root, foot, offset, root.worldVelocity, (node) =>
        node === actor.root
          ? rootSpin
          : node === thigh || node === knee || node === foot
            ? new T.Vector3(node === thigh ? legRate : node === knee ? -2 * legRate : footRate, 0, 0)
            : undefined
      )
      return motion ? [{ name: side < 0 ? 'toeL' : 'toeR', offset, ...motion }] : []
    })
    const captured = actor.rig.capturePose(seconds, [...palmReceipts, ...footReceipts])
    const [first, second] = captured.value.endpoints
    return {
      point: midpoint(first!.worldPoint, second!.worldPoint),
      verify: captured.verify,
      adopted: { verify: captured.verify, value: { seconds, sample: captured.value, root, phase, residuals: [] } }
    }
  }
  return {
    endpointAt: finalHand,
    bracket: { from: apex, to: end, gap: finalGap },
    signature: constraint || null,
    apply
  }
}
