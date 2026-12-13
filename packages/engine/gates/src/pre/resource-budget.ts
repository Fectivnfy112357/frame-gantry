import { resolutionPresetFor } from '@framegantry/runtime'
import { statfsSync } from 'node:fs'
import { makeVerdict } from '../index.ts'
import { effectiveOrDefault } from '../thresholds-policy.ts'
import type { Gate, GateContext } from '../index.ts'

export const ALLOWED_FPS = [24, 30, 60] as const

export const resourceBudgetGate: Gate = {
  id: 'G10',
  stage: 'A',
  title: '规模与预算',
  run(ctx: GateContext) {
    const out = []
    const plan = ctx.plan
    if (
      (plan.outputWidth !== plan.compositionWidth || plan.outputHeight !== plan.compositionHeight) &&
      !resolutionPresetFor(plan.outputWidth, plan.outputHeight)
    ) {
      out.push(
        makeVerdict({
          gateId: 'G10',
          ruleId: 'G10/SCALE-RESOLUTION',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'outputWidth/outputHeight',
          current: plan.outputWidth + 'x' + plan.outputHeight,
          limit: 'composition size or host preset',
          remediation: 'use the original dimensions or a supported resolution preset',
          evidence: 'plan.json#/outputWidth',
          stage: 'A',
          inputTrust: ['B'],
          semantic: 'F3'
        })
      )
    }
    const budget = effectiveOrDefault('pixelBudget', ctx.project.thresholds)
    const pixels = plan.durationFrames * plan.compositionWidth * plan.compositionHeight
    if (typeof budget.value === 'number' && pixels > budget.value) {
      out.push(
        makeVerdict({
          gateId: 'G10',
          ruleId: 'G10/SCALE-PIXELS',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'durationFrames*width*height',
          current: String(pixels),
          limit: String(budget.value),
          remediation: 'reduce durationFrames or composition size to fit the pixel budget',
          evidence: 'plan.json#/durationFrames',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    // 自比对（self-compare / registered-baseline）要两份帧；none 只算一份
    const factor = plan.reproStrategy === 'none' ? 1 : 2
    const perFrame = Math.ceil(plan.outputWidth * plan.outputHeight * 4 * 1.05)
    const need = plan.durationFrames * perFrame * factor
    try {
      const sf = statfsSync(ctx.workDir)
      const free = sf.bavail * sf.bsize
      const safety = effectiveOrDefault('diskSafetyFactor', ctx.project.thresholds)
      const usable = free * Number(safety.value)
      if (need > usable) {
        out.push(
          makeVerdict({
            gateId: 'G10',
            ruleId: 'G10/SCALE-DISK',
            status: 'block',
            objectKind: 'project',
            objectId: plan.compositionId,
            field: 'workDir',
            current: (need / 1e9).toFixed(1) + 'GB needed',
            limit: (usable / 1e9).toFixed(1) + 'GB free',
            remediation: 'render to a volume with more space or reduce durationFrames',
            evidence: 'statfs:' + ctx.workDir,
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    } catch {
      out.push(
        makeVerdict({
          gateId: 'G10',
          ruleId: 'G10/SCALE-UNKNOWN',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: ctx.workDir,
          field: 'statfs',
          current: 'unavailable',
          limit: 'free bytes',
          remediation: 'provide a readable work directory so free space can be measured',
          evidence: ctx.workDir,
          stage: 'A',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    }
    if (!(ALLOWED_FPS as ReadonlyArray<number>).includes(plan.fps)) {
      out.push(
        makeVerdict({
          gateId: 'G10',
          ruleId: 'G10/SCALE-FPS',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'fps',
          current: String(plan.fps),
          limit: '24 | 30 | 60',
          remediation: 'set fps to 24, 30 or 60 (single timebase is a reproducibility requirement)',
          evidence: 'plan.json#/fps',
          stage: 'A',
          inputTrust: ['B'],
          semantic: 'F3'
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G10',
          ruleId: 'G10/SCALE-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: plan.compositionId,
          current: (need / 1e9).toFixed(2) + 'GB of ' + 'available',
          limit: 'within budget',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    return out
  }
}
