import { fail } from '../errors.ts'

export type SubjectSampleTier = 'coarse' | 'fine'

export interface SubjectFrameSample {
  frame: number
  tier: SubjectSampleTier
  /** Fraction of the subject silhouette still inside the composition, in [0,1]. */
  visibleRatio: number
  /** Unified occlusion observation for this sampled frame. */
  occluded: boolean
}

export interface SubjectCheckInput {
  subjectId: string
  durationFrames: number
  /** Caller-declared evidence from both sampling tiers; this function does not render or capture frames. */
  samples: readonly SubjectFrameSample[]
  minimumSamples: { coarse: number; fine: number }
  minVisibleRatio: number
  occludedRatio: number
}

export interface SubjectReport {
  format: 'subject-report/v1'
  subjectId: string
  status: 'pass' | 'fail' | 'needs-evidence'
  sampleCount: number
  sampling: {
    coarse: { actual: number; required: number }
    fine: { actual: number; required: number }
  }
  visibility: {
    minimumRatio: number
    outOfFrameFrames: number[]
  }
  occlusion: {
    occludedFrames: number[]
    denominator: number
    ratio: number | null
    maximumRatio: number
  }
  reasons: string[]
}

function ratio(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    fail('E_AUTHORING_SUBJECT_RATIO', path, 'expected a finite ratio in [0,1]')
  }
  return value
}

function requiredCount(value: unknown, path: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) {
    fail('E_AUTHORING_SUBJECT_SAMPLES', path, 'expected a positive integer sample count')
  }
  return value as number
}

/**
 * Report-only composition/visibility check. Observations are supplied by the caller; this function
 * applies no pixels, transforms, or capture behavior. Coarse and fine sample sufficiency is explicit.
 */
export function checkSubject(input: SubjectCheckInput): SubjectReport {
  if (!input || typeof input !== 'object') fail('E_AUTHORING_SUBJECT_INPUT', '/', 'expected a subject evidence object')
  if (typeof input.subjectId !== 'string' || input.subjectId.trim().length === 0) {
    fail('E_AUTHORING_SUBJECT_INPUT', '/subjectId', 'subjectId must be a non-empty string')
  }
  if (!Number.isInteger(input.durationFrames) || input.durationFrames < 1) {
    fail('E_AUTHORING_SUBJECT_INPUT', '/durationFrames', 'durationFrames must be a positive integer')
  }
  if (!Array.isArray(input.samples)) fail('E_AUTHORING_SUBJECT_INPUT', '/samples', 'samples must be an array')
  const minVisibleRatio = ratio(input.minVisibleRatio, '/minVisibleRatio')
  const maximumOccludedRatio = ratio(input.occludedRatio, '/occludedRatio')
  const requiredCoarse = requiredCount(input.minimumSamples?.coarse, '/minimumSamples/coarse')
  const requiredFine = requiredCount(input.minimumSamples?.fine, '/minimumSamples/fine')

  const seenFrames = new Set<number>()
  const samples = input.samples
    .map((raw, index) => {
      const path = '/samples/' + index
      if (!raw || typeof raw !== 'object') fail('E_AUTHORING_SUBJECT_SAMPLE', path, 'sample must be an object')
      const sample = raw as SubjectFrameSample
      if (!Number.isInteger(sample.frame) || sample.frame < 0 || sample.frame >= input.durationFrames) {
        fail('E_AUTHORING_SUBJECT_SAMPLE', path + '/frame', 'frame must be in [0,durationFrames)')
      }
      if (seenFrames.has(sample.frame))
        fail('E_AUTHORING_SUBJECT_SAMPLE', path + '/frame', 'frame is sampled more than once')
      seenFrames.add(sample.frame)
      if (sample.tier !== 'coarse' && sample.tier !== 'fine') {
        fail('E_AUTHORING_SUBJECT_SAMPLE', path + '/tier', 'tier must be coarse or fine')
      }
      const visibleRatio = ratio(sample.visibleRatio, path + '/visibleRatio')
      if (typeof sample.occluded !== 'boolean') {
        fail('E_AUTHORING_SUBJECT_SAMPLE', path + '/occluded', 'occluded must be a boolean observation')
      }
      return { frame: sample.frame, tier: sample.tier, visibleRatio, occluded: sample.occluded }
    })
    .sort((a, b) => a.frame - b.frame)

  const coarseCount = samples.filter((sample) => sample.tier === 'coarse').length
  const fineCount = samples.length - coarseCount
  const outOfFrameFrames = samples
    .filter((sample) => sample.visibleRatio < minVisibleRatio)
    .map((sample) => sample.frame)
  const occludedFrames = samples.filter((sample) => sample.occluded).map((sample) => sample.frame)
  const sampledFrameCount = samples.length
  const observedOccludedRatio = sampledFrameCount === 0 ? null : occludedFrames.length / sampledFrameCount
  const reasons: string[] = []
  if (coarseCount < requiredCoarse) reasons.push('SUBJECT_COARSE_SAMPLE_SHORTFALL')
  if (fineCount < requiredFine) reasons.push('SUBJECT_FINE_SAMPLE_SHORTFALL')
  const hasEnoughEvidence = reasons.length === 0
  if (hasEnoughEvidence && outOfFrameFrames.length > 0) reasons.push('SUBJECT_VISIBILITY_BELOW_MINIMUM')
  if (hasEnoughEvidence && observedOccludedRatio !== null && observedOccludedRatio > maximumOccludedRatio) {
    reasons.push('SUBJECT_OCCLUDED_RATIO_EXCEEDED')
  }

  return {
    format: 'subject-report/v1',
    subjectId: input.subjectId,
    status: !hasEnoughEvidence ? 'needs-evidence' : reasons.length > 0 ? 'fail' : 'pass',
    sampleCount: sampledFrameCount,
    sampling: {
      coarse: { actual: coarseCount, required: requiredCoarse },
      fine: { actual: fineCount, required: requiredFine }
    },
    visibility: { minimumRatio: minVisibleRatio, outOfFrameFrames },
    occlusion: {
      occludedFrames,
      denominator: sampledFrameCount,
      ratio: observedOccludedRatio,
      maximumRatio: maximumOccludedRatio
    },
    reasons
  }
}
