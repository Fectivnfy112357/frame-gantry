import assert from 'node:assert/strict'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ASSEMBLY_VERSION, readCaptureCredential } from '../../packages/engine/schema/src/index.ts'
import type { AssemblyDoc } from '../../packages/engine/schema/src/index.ts'
import {
  STRUCTURE_RECORD_VERSION,
  emptyStructureRecord,
  factStatusCounts,
  mergeCameraTrack,
  mergeOperations,
  parseStructureRecord,
  readStructureRecord,
  structureRecordDigest,
  withConflicts,
  withRenderFacts
} from '../../packages/engine/schema/src/internal/structure-record.ts'
import { compileAssembly } from '../../packages/engine/compiler/src/assembly.ts'
import { solveCameraTrack } from '../../packages/engine/compiler/src/structure-record.ts'
import { loadTheme } from '../../packages/sdk/api/src/theme-load.ts'

/**
 * CT-QC-04 / 05 / 06：结构记录的 R1（证据链延迟）、R2（实体/表象/去重）、R3（相机位姿与速度）。
 *
 * 这一组盯的是「分栏」：没有合成见证的首次可见必须是 declared-unconfirmed，
 * 没有声明的实体数必须是 undeclared，未知不填 0；相机差分不跨镜。
 */
const root = fileURLToPath(new URL('../../', import.meta.url))
const scratch = join(root, 'out/quality-qp4/ct-structure')

/** 归属测试用的空记录（不依赖编译产物）。 */
function emptyRecordForTest() {
  return emptyStructureRecord({ planDigest: 'p' })
}

function doc(over: Partial<AssemblyDoc> = {}): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'qp4-structure', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 3 },
    theme: { base: 'dark-grid' },
    components: [
      { path: 'a', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' },
      {
        path: 'b',
        component: { id: 'effect.pulse', version: '1.0.0' },
        stage: 'dom',
        startFrame: 8,
        durationFrames: 16
      }
    ],
    ...over
  } as AssemblyDoc
}

async function compile(name: string, d: AssemblyDoc) {
  const outDir = join(scratch, name)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  return compileAssembly(d, {
    root,
    outDir,
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, d.theme.base, root),
    themeId: d.theme.base
  })
}

test('CT-QC-05 实体表：按声明计去重数，未声明实体是「未声明」不是 0', async () => {
  const named = await compile(
    'named',
    doc({
      entities: [
        { name: 'hero', instance: 'a', appearance: {} },
        { name: 'prop', instance: 'b', appearance: {} }
      ]
    } as Partial<AssemblyDoc>)
  )
  const record = readStructureRecord(named.artifact)
  assert.ok(record, '编译产物必须挂上结构记录')
  const entities = record?.entities
  assert.equal(entities?.status, 'confirmed')
  assert.equal(entities?.source, 'declaration')
  const value = entities?.value as {
    dedupCount: number
    unclaimedInstances: string[]
    assetInternalObjectCount: number | null
  }
  assert.equal(value.dedupCount, 2)
  assert.deepEqual(value.unclaimedInstances, [])
  assert.equal(value.assetInternalObjectCount, null, '素材内部对象数未知时是 null，不是 0')

  // 只有 1 个实体声明 → 未声明实体的实例进 unclaimedInstances（不是「没有对象」）。
  const partial = await compile(
    'partial',
    doc({
      entities: [{ name: 'hero', instance: 'a', appearance: {} }]
    } as Partial<AssemblyDoc>)
  )
  const pv = readStructureRecord(partial.artifact)?.entities.value as {
    dedupCount: number
    unclaimedInstances: string[]
  }
  assert.equal(pv.dedupCount, 1)
  assert.equal(pv.unclaimedInstances.length, 1, '实例 b 没有被任何实体声明')

  // 完全没有任何实体声明：去重数是「未知」（null），不是 0。
  const none = await compile('none', doc())
  const nv = readStructureRecord(none.artifact)?.entities
  assert.equal(nv?.status, 'declared-unconfirmed')
  assert.equal((nv?.value as { dedupCount: number | null }).dedupCount, null, '没有实体声明时 dedupCount 必须是 null')
  assert.equal((nv?.value as { unclaimedInstances: string[] }).unclaimedInstances.length, 2)
})

