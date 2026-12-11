import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE_CORE from 'three'
import { createModelDoc, MAX_MODEL_VARIANTS, ModelDocError } from '../../../packages/engine/scene3d/src/index.ts'
import { VARIANT_MAX_SETS, readVariantSelection } from '@framegantry/schema'

/**
 * D3：ModelDoc 的 tool / params / variants。
 *
 * 三条判据各一条用例：
 *  - tool+params 成对、名字形状合法、原样透出（`UT-MODEL-10`）；
 *  - variants ≤ 3 组、select ∈ options、选择结果稳定（`UT-MODEL-11`）；
 *  - 布尔失败仍走 degraded，且记录里有那个节点 id（`UT-MODEL-12`）。
 */

const THREE = { ...THREE_CORE }
const TOKENS: Record<string, string> = { 'color.surface': '#1f2937', 'material.roughness': '#777777' }
const md = createModelDoc({ THREE, resolveToken: (t) => TOKENS[t] ?? null, toolNames: ['geo.module'] })

const baseDoc = {
  units: 'm' as const,
  materials: { body: { base: 'color.surface' } },
  nodes: [{ id: 'box', type: 'box', size: [1, 1, 1], material: 'body' }]
}

test('UT-MODEL-10 tool+params 成对出现、名字形状合法、原样透出；缺一半就拒绝', () => {
  const withTool = md.build({
    ...baseDoc,
    tool: 'geo.module',
    params: { kind: 'wall', width: 2, height: 3 }
  })
  assert.equal(withTool.tool, 'geo.module')
  assert.deepEqual(withTool.params, { kind: 'wall', width: 2, height: 3 })
  assert.deepEqual(withTool.variants, {}, '没声明 variants 时选择结果为空表')

  assert.throws(
    () => md.build({ ...baseDoc, tool: 'geo.module' }),
    (err: Error) => (err as ModelDocError).code === 'E_MODEL_TOOL_PARAMS',
    'tool 没有 params → 拒绝'
  )
  assert.throws(
    () => md.build({ ...baseDoc, params: { width: 1 } }),
    (err: Error) => (err as ModelDocError).code === 'E_MODEL_TOOL',
    'params 没有 tool → 拒绝'
  )
  assert.throws(
    () => md.build({ ...baseDoc, tool: 'geo', params: {} }),
    (err: Error) => (err as ModelDocError).code === 'E_MODEL_TOOL',
    'tool 名字必须是 <ns>.<member>'
  )
  for (const operation of [md.validate, md.build]) {
    assert.throws(
      () => operation({ ...baseDoc, tool: 'geo.nonexistent', params: {} }),
      (err: Error) => (err as ModelDocError).code === 'E_MODEL_TOOL_UNKNOWN',
      '名单外 tool 必须在 validate/build 期具名拒绝'
    )
  }
})

test('UT-MODEL-11 variants ≤ 3 组、select ∈ options；选择结果稳定且与 schema 的取法一致', () => {
  // 侧写：浏览器侧不能 import schema 运行期，因此上限是两处常量，由这条用例钉住相等
  assert.equal(MAX_MODEL_VARIANTS, VARIANT_MAX_SETS, 'scene3d 与 schema 的变体集上限必须相等')

  const built = md.build({
    ...baseDoc,
    variants: {
      grade: { options: ['low', 'high'], select: 'high' },
      season: { options: ['summer', 'winter'] }
    }
  })
  assert.deepEqual(built.variants, { grade: 'high', season: 'summer' }, 'select 缺省取 options[0]，键排序')
  assert.deepEqual(
    built.variants,
    readVariantSelection({
      grade: { options: ['low', 'high'], select: 'high' },
      season: { options: ['summer', 'winter'] }
    }),
    'scene3d 与 schema 的选择结果必须逐字节一致'
  )

  // 同一份文档两次构造：选择结果稳定
  assert.deepEqual(md.build({ ...baseDoc, variants: { grade: { options: ['a', 'b'] } } }).variants, {
    grade: 'a'
  })

  assert.throws(
    () =>
      md.build({
        ...baseDoc,
        variants: {
          a: { options: ['x'] },
          b: { options: ['x'] },
          c: { options: ['x'] },
          d: { options: ['x'] }
        }
      }),
    (err: Error) => (err as ModelDocError).code === 'E_MODEL_VARIANTS',
    '4 组 → 拒绝（单 doc ≤ 3 组）'
  )
  assert.throws(
    () => md.build({ ...baseDoc, variants: { grade: { options: ['low'], select: 'high' } } }),
    (err: Error) => (err as ModelDocError).code === 'E_MODEL_VARIANTS',
    'select 不在 options 里 → 拒绝'
  )
})

test('UT-MODEL-12 布尔失败：degraded 非空且记录里有该节点；几何摘要两次相等', () => {
  // 没有 csg 适配器 = 布尔一定失败；这是「故意让布尔失败」的最短路径
  const noCsg = createModelDoc({ THREE, resolveToken: (t) => TOKENS[t] ?? null })
  const doc = {
    units: 'm' as const,
    materials: { body: { base: 'color.surface' } },
    nodes: [
      { id: 'a', type: 'box', size: [1, 1, 1], material: 'body' },
      { id: 'b', type: 'box', size: [1, 1, 1], material: 'body' },
      { id: 'carve', type: 'csg', operation: 'subtract', operands: ['a', 'b'] }
    ]
  }
  const first = noCsg.build(doc)
  assert.ok(first.degraded.length > 0, '布尔失败必须留降级记录')
  assert.equal(first.degraded[0]?.node, 'carve', '降级记录里的节点就是那个布尔节点')
  const second = noCsg.build(doc)
  assert.equal(first.digest, second.digest, '失败回退后的几何也必须两次一致')
  assert.equal(md.build(baseDoc).digest, md.build(baseDoc).digest)
})
