import { registerGate } from './registry.ts'
import { withWorldChecks, worldFrameVerdicts, worldMediaVerdicts } from './world-evidence.ts'
import { projectSchemaGate } from './pre/project-schema.ts'
import { slotValuesGate } from './pre/slot-values.ts'
import { themeContractGate } from './pre/theme-contract.ts'
import { componentIntegrityGate } from './pre/component-integrity.ts'
import { assetIntegrityGate } from './pre/asset-integrity.ts'
import { hostStructureGate } from './pre/host-structure.ts'
import { hostLintGate } from './pre/host-lint.ts'
import { referenceClosureGate } from './pre/reference-closure.ts'
import { resourceBudgetGate } from './pre/resource-budget.ts'
import { toolchainVersionsGate } from './pre/toolchain-versions.ts'
import { captureArgumentsGate } from './pre/capture-arguments.ts'
import { resourceReadinessGate } from './probe/resource-readiness.ts'
import { browserBackendGate } from './probe/browser-backend.ts'
import { capturedBackendGate } from './mid/captured-backend.ts'
import { renderLogGate } from './mid/render-log.ts'
import { themeUsageGate } from './mid/theme-usage.ts'
import { frameIntegrityGate } from './mid/frame-integrity.ts'
import { renderProgressGate } from './mid/render-progress.ts'
import { frameContinuityGate } from './post/frame-continuity.ts'
import { sceneCutsGate } from './post/scene-cuts.ts'
import { regionColorsGate } from './post/region-colors.ts'
import { mediaIntegrityGate } from './post/media-integrity.ts'
import { audioQualityGate } from './post/audio-quality.ts'
import { failureAttributionGate } from './post/failure-attribution.ts'
import { componentPublicationGate } from './publish/component-publication.ts'
import { dependencyRegressionGate } from './publish/dependency-regression.ts'
import { themeIsolationGate } from './publish/theme-isolation.ts'
import { contractVersionGate } from './publish/contract-version.ts'
import { browserUpgradeGate } from './publish/browser-upgrade.ts'
import { deliveryEvidenceGate } from './publish/delivery-evidence.ts'

let registered = false

/** 重复调用时保留已注册的检查，避免同一检查执行两次。 */
export function registerAllGates(): void {
  if (registered) return
  registered = true
  for (const g of [
    projectSchemaGate,
    slotValuesGate,
    themeContractGate,
    componentIntegrityGate,
    assetIntegrityGate,
    hostStructureGate,
    hostLintGate,
    referenceClosureGate,
    resourceBudgetGate,
    toolchainVersionsGate,
    captureArgumentsGate,
    resourceReadinessGate,
    browserBackendGate,
    capturedBackendGate,
    renderLogGate,
    themeUsageGate,
    withWorldChecks(frameIntegrityGate, worldFrameVerdicts),
    renderProgressGate,
    withWorldChecks(mediaIntegrityGate, worldMediaVerdicts),
    frameContinuityGate,
    sceneCutsGate,
    regionColorsGate,
    audioQualityGate,
    failureAttributionGate,
    componentPublicationGate,
    dependencyRegressionGate,
    browserUpgradeGate,
    themeIsolationGate,
    contractVersionGate,
    deliveryEvidenceGate
  ]) {
    registerGate(g)
  }
}