test('CT-QC-05 同名不同实体在声明期就被拒（不给记录编一个去重结果）', async () => {
  await assert.rejects(
    () =>
      compile(
        'dup',
        doc({
          entities: [
            { name: 'hero', instance: 'a', appearance: {} },
            { name: 'hero', instance: 'b', appearance: {} }
          ]
        } as Partial<AssemblyDoc>)
      ),
    (err: unknown) => {
      const e = err as { faults?: Array<{ code: string }> }
      return Array.isArray(e.faults) && e.faults.some((f) => f.code === 'E_ASM_R2_ENTITY_DUPLICATE')
    }
  )
})

test('CT-QC-04 操作链：触发→状态可算，触发→首次可见没有见证就是「已声明未证实」', async () => {
  const compiled = await compile(
    'ops',
    doc({
      operations: [
        {
          id: 'reveal',
          trigger: { frame: 2 },
          source: { path: 'a', frame: 3 },
          state: { path: 'b', frame: 9 },
          visible: ['b']
        }
      ]
    } as Partial<AssemblyDoc>)
  )
  const ops = readStructureRecord(compiled.artifact)?.operations
  assert.equal(ops?.status, 'confirmed')
  const list = ops?.value as Array<{
    id: string
    delayToStateFrames: number
    firstVisible: { status: string; value: { frames: number } | null; reason: string | null }
  }>
  const op = list[0]!
  assert.equal(op.delayToStateFrames, 7)
  assert.equal(op.firstVisible.status, 'declared-unconfirmed', '没有合成见证时不许自称已证首次可见')
  assert.ok((op.firstVisible.reason ?? '').includes('合成见证'))
})

test('CT-EXT-03-01 实际装配相机冲突降级，操作 ID 冲突仍由 R1 拒绝', async () => {
  const d = doc({
    components: [
      {
        path: 'flight',
        component: { id: 'shot.scale-flight', version: '1.0.0' },
        stage: 'three',
        slots: { speed: 12, altitude: 0.5 }
      }
    ],
    camera: {
      plan: { id: 'independent', unit: 'declared-scene-unit', shots: [{ span: [0, 24], rig: 'dolly' }] },
      shots: [
        {
          from: 0,
          to: 23,
          subject: 'flight',
          reference: { stage: 'three' },
          scale: { subjectHeight: 1.6, referenceHeight: 1, unit: 'meter', framing: 0.3 },
          view: { azimuth: 0, elevation: 0, fov: 35 }
        }
      ]
    }
  } as Partial<AssemblyDoc>)
  const compiled = await compile('dual-camera', d)
  const record = readStructureRecord(compiled.artifact)!
  assert.equal(record.camera.status, 'declared-unconfirmed')
  assert.ok(record.conflicts.some((c) => c.key === 'camera/0'))
  const op = {
    id: 'reveal',
    trigger: { frame: 2 },
    source: { path: 'a', frame: 3 },
    state: { path: 'b', frame: 9 },
    visible: ['b']
  }
  await assert.rejects(
    () =>
      compile('op-dup', doc({ operations: [op, { ...op, state: { path: 'b', frame: 10 } }] } as Partial<AssemblyDoc>)),
    (err: unknown) =>
      (err as { faults?: { code: string }[] }).faults?.some((f) => f.code === 'E_ASM_R1_ID_DUPLICATE') === true
  )
})
test('CT-QC-04 冲突落进记录并把该节降级（不是只返回 conflicts 就完事）', () => {
  // 先把相机节造成「已证实」，否则「降级」无从谈起（未证实的节不该被改成另一种未证实）。
  const base = {
    ...emptyRecordForTest(),
    camera: { status: 'confirmed' as const, source: 'solve' as const, granularity: 'frame', value: null, reason: null }
  }
  const left = [
    {
      frame: 1,
      shot: 0,
      position: [0, 0, 0] as [number, number, number],
      target: [0, 0, 0] as [number, number, number],
      fov: 35
    }
  ]
  const right = [
    {
      frame: 1,
      shot: 0,
      position: [9, 0, 0] as [number, number, number],
      target: [0, 0, 0] as [number, number, number],
      fov: 35
    }
  ]
  const merged = mergeCameraTrack(
    { unit: 'declared-scene-unit', frames: left, speeds: [], cutBreaks: [], fovChanges: [] },
    { unit: 'declared-scene-unit', frames: right, speeds: [], cutBreaks: [], fovChanges: [] }
  )
  assert.equal(merged.degraded, true)
  const record = withConflicts(base, merged.conflicts, 'camera')
  assert.equal(record.conflicts.length, 1, '冲突必须写进记录')
  assert.equal(record.camera.status, 'declared-unconfirmed', '有冲突的节降级为已声明未证实')
  assert.ok((record.camera.reason ?? '').includes('未择一'))
  // 没有冲突时不动记录。
  const clean = withConflicts(base, [], 'camera')
  assert.equal(clean, base)

  // 原本就未证实/不适用的节：冲突只记进 conflicts，不改它的 status（不造 source=null 的未证实事实）。
  const notApplicable = emptyRecordForTest()
  const kept = withConflicts(notApplicable, merged.conflicts, 'camera')
  assert.equal(kept.camera.status, 'not-applicable', '不适用的节不因冲突被改成未证实')
  assert.equal(kept.conflicts.length, 1, '冲突仍然要落进记录')
})

