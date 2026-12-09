import { join } from 'node:path'
import { resolveTheme } from '@framegantry/compiler'
import { loadTheme } from '../pre/g03-theme.ts'
import { manifestKey } from '@framegantry/schema'
import { regionColorStats } from '@framegantry/validator'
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
          limit: 'existing src/components/themes/<id>/theme.json',
          remediation: 'restore the theme package so expected colours can be recomputed independently',
          evidence: 'src/components/themes',
          stage: 'P',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }
    const tokens = resolveTheme(themeRaw, ctx.project.theme.overrides).tokens
    let checked = 0
    let declaredRegions = 0
    // §10.2：不判区的理由要进交付留痕（只记录、不比较）
    const notJudged: string[] = []
    for (const c of ctx.plan.components) {
      const m = ctx.manifestSet.get(manifestKey(c.id, c.version))
      const regions = m?.acceptance.colorDeviation?.sampleRegions ?? []
      for (const r of regions) {
        declaredRegions++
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
          else notJudged.push(r.id + ': ' + r.expect.reason)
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
          // ① 区域必须完全落在合成画面内。越界区域会被像素扫描夹到边缘（可能只剩一个像素），
          //    夹完再判等于把「声明越界」悄悄换成「一个更小的区域」，判据就失去意义。
          const inBounds =
            r.rect.x >= 0 &&
            r.rect.y >= 0 &&
            r.rect.width > 0 &&
            r.rect.height > 0 &&
            r.rect.x + r.rect.width <= ctx.plan.compositionWidth &&
            r.rect.y + r.rect.height <= ctx.plan.compositionHeight
          if (!inBounds) {
            out.push(
              makeVerdict({
                gateId: 'G20',
                ruleId: 'G20/COL-EFFECT-BOUNDS',
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'acceptance.colorDeviation.sampleRegions[' + r.id + '].rect',
                current:
                  r.rect.x +
                  ',' +
                  r.rect.y +
                  ' ' +
                  r.rect.width +
                  'x' +
                  r.rect.height +
                  ' in ' +
                  ctx.plan.compositionWidth +
                  'x' +
                  ctx.plan.compositionHeight,
                limit: 'the region must sit entirely inside the composition',
                remediation: 'shrink or move region ' + r.id + ' so it fits inside the composition',
                evidence: 'manifest.json#/acceptance',
                stage: 'P',
                inputTrust: ['B']
              })
            )
            continue
          }
          // ② 采样帧集合必须非空：空集合没有输入，报「无证据」而不是默认通过。
          if (Array.isArray(r.frames) && r.frames.length === 0) {
            out.push(
              makeVerdict({
                gateId: 'G20',
                ruleId: 'G20/COL-NO-EVIDENCE',
                status: 'needs-evidence',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'acceptance.colorDeviation.sampleRegions[' + r.id + '].frames',
                current: 'empty sample frame set',
                limit: 'at least one sampled frame, or frames="all"',
                remediation: 'list the frames to sample for region ' + r.id + ', or use "all"',
                evidence: 'manifest.json#/acceptance',
                stage: 'P',
                inputTrust: ['D'],
                semantic: 'F2'
              })
            )
            continue
          }
          // ③ 取区域统计（单遍扫描给出）。缺统计 = 没有观测通道：既不判死也不默认通过。
          const key = c.id + '@' + c.version + '#' + r.id
          const agg = ctx.regionStats?.find((x) => x.key === key)
          if (!agg || typeof agg.framesWithContent !== 'number') {
            out.push(
              makeVerdict({
                gateId: 'G20',
                ruleId: 'G20/COL-NO-EVIDENCE',
                status: 'needs-evidence',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'regionStats[' + r.id + ']',
                current: 'no region statistics for this region',
                limit: 'a scan that produced per-region content statistics',
                remediation: 'run the scan pass with region ' + r.id + ' declared so content can be measured',
                evidence: 'out/validate-scan.ndjson',
                stage: 'P',
                inputTrust: ['B'],
                semantic: 'F2'
              })
            )
            continue
          }
          // ④「至少一帧有非黑像素」，不收紧成「每一帧」（淡入/闪白合法），也不用区域平均亮度
          //    （稀疏粒子会被均值判成空）。
          if (agg.framesWithContent <= 0) {
            out.push(
              makeVerdict({
                gateId: 'G20',
                ruleId: 'G20/COL-EFFECT-EMPTY',
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'expect.kind',
                current:
                  'region stays black over ' +
                  agg.framesJudged +
                  ' sampled frames (max pixel luma ' +
                  Math.round(agg.maxPixelLuma ?? 0) +
                  ')',
                limit: 'at least one sampled frame with a pixel above the black-luma threshold',
                remediation: 'fix the effect so it draws inside region ' + r.id + ' within its instance range',
                evidence: 'out/validate-scan.ndjson',
                stage: 'P',
                inputTrust: ['B']
              })
            )
            continue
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
    // §10.4：所有区域都标 notJudged 时 checked=0，判据没有输入。
    // 「什么都没判」不得以「判了 0 个区」的形式通过——那是空判据。组件完全不声明采样区
    // 不走这条（没有声明的期望，就不是 G20 的对象），但声明了却一个都不判必须报出来。
    if (
      declaredRegions > 0 &&
      checked === 0 &&
      !out.some((v) => v.status === 'block' || v.status === 'needs-evidence' || v.status === 'needs-threshold')
    ) {
      out.push(
        makeVerdict({
          gateId: 'G20',
          ruleId: 'G20/COL-NO-JUDGEABLE',
          status: 'block',
          objectKind: 'component',
          objectId: ctx.plan.compositionId,
          field: 'acceptance.colorDeviation.sampleRegions[]',
          current: declaredRegions + ' region(s) declared, 0 judged',
          limit: 'at least one region with a judgeable expect.kind (solid/effect)',
          remediation: 'declare a solid/effect region whose expectation can be judged, or keep fewer notJudged regions',
          evidence: 'manifest.json#/acceptance',
          stage: 'P',
          inputTrust: ['D']
        })
      )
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
          current:
            checked +
            ' regions judged (solid/effect)' +
            (notJudged.length ? '; not judged: ' + notJudged.join('; ') : ''),
          limit: 'all sampled regions within tolerance',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    return out
  }
}
