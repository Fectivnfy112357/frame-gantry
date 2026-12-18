import test from 'node:test'
import assert from 'node:assert/strict'
import {
  spriteFrame,
  tileAt,
  tileRow,
  particlesAt,
  particlesAtPhase,
  simulateToFrame,
  aabbOverlaps,
  sweepAabb,
  prepareInputReplay
} from '@framegantry/game'

/**
 * 游戏类原语的判据只有一条：同帧号同输入 → 同画面。
 * 这里的期望值全部按定义手算成字面量（不从实现里反推），否则测试会自我证明。
 */

// 精灵表帧 → 图集矩形（列优先、按 count 取模回绕）
test('UT-GAME-01 spriteFrame 按 columns 折行并与 count 取模', () => {
  const sheet = { frameWidth: 32, frameHeight: 24, columns: 4, count: 5 }
  assert.deepEqual(spriteFrame(sheet, 0), { x: 0, y: 0, width: 32, height: 24, index: 0 })
  assert.deepEqual(spriteFrame(sheet, 3), { x: 96, y: 0, width: 32, height: 24, index: 3 })
  assert.deepEqual(spriteFrame(sheet, 4), { x: 0, y: 24, width: 32, height: 24, index: 4 })
  // 第 5 帧回绕到第 0 帧（count=5），不是画到第 2 行
  assert.deepEqual(spriteFrame(sheet, 5), { x: 0, y: 0, width: 32, height: 24, index: 0 })
  assert.deepEqual(spriteFrame(sheet, 7), { x: 64, y: 0, width: 32, height: 24, index: 2 })
})

// 瓦片查询（越界返回 null，不返回 0 之外的真值）
test('UT-GAME-02 tileAt 按行列取 tile id，越界返回 null', () => {
  const map = { columns: 3, rows: 2, data: [1, 2, 3, 4, 5, 6] }
  assert.equal(tileAt(map, 0, 0), 1)
  assert.equal(tileAt(map, 2, 0), 3)
  assert.equal(tileAt(map, 0, 1), 4)
  assert.equal(tileAt(map, 2, 1), 6)
  assert.equal(tileAt(map, 3, 0), null)
  assert.equal(tileAt(map, 0, 2), null)
  assert.equal(tileAt(map, -1, 0), null)
  const sparse = { columns: 3, rows: 2, data: [0, 2, 3, 4] }
  assert.deepEqual(tileRow(sparse, 0), [0, 2, 3])
  assert.deepEqual(tileRow(sparse, 1), [4, null, null])
  assert.deepEqual(tileRow(sparse, 2), [null, null, null])
})

// 粒子位置是帧号的函数（不依赖上一帧的累计状态）
test('UT-GAME-03 particlesAt 同帧号同输出，且与调用顺序无关', () => {
  const cfg = {
    count: 3,
    originX: 100,
    originY: 50,
    velocityX: 10,
    velocityY: -4,
    gravity: 2,
    lifeFrames: 8,
    jitter: 0,
    seed: 7
  }
  const f2 = particlesAt(cfg, 2)
  assert.equal(f2.length, 3)
  for (const p of f2) {
    assert.equal(p.x, 120) // 100 + 10*2
    assert.equal(p.y, 46) // 50 + (-4*2) + (2*2*2)/2 = 50 - 8 + 4
    assert.equal(p.life, 0.75) // 1 - 2/8
  }
  // 乱序求值：先算 5 帧再回到 2 帧，结果必须逐位相同
  particlesAt(cfg, 5)
  assert.deepEqual(particlesAt(cfg, 2), f2)
  // 抖动必须由 seed 派生且可复现
  const j1 = particlesAt({ ...cfg, jitter: 5 }, 2)
  const j2 = particlesAt({ ...cfg, jitter: 5 }, 2)
  assert.deepEqual(j1, j2)
  assert.notDeepEqual(j1, f2)
})

// 确定性模拟必须能「从初始状态重放到第 N 帧」
test('UT-GAME-04 simulateToFrame 等价于逐步推进，且不携带跨调用状态', () => {
  const initial = { x: 0, y: 0, vx: 2, vy: 0 }
  const step = (s: { x: number; y: number; vx: number; vy: number }, dt: number) => ({
    x: s.x + s.vx * dt,
    y: s.y + s.vy * dt + 3 * dt * dt,
    vx: s.vx,
    vy: s.vy + 6 * dt
  })
  const at3 = simulateToFrame(initial, 3, 0.5, step)
  let manual = initial
  for (let i = 0; i < 3; i++) manual = step(manual, 0.5)
  assert.deepEqual(at3, manual)

  // 乱序：先算第 9 帧再算第 3 帧，第 3 帧结果不变（DET-008：不许跨帧累加）
  simulateToFrame(initial, 9, 0.5, step)
  assert.deepEqual(simulateToFrame(initial, 3, 0.5, step), at3)
})

