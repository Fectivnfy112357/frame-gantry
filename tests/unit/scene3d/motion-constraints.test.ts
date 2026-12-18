import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareMechanism } from '../../../packages/engine/scene3d/src/motion/constraints.ts'

test('a hinge fixes its authored pivot, respects reverse limits and drives its follower from actual travel', () => {
  const solve = prepareMechanism([
    {
      id: 'travel',
      kind: 'slide',
      axis: [2, 0, 0],
      range: [-2, 2],
      driver: { kind: 'linked', jointId: 'swing', ratio: 2, offset: 0 }
    },
    {
      id: 'swing',
      kind: 'hinge',
      axis: [0, 0, 5],
      pivot: [1, 0, 0],
      range: [-Math.PI / 2, Math.PI / 2],
      driver: { kind: 'local', id: 'open' }
    }
  ])
  for (const sense of [1, -1]) {
    const [swing, slider] = solve(new Map([['open', sense * Math.PI]]))
    assert.ok(swing && slider)
    assert.equal(swing.travel, (sense * Math.PI) / 2)
    assert.equal(swing.residual, (sense * Math.PI) / 2)
    assert.ok(Math.abs(swing.translation[0] - 1) < 1e-14)
    assert.ok(Math.abs(swing.translation[1] + sense) < 1e-14)
    assert.deepEqual(
      slider.translation,
      [sense * 2, 0, 0].map((v, i) => (i ? sense * v : v))
    )
    assert.equal(slider.residual, sense * (Math.PI - 2))
  }
  assert.throws(() => solve(new Map()), /E_MECHANISM_DRIVE.*open/)
})

test('zero travel is the identity; missing and cyclic driver graphs refuse before sampling', () => {
  const locked = {
    id: 'lock',
    kind: 'hinge',
    axis: [1, 0, 0],
    range: [0, 0],
    driver: { kind: 'local', id: 'open' }
  } as const
  const result = prepareMechanism([{ ...locked, axis: [1, 0, 0] }])(new Map([['open', 8]]))
  assert.deepEqual(result[0], { id: 'lock', travel: 0, residual: 8, translation: [0, 0, 0], quaternion: [0, 0, 0, 1] })
  const link = {
    ...locked,
    axis: [1, 0, 0] as [number, number, number],
    driver: { kind: 'linked', jointId: 'other', ratio: 1, offset: 0 } as const
  }
  assert.throws(() => prepareMechanism([link]), /E_MECHANISM_DRIVE.*other/)
  assert.throws(
    () => prepareMechanism([link, { ...link, id: 'other', driver: { ...link.driver, jointId: 'lock' } }]),
    /E_MECHANISM_CYCLE/
  )
})
