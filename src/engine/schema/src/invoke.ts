import type { RenderPlan } from './plan.ts'
import type { BuildArtifact, FrameSet, OutputArtifact } from './artifact.ts'
import type { GateVerdict } from './verdict.ts'
import type { ValidationReport } from './report.ts'
import type { RenderFingerprint } from './fingerprint.ts'

export type Entry = 'declare' | 'preflight' | 'probe' | 'render' | 'full'

export interface DeclareResult {
  entry: 'declare'
  plan: RenderPlan
  verdicts: GateVerdict[]
  exitCode: number
}

export interface PreflightResult {
  entry: 'preflight'
  plan: RenderPlan
  artifact: BuildArtifact
  verdicts: GateVerdict[]
  exitCode: number
}

export interface ProbeResult {
  entry: 'probe'
  plan: RenderPlan
  artifact: BuildArtifact
  verdicts: GateVerdict[]
  exitCode: number
}

export interface RenderResult {
  entry: 'render'
  plan: RenderPlan
  artifact: BuildArtifact
  frames: FrameSet
  output: OutputArtifact
  verdicts: GateVerdict[]
  exitCode: number
}

export interface FullResult {
  entry: 'full'
  plan: RenderPlan
  artifact: BuildArtifact
  frames: FrameSet
  output: OutputArtifact
  report?: ValidationReport
  fingerprint?: RenderFingerprint
  verdicts: GateVerdict[]
  exitCode: number
}

export type RunResult = DeclareResult | PreflightResult | ProbeResult | RenderResult | FullResult