// 碰撞简版（AABB 相交 + 扫掠求最早命中时间）
test('UT-GAME-05 aabbOverlaps 与 sweepAabb 的判据', () => {
  assert.equal(aabbOverlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }), true)
  assert.equal(aabbOverlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 5, height: 5 }), false)
  assert.equal(aabbOverlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 9.9, y: 0, width: 5, height: 5 }), true)

  const moving = { x: 0, y: 0, width: 10, height: 10 }
  const target = { x: 20, y: 0, width: 10, height: 10 }
  // 向左移动 10 px/帧：第 2 帧间距 20 → 仍不重叠；第 3 帧 x=30 越过，扫掠命中在第 2 帧末
  assert.equal(sweepAabb(moving, { x: 10, y: 0 }, target), 2)
  // 预算不够时返回 null（不是「永远不会碰到」）：1 px/帧 要到第 11 帧才碰上，只给 3 帧就查不到
  assert.equal(sweepAabb(moving, { x: 1, y: 0 }, target, 3), null)
})

// 输入重放是帧号的纯函数（乱序重放不分叉）
test('UT-GAME-06 prepareInputReplay 由帧号取值，乱序重放一致', () => {
  const script = [
    { frame: 0, left: false, right: true },
    { frame: 10, left: true, right: false }
  ]
  const rightOnly = { left: false, right: true, jump: false }
  const leftOnly = { left: true, right: false, jump: false }
  const read = prepareInputReplay(script)
  assert.deepEqual(read(0), rightOnly)
  assert.deepEqual(read(9), rightOnly)
  assert.deepEqual(read(10), leftOnly)
  assert.deepEqual(read(99), leftOnly)
  const a = read(7)
  read(12)
  assert.deepEqual(read(7), a)
})

test('离散扫掠不把帧间穿越误报为整数帧重叠', () => {
  const actor = { x: 0, y: 0, width: 1, height: 1 }
  const target = { ...actor, x: 2 }
  assert.equal(sweepAabb(actor, { x: 4, y: 0 }, target, 1), null)
  assert.equal(sweepAabb(actor, { x: 2, y: 0 }, target, 1), 1)
})

test('同源帧的二维粒子不受求值顺序和批次大小影响，合法零种子不互换', () => {
  const cfg = {
    count: 4,
    originX: 100,
    originY: 50,
    velocityX: 4,
    velocityY: -2,
    gravity: 1,
    lifeFrames: 8,
    jitter: 3,
    seed: 0
  }
  const clock = { fps: 24, frames: 8, holdSeconds: 0 }
  const sampled = particlesAtPhase(cfg, clock, 2)
  particlesAtPhase(cfg, clock, 0)
  particlesAtPhase(cfg, clock, 7)
  assert.deepEqual(particlesAtPhase(cfg, clock, 2), sampled)
  assert.deepEqual(particlesAtPhase({ ...cfg, count: 2 }, clock, 2), sampled.slice(0, 2))
  assert.notDeepEqual(particlesAtPhase({ ...cfg, seed: 1 }, clock, 2), sampled)
  assert.deepEqual(particlesAtPhase(cfg, { ...clock, frames: 1 }, 0), particlesAt(cfg, 0))
})

test('预备输入采用整数声明，拒绝历史无效帧，只读乱序及同帧覆盖', () => {
  const script = [
    { frame: 12, right: true },
    { frame: 0, left: true },
    { frame: 12, jump: true },
    { frame: 3, right: true }
  ]
  const read = prepareInputReplay(script)
  assert.deepEqual(read(2.9), { left: true, right: false, jump: false })
  assert.deepEqual(read(3.5), { left: false, right: true, jump: false })
  assert.deepEqual(read(12), { left: false, right: false, jump: true })
  for (const frame of [NaN, -1, -Infinity, Infinity, 3.5])
    assert.throws(() => prepareInputReplay([{ frame }]), /invalid authored frame/)
  for (const frame of [NaN, -1, Infinity]) assert.throws(() => read(frame), /invalid sampling frame/)
  script[2]!.jump = false
  script.reverse()
  read(12).jump = false
  assert.deepEqual(read(12), { left: false, right: false, jump: true })
})
