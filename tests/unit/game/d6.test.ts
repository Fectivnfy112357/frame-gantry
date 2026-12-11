import test from 'node:test'
import assert from 'node:assert/strict'
import { spriteActor, trailRibbon } from '../../../packages/engine/game/src/index.ts'
import { playBake } from '../../../packages/engine/scene3d/src/game-doc.ts'
import type { PlayDoc } from '@framegantry/schema'

const play: PlayDoc = {
  kind: 'play',
  id: 'demo-play',
  schemaVersion: '1.0.0',
  variants: {},
  durationFrames: 24,
  fps: 24,
  rules: { gravity: 9.8, speed: 4 },
  spawn: { anchor: 'feet', count: 2, at: [1, 2, 3] },
  budget: { particles: 4, entities: 2 }
}

test('UT-GAME-07 sprite.actor：锚点、序列、朝向与状态只由显式帧决定', () => {
  const spec = {
    anchor: [10, 20] as [number, number],
    sequence: [3, 5, 8],
    facing: 'left' as const,
    heading: 15,
    state: 'run'
  }
  const frame5 = spriteActor(spec, 5)
  assert.deepEqual(frame5, { x: 10, y: 20, rotation: 15, scaleX: -1, frameIndex: 8, state: 'run' })
  assert.deepEqual(spriteActor(spec, 2), spriteActor(spec, 5 - 3), '乱序查询不得推进内部状态')
  assert.deepEqual(spriteActor(spec, 5), frame5)
})

test('UT-GAME-08 sprite.actor：缺省朝右、角度 0、单帧步长并循环序列', () => {
  assert.deepEqual(spriteActor({ anchor: [0, 0], sequence: [4, 9] }, 3), {
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    frameIndex: 9
  })
})

test('UT-GAME-09 sprite.actor：空序列与非整数帧返回具名错误', () => {
  assert.throws(
    () => spriteActor({ anchor: [0, 0], sequence: [] }, 0),
    (e: unknown) => (e as { code?: string }).code === 'E_GAME_ACTOR_SEQUENCE'
  )
  assert.throws(
    () => spriteActor({ anchor: [0, 0], sequence: [0] }, 1.5),
    (e: unknown) => (e as { code?: string }).code === 'E_GAME_ACTOR_FRAME'
  )
})

test('UT-GAME-10 trail.ribbon：直线历史生成等宽带状多边形，同输入同输出', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 5, y: 0 },
    { x: 10, y: 0 }
  ]
  const first = trailRibbon(points, 2)
  assert.deepEqual(first.polygon, [
    { x: 0, y: 1 },
    { x: 5, y: 1 },
    { x: 10, y: 1 },
    { x: 10, y: -1 },
    { x: 5, y: -1 },
    { x: 0, y: -1 }
  ])
  assert.deepEqual(trailRibbon(points, 2), first)
})

test('UT-GAME-11 trail.ribbon：宽度缺省 1，缺点或零宽拒绝', () => {
  assert.equal(
    trailRibbon([
      { x: 0, y: 0 },
      { x: 0, y: 2 }
    ]).width,
    1
  )
  assert.throws(
    () => trailRibbon([{ x: 0, y: 0 }]),
    (e: unknown) => (e as { code?: string }).code === 'E_GAME_TRAIL_POINTS'
  )
  assert.throws(
    () =>
      trailRibbon(
        [
          { x: 0, y: 0 },
          { x: 0, y: 1 }
        ],
        0
      ),
    (e: unknown) => (e as { code?: string }).code === 'E_GAME_TRAIL_WIDTH'
  )
})

test('UT-GAME-12 playBake：静态装配可复现，粒子预算在编译期阻断', () => {
  const first = playBake(play, {
    particles: [
      { id: 'dust', count: 2 },
      { id: 'spark', count: 2 }
    ]
  })
  assert.deepEqual(
    playBake(play, {
      particles: [
        { id: 'dust', count: 2 },
        { id: 'spark', count: 2 }
      ]
    }),
    first
  )
  assert.equal(first.spawns.length, 2)
  assert.equal(first.particleCount, 4)
  assert.throws(
    () =>
      playBake(play, {
        particles: [
          { id: 'dust', count: 3 },
          { id: 'spark', count: 2 }
        ]
      }),
    (e: unknown) => (e as { code?: string }).code === 'E_GAME_BUDGET'
  )
})
