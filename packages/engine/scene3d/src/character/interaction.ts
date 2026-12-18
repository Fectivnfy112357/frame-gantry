import type { Quat, Vec3 } from '@framegantry/schema'
import { attachedRigidFrame, type RigidFrame } from './rigid-attachment.ts'

export type RigidReader = (seconds: number, side: 'left' | 'right') => RigidFrame
type Owner = { id: string; from: number; to: number; read: RigidReader }
const zero: Vec3 = [0, 0, 0]

/** An object has exactly one owner at any instant in its declared window. */
export function prepareOwnership(objectId: string, input: readonly Owner[]) {
  function refuse(detail: string): never {
    throw new Error('E_CHARACTER_OWNERSHIP: ' + objectId + ' / ' + detail)
  }
  const owners = input.map((owner) => ({ ...owner })).sort((a, b) => a.from - b.from)
  if (!objectId || !owners.length) return refuse('missing owner')
  for (let i = 0; i < owners.length; i++) {
    const { id, from, to, read } = owners[i]!
    if (!id || !Number.isFinite(from) || !Number.isFinite(to) || !(from < to) || typeof read !== 'function')
      return refuse('invalid owner ' + id)
    if (i > 0 && owners[i - 1]!.to !== from) return refuse('gap or overlap at ' + from)
  }
  return (seconds: number, side: 'left' | 'right') => {
    if (!Number.isFinite(seconds)) return refuse('non-finite time')
    // Only the left limit can see the outgoing owner at the transfer instant.
    const owner = owners.find(({ from, to }) =>
      side === 'left' ? seconds > from && seconds <= to : seconds >= from && seconds < to
    )
    if (!owner) return refuse('time outside ownership window')
    return { owner: owner.id, frame: owner.read(seconds, side) }
  }
}

/** Freeze the transferred offset in the receiving owner's local space. */
export function prepareHandoff(
  T: typeof import('three'),
  objectId: string,
  seconds: number,
  old: RigidReader,
  incoming: RigidReader
): RigidReader {
  if (!objectId || !Number.isFinite(seconds)) throw new Error('E_CHARACTER_OWNERSHIP: invalid handoff')
  const object = old(seconds, 'left')
  const parent = incoming(seconds, 'right')
  // Normalize/validate through the same rigid transform boundary used for any later sample.
  const checked = (value: RigidFrame) =>
    attachedRigidFrame(T, value, {
      position: zero,
      quaternion: [0, 0, 0, 1],
      velocity: zero,
      angularVelocity: zero
    })
  const a = checked(object)
  const b = checked(parent)
  const inverse = new T.Quaternion(...b.quaternion).invert()
  const position = new T.Vector3(...a.position)
    .sub(new T.Vector3(...b.position))
    .applyQuaternion(inverse)
    .toArray() as Vec3
  const quaternion = inverse
    .clone()
    .multiply(new T.Quaternion(...a.quaternion))
    .toArray() as Quat
  const local = { position, quaternion, velocity: zero, angularVelocity: zero }
  return (at, side) => attachedRigidFrame(T, incoming(at, side), local)
}
