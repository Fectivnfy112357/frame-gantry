import assert from 'node:assert/strict'
import { test } from 'node:test'
import { selectCameraSequence, type CameraSelectionWindow } from '../../../packages/sdk/api/src/camera-selection.ts'

const costA = [0, 4, 0]
const costB = [3, 0, 3]
function fixture(): CameraSelectionWindow[] {
  return [0, 1, 2].map((frame) => {
    const span: [number, number] = [frame, frame + 1]
    const fact = { id: 'action', frame }
    return {
      span,
      required: [fact],
      candidates: ['A', 'B'].map((id) => ({
        id,
        shot: {
          span,
          rig: 'dolly',
          path: {
            points: [
              [0, 1, 4],
              [1, 1, 4]
            ]
          },
          lookAt: { kind: 'point', at: [0, 0, 0] }
        },
        observations: [{ ...fact, state: 'visible' }],
        penalty: (id === 'A' ? costA : costB)[frame]!
      }))
    }
  })
}

test('切换代价按整个顺序比较，不按每个窗口贪心取最小值', () => {
  for (const [switchPenalty, expected, cost] of [
    [0, ['A', 'B', 'A'], 0],
    [3, ['A', 'A', 'A'], 4],
    [2, ['A', 'A', 'A'], 4]
  ] as const) {
    const windows = fixture()
    for (const window of windows) window.candidates = [...window.candidates].reverse()
    const result = selectCameraSequence({ id: 'whole-sequence', windows, switchPenalty })
    assert.equal(result.ok, true)
    assert.deepEqual(
      result.choices.map((c) => c.id),
      expected
    )
    assert.equal(result.penalty, cost)
  }
})

test('锁定镜头不能绕过缺失的必看事实，未知与未提供都给原因', () => {
  const windows = fixture()
  const locked = windows[1]!
  locked.lockedId = 'A'
  locked.candidates[0]!.observations = [{ id: 'action', frame: 1, state: 'unknown' }]
  const no = selectCameraSequence({ id: 'locked', windows, switchPenalty: 0 })
  assert.deepEqual(no, {
    ok: false,
    from: 1,
    rejections: [
      { from: 1, candidate: 'A', reason: 'unknown', fact: { id: 'action', frame: 1 } },
      { from: 1, candidate: 'B', reason: 'locked-to-other-candidate' }
    ]
  })
  delete locked.lockedId
  locked.candidates[0]!.observations = []
  const alternate = selectCameraSequence({ id: 'alternate', windows, switchPenalty: 30 })
  assert.equal(alternate.ok, true)
  assert.equal(alternate.choices[1]?.id, 'B')
  assert.equal(alternate.rejections[0]?.reason, 'missing-fact')
  locked.candidates[0]!.observations = [{ id: 'action', frame: 0, state: 'visible' }]
  assert.throws(
    () => selectCameraSequence({ id: 'wrong-frame', windows, switchPenalty: 0 }),
    /invalid or duplicate fact/
  )
})

test('保留合法人工锁定，无可出片机位时不退回默认镜头', () => {
  const windows = fixture()
  windows[0]!.lockedId = 'B'
  const locked = selectCameraSequence({ id: 'manual', windows, switchPenalty: 0 })
  assert.equal(locked.ok, true)
  assert.deepEqual(locked.choices[0], { from: 0, id: 'B', locked: true })
  delete windows[0]!.candidates[1]!.shot.path
  const unsupported = selectCameraSequence({ id: 'unsupported', windows, switchPenalty: 0 })
  assert.equal(unsupported.ok, false)
  assert.ok(unsupported.rejections.some((r) => r.candidate === 'B' && r.reason === 'unsupported-camera'))
  windows[0]!.lockedId = 'absent'
  const stale = selectCameraSequence({ id: 'stale', windows, switchPenalty: 0 })
  assert.equal(stale.ok, false)
  assert.ok(stale.rejections.some((r) => r.candidate === 'absent' && r.reason === 'locked-candidate-absent'))
})
