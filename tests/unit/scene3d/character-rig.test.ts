import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { bindHumanAppearance, humanBindRest } from '../../../packages/engine/scene3d/src/character/human-appearance.ts'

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