test('CT-QC-04 归并：同键同值去重、同键不同值记冲突且不择一', () => {
  const a = [
    {
      id: 'x',
      triggerFrame: 0,
      stateFrame: 4,
      intermediateFrame: null,
      visiblePaths: ['a'],
      delayToStateFrames: 4,
      firstVisible: {
        status: 'declared-unconfirmed' as const,
        source: 'declaration' as const,
        granularity: 'frame',
        value: null,
        reason: 'r'
      }
    }
  ]
  const dedup = mergeOperations(a, a)
  assert.equal(dedup.value.length, 1, '同键同值去重')
  assert.equal(dedup.conflicts.length, 0)
  const b = [{ ...a[0]!, stateFrame: 6, delayToStateFrames: 6 }]
  const conflict = mergeOperations(a, b)
  assert.equal(conflict.conflicts.length, 1, '同键不同值必须记冲突')
  assert.equal(conflict.value[0]?.stateFrame, 4, '不择一：保留先到的那份，冲突另记')
})

test('CT-QC-06 相机：等速平移速度恒定、停住为 0、硬切不做差分且不断言角速度', () => {
  const plan = {
    id: 'cam',
    shots: [
      {
        span: [0, 12] as [number, number],
        rig: 'dolly' as const,
        path: {
          points: [
            [0, 0, 0],
            [10, 0, 0]
          ] as Array<[number, number, number]>
        }
      },
      // 停住用「只有机位、没有轨迹」表达：零长样条在 authoring 契约里是被拒的。
      {
        span: [12, 24] as [number, number],
        rig: 'dolly' as const,
        lookAt: { kind: 'point' as const, at: [10, 0, 0] as [number, number, number] }
      }
    ]
  }
  const track = solveCameraTrack({ cameraPlan: plan, durationFrames: 24, fps: 24, cutFrames: [12] })
  assert.equal(track.unit, 'declared-scene-unit', '单位是声明坐标系，不换算成米/像素')
  assert.equal(track.frames.length, 24)
  const speeds = track.speeds
  // 第一镜内等速：除首帧外速度都相同。
  const firstShot = speeds.filter((s) => s.shot === 0)
  assert.ok(firstShot.length >= 8)
  const vals = firstShot.map((s) => s.linear)
  const max = Math.max(...vals)
  const min = Math.min(...vals)
  assert.ok(max - min < 1e-6, '等速段的逐帧速度应一致：min=' + min + ' max=' + max)
  assert.ok(max > 1, '速度应为正：' + max)
  // 第二镜是停住：位置不变 → 速度 0。
  const secondShot = speeds.filter((s) => s.shot === 1)
  assert.ok(secondShot.length > 0)
  assert.ok(
    secondShot.every((s) => Math.abs(s.linear) < 1e-9),
    '停住应为 0，不是沿用上一镜的速度'
  )
  // 切镜帧没有速度样本（跨镜不差分），但被记成 cutBreaks。
  assert.equal(
    speeds.some((s) => s.frame === 12),
    false,
    '硬切那一帧不得有速度样本'
  )
  assert.ok(track.cutBreaks.includes(12))
  // 纯平移没有转向：角速度必须是 0（不凭画面运动造角速度）。
  assert.ok(
    firstShot.every((s) => s.angularDeg < 1e-9),
    '纯平移不应产生角速度'
  )
})

