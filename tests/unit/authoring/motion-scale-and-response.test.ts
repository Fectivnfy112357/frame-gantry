import { localSecondsOf } from '@framegantry/det'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveScale } from '../../../packages/engine/authoring/src/motion/scale.ts'
import {
  resolveResponse,
  auditTrailBinding,
  auditResponseRealization,
  auditResponseBinding
} from '../../../packages/engine/authoring/src/motion/response.ts'

/** 原子——尺度参照与响应式反馈。() */
test('UT 尺度参照：距离由主体高度与取景比例解出，像素比例随画幅线性', () => {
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

test('声明兑现与绑定审计拒绝同样的非正或非有限尺度和容差', () => {
  for (const value of [0, -1, NaN, Infinity]) {
    const curve = { kind: 'linear' as const, gain: 1, cap: 2 }
    const badScale = { curve, pxPerUnit: value, samples: [] }
    const badTolerance = { curve, pxPerUnit: 8, tolerancePct: value, samples: [] }
    for (const audit of [auditResponseRealization, auditResponseBinding]) {
      assert.throws(() => audit(badScale), /E_RESPONSE_AUDIT_SCALE/)
      assert.throws(() => audit(badTolerance), /E_RESPONSE_AUDIT_TOLERANCE/)
    }
  }
})

test('UT 响应曲线：三种曲线单调、封顶不越界、切镜断点只记最近一处', () => {
  const curve = { kind: 'ease' as const, gain: 20, cap: 1.8 }
  const lo = resolveResponse({ curve, binds: 'speed', localSeconds: 3 / 24, speed: 4, height: 0 })
  const mid = resolveResponse({ curve, binds: 'speed', localSeconds: 3 / 24, speed: 10, height: 0 })
  const hi = resolveResponse({ curve, binds: 'speed', localSeconds: 3 / 24, speed: 40, height: 0 })
  assert.ok(lo.trailLength < mid.trailLength && mid.trailLength < hi.trailLength)
  assert.equal(hi.trailLength, 1.8, '快到封顶时正好是 cap')
  assert.ok(hi.roughnessDelta <= 0)
  assert.ok(lo.materialEmissive < mid.materialEmissive && mid.materialEmissive < hi.materialEmissive)
  assert.equal(hi.materialEmissive, 1, '归一化 x 到 1 时自发光强度为 1')
  const cut = resolveResponse({
    curve,
    binds: 'speed',
    localSeconds: 12 / 24,
    speed: 10,
    height: 0,
    cutsSeconds: [5 / 24, 9 / 24]
  })
  assert.equal(cut.cutResetSeconds, 9 / 24)
  assert.equal(
    resolveResponse({ curve, binds: 'speed', localSeconds: 3 / 24, speed: 10, height: 0, cutsSeconds: [5 / 24] })
      .cutResetSeconds,
    null
  )
  assert.throws(
    () =>
      resolveResponse({
        curve: { kind: 'linear', gain: 0, cap: 1 },
        binds: 'speed',
        localSeconds: 0 / 24,
        speed: 1,
        height: 0
      }),
    /E_RESPONSE_GAIN/
  )
})

test('UT 尾迹审计：随速度变化的通过，恒定尾迹（伪拖影）与没扫到的都被拒', () => {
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

test('UT 声明兑现审计：cap 改了画面必须变、长度要对上声明；恒定画面与不符长度都被拒', () => {
  // 320×180、35°、主体 1.6 单位占 0.3 画幅 → 33.75 px/单位（与安装态证据同一口径）
  const pxPerUnit = 33.75
  const ok = auditResponseRealization({
    pxPerUnit,
    samples: [
      { cap: 0.5, trailPx: 17, frameDigest: 'a' },
      { cap: 1.8, trailPx: 61, frameDigest: 'b' }
    ]
  })
  assert.equal(ok.ok, true, ok.detail)
  assert.match(ok.detail, /cap=0\.5 expected=16\.88px/)
  assert.match(ok.detail, /cap=1\.8 expected=60\.75px/)

  const unchanged = auditResponseRealization({
    pxPerUnit,
    samples: [
      { cap: 0.5, trailPx: 61, frameDigest: 'same' },
      { cap: 1.8, trailPx: 61, frameDigest: 'same' }
    ]
  })
  assert.equal(unchanged.code, 'E_RESPONSE_UNCHANGED')

  const constantTrail = auditResponseRealization({
    pxPerUnit,
    samples: [
      { cap: 0.5, trailPx: 61 },
      { cap: 1.8, trailPx: 61 }
    ]
  })
  assert.equal(constantTrail.code, 'E_RESPONSE_UNCHANGED')

  const notRealized = auditResponseRealization({
    pxPerUnit,
    samples: [
      { cap: 0.5, trailPx: 30, frameDigest: 'a' },
      { cap: 1.8, trailPx: 61, frameDigest: 'b' }
    ]
  })
  assert.equal(notRealized.code, 'E_RESPONSE_NOT_REALIZED')
  assert.match(notRealized.detail, /declares 16\.88px/)

  const notSwept = auditResponseRealization({ pxPerUnit, samples: [{ cap: 0.5, trailPx: 17 }] })
  assert.equal(notSwept.code, 'E_RESPONSE_DECLARATION_NOT_SWEPT')
  assert.throws(() => auditResponseRealization({ pxPerUnit: 0, samples: [] }), /E_RESPONSE_AUDIT_SCALE/)
})

test('UT 声明绑定审计：伪拖影（封顶以下不随声明变）被拒；合法封顶饱和不误拒', () => {
  const curve = { kind: 'linear' as const, gain: 20, cap: 1.8 }
  const pxPerUnit = 33.75
  // 安装态实测：speed 8/16/30/40 → 22/48/63/63 px；期望 24.3/48.6/60.75/60.75
  const ok = auditResponseBinding({
    curve,
    pxPerUnit,
    samples: [
      { value: 8, trailPx: 22 },
      { value: 16, trailPx: 48 },
      { value: 30, trailPx: 63 },
      { value: 40, trailPx: 63 }
    ]
  })
  assert.equal(ok.ok, true, ok.detail)
  assert.equal(ok.code, null)

  // 伪造尾迹：固定长度 1.2 单位 ≈ 40.5 px，与声明无关
  const forged = auditResponseBinding({
    curve,
    pxPerUnit,
    samples: [
      { value: 8, trailPx: 41 },
      { value: 16, trailPx: 41 },
      { value: 30, trailPx: 41 }
    ]
  })
  assert.equal(forged.code, 'E_RESPONSE_TRAIL_FORGED')
  assert.match(forged.detail, /value=8/)

  // 只有封顶以上样本：饱和读数分不出合法封顶与伪造尾迹，报「没扫到」，不冒充通过
  const saturatedOnly = auditResponseBinding({
    curve,
    pxPerUnit,
    samples: [
      { value: 30, trailPx: 63 },
      { value: 40, trailPx: 63 }
    ]
  })
  assert.equal(saturatedOnly.code, 'E_RESPONSE_BINDING_NOT_SWEPT')

  // 封顶以上样本与 cap 对不上：不是「伪造」，是封顶长度没兑现
  const notRealized = auditResponseBinding({
    curve,
    pxPerUnit,
    samples: [
      { value: 8, trailPx: 22 },
      { value: 16, trailPx: 48 },
      { value: 40, trailPx: 20 }
    ]
  })
  assert.equal(notRealized.code, 'E_RESPONSE_TRAIL_NOT_REALIZED')

  assert.throws(
    () => auditResponseBinding({ curve: { ...curve, gain: 0 }, pxPerUnit, samples: [] }),
    /E_RESPONSE_AUDIT_GAIN/
  )
})

test('局部秒在不同帧率及非零实例起点保持平面响应，分数帧也按秒通过', () => {
  const sample = (fps: number, instanceStartFrame: number) =>
    resolveResponse({
      curve: { kind: 'expo', gain: 12, cap: 2 },
      binds: 'height',
      speed: 99,
      height: 4,
      cutsSeconds: [0.125, 0.25, 0.5],
      localSeconds: localSecondsOf({
        fps,
        instanceStartFrame,
        projectSeconds: instanceStartFrame / fps + 0.375,
        localFrame: fps * 0.375,
        validFrames: fps
      })
    })
  const expected = sample(24, 12)
  assert.deepEqual(sample(30, 19), expected)
  assert.deepEqual(sample(60, 27), expected)
  assert.equal(expected.cutResetSeconds, 0.25)
  assert.equal(expected.localSeconds, 0.375)
})
