import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE_CORE from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

/**
 * D3/D5 的接缝：**布尔降级要能自动进 authoring 通道**。
 *
 * 这条链路上有三段，本用例只判中间那一段（最容易漏的一段）：
 *   scene3d 的 `build()` → `degraded[]` → 宿主注入时绑好的 `onDegraded` 回调。
 * 前段已有 UT-MODEL-12（degraded 非空且带节点），后段已有 UT-AUTHORING-048（通道 → 解析 → 报告）。
 * 缺这一段时，「报告里有那个节点」就只能靠组件自己转发——漏一次就少一条证据。
 */
const TOKENS: Record<string, string> = { 'color.surface': '#1f2937' }

test('UT-MODEL-13 注入时绑定的 onDegraded 收到布尔降级的节点（组件不必自己转发）', () => {
  const win: Record<string, unknown> = { THREE: { ...THREE_CORE } }
  const api = install(win) as { bind: (theme: unknown, hooks?: unknown) => Record<string, unknown> }
  const notes: Array<{ node: string; level: string; reason: string }> = []
  const bound = api.bind(TOKENS, { onDegraded: (rec: unknown) => notes.push(rec as never) }) as {
    build: (doc: unknown) => { degraded: Array<{ node: string }> }
  }

  const doc = {
    units: 'm',
    materials: { body: { base: 'color.surface' } },
    nodes: [
      // 开放平面 = 非流形操作数：无论有没有 csg 适配器都必然降级（不依赖真实布尔成功与否）
      { id: 'a', type: 'plane', width: 1, height: 1, material: 'body' },
      { id: 'b', type: 'box', size: [1, 1, 1], material: 'body' },
      { id: 'carve', type: 'csg', operation: 'subtract', operands: ['a', 'b'] }
    ]
  }
  const built = bound.build(doc)
  assert.equal(built.degraded[0]?.node, 'carve')
  assert.equal(notes.length, built.degraded.length, '每个降级记录都要被转发一次')
  assert.deepEqual(notes[0], { node: 'carve', level: 'L0', reason: built.degraded[0]?.node ? notes[0]?.reason : '' })

  // 没给 hooks 时行为不变（不产生副作用，也不要求调用方接通道）
  const plain = api.bind(TOKENS) as { build: (doc: unknown) => { degraded: unknown[] } }
  const quiet = plain.build(doc)
  assert.equal(quiet.degraded.length, 1)
  assert.equal(notes.length, 1, '未绑 hooks 的实例不得往别人的通道里写')
})