test('CT-QC-06 同镜内的声明硬切也不做差分（不是只认换镜）', () => {
  const plan = {
    id: 'cam-cut',
    shots: [
      {
        span: [0, 12] as [number, number],
        rig: 'dolly' as const,
        path: {
          points: [
            [0, 0, 0],
            [12, 0, 0]
          ] as Array<[number, number, number]>
        }
      }
    ]
  }
  const track = solveCameraTrack({ cameraPlan: plan, durationFrames: 12, fps: 24, cutFrames: [5] })
  assert.equal(
    track.speeds.some((s) => s.frame === 5),
    false,
    '声明硬切那一帧不得有速度样本'
  )
  assert.ok(track.cutBreaks.includes(5))
  // 只断开切点这一帧，不把整镜作废。
  assert.ok(track.speeds.some((s) => s.frame === 4))
  assert.ok(track.speeds.some((s) => s.frame === 6))
})

test('CT-QC-06 记录挂在产物上但不进序列化面；四栏与摘要自洽', async () => {
  const compiled = await compile('attach', doc())
  const record = readStructureRecord(compiled.artifact)
  assert.ok(record)
  assert.equal(record?.recordVersion, STRUCTURE_RECORD_VERSION)
  // 不可枚举：任何 JSON 序列化都不会多出字段。
  const json = JSON.stringify(compiled.artifact)
  assert.equal(json.includes('structureRecord'), false)
  // 记录只引用凭据摘要，不授权。
  assert.equal(readCaptureCredential(compiled.artifact)?.digest, compiled.credentialDigest)
  const counts = factStatusCounts(record!)
  assert.equal(
    counts.confirmed + counts['declared-unconfirmed'] + counts.undeclared + counts['not-applicable'],
    7,
    '七节各占一栏'
  )
  assert.equal(record?.subtitles.status, 'undeclared', '候选声明面没有字幕轨')
  assert.equal(record?.fonts.status, 'undeclared', '没有 TypeDoc 时字号是未声明，不是默认值')
  assert.equal(record?.render.status, 'undeclared', '没跑渲染时合成时刻未声明')
  assert.equal(record?.output.status, 'undeclared')
  assert.ok(structureRecordDigest(record!).length === 64)
  // 版本不符的记录不得被解析。
  assert.equal(parseStructureRecord({ ...record, recordVersion: 'qps/0.0.1' }), null)
})

test('CT-QC-06 合成时刻：渲染明细与凭据摘要进记录，绝对帧范围可对账', async () => {
  const compiled = await compile('render', doc())
  const record = readStructureRecord(compiled.artifact)
  assert.ok(record)
  const next = withRenderFacts(record!, {
    segments: [{ index: 0, startFrame: 0, endFrame: 23, frames: 24, dir: '/tmp/frames' }],
    renderedRanges: [{ startFrame: 0, endFrame: 23 }],
    captureCredentialDigest: compiled.credentialDigest,
    fps: 24,
    durationFrames: 24
  })
  assert.equal(next.render.status, 'confirmed')
  assert.equal(next.render.granularity, 'frame')
  const value = next.render.value as {
    renderedRanges: Array<{ startFrame: number; endFrame: number }>
    captureCredentialDigest: string
  }
  assert.deepEqual(value.renderedRanges, [{ startFrame: 0, endFrame: 23 }])
  assert.equal(value.captureCredentialDigest, compiled.credentialDigest)
})
