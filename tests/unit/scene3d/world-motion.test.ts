import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareWorldMotion, type WorldMotionInput } from '@framegantry/scene3d/internal/world-motion'

function motion(xs: number[], min = 0, max = 1): WorldMotionInput {
  return {
    object: 'A',
    partId: 'tip',
    seed: 41,
    stepsPerSecond: 120,
    sourceSeconds: [0, xs.length - 1],
    keys: xs.map((x, i) => ({ frame: i * 120, position: [x, 0, 0] })),
    surfaces: [{ id: 'tank', min: [min, -1, -1], max: [max, 1, 1], velocity: [0, 0, 0] }],
    spray: { ratePerSecond: 1, windowSeconds: 1 / 16, lifeSeconds: 1 / 8, acceleration: [0, -9.81, 0] }
  }
}
const near = (x: number, expected: number) => assert.ok(Math.abs(x - expected) < 1e-12, x + ' vs ' + expected)

test('窄槽同一步进出，发射沿负 X，离开后仍按源年龄取样且到期消失', () => {
  const input = motion([-8, 4], 0.01, 0.02)
  input.sourceSeconds = [0, 3]
  input.keys = [input.keys[0]!, { frame: 360, position: [4, 0, 0] }]
  const { events, sampleAt } = prepareWorldMotion(input)
  assert.deepEqual(
    events.map((e) => [e.seconds, e.kind, e.crossingIndex, e.worldNormal]),
    [
      [2.0025, 'enter', 0, [-1, 0, 0]],
      [2.005, 'exit', 0, [1, 0, 0]]
    ]
  )
  assert.equal(sampleAt(2).particles.length, 0)
  const a = sampleAt(97 / 48)
  assert.equal(a.particles.length, 1)
  const d = a.particles[0]!
  const age = 1 / 48 - 0.0025
  near(d.position[0], 0.01 - 4 * age)
  near(d.position[1], (-9.81 * age * age) / 2)
  assert.equal(sampleAt(103 / 48).particles.length, 0)
  assert.deepEqual(sampleAt(97 / 48), a)
  assert.throws(() => sampleAt(3), /E_TRAJECTORY_TIME/)
})

test('出口和入口折点只计一次，折返点反向进入使用新交次和正 X 法线', () => {
  const { events, sampleAt } = prepareWorldMotion(motion([-2, 0, 1, 3, 1, 0, -1]))
  assert.deepEqual(
    events.map((e) => [e.seconds, e.kind, e.crossingIndex]),
    [
      [1, 'enter', 0],
      [2, 'exit', 0],
      [4, 'enter', 1],
      [5, 'exit', 1]
    ]
  )
  assert.equal(sampleAt(4.0625).particles[0]!.position[0], 1.0625)
  assert.equal(sampleAt(1).particles[0]!.index, 0)
  assert.deepEqual(prepareWorldMotion(motion([-1, 0, -1])).events, [])
  assert.deepEqual(prepareWorldMotion(motion([-1, 0])).events, [])
  assert.deepEqual(
    prepareWorldMotion(motion([-1, 2, -1])).events.map((e) => e.crossingIndex),
    [0, 0, 1, 1]
  )
})

test('初始重叠、持续在内和从内切触不重发，离开后再入才发射', () => {
  const { events, sampleAt } = prepareWorldMotion(motion([0.5, 0.75, 1, 0.75, 1.25, 0.75]))
  assert.deepEqual(
    events.map((e) => [e.seconds, e.isInitialOverlap, e.crossingIndex]),
    [
      [0, true, 0],
      [3.5, false, 0],
      [4.5, false, 1]
    ]
  )
  assert.equal(sampleAt(0).particles.length, 0)
  assert.equal(sampleAt(4.5).particles.length, 1)
})

test('移动槽体以绝对源秒平移，非零首键与中途插键不重置边界或改变相对速度', () => {
  const input = motion([-1, 2, 5])
  input.sourceSeconds = [1, 3]
  input.keys = input.keys.map(({ frame, position }) => ({ frame: frame + 120, position }))
  const surface = input.surfaces[0]!
  surface.velocity = [1, 0, 0]
  const run = prepareWorldMotion(input)
  surface.velocity = [0, 0, 0]
  assert.deepEqual(
    run.events.map((e) => [e.seconds, e.worldPoint[0], e.relativeVelocity[0]]),
    [
      [2, 2, 2],
      [2.5, 3.5, 2]
    ]
  )
  assert.equal(run.sampleAt(2.25).surfaces[0]!.min[0], 2.25)
  assert.equal(run.sampleAt(2).particles[0]!.velocity[0], -2)
})

test('多表面同刻按身份稳定排序，相同输入重排不改变交次和发射', () => {
  const input = motion([-1, 2])
  const a = input.surfaces[0]!,
    b = { ...a, id: 'basin' }
  const one = prepareWorldMotion({ ...input, surfaces: [a, b] })
  const two = prepareWorldMotion({ ...input, surfaces: [b, a] })
  assert.deepEqual(one.events, two.events)
  assert.equal(one.events[0]!.surfaceId, 'basin')
  assert.equal(one.sampleAt(0.4).particles.length, 2)
  assert.deepEqual(one.sampleAt(0.4).particles, two.sampleAt(0.4).particles)
})

test('沿面停留、错源窗、重名表面和非法发射被拒，有限面外平行运动可用', () => {
  const input = motion([-1, 1])
  const surface = input.surfaces[0]!
  assert.throws(() => prepareWorldMotion(motion([-1, 0, 0, 1])), /boundary/)
  assert.throws(() => prepareWorldMotion({ ...input, sourceSeconds: [0, 3] }), /E_WORLD_MOTION/)
  assert.throws(() => prepareWorldMotion({ ...input, surfaces: [surface, surface] }), /E_WORLD_MOTION/)
  assert.throws(() => prepareWorldMotion({ ...input, spray: { ...input.spray!, ratePerSecond: 0 } }), /E_ENVIRONMENT/)
  assert.deepEqual(
    prepareWorldMotion({
      ...input,
      keys: [
        { frame: 0, position: [0, 2, 0] },
        { frame: 120, position: [0, 3, 0] }
      ]
    }).events,
    []
  )
})
