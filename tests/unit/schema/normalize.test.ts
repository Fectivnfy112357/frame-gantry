import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeProject, defaultTotalTimeoutMs, type Project } from '@framegantry/schema'

const project = (): Project => ({
  id: 'normalize-case',
  fps: 24,
  width: 640,
  height: 480,
  durationFrames: 48,
  seed: 7,
  theme: { base: 'dark-grid' },
  timeline: [{ id: 'open', component: { id: 'shot.open', version: '1.0.0' }, startSeconds: 0.1, durationSeconds: 1.02 }]
})

test('UT-SCHEMA-NORMALIZE-01 Project 归一化保留帧舍入、残差与字段名', () => {
  const normalized = normalizeProject(project())
  assert.deepEqual(normalized.project.timeline[0], {
    id: 'open',
    component: { id: 'shot.open', version: '1.0.0' },
    startFrame: 2,
    durationFrames: 24
  })
  assert.deepEqual(
    normalized.roundingLog.map(({ field, seconds, frame }) => ({ field, seconds, frame })),
    [
      { field: 'open.startSeconds', seconds: 0.1, frame: 2 },
      { field: 'open.durationSeconds', seconds: 1.02, frame: 24 }
    ]
  )
  assert.ok(Math.abs(normalized.roundingLog[0]!.residualFrames - 0.4) < 1e-12)
  assert.ok(Math.abs(normalized.roundingLog[1]!.residualFrames - 0.48) < 1e-12)
})

test('UT-SCHEMA-NORMALIZE-02 阈值、renderMode 与默认 timeout 保持现行补全', () => {
  const normalized = normalizeProject(project()).project
  assert.equal(normalized.renderMode, 'standard')
  assert.equal(normalized.thresholds.totalTimeoutMs, defaultTotalTimeoutMs(48, 24))
  assert.equal(normalized.thresholds.lufs, null)
})

test('UT-SCHEMA-NORMALIZE-03 归一化幂等且 strict 可显式关闭', () => {
  const first = normalizeProject(project())
  assert.deepEqual(normalizeProject(first.project).project, first.project)
  assert.throws(() => normalizeProject({ ...project(), unknown: true } as never), { code: 'E_SCHEMA_UNKNOWN_FIELD' })
  assert.doesNotThrow(() => normalizeProject({ ...project(), unknown: true } as never, { strict: false }))
})
