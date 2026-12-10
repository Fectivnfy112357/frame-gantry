import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring } from '@framegantry/authoring'
import {
  bakeBounded,
  checkL1Budget,
  AUTHORING_BUDGETS,
  AUTHORING_SOLVER_VERSION,
  BYTES_PER_VALUE
} from '../../../packages/engine/authoring/src/levels.ts'

/**
 * D5：三级求解契约与预算。
 *
 * 这一组用例判的是**语义**，不是数字：预算数值可调，但三个出口必须能判——
 *  `baked`（未降级）/ `keyframes`（显式降级 + 误差上限）/ 抛错（明确拒绝）。
 * 第四条路「悄悄线性插值」不存在，因为没有第四个出口。
 */

// 求解入口在命名空间上是强类型函数；这里按「返回 JSON 形状」取值再断言字段
const solveCharacter = authoring['doc.character'] as unknown as (doc: unknown, q: unknown) => Record<string, unknown>
const solveTimeline = authoring['doc.timeline'] as unknown as (doc: unknown, q?: unknown) => Record<string, unknown>
const solveCameraDoc = authoring['doc.camera'] as unknown as (doc: unknown, q: unknown) => Record<string, unknown>

const character = {
  kind: 'character',
  id: 'hero',
  schemaVersion: '1.0.0',
  atlas: { image: 'a.png', regions: [{ name: 'head', x: 0, y: 0, w: 8, h: 8 }] },
  bones: [
    { id: 'root', length: 0 },
    { id: 'torso', parent: 'root', length: 10 },
    { id: 'head', parent: 'torso', length: 5 }
  ],
  slots: [{ id: 'face', bone: 'head', order: 1, attachment: 'headShot' }],
  attachments: { headShot: { region: 'head' } },
  animations: {
    idle: {
      durationFrames: 24,
      bones: {
        head: [
          { t: 0, rotation: 0 },
          { t: 24, rotation: 90 }
        ]
      }
    }
  }
}

test('UT-AUTHORING-040 doc.character：骨链解到手末端；动画按帧插值；乱序 seek 同值', () => {
  const at0 = solveCharacter(character, { frame: 0 }) as {
    bones: Array<{ id: string; endX: number; endY: number }>
    slots: Array<{ attachment: string }>
    storageMode: string
    degraded: unknown[]
  }
  const head0 = at0.bones.find((b) => b.id === 'head')
  assert.ok(head0, 'head 骨必须被解出')
  // torso 沿 +x 长 10，head 接着再长 5 → 末端 (15, 0)
  assert.ok(Math.abs((head0?.endX as number) - 15) < 1e-9)
  assert.equal(at0.storageMode, 'query', '不给 durationFrames = L1 单帧查询')
  assert.deepEqual(at0.degraded, [])
  assert.equal(at0.slots[0]?.attachment, 'headShot')

  const at12 = solveCharacter(character, { frame: 12 }) as { bones: Array<{ id: string; endX: number; endY: number }> }
  const head12 = at12.bones.find((b) => b.id === 'head')
  // 12 帧 = 90° 的一半 = 45° → 末端 x = 10 + 5·cos45
  assert.ok(Math.abs((head12?.endX as number) - (10 + 5 * Math.cos(Math.PI / 4))) < 1e-9)
  // 乱序 seek：先 12 再 0，取到的 0 帧结果与直接取 0 一致
  const backTo0 = solveCharacter(character, { frame: 0 }) as { bones: Array<{ id: string; endX: number }> }
  assert.deepEqual(backTo0.bones, at0.bones, '求解器不缓存跨帧状态')
})

test('UT-AUTHORING-041 doc.character：给 durationFrames 走 L2 烘焙；超预算缺省拒绝、显式降级给误差上限', () => {
  const baked = solveCharacter(character, { frame: 0, durationFrames: 24 }) as {
    storageMode: string
    degraded: Array<{ node: string; level: string; errorBound?: number; storageMode?: string }>
  }
  assert.equal(baked.storageMode, 'baked')
  assert.deepEqual(baked.degraded, [])

  // 把整表预算压到很小 → 缺省拒绝（不允许悄悄插值）
  assert.throws(
    () => solveCharacter(character, { frame: 0, durationFrames: 24, maxTableBytes: 64 }),
    /E_AUTHORING_BUDGET_REFUSED/
  )
})

