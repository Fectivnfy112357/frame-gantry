import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyVisibilityWitness,
  confirmed,
  emptyStructureRecord
} from '../../../packages/engine/schema/src/internal/structure-record.ts'
import type {
  OperationLatency,
  VisibilityWitnessFact
} from '../../../packages/engine/schema/src/internal/structure-record.ts'

/**
 * UT-QC-07：合成期可见性见证的判定（A01）。
 *
 * 判据先写定：窗口是 trigger..state 的**每一帧**；全帧逐像素差为 0 不算可见；
 * 缺帧、同帧读数冲突都不确认。这里只用合成读数，不碰任何渲染。
 */
function recordWith(ops: OperationLatency[]) {
  const record = emptyStructureRecord({ planDigest: 'p' })
  record.operations = confirmed('declaration', 'operation', ops)
  return record
}

function op(id: string, visible: string[], trigger = 0, state = 4): OperationLatency {
  return {
    id,
    triggerFrame: trigger,
    stateFrame: state,
    intermediateFrame: null,
    visiblePaths: visible,
    delayToStateFrames: state - trigger,
    firstVisible: {
      status: 'declared-unconfirmed',
      source: 'declaration',
      granularity: 'frame',
      value: null,
      reason: 'x'
    }
  } as OperationLatency
}

function witness(instancePath: string, changed: number[]): VisibilityWitnessFact {
  return {
    instancePath,
    method: 'full-frame-exact-diff',
    version: 'qpv/1.0.0',
    frames: changed.map((changedPixels, i) => ({ frame: i, changedPixels, totalPixels: 100 }))
  }
}

test('UT-QC-07 见证确认：首个有像素贡献的帧成为首次可见，来源记 composition/frame', () => {
  const record = recordWith([op('op-visible', ['a']), op('op-untouched', ['zzz'])])
  const next = applyVisibilityWitness(record, [witness('a', [0, 0, 7, 7, 7])])
  const ops = next.operations.value as OperationLatency[]
  const hit = ops.find((o) => o.id === 'op-visible')!
  assert.equal(hit.firstVisible.status, 'confirmed')
  assert.equal(hit.firstVisible.source, 'composition')
  assert.equal(hit.firstVisible.granularity, 'frame')
  const value = hit.firstVisible.value as {
    frames: number
    frame: number
    witness: { method: string; firstVisibleFrame: number; checkedFrames: number; changedPixels: number }
  }
  assert.equal(value.witness.method, 'full-frame-exact-diff')
  assert.equal(value.witness.firstVisibleFrame, 2)
  assert.equal(value.witness.checkedFrames, 5)
  assert.equal(value.witness.changedPixels, 7)
  // 没有见证的操原样保留（不是默认 confirm，也不是默认拒）
  const untouched = ops.find((o) => o.id === 'op-untouched')!
  assert.equal(untouched.firstVisible.status, 'declared-unconfirmed')
  assert.equal(untouched.firstVisible.reason, 'x')
})

test('UT-QC-07 全遮挡反例：整窗口差为 0 不确认，并写明「完全遮没／未进入」区分不开', () => {
  const record = recordWith([op('op-occluded', ['b'])])
  const next = applyVisibilityWitness(record, [witness('b', [0, 0, 0, 0, 0])])
  const hit = (next.operations.value as OperationLatency[])[0]!
  assert.equal(hit.firstVisible.status, 'declared-unconfirmed')
  assert.equal(hit.firstVisible.source, 'declaration')
  assert.match(hit.firstVisible.reason!, /每一帧都为 0/)
  assert.match(hit.firstVisible.reason!, /完全遮没/)
})

test('UT-QC-07 不完整曝光窗：缺帧不判首次可见，理由列出缺几帧', () => {
  const record = recordWith([op('op-partial', ['a'])])
  const next = applyVisibilityWitness(record, [witness('a', [0, 3])])
  const hit = (next.operations.value as OperationLatency[])[0]!
  assert.equal(hit.firstVisible.status, 'declared-unconfirmed')
  assert.match(hit.firstVisible.reason!, /见证最多只覆盖 2\/5 帧/)
  assert.match(hit.firstVisible.reason!, /不完整曝光窗/)
})

test('UT-QC-07 同帧读数冲突：不择一，保留未证实并指出冲突帧', () => {
  const record = recordWith([op('op-conflict', ['a'])])
  const left = witness('a', [0, 1, 1, 1, 1])
  const right = witness('a', [0, 2, 1, 1, 1])
  const next = applyVisibilityWitness(record, [left, right])
  assert.equal(next.operations.status, 'declared-unconfirmed')
  assert.deepEqual(
    next.conflicts.map((c) => c.key),
    ['operation/op-conflict/visible/a/1']
  )
  const hit = (next.operations.value as OperationLatency[])[0]!
  assert.equal(hit.firstVisible.status, 'declared-unconfirmed')
  assert.match(hit.firstVisible.reason!, /不同读数/)
  assert.match(hit.firstVisible.reason!, /\b1\b/)
})

test('UT-EXT-03-05 只比较操作窗口内的见证，像素总数不同也算冲突', () => {
  const record = recordWith([op('op-window', ['a'], 2, 4)])
  const left = witness('a', [1, 2, 3, 4, 5])
  const right = witness('a', [9, 8, 3, 4, 5])
  assert.equal(applyVisibilityWitness(record, [left, right]).conflicts.length, 0)
  const resized = { ...right, frames: right.frames.map((f) => ({ ...f, totalPixels: 200 })) }
  assert.equal(applyVisibilityWitness(record, [left, resized]).conflicts.length, 3)
})
test('UT-QC-07 纯函数：不改入参记录，窗口外帧不参与覆盖判定', () => {
  const record = recordWith([op('op-window', ['a'], 2, 4)])
  const before = JSON.stringify(record)
  // 只给窗口外的帧（0..1）→ 覆盖不足，不能确认
  const next = applyVisibilityWitness(record, [witness('a', [9, 9])])
  const hit = (next.operations.value as OperationLatency[])[0]!
  assert.equal(hit.firstVisible.status, 'declared-unconfirmed')
  assert.match(hit.firstVisible.reason!, /最多只覆盖 0\/3 帧/)
  assert.equal(JSON.stringify(record), before, '入参记录不得被改动')
})
