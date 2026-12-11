import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveScale } from '../../../packages/engine/authoring/src/motion/scale.ts'
import { resolveResponse, auditTrailBinding } from '../../../packages/engine/authoring/src/motion/response.ts'

/** UT-QC-09：A03 的 R4 原子——尺度参照与响应式反馈。(A03) */
test('UT-QC-09 尺度参照：距离由主体高度与取景比例解出，像素比例随画幅线性', () => {
  const s = resolveScale(
    { subjectHeight: 1.6, referenceHeight: 1.0, unit: 'meter', framing: 0.5 },
    { fov: 35, frameHeightPx: 180 }
  )
  // d = 1.6 / (2 * 0.5 * tan(17.5°))
  const tanHalf = Math.tan((35 * Math.PI) / 180 / 2)
  assert.ok(Math.abs(s.distance - 1.6 / tanHalf) < 1e-9)
  assert.ok(Math.abs(s.pxPerUnit - 180 / (2 * s.distance * tanHalf)) < 1e-9)
  assert.ok(Math.abs(s.referencePx - s.pxPerUnit) < 1e-9)
  assert.ok(Math.abs(s.subjectPx - 0.5 * 180) < 1e-9, '主体占画幅 framing')
  const twice = resolveScale(
    { subjectHeight: 1.6, referenceHeight: 1.0, unit: 'meter', framing: 0.5 },
    { fov: 35, frameHeightPx: 360 }
  )
  assert.equal(twice.pxPerUnit, s.pxPerUnit * 2)
  assert.throws(
    () => resolveScale({ subjectHeight: 0, referenceHeight: 1, unit: 'meter' }, { fov: 35, frameHeightPx: 180 }),
    /E_SCALE_SUBJECT/
  )
  assert.throws(
    () =>
      resolveScale(
        { subjectHeight: 1, referenceHeight: 1, unit: 'meter', framing: 2 },
        { fov: 35, frameHeightPx: 180 }
      ),
    /E_SCALE_FRAMING/
  )
  assert.throws(
    () => resolveScale({ subjectHeight: 1, referenceHeight: 1, unit: 'meter' }, { fov: 180, frameHeightPx: 180 }),
    /E_SCALE_FOV/
  )
})

test('UT-QC-09 响应曲线：三种曲线单调、封顶不越界、切镜断点只记最近一处', () => {
  const curve = { kind: 'ease' as const, gain: 20, cap: 1.8 }
  const lo = resolveResponse({ curve, binds: 'speed', frame: 3, speed: 4, height: 0 })
  const mid = resolveResponse({ curve, binds: 'speed', frame: 3, speed: 10, height: 0 })
  const hi = resolveResponse({ curve, binds: 'speed', frame: 3, speed: 40, height: 0 })
  assert.ok(lo.trailLength < mid.trailLength && mid.trailLength < hi.trailLength)
  assert.equal(hi.trailLength, 1.8, '快到封顶时正好是 cap')
  assert.ok(hi.roughnessDelta <= 0)
  const cut = resolveResponse({ curve, binds: 'speed', frame: 12, speed: 10, height: 0, cuts: [5, 9] })
  assert.equal(cut.cutResetFrame, 9)
  assert.equal(
    resolveResponse({ curve, binds: 'speed', frame: 3, speed: 10, height: 0, cuts: [5] }).cutResetFrame,
    null
  )
  assert.throws(
    () =>
      resolveResponse({ curve: { kind: 'linear', gain: 0, cap: 1 }, binds: 'speed', frame: 0, speed: 1, height: 0 }),
    /E_RESPONSE_GAIN/
  )
})

test('UT-QC-09 尾迹审计：随速度变化的通过，恒定尾迹（伪拖影）与没扫到的都被拒', () => {
  const bound = auditTrailBinding([
    { frame: 10, value: 6, trailPx: 22 },
    { frame: 10, value: 18, trailPx: 66 },
    { frame: 10, value: 30, trailPx: 110 }
  ])
  assert.equal(bound.ok, true, bound.detail)
  const fake = auditTrailBinding([
    { frame: 10, value: 6, trailPx: 60 },
    { frame: 10, value: 18, trailPx: 60 },
    { frame: 10, value: 30, trailPx: 60 }
  ])
  assert.equal(fake.ok, false)
  assert.equal(fake.code, 'E_RESPONSE_TRAIL_NOT_BOUND')
  const noSweep = auditTrailBinding([
    { frame: 10, value: 20, trailPx: 60 },
    { frame: 10, value: 20.1, trailPx: 62 }
  ])
  assert.equal(noSweep.code, 'E_RESPONSE_TRAIL_NO_SWEEP')
})
