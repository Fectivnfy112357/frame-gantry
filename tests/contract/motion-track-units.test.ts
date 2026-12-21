import assert from 'node:assert/strict'
import { test } from 'node:test'
import { install } from '../../packages/engine/authoring/src/vendor-entry.ts'
import { motionSolve } from '../../packages/engine/authoring/src/solve.ts'
import { motionDocSchema } from '../../packages/engine/schema/src/docs/motion.ts'
import { SCHEMA_VERSION } from '../../packages/engine/schema/src/version.ts'

const clock = (localFrame: number) => ({
  fps: 24,
  localFrame,
  instanceStartFrame: 0,
  projectSeconds: localFrame / 24,
  validFrames: 72
})
const keys = (a: number, b: number) => [
  { at: 0, value: a },
  { at: 24, value: b }
]

test('in-memory scalar solve carries positions, turns and overshoot without normalized output clipping', () => {
  const tracks = [
    { target: 'x', keys: keys(-3, 1) },
    { target: 'rotation', keys: keys(0, 2 * Math.PI) },
    { target: 'rise', keys: keys(0, 1), interp: 'spring' as const }
  ]
  assert.deepEqual(motionSolve({ tracks }, clock(0)), { x: -3, rotation: 0, rise: 0 })
  assert.deepEqual(motionSolve({ tracks }, clock(24)), { x: 1, rotation: 2 * Math.PI, rise: 1 })
  const overshoot = 1 + (1.70158 - 2.70158 / 2) / 4
  assert.ok(Math.abs(motionSolve({ tracks }, clock(12)).rise! - overshoot) < 1e-15)
  assert.equal(motionSolve({ tracks }, clock(6)).x, -2)
  assert.equal(motionSolve({ tracks }, clock(12)).rotation, Math.PI)
})

test('stored asset key range stays frozen and invalid scalar inputs identify their track', () => {
  const document = { kind: 'motion', id: 'opacity-unit-proof', schemaVersion: SCHEMA_VERSION, variants: {} }
  const normal = { target: 'opacity', keys: keys(0, 1) }
  assert.ok(motionDocSchema.safeParse({ ...document, tracks: [normal] }).success)
  for (const outOfRange of [-0.5, 1.5]) {
    const result = motionDocSchema.safeParse({ ...document, tracks: [{ ...normal, keys: keys(0, outOfRange) }] })
    assert.equal(result.success, false)
    if (!result.success) assert.deepEqual(result.error.issues[0]?.path, ['tracks', 0, 'keys', 1, 'value'])
  }
  assert.throws(
    () => motionSolve({ tracks: [normal, { target: 'bad', keys: keys(0, NaN) }] }, clock(0)),
    /E_AUTHORING_SOLVE_VALUE.*tracks\/1\/keys\/1/
  )
})

test('snapped scalar tracks sample the same seconds across rates, offsets, and reversed segment visits', () => {
  for (const fps of [24, 30, 60, 120]) {
    const start = fps * 7
    const tracks = [
      {
        target: 'x',
        keys: [
          { at: 0.07 * fps, value: -3 },
          { at: 1.03 * fps, value: 1 }
        ]
      },
      {
        target: 'turn',
        keys: [
          { at: 0.07 * fps, value: 0 },
          { at: 1.03 * fps, value: 2 * Math.PI }
        ]
      }
    ]
    const beats = { bpm: 60, offsetSeconds: 0, snap: 'beat' as const }
    const sample = (second: number) =>
      motionSolve(
        { tracks, beats },
        {
          fps,
          instanceStartFrame: start,
          localFrame: second * fps,
          projectSeconds: (start + second * fps) / fps,
          validFrames: fps * 2
        }
      )
    const times = [0, 0.125, 0.375, 0.625, 0.875, 1]
    const continuous = times.map(sample)
    for (const [i, t] of times.entries()) {
      assert.ok(Math.abs(continuous[i]!.x! - (-3 + 4 * t)) < 1e-12)
      assert.ok(Math.abs(continuous[i]!.turn! - 2 * Math.PI * t) < 1e-12)
    }
    const right = times.slice(3).reverse().map(sample).reverse()
    const left = times.slice(0, 3).reverse().map(sample).reverse()
    assert.deepEqual([...left, ...right], continuous)
  }
})

test('nonrepresentable beat grids reject at the authored beat or track location', () => {
  const tracks = [{ target: 'x', keys: keys(-3, 1) }]
  const sample = (bpm: number, offsetSeconds: number) =>
    motionSolve({ tracks, beats: { bpm, offsetSeconds, snap: 'beat' } }, clock(0))
  assert.throws(() => sample(Number.MIN_VALUE, 0), /E_AUTHORING_SOLVE_BEATS.*beats\/bpm/)
  assert.throws(() => sample(60, Number.MAX_VALUE), /E_AUTHORING_SOLVE_BEATS.*beats\/offsetSeconds/)
  assert.throws(() => motionSolve({ tracks: [null as never] }, clock(0)), /E_AUTHORING_SOLVE_MOTION.*tracks\/0/)
})

test('the engine vendor samples frozen step and smooth tracks without rewriting authored keys', () => {
  const { query } = install({})
  const asset = motionDocSchema.parse({
    kind: 'motion',
    id: 'native-motion',
    schemaVersion: SCHEMA_VERSION,
    variants: {},
    tracks: [
      { target: 'step', keys: keys(0, 1), interp: 'step' },
      { target: 'smooth', keys: keys(0, 1), interp: 'smooth' },
      { target: 'linear', keys: keys(0, 1) }
    ]
  })
  const original = structuredClone(asset)
  // For two keys the existing monotone curve has zero endpoint tangents.
  // At t=1/4 its Hermite basis gives 5/32, not the linear value 1/4.
  const expected = { step: 0, smooth: 5 / 32, linear: 1 / 4 }
  assert.deepEqual(query.motion(asset, clock(6)), expected)
  assert.deepEqual(query.motion(asset, clock(48)), { step: 1, smooth: 1, linear: 1 })
  assert.deepEqual(query.motion(asset, clock(6)), expected)
  assert.deepEqual(asset, original)
  assert.throws(
    () => query.motion({ tracks: [asset.tracks[0], { ...asset.tracks[1], interp: 'nonsense' }] }, clock(0)),
    /E_AUTHORING_ANIM_INTERP.*tracks\/1\/interp/
  )
})
