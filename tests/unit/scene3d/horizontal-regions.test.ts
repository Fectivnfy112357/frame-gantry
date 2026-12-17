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
