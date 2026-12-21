import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { bindHumanAppearance, humanBindRest } from '../../../packages/engine/scene3d/src/character/human-appearance.ts'
import { prepareDiveAction } from '../../../packages/engine/scene3d/src/character/dive-action.ts'
import { prepareGroundAction } from '../../../packages/engine/scene3d/src/character/ground-action.ts'
import { bindPoseClips } from '../../../packages/engine/scene3d/src/character/pose-driver.ts'
import { prepareSwimmingAction } from '../../../packages/engine/scene3d/src/character/swimming-action.ts'

const material = new T.MeshStandardMaterial()
const props = { skin: material, outfit: material, label: 'actor', seed: 8, height: 1.74 }

test('the production rig contains connected named joints and shares one immutable bind layout across time', () => {
  const make = bindHumanAppearance(T)
  for (const height of [1.53, 1.8, 1.95]) {
    const actor = make({ ...props, height })
    const { rig } = actor
    assert.deepEqual(rig.joints, make({ ...props, height }).rig.joints)
    const inspect = () => {
      const items: { id: string; geometry?: string }[] = []
      actor.root.traverse((node: any) => items.push({ id: node.uuid, geometry: node.geometry?.uuid }))
      return items
    }
    const before = inspect()
    for (const { id, parent, bind } of rig.joints) {
      const joint = rig.joint(id)
      const expected = (parent ? rig.joint(parent) : actor.root).localToWorld(new T.Vector3(...bind))
      assert.ok(joint.getWorldPosition(new T.Vector3()).distanceTo(expected) < 1e-9)
    }
    rig.adopt({ elbowL: new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 0.4) })
    rig.endpoint('palmL')
    assert.deepEqual(inspect(), before)
  }
})

test('palm effector is relative to the real wrist and reports missing asset or joint identities', () => {
  const make = bindHumanAppearance(T)
  const actor = make(props)
  const before = actor.rig.endpoint('palmL')
  const moved = actor.rig.endpoint('palmL', [0.1, -0.11, 0.03])
  assert.ok(before.distanceTo(moved) > 0.05)
  assert.ok(before.distanceTo(actor.rig.joint('handL').getWorldPosition(new T.Vector3())) > 0)
  assert.throws(() => actor.rig.endpoint('missing'), /actor.*missing/)
  assert.throws(() => actor.rig.joint('missing'), /actor.*missing/)
  assert.throws(() => make({ ...props, dimensions: { ...humanBindRest, upperLeg: 0 } }), /actor.*upperLeg/)
  const long = make({ ...props, dimensions: { ...humanBindRest, upperLeg: 0.64, lowerLeg: 0.33 } })
  assert.equal(long.rig.joints.find((joint) => joint.id === 'kneeL')!.length, 0.64)
  assert.equal(long.rig.joints.find((joint) => joint.id === 'footL')!.length, 0.33)
})

test('diver publishes the adopted palm tips in cast space after reverse and fractional seeks', () => {
  const actor = bindHumanAppearance(T)({ ...props, label: 'diver' })
  const cast = new T.Group()
  const scene = new T.Group()
  scene.position.set(2, -3, 6)
  scene.rotation.set(0.2, 0.4, -0.3)
  scene.scale.set(1.4, 0.85, 1.3)
  scene.add(cast)
  cast.add(actor.root)
  const action = prepareDiveAction(T, actor, {
    id: 'diver',
    launch: [0, 1, 0],
    velocity: [1, 2, 2],
    takeoffSeconds: 0.5,
    fps: 60,
    level: 0,
    diveKeepouts: []
  })
  for (const seconds of [0.25, 0.5, 0.73, 1.02, 0.731, 0.25]) {
    const actual = action.apply(seconds)
    const [left, right] = actor.sides.map(({ hand, palm }) =>
      cast.worldToLocal(hand.localToWorld(new T.Vector3(0, palm.position.y - palm.scale.y, 0)))
    )
    assert.deepEqual(actual.point, left!.multiplyScalar(0.5).addScaledVector(right!, 0.5).toArray())
    assert.equal(actual.adopted, undefined, 'render transforms do not supply physical velocity')
  }
})

