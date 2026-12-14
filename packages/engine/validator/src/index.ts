import type {
  ValidationReport,
  RuleResult,
  ReportStatus,
  GateStatus,
  RenderPlan,
  ComponentManifestSet,
  ToolVersions,
  ThresholdSource,
  MediaProbe,
  AudioMeasurement,
  EncodeSpec
} from '@framegantry/schema'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import type { FrameStats, RegionResult } from './scan.ts'
import { ruleBlk } from './rules/blk.ts'
import { ruleDfr } from './rules/dfr.ts'
import { ruleCut } from './rules/cut.ts'
import { ruleCol } from './rules/col.ts'
import { ruleInt } from './rules/int.ts'
import { ruleAud } from './rules/aud.ts'
import { ruleRep } from './rules/rep.ts'
import { ruleAtt } from './rules/att.ts'
import { selfError } from './selfcheck.ts'

export * from './color.ts'
export * from './frame-source.ts'
export * from './scan.ts'
export * from './cut-peaks.ts'
export * from './attribute.ts'
export * from './selfcheck.ts'
export * from './rules/shared.ts'

export interface ValidateInput {
  projectColors?: {
    dir: string
    tokens: Record<string, string>
    colors: NonNullable<import('@framegantry/schema').ProjectQuality['colors']>
  }
  frames: FrameStats[]
  regions?: RegionResult[]
  plan: RenderPlan
  manifests: ComponentManifestSet
  media?: { probe: MediaProbe; audio: AudioMeasurement | null; encodeSpec: EncodeSpec }
  rep?: { firstHashes: string[]; secondHashes: string[]; firstPixelHashes?: string[]; secondPixelHashes?: string[] }
  toolVersions: ToolVersions
  /** 项目里真正显式写过的阈值键（未写的走 policy-default / missing，不能都算 project） */
  explicitThresholdKeys?: string[]
}

const THRESHOLD_NAMES = [
  'maxStillFramesDefault',
  'blackLumaThreshold',
  'blackFrameAllowed',
  'cutToleranceFrames',
  'cutThreshold',
  'dissolveMaxFrames',
  'lufs',
  'truePeakDbtp',
  'lufsTolerance',
  'audioSilenceMinSec'
] as const

function thresholdSource(plan: RenderPlan, explicit: ReadonlySet<string>): ThresholdSource[] {
  return THRESHOLD_NAMES.map((name) => {
    const value = plan.thresholds?.[name] ?? DEFAULT_THRESHOLDS[name]
    const source: ThresholdSource['source'] = explicit.has(name)
      ? 'project'
      : value === null
        ? 'missing'
        : 'policy-default'
    return { name, value: value as number | null, source }
  })
}

function reportStatus(rules: RuleResult[]): ReportStatus {
  if (rules.some((r) => r.status === 'error')) return 'error'
  if (rules.some((r) => r.status === 'fail')) return 'fail'
  if (rules.some((r) => r.status === 'incomplete')) return 'incomplete'
  return 'pass'
}

function gateStatusOf(status: ReportStatus): GateStatus {
  if (status === 'pass') return 'pass'
  if (status === 'incomplete') return 'needs-threshold'
  return 'block'
}

/**
 * L7 校验：单遍扫描结果 + 媒体实测 → ValidationReport。
 * 自身异常一律走 VAL-SELF-001（status:'error'），不冒充内容不合格。
 */
export function validateOutput(i: ValidateInput): ValidationReport {
  const rules: RuleResult[] = []
  try {
    const input = { frames: i.frames, plan: i.plan, manifests: i.manifests }
    rules.push(...ruleBlk(input))
    rules.push(...ruleDfr(input))
    rules.push(...ruleCut(input))
    rules.push(
      ...ruleCol({ ...input, ...(i.projectColors ? { projectColors: i.projectColors } : {}), regions: i.regions ?? [] })
    )
    if (i.media) {
      rules.push(
        ...ruleInt({
          probe: i.media.probe,
          encodeSpec: i.media.encodeSpec,
          fps: i.plan.fps,
          durationFrames: i.plan.durationFrames
        })
      )
      if (i.media.audio) rules.push(...ruleAud({ audio: i.media.audio, thresholds: i.plan.thresholds }))
      else
        rules.push({
          ruleId: 'VAL-INT-007',
          status: 'incomplete',
          message: 'no audio stream measured; audio rules not executed'
        })
    } else {
      rules.push({
        ruleId: 'VAL-INT-001',
        status: 'incomplete',
        message: 'no media produced (png-sequence); integrity rules not executed'
      })
    }
    // 2026-12-08 裁决：复现性逐位比对不再是交付判据。
    // 未提供 rep 时不再记 incomplete（否则所有单跑产物的报告都会被判「需要阈值」）。
    // 仍保留 ruleRep：显式提供两跑结果时照常比对并计数。
    if (i.rep) rules.push(...ruleRep(i.rep))
    rules.push(...ruleAtt(rules))
  } catch (e) {
    rules.push(selfError(e))
  }
  const status = reportStatus(rules)
  return {
    status,
    rules,
    toolVersions: i.toolVersions,
    thresholdSource: thresholdSource(i.plan, new Set(i.explicitThresholdKeys ?? [])),
    gateStatus: gateStatusOf(status),
    gateId: 'G23'
  }
}

export * from './project-color.ts'
