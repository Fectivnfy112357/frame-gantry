/**
 * 按需成片体检（QP4-03）：覆盖率、黑场豁免、预设对照。
 *
 * 三条硬规矩写在这里，不靠调用方自觉：
 *  1 **不判、不拦、不改画面**：本模块只读成片与（可选的）内部结构记录，返回值是报告；
 *     它不写帧、不改 run 状态、不改门禁、不进候选排序或默认创作反馈。
 *  2 **黑场只豁免告警**：分母永远是全片时长；只有与成片摘要、时基、区间都对得上，
 *     且来源是整帧合成见证或独立核对记录时才豁免；作者自标（plan.expectedBlack）只标注不豁免。
 *  3 **不报去黑场覆盖率**：豁免只让对应告警消失，不另算一个「去黑场覆盖比例」。
 *
 * 预设对照默认「不可比」：M 的区间是 M 的测量口径下的读数，本模块的算子链没有证明等价前，
 * 结构上就不允许套用——{ compared: false, reason: '口径未证明等价' }。
 */
import { readFileSync, existsSync } from 'node:fs'
import { parseStructureRecord, factStatusCounts } from '@framegantry/schema/internal'
import { fileDigest } from './output-summary.ts'
import { measureFilm, filmMetricsDigest, PIXEL_METRICS_RECONCILED } from './pixel-metrics.ts'
import type { FilmMetrics } from './pixel-metrics.ts'

export const DIAGNOSTICS_VERSION = 'qpd/1.0.0'

/** 黑场凭证契约版本。与记录、凭据、fingerprint 各自独立。 */
export const BLACK_CREDENTIAL_CONTRACT = 'qpb/1.0.0'

/**
 * 黑场区间的凭证。
 *
 * - composition-witness：引擎在合成阶段就确知该区间是「整帧黑且无覆盖」；
 * - external-record：独立于作者自述的核对记录（含来源、时间、引用）。
 *
 * 两种都必须绑定：成片摘要（mediaDigest）、时基（fps）、区间（startFrame..endFrame）。
 * 「像素里看起来全黑」不是凭证——标题/前景覆盖与否，像素分不出来。
 */
export interface BlackIntervalCredential {
  contract: string
  kind: 'composition-witness' | 'external-record'
  producer: string
  mediaDigest: string
  fps: number
  startFrame: number
  endFrame: number
  /** composition-witness 必填 true；external-record 忽略。 */
  fullFrameBlack?: boolean
  /** external-record 必填：独立来源与取得时间。 */
  source?: { kind: string; ref: string; at: string }
}

export interface PresetRange {
  id: string
  scope: string
  concentration?: [number, number]
  whitespace?: [number, number]
  dominantShare?: [number, number] | null
  /** 'established' 只有在本模块口径被证明与参考口径等价时才允许写。 */
  comparability: 'established' | 'not-established'
}

export interface DiagnosticOptions {
  mediaPath: string
  /** 作者自标黑场（plan.expectedBlack）：只用于把偏离标成「已声明但未核实」。 */
  expectedBlack?: Array<{ startFrame: number; endFrame: number; reason: string }>
  credentials?: BlackIntervalCredential[]
  presets?: PresetRange[]
  /** 内部结构记录文件（按需读；缺省不读）。 */
  structureRecordPath?: string
  /** 解码抽样步长（对账/快检用）；覆盖率分母始终是全片时长。 */
  step?: number
  maxFrames?: number
}

export interface DeviationRun {
  startFrame: number
  endFrame: number
  tStartSec: number
  tEndSec: number
  durationSec: number
  /** 有作者自标覆盖：'declared-all' 只表示「声明了」，不表示「已核实」。 */
  declared: 'expectedBlack' | null
  exempted: boolean
  exemption?: { kind: 'composition-witness' | 'external-record'; producer: string }
}

