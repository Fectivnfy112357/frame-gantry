import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDeclaredStructure } from '../../../packages/engine/compiler/src/structure-record.ts'
import type { AssemblyDoc, RenderPlan } from '../../../packages/engine/schema/src/index.ts'

// UT-EXT-03：结构记录的归并与冲突降级接上生产装配侧。
// 同标识同绝对帧出现不一致值 → conflicts 非空 + 该节降级为「已声明未证实」，不择一补值。

function plan(): RenderPlan {
  return {
    planVersion: '0.3.0',
    fps: 24,
    durationFrames: 4,
    components: [],
    cuts: []
  } as unknown as RenderPlan
}

function assembly(over: Partial<AssemblyDoc> = {}): AssemblyDoc {
  return {
    assemblyVersion: 'qpa/1.0.0',
    composition: { id: 'ext03', width: 320, height: 180, fps: 24, durationFrames: 4, seed: 1 },
    theme: { base: 'dark-grid' },
    components: [],
    ...over
  } as unknown as AssemblyDoc
}

const shotTrack = {
  unit: 'declared-scene-unit' as const,
  frames: [
    {
      frame: 0,
      shot: 0,
      position: [9, 9, 9] as [number, number, number],
      target: [0, 0, 0] as [number, number, number],
      fov: 35
    }
  ],
  speeds: [],
  cutBreaks: [],
  fovChanges: []
}

const cameraPlan = { id: 'cam', shots: [{ span: [0, 4] as [number, number], rig: 'dolly' as const }] }

test('UT-EXT-03-01 相机两个来源不一致：冲突落进记录且该节降级（不择一）', () => {
  const record = buildDeclaredStructure({
    plan: plan(),
    assembly: assembly(),
    cameraPlan,
    shotTrack
  })
  assert.ok(record.conflicts.length > 0, '冲突必须落进记录')
  assert.ok(
    record.conflicts.some((c) => c.key.startsWith('camera/')),
    '冲突键要指到具体帧'
  )
  assert.equal(record.camera.status, 'declared-unconfirmed', '有冲突的相机节降级为已声明未证实')
  assert.ok((record.camera.reason ?? '').includes('未择一'))
})

test('UT-EXT-03-02 只有一个相机来源时不产生冲突（不凭空造冲突）', () => {
  const only = buildDeclaredStructure({ plan: plan(), assembly: assembly(), cameraPlan })
  assert.deepEqual(only.conflicts, [])
  assert.equal(only.camera.status, 'confirmed')
  const onlyShot = buildDeclaredStructure({ plan: plan(), assembly: assembly(), shotTrack })
  assert.deepEqual(onlyShot.conflicts, [])
  assert.equal(onlyShot.camera.status, 'confirmed')
})

test('UT-EXT-03-03 操作同 id 两次声明且值不同：记冲突并把操作节降级', () => {
  const op = (stateFrame: number) => ({
    id: 'reveal',
    trigger: { frame: 2 },
    source: { path: 'a', frame: 3 },
    state: { path: 'b', frame: stateFrame },
    visible: ['b']
  })
  const record = buildDeclaredStructure({
    plan: plan(),
    assembly: assembly({ operations: [op(9), op(11)] as never })
  })
  assert.equal(record.conflicts.length, 1)
  assert.equal(record.conflicts[0]!.key, 'operation/reveal')
  assert.equal(record.operations.status, 'declared-unconfirmed', '有冲突的操作节降级')
  const ops = record.operations.value as Array<{ id: string; stateFrame: number }>
  assert.equal(ops.length, 1, '同 id 去重成一条')
  assert.equal(ops[0]!.stateFrame, 9, '不择一：保留先到的那份，冲突另记')
})

test('UT-EXT-03-04 同 id 同值：去重且不记冲突', () => {
  const op = {
    id: 'reveal',
    trigger: { frame: 2 },
    source: { path: 'a', frame: 3 },
    state: { path: 'b', frame: 9 },
    visible: ['b']
  }
  const record = buildDeclaredStructure({
    plan: plan(),
    assembly: assembly({ operations: [op, { ...op }] as never })
  })
  assert.deepEqual(record.conflicts, [])
  assert.equal(record.operations.status, 'confirmed')
  assert.equal((record.operations.value as unknown[]).length, 1)
})
