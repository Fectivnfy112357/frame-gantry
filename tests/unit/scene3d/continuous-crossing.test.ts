import { test } from 'node:test'
import assert from 'node:assert/strict'
import { descendingGapEntry } from '../../../packages/engine/scene3d/src/motion/continuous-crossing.ts'

test('上下两端均在外侧时，下降区间仍检出与抬升表面的相对进入', () => {
  // Body and platform both rise; their relative gap decreases until u = 1/2.
  const bodyY = (u: number) => u * u + u + 3 / 16
  const supportY = (u: number) => 2 * u
  const gap = (u: number) => bodyY(u) - supportY(u)
  assert.ok(gap(0) > 0 && gap(1) > 0)
  const crossing = descendingGapEntry({ from: 0, to: 0.5, gap })
  assert.equal(crossing?.seconds, 0.25)
  assert.equal(supportY(crossing!.seconds), 0.5)
  assert.equal((2 * crossing!.seconds + 1 - 2) / 0.01, -50)
})

test('触而不穿不计为进入，步末零间隙归下一步', () => {
  assert.equal(descendingGapEntry({ from: 0, to: 0.5, gap: (u) => (u - 0.5) ** 2 }), null)
  const gap = (u: number) => 1 - u
  assert.equal(descendingGapEntry({ from: 0, to: 1, gap }), null)
  assert.deepEqual(descendingGapEntry({ from: 1, to: 2, gap }), { seconds: 1, residual: 0, iterations: 0 })
})

test('不可表示的内部进入不能改写成步末进入', () => {
  const from = 1
  const to = 1 + Number.EPSILON
  assert.throws(
    () => descendingGapEntry({ from, to, gap: (u) => (u === from ? 1 : -1) }),
    /interior entry aliases the right edge/
  )
})