export interface DiagnosticReport {
  diagnosticsVersion: string
  metricsVersion: string
  media: { path: string; digest: string | null; metricsDigest: string }
  structure: {
    present: boolean
    recordVersion: string | null
    fourFacet: Record<string, number> | null
    conflicts: number | null
  }
  /** 片级空间值（时长加权中位数）。没有信号就是 null，不是 0。 */
  spatial: { concentration: number | null; whitespace: number; dominantShare: number; dominantBucket: number | null }
  coverage: {
    pct: number
    /**
     * 98–100 是参考口径的软提示带，不是门禁，也不自动等于本模块的判读带：
     * `comparable` 指本版本算子链与参考口径的对账结论（QP4-02）。
     */
    referenceBand: {
      lower: number
      upper: number
      /** 对账是**模块级**结论（同名版本 + 同名依据），不是对每条片的逐片判等。 */
      basis: string
      moduleVersion: string
      note: string
    }
    /** 分母口径写死在报告里，读的人不用猜。 */
    denominator: 'full-film-duration'
    frames: number
    measuredWidth: number
    measuredHeight: number
    sampleStep: number
  }
  deviations: DeviationRun[]
  exemptions: Array<{ startFrame: number; endFrame: number; durationSec: number; kind: string; producer: string }>
  credentialIssues: Array<{ index: number; reason: string }>
  presets: Array<{
    id: string
    compared: boolean
    reason: string | null
    deltas: Array<{ metric: string; value: number | null; range: [number, number]; outside: boolean }>
  }>
  warnings: string[]
  notJudged: string[]
}

function overlaps(a: { startFrame: number; endFrame: number }, b: { startFrame: number; endFrame: number }): boolean {
  return a.startFrame <= b.endFrame && b.startFrame <= a.endFrame
}

function mergeRuns(
  frames: FilmMetrics['perFrame']
): Array<{ startFrame: number; endFrame: number; tStartSec: number; tEndSec: number; durationSec: number }> {
  const runs: Array<{ startFrame: number; endFrame: number; tStartSec: number; tEndSec: number; durationSec: number }> =
    []
  let current: {
    startFrame: number
    endFrame: number
    tStartSec: number
    tEndSec: number
    durationSec: number
  } | null = null
  for (const f of frames) {
    if (f.salient) {
      if (current) {
        runs.push(current)
        current = null
      }
      continue
    }
    if (!current) {
      current = {
        startFrame: f.index,
        endFrame: f.index,
        tStartSec: f.tSec,
        tEndSec: f.tSec + f.durationSec,
        durationSec: f.durationSec
      }
    } else {
      current.endFrame = f.index
      current.tEndSec = f.tSec + f.durationSec
      current.durationSec += f.durationSec
    }
  }
  if (current) runs.push(current)
  return runs
}

function checkCredential(c: BlackIntervalCredential, p: { mediaDigest: string | null; fps: number }): string | null {
  if (c.contract !== BLACK_CREDENTIAL_CONTRACT)
    return 'contract ' + String(c.contract) + ' != ' + BLACK_CREDENTIAL_CONTRACT
  if (p.mediaDigest === null) return 'film digest unreadable: cannot bind credential to this film'
  if (c.mediaDigest !== p.mediaDigest) return 'mediaDigest does not match the inspected film'
  if (!Number.isFinite(c.fps) || Math.abs(c.fps - p.fps) > 1e-6) return 'fps does not match the inspected film timebase'
  if (!Number.isFinite(c.startFrame) || !Number.isFinite(c.endFrame) || c.endFrame < c.startFrame)
    return 'interval is empty or malformed'
  if (c.kind === 'composition-witness' && c.fullFrameBlack !== true) {
    return 'composition witness must assert fullFrameBlack=true (a partial overlay is not a black interval)'
  }
  if (c.kind === 'external-record') {
    if (!c.source || typeof c.source.ref !== 'string' || c.source.ref.length === 0 || typeof c.source.at !== 'string') {
      return 'external record needs source.ref and source.at'
    }
  }
  return null
}

/**
 * 体检入口。只读；任何一侧量不到都写进 warnings / null，不写成 0。
 */
