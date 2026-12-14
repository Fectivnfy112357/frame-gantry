import { makeVerdict } from '../index.ts'
import { recomputeAttribution } from '../pre/component-integrity.ts'
import type { Gate, GateContext } from '../index.ts'

const PICTURE_RULE = /^VAL-(BLK|DFR|CUT|COL|REP)/

/**
 * 问题归因 归因：不只看「填了没有」，还要看「填得对不对」。
 *  (1) 每条 fail/error 必须有 objectRef；画面类（BLK/DFR/CUT/COL/REP）必须有 frameRange
 *  (2) objectRef 必须能落到重算归因表：组件 id 在该帧区间内确实活跃
 *  (3) plan.frameAttribution 必须与从 plan.components 重算的表逐段相符（长度 + 每段 start/end + active 集合）
 *      —— 重叠或矛盾都归 ATTR-OVERLAP（文档 ④ 的同一个 ruleId，用 field 区分）
 *  (4) 报告 status==='error'（校验器/工具异常）按工具异常阻断，不当作内容不合格
 */
export const failureAttributionGate: Gate = {
  id: 'G23',
  stage: 'P',
  title: '归因',
  run(ctx: GateContext) {
    const report = ctx.report
    if (!report)
      return [
        makeVerdict({
          gateId: 'G23',
          ruleId: 'G23/ATTR-NO-REPORT',
          status: 'needs-evidence',
          objectKind: 'gate',
          objectId: 'G23',
          field: 'report',
          current: 'absent',
          limit: 'ValidationReport',
          remediation: 'run the validator stage so attribution can be judged',
          evidence: 'out/validation-report.json',
          stage: 'P',
          inputTrust: ['S'],
          semantic: 'F2'
        })
      ]

    const out = []
    if (report.status === 'error') {
      out.push(
        makeVerdict({
          gateId: 'G23',
          ruleId: 'G23/ATTR-SELF-ERROR',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'report.status',
          current: 'error (tool exception, not a content failure)',
          limit: 'pass/fail/incomplete',
          remediation: 'fix the validator tool error; the report cannot attribute anything until it runs cleanly',
          evidence: 'out/validation-report.json#/status',
          stage: 'P',
          inputTrust: ['S']
        })
      )
    }

    const recomputed = recomputeAttribution(ctx.plan)
    const planned = ctx.plan.frameAttribution.ranges

    // (3) 逐段深比
    const overlap = planned.some((r, i) => i > 0 && (planned[i - 1] as { end: number }).end > r.start)
    if (overlap) {
      out.push(
        makeVerdict({
          gateId: 'G23',
          ruleId: 'G23/ATTR-OVERLAP',
          status: 'block',
          objectKind: 'frame-range',
          objectId: 'attribution',
          field: 'plan.frameAttribution.ranges',
          current: 'overlapping ranges',
          limit: 'contiguous, non-overlapping ranges',
          remediation: 'recompute the attribution table from plan.components and re-render',
          evidence: 'plan.json#/frameAttribution',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    }
    const keyOf = (a: Array<{ id: string; version: string; depth: number }>) =>
      a
        .map((x) => x.id + '@' + x.version + '#' + x.depth)
        .sort()
        .join('|')
    if (planned.length !== recomputed.ranges.length) {
      out.push(
        makeVerdict({
          gateId: 'G23',
          ruleId: 'G23/ATTR-OVERLAP',
          status: 'block',
          objectKind: 'frame-range',
          objectId: 'attribution',
          field: 'plan.frameAttribution.ranges',
          current: planned.length + ' ranges',
          limit: recomputed.ranges.length + ' ranges (recomputed)',
          remediation: 'replace the attribution table with the one recomputed from plan.components',
          evidence: 'plan.json#/frameAttribution',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    } else {
      for (const [i, p] of planned.entries()) {
        const r = recomputed.ranges[i]!
        if (p.start !== r.start || p.end !== r.end) {
          out.push(
            makeVerdict({
              gateId: 'G23',
              ruleId: 'G23/ATTR-OVERLAP',
              status: 'block',
              objectKind: 'frame-range',
              objectId: 'frames ' + p.start + '-' + p.end,
              field: 'plan.frameAttribution.ranges[' + i + ']',
              current: p.start + '-' + p.end,
              limit: r.start + '-' + r.end + ' (recomputed)',
              remediation: 'recompute the attribution table from plan.components; the declared boundaries do not match',
              evidence: 'plan.json#/frameAttribution',
              stage: 'P',
              inputTrust: ['B']
            })
          )
        } else if (keyOf(p.active) !== keyOf(r.active)) {
          out.push(
            makeVerdict({
              gateId: 'G23',
              ruleId: 'G23/ATTR-OVERLAP',
              status: 'block',
              objectKind: 'frame-range',
              objectId: 'frames ' + p.start + '-' + p.end,
              field: 'plan.frameAttribution.ranges[' + i + '].active',
              current: keyOf(p.active) || '<none>',
              limit: keyOf(r.active) || '<none>',
              remediation: 'recompute the active component sets; the declared set contradicts the recomputation',
              evidence: 'plan.json#/frameAttribution',
              stage: 'P',
              inputTrust: ['B']
            })
          )
        }
      }
    }

    // (1)(2) 每条失败的对象与帧区间必须落在重算表里
    const knownIds = new Set(ctx.plan.components.flatMap((c) => [c.id + '@' + c.version, c.instancePath]))
    for (const r of report.rules) {
      if (r.status !== 'fail' && r.status !== 'error') continue
      if (!r.objectRef) {
        out.push(
          makeVerdict({
            gateId: 'G23',
            ruleId: 'G23/ATTR-MISSING',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'report.rules[].objectRef',
            current: r.ruleId + ' has no objectRef',
            limit: 'component/instance/frame-range ref',
            remediation: 'make ' + r.ruleId + ' carry the offending object id and frame range',
            evidence: 'out/validation-report.json#/rules',
            stage: 'P',
            inputTrust: ['S']
          })
        )
        continue
      }
      if (PICTURE_RULE.test(r.ruleId) && !r.objectRef.frameRange) {
        out.push(
          makeVerdict({
            gateId: 'G23',
            ruleId: 'G23/ATTR-MISSING',
            status: 'block',
            objectKind: r.objectRef.kind,
            objectId: r.objectRef.id,
            field: 'report.rules[].objectRef.frameRange',
            current: r.ruleId + ' without frameRange',
            limit: 'frameRange required for picture failures',
            remediation: 'emit the frame range that failed for ' + r.ruleId,
            evidence: 'out/validation-report.json#/rules',
            stage: 'P',
            inputTrust: ['S']
          })
        )
        continue
      }
      if (r.objectRef.kind !== 'component') continue
      if (!knownIds.has(r.objectRef.id)) {
        out.push(
          makeVerdict({
            gateId: 'G23',
            ruleId: 'G23/ATTR-OVERLAP',
            status: 'block',
            objectKind: 'component',
            objectId: r.objectRef.id,
            field: 'report.rules[].objectRef.id',
            current: r.objectRef.id,
            limit: 'one of ' + [...knownIds].join(','),
            remediation: 'attribute ' + r.ruleId + ' to a component that exists in the plan',
            evidence: 'out/validation-report.json#/rules',
            stage: 'P',
            inputTrust: ['S', 'B']
          })
        )
        continue
      }
      const fr = r.objectRef.frameRange
      if (fr) {
        const bad =
          fr.start < 0 ||
          fr.end > ctx.plan.durationFrames ||
          fr.start >= fr.end ||
          !Number.isInteger(fr.start) ||
          !Number.isInteger(fr.end) ||
          !ctx.plan.components.some(
            (c) =>
              (r.objectRef!.id === c.instancePath || r.objectRef!.id === c.id + '@' + c.version) &&
              c.startFrame <= fr.start &&
              c.endFrame >= fr.end
          )
        if (bad) {
          out.push(
            makeVerdict({
              gateId: 'G23',
              ruleId: 'G23/ATTR-OVERLAP',
              status: 'block',
              objectKind: 'frame-range',
              objectId: 'frames ' + fr.start + '-' + fr.end,
              field: 'report.rules[].objectRef.frameRange',
              current: fr.start + '-' + fr.end + ' for ' + r.objectRef.id,
              limit: 'range where that component is active per the recomputed table',
              remediation: 'attribute ' + r.ruleId + ' to the frame range where the component is actually active',
              evidence: 'out/validation-report.json#/rules',
              stage: 'P',
              inputTrust: ['S', 'B']
            })
          )
        }
      }
    }

    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G23',
          ruleId: 'G23/ATTR-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'report.rules[]',
          current: 'every failure resolves to an active component and a matching frame range',
          limit: 'attribution consistent with the recomputed table',
          stage: 'P',
          inputTrust: ['S', 'B']
        })
      )
    return out
  }
}
