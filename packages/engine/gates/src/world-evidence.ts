import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { queryWorld, queryLayerEvidence, queryDelivery, type FrameStageResult } from '@framegantry/runtime'
import {
  inspectFrames,
  inspectOcclusion,
  checkPulses,
  type WorldReference,
  type OcclusionReference,
  type PulseExpectation,
  type Measurement
} from '@framegantry/validator'
import {
  verifyFile,
  verifyDeliveryRequest,
  type MediaReceipt,
  type LayerCompositeResult
} from '@framegantry/postprocess'
import { type Gate, type GateContext, makeVerdict } from './index.ts'
import { digestOf, sha256Hex } from '@framegantry/schema'
import { hasIssuedDeliveryChecks, type DeliveryChecks } from '@framegantry/schema/internal'

export type WorldChecks = {
  runId: string
  outDir: string
  reference?: WorldReference
  layers?: (Omit<OcclusionReference, 'front' | 'back' | 'composite'> & { front: string; back: string })[]
  composite?: LayerCompositeResult
  delivery?: { receipt: MediaReceipt; checks: DeliveryChecks; expectedSamples: number; pulses?: PulseExpectation[] }
}
function report(stage: 'M' | 'P', objectId: string, m: Measurement) {
  const gateId = stage === 'M' ? 'G14' : 'G17'
  return makeVerdict({
    stage,
    gateId,
    objectId,
    objectKind: stage === 'M' ? 'frame-range' : 'media',
    ruleId: gateId + '/WORLD-' + m.rule,
    status: m.status,
    field: m.frame === undefined ? m.rule : 'frame ' + m.frame,
    current: JSON.stringify(m.actual) ?? 'missing',
    limit: JSON.stringify(m.expected),
    evidence: m.evidence,
    inputTrust: ['B'],
    remediation: '核对该运行的原始提交、独立参照和采样范围后重新捕获，保持实际输入与证据版本一致'
  })
}
export function worldFrameVerdicts(checks: WorldChecks, _mediaPath?: string, capture?: FrameStageResult) {
  const { outDir, runId, reference, layers } = checks
  const measurements: Measurement[] = []
  const evidence = join(outDir, 'runs', runId + '.json')
  if (reference) {
    try {
      const run = queryWorld(outDir, { runId, object: reference.object, playbackId: reference.playbackId })
      if (
        capture &&
        run.samples.some(
          (s) =>
            !capture.archives?.some(
              (a) =>
                a.page === s.evidence.page &&
                a.binding.launch === s.evidence.launch &&
                a.commits.some((c) => c.frame === s.frame && c.file.sha256 === s.evidence.file.sha256)
            )
        )
      )
        throw Error('changed capture stage')
      if (run.fps !== reference.fps)
        measurements.push({ rule: 'FPS', status: 'block', actual: run.fps, expected: reference.fps, evidence })
      measurements.push(...inspectFrames(reference, run.samples, run.events, evidence))
    } catch (error) {
      measurements.push({
        rule: 'COMMIT',
        status: String(error).includes('changed') ? 'block' : 'needs-evidence',
        actual: String(error),
        expected: 'published capture',
        evidence
      })
    }
  }
  if (layers) {
    const expected = 'published ordered layer pair and matching composite'
    if (!layers.length || !checks.composite)
      measurements.push({ rule: 'OCCLUSION', status: 'needs-evidence', actual: null, expected, evidence })
    else
      try {
        const { firstFrame, selection, framesDir, hashes, archives } = queryLayerEvidence(outDir, {
          runId,
          composite: checks.composite
        })
        if (capture && digestOf(capture.archives ?? []) !== digestOf(archives)) throw Error('changed capture stage')
        for (const ref of [...layers].sort((a, b) => a.frame - b.frame)) {
          const index = ref.frame - firstFrame
          const inputs = selection.input.layers
          const front = inputs.findIndex((l) => l.id === ref.front),
            back = inputs.findIndex((l) => l.id === ref.back)
          if (!Number.isInteger(index) || index < 0 || index >= hashes.length || back < 0 || front <= back) {
            measurements.push({ rule: 'OCCLUSION', status: 'block', actual: ref, expected, frame: ref.frame, evidence })
            break
          }
          const file = (dir: string, values: string[]) => ({
            path: join(dir, 'frame_' + String(index + 1).padStart(6, '0') + '.png'),
            sha256: values[index]!
          })
          const layer = (i: number) => file(inputs[i]!.dir, selection.inputs[i]!.hashes)
          const result = inspectOcclusion({
            ...ref,
            front: layer(front),
            back: layer(back),
            composite: file(framesDir, hashes)
          })
          measurements.push(result)
          if (result.status !== 'pass') break
        }
      } catch (error) {
        measurements.push({
          rule: 'OCCLUSION',
          status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'needs-evidence' : 'block',
          actual: String(error),
          expected,
          evidence
        })
      }
  }
  if (!measurements.length)
    measurements.push({
      rule: 'COMMIT',
      status: 'needs-evidence',
      actual: null,
      expected: 'observation reference',
      evidence
    })
  return measurements.map((m) => report('M', reference?.object ?? runId, m))
}

