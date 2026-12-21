import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MOTION_BLUR_DEFAULT_ENABLED,
  accumulatePremultiplied,
  analyticCoverage,
  assertMotionBlurAllowed,
  exposureCapturePlan,
  exposureSamples,
  resolveExposureWindow
} from '../../../packages/engine/compiler/src/exposure.ts'

const shot = { start: 0, end: 100 }

// 曝光窗默认关闭、按镜头语义裁窗、固定步长采样、线性累加与解析覆盖率一致
test('UT 运动模糊默认关闭，未授权请求被拒绝', () => {
  assert.equal(MOTION_BLUR_DEFAULT_ENABLED, false)
  assert.throws(() => assertMotionBlurAllowed(false), {
    code: 'E_MOTION_BLUR_NOT_AUTHORIZED',
    message: 'E_MOTION_BLUR_NOT_AUTHORIZED: per-frame motion blur requires explicit authorization (authorized: true)'
  })
  assert.doesNotThrow(() => assertMotionBlurAllowed(true))
})

test('UT 曝光窗：静止、相位、裁窗与退化', () => {
  const mid = resolveExposureWindow({ frame: 10, fps: 30, shutter: 0.5, shot })
  assert.deepEqual(mid.nominal, { start: 9.75, end: 10.25 })
  assert.equal(mid.clampedBy, 'none')

  const atStart = resolveExposureWindow({ frame: 0, fps: 30, shutter: 0.5, shot })
  assert.equal(atStart.start, 0, 'window never samples before the shot start')
  assert.equal(atStart.clampedBy, 'shot-start')

  const atEnd = resolveExposureWindow({ frame: 100, fps: 30, shutter: 0.5, shot })
  assert.equal(atEnd.end, 100, 'window never samples into the next shot')
  assert.equal(atEnd.clampedBy, 'shot-end')

  const withStop = resolveExposureWindow({ frame: 10, fps: 30, shutter: 0.5, shot: { ...shot, stops: [10.1] } })
  assert.equal(withStop.end, 10.1, 'a declared stop truncates the window')
  assert.equal(withStop.clampedBy, 'stop')
  assert.equal(withStop.stop, 10.1)

  // 分片边界不是镜头语义：把 2.5 当分片边界，窗口照旧跨过它
  const acrossShard = resolveExposureWindow({ frame: 2.5, fps: 30, shutter: 0.5, shot })
  assert.equal(acrossShard.clampedBy, 'none')
  assert.ok(acrossShard.start < 2.5 && acrossShard.end > 2.5, 'shard boundary does not cut the window')

  // 退化：窗口被裁到 0 长 → 退回当前时刻单样本（显式退化，不产生空曝光）
  const degenerate = resolveExposureWindow({ frame: 5, fps: 30, shutter: 0.5, shot: { start: 5, end: 5 } })
  assert.equal(degenerate.degenerate, true)
  const ds = exposureSamples(degenerate, 8)
  assert.equal(ds.length, 1)
  assert.equal(ds[0]!.weight, 1)
  assert.equal(ds[0]!.time, 5)
})

test('UT 固定步长采样是纯函数，累加与解析覆盖率一致', () => {
  const w = resolveExposureWindow({ frame: 10, fps: 30, shutter: 0.5, shot })
  const a = exposureSamples(w, 8)
  const b = exposureSamples({ ...w }, 8)
  assert.deepEqual(a, b, 'same window → same samples (cold seek equals in-order render)')
  assert.equal(a.length, 8)
  for (const s of a) assert.ok(s.time >= w.start && s.time <= w.end)
  assert.ok(Math.abs(a.reduce((x, s) => x + s.weight, 0) - 1) < 1e-12)

  // 静止：所有样本相同 → 结果就是该样本
  const flat = new Float64Array([0.2, 0.4, 0.6])
  const staticOut = accumulatePremultiplied([flat, flat, flat, flat], [0.25, 0.25, 0.25, 0.25])
  assert.deepEqual(Array.from(staticOut), [0.2, 0.4, 0.6])

  // 透明度：预乘 alpha=.5 的两层在不同样本 → 平均值等于解析平均
  const clear = new Float64Array([0, 0, 0])
  const covered = new Float64Array([0.5, 0.25, 0.1])
  const mixed = accumulatePremultiplied([clear, covered], [0.5, 0.5])
  assert.deepEqual(Array.from(mixed), [0.25, 0.125, 0.05])

  // 匀速扫过：8/16 样本对解析覆盖率的边缘误差不超过 1/N（且 16 样本不更差）
  const width = 128
  const x0 = 20
  const speed = 40
  // 曝光窗宽度按**帧时**算：shutter=0.5 就是 0.5 帧宽（9.75..10.25），速度按 px/帧
  const duration = 0.5
  const t0 = 10 - duration / 2
  const analytic = Array.from({ length: width }, (_, u) => analyticCoverage(u, x0, speed, duration, 10))
  const errorAt = (n: number): number => {
    const frames = exposureSamples(w, n).map((s) => {
      const x = x0 + speed * (s.time - t0)
      const row = new Float64Array(width)
      for (let u = 0; u < width; u++) row[u] = u >= x && u < x + 10 ? 1 : 0
      return row
    })
    const out = accumulatePremultiplied(
      frames,
      frames.map(() => 1 / n)
    )
    let worst = 0
    for (let u = 0; u < width; u++) worst = Math.max(worst, Math.abs(out[u]! - analytic[u]!))
    return worst
  }
  const e8 = errorAt(8)
  const e16 = errorAt(16)
  assert.ok(e8 <= 1 / 8 + 0.02, '8-sample edge error within 1/N: ' + e8)
  assert.ok(e16 <= 1 / 16 + 0.02, '16-sample edge error within 1/N: ' + e16)
  assert.ok(e16 <= e8 + 1e-9, 'more samples do not get worse: ' + e16 + ' <= ' + e8)
})

test('短而可表示的快门保留四个子帧，不以显示小数位判为重复', () => {
  const frame = 40
  const plan = exposureCapturePlan({ frame, fps: 30, shutter: 2e-8, shot }, 4, true)
  assert.equal(new Set(plan.times).size, 4)
  for (const [i, time] of plan.times.entries()) {
    const expected = -1e-8 + (2e-8 * (i + 0.5)) / 4
    assert.ok(Math.abs((time - frame - expected) / 2e-8) < 1e-6)
  }
  const largeFrame = 2 ** 50
  assert.throws(
    () =>
      exposureCapturePlan(
        { frame: largeFrame, fps: 30, shutter: 0.5, shot: { start: 0, end: largeFrame * 2 } },
        8,
        true
      ),
    /E_EXPOSURE_DEGENERATE_PLAN/
  )
})