test('standing and swimming use the same exclusive bound rig writer and cannot overwrite a detached joint', () => {
  const make = bindHumanAppearance(T)
  for (const mode of ['stand', 'swim']) {
    const actor = make({ ...props, label: mode })
    const left = actor.sides[0]!.arm
    const right = actor.sides[1]!.arm
    const before = left.quaternion.clone()
    const apply =
      mode === 'stand'
        ? prepareGroundAction(T, actor, 'stand', 1, 8)
        : prepareSwimmingAction(T, actor, 'crawl', 1).apply
    apply(0.75)
    assert.ok(left.quaternion.angleTo(before) > 0.01)
    assert.throws(
      () => bindPoseClips(T, 'competing', { [left.name]: left }, []),
      new RegExp('E_CHARACTER_POSE_OWNERSHIP:.*' + mode + '/rig')
    )
    const prepared = actor.rig.prepareRotations({ [right.name]: new T.Quaternion() })
    const current = right.quaternion.toArray()
    left.removeFromParent()
    assert.throws(prepared, /E_CHARACTER_POSE_OWNERSHIP: retired binding/)
    assert.throws(() => apply(0.22), /E_CHARACTER_POSE_OWNERSHIP: retired binding/)
    assert.deepEqual(right.quaternion.toArray(), current)
  }
})

test('crawl withholds only the effectors on a non-differentiable stroke boundary', () => {
  const actor = bindHumanAppearance(T)(props)
  const speed = 1
  const rate = 2 * Math.PI * (0.43 + 0.29 * speed)
  const action = prepareSwimmingAction(T, actor, 'crawl', speed)
  const names = (phase: number) => {
    const seconds = (phase - actor.phase) / rate
    action.apply(seconds)
    return action.effectors(seconds, [0, 0, 0]).map(({ name }) => name)
  }
  assert.deepEqual(names(2 * Math.PI), ['toeL', 'toeR'])
  assert.deepEqual(names(2 * Math.PI + Math.PI / 6), ['palmL', 'palmR'])
  assert.equal(names(2 * Math.PI + Math.PI / 12).length, 4)
})

test('dive adoption publishes both exact palms and all differentiable toes across crouch, takeoff and reverse seek', () => {
  const actor = bindHumanAppearance(T)({ ...props, label: 'athlete' })
  const action = prepareDiveAction(T, actor, {
    id: 'athlete',
    launch: [0, 1, 0],
    velocity: [1, 2, 2],
    takeoffSeconds: 0.5,
    fps: 60,
    level: 0,
    diveKeepouts: []
  })
  const endpoints = (seconds: number) => {
    action.apply(seconds)
    return actor.sides.map(({ foot, shoe }) =>
      foot.localToWorld(new T.Vector3(0, shoe.position.y - shoe.scale.y, shoe.position.z + shoe.scale.z * 0.5))
    )
  }
  const delta = 1e-6
  for (const t of [0.25, 0.5631, 0.82, 1.25, 0.5631, 0.25]) {
    const prior = endpoints(t - delta)
    const next = endpoints(t + delta)
    const physical = endpoints(t)
    const sample = action.apply(t).adopted?.value
    assert.ok(sample)
    assert.equal(sample.root.seconds, t)
    assert.deepEqual(
      sample.sample.endpoints.map((endpoint) => endpoint.pointId),
      ['palmL', 'palmR', 'toeL', 'toeR']
    )
    for (const [i, endpoint] of sample.sample.endpoints.slice(2).entries()) {
      assert.ok(physical[i]!.distanceTo(new T.Vector3(...endpoint.worldPoint)) < 1e-10)
      const independent = next[i]!.sub(prior[i]!).multiplyScalar(1 / (2 * delta))
      assert.ok(
        independent.distanceTo(new T.Vector3(...endpoint.worldVelocity)) < 1e-6,
        [t, endpoint.pointId, endpoint.worldVelocity, independent.toArray()].join(' / ')
      )
    }
  }
  assert.equal(action.apply(0.5).adopted, undefined, 'undefined derivative at takeoff is not reported as zero')
})

test('the initial crouch publishes palms but not a fabricated two-sided toe rate', () => {
  const actor = bindHumanAppearance(T)({ ...props, label: 'crouch-edge' })
  const start = 0.88 - 0.38
  const action = prepareDiveAction(T, actor, {
    id: 'crouch-edge',
    launch: [0, 1, 0],
    velocity: [1, 2, 2],
    takeoffSeconds: 0.88,
    fps: 50,
    level: 0,
    diveKeepouts: []
  })
  const toe = (t: number) => {
    action.apply(t)
    const { foot, shoe } = actor.sides[0]!
    return foot.localToWorld(new T.Vector3(0, shoe.position.y - shoe.scale.y, shoe.position.z + shoe.scale.z * 0.5))
  }
  const left = toe(start - 1e-5)
  const at = toe(start)
  const right = toe(start + 1e-5)
  assert.ok(left.distanceTo(at) < 1e-12)
  assert.ok(right.distanceTo(at) > 1e-8, 'the actual bone is not stationary on the right of the boundary')
  assert.deepEqual(
    action.apply(start).adopted?.value.sample.endpoints.map(({ pointId }) => pointId),
    ['palmL', 'palmR']
  )
  assert.equal(action.apply(start + 1e-5).adopted?.value.sample.endpoints.length, 4)
})