export function worldMediaVerdicts(input: WorldChecks, mediaPath?: string) {
  const { delivery, runId, outDir } = input
  const object = delivery?.receipt.deliveryId ?? runId
  const reportMedia = (
    rule: string,
    status: Measurement['status'],
    expected: unknown,
    actual: unknown,
    evidence: string
  ) => report('P', object, { rule, status, expected, actual, evidence })
  if (!delivery) return [reportMedia('DELIVERY', 'needs-evidence', 'receipt and issued checks', null, outDir)]
  const { receipt, checks, expectedSamples, pulses } = delivery
  const file = receipt.media.path
  if (
    !hasIssuedDeliveryChecks(checks) ||
    checks.deliveryId !== object ||
    checks.runId !== runId ||
    receipt.runId !== runId ||
    checks.receiptDigest !== digestOf(receipt) ||
    mediaPath !== file
  )
    return [reportMedia('DELIVERY', 'block', { runId, mediaPath }, { runId: receipt.runId, file }, file)]
  try {
    const item = queryDelivery(outDir, { runId, deliveryId: receipt.deliveryId })[0]
    if (!item || item.status === 'invalid' || dirname(file) !== dirname(item.path))
      throw Error('changed delivery location')
    const dir = dirname(item.path)
    const request = JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8'))
    verifyDeliveryRequest(request)
    if (
      request.outFile !== file ||
      request.delivery?.requestDigest !== receipt.requestDigest ||
      digestOf(JSON.parse(readFileSync(join(dir, 'receipt.json'), 'utf8'))) !== checks.receiptDigest
    )
      throw Error('changed delivery evidence')
    for (const f of [
      receipt.media,
      receipt.clock,
      receipt.decodedFrames,
      receipt.mix,
      receipt.muxInput,
      receipt.decodedAudio
    ])
      if (f) verifyFile(f)
  } catch (error) {
    return [
      reportMedia(
        'DELIVERY',
        (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'needs-evidence' : 'block',
        'matching delivery record',
        String(error),
        file
      )
    ]
  }
  const rows = checks.verdicts.map((v) => {
    try {
      const body = readFileSync(v.evidence)
      if (sha256Hex(body) !== v.sha256 || JSON.parse(body.toString()).status !== v.status) throw Error('invalid check')
      return reportMedia(v.ruleId.toUpperCase(), v.status, 'pass', v.status, v.evidence)
    } catch (error) {
      return reportMedia(v.ruleId.toUpperCase(), 'needs-evidence', 'issued verdict', String(error), v.evidence)
    }
  })
  try {
    const pcm = receipt.decodedAudio
    if (!pcm) {
      if (pulses?.length) rows.push(reportMedia('PULSE', 'block', 'decoded audio', 'silent', file))
      return rows
    }
    if (receipt.mix?.samples !== expectedSamples) throw Error('sample count does not match reference')
    if (!pulses?.length) rows.push(reportMedia('PULSE', 'needs-threshold', 'independent pulse windows', null, pcm.path))
    else {
      const data = readFileSync(pcm.path)
      const actual = checkPulses(
        new Float32Array(data.buffer, data.byteOffset, data.length / 4),
        pcm.channels,
        expectedSamples,
        pulses
      )
      rows.push(reportMedia('PULSE', 'pass', pulses, actual, pcm.path))
    }
  } catch (error) {
    rows.push(reportMedia('PULSE', 'block', pulses, String(error), file))
  }
  return rows
}

/** 在既有编号追加独立判定，旧调用不触发世界查询，也不改变输出顺序。 */
export function withWorldChecks(gate: Gate, read: typeof worldFrameVerdicts): Gate {
  return {
    ...gate,
    run(ctx: GateContext) {
      const existing = gate.run(ctx)
      const checks = ctx.worldChecks
      if (!checks) return existing
      return Promise.resolve(existing).then((rows) => [...rows, ...read(checks, ctx.media?.path, ctx.frameStage)])
    }
  }
}
