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
    members.map(({ id, circle }) => ({ ...circle, ownerId: id })),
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

test('物理页跨步按扫掠范围保留，邻区退出后重入与冷索引相同', () => {
  const members = Array.from({ length: 32 }, (_, i) => ({
    id: 'post:' + i,
    circle: { x: 0, z: i * 4, radius: 0.5 }
  }))
  const regions = prepareHorizontalRegions(members)
  const near = regions.openStep!()
  const first = near.gather(0, 0, 0, 0)[0]
  assert.ok(first)
  assert.equal(near.gather(0, 0, 0, 0)[0], first)
  near.validate()
  assert.throws(() => near.gather(0, 0, 0, 0), /step already closed/)
  assert.equal(regions.gather(0, 0, 0, 0)[0], first)

  const seam = regions.openStep!()
  assert.deepEqual(
    seam.gather(0, 60, 0, 64),
    [15, 16].map((i) => ({ ...members[i]!.circle, ownerId: members[i]!.id }))
  )
  seam.validate()
  assert.equal(regions.gather(0, 0, 0, 0)[0], first, 'both sides of the seam were read')
  const distant = regions.openStep!()
  assert.deepEqual(distant.gather(0, 124, 0, 124), [{ ...members[31]!.circle, ownerId: members[31]!.id }])
  distant.validate()

  const revisited = regions.openStep!()
  const rebuilt = revisited.gather(0, 0, 0, 0)[0]
  assert.notEqual(rebuilt, first, 'a page unused by the committed step is evicted')
  assert.deepEqual(rebuilt, first)
  revisited.validate()
  const start = { x: 0, z: -2, vx: 0, vz: 4 }
  assert.deepEqual(
    solveHorizontalContact(start, 1, regions, 0.35),
    solveHorizontalContact(start, 1, prepareHorizontalRegions([...members].reverse()), 0.35)
  )
})

test('邻区未就绪时保留上一次已提交的物理页', () => {
  const members = Array.from({ length: 32 }, (_, i) => ({
    id: 'post:' + i,
    circle: { x: 0, z: i * 4, radius: 0.5 }
  }))
  let ready = true
  const regions = prepareHorizontalRegions(members, (id) => ready || id !== 'post:31')
  const near = regions.openStep!()
  const first = near.gather(0, 0, 0, 0)[0]
  near.validate()
  ready = false
  const distant = regions.openStep!()
  assert.deepEqual(distant.gather(0, 120, 0, 120), [{ ...members[30]!.circle, ownerId: members[30]!.id }])
  assert.throws(() => distant.gather(0, 124, 0, 124), /E_GAME_CONSTRAINT_MISSING: post:31/)
  assert.throws(() => distant.validate(), /step already closed/)
  assert.equal(regions.gather(0, 0, 0, 0)[0], first)
})

test('水平记录保留实际采用的场景对象与未扩张的代理边界', () => {
  const members = [
    { id: 'actual', circle: { x: 0, z: 0, radius: 5 }, stationaryRadius: 3 },
    ...Array.from({ length: 32 }, (_, i) => ({
      id: 'off:' + i,
      circle: { x: 0, z: 12 + 2 * i, radius: 0.5 }
    }))
  ]
  const start = Object.freeze({ x: 9, z: 0, vx: -8, vz: 0 })
  const solve = (regions: ReturnType<typeof prepareHorizontalRegions>) =>
    solveHorizontalContact(start, 1, regions, 0.35)
  const clean = solve(prepareHorizontalRegions(members))
  assert.equal(clean.contacts.length, 1)
  assert.equal(clean.contacts[0]?.ownerId, 'actual')
  const contact = clean.contacts[0]!
  assert.ok(Math.abs(contact.seconds - 0.5) < 1e-12)
  assert.ok(Math.abs(contact.centreAtContact[0] - 5) < 1e-12)
  assert.equal(contact.centreAtContact[1], 0)
  assert.deepEqual(clean.contacts[0]?.proxySurfaceXZ, [3, 0])
  let reads = 0
  let stable = false
  const retry = prepareHorizontalRegions([...members].reverse(), (id) => (id === 'actual' && !stable ? ++reads : 2))
  assert.throws(() => solve(retry), /E_GAME_CONSTRAINT_STALE: actual/)
  stable = true
  assert.deepEqual(solve(retry), clean)
  const regions = prepareHorizontalRegions(members)
  const boundary = solveHorizontalContact({ ...start, x: 13 }, 1, regions, 0.35)
  assert.equal(boundary.contacts.length, 0)
  const next = solveHorizontalContact(
    { x: boundary.x, z: boundary.z, vx: boundary.vx, vz: boundary.vz },
    1,
    regions,
    0.35
  )
  assert.equal(next.contacts[0]?.seconds, 0)
  assert.equal(next.contacts[0]?.ownerId, 'actual')
  assert.deepEqual(next.contacts[0]?.proxySurfaceXZ, [3, 0])
})

test('预读远区不淘汰已提交近区，远区提交前换代仍保留近区', () => {
  const members = Array.from({ length: 32 }, (_, i) => ({
    id: 'post:' + i,
    circle: { x: 0, z: i * 4, radius: 0.5 }
  }))
  let generation = 1
  const regions = prepareHorizontalRegions(members, (id) => (id === 'post:31' ? generation : 1))
  const near = regions.openStep!()
  const adopted = near.gather(0, 0, 0, 0)[0]
  near.validate()
  const distant = regions.openStep!()
  distant.gather(0, 124, 0, 124)
  distant.check()
  assert.equal(regions.gather(0, 0, 0, 0)[0], adopted)
  generation++
  assert.throws(() => distant.validate(), /E_GAME_CONSTRAINT_STALE: post:31/)
  assert.equal(regions.gather(0, 0, 0, 0)[0], adopted)
})
