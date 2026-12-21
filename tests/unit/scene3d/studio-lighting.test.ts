import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { prepareStudioIntent, solveStudioLights } from '../../../packages/engine/scene3d/src/lighting/studio.ts'
import type { LightBounds } from '../../../packages/engine/scene3d/src/lighting/exposure.ts'
import type { Vec3 } from '@framegantry/schema'

const camera = { right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, back: [0, 0, 1] as Vec3 }
const colors = { key: '#ffccaa', fill: '#aaccee', rim: '#ffeeaa' }
const intent = prepareStudioIntent({
  keyDirection: [3, 4, 5],
  sourceRange: [8, 12],
  fillRatio: 0.25,
  rimRatio: 0.5
})
const subject: LightBounds = { min: [10, -3, 19], max: [14, 1, 25] }
const near = (value: number, expected: number) =>
  assert.ok(Math.abs(value - expected) < 1e-12, value + ' != ' + expected)
const solve = (value = intent, bounds = subject, view = camera, shadows = true) =>
  solveStudioLights(THREE, value, bounds, view, 2, colors, shadows)

test('a studio plan targets the off-origin subject and derives separate light roles and contributions', () => {
  const plan = solve()
  assert.deepEqual(
    plan.map(({ role, intensity, color, castShadow }) => [role, intensity, color, castShadow]),
    [
      ['key', 2, colors.key, true],
      ['fill', 0.5, colors.fill, false],
      ['rim', 1, colors.rim, false]
    ]
  )
  const directions = [
    [3, 4, 5],
    [-3, 4, 5],
    [-3, 4, -5]
  ]
  for (const [i, action] of plan.entries()) {
    assert.deepEqual(action.target, [12, -1, 22])
    const delta = action.position.map((p, j) => p - action.target[j]!)
    near(Math.hypot(...delta), 10)
    for (const j of [0, 1, 2]) near(delta[j]!, (10 * directions[i]![j]!) / Math.sqrt(50))
  }
  const moved: LightBounds = { min: [-5, 7, 10], max: [-1, 11, 16] }
  assert.deepEqual(
    solve(intent, moved).map(({ target }) => target),
    [
      [-3, 9, 13],
      [-3, 9, 13],
      [-3, 9, 13]
    ]
  )
  assert.deepEqual(solve(), plan, 'source-time revisits are independent of prior calls')
})

test('changing the committed view rotates the rig there, and omitting roles creates no substitute', () => {
  const view = { right: [0, 1, 0] as Vec3, up: [-1, 0, 0] as Vec3, back: [0, 0, 1] as Vec3 }
  const plan = solve(prepareStudioIntent({ keyDirection: [3, 4, 5], sourceRange: [8, 12] }), subject, view, false)
  assert.equal(plan.length, 1)
  assert.equal(plan[0]!.castShadow, false)
  const d = plan[0]!.direction
  near(d[0], -4 / Math.sqrt(50))
  near(d[1], 3 / Math.sqrt(50))
  near(d[2], 5 / Math.sqrt(50))
})

test('the finite source rig rejects a range that cannot contain an outside light position', () => {
  const a = prepareStudioIntent({ keyDirection: [1, 0, 1], sourceRange: [0, 10] })
  const [key] = solve(a, { min: [-2, -2, -2], max: [2, 2, 2] })
  const extent = 4 / Math.sqrt(2)
  near(Math.hypot(...key!.position), extent + (10 - extent) / 2)
  const bad = prepareStudioIntent({ keyDirection: [1, 0, 1], sourceRange: [0, 2] })
  assert.throws(() => solve(bad, { min: [-2, -2, -2], max: [2, 2, 2] }), /E_DOMAIN_STUDIO_RANGE/)
  assert.throws(() => solve(intent, { min: [0, 0, 0], max: [0, 0, 0] }), /E_DOMAIN_LIGHT_BOUNDS/)
  assert.throws(() => prepareStudioIntent({ ...a, rimRatio: NaN }), /E_DOMAIN_STUDIO_INTENSITY/)
  assert.throws(() => prepareStudioIntent({ ...a, sourceRange: [5, 4] }), /E_DOMAIN_STUDIO_RANGE/)
  assert.throws(() => prepareStudioIntent({ ...a, keyDirection: [0, 1, 1] }), /E_DOMAIN_STUDIO_DIRECTION/)
})

test('the studio intent snapshots authored arrays before any draw', () => {
  const keyDirection: Vec3 = [3, 4, 5]
  const sourceRange: [number, number] = [8, 12]
  const bound = prepareStudioIntent({ keyDirection, sourceRange })
  keyDirection[0] = -3
  sourceRange[0] = 10
  assert.deepEqual(bound.keyDirection, [3, 4, 5])
  assert.deepEqual(bound.sourceRange, [8, 12])
})

test('the realized world distance cannot spend precision from a coarse world origin', () => {
  const fixed = prepareStudioIntent({ keyDirection: [1, 0, 1], sourceRange: [0.61, 0.61] })
  const origin = 2 ** 50
  const original = { min: [-0.5, 0, 0] as Vec3, max: [0.5, 1, 0] as Vec3 }
  const far = { min: [origin - 0.5, 0, 0] as Vec3, max: [origin + 0.5, 1, 0] as Vec3 }
  const [nearKey] = solve(fixed, original)
  assert.ok(nearKey, 'the same author range is representable at modest coordinates')
  assert.throws(() => solve(fixed, far), /E_DOMAIN_STUDIO_RANGE: key realized source distance/)
})

test('ordinary translated scenes keep the requested ray, but a coarse-origin direction does not pass from signs alone', () => {
  const setup = prepareStudioIntent({ keyDirection: [1, 0, 1], sourceRange: [0.55, 0.7] })
  const boundsAt = (origin: number): LightBounds => ({
    min: [origin - 0.5, 0, 0],
    max: [origin + 0.5, 1, 0]
  })
  for (const origin of [0, 1000, 1e6, -1e6]) {
    const [key] = solve(setup, boundsAt(origin))
    assert.ok(key)
    const dx = key.position[0] - key.target[0]
    const dz = key.position[2] - key.target[2]
    assert.ok(Math.abs(dx - dz) < 1e-9)
    assert.ok(Math.hypot(dx, dz) > 0.55 && Math.hypot(dx, dz) < 0.7)
  }
  assert.throws(() => solve(setup, boundsAt(2 ** 50)), /E_DOMAIN_STUDIO_DIRECTION: key source cannot preserve/)
})