export async function inspectFilm(o: DiagnosticOptions): Promise<DiagnosticReport> {
  const metrics = await measureFilm({
    mediaPath: o.mediaPath,
    ...(o.step !== undefined ? { step: o.step } : {}),
    ...(o.maxFrames !== undefined ? { maxFrames: o.maxFrames } : {})
  })
  const digest = await fileDigest(o.mediaPath)
  const fps = metrics.source.fps
  const step = Math.max(1, Math.floor(o.step ?? 1))
  const warnings: string[] = []
  const notJudged: string[] = [
    '焦点/主体正确性、转场类型、语义空白：像素读数判不了，本报告不给结论',
    '真实对象数、字幕轨与原始字号：只从内部结构记录的声明/解算读；像素不反推'
  ]
  if (step > 1) {
    notJudged.push(
      '覆盖率按每 ' + String(step) + ' 帧抽样：偏离区间是抽样帧的合并结果，未抽到的帧没有观测（不是「已判正常」）'
    )
  }
  if (!Number.isFinite(fps) || fps <= 0)
    warnings.push('fps unreadable from the container: timebase-dependent hints are weakened')

  // 结构记录（按需读，缺省不读）。
  let structure: DiagnosticReport['structure'] = {
    present: false,
    recordVersion: null,
    fourFacet: null,
    conflicts: null
  }
  if (o.structureRecordPath) {
    if (!existsSync(o.structureRecordPath)) {
      warnings.push('structure record not found: ' + o.structureRecordPath)
    } else {
      try {
        const parsed = parseStructureRecord(JSON.parse(readFileSync(o.structureRecordPath, 'utf8')) as unknown)
        if (!parsed) warnings.push('structure record version unsupported: ' + o.structureRecordPath)
        else {
          structure = {
            present: true,
            recordVersion: parsed.recordVersion,
            fourFacet: factStatusCounts(parsed) as unknown as Record<string, number>,
            conflicts: parsed.conflicts.length
          }
          if (parsed.conflicts.length > 0) {
            warnings.push(
              'structure record carries ' +
                String(parsed.conflicts.length) +
                ' unresolved conflicts (not merged, not guessed)'
            )
          }
        }
      } catch (err) {
        warnings.push('structure record unreadable: ' + (err instanceof Error ? err.message : String(err)))
      }
    }
  }

  const runs = mergeRuns(metrics.perFrame)
  const credentialIssues: DiagnosticReport['credentialIssues'] = []
  const credentials = o.credentials ?? []
  credentials.forEach((c, index) => {
    const problem = checkCredential(c, { mediaDigest: digest, fps })
    if (problem) credentialIssues.push({ index, reason: problem })
  })

  const exemptions: DiagnosticReport['exemptions'] = []
  const deviations: DeviationRun[] = runs.map((run) => {
    const declared = (o.expectedBlack ?? []).some((b) => overlaps(run, b)) ? 'expectedBlack' : null
    const usable = credentials.filter(
      (c, index) => credentialIssues.every((i) => i.index !== index) && overlaps(run, c)
    )
    if (usable.length > 0) {
      // 只有完全覆盖该区间才算豁免；部分覆盖按未覆盖处理（不切一段出来当已核实）。
      const covering = usable.find((c) => c.startFrame <= run.startFrame && c.endFrame >= run.endFrame)
      if (covering) {
        exemptions.push({
          startFrame: run.startFrame,
          endFrame: run.endFrame,
          durationSec: run.durationSec,
          kind: covering.kind,
          producer: covering.producer
        })
        return {
          ...run,
          declared,
          exempted: true,
          exemption: { kind: covering.kind, producer: covering.producer }
        }
      }
    }
    return { ...run, declared, exempted: false }
  })

  const presets: DiagnosticReport['presets'] = (o.presets ?? []).map((p) => {
    if (p.comparability !== 'established') {
      return {
        id: p.id,
        compared: false,
        reason: '口径未证明等价：本模块算子链与参考口径的对账见 QP4-02，未证明前不套区间',
        deltas: []
      }
    }
    const rows: Array<{ metric: string; value: number | null; range: [number, number]; outside: boolean }> = []
    const push = (metric: string, value: number | null, range: [number, number] | null | undefined) => {
      if (!range || value === null) return
      rows.push({ metric, value, range, outside: value < range[0] || value > range[1] })
    }
    push('concentration', metrics.spatial.concentration, p.concentration)
    push('whitespace', metrics.spatial.whitespace, p.whitespace)
    push('dominantShare', metrics.spatial.dominantShare, p.dominantShare)
    return { id: p.id, compared: true, reason: null, deltas: rows }
  })

  return {
    diagnosticsVersion: DIAGNOSTICS_VERSION,
    metricsVersion: metrics.metricsVersion,
    media: { path: o.mediaPath, digest, metricsDigest: filmMetricsDigest(metrics) },
    structure,
    spatial: metrics.spatial,
    coverage: {
      pct: metrics.coveragePct,
      referenceBand: {
        lower: 98,
        upper: 100,
        basis: PIXEL_METRICS_RECONCILED,
        moduleVersion: metrics.metricsVersion,
        note: '对账是模块级结论（算子链与该参考口径，见 QP4-02）；不代表每条片、每个尺寸或每种解码都与参考片可比'
      },
      denominator: 'full-film-duration',
      frames: metrics.frames,
      measuredWidth: metrics.source.measuredWidth,
      measuredHeight: metrics.source.measuredHeight,
      sampleStep: step
    },
    deviations,
    exemptions,
    credentialIssues,
    presets,
    warnings,
    notJudged
  }
}
