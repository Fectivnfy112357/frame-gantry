import assert from 'node:assert/strict'
import { prepareSupportedDrop } from '../../../packages/engine/scene3d/src/motion/supported-drop.ts'
import { test } from 'node:test'
import * as T from 'three'
import { preparePropPlayback } from '../../../packages/engine/scene3d/src/character/prop-playback.ts'
import { ballistic, prepareConstantAcceleration } from '../../../packages/engine/scene3d/src/motion/trajectory.ts'

test('the same source-time start, apex and landing are independent of frame rate and seek order', () => {
  for (const fps of [24, 30, 60, 120]) {
    const query = ballistic({
      initial: { position: [0, 0, 1], velocity: [4, 2, 0] },
      acceleration: [0, -8, 0],
      clock: { fps, instanceStartFrame: 2 * fps, projectSeconds: 2, localFrame: 0, validFrames: fps }
    })
    assert.deepEqual(query.at(2.5), { position: [2, 0, 1], velocity: [4, -2, 0] })
    const t = 5.5 / 24
    const fractional = query.at(2 + t)
    assert.ok(Math.abs(fractional.position[1] - (2 * t - 4 * t ** 2)) < 1e-14)
    assert.deepEqual(query.at(2), { position: [0, 0, 1], velocity: [4, 2, 0] })
    assert.deepEqual(query.at(2.25), { position: [1, 0.25, 1], velocity: [4, 0, 0] })
    assert.deepEqual(query.validRange, { startSeconds: 2, endSeconds: 3 })
    assert.throws(() => query.at(3), /E_TRAJECTORY_TIME/)
  }
})

test('trajectory validation and turning point do not read mutable caller vectors', () => {
  const initial: { position: [number, number, number]; velocity: [number, number, number] } = {
    position: [1, 2, 3],
    velocity: [0, 4, 0]
  }
  const acceleration: [number, number, number] = [0, -8, 0]
  const trajectory = prepareConstantAcceleration(initial, acceleration)
  initial.position[0] = 100
  acceleration[1] = -9
  assert.equal(trajectory.turningSeconds(1), 0.5)
  assert.equal(trajectory.turningSeconds(0), undefined)
  assert.deepEqual(trajectory.at(0.5), { position: [1, 3, 3], velocity: [0, 0, 0] })
  assert.throws(() => ballistic({ initial, acceleration, clock: undefined! }), /E_TRAJECTORY_CLOCK/)
  assert.throws(() => prepareConstantAcceleration(initial, [0, NaN, 0]), /E_TRAJECTORY_INPUT/)
  assert.throws(() => trajectory.at(Infinity), /E_TRAJECTORY_TIME/)
})

test('constant acceleration rejects only a nonrepresentable state, not a cancelled intermediate product', () => {
  const m = Number.MAX_VALUE
  const t = prepareConstantAcceleration({ position: [-m, 0, 0], velocity: [m, 0, -m] }, [0, m, m])
  // x = -m + 2m; z velocity = -m + 2m; both are representable.
  const horizontal = prepareConstantAcceleration({ position: [-m, 0, 0], velocity: [m, 0, -m] }, [0, 0, m])
  assert.deepEqual(horizontal.at(2), { position: [m, 0, 0], velocity: [m, 0, m] })
  assert.throws(() => t.at(2), /E_TRAJECTORY_INPUT: unrepresentable sample/)
})

test('malformed vectors are named trajectory input errors rather than property-access failures', () => {
  assert.throws(
    () => prepareConstantAcceleration({ position: undefined!, velocity: [0, 0, 0] }, [0, 0, 0]),
    /E_TRAJECTORY_INPUT/
  )
})

function adoptProp(motion: ReturnType<typeof preparePropPlayback>, seconds: number) {
  motion.prepareFrame(motion.sample(seconds))()
}

test('the production release consumer draws a representable finite result after a nonzero handoff', () => {
  const root = new T.Group()
  const object = new T.Object3D()
  root.add(object)
  const m = Number.MAX_VALUE
  let supportReads = 0
  const motion = preparePropPlayback(T, {
    objectId: 'extreme-prop',
    worldRoot: root,
    object,
    from: 2,
    release: 3,
    to: 6,
    acceleration: [0, 0, m],
    attachedAt(seconds, side) {
      assert.equal(seconds, 3)
      assert.equal(side, 'left')
      supportReads++
      return {
        position: [-m, 0, 0],
        quaternion: [0, 0, 0, 1],
        worldVelocity: [m, 0, -m],
        worldAngularVelocity: [0, 0, 0]
      }
    }
  })
  for (const time of [5, 3, 5]) {
    adoptProp(motion, time)
    assert.deepEqual(object.position.toArray(), [time === 3 ? -m : m, 0, 0])
    assert.deepEqual(object.quaternion.toArray(), [0, 0, 0, 1])
  }
  assert.equal(supportReads, 1)
})

