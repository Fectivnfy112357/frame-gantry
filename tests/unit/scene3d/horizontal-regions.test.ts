import { test } from 'node:test'
import assert from 'node:assert/strict'
import { solveHorizontalContact } from '../../../packages/engine/scene3d/src/motion/horizontal-contact.ts'
import { prepareHorizontalRegions } from '../../../packages/engine/scene3d/src/motion/horizontal-regions.ts'

test('扫过多个空间分区时与全量约束一致，关键分区缺失不能发布结果', () => {
  const start = Object.freeze({ x: -4, z: 0, vx: 10, vz: 0 })
  const members = [
    { id: 'early', circle: { x: -1, z: 0, radius: 0.25 } },
    { id: 'late', circle: { x: 4, z: 0, radius: 0.5 } },
    { id: 'off-path', circle: { x: 1, z: 10, radius: 0.25 } }
  ]
  const run = (source: ReturnType<typeof prepareHorizontalRegions>) => solveHorizontalContact(start, 1, source, 0.35)
  const full = solveHorizontalContact(
    start,
    1,
    members.map(({ circle }) => circle),
    0.35
  )
  assert.equal(full.affected, true)
  assert.equal(full.x, -1.25)
  assert.deepEqual(run(prepareHorizontalRegions([...members].reverse())), full)
  let ready = false
  const indexed = prepareHorizontalRegions(members, (id) => (id === 'early' ? ready : id !== 'off-path'))
  assert.throws(() => run(indexed), /E_GAME_CONSTRAINT_MISSING: early/)
  assert.deepEqual(start, { x: -4, z: 0, vx: 10, vz: 0 })
  ready = true
  assert.deepEqual(run(indexed), full)
})

test('已读取的邻区在整步返回前换代时拒绝发布，新一步可从原状态重试', () => {
  const state = Object.freeze({ x: 0, z: 0, vx: 1, vz: 0 })
  // The swept box reads this circle, but the ray misses it. No final
  // penetration requery would catch the lost revision on this path.
  const members = [{ id: 'neighbour', circle: { x: 0.9, z: 0.5, radius: 0.5 } }]
  let reads = 0
  let stable = false
  const regions = prepareHorizontalRegions(members, () => (stable || ++reads > 1 ? 2 : 1))
  assert.throws(() => solveHorizontalContact(state, 1, regions, 0.35), /E_GAME_CONSTRAINT_STALE: neighbour/)
  assert.deepEqual(state, { x: 0, z: 0, vx: 1, vz: 0 })
  stable = true
  const retried = solveHorizontalContact(state, 1, regions, 0.35)
  assert.equal(retried.x, 1)
  assert.equal(retried.affected, false)
})
