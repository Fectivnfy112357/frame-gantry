import { join } from 'node:path'
import { resolveTheme } from '@render-sdk/compiler'
import { loadTheme } from '../pre/g03-theme.ts'
import { manifestKey } from '@render-sdk/schema'
import { regionColorStats } from '@render-sdk/validator'
import { makeVerdict } from '../index.ts'
import { colorDecision } from '../thresholds-policy.ts'
import type { Gate, GateContext } from '../index.ts'

export function tokenToRgb(tokens: Record<string, string>, token: string): { r: number; g: number; b: number } | null {
  const v = tokens[token]
  if (!v) return null
  const hex = v.match(/^#([0-9a-fA-F]{6})$/)
  if (hex) {
    const n = hex[1] as string
    return {
      r: Number.parseInt(n.slice(0, 2), 16),
      g: Number.parseInt(n.slice(2, 4), 16),
      b: Number.parseInt(n.slice(4, 6), 16)
    }
  }
  const short = v.match(/^#([0-9a-fA-F]{3})$/)
  if (short) {
    const s = short[1] as string
    return {
      r: Number.parseInt(s[0]! + s[0]!, 16),
      g: Number.parseInt(s[1]! + s[1]!, 16),
      b: Number.parseInt(s[2]! + s[2]!, 16)
    }
  }
  const rgb = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) }
  return null
}

/**
 * G20：主题色。实现范围（§4.3 v0.2 统一口径）：solid / effect / notJudged 已实现；
 * ramp / palette 判据已定但未实现 → needs-threshold（不得 pass）。
 */
