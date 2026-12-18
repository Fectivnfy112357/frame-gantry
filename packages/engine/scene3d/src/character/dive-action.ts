import type { Vec3 } from '@framegantry/schema'
import { descendingGapEntry } from '../motion/continuous-crossing.ts'
import { prepareReleasedFlight } from '../motion/released-flight.ts'
import { solveLocalPose, type SolvedEndpoint, type SolvedJoint } from './pose.ts'
import { rigidPointVelocity } from './rigid-attachment.ts'
import {
  certifyDiveClearance,
  diveTerminalTrack,
  resolvePalmClearance,
  type ArmRotations
} from './terminal-clearance.ts'
import type { DiveConstraint } from './dive-constraint-sources.ts'
import type { bindHumanAppearance } from './human-appearance.ts'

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
  function finalHand(seconds: number) {
    const angle = pitch(seconds)
    const angular = seconds <= rotationTime ? angleLimit / rotationTime : 0
    const rootMotion = rootFlight(seconds)
    // The real model applies horizontal style scaling in its root before
    // pitch and yaw. Transform the solved midpoint by that same root.
    const rotation = new T.Quaternion().setFromEuler(new T.Euler(angle, yaw, 0, 'YXZ'))
    const offset = new T.Vector3(localPoint[0] * widthScale, localPoint[1], localPoint[2]).applyQuaternion(rotation)
    const point = offset
      .clone()
      .add(new T.Vector3(...rootMotion.position))
      .toArray() as Vec3
    const velocity = rigidPointVelocity(
      rootMotion.worldVelocity,
      [Math.cos(yaw) * angular, 0, -Math.sin(yaw) * angular],
      offset.toArray(),
      zero
    )
    return { point, velocity }
  }
  function apply(seconds: number) {
    const t = seconds - takeoffSeconds
    const angle = pitch(t)
    const bend = t < 0 ? preset.crouchDepth * Math.sin(Math.PI * clamp(1 + t / preset.crouchSeconds)) ** 2 : 0
    const source = Math.max(0, Math.min(end, t))
    const endpoint = finalHand(source).point
    endpoint[1] -= bend * scale
    actor.root.position.set(...rootFlight(source).position)
    actor.root.position.y -= bend * scale
    actor.root.rotation.set(angle, yaw, 0, 'YXZ')
    actor.head.rotation.x = preset.gazeRadians * Math.sin(angle)
    for (const [i, { arm, elbow, rotation }] of diveArms.entries()) {
      if (constraint) {
        arm.quaternion.fromArray(constraint[i]!.shoulder)
        elbow.quaternion.fromArray(constraint[i]!.elbow)
      } else {
        arm.quaternion.copy(rotation)
        elbow.quaternion.identity()
      }
    }
    for (const { thigh, knee, foot } of actor.sides) {
      thigh.rotation.x = -Math.acos(clamp(1 - bend / (actor.dimensions.upperLeg + actor.dimensions.lowerLeg)))
      knee.rotation.x = -2 * thigh.rotation.x
      foot.rotation.x = t < 0 ? thigh.rotation.x : -preset.ankleRadians * clamp(t / preset.ankleSeconds)
    }
    return endpoint
  }
  return {
    endpointAt: finalHand,
    bracket: { from: apex, to: end, gap: finalGap },
    signature: constraint || null,
    apply
  }
}
