import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import character from '../../../components/shots/character/src/index.ts'
import action from '../../../components/shots/character-action/src/index.ts'
import { bindPoseClips } from '../../../packages/engine/scene3d/src/character/pose-driver.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import type { ActionClip } from '../../../packages/engine/scene3d/src/character/blend.ts'

const material = new T.MeshStandardMaterial()
const clockAt = (localFrame: number) => ({ fps: 30, localFrame, validFrames: 60 })
type Nodes = Record<string, InstanceType<typeof T.Object3D>>

function mount(component: typeof action | typeof character, label?: string) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera()
  const el = {}
  let joints: Nodes | undefined
  component.mount(el, {
    three: T,
    scene,
    camera,
    clock: clockAt(0),
    material: () => material,
    light: () => ({ position: { set() {}, copy() {} } }),
    slots: { label },
    scene3d: {
      character: {
        bindClips(name: string, nodes: Nodes, clips: readonly ActionClip[]) {
          assert.equal(joints, undefined)
          joints = nodes
          return bindPoseClips(T, name, nodes, clips)
        }
      }
    }
  })
  function draw(localFrame: number) {
    component.drawAt({ el, clock: clockAt(localFrame) })
    scene.updateMatrixWorld(true)
    const pose = Object.fromEntries(Object.entries(joints ?? {}).map(([id, joint]) => [id, joint.quaternion.toArray()]))
    const defined = [...scene.children[1]!.children[0]!.matrix.elements]
    return { pose, position: defined.slice(12, 15) }
  }
  if (!joints) assert.fail('component must use the owned pose entry')
  return { draw, camera, scene }
}

test('both real character components seek by absolute local time and never rewrite committed/candidate camera while posing', () => {
  for (const component of [character, action]) {
    const { draw, camera } = mount(component)
    const committed = camera.position.clone().add(new T.Vector3(2, 3, 4))
    camera.position.copy(committed)
    const elsewhere = camera.quaternion.clone()
    const first = draw(13.5)
    for (let i = 0; i < 40; i++) draw(i)
    assert.deepEqual(draw(13.5), first)
    assert.notDeepEqual(draw(0).pose, first.pose)
    assert.ok(camera.position.equals(committed))
    assert.ok(camera.quaternion.equals(elsewhere))
  }
})

test('changing only the authored arm channel preserves the rest of the visual pose', () => {
  const { draw } = mount(action, 'arms')
  const a = draw(0)
  const b = draw(15)
  assert.notDeepEqual(a.pose.shoulderL, b.pose.shoulderL)
  assert.deepEqual(a.pose.thighR, b.pose.thighR)
  assert.deepEqual(a.pose.head, b.pose.head)
  assert.deepEqual(a.pose.chest, b.pose.chest)
  assert.deepEqual(a.position, b.position)
})

test('existing label selects arms or legs, and unrecognized input still selects the full pose', () => {
  const rest = mount(action, 'all').draw(0).pose
  const arms = mount(action, 'arms').draw(15).pose
  const legs = mount(action, 'legs').draw(15).pose
  const fallback = mount(action, 'wave').draw(15).pose
  assert.notDeepEqual(arms.shoulderL, rest.shoulderL)
  assert.deepEqual(arms.thighL, rest.thighL)
  assert.notDeepEqual(legs.thighL, rest.thighL)
  assert.deepEqual(legs.shoulderL, rest.shoulderL)
  assert.deepEqual(fallback, mount(action).draw(15).pose)
  assert.notDeepEqual(fallback.shoulderL, rest.shoulderL)
  assert.notDeepEqual(fallback.thighL, rest.thighL)
})

test('missing render bones, invalid quaternions and nonfinite weights fail without a partial new pose', () => {
  const left = new T.Group(),
    right = new T.Group()
  const identity = () => new T.Quaternion()
  const clip: ActionClip = {
    id: 'wave',
    from: 0,
    to: 1,
    joints: ['left', 'right'],
    mode: 'override',
    weight: (seconds) => (seconds > 0.5 ? Infinity : 1),
    sample: (seconds) => ({
      left: new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2),
      right: seconds > 0.3 ? new T.Quaternion(0, 0, 0, 0) : identity()
    })
  }
  assert.throws(() => bindPoseClips(T, 'actor', { left }, [clip]), /actor.*wave.*right/)
  const apply = bindPoseClips(T, 'actor', { left, right }, [clip])
  assert.throws(() => apply(0.4), /actor.*wave.*right/)
  assert.deepEqual(left.quaternion.toArray(), identity().toArray())
  assert.throws(() => apply(0.6), /actor.*wave/)
  assert.deepEqual(left.quaternion.toArray(), identity().toArray())
  apply(0.2)
  assert.ok(left.quaternion.angleTo(identity()) > 1)
  apply(1)
  assert.deepEqual(left.quaternion.toArray(), identity().toArray())
})

