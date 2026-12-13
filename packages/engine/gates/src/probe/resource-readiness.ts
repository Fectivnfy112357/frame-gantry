import { join } from 'node:path'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export const resourceReadinessGate: Gate = {
  id: 'G8',
  stage: 'C',
  title: '资源就绪',
  run(ctx: GateContext) {
    const p = ctx.probe
    if (!p)
      return [
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/READY-NO-PROBE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'probe',
          field: 'probe',
          current: 'absent',
          limit: 'ProbeReport',
          remediation: 'run the probe entry so readiness can be judged',
          evidence: join(ctx.workDir, 'probe.json'),
          stage: 'C',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    const out = []
    if (p.timedOut) {
      return [
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/READY-TIMEOUT',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'probe',
          field: 'probe.timedOut',
          current: 'true',
          limit: 'fonts.ready resolved within readinessTimeoutMs',
          remediation:
            'raise readinessTimeoutMs or reduce asset weight; the probe timed out so nothing can be concluded',
          evidence: join(ctx.workDir, 'probe.json') + '#/timedOut',
          stage: 'C',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }
    // ① 字体：ready 不够，还要每个族的 check + status（SIL-05）
    for (const f of p.fonts.families) {
      if (f.checkOk && f.status === 'loaded') continue
      out.push(
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/FONT-FALLBACK',
          status: 'block',
          objectKind: 'instance',
          objectId: 'font:' + f.family,
          field: 'document.fonts.check("16px ' + f.family + '")',
          current: 'checkOk=' + String(f.checkOk) + ' status=' + f.status,
          limit: 'checkOk=true and status=loaded',
          remediation: 'ship the font file referenced by the theme and await document.fonts.ready in mount()',
          evidence: join(ctx.workDir, 'probe.json') + '#/fonts/families',
          measuredBy: 'chrome@' + p.chromeVersion,
          stage: 'C',
          inputTrust: ['X']
        })
      )
    }
    if (!p.fonts.readyResolved) {
      out.push(
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/READY-FONTS-TIMEOUT',
          status: 'block',
          objectKind: 'project',
          objectId: 'fonts',
          field: 'document.fonts.ready',
          current: 'not resolved',
          limit: 'resolved within readinessTimeoutMs',
          remediation: 'await document.fonts.ready in mount() and reduce blocking font weight',
          evidence: join(ctx.workDir, 'probe.json') + '#/fonts',
          measuredBy: 'chrome@' + p.chromeVersion,
          stage: 'C',
          inputTrust: ['X']
        })
      )
    }
    for (const r of p.readyPromises) {
      if (r.resolved) continue
      out.push(
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/READY-PROMISE',
          status: 'block',
          objectKind: 'instance',
          objectId: r.instancePath,
          field: 'drawContract.awaitReady',
          current: r.error ?? 'unresolved after ' + r.ms + 'ms',
          limit: 'resolved',
          remediation: 'resolve window.__ready after mount completes, or set drawContract.awaitReady=false',
          evidence: join(ctx.workDir, 'probe.json') + '#/readyPromises',
          stage: 'C',
          inputTrust: ['X']
        })
      )
    }
    for (const img of p.images) {
      if (img.naturalWidth > 0) continue
      out.push(
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/READY-IMAGE',
          status: 'block',
          objectKind: 'asset',
          objectId: img.src,
          field: 'img.naturalWidth',
          current: '0',
          limit: '> 0',
          remediation: 'fix the image path or remove the element',
          evidence: join(ctx.workDir, 'probe.json') + '#/images',
          stage: 'C',
          inputTrust: ['X']
        })
      )
    }
    if (out.length === 0 && p.pendingRequests.length > 0) {
      out.push(
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/READY-RESOURCE-PENDING',
          status: 'warn',
          objectKind: 'project',
          objectId: 'resources',
          current: p.pendingRequests.length + ' pending',
          limit: '0 pending after readiness',
          evidence: join(ctx.workDir, 'probe.json') + '#/pendingRequests',
          stage: 'C',
          inputTrust: ['X']
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G8',
          ruleId: 'G8/READY-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: 'resources',
          current: p.fonts.families.length + ' families loaded',
          limit: 'all readiness signals settled',
          measuredBy: 'chrome@' + p.chromeVersion,
          stage: 'C',
          inputTrust: ['X']
        })
      )
    return out
  }
}
