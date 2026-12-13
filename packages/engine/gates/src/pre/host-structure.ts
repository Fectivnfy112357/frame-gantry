import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export interface HostRescan {
  rootCount: number
  compositionId: string | null
  dataWidth: number | null
  dataHeight: number | null
  dataFps: number | null
  dataDuration: number | null
  hasNoTimelineFlag: boolean
  timelineRegistryShape: 'object' | 'array' | 'absent'
  mediaIds: string[]
  mediaMissingId: number
  hasIndexHtml: boolean
}

function attr(html: string, name: string): string | null {
  const m = html.match(new RegExp(name + '="([^"]*)"'))
  return m ? (m[1] as string) : null
}

/**
 * 独立复扫落盘 index.html（不复用 compiler 的模板字符串）：
 * 用简单词法扫描而非 parse5 —— 登记为偏差，见最终回复。
 */
export function rescanHostHtml(workDir: string): HostRescan {
  const p = join(workDir, 'index.html')
  if (!existsSync(p)) {
    return {
      rootCount: 0,
      compositionId: null,
      dataWidth: null,
      dataHeight: null,
      dataFps: null,
      dataDuration: null,
      hasNoTimelineFlag: false,
      timelineRegistryShape: 'absent',
      mediaIds: [],
      mediaMissingId: 0,
      hasIndexHtml: false
    }
  }
  const html = readFileSync(p, 'utf8')
  const rootCount = (html.match(/data-composition-id=/g) ?? []).length
  const timelineObject = /window\.__timelines\s*=\s*\{/.test(html)
  const timelineArray = /window\.__timelines\s*=\s*\[/.test(html)
  const mediaIds: string[] = []
  let mediaMissingId = 0
  for (const m of html.matchAll(/<(audio|video)([^>]*)>/g)) {
    const id = attr(m[2] as string, 'id')
    if (id) mediaIds.push(id)
    else mediaMissingId++
  }
  const w = attr(html, 'data-width')
  const h = attr(html, 'data-height')
  const f = attr(html, 'data-fps')
  const d = attr(html, 'data-duration')
  return {
    rootCount,
    compositionId: attr(html, 'data-composition-id'),
    dataWidth: w === null ? null : Number(w),
    dataHeight: h === null ? null : Number(h),
    dataFps: f === null ? null : Number(f),
    dataDuration: d === null ? null : Number(d),
    hasNoTimelineFlag: /data-no-timeline/.test(html),
    timelineRegistryShape: timelineObject ? 'object' : timelineArray ? 'array' : 'absent',
    mediaIds,
    mediaMissingId,
    hasIndexHtml: true
  }
}

export const hostStructureGate: Gate = {
  id: 'G6',
  stage: 'A',
  title: '宿主结构',
  run(ctx: GateContext) {
    const out = []
    const r = rescanHostHtml(ctx.workDir)
    const plan = ctx.plan
    const cid = plan.compositionId

    if (r.rootCount !== 1 || r.compositionId !== cid) {
      out.push(
        makeVerdict({
          gateId: 'G6',
          ruleId: 'G6/HOST-ROOT-COUNT',
          status: 'block',
          objectKind: 'project',
          objectId: cid,
          field: 'index.html[main][data-composition-id]',
          current: String(r.rootCount) + ' (' + String(r.compositionId) + ')',
          limit: 'exactly 1 with value ' + cid,
          remediation:
            'emit a single <main data-composition-id="' + cid + '"> from compiler/src/host-template.ts and recompile',
          evidence: 'out/index.html',
          stage: 'A',
          inputTrust: ['B'],
          measuredBy: 'internal-host-scan@0.1.0'
        })
      )
    }
    const expectDuration = plan.durationFrames / plan.fps
    const dims = [
      ['data-width', r.dataWidth, plan.compositionWidth],
      ['data-height', r.dataHeight, plan.compositionHeight],
      ['data-fps', r.dataFps, plan.fps],
      ['data-duration', r.dataDuration, expectDuration]
    ] as const
    for (const [name, actual, expected] of dims) {
      if (actual === null || Math.abs(actual - expected) > 1e-9) {
        out.push(
          makeVerdict({
            gateId: 'G6',
            ruleId: 'G6/HOST-ATTR',
            status: 'block',
            objectKind: 'project',
            objectId: cid,
            field: 'index.html[main][' + name + ']',
            current: String(actual),
            limit: String(expected),
            remediation: 'write ' + name + ' from the RenderPlan composition fields (duration in seconds)',
            evidence: 'out/index.html',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }
    const hasTimeline = ctx.artifact?.structureFacts.hasTimeline ?? true
    if (hasTimeline) {
      if (r.timelineRegistryShape === 'array') {
        out.push(
          makeVerdict({
            gateId: 'G6',
            ruleId: 'G6/HOST-TIMELINE-SHAPE',
            status: 'block',
            objectKind: 'project',
            objectId: cid,
            field: 'window.__timelines',
            current: 'array',
            limit: 'object keyed by composition id',
            remediation: 'register window.__timelines as an object keyed by the composition id',
            evidence: 'out/index.html',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      } else if (r.timelineRegistryShape === 'absent') {
        out.push(
          makeVerdict({
            gateId: 'G6',
            ruleId: 'G6/HOST-NO-TIMELINE',
            status: 'block',
            objectKind: 'project',
            objectId: cid,
            field: 'window.__timelines',
            current: 'absent',
            limit: 'object keyed by ' + cid + ' (or data-no-timeline on the root)',
            remediation: 'register window.__timelines["' + cid + '"] or set data-no-timeline on the composition root',
            evidence: 'out/index.html',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    } else if (!r.hasNoTimelineFlag) {
      out.push(
        makeVerdict({
          gateId: 'G6',
          ruleId: 'G6/HOST-NO-TIMELINE',
          status: 'block',
          objectKind: 'project',
          objectId: cid,
          field: 'index.html[main][data-no-timeline]',
          current: 'absent',
          limit: 'present when the composition has no timeline',
          remediation: 'add data-no-timeline to the composition root or register a timeline',
          evidence: 'out/index.html',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    if (r.mediaMissingId > 0) {
      out.push(
        makeVerdict({
          gateId: 'G6',
          ruleId: 'G6/HOST-MEDIA-ID',
          status: 'block',
          objectKind: 'media',
          objectId: 'index.html',
          field: 'audio[id]',
          current: String(r.mediaMissingId) + ' media elements without id',
          limit: 'every audio/video carries a unique id',
          remediation: 'emit id="media_<n>_<role>" on each media element from the compiler host template',
          evidence: 'out/index.html',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    const dupes = r.mediaIds.filter((id, i) => r.mediaIds.indexOf(id) !== i)
    if (dupes.length) {
      out.push(
        makeVerdict({
          gateId: 'G6',
          ruleId: 'G6/HOST-MEDIA-ID',
          status: 'block',
          objectKind: 'media',
          objectId: dupes[0] as string,
          field: 'audio/video[id]',
          current: 'duplicate id',
          limit: 'unique media_<n>_<role> ids',
          remediation: 'assign a unique id to each media element',
          evidence: 'out/index.html',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    if (!r.hasIndexHtml) {
      out.push(
        makeVerdict({
          gateId: 'G6',
          ruleId: 'G6/HOST-NO-INDEX',
          status: 'block',
          objectKind: 'project',
          objectId: cid,
          field: 'workDir/index.html',
          current: 'missing',
          limit: 'index.html at the project root',
          remediation: 'generate index.html into the work directory',
          evidence: ctx.workDir,
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    // g：自报与落盘不一致
    const sf = ctx.artifact?.structureFacts
    if (sf) {
      const mismatch =
        sf.compositionRootCount !== r.rootCount ||
        sf.compositionId !== (r.compositionId ?? '') ||
        sf.hasNoTimelineFlag !== r.hasNoTimelineFlag ||
        sf.timelineRegistryShape !== r.timelineRegistryShape
      if (mismatch) {
        out.push(
          makeVerdict({
            gateId: 'G6',
            ruleId: 'G6/HOST-MISMATCH',
            status: 'block',
            objectKind: 'project',
            objectId: cid,
            field: 'artifact.structureFacts',
            current: JSON.stringify({
              roots: sf.compositionRootCount,
              id: sf.compositionId,
              noTl: sf.hasNoTimelineFlag,
              shape: sf.timelineRegistryShape
            }),
            limit: JSON.stringify({
              roots: r.rootCount,
              id: r.compositionId,
              noTl: r.hasNoTimelineFlag,
              shape: r.timelineRegistryShape
            }),
            remediation: 'recompile: the compiler self-report disagrees with the written index.html',
            evidence: 'out/index.html',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G6',
          ruleId: 'G6/HOST-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: cid,
          current: 'structure markers consistent',
          limit: 'all required composition and timeline markers',
          evidence: 'out/index.html',
          measuredBy: 'internal-host-scan@0.1.0',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    void readdirSync
    return out
  }
}
