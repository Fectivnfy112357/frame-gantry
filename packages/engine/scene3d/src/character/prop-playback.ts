import type { Vec3 } from '@framegantry/schema'
import { prepareOwnership } from './interaction.ts'
import { releaseFromLeft, type RigidFrame } from './rigid-attachment.ts'
import { prepareReleasedFlight } from '../motion/released-flight.ts'

type PropObject = {
  parent: unknown
  position: { set(x: number, y: number, z: number): unknown }
  quaternion: { set(x: number, y: number, z: number, w: number): unknown }
  updateMatrix(): void
}
type WorldRoot = {
  matrixWorld: { equals(other: unknown): boolean }
  updateWorldMatrix(parents: boolean, children: boolean): void
}
/** Bind an explicitly authored attachment to a root-owned prop. No input is inferred from geometry proximity. */
export function preparePropPlayback(
  T: typeof import('three'),
  input: {
    objectId: string
    object: PropObject
    worldRoot: WorldRoot
    from: number
    release: number
    to: number
    acceleration: Vec3
    attachedAt(seconds: number, side: 'left' | 'right'): RigidFrame
  }
) {
  const { objectId, object, worldRoot, from, release, to, attachedAt } = input
  if (![from, release, to].every(Number.isFinite) || !(from < release && release < to))
    throw Error('E_PROP_WINDOW: expected nonempty attachment and flight intervals')
  const state = releaseFromLeft(objectId, release, attachedAt)
  const flightAtElapsed = prepareReleasedFlight(T, { ...state, seconds: 0 }, input.acceleration)
  const identity = new T.Matrix4()
  const read = prepareOwnership(objectId, [
    { id: 'support', from, to: release, read: attachedAt },
    { id: 'motion', from: release, to, read: (seconds) => flightAtElapsed(seconds - release) }
  ])
  function sample(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < from || seconds >= to) throw Error('E_PROP_WINDOW')
    return read(seconds, 'right').frame
  }
  function adoptFrame(frame: RigidFrame) {
    // Output is a world value. Do not write it as a local pose beneath an arbitrary transform.
    worldRoot.updateWorldMatrix(true, false)
    if (object.parent !== worldRoot || !worldRoot.matrixWorld.equals(identity))
      throw Error('E_PROP_OWNER: prop requires its declared identity world root')
    if (
      frame.position.length !== 3 ||
      frame.quaternion.length !== 4 ||
      ![...frame.position, ...frame.quaternion].every(Number.isFinite) ||
      frame.quaternion.every((v) => v === 0)
    )
      throw Error('E_PROP_FRAME: invalid pose')
    object.position.set(...frame.position)
    object.quaternion.set(...frame.quaternion)
    object.updateMatrix()
  }
  return {
    release: state,
    flightAtElapsed,
    sample,
    adoptFrame,
    drawAt(seconds: number) {
      adoptFrame(sample(seconds))
    }
  }
}
