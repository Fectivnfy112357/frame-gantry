import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { solveGaze } from '../../../packages/engine/scene3d/src/character/gaze.ts'
import { prepareGroundAction } from '../../../packages/engine/scene3d/src/character/ground-action.ts'
import { bindHumanAppearance } from '../../../packages/engine/scene3d/src/character/human-appearance.ts'
import { prepareHandoff, prepareOwnership } from '../../../packages/engine/scene3d/src/character/interaction.ts'

const create = bindHumanAppearance(T)
const material = new T.MeshStandardMaterial()
const actor = (label: string, seed: number) => create({ skin: material, outfit: material, label, seed, height: 1.74 })
const z = new T.Vector3(0, 0, 1)

test('a rear target uses the actual head-neck chain without rewriting torso or placed root', () => {
  const person = actor('gazing', 8)
  const { rig, root } = person
  root.rotation.y = 0.41
  const torso = new T.Quaternion().setFromAxisAngle(z, 0.2)
  const combined = solveGaze(
    T,
    rig.id,
    [0, 0, -1],
    [
      { joint: 'neck', yaw: 0.3, pitch: 0.1 },
      { joint: 'head', yaw: 0.6, pitch: 0.4 }
    ]
  )
  const [neck, head] = ['neck', 'head'].map((name) => {
    const { pitch, yaw } = combined.rotations.get(name)!
    return new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, 0, 'YXZ'))
  })
  rig.adopt({ chest: torso, neck: neck!, head: head! })
  assert.ok(1 - Math.abs(rig.joint('chest').quaternion.dot(torso)) < 1e-15)
  assert.equal(root.rotation.y, 0.41)
  const relative = rig.joint('neck').quaternion.clone().multiply(rig.joint('head').quaternion)
  const forward = z.clone().applyQuaternion(relative)
  assert.ok(Math.abs(forward.angleTo(z) - 0.9) < 1e-12)
  assert.ok(Math.abs(forward.angleTo(z.clone().negate()) - combined.unmetAngle) < 1e-12)
})

test('independent walking actors retain phase and provide continuous world-pose handoff references', () => {
  const giver = actor('giver', 8)
  const receiver = actor('receiver', 13)
  const sampleReceiver = prepareGroundAction(T, receiver, 'walk', 0.7, 13)
  const reader =
    (person: typeof giver, speed: number, sample: (seconds: number) => void, offset: number) => (seconds: number) => {
      function pose(t: number) {
        person.root.position.x = offset + speed * t
        sample(t)
        return {
          p: person.rig.endpoint('palmL'),
          q: person.rig.joint('handL').getWorldQuaternion(new T.Quaternion()).normalize()
        }
      }
      const h = 1e-5
      const before = pose(seconds - h)
      const after = pose(seconds + h)
      const center = pose(seconds)
      const delta = after.q.multiply(before.q.invert()).normalize()
      const axis = new T.Vector3(delta.x, delta.y, delta.z).multiplyScalar(delta.w < 0 ? -1 : 1)
      const sinHalfAngle = axis.length()
      return {
        position: center.p.toArray(),
        quaternion: center.q.toArray(),
        worldVelocity: after.p
          .sub(before.p)
          .divideScalar(2 * h)
          .toArray(),
        worldAngularVelocity: axis
          .multiplyScalar(sinHalfAngle ? Math.atan2(sinHalfAngle, Math.abs(delta.w)) / (h * sinHalfAngle) : 0)
          .toArray()
      }
    }
  const incoming = reader(receiver, 0.7, sampleReceiver, 0.65)
  const slow = reader(giver, 0.45, prepareGroundAction(T, giver, 'walk', 0.45, 8), 0)
  const fast = reader(giver, 1.4, prepareGroundAction(T, giver, 'walk', 1.4, 8), 0)
  const transfer = 0.43
  const reference = incoming(transfer)
  assert.notDeepEqual(slow(transfer).position, fast(transfer).position)
  incoming(0.1)
  assert.deepEqual(incoming(transfer), reference)
  const handoff = prepareHandoff(T, 'prop', transfer, slow, incoming)
  const sample = prepareOwnership('prop', [
    { id: giver.rig.id, from: 0, to: transfer, read: slow },
    { id: receiver.rig.id, from: transfer, to: 1, read: handoff }
  ])
  const next = sample(0.8, 'right')
  const left = sample(transfer, 'left')
  const right = sample(transfer, 'right')
  assert.deepEqual([left.owner, right.owner], [giver.rig.id, receiver.rig.id])
  assert.ok(new T.Vector3(...left.frame.position).distanceTo(new T.Vector3(...right.frame.position)) < 1e-12)
  assert.ok(new T.Quaternion(...left.frame.quaternion).angleTo(new T.Quaternion(...right.frame.quaternion)) < 1e-7)
  assert.deepEqual(sample(0.8, 'right'), next)
})
