import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isExternalRequest, mergeRequestSources, normalizeRequestPath } from '@framegantry/runtime'
import type { RequestRecord } from '@framegantry/schema'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

const HOST_WHITELIST = ['index.html', 'favicon.ico', '', 'vendor/gsap.min.js']

function declaredPaths(ctx: GateContext): Set<string> {
  const out = new Set<string>()
  for (const [, m] of ctx.manifestSet ?? new Map()) {
    for (const a of m.assets) out.add(normalizeRequestPath(a.path))
  }
  for (const r of ctx.artifact?.injectedResources ?? []) out.add(normalizeRequestPath(r.url))
  return out
}

/**
 * G24：运行期请求白名单（§4.3）。
 *
 * ⚠ 待裁决（reviewer P1#5，2026-12-08）：hyperframes 0.10.17 不落服务器访问日志，
 *   因此真实渲染时本门恒为 needs-evidence，进而 G31(5) 恒 block、full 恒 exit 10。
 *   这是 fail-closed 的刻意选择：拿不到访问日志就无法排除未声明请求，写成 pass 等于
 *   把「没观测到」当「没发生」。不得为了让流水线变绿把 needs-evidence 降级成 pass/warn。
 *   出路只有两条，需用户裁决：
 *     (a) §4.2 把 G24 默认裁决改成 warn（与 §2.5「观测缺失 => needs-evidence」冲突，要一起改）；
 *     (b) SDK 自己起本地 server 并落访问日志（新增能力，Phase C/E）。
 *   Phase C 实现的是「有了日志之后的判据」与严格模式；(b) 未做，死锁维持原状。
 */
export const g24: Gate = {
  id: 'G24',
  stage: 'P',
  title: '运行期请求白名单',
  run(ctx: GateContext) {
    const stage = ctx.frameStage
    const source = ctx.requests
    if (!stage && !source)
      return [
        makeVerdict({
          gateId: 'G24',
          ruleId: 'G24/REQ-NO-STAGE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'requests',
          field: 'frameStage',
          current: 'absent',
          limit: 'server access log',
          remediation: 'run the render entry so requests can be observed',
          evidence: 'out/access.log',
          stage: 'P',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]

    const available = source ? source.available : Boolean(stage?.requestsAvailable)
    const server = source ? source.server : (stage?.requests ?? null)
    const page = source?.page ?? null
    if (!available || server === null) {
      return [
        makeVerdict({
          gateId: 'G24',
          ruleId: 'G24/REQ-LOG-UNAVAILABLE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'requests',
          field: 'requests[]',
          current: 'server access log unreadable',
          limit: 'parseable access log',
          remediation:
            'capture the access log; pending decision: (a) downgrade G24 to warn or (b) ship an SDK-owned server -- never treat this as pass',
          evidence: 'out/access.log',
          stage: 'P',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }

    const out = []
    const merged = mergeRequestSources(server, page)
    if (merged.diverged) {
      out.push(
        makeVerdict({
          gateId: 'G24',
          ruleId: 'G24/REQ-SOURCE-DIVERGE',
          status: 'warn',
          objectKind: 'env',
          objectId: 'requests',
          field: 'requests[]',
          current:
            'server-only: ' +
            (merged.onlyServer.join('|') || '-') +
            ' / page-only: ' +
            (merged.onlyPage.join('|') || '-'),
          limit: 'both sources observe the same set',
          remediation:
            'keep the server log as the authority and investigate why the page observer missed or added requests',
          evidence: 'out/access.log',
          stage: 'P',
          inputTrust: ['X'],
          semantic: 'F4'
        })
      )
    }

    const declared = declaredPaths(ctx)
    const strict = ctx.overrides.strictIsolation === true
    const allowed = (r: RequestRecord): boolean => {
      const p = normalizeRequestPath(r.path)
      if (HOST_WHITELIST.includes(p)) return true
      if (p.startsWith('components/shared/')) return true
      if (declared.has(p)) return true
      if (p.startsWith('assets/') && existsSync(join(ctx.workDir, p))) return true
      return false
    }

    const records = merged.records
    for (const r of records) {
      if (normalizeRequestPath(r.path).endsWith('favicon.ico')) continue
      if (isExternalRequest(r)) {
        out.push(
          makeVerdict({
            gateId: 'G24',
            ruleId: 'G24/REQ-EXTERNAL',
            status: 'block',
            objectKind: 'env',
            objectId: 'requests',
            field: 'requests[]',
            current: r.method + ' ' + r.path + ' x' + r.count,
            limit: 'only 127.0.0.1 / localhost / file://',
            remediation: 'remove the external fetch or vendor the resource into assets[] and declare it',
            evidence: 'out/access.log',
            stage: 'P',
            inputTrust: ['X']
          })
        )
        continue
      }
      if (allowed(r)) continue
      out.push(
        makeVerdict({
          gateId: 'G24',
          ruleId: 'G24/REQ-UNDECLARED',
          status: strict ? 'block' : 'warn',
          objectKind: 'env',
          objectId: 'requests',
          field: 'requests[]',
          current: r.method + ' ' + r.path + ' x' + r.count,
          limit: 'declared asset set + components/shared/ + host whitelist',
          remediation: 'declare ' + r.path + ' in the component assets[] or remove the runtime fetch',
          evidence: 'out/access.log',
          stage: 'P',
          inputTrust: ['X'],
          semantic: strict ? 'F1' : 'F4'
        })
      )
    }

    // 只有「零发现」才给 pass：有 warn 时再补一条 pass 会让同一结果自相矛盾（P3-1）。
    if (out.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G24',
          ruleId: 'G24/REQ-OK',
          status: 'pass',
          objectKind: 'env',
          objectId: 'requests',
          field: 'requests[]',
          current: records.length + ' request(s), all declared, 0 external',
          limit: 'declared assets only',
          evidence: 'out/access.log',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    return out
  }
}
