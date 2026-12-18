import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindResponses, sampleResponses } from '../../../packages/engine/compiler/src/response-track.ts'
import type { AssemblyDoc } from '../../../packages/engine/schema/src/index.ts'

/** 声明曲线 + 绑定量 → 逐帧响应值（材质/尾迹段）。() */
function doc(
  over: {
    curve?: { kind: 'linear' | 'ease' | 'expo'; gain: number; cap: number } | null
    binds?: 'speed' | 'height'
    source?: string
    from?: number
    to?: number
    slots?: Record<string, unknown>
  } = {}
): AssemblyDoc {
  const response =
    over.curve === null
      ? { stage: 'three', from: 0, to: 11 }
      : {
          stage: 'three',
          from: over.from ?? 0,
          to: over.to ?? 11,
          curve: over.curve ?? { kind: 'linear' as const, gain: 20, cap: 1.8 },
          ...(over.binds ? { binds: over.binds } : {}),
          ...(over.source ? { source: over.source } : {})
        }
  return {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'ut-response', width: 320, height: 180, fps: 24, durationFrames: 12, seed: 3 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'flight',
        component: { id: 'shot.scale-flight', version: '1.0.0' },
        stage: 'three',
        slots: over.slots ?? { speed: 12, altitude: 0.5 }
      }
    ],
    camera: {
      shots: [
        {
          from: 0,
          to: 11,
          subject: 'flight',
          reference: { stage: 'three' },
          scale: { subjectHeight: 1.6, referenceHeight: 1.0, unit: 'meter', framing: 0.3 },
          view: { azimuth: 0, elevation: 0, fov: 35 },
          response
        }
      ]
    }
  } as unknown as AssemblyDoc
}

test('UT 响应值按声明解算：cap 改声明就改值，绑定源在主体声明的输入上', () => {
  const base = bindResponses(doc())
  const track = sampleResponses(base.declared, 24)
  assert.deepEqual(base.faults, [])
  assert.ok(track)
  const frames = track!.byInstance.flight!
  assert.deepEqual(
    Object.keys(frames).sort((a, b) => Number(a) - Number(b)),
    ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']
  )
  // speed 12 / gain 20 = 0.6 → cap 1.8 × 0.6 = 1.08
  assert.equal(frames[0]!.value, 12)
  assert.equal(frames[0]!.source, 'speed')
  assert.equal(frames[0]!.binds, 'speed')
  assert.ok(Math.abs(frames[0]!.trailLength - 1.08) < 1e-9)
  assert.ok(Math.abs(frames[0]!.materialEmissive - 0.6) < 1e-9)
  assert.equal(track!.shots[0]!.curve.cap, 1.8)

  const small = bindResponses(doc({ curve: { kind: 'linear', gain: 20, cap: 0.5 } }))
  const smallFrames = sampleResponses(small.declared, 24)!.byInstance.flight!
  assert.ok(Math.abs(smallFrames[0]!.trailLength - 0.3) < 1e-9, '同一速度下 cap 变小，尾迹必须变短')
  assert.notEqual(smallFrames[0]!.trailLength, frames[0]!.trailLength)
  assert.equal(smallFrames[0]!.materialEmissive, frames[0]!.materialEmissive, '材质强度由 gain 决定，与 cap 无关')
})

test('UT 绑定源可以另指一个输入：binds=height + source=altitude 读 altitude；窗口外的帧没有键', () => {
  const height = bindResponses(
    doc({
      binds: 'height',
      source: 'altitude',
      curve: { kind: 'linear', gain: 3, cap: 1.8 },
      from: 4,
      to: 7
    })
  )
  assert.deepEqual(height.faults, [])
  const frames = sampleResponses(height.declared, 24)!.byInstance.flight!
  assert.deepEqual(
    Object.keys(frames).sort((a, b) => Number(a) - Number(b)),
    ['4', '5', '6', '7']
  )
  assert.equal(frames[4]!.value, 0.5)
  assert.equal(frames[4]!.source, 'altitude')
  assert.equal(frames[4]!.binds, 'height')
  // 0.5 / 3 = 0.1667 → 1.8 × 0.1667 = 0.3
  assert.ok(Math.abs(frames[4]!.trailLength - 0.3) < 1e-9)
})

test('UT 绑定取不到值就拒绝：主体没有该数值输入 → E_ASM_R4_RESPONSE_SLOT_MISSING', () => {
  const missing = bindResponses(doc({ source: 'nope' }))
  assert.equal(sampleResponses(missing.declared, 24), null)
  assert.equal(missing.faults[0]!.code, 'E_ASM_R4_RESPONSE_SLOT_MISSING')
  assert.equal(missing.faults[0]!.pointer, '/camera/shots/0/response/source')
  assert.match(missing.faults[0]!.what, /nope/)

  const omitted = bindResponses(doc({ binds: 'height' }))
  assert.equal(omitted.faults[0]!.code, 'E_ASM_R4_RESPONSE_SLOT_MISSING')
  assert.equal(omitted.faults[0]!.pointer, '/camera/shots/0/response/binds')
})

test('UT 旧图的 response 只是效果区间（没有 curve）：解算器不产响应、不报错', () => {
  const legacy = bindResponses(doc({ curve: null }))
  assert.equal(sampleResponses(legacy.declared, 24), null)
  assert.deepEqual(legacy.faults, [])
})

test('exact fractional keys keep closed endpoints and last declaration ownership without filling neighboring keys', () => {
  const response = bindResponses(
    doc({
      from: 4,
      to: 7,
      binds: 'height',
      source: 'altitude',
      curve: { kind: 'linear', gain: 1, cap: 1 }
    })
  ).declared[0]!
  const next = { ...response, shot: 1, from: 5, to: 6, value: 1 }
  for (const [frame, shot] of [
    [3.75, null],
    [4, 0],
    [4.25, 0],
    [5.5, 1],
    [6, 1],
    [6.25, 0],
    [7, 0],
    [7.25, null]
  ] as const) {
    const output = sampleResponses([response, next], 24, frame)!.byInstance
    if (shot === null) {
      assert.deepEqual(output, {})
      continue
    }
    assert.deepEqual(Object.keys(output.flight!), [String(frame)])
    assert.equal(output.flight![frame]!.shot, shot)
    assert.equal(output.flight![frame]!.frame, frame)
    assert.equal(output.flight![frame]!.trailLength, shot === 1 ? 1 : 0.5)
  }
})
