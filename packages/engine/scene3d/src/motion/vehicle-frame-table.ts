import { fail } from '../validate.ts'

/** The render table stores Float32 channels; finite Float64 values can still overflow it. */
export function commitVehicleFrame(
  slot: number,
  targets: {
    poses: Float32Array
    velocity: Float32Array
    scalars: readonly Float32Array[]
    camera: Float32Array | null
  },
  row: {
    poses: Float32Array
    velocity: readonly number[]
    scalars: readonly number[]
    camera: readonly number[] | null
  }
): void {
  const invalid = () =>
    fail('E_GAME_FRAME_CHANNEL', '/game/frame', 'complete vehicle row must fit finite Float32 channels')
  const fits = (values: readonly number[] | Float32Array) =>
    values.every((value) => Number.isFinite(Math.fround(value)))
  const poseOffset = slot * row.poses.length
  if (
    !Number.isSafeInteger(slot) ||
    slot < 0 ||
    !row.poses.length ||
    poseOffset + row.poses.length > targets.poses.length ||
    row.velocity.length !== 3 ||
    (slot + 1) * 3 > targets.velocity.length ||
    row.scalars.length !== targets.scalars.length ||
    targets.scalars.some((target) => slot >= target.length) ||
    (row.camera === null) !== (targets.camera === null) ||
    (row.camera !== null && (row.camera.length !== 6 || (slot + 1) * 6 > targets.camera!.length)) ||
    !fits(row.poses) ||
    !fits(row.velocity) ||
    !fits(row.scalars) ||
    (row.camera !== null && !fits(row.camera))
  )
    invalid()

  targets.poses.set(row.poses, poseOffset)
  targets.velocity.set(row.velocity, slot * 3)
  for (const [index, target] of targets.scalars.entries()) target[slot] = row.scalars[index]!
  if (row.camera) targets.camera!.set(row.camera, slot * 6)
}