test('prop playback reserves the actual transform and retires on same-root reattachment', () => {
  const root = new T.Group()
  const object = new T.Object3D()
  root.add(object)
  let ownerReads = 0
  let ownerAvailable = true
  const tilt = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 4)
  const anchor = (seconds: number, side: 'left' | 'right') => {
    if (!ownerAvailable) throw Error('support retired')
    ownerReads++
    assert.ok(seconds !== 1 || side === 'left')
    const rotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), seconds)
    const lever = new T.Vector3(1, 0, 0).applyQuaternion(rotation)
    return {
      position: new T.Vector3(seconds, 2, 0).add(lever).toArray(),
      quaternion: rotation.multiply(tilt).toArray(),
      worldVelocity: new T.Vector3(1, 0, 0).add(new T.Vector3(0, 1, 0).cross(lever)).toArray(),
      worldAngularVelocity: [0, 1, 0] as [number, number, number]
    }
  }
  const input = {
    objectId: 'held-item',
    object,
    worldRoot: root,
    from: 0,
    release: 1,
    to: 2,
    acceleration: [0, -8, 0] as [number, number, number],
    attachedAt: anchor
  }
  const first = preparePropPlayback(T, input)
  assert.throws(() => preparePropPlayback(T, { ...input, objectId: 'competing-owner' }), /E_CHARACTER_POSE_OWNERSHIP/)
  const atLaunch = anchor(1, 'left')
  const expect = (time: number) => {
    const elapsed = time - 1
    const position = new T.Vector3(...atLaunch.position)
      .addScaledVector(new T.Vector3(...atLaunch.worldVelocity), elapsed)
      .add(new T.Vector3(0, -4 * elapsed ** 2, 0))
    assert.ok(object.position.distanceTo(position) < 1e-14)
    const rotation = new T.Quaternion()
      .setFromAxisAngle(new T.Vector3(0, 1, 0), elapsed)
      .multiply(new T.Quaternion(...atLaunch.quaternion))
    // Follow the asymmetric asset's declared forward, not an unobservable axis.
    assert.ok(
      new T.Vector3(0, 0, 1)
        .applyQuaternion(rotation)
        .distanceTo(new T.Vector3(0, 0, 1).applyQuaternion(object.quaternion)) < 1e-14
    )
  }
  adoptProp(first, 1 - 1e-8)
  assert.ok(object.position.distanceTo(new T.Vector3(...atLaunch.position)) < 5e-8)
  const readsAtRelease = ownerReads
  ownerAvailable = false
  for (const time of [1.25, 1, 1.25]) {
    adoptProp(first, time)
    expect(time)
  }
  assert.equal(ownerReads, readsAtRelease, 'released state never rereads its outgoing support')
  assert.throws(() => adoptProp(first, 0.5), /support retired/)
  expect(1.25)
  const queued = first.prepareFrame(first.sample(1.1))
  root.remove(object)
  root.add(object)
  assert.throws(queued, /retired binding/)
  assert.throws(() => adoptProp(first, 1.3), /retired binding/)
  ownerAvailable = true
  const next = preparePropPlayback(T, input)
  object.visible = true
  first.retire()
  assert.equal(object.visible, true, 'the previous generation cannot hide the replacement')
  adoptProp(next, 1.4)
  expect(1.4)
  next.retire()
  assert.equal(object.visible, false)
  assert.throws(() => adoptProp(next, 1.4), /retired binding/)
})

test('an actual bounded floor prop preserves a tiny representable first rebound', () => {
  const scene = new T.Scene()
  const mesh = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial())
  scene.add(mesh)
  try {
    const e = 2 ** -54
    const drop = prepareSupportedDrop(
      T,
      {
        id: 'subtle-rebound',
        model: {},
        support: { instancePath: 'shot/probe', objectId: 'carrier', resultName: 'hold' },
        offset: [0, 0, 0],
        restitution: e,
        fromSeconds: 0.25,
        releaseSeconds: 0.5,
        toSeconds: 2
      },
      mesh,
      scene,
      (seconds) => ({
        position: [0, 1e10 * (1 - seconds), 0],
        quaternion: [0, 0, 0, 1],
        worldVelocity: [0, -1e10, 0],
        worldAngularVelocity: [0, 0, 0]
      }),
      { scope: 'shot/probe', surfaceId: 'floor', level: 0, size: [4, 4] }
    )
    const [impact] = drop.waveSource.contacts
    assert.ok(impact)
    const g = 9.81
    const approach = Math.sqrt(1e20 + 2 * g * 5e9)
    const exactHit = 0.5 + (2 * 5e9) / (1e10 + approach)
    const outgoing = e * approach
    assert.ok(Math.abs(impact.seconds - exactHit) < 2e-16)
    assert.equal(impact.relativeVelocity[1], -approach)
    const peak = exactHit + outgoing / g
    const height = (outgoing * outgoing) / (2 * g)
    for (const seconds of [peak, exactHit + (3 * outgoing) / g, peak]) {
      drop.prepareSeconds(seconds)()
      if (seconds === peak) {
        assert.ok(mesh.position.y > 0)
        assert.ok(Math.abs(mesh.position.y - height) <= 1e-28, `${mesh.position.y} != ${height}`)
      } else assert.equal(mesh.position.y, 0)
    }
  } finally {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
})
