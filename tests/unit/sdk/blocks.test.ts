import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyBlock, partitionBlocks } from '@framegantry/sdk'
import type { GateVerdict, GateId } from '@framegantry/schema'

function v(gateId: string, ruleId: string, status: GateVerdict['status'] = 'block'): GateVerdict {
  return {
    gateId: gateId as GateId,
    ruleId,
    status,
    objectKind: 'gate',
    objectId: gateId,
    stage: 'A'
  } as unknown as GateVerdict
}

/**
 * B3：两类 block 必须能分开，且「未知规则」按硬错误处理（fail-closed）。
 * 可构造候选 = 画面仍能出来、只是不被判合格；硬错误 = 输入构造不出来。
 */
test('UT-BLK-01 A 段静态检查（G7 lint）是「可构造候选」', () => {
  assert.equal(classifyBlock(v('G7', 'G7/LINT-ERROR')), 'constructible')
})

test('UT-BLK-02 缺资产 / Project 非法 / 编译类一律是硬错误', () => {
  assert.equal(classifyBlock(v('G5', 'G5/ASSET-PATH')), 'hard')
  assert.equal(classifyBlock(v('G1', 'G1/INPUT-SHAPE')), 'hard')
  assert.equal(classifyBlock(v('G4', 'G4/COMP-NOTFOUND')), 'hard')
  assert.equal(classifyBlock(v('G3', 'G3/ASSET-UNDECLARED')), 'hard')
  assert.equal(classifyBlock(v('G6', 'G6/GATE-CRASH')), 'hard')
})

test('UT-BLK-03 未知规则按硬错误（不得默认「可以出片」）', () => {
  assert.equal(classifyBlock(v('G31', 'G31/NEVER-SEEN-RULE')), 'hard')
  assert.equal(classifyBlock(v('G10', 'G10/SOMETHING-NEW')), 'constructible')
})

test('UT-BLK-04 分区时排除 forced 门（--force 不是「可出片」的依据）', () => {
  const forced = new Set<GateId>(['G5'])
  const out = partitionBlocks([v('G5', 'G5/ASSET-PATH'), v('G7', 'G7/LINT-ERROR')], forced)
  assert.deepEqual(
    out.hard.map((x) => x.gateId),
    []
  )
  assert.deepEqual(
    out.constructible.map((x) => x.gateId),
    ['G7']
  )
})
