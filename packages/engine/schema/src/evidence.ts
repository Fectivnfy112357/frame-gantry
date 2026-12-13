import type { GateVerdict } from './verdict.ts'
import type { Entry } from './invoke.ts'

/** 交付证据 跨层留痕契约。SDK 专属的索引与交付包形状归 packages/sdk/api。 */

export type RunManifestStageId = 'S0' | 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'S9' | 'S10'

export interface RunManifestStage {
  stage: RunManifestStageId
  startedAt: string
  durationMs: number
}

export type RunManifestArtifactKind = 'plan' | 'build' | 'frames' | 'media' | 'report' | 'fingerprint' | 'license'

export interface RunManifestArtifact {
  kind: RunManifestArtifactKind
  path: string
  digest: string
}

export interface RunManifestEvidenceRef {
  gate: string
  ruleId: string
  ref: string
}

export interface RunManifest {
  runId: string
  startedAt: string
  finishedAt: string
  entry: Entry
  stages: RunManifestStage[]
  verdicts: GateVerdict[]
  artifacts: RunManifestArtifact[]
  evidence: RunManifestEvidenceRef[]
  forcedGates: Array<{ gateId: string; reason: string; operator: string }>
  envNotes: {
    ciMachineIdSource?: 'ci-image' | 'local-hostname'
    faultInjectionFlags?: string[]
  }
}
