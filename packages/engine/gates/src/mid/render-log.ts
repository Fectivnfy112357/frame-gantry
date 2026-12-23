import { existsSync, realpathSync, readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { sha256Hex } from '@framegantry/schema'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'
import { DENY_LOG_PATTERNS, validArchive, parseRenderMetaText } from '@framegantry/runtime'

export const renderLogGate: Gate = {
  id: 'G12',
  stage: 'M',
  title: '退出与日志',
  run(ctx: GateContext) {
    const stage = ctx.frameStage
    if (!stage)
      return [
        makeVerdict({
          gateId: 'G12',
          ruleId: 'G12/EXIT-NO-STAGE',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frameStage',
          current: 'absent',
          limit: 'render result',
          remediation: 'run the render entry so exit status can be judged',
          evidence: 'doc/quality/capture.md',
          stage: 'M',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    const out = fontFailure(ctx)
    if (stage.exitCode !== 0 || stage.signal !== null) {
      out.push(
        makeVerdict({
          gateId: 'G12',
          ruleId: 'G12/EXIT-NONZERO',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'exitCode',
          current: 'exit=' + String(stage.exitCode) + ' signal=' + String(stage.signal),
          limit: 'exit 0 with no signal',
          remediation: 'fix the host failure recorded in the render log, then re-render',
          evidence: stage.renderLog.path,
          measuredBy: 'hyperframes@0.10.17',
          stage: 'M',
          inputTrust: ['X']
        })
      )
    }

    const meta = ctx.renderMeta ?? stage.metaEvents ?? []
    // 宿主哈希取自身编译结果的前 16 位。入口文件使用 SDK 的完整摘要，二者不能直接比较。
    if (ctx.artifact && meta.length) {
      const entry = ctx.artifact.entry
      const sourceOk = existsSync(entry) && sha256Hex(readFileSync(entry)) === ctx.artifact.hostHtmlDigest
      const bin = join(ctx.toolchainRoot ?? ctx.root, 'node_modules/hyperframes/bin/hyperframes.mjs')
      const debugRoot = process.env.PRODUCER_RENDERS_DIR
        ? resolve(process.env.PRODUCER_RENDERS_DIR, '..')
        : existsSync(bin)
          ? resolve(dirname(realpathSync(bin)), '../..')
          : null
      // 只允许在独立分段的日志边界更换任务。不能按日志中自报的任意 ID 放宽校验。
      const counts = stage.segmentEventCounts ?? [meta.length]
      const validBoundaries =
        counts.every((n) => Number.isSafeInteger(n) && n >= 0) && counts.reduce((a, b) => a + b, 0) === meta.length
      const jobs = new Set<string>()
      let offset = 0
      for (const [index, count] of (validBoundaries ? counts : [meta.length]).entries()) {
        const events = meta.slice(offset, offset + count)
        const observed = events.filter((e) => e.compositionHash)
        offset += count
        const job = observed[0]?.renderJobId
        const compiled =
          debugRoot && job && /^[a-zA-Z0-9-]+$/.test(job) ? join(debugRoot, '.debug', job, 'compiled/index.html') : null
        const archive = stage.archives?.[index]
        const archived =
          archive &&
          validArchive(archive, ctx.artifact.hostHtmlDigest, job) &&
          JSON.stringify(parseRenderMetaText(readFileSync(archive.trace.path, 'utf8'))) === JSON.stringify(events)
        const actual = compiled && existsSync(compiled) ? sha256Hex(readFileSync(compiled)) : null
        const hash = (actual ?? (archived ? archive.compiled.sha256 : null))?.slice(0, 16) ?? null
        const mismatch =
          (!stage.archives && stage.renderLog.text?.includes('[Browser] __renderSdk:session ')) ||
          (!!stage.archives &&
            (!archived ||
              stage.archives.length !== counts.length ||
              (actual !== null && actual !== archive.compiled.sha256))) ||
          !sourceOk ||
          !validBoundaries ||
          (job !== undefined && jobs.has(job)) ||
          observed.some((e) => e.renderJobId !== job || (hash !== null && e.compositionHash !== hash))
        if (job) jobs.add(job)
        if (mismatch || hash === null)
          out.push(
            makeVerdict({
              gateId: 'G12',
              ruleId: mismatch ? 'G12/META-COMPOSITION-MISMATCH' : 'G12/META-MISSING',
              status: mismatch ? 'block' : 'needs-evidence',
              objectKind: 'env',
              objectId: job ?? 'meta',
              field: 'compositionHash',
              current: observed.map((e) => e.compositionHash).join(','),
              limit: hash ?? 'compiled HTML',
              evidence: sourceOk ? (compiled ?? entry) : entry,
              remediation: 'retain debug output and verify the composition files',
              stage: 'M',
              inputTrust: ['B']
            })
          )
      }
    }
    const argv = ctx.argv ?? []
    const hasDebug = argv.includes('--debug')
    if (meta.length === 0) {
      if (!hasDebug) {
        out.push(
          makeVerdict({
            gateId: 'G12',
            ruleId: 'G12/META-CHANNEL-OFF',
            status: 'block',
            objectKind: 'env',
            objectId: 'meta',
            field: 'argv',
            current: 'no --debug',
            limit: '--debug present (structured observation channel)',
            remediation: 'add --debug to REQUIRED_FLAGS; without it there is no structured observation',
            evidence: 'packages/engine/runtime/src/argv.ts',
            stage: 'M',
            inputTrust: ['B']
          })
        )
      } else {
        out.push(
          makeVerdict({
            gateId: 'G12',
            ruleId: 'G12/META-MISSING',
            status: 'needs-evidence',
            objectKind: 'env',
            objectId: 'meta',
            field: 'renderMeta',
            current: '0 events',
            limit: 'at least one [Render:trace] event',
            remediation: 'keep the render log so the structured trace can be re-read',
            evidence: stage.renderLog.path,
            stage: 'M',
            inputTrust: ['X'],
            semantic: 'F2'
          })
        )
      }
    } else {
      const errEvent = meta.find((e) => e.status === 'error')
      if (errEvent) {
        out.push(
          makeVerdict({
            gateId: 'G12',
            ruleId: 'G12/META-ERROR',
            status: 'block',
            objectKind: 'media',
            objectId: 'frames',
            field: 'renderMeta.status',
            current: 'error at phase ' + String(errEvent.phase),
            limit: 'no error event',
            remediation: 'fix the failing phase reported by the host trace, then re-render',
            evidence: stage.renderLog.path,
            measuredBy: 'hyperframes@0.10.17',
            stage: 'M',
            inputTrust: ['X']
          })
        )
      }
      const completed = meta.some(
        (e) => e.status === 'end' || (e.status === 'checkpoint' && /complete|validated/i.test(String(e.message ?? '')))
      )
      if (!completed) {
        out.push(
          makeVerdict({
            gateId: 'G12',
            ruleId: 'G12/META-INCOMPLETE',
            status: 'needs-evidence',
            objectKind: 'env',
            objectId: 'meta',
            field: 'renderMeta',
            current: meta.length + ' events, no completion event',
            limit: 'trace stream must reach a completion event',
            remediation: 'keep the full --debug trace; a truncated stream cannot prove the render finished',
            evidence: stage.renderLog.path,
            stage: 'M',
            inputTrust: ['X'],
            semantic: 'F2'
          })
        )
      }
      const last = meta[meta.length - 1]
      if (last && last.phase === 'browser_probe' && last.status !== 'end') {
        out.push(
          makeVerdict({
            gateId: 'G12',
            ruleId: 'G12/META-STUCK-PROBE',
            status: 'block',
            objectKind: 'env',
            objectId: 'chrome',
            field: 'renderMeta.phase',
            current: 'stuck at browser_probe',
            limit: 'phase must leave browser_probe',
            remediation: 'fix the browser probe failure (see the render log) before re-rendering',
            evidence: stage.renderLog.path,
            stage: 'M',
            inputTrust: ['X']
          })
        )
      }
    }

    for (const hit of ctx.frameStage?.renderLog.patterns ?? []) {
      if (hit.exempted) continue
      if (!(DENY_LOG_PATTERNS as ReadonlyArray<string>).includes(hit.pattern)) continue
      const ruleMap: Record<string, string> = {
        sub_timeline_readiness_timeout: 'G12/LOG-READINESS-TIMEOUT',
        'No composition found': 'G12/LOG-NO-COMPOSITION',
        'falling back to screenshot': 'G12/CAPTURE-FALLBACK',
        'Failed to load': 'G12/LOG-FAILED-TO-LOAD'
      }
      out.push(
        makeVerdict({
          gateId: 'G12',
          ruleId: ruleMap[hit.pattern] ?? 'G12/LOG-PATTERN',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'renderLog',
          current: hit.pattern + ' (line ' + hit.line + ')',
          limit: 'must not appear in the render log',
          remediation: 'fix the condition reported by "' + hit.pattern + '" and re-render',
          evidence: stage.renderLog.path + '#L' + hit.line,
          measuredBy: 'hyperframes@0.10.17',
          stage: 'M',
          inputTrust: ['X']
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G12',
          ruleId: 'G12/EXIT-OK',
          status: 'pass',
          objectKind: 'media',
          objectId: 'frames',
          field: 'exitCode',
          current: 'exit 0, trace clean',
          limit: 'exit 0 and no denial patterns',
          evidence: ctx.frameStage?.renderLog.path ?? 'render-log',
          measuredBy: 'hyperframes@0.10.17',
          stage: 'M',
          inputTrust: ['X']
        })
      )
    return out
  }
}

export function fontFailure(ctx: GateContext) {
  return ctx.fontError
    ? [
        makeVerdict({
          gateId: 'G12',
          stage: 'M',
          ruleId: 'G12/FONT-COVERAGE',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          status: 'block',
          current: ctx.fontError,
          limit: 'all visible text covered by the declared font',
          remediation: 'provide a font face covering the reported text',
          evidence: ctx.frameStage?.renderLog.path ?? 'hyperframes.log',
          inputTrust: ['X']
        })
      ]
    : []
}
