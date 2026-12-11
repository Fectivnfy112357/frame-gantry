import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { authoring } from '@framegantry/authoring'
import type { SubjectCheckInput } from '../../../packages/engine/authoring/src/motion/subject-check.ts'

const fixturePath = fileURLToPath(new URL('../../fixtures/subject/scenarios.json', import.meta.url))
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
  minimumSamples: { coarse: number; fine: number }
  minVisibleRatio: number
  occludedRatio: number
  scenarios: Array<{ id: string; description: string; durationFrames: number; samples: SubjectCheckInput['samples'] }>
}
const check = authoring['doc.subject'] as (input: SubjectCheckInput) => ReturnType<(typeof authoring)['doc.subject']>
const reportPath = fileURLToPath(new URL('../../fixtures/subject/subject-report.json', import.meta.url))
const reportFixture = JSON.parse(readFileSync(reportPath, 'utf8')) as {
  evidenceSource: string
  reports: Array<ReturnType<(typeof authoring)['doc.subject']>>
}
const assertFixtureReport = (subjectId: string, report: ReturnType<typeof check>): void => {
  assert.equal(reportFixture.evidenceSource, 'synthetic-fixture')
  assert.deepEqual(
    report,
    reportFixture.reports.find((expected) => expected.subjectId === subjectId)
  )
}

test('UT-AUTHORING-SUBJECT-01 主体 80% 轮廓出画：可见比例低于要求时失败', () => {
  const scenario = fixture.scenarios[0]!
  const result = check({
    subjectId: scenario.id,
    durationFrames: scenario.durationFrames,
    samples: scenario.samples,
    ...fixture
  })
  assert.equal(result.status, 'fail')
  assertFixtureReport(scenario.id, result)
  assert.deepEqual(result.visibility.outOfFrameFrames, [0, 1, 2, 3])
  assert.ok(result.reasons.includes('SUBJECT_VISIBILITY_BELOW_MINIMUM'))
})

test('UT-AUTHORING-SUBJECT-02 后方柱子：未遮挡证据通过，不误报', () => {
  const scenario = fixture.scenarios[1]!
  const result = check({
    subjectId: scenario.id,
    durationFrames: scenario.durationFrames,
    samples: scenario.samples,
    ...fixture
  })
  assert.equal(result.status, 'pass')
  assertFixtureReport(scenario.id, result)
  assert.equal(result.occlusion.ratio, 0)
})

test('UT-AUTHORING-SUBJECT-03 柱子遮脸：遮挡帧比例超限时失败', () => {
  const scenario = fixture.scenarios[2]!
  const result = check({
    subjectId: scenario.id,
    durationFrames: scenario.durationFrames,
    samples: scenario.samples,
    ...fixture
  })
  assert.equal(result.status, 'fail')
  assertFixtureReport(scenario.id, result)
  assert.equal(result.occlusion.ratio, 0.75)
  assert.ok(result.reasons.includes('SUBJECT_OCCLUDED_RATIO_EXCEEDED'))
})

test('UT-AUTHORING-SUBJECT-04 两档样本不足：needs-evidence，不能当通过', () => {
  const result = check({
    subjectId: 'under-sampled',
    durationFrames: 8,
    samples: [{ frame: 0, tier: 'coarse', visibleRatio: 1, occluded: false }],
    minimumSamples: { coarse: 2, fine: 2 },
    minVisibleRatio: 0.5,
    occludedRatio: 0.25
  })
  assert.equal(result.status, 'needs-evidence')
  assert.deepEqual(result.reasons, ['SUBJECT_COARSE_SAMPLE_SHORTFALL', 'SUBJECT_FINE_SAMPLE_SHORTFALL'])
})

test('UT-AUTHORING-SUBJECT-05 重复帧拒绝，避免双计分母', () => {
  assert.throws(
    () =>
      check({
        subjectId: 'duplicate',
        durationFrames: 2,
        samples: [
          { frame: 0, tier: 'coarse', visibleRatio: 1, occluded: false },
          { frame: 0, tier: 'fine', visibleRatio: 1, occluded: false }
        ],
        minimumSamples: { coarse: 1, fine: 1 },
        minVisibleRatio: 0.5,
        occludedRatio: 0.25
      }),
    (error: unknown) => (error as { code?: string }).code === 'E_AUTHORING_SUBJECT_SAMPLE'
  )
})
