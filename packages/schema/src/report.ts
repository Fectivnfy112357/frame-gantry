import type { GateId, GateStatus, ObjectKind } from './verdict.ts'

export type ReportStatus = 'pass' | 'fail' | 'error' | 'incomplete'

export interface ObjectRef {
  kind: ObjectKind
  id: string
  frameRange?: { start: number; end: number }
}

export interface RuleResult {
  ruleId: string
  status: 'pass' | 'fail' | 'error' | 'incomplete'
  message: string
  objectRef?: ObjectRef
  measured?: number | string
  limit?: number | string
}

export interface ToolVersions {
  node: string
  hyperframes: string
  chrome: string
  ffmpeg?: string
  ffprobe?: string
}

export interface ThresholdSource {
  name: string
  value: number | string | null
  source: 'project' | 'component' | 'policy-default' | 'missing'
  decidedBy?: string
}

export interface ValidationReport {
  status: ReportStatus
  rules: RuleResult[]
  toolVersions: ToolVersions
  thresholdSource: ThresholdSource[]
  /** 报告自身对应的门禁映射（§3.9 表：pass→pass / fail→block / error→block / incomplete→needs-threshold） */
  gateStatus: GateStatus
  gateId?: GateId
}
