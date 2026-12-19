import type { DomainContact, ReleaseState, Vec3 } from '@framegantry/schema'
import type { RigidFrame } from '../character/rigid-attachment.ts'
import type { centeredWaterFootprint } from '../environment/water-footprint.ts'
import { reflectContactVelocity } from './contact.ts'
import { prepareReleasedFlight } from './released-flight.ts'

const zero: Vec3 = [0, 0, 0]

/** A point on one static horizontal rectangle. The first true impact may
 * rebound; a subsequent landing on that rectangle only cancels normal
 * velocity. Neither transition is a new release or a new event producer. */
export function prepareFloorRebound(
  T: typeof import('three'),
  event: DomainContact,
  incoming: RigidFrame,
  gravity: Vec3,
  restitution: number,
  visibleUntil: number,
  floor: ReturnType<typeof centeredWaterFootprint>
): (seconds: number) => RigidFrame {
  const fail = (): never => {
    throw Error('E_PROP_RESTITUTION: contact trajectory is not representable: ' + event.subjectId)
  }
  const elapsedUntil = visibleUntil - event.seconds
  const normal = event.worldNormal
  const downward = -gravity[1]
  if (
    !(elapsedUntil > 0) ||
    !Number.isFinite(elapsedUntil) ||
    !(downward > 0) ||
    gravity[0] !== 0 ||
    gravity[2] !== 0 ||
    normal[0] !== 0 ||
    normal[1] !== 1 ||
    normal[2] !== 0 ||
    event.relativeVelocity[1] > 0
  )
    fail()
  const velocity =
    event.relativeVelocity[1] < 0
      ? reflectContactVelocity(event.relativeVelocity, normal, zero, restitution)
      : ([event.relativeVelocity[0], 0, event.relativeVelocity[2]] as Vec3)
  const at = (initial: ReleaseState, acceleration: Vec3) => prepareReleasedFlight(T, initial, acceleration)
  const state: ReleaseState = {
    objectId: event.subjectId,
    seconds: 0,
    position: [...event.worldPoint],
    quaternion: [...incoming.quaternion],
    linearVelocity: velocity,
    angularVelocity: [...incoming.worldAngularVelocity]
  }
  // Ordered half-open phases need distinct boundaries on the actual source
  // clock, not only in the impact-relative arithmetic used for motion.
  function requireSourceBoundary(elapsed: number, after: number) {
    const source = event.seconds + elapsed
    if (!(source > event.seconds + after && source < visibleUntil))
      throw Error('E_PROP_RESTITUTION: contact phase loses source-time precision: ' + event.subjectId)
  }
  const rebound = at(state, gravity)
  const returnElapsed = 2 * (velocity[1] / downward)
  if (!Number.isFinite(returnElapsed) || returnElapsed < 0 || (velocity[1] > 0 && returnElapsed === 0)) fail()
  const landedFrame = returnElapsed < elapsedUntil ? rebound(returnElapsed) : null
  const grounded = landedFrame && floor.contains(landedFrame.position[0], landedFrame.position[2])
  if (!grounded) return (seconds) => rebound(seconds - event.seconds)

  if (returnElapsed > 0) requireSourceBoundary(returnElapsed, 0)
  const y = event.worldPoint[1]
  const touchdown: ReleaseState = {
    ...state,
    seconds: returnElapsed,
    position: [landedFrame.position[0], y, landedFrame.position[2]],
    quaternion: landedFrame.quaternion,
    linearVelocity: [velocity[0], 0, velocity[2]]
  }
  const slideAt = at(touchdown, zero)
  // The horizontal path is a straight line in one convex rectangle. Once
  // it leaves, that same line cannot re-enter this or any other surface.
  const horizontalExit = (p: number, v: number, half: number) => (v === 0 ? Infinity : ((v > 0 ? half : -half) - p) / v)
  const slideDuration = Math.min(
    horizontalExit(touchdown.position[0], velocity[0], floor.halfWidth),
    horizontalExit(touchdown.position[2], velocity[2], floor.halfDepth)
  )
  if (Number.isNaN(slideDuration) || slideDuration < 0) fail()
  const exit = returnElapsed + slideDuration
  if (slideDuration > 0 && exit === returnElapsed) fail()
  if (slideDuration > 0 && exit < elapsedUntil) requireSourceBoundary(exit, returnElapsed)
  const leaving = exit < elapsedUntil ? slideAt(exit) : null
  const leaveFloor = leaving
    ? at({ ...touchdown, seconds: exit, position: leaving.position, quaternion: leaving.quaternion }, gravity)
    : null
  return (seconds) => {
    const elapsed = seconds - event.seconds
    if (elapsed < returnElapsed) {
      const frame = rebound(elapsed)
      // Evaluate the identical ballistic height in its two-root form near
      // touchdown, avoiding a rounded negative gap above the adopted floor.
      frame.position[1] = y + (downward / 2) * elapsed * (returnElapsed - elapsed)
      return frame
    }
    return leaveFloor && elapsed >= exit ? leaveFloor(elapsed) : slideAt(elapsed)
  }
}