test('the installed clip writer adopts a unit rotation outside the active window', () => {
  const joint = new T.Group()
  joint.quaternion.set(0, 0, 0, 2)
  const clip: ActionClip = {
    id: 'tilt',
    from: 0,
    to: 1,
    joints: ['joint'],
    mode: 'override',
    weight: () => 1,
    sample: () => ({ joint: new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 0.4) })
  }
  const apply = install({ THREE: T }).bind({}).character.bindClips('actor', { joint }, [clip])
  apply(0.5)
  assert.ok(joint.quaternion.angleTo(new T.Quaternion()) > 0.39)
  apply(1)
  assert.deepEqual(joint.quaternion.toArray(), [0, 0, 0, 1])
  apply(0)
  apply(1)
  assert.deepEqual(joint.quaternion.toArray(), [0, 0, 0, 1])
})

test('public local clip blending keeps both posture transitions continuous above the seat and world travel single-owned', () => {
  const api = install({ THREE: T }).bind({}).character
  const root = new T.Group()
  const thigh = new T.Group()
  const pelvis = new T.Group()
  const arm = new T.Group()
  root.add(thigh)
  thigh.add(pelvis)
  pelvis.add(arm)
  pelvis.position.y = 1
  const x = new T.Vector3(1, 0, 0)
  const q = (angle: number) => new T.Quaternion().setFromAxisAngle(x, angle)
  const clamp = (x: number) => Math.max(0, Math.min(1, x))
  const smooth = (x: number) => {
    const t = clamp(x)
    return t * t * (3 - 2 * t)
  }
  const rise = (t: number) => smooth((t - 0.5) / 0.5)
  const walk = (t: number) => smooth((t - 1.25) / 0.5)
  const apply = api.bindClips('staged-rig', { thigh, arm }, [
    {
      id: 'sit',
      from: 0,
      to: 1,
      joints: ['thigh'],
      mode: 'override',
      sample: () => ({ thigh: q(Math.PI / 3) }),
      weight: (t: number) => 1 - rise(t)
    },
    {
      id: 'rise',
      from: 0.5,
      to: 1.75,
      joints: ['thigh'],
      mode: 'override',
      sample: () => ({ thigh: q(0) }),
      weight: (t: number) => rise(t) * (1 - walk(t))
    },
    {
      id: 'walk',
      from: 1.25,
      to: 2.5,
      joints: ['thigh'],
      mode: 'override',
      sample: (t: number) => ({ thigh: q(0.16 * Math.sin((t - 1.25) * Math.PI * 4)) }),
      weight: walk
    },
    {
      id: 'wave',
      from: 1.25,
      to: 2.5,
      joints: ['arm'],
      mode: 'override',
      sample: () => ({ arm: q(1) }),
      weight: () => 0.2
    }
  ])
  const position = new T.Vector3()
  function at(seconds: number) {
    // This is the independent motion owner. The clip solver receives only the local rig.
    root.position.x = seconds * 0.6
    const before = root.position.toArray()
    apply(seconds)
    assert.deepEqual(root.position.toArray(), before)
    return { x: root.position.x, height: pelvis.getWorldPosition(position).y, arm: arm.quaternion.angleTo(q(0)) }
  }
  const expected = at(1.5)
  assert.ok(Math.abs(expected.arm - 0.2) < 1e-6)
  for (const fps of [24, 60]) {
    let former = at(0)
    assert.ok(Math.abs(former.height - 0.5) < 1e-12)
    for (let frame = 1; frame <= 2 * fps; frame++) {
      const next = at(frame / fps)
      assert.ok(Math.abs(next.x - former.x - 0.6 / fps) < 1e-12)
      assert.ok(next.height >= 0.5 - 1e-12)
      assert.ok(Math.abs(next.height - former.height) <= 3 / fps)
      former = next
    }
    assert.deepEqual(at(1.5), expected)
  }
})

test('a clip callback cannot write after retiring its mounted joint and binding another owner', () => {
  const api = install({ THREE: T }).bind({}).character
  const scene = new T.Scene()
  const first = new T.Group()
  const replacement = new T.Group()
  const joint = new T.Bone()
  const sibling = new T.Bone()
  joint.name = 'shared-live-joint'
  scene.add(first, replacement)
  first.add(joint, sibling)
  const held = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 0.35)
  const old = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 1.2)
  const window = { from: 0, to: 1, mode: 'override', weight: () => 1 }
  const apply = api.bindClips('initial', { joint, sibling }, [
    {
      ...window,
      id: 'retiring-sample',
      joints: ['joint', 'sibling'],
      sample() {
        replacement.add(joint)
        api.bindClips('replacement', { joint }, [
          {
            ...window,
            id: 'replacement-sample',
            joints: ['joint'],
            sample: () => ({ joint: held })
          }
        ])(0.25)
        return { joint: old, sibling: old }
      }
    }
  ])
  assert.throws(() => apply(0.25), /E_CHARACTER_POSE_OWNERSHIP.*retired binding for initial/)
  assert.equal(joint.parent, replacement)
  assert.ok(joint.quaternion.angleTo(held) < 1e-7)
  assert.deepEqual(sibling.quaternion.toArray(), [0, 0, 0, 1], 'none of the old solver’s joints is adopted')
})
