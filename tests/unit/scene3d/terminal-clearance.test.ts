import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {
  certifyDiveClearance,
  diveTerminalTrack
} from '../../../packages/engine/scene3d/src/character/terminal-clearance.ts'
import {
  createDiveConstraintSources,
  type DiveConstraint
} from '../../../packages/engine/scene3d/src/character/dive-constraint-sources.ts'
import type { BuiltScene } from '../../../packages/engine/scene3d/src/scene-doc.ts'

const flight = {
  launch: [0, 0, 0],
  velocity: [0, 4, 1],
  gravity: 9.81,
  yaw: 0,
  end: 0.82,
  angleLimit: Math.PI * 0.91,
  rotationTime: 0.64,
  widthScale: 0.8,
  prelaunchDip: 0.2
} satisfies Parameters<typeof diveTerminalTrack>[0]

test('a small interior crossing between two clear endpoints is not certified as clear', () => {
  const track = diveTerminalTrack(flight, [0.1, 0.4, 0])
  const point = track.point(0.317213)
  const target: DiveConstraint = {
    id: 'late-neighbor',
    supported: true,
    bounds: {
      min: [point[0] - 1e-4, point[1] - 1e-4, point[2] - 1e-4],
      max: [point[0] + 1e-4, point[1] + 1e-4, point[2] + 1e-4]
    }
  }
  assert.ok(track.point(track.from)[1] < target.bounds!.min[1])
  assert.ok(track.point(track.to)[1] < target.bounds!.min[1])
  assert.match(certifyDiveClearance([track], [target])!, /late-neighbor: contains an evaluated terminal/)
  assert.equal(certifyDiveClearance([diveTerminalTrack(flight, [0.11, 0.4, 0])], [target]), null)
})

test('distant unsupported shapes are ignored; near unsupported shapes and unbounded moving owners are not declared safe', () => {
  const track = diveTerminalTrack(flight, [0.1, 0.4, 0])
  const far: DiveConstraint = { id: 'far', supported: false, bounds: { min: [10, 0, 0], max: [11, 1, 1] } }
  const near: DiveConstraint = { id: 'near', supported: false, bounds: { min: [0, -1, -1], max: [1, 3, 2] } }
  assert.equal(certifyDiveClearance([track], [far]), null)
  assert.match(certifyDiveClearance([track], [far, near])!, /near: unsupported/)
  assert.match(
    certifyDiveClearance([track], [{ id: 'moving', supported: false, bounds: null }])!,
    /moving: declared motion has no finite/
  )
})

test('only owned and mounted SceneDoc members are captured and changes before preparation are rejected', () => {
  const shot = new T.Scene()
  const other = new T.Scene()
  const looksPhysical = new T.Group()
  shot.add(looksPhysical)
  const constraints = createDiveConstraintSources(T)
  const unrelatedBinding = createDiveConstraintSources(T)
  function build(id: string, x: number) {
    const root = new T.Group()
    const object = new T.Group()
    object.position.set(x, 0, 0)
    root.add(object)
    const artifact = {
      root,
      entities: [{ id, object, physics: { motion: 'static', collider: { shape: 'box', size: [1, 1, 1] } } }]
    } as BuiltScene
    return { root, object, artifact }
  }
  const owner = build('wall', 2),
    elsewhere = build('elsewhere', 3),
    unowned = build('not-owned', 4)
  constraints.add(owner.artifact)
  constraints.add(elsewhere.artifact)
  unrelatedBinding.add(unowned.artifact)
  shot.add(owner.root, unowned.root)
  other.add(elsewhere.root)
  const prepared = constraints.capture(shot)
  assert.deepEqual(prepared.members, [
    { id: 'wall', bounds: { min: [1.5, -0.5, -0.5], max: [2.5, 0.5, 0.5] }, supported: true }
  ])
  prepared.verify()
  owner.object.position.x = 10
  assert.throws(() => prepared.verify(), /collider version changed/)
  owner.object.position.x = 2
  elsewhere.root.removeFromParent()
  shot.add(elsewhere.root)
  assert.throws(() => prepared.verify(), /collider version changed/)
})
