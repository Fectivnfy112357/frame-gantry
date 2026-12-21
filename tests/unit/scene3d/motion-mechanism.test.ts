import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

const near = (actual: { toArray(): number[] }, expected: number[]) =>
  actual
    .toArray()
    .forEach((value, i) => assert.ok(Math.abs(value - expected[i]!) < 1e-9, `${actual.toArray()} ≠ ${expected}`))

test('native mounted mechanism owns hinge and linked slide transforms with no actor', () => {
  const scene = new THREE.Scene()
  const root = new THREE.Group()
  root.position.set(4, 5, 0)
  scene.add(root)
  const door = new THREE.Group()
  const handle = new THREE.Group()
  root.add(door)
  door.add(handle)
  door.position.set(2, 0, 0)
  handle.position.set(1, 0, 0)
  const kit = install({ THREE }).bind(undefined, { instancePath: 'machine', readScene: () => scene })
  const bindings = [
    {
      id: 'door',
      object: door,
      kind: 'hinge',
      axis: [0, 0, 2],
      pivot: [1, 0, 0],
      range: [-Math.PI / 2, Math.PI / 2],
      driver: { kind: 'local', id: 'angle' }
    },
    {
      id: 'handle',
      object: handle,
      kind: 'slide',
      axis: [1, 0, 0],
      range: [-1, 1],
      driver: { kind: 'linked', jointId: 'door', ratio: 2, offset: 0 }
    }
  ]
  const mechanism = kit.motion.mechanism(bindings)
  assert.throws(() => kit.motion.mechanism(bindings), /E_MECHANISM_OWNER.*machine\/door/)
  assert.deepEqual(mechanism.apply(new Map([['angle', Math.PI]])), [
    { id: 'door', travel: Math.PI / 2, residual: Math.PI / 2 },
    { id: 'handle', travel: 1, residual: Math.PI - 1 }
  ])
  near(door.getWorldPosition(new THREE.Vector3()), [5, 6, 0])
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 8, 0])
  assert.throws(() => mechanism.apply(new Map()), /E_MECHANISM_DRIVE/)
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 8, 0])
  mechanism.apply(new Map([['angle', -Math.PI / 2]]))
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 4, 0])
  mechanism.apply(new Map([['angle', 0]]))
  near(handle.getWorldPosition(new THREE.Vector3()), [7, 5, 0])
  mechanism.apply(new Map([['angle', Math.PI]]))
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 8, 0])
  root.removeFromParent()
  scene.add(root)
  assert.throws(() => mechanism.apply(new Map([['angle', 0]])), /E_MECHANISM_STALE/)
  mechanism.release()
  const replacement = kit.motion.mechanism(bindings)
  replacement.release()
})

test('cannot bind a foreign scene or publish a pose after an external transform write', () => {
  const scene = new THREE.Scene()
  const foreign = new THREE.Scene()
  const object = new THREE.Group()
  const kit = install({ THREE }).bind(undefined, { instancePath: 'machine', readScene: () => scene })
  const bind = () =>
    kit.motion.mechanism([
      {
        id: 'fixed',
        object,
        kind: 'slide',
        axis: [1, 0, 0],
        range: [0, 0],
        driver: { kind: 'local', id: 'input' }
      }
    ])
  foreign.add(object)
  assert.throws(bind, /E_MECHANISM_OWNER/)
  scene.add(object)
  const mechanism = bind()
  assert.deepEqual(mechanism.apply(new Map([['input', 1]])), [{ id: 'fixed', travel: 0, residual: 1 }])
  near(object.position, [0, 0, 0])
  object.position.x = 3
  assert.throws(() => mechanism.apply(new Map([['input', 1]])), /E_MECHANISM_STALE/)
  near(object.position, [3, 0, 0])
})

