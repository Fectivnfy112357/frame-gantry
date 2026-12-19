import type { Vec3 } from '@framegantry/schema'
import { prepareOwnership } from './interaction.ts'
import { releaseFromLeft, type RigidFrame } from './rigid-attachment.ts'
import { prepareReleasedFlight } from '../motion/released-flight.ts'

import { claimPose } from './pose-ownership.ts'

type PropObject = InstanceType<(typeof import('three'))['Object3D']>

/** Bind an explicitly authored attachment to a root-owned prop. No input is inferred from geometry proximity. */
export function preparePropPlayback(
  T: typeof import('three'),
  input: {
    objectId: string
    object: PropObject
    worldRoot: PropObject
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
  const identity = new T.Matrix4()
  function checkRoot() {
    if (object.parent !== worldRoot) throw Error('E_PROP_OWNER: prop requires its declared identity world root')
    worldRoot.updateWorldMatrix(true, false)
    if (!worldRoot.matrixWorld.equals(identity))
      throw Error('E_PROP_OWNER: prop requires its declared identity world root')
  }
  checkRoot()
  const ownership = claimPose(
    objectId + '/prop-transform',
    [{ node: object, access: 'write', name: objectId }],
    [object, worldRoot]
  )
  let state: ReturnType<typeof releaseFromLeft>
  let flightAtElapsed: ReturnType<typeof prepareReleasedFlight>
  try {
    state = releaseFromLeft(objectId, release, attachedAt)
    flightAtElapsed = prepareReleasedFlight(T, { ...state, seconds: 0 }, input.acceleration)
  } catch (error) {
    ownership.release()
    throw error
  }
  const read = prepareOwnership(objectId, [
    { id: 'support', from, to: release, read: attachedAt },
    { id: 'motion', from: release, to, read: (seconds) => flightAtElapsed(seconds - release) }
  ])
  function verify() {
    checkRoot()
    ownership.verify()
  }
  function sample(seconds: number) {
    verify()
    if (!Number.isFinite(seconds) || seconds < from || seconds >= to) throw Error('E_PROP_WINDOW')
    return read(seconds, 'right').frame
  }
  function prepareFrame(frame: RigidFrame) {
    verify()
    const { position, quaternion } = frame
    if (
      !Array.isArray(position) ||
      position.length !== 3 ||
      !Array.isArray(quaternion) ||
      quaternion.length !== 4 ||
      ![...position, ...quaternion].every(Number.isFinite) ||
      quaternion.every((v) => v === 0)
    )
      throw Error('E_PROP_FRAME: invalid pose')
    const p: Vec3 = [...position]
    const q: RigidFrame['quaternion'] = [...quaternion]
    return () => {
      verify()
      object.position.set(...p)
      object.quaternion.set(...q)
      object.updateMatrix()
    }
  }
  function retire() {
    // Only the currently live playback may change this object's visibility.
    // An older retired playback must not hide a new generation on disposal.
    try {
      ownership.verify()
      object.visible = false
    } catch {
      // Detachment retires the old lease; it no longer owns visibility.
    } finally {
      ownership.release()
    }
  }
  return {
    release: state,
    flightAtElapsed,
    sample,
    prepareFrame,
    verify,
    retire
  }
}
