import type { ValidateInput } from '../index.ts'
import type { RuleResult } from '@framegantry/schema'
import { manifestKey } from '@framegantry/schema'
import { rule } from './shared.ts'
import type { RuleInput } from './shared.ts'
import { regionSampleKey, sampleFrames, type RegionResult } from '../scan.ts'

/**
 * VAL-COL-001：solid 采样区逐帧判定的最差帧越界。
 * effect 按采样帧的内容覆盖判定。ramp / palette 的项目阈值缺失→ 'incomplete'，绝不记 pass。
 */
export function ruleCol(
  i: RuleInput & Pick<ValidateInput, 'projectColors'> & { regions: RegionResult[] }
): RuleResult[] {
  const out: RuleResult[] = []
  const regionByKey = new Map(i.regions.map((r) => [r.key, r]))
  for (const c of i.plan.components) {
    const m = i.manifests.get(manifestKey(c.id, c.version))
    for (const r of m?.acceptance.colorDeviation?.sampleRegions ?? []) {
      const expect = r.expect
      const key = c.id + '@' + c.version + '#' + r.id
      const stats = regionByKey.get(regionSampleKey(c.instancePath, r.id))
      const count = sampleFrames(c.startFrame, c.endFrame, r.frames).length
      const sampled = count > 0 && stats?.framesJudged === count ? stats : undefined
      if (!expect) {
        out.push(
          rule(
            'VAL-COL-004',
            'fail',
            'region ' + r.id + ' has no expect',
            { kind: 'component', id: c.instancePath },
            'absent',
            'solid|ramp|palette|effect|notJudged'
          )
        )
        continue
      }
      if (expect.kind === 'notJudged') continue
      //效果区按区域内「存在非黑像素」判，至少一帧即可（淡入/闪白合法）。
      if (expect.kind === 'effect') {
        if (Array.isArray(r.frames) && r.frames.length === 0) {
          out.push(
            rule('VAL-COL-005', 'incomplete', 'region ' + r.id + ' declares an empty sample frame set', {
              kind: 'component',
              id: c.instancePath
            })
          )
          continue
        }
        const aggEffect = sampled
        if (!aggEffect || typeof aggEffect.framesWithContent !== 'number') {
          out.push(
            rule('VAL-COL-002', 'incomplete', 'region ' + r.id + ' was not scanned', {
              kind: 'component',
              id: c.instancePath
            })
          )
          continue
        }
        if (aggEffect.framesWithContent > 0) {
          out.push(
            rule(
              'VAL-COL-005',
              'pass',
              'effect region ' +
                r.id +
                ' has content on ' +
                aggEffect.framesWithContent +
                ' of ' +
                aggEffect.framesJudged +
                ' frames'
            )
          )
        } else {
          out.push(
            rule(
              'VAL-COL-005',
              'fail',
              'effect region ' + r.id + ' stayed black over ' + aggEffect.framesJudged + ' frames',
              {
                kind: 'component',
                id: c.instancePath,
                frameRange: { start: aggEffect.worstFrame, end: aggEffect.worstFrame + 1 }
              },
              aggEffect.maxPixelLuma,
              '> blackLumaThreshold'
            )
          )
        }
        continue
      }
      const result = i.projectColors?.get(regionSampleKey(c.instancePath, r.id))
      if (result) {
        out.push(
          rule(
            'VAL-COL-001',
            result.status === 'block' ? 'fail' : result.status === 'pass' ? 'pass' : 'incomplete',
            key + ' ' + result.detail,
            {
              kind: 'component',
              id: c.instancePath,
              frameRange:
                result.frame === undefined
                  ? { start: c.startFrame, end: c.endFrame }
                  : { start: result.frame, end: result.frame + 1 }
            }
          )
        )
        continue
      }
      if (expect.kind !== 'solid') {
        out.push(
          rule(
            'VAL-COL-002',
            'incomplete',
            'region ' + r.id + ' uses expect.kind=' + expect.kind + ' without project tolerance',
            { kind: 'component', id: c.instancePath },
            expect.kind,
            'implemented judgement'
          )
        )
        continue
      }
      const agg = sampled
      if (!agg) {
        out.push(
          rule('VAL-COL-002', 'incomplete', 'region ' + r.id + ' was not scanned', {
            kind: 'component',
            id: c.instancePath
          })
        )
        continue
      }
      if (agg.worstRatio > 0.05) {
        out.push(
          rule(
            'VAL-COL-001',
            'fail',
            'worst frame ' + agg.worstFrame + ': ' + Math.round(agg.worstRatio * 100) + '% of pixels beyond maxDelta',
            {
              kind: 'component',
              id: c.instancePath,
              frameRange: { start: agg.worstFrame, end: agg.worstFrame + 1 }
            },
            agg.worstRatio,
            0.05
          )
        )
      } else {
        out.push(
          rule('VAL-COL-001', 'pass', 'region ' + r.id + ' within tolerance on all ' + agg.framesJudged + ' frames')
        )
      }
    }
  }
  if (out.length === 0) out.push(rule('VAL-COL-001', 'pass', 'no judged region'))
  return out
}
