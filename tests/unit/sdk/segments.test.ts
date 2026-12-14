import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFrameRange, planSegments, allowedCutFrames, deriveStallGapMs } from '@framegantry/runtime'
import type { RenderPlan } from '@framegantry/schema'

function plan(over: Partial<RenderPlan> = {}): RenderPlan {
  const base = {
    planVersion: '0.3.0',
    sdkVersion: '0.1.1',
    fps: 24,
    compositionId: 'c',
    compositionWidth: 320,
    compositionHeight: 240,
    outputWidth: 320,
    outputHeight: 240,
    reproStrategy: 'none',
    durationFrames: 240,
    seed: 1,
    components: [
      {
        id: 'shot.open',
        version: '1.0.0',
        startFrame: 0,
        endFrame: 179
      },
      {
        id: 'shot.close',
        version: '1.0.0',
        startFrame: 180,
        endFrame: 239
      }
    ],
    cuts: [{ frame: 180, kind: 'hard' }],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [] },
    thresholds: {},
    assets: [],
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  }
  return { ...base, ...over } as unknown as RenderPlan
}

test('分段预算不足一帧时立即报错，避免生成零长度段', () => {
  assert.throws(() => planSegments(plan(), undefined, { frameBudget: 0.5 }), { code: 'E_SEGMENT_RANGE' })
})

test('UT-SEG-01 帧区间的四种写法：单帧 / [a,b] / [a,null] / 非法值', () => {
  assert.deepEqual(parseFrameRange('12', 240), { start: 12, end: 12 })
  assert.deepEqual(parseFrameRange('0:179', 240), { start: 0, end: 179 })
  assert.deepEqual(parseFrameRange('180:', 240), { start: 180, end: 239 })
  assert.throws(() => parseFrameRange('-1:10', 240), /E_SEGMENT_RANGE/)
  assert.throws(() => parseFrameRange('9:2', 240), /E_SEGMENT_RANGE/)
  assert.throws(() => parseFrameRange('abc', 240), /E_SEGMENT_RANGE/)
})

test('UT-SEG-02 未给 segments 时按整片一段；给了就按序不重叠且覆盖整片', () => {
  const whole = planSegments(plan(), undefined)
  assert.deepEqual(whole, [{ index: 0, start: 0, end: 239, frames: 240 }])
  const two = planSegments(plan(), [
    { start: 0, end: 179 },
    { start: 180, end: 239 }
  ])
  assert.deepEqual(two, [
    { index: 0, start: 0, end: 179, frames: 180 },
    { index: 1, start: 180, end: 239, frames: 60 }
  ])
})

test('GT-SEG-03 切点不在段落边界/转场中点 → 拒绝，并给出最近可落点', () => {
  assert.throws(
    () =>
      planSegments(plan(), [
        { start: 0, end: 99 },
        { start: 100, end: 239 }
      ]),
    (err: Error & { code?: string; detail?: { nearest?: number[] } }) => {
      assert.equal(err.code, 'E_SEGMENT_CUT_UNALIGNED')
      assert.ok((err.detail?.nearest ?? []).includes(180))
      return true
    }
  )
  // 反例的另一侧：忠实基线（180 是硬切点）必须通过，否则这道判据在「什么都拦」
  assert.doesNotThrow(() =>
    planSegments(plan(), [
      { start: 0, end: 179 },
      { start: 180, end: 239 }
    ])
  )
})

test('UT-SEG-04 重叠/缺口/越界都拒绝（有序不重叠不是注释，是判据）', () => {
  assert.throws(
    () =>
      planSegments(plan(), [
        { start: 0, end: 100 },
        { start: 100, end: 239 }
      ]),
    /E_SEGMENT_/
  )
  assert.throws(
    () =>
      planSegments(plan(), [
        { start: 0, end: 50 },
        { start: 60, end: 239 }
      ]),
    /E_SEGMENT_GAP/
  )
  assert.throws(
    () =>
      planSegments(plan(), [
        { start: 0, end: 240 },
        { start: 241, end: 260 }
      ]),
    /E_SEGMENT_RANGE/
  )
})

test('UT-SEG-05 转场中点可作切点（dissolve 的 frame..endFrame 中点）', () => {
  const p = plan({ cuts: [{ frame: 100, kind: 'dissolve', endFrame: 110 }], components: [], durationFrames: 240 })
  assert.ok(allowedCutFrames(p).includes(105))
  assert.doesNotThrow(() =>
    planSegments(p, [
      { start: 0, end: 104 },
      { start: 105, end: 239 }
    ])
  )
})

test('UT-SEG-06 stall 间隔按段推导：clamp(段帧数/fps × 倍率, 45s, 600s)', () => {
  assert.deepEqual(deriveStallGapMs({ segmentFrames: 180, fps: 24, captureFactor: 10 }).stallGapMs, 75000)
  assert.equal(deriveStallGapMs({ segmentFrames: 1, fps: 24, captureFactor: 10 }).stallGapMs, 45000)
  assert.equal(deriveStallGapMs({ segmentFrames: 2400, fps: 24, captureFactor: 10 }).stallGapMs, 600000)
  // 缺输入不得静默当 10×：倍率为空时也走保守值，但推导输入必须回传给报告
  const d = deriveStallGapMs({ segmentFrames: 180, fps: 24 })
  assert.equal(d.stallGapMs, 75000)
  assert.equal(d.inputs.captureFactor, 10)
  assert.equal(d.inputs.segmentFrames, 180)
})