test('an unrepresentable late pose publishes none of the valid earlier rows', () => {
  const scene = new THREE.Scene()
  const first = new THREE.Group()
  const last = new THREE.Group()
  last.position.x = Number.MAX_VALUE
  scene.add(first, last)
  const kit = install({ THREE }).bind(undefined, { instancePath: 'machine', readScene: () => scene })
  const slide = {
    kind: 'slide',
    axis: [1, 0, 0],
    range: [0, Number.MAX_VALUE],
    driver: { kind: 'local', id: 'drive' }
  }
  const rows = [
    { ...slide, id: 'first', object: first },
    { ...slide, id: 'last', object: last }
  ]
  assert.throws(() => kit.motion.mechanism([{ ...rows[0], kind: 'unknown' }]), /E_MECHANISM_AXIS/)
  const motion = kit.motion.mechanism(rows)
  assert.throws(() => motion.apply(new Map([['drive', Number.MAX_VALUE]])), /E_MECHANISM_POSE.*last/)
  assert.equal(first.position.x, 0)
  assert.equal(last.position.x, Number.MAX_VALUE)
  motion.release()
})

const trackClock = (localFrame: number) => ({
  fps: 24,
  projectSeconds: (96 + localFrame) / 24,
  instanceStartFrame: 96,
  localFrame,
  validFrames: 60
})

function mountTrackedParts() {
  const scene = new THREE.Scene()
  const root = new THREE.Group()
  const hinge = new THREE.Group()
  const slider = new THREE.Group()
  scene.add(root)
  root.position.set(3, 4, 5)
  root.add(hinge, slider)
  hinge.position.set(1, 0, 0)
  const kit = install({ THREE }).bind(undefined, {
    instancePath: 'machine',
    readScene: () => scene,
    instanceClock: trackClock(0)
  })
  const parts = [
    {
      id: 'hinge',
      kind: 'hinge',
      object: hinge,
      axis: [0, 0, 1],
      range: [-7, 7],
      driver: { kind: 'local', id: 'beta' }
    },
    {
      id: 'slider',
      kind: 'slide',
      object: slider,
      axis: [1, 0, 0],
      range: [-2, 2],
      driver: { kind: 'local', id: 'alpha' }
    }
  ]
  return { kit, parts, hinge, slider }
}

test('track units drive the native hinge and slide at the same host sample, independent of visitation order', () => {
  const { kit, parts, hinge, slider } = mountTrackedParts()
  const input = [
    {
      driver: 'beta',
      unit: 'deg',
      space: 'parent',
      range: [0, 360],
      extrapolate: 'hold',
      interp: 'linear',
      keys: [
        { at: 36, value: 360 },
        { at: 12, value: 0 }
      ]
    },
    {
      driver: 'alpha',
      unit: 'cm',
      space: 'parent',
      range: [-200, 200],
      extrapolate: 'extend',
      interp: 'linear',
      keys: [
        { at: 12, value: -100 },
        { at: 36, value: 100 }
      ]
    }
  ]
  const engine = kit.motion.mechanism(parts, input)
  assert.equal(engine.apply, undefined, 'opt-in track writer cannot be bypassed by manual input')
  assert.throws(() => kit.motion.mechanism(parts), /E_MECHANISM_OWNER/)
  input[0]!.keys[0]!.value = 17 // the prepared curve owns its mount-time keys
  const collect = (frame: number) => {
    const receipts = engine.applyAt(trackClock(frame))
    return {
      receipts,
      slide: slider.getWorldPosition(new THREE.Vector3()).toArray(),
      hinge: hinge.quaternion.toArray()
    }
  }
  const middle = collect(18)
  assert.deepEqual(middle.receipts, [
    { id: 'hinge', travel: Math.PI / 2, residual: 0 },
    { id: 'slider', travel: -0.5, residual: 0 }
  ])
  near(hinge.localToWorld(new THREE.Vector3(1, 0, 0)), [3, 6, 5])
  near(slider.getWorldPosition(new THREE.Vector3()), [2.5, 4, 5])
  assert.equal(collect(36).receipts[0].travel, 2 * Math.PI, 'do not wrap continuous hinge travel')
  assert.deepEqual(collect(48).slide, [5, 4, 5])
  assert.deepEqual(collect(0).slide, [1, 4, 5])
  assert.deepEqual(collect(18), middle)
  const other = mountTrackedParts()
  input[0]!.keys[0]!.value = 360
  const cold = other.kit.motion.mechanism(other.parts, input)
  assert.deepEqual(cold.applyAt(trackClock(18)), middle.receipts)
  assert.deepEqual(other.slider.getWorldPosition(new THREE.Vector3()).toArray(), middle.slide)
  engine.release()
  cold.release()
})

