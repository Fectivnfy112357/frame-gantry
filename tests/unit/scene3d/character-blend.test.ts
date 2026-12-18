import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { blendPose, clipAt, type ActionClip } from '../../../packages/engine/scene3d/src/character/blend.ts'

const x = new T.Vector3(1, 0, 0)
const q = (a: number) => new T.Quaternion().setFromAxisAngle(x, a)
const clip = (id: string, angle: number, weight: number): ActionClip => ({
  id,
  from: 0,
  to: 1,
  joints: ['elbow'],
  mode: 'override',
  weight: () => weight,
  sample: () => ({ elbow: q(angle) })
})
const input = { elbow: q(0), knee: q(0.3) }
const near = (a: InstanceType<typeof T.Quaternion>, b: InstanceType<typeof T.Quaternion>) =>
  assert.ok(a.angleTo(b) < 1e-6)
const layersAt = (...clips: ActionClip[]) => clips.map((clip) => ({ clip, seconds: 0.5 }))

test('partial joint weights retain the base pose, normalizing only an overweight sum', () => {
  const solve = (...clips: ActionClip[]) => blendPose(T, 'actor', input, layersAt(...clips))
  near(solve(clip('wave', 1, 0.2)).pose.elbow!, q(0.2))
  near(solve(clip('wave', 1, 0.2), clip('point', 0.5, 0.4)).pose.elbow!, q(0.4))
  near(solve(clip('wave', 1, 0.7), clip('point', 0.5, 0.7)).pose.elbow!, q(0.75))
  assert.deepEqual(solve(clip('wave', 1, 0.2)).pose.knee, input.knee)
})

test('same-priority blends are independent of declaration order and quaternion hemisphere', () => {
  const a = clip('a', 0.6, 0.3)
  const b = clip('b', 1, 0.7)
  const solve = (...clips: ActionClip[]) => blendPose(T, 'actor', input, layersAt(...clips)).pose
  assert.deepEqual(solve(a, b), solve(b, a))
  const [u, v, w, s] = q(1).toArray()
  assert.deepEqual(solve(a, b), solve(a, { ...b, sample: () => ({ elbow: new T.Quaternion(-u, -v, -w, -s) }) }))
})

test('a local clip is half-open; additive rotation uses an explicit reference', () => {
  const a = clip('wave', 1, 0.25)
  assert.deepEqual(clipAt('actor', input, a, 1), { absent: ['elbow'], joints: {} })
  assert.deepEqual(clipAt('actor', input, a, -0.001), { absent: ['elbow'], joints: {} })
  assert.ok(clipAt('actor', input, a, 0).joints.elbow)
  const d: ActionClip = { ...a, mode: 'additive', reference: { elbow: q(0.4) } }
  near(blendPose(T, 'actor', input, layersAt(d)).pose.elbow!, q(0.15))
  assert.throws(() => blendPose(T, 'actor', input, layersAt({ ...d, reference: undefined })), /actor.*wave.*reference/)
  assert.throws(() => blendPose(T, 'actor', input, layersAt(clip('bad', 1, -1))), /actor.*bad.*weight/)
  assert.throws(() => blendPose(T, 'actor', { knee: q(0) }, layersAt(a)), /actor.*wave.*elbow/)
})