export const g20: Gate = {
  id: 'G20',
  stage: 'P',
  title: '主题色',
  run(ctx: GateContext) {
    const out = []
    // §4.3 G20：期望色由主题包 + overrides 独立重算，不读 artifact.themeResolved
    const themeRaw = loadTheme(ctx.root, ctx.project.theme.base)
    if (!themeRaw) {
      return [
        makeVerdict({
          gateId: 'G20',
          ruleId: 'G20/COL-THEME-UNAVAILABLE',
          status: 'needs-evidence',
          objectKind: 'project',
          objectId: ctx.project.id,
          field: 'theme.base',
          current: String(ctx.project.theme.base),
          limit: 'existing themes/<id>/theme.json',
          remediation: 'restore the theme package so expected colours can be recomputed independently',
          evidence: 'themes',
          stage: 'P',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }
    const tokens = resolveTheme(themeRaw, ctx.project.theme.overrides).tokens
    let checked = 0
    for (const c of ctx.plan.components) {
      const m = ctx.manifestSet.get(manifestKey(c.id, c.version))
      const regions = m?.acceptance.colorDeviation?.sampleRegions ?? []
      for (const r of regions) {
        if (!r.expect) {
          out.push(
            makeVerdict({
              gateId: 'G20',
              ruleId: 'G20/COL-NOTJUDGED-MISSING',
              status: 'block',
              objectKind: 'component',
              objectId: c.id + '@' + c.version,
              field: 'acceptance.colorDeviation.sampleRegions.expect',
              current: 'absent',
              limit: 'solid|ramp|palette|effect|notJudged',
              remediation: 'declare expect for region ' + r.id + ' or mark it notJudged with a reason',
              evidence: 'manifest.json#/acceptance',
              stage: 'P',
              inputTrust: ['D']
            })
          )
          continue
        }
        if (r.expect.kind === 'notJudged') {
          if (!r.expect.reason)
            out.push(
              makeVerdict({
                gateId: 'G20',
                ruleId: 'G20/COL-NOTJUDGED-MISSING',
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'expect.reason',
                current: 'absent',
                limit: 'non-empty reason',
                remediation: 'write why region ' + r.id + ' cannot be judged',
                evidence: 'manifest.json#/acceptance',
                stage: 'P',
                inputTrust: ['D']
              })
            )
          continue
        }
        const decision = colorDecision(r.expect.kind, ctx.project.thresholds)
        if (decision.status === 'needs-threshold') {
          out.push(
            makeVerdict({
              gateId: 'G20',
              ruleId: 'G20/COL-KIND-UNSUPPORTED',
              status: 'needs-threshold',
              objectKind: 'component',
              objectId: c.id + '@' + c.version,
              field: 'expect.kind',
              current: r.expect.kind,
              limit: 'solid (D3 未裁：其它 kind 无正式阈值)',
              remediation:
                'provide the color threshold for ' + r.expect.kind + ' or switch the region to solid/notJudged',
              evidence: 'gates-spec:2.6/colorMaxDelta',
              stage: 'P',
              inputTrust: ['D'],
              semantic: 'F2'
            })
          )
          continue
        }
        if (r.expect.kind === 'effect') {
          const frames = ctx.frameStats?.filter((s) => s.frame >= c.startFrame && s.frame < c.endFrame) ?? []
          const anyContent = frames.some((f) => f.meanLuma >= 1)
          if (!anyContent) {
            out.push(
              makeVerdict({
                gateId: 'G20',
                ruleId: 'G20/COL-EFFECT-EMPTY',
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'expect.kind',
                current: 'all sampled frames are black',
                limit: 'effect region must contain content',
                remediation: 'fix the effect so it draws inside its instance range',
                evidence: 'out/validate-scan.ndjson',
                stage: 'P',
                inputTrust: ['B']
              })
            )
          }
          checked++
          continue
        }
        if (r.expect.kind !== 'solid') continue
        const rgb = tokenToRgb(tokens, r.expect.token)
        if (!rgb) {
          out.push(
            makeVerdict({
              gateId: 'G20',
              ruleId: 'G20/COL-TOKEN',
              status: 'block',
              objectKind: 'component',
              objectId: c.id + '@' + c.version,
              field: 'expect.token',
              current: r.expect.token,
              limit: 'a resolved token with a parseable colour',
              remediation: 'point expect.token at a token whose value is #rrggbb or rgb()',
              evidence: 'manifest.json#/acceptance',
              stage: 'P',
              inputTrust: ['B']
            })
          )
          continue
        }
        const maxDelta = Number(decision.value)
        const frames = (ctx.frameStats ?? []).filter((s) => s.frame >= c.startFrame && s.frame < c.endFrame)
        // 优先用单遍扫描给出的区域统计（同一帧不再解两次）；没有时退化到逐帧读 PNG
        let worst: { frame: number; ratio: number; meanDelta: number } | null = null
        const key = c.id + '@' + c.version + '#' + r.id
        const agg = ctx.regionStats?.find((x) => x.key === key)
        if (agg) {
          worst = { frame: agg.worstFrame, ratio: agg.worstRatio, meanDelta: agg.worstMeanDelta }
        } else {
          for (const f of frames) {
            const path = join(ctx.workDir, 'frames', 'frame_' + String(f.frame + 1).padStart(6, '0') + '.png')
            try {
              const st = regionColorStats(path, r.rect, rgb, maxDelta)
              if (!worst || st.ratio > worst.ratio) worst = { frame: f.frame, ratio: st.ratio, meanDelta: st.meanDelta }
            } catch {
              /* 帧不可读：由 G14 报 */
            }
          }
        }
        checked++
        if (worst && worst.ratio > 0.05) {
          out.push(
            makeVerdict({
              gateId: 'G20',
              ruleId: 'G20/COL-SOLID',
              status: 'block',
              objectKind: 'component',
              objectId: c.id + '@' + c.version,
              field: 'acceptance.colorDeviation.sampleRegions[' + r.id + '].expect',
              current:
                'worst frame ' +
                worst.frame +
                ': ' +
                Math.round(worst.ratio * 100) +
                '% of pixels beyond maxDelta ' +
                maxDelta,
              limit: '<= 5% of pixels beyond maxDelta ' + maxDelta,
              remediation:
                "use the semantic token '" +
                r.expect.token +
                "' through ctx.style instead of a literal background colour",
              evidence: 'out/frames/frame_' + String(worst.frame + 1).padStart(6, '0') + '.png region ' + r.id,
              stage: 'P',
              inputTrust: ['B']
            })
          )
        }
      }
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G20',
          ruleId: 'G20/COL-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'sampleRegions',
          current: checked + ' regions judged (solid/effect)',
          limit: 'all sampled regions within tolerance',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    return out
  }
}