test('invalid track declarations and out-of-domain samples publish no partial transforms', () => {
  const { kit, parts, hinge, slider } = mountTrackedParts()
  const beta = {
    driver: 'beta',
    unit: 'rad',
    space: 'parent',
    range: [0, 2],
    extrapolate: 'hold',
    interp: 'linear',
    keys: [
      { at: 12, value: 0 },
      { at: 36, value: 2 }
    ]
  }
  const alpha = {
    driver: 'alpha',
    unit: 'm',
    space: 'parent',
    range: [0, 1],
    extrapolate: 'extend',
    interp: 'linear',
    keys: [
      { at: 12, value: 0 },
      { at: 36, value: 1 }
    ]
  }
  for (const [bad, code] of [
    [{ unit: 'deg' }, /tracks\/1\/unit/],
    [{ space: 'world' }, /tracks\/1\/space/],
    [{ range: undefined }, /tracks\/1\/range/],
    [{ driver: 'beta' }, /tracks\/1\/driver/],
    [{ interp: 'unknown' }, /tracks\/1/],
    [{ interp: 'spring' }, /tracks\/1\/extrapolate/]
  ] as const)
    assert.throws(() => kit.motion.mechanism(parts, [beta, { ...alpha, ...bad }]), code)
  const ambiguous = parts.map((part) => ({ ...part, driver: { kind: 'local', id: 'beta' } }))
  assert.throws(() => kit.motion.mechanism(ambiguous, [beta]), /incompatible joints/)
  const engine = kit.motion.mechanism(parts, [beta, alpha])
  engine.applyAt(trackClock(30))
  const original = () => [hinge.quaternion.toArray(), slider.position.toArray()]
  const before = original()
  assert.throws(() => engine.applyAt(trackClock(42)), /tracks\/1\/range/)
  assert.deepEqual(original(), before)
  assert.throws(() => engine.applyAt({ ...trackClock(24), projectSeconds: 10 }), /\/clock/)
  assert.throws(() => engine.applyAt({ ...trackClock(24), fps: 30 }), /\/clock/)
  assert.deepEqual(original(), before)
  engine.release()
  const clamped = kit.motion.mechanism(parts, [beta, { ...alpha, extrapolate: 'reject', interp: 'step' }])
  assert.throws(() => clamped.applyAt(trackClock(0)), /tracks\/1\/extrapolate/)
  assert.deepEqual(original(), before)
  assert.equal(clamped.applyAt(trackClock(30))[1].travel, 0, 'step uses prior value')
  assert.equal(clamped.applyAt(trackClock(36))[1].travel, 1, 'exact end key is in range')
  clamped.release()
})

test('an explicitly permitted spring overshoot reaches the mounted slider without losing mechanical limit residuals', () => {
  const { kit, parts, slider } = mountTrackedParts()
  const [joint] = parts.slice(1)
  const mechanism = kit.motion.mechanism(
    [{ ...joint, range: [0, 1.04] }],
    [
      {
        driver: 'alpha',
        unit: 'm',
        space: 'parent',
        range: [0, 1.2],
        extrapolate: 'hold',
        interp: 'spring',
        keys: [
          { at: 0, value: 0 },
          { at: 24, value: 1 }
        ]
      }
    ]
  )
  const [row] = mechanism.applyAt(trackClock(12))
  const overshoot = 1 + (1.70158 - 2.70158 / 2) / 4
  assert.equal(row.travel, 1.04)
  assert.ok(Math.abs(row.residual - (overshoot - 1.04)) < 1e-14)
  near(slider.getWorldPosition(new THREE.Vector3()), [4.04, 4, 5])
  assert.deepEqual(mechanism.applyAt(trackClock(24)), [{ id: 'slider', travel: 1, residual: 0 }])
  mechanism.release()
})
