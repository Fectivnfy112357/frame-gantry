import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareWorldMotion, type WorldMotionInput } from '@framegantry/scene3d/internal/world-motion'
import { contactIntervals } from '../../../packages/engine/scene3d/src/motion/contact-intervals.ts'

const base: WorldMotionInput = {
  object: 'actor',
  stepsPerSecond: 8,
  partId: 'foot',
  seed: 1,
  sourceSeconds: [0, 4],
  keys: [
    { frame: 0, position: [0, 0, 0] },
    { frame: 8, position: [0, 1, 0] },
    { frame: 16, position: [1, 2, 0] },
    { frame: 20, position: [1, 3, 0] },
    { frame: 24, position: [1, 3, 0] },
    { frame: 32, position: [1, 4, 0] }
  ],
  surfaces: [{ id: 'lift', min: [-2, -1, -1], max: [2, 0, 1], velocity: [0, 1, 0], support: true }]
}
test('移动上表面先附着、滑移、脱离再附着，保留相对速度、局部位置和连续交次', () => {
  const path = prepareWorldMotion(base)
  assert.deepEqual(
    path.intervals.map((v) => [v.start, v.end, v.initial, v.crossingIndex]),
    [
      [0, 2, true, 0],
      [3, 4, false, 1]
    ]
  )
  assert.equal(path.sampleAt(3).contacts[0]?.kind, 'attached')
  assert.equal(path.sampleAt(2).contacts.length, 0)
  assert.equal(path.sampleAt(0.5).contacts[0]?.kind, 'attached')
  const slide = path.sampleAt(1.5).contacts[0]!
  assert.equal(slide.kind, 'sliding')
  assert.deepEqual(slide.local, [2.5, 1, 1])
  assert.deepEqual(slide.relativeVelocity, [1, 0, 0])
  assert.equal(path.events[2]!.relativeVelocity[1], -1)
  assert.throws(() => contactIntervals(path.events.slice(1), 0, 4))
  assert.throws(() => contactIntervals([...path.events, path.events[0]!], 0, 4))
  assert.throws(() =>
    prepareWorldMotion({ ...base, keys: [{ frame: 0, position: [0, -1, 0] }, ...base.keys.slice(1)] })
  )
})
const water: WorldMotionInput = {
  ...base,
  surfaces: [
    {
      id: 'pool',
      min: [-1, -2, -1],
      max: [4, 0, 1],
      velocity: [0, 0, 0],
      water: { shoreSlopeX: 0.5, wakeSeconds: 0.25, decaySeconds: 1 }
    }
  ],
  keys: [
    { frame: 0, position: [0, 1, 0] },
    { frame: 8, position: [0, -1, 0] },
    { frame: 16, position: [1, -1, 0] },
    { frame: 24, position: [1, 1, 0] },
    { frame: 32, position: [0, 1, 0] }
  ],
  spray: { acceleration: [0, 0, 0], lifeSeconds: 1, ratePerSecond: 1, windowSeconds: 1 }
}
test('落体入水、拖行与抬离的反馈延迟一个源步，尾流向后，离开消退，干岸与初态无伪冲击', () => {
  const path = prepareWorldMotion(water)
  assert.deepEqual(
    path.events.map((v) => [v.kind, v.seconds]),
    [
      ['enter', 0.5],
      ['exit', 2.5]
    ]
  )
  assert.equal(path.sampleAt(1.25).feedback.length, 0)
  const wake = path.sampleAt(1.375).feedback[0]!
  assert.equal(wake.direction[0], -1)
  assert.ok(wake.foam > path.sampleAt(1.5).feedback[0]!.foam)
  assert.equal(path.sampleAt(3.5).feedback.length, 0)
  assert.equal(path.sampleAt(0.75).contacts[0]?.depth, 0.5)
  const dry = prepareWorldMotion({
    ...water,
    keys: [
      { frame: 0, position: [3.5, 1, 0] },
      { frame: 32, position: [3.5, -1, 0] }
    ]
  })
  assert.equal(dry.events.length, 0)
  const immersed = prepareWorldMotion({ ...water, keys: [{ frame: 0, position: [0, -1, 0] }, ...water.keys.slice(1)] })
  assert.equal(immersed.events[0]!.isInitialOverlap, true)
  assert.deepEqual(immersed.sampleAt(0).particles, [])
})
test('动态水面与斜岸和往复运动按相对速度求交，固定步输运反向定位和重放无漂移', () => {
  const pool = water.surfaces[0]!
  const levels = (values: [number, number][]) =>
    prepareWorldMotion({ ...water, surfaces: [{ ...pool, water: { ...pool.water!, levels: values } }] })
  assert.throws(
    () =>
      levels([
        [0, 0],
        [2, 1]
      ]),
    /uncovered time/
  )
  assert.throws(
    () =>
      levels([
        [0, 0],
        [2, 1],
        [2, -1],
        [4, 0]
      ]),
    /invalid keys/
  )
  assert.throws(
    () =>
      levels([
        [0, 0],
        [2, -2],
        [4, 0]
      ]),
    /collapsed water/
  )
  const moving = prepareWorldMotion({
    ...water,
    surfaces: [{ ...water.surfaces[0]!, velocity: [0, 1, 0] }],
    keys: [
      { frame: 0, position: [0, 1, 0] },
      { frame: 32, position: [0, 1, 0] }
    ]
  })
  assert.deepEqual(
    moving.events.map((e) => e.seconds),
    [1, 2.5]
  )
  for (const v of [0, -1, 1]) {
    const path = prepareWorldMotion({
      ...water,
      spray: {
        ...water.spray!,
        wind: {
          id: 'wind',
          origin: [0, 0, 0],
          basis: [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1]
          ],
          spacing: [1, 1, 1],
          size: [1, 1, 1],
          components: 3,
          unit: 'm/s',
          encoding: 'float32',
          space: 'world',
          outside: 'clamp',
          interpolation: 'linear',
          location: 'center',
          times: [0],
          values: [v, 0, 0]
        }
      }
    })
    const at = path.sampleAt(1.125)
    assert.equal(at.particles[0]!.position[0], 0.625 * v)
    assert.equal(path.sampleAt(0.5).particles[0]!.position[0], 0)
    assert.deepEqual(path.sampleAt(1.125), at)
  }
})