test('UT-AUTHORING-042 bakeBounded 三个出口：baked / keyframes+errorBound / 拒绝', () => {
  const values = Array.from({ length: 100 }, (_, f) => [Math.sin(f / 10), Math.cos(f / 10)])
  const baked = bakeBounded({ id: 't', values })
  assert.equal(baked.storageMode, 'baked')
  assert.deepEqual(baked.degraded, [])
  assert.equal(baked.bytes, 100 * 2 * BYTES_PER_VALUE)

  // 整表超预算但没有要求降级 → 明确拒绝
  assert.throws(() => bakeBounded({ id: 't', values, maxTableBytes: 100 }), /E_AUTHORING_BUDGET_REFUSED/)

  // 显式要降级且误差可接受 → keyframes + errorBound（记录在 degraded 里）
  const degraded = bakeBounded({ id: 't', values, maxTableBytes: 400, onOverBudget: 'degrade', maxError: 0.2 })
  assert.equal(degraded.storageMode, 'keyframes')
  assert.equal(degraded.degraded.length, 1)
  assert.equal(degraded.degraded[0]?.node, 't')
  assert.equal(degraded.degraded[0]?.level, 'L2')
  assert.equal(degraded.degraded[0]?.storageMode, 'keyframes')
  assert.ok((degraded.degraded[0]?.errorBound ?? 1) <= 0.2, '误差上限必须被记录且不超过 maxError')
  assert.ok(degraded.frames.length < 100, '降级 = 抽样成关键帧')
  assert.ok(degraded.frames[degraded.frames.length - 1] === 99, '末帧必须保留（否则片尾被截）')

  // 误差超不过 → 仍然拒绝（降级不是「无论如何都用一份」）
  assert.throws(
    () => bakeBounded({ id: 't', values, maxTableBytes: 200, onOverBudget: 'degrade', maxError: 0.00001 }),
    /E_AUTHORING_BUDGET_REFUSED/
  )

  // 记录本身太宽：清清楚楚说「改列宽不是降级能解决的」
  assert.throws(
    () => bakeBounded({ id: 'wide', values: Array.from({ length: 4 }, () => Array(64).fill(0)) }),
    /E_AUTHORING_BUDGET_REFUSED/
  )
})

test('UT-AUTHORING-043 L1 超预算即失败，不降级', () => {
  assert.equal(AUTHORING_BUDGETS.L1.maxMsPerFrame, 4, '4 ms 是建议值，改动时这里也要改')
  const out = checkL1Budget('fast', () => 42, 1000)
  assert.equal(out, 42)
  // 人为超时：预算给 -1 ms → 任何耗时都超（0 ms 预算不会触发，因为 0 不大于 0）
  assert.throws(() => checkL1Budget('slow', () => 1, -1), /E_AUTHORING_L1_BUDGET/)
})

const timeline = {
  kind: 'timeline',
  id: 'opening',
  schemaVersion: '1.0.0',
  durationFrames: 8,
  tracks: [
    {
      id: 'title',
      kind: 'value',
      bind: 'titleSlot',
      clips: [
        {
          from: 0,
          to: 8,
          keys: [
            { t: 0, value: 0 },
            { t: 7, value: 1 }
          ]
        }
      ]
    },
    { id: 'late', kind: 'value', bind: 'lateSlot', clips: [{ from: 4, to: 8, keys: [{ t: 4, value: 0.5 }] }] }
  ]
}

test('UT-AUTHORING-044 doc.timeline：值表逐帧、绑定表、片段外为 0', () => {
  const table = solveTimeline(timeline) as {
    values: Record<string, number[]>
    bindings: Record<string, string>
    storageMode: string
    degraded: unknown[]
  }
  assert.deepEqual(table.bindings, { title: 'titleSlot', late: 'lateSlot' })
  assert.equal(table.values.title?.length, 8)
  assert.equal(table.values.title?.[0], 0)
  assert.equal(table.values.title?.[7], 1)
  assert.deepEqual(
    table.values.late,
    [0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5],
    '片段从第 4 帧起生效，之前是 0（不是「保持上一个片段的值」）'
  )
  assert.equal(table.storageMode, 'baked')
  assert.deepEqual(table.degraded, [])
})

const camera = {
  kind: 'camera-plan',
  id: 'dolly',
  schemaVersion: '1.0.0',
  rig: { kind: 'dolly', distance: 6 },
  target: { kind: 'point', at: [0, 0, 0] },
  fov: [30, 60],
  shake: { amplitude: 0.5, frequency: 2, seed: 11 },
  span: [0, 10]
}

test('UT-AUTHORING-045 doc.camera：fov 按 span 插值；抖动由 (frame, seed) 决定，两次同值', () => {
  const a = solveCameraDoc(camera, { frame: 5 })
  const b = solveCameraDoc(camera, { frame: 5 })
  assert.deepEqual(a, b, '同一帧两次求值必须逐字段相等（不含墙钟、不含随机）')
  const state = a as { fov: number; fovCurrent: number; shakeOffset: [number, number] }
  assert.ok(Math.abs(state.fov - 45) < 1e-9, 'span 中点 = fov 中点')
  assert.ok(Math.abs(state.shakeOffset[0]) > 0 && Math.abs(state.shakeOffset[1]) > 0, '抖动确实生效')
  // 换 seed 抖动就不同（说明 seed 真的参与，不是常量）
  const other = solveCameraDoc({ ...camera, shake: { ...camera.shake, seed: 99 } }, { frame: 5 }) as {
    shakeOffset: [number, number]
  }
  assert.notDeepEqual(other.shakeOffset, state.shakeOffset)

  // entity 目标没给解析结果 → 具名报错（不猜一个世界坐标）
  assert.throws(
    () => solveCameraDoc({ ...camera, target: { kind: 'entity', nodeId: 'hero' } }, { frame: 0 }),
    /E_AUTHORING_CAMERA_TARGET/
  )
  assert.equal(AUTHORING_SOLVER_VERSION.length > 0, true)
})
