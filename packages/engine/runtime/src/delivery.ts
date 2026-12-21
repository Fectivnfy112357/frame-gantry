import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync, linkSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { digestOf, sha256Hex, type EncodeSpec } from '@framegantry/schema'
import {
  identifyFile,
  deliveryIdentity,
  requestDigest,
  verifyFile,
  verifyDeliveryRequest,
  type AudioTarget,
  type DeliveryRequest,
  type LayerCompositeResult,
  type MediaReceipt
} from '@framegantry/postprocess'
import { checkLayerInputs, deliveryFrames } from './sequence.ts'
import { loadRun } from './world-run.ts'
import { hasIssuedDeliveryChecks, type DeliveryChecks } from '@framegantry/schema/internal'

type Settings = {
  runId: string
  encodeSpec: EncodeSpec
  target: AudioTarget
  composite?: LayerCompositeResult
  gains?: readonly number[]
}
type Accepted = { runId: string; receipt: MediaReceipt; checks: DeliveryChecks }
function folder(outDir: string, runId: string, deliveryId: string) {
  if (![runId, deliveryId].every((id) => /^[a-f0-9]{64}$/.test(id))) throw Error('E_DELIVERY_ID')
  return join(outDir, 'deliveries', runId, deliveryId)
}
export function queryLayerEvidence(
  outDir: string,
  { runId, composite }: { runId: string; composite: LayerCompositeResult }
) {
  const run = loadRun(outDir, runId)
  const selection = run.selection
  if (run.version !== 2 || selection?.kind !== 'layers') throw Error('E_DELIVERY_VERSION: layered capture required')
  const { framesDir, hashes } = deliveryFrames(selection, composite)
  return { firstFrame: run.start, selection, framesDir, hashes, archives: run.archives }
}
export function requestDelivery(outDir: string, settings: Settings): DeliveryRequest {
  const { runId, encodeSpec, target, composite, gains } = settings
  const run = loadRun(outDir, runId)
  if (run.version !== 2 || !run.selection) throw Error('E_DELIVERY_VERSION: capture with frame selection required')
  const selection = run.selection
  const { framesDir, hashes } = deliveryFrames(selection, composite)
  if (gains && (gains.length !== run.audio.audioTracks.length || !gains.every((g) => Number.isFinite(g) && g >= 0)))
    throw Error('E_DELIVERY_GAIN')
  const audioTracks = run.audio.audioTracks.map((t, i) => ({ ...t, gain: gains?.[i] ?? t.gain }))
  if (audioTracks.length > 0 !== (encodeSpec.streamLayout === 'video+audio')) throw Error('E_DELIVERY_AUDIO_LAYOUT')
  const assets = audioTracks.map((t) => identifyFile(t.src))
  if (!run.audio.sources || digestOf(assets) !== digestOf(run.audio.sources)) throw Error('E_DELIVERY_ASSET')
  const request: DeliveryRequest = {
    framesDir,
    fps: run.fps,
    audio: null,
    audioTracks,
    encodeSpec,
    target,
    outFile: '',
    grade: selection.film ? { cubeFile: selection.film.cubeFile } : null,
    delivery: {
      runId,
      nonce: randomUUID(),
      deliveryId: '',
      requestDigest: '',
      firstFrame: run.start,
      frameHashes: hashes,
      assets,
      grade: selection.film ? identifyFile(selection.film.cubeFile) : undefined,
      audioWindow: run.audio.window,
      selectionDigest: digestOf(selection),
      cueDigest: digestOf(run.audio)
    }
  }
  request.delivery.deliveryId = deliveryIdentity(request)
  const dir = folder(outDir, runId, request.delivery.deliveryId)
  request.outFile = join(dir, 'movie.mp4')
  request.delivery.requestDigest = requestDigest(request)
  mkdirSync(join(outDir, 'deliveries', runId), { recursive: true })
  mkdirSync(dir)
  // 合成目录由后期独占分配。只有核过真实合成回执才记入所属运行，交付侧不能自己提供这份关联。
  if (selection.kind === 'layers') {
    const registration = join(outDir, 'runs', run.nonce, request.delivery.deliveryId + '.json')
    writeFileSync(registration, JSON.stringify({ runId, framesDir, hashes }), { flag: 'wx' })
  }
  writeFileSync(join(dir, 'request.json'), JSON.stringify(request), { flag: 'wx' })
  return request
}

function verifyAcceptance(outDir: string, accepted: Accepted) {
  const { runId, receipt, checks } = accepted
  const { deliveryId } = receipt
  const dir = folder(outDir, runId, deliveryId)
  const run = loadRun(outDir, runId)
  const request: DeliveryRequest = JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8'))
  const binding = request.delivery
  const selection = run.selection
  // 轨道仅允许换增益，文件与时间逐项对照发布时保存的输入。不能只核对自报的映射摘要。
  const tracks = run.audio.audioTracks.map((t, i) => ({ ...t, gain: request.audioTracks?.[i]?.gain }))
  if (
    !binding ||
    run.version !== 2 ||
    !run.audio.sources ||
    request.fps !== run.fps ||
    request.audio !== null ||
    request.mixDurationSeconds !== undefined ||
    tracks.some((t) => typeof t.gain !== 'number' || !Number.isFinite(t.gain) || t.gain < 0) ||
    !request.audioTracks ||
    digestOf(request.audioTracks) !== digestOf(tracks) ||
    tracks.length > 0 !== (request.encodeSpec.streamLayout === 'video+audio') ||
    binding.firstFrame !== run.start ||
    binding.frameHashes.length !== run.end - run.start ||
    digestOf(binding.audioWindow) !== digestOf(run.audio.window) ||
    digestOf(binding.assets) !== digestOf(run.audio.sources) ||
    binding.grade?.sha256 !== selection.film?.sha256 ||
    binding.grade?.path !== selection.film?.cubeFile ||
    (selection.kind !== 'layers' &&
      (selection.framesDir !== request.framesDir || digestOf(selection.hashes) !== digestOf(binding.frameHashes))) ||
    binding.selectionDigest !== digestOf(run.selection) ||
    binding.cueDigest !== digestOf(run.audio) ||
    binding.runId !== runId ||
    binding.deliveryId !== deliveryId ||
    receipt.runId !== runId ||
    request.outFile !== join(dir, 'movie.mp4') ||
    receipt.media.path !== request.outFile ||
    receipt.requestDigest !== binding.requestDigest ||
    receipt.normalizationError ||
    digestOf(JSON.parse(readFileSync(join(dir, 'receipt.json'), 'utf8'))) !== digestOf(receipt)
  )
    throw Error('E_DELIVERY_RECEIPT: ' + deliveryId)
  verifyDeliveryRequest(request)
  if (selection.kind === 'layers') {
    checkLayerInputs(selection)
    const registration = join(outDir, 'runs', run.nonce, deliveryId + '.json')
    if (
      digestOf(JSON.parse(readFileSync(registration, 'utf8'))) !==
      digestOf({ runId, framesDir: request.framesDir, hashes: binding.frameHashes })
    )
      throw Error('E_DELIVERY_COMPOSITE')
  }
  for (const f of [receipt.media, receipt.clock, receipt.decodedFrames]) verifyFile(f)
  if (request.audioTracks?.length) {
    if (!receipt.decodedAudio || !receipt.mix || !receipt.muxInput) throw Error('E_DELIVERY_AUDIO')
    for (const f of [receipt.decodedAudio, receipt.mix, receipt.muxInput]) verifyFile(f)
  }
  if (
    !checks ||
    checks.runId !== runId ||
    checks.deliveryId !== deliveryId ||
    checks.receiptDigest !== digestOf(receipt) ||
    !checks.verdicts?.length ||
    !['frame-selection', 'media-clock', 'decoded-frames', 'audio-samples'].every((rule) =>
      checks.verdicts.some((v) => v.ruleId === rule)
    ) ||
    checks.verdicts.some(
      (v) => v.status !== 'pass' || !v.ruleId || !v.evidence || sha256Hex(readFileSync(v.evidence)) !== v.sha256
    )
  )
    throw Error('E_DELIVERY_CHECKS')
}

/** 独立验收使用一次性编排的真实回执。重发相同结果只读已有证据，不覆盖原索引。 */
export function acceptDelivery(outDir: string, accepted: Accepted) {
  if (!hasIssuedDeliveryChecks(accepted.checks)) throw Error('E_DELIVERY_CHECKS: original verification required')
  verifyAcceptance(outDir, accepted)
  const dir = folder(outDir, accepted.runId, accepted.receipt.deliveryId)
  const file = join(dir, 'accepted.json')
  const pending = join(dir, randomUUID() + '.tmp')
  const sealed = { accepted, digest: digestOf(accepted) }
  writeFileSync(pending, JSON.stringify(sealed), { flag: 'wx' })
  try {
    linkSync(pending, file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (digestOf(JSON.parse(readFileSync(file, 'utf8'))) !== digestOf(sealed))
      throw Error('E_DELIVERY_CONFLICT', { cause: error })
  } finally {
    rmSync(pending, { force: true })
  }
  return { deliveryId: accepted.receipt.deliveryId, receiptDigest: accepted.checks.receiptDigest }
}

export function queryDelivery(outDir: string, query: { runId: string; deliveryId?: string }) {
  const { runId, deliveryId } = query
  loadRun(outDir, runId)
  const base = join(outDir, 'deliveries', runId)
  const ids = deliveryId !== undefined ? [deliveryId] : existsSync(base) ? readdirSync(base).sort() : []
  return ids.map((id) => {
    const dir = folder(outDir, runId, id)
    if (!existsSync(dir)) throw Error('E_DELIVERY_UNKNOWN: ' + id)
    const path = join(dir, 'accepted.json')
    if (!existsSync(path)) return { deliveryId: id, status: 'pending' as const, path }
    try {
      const { accepted, digest }: { accepted: Accepted; digest: string } = JSON.parse(readFileSync(path, 'utf8'))
      if (digestOf(accepted) !== digest || accepted.receipt.deliveryId !== id || accepted.runId !== runId)
        throw Error('E_DELIVERY_CONFLICT')
      verifyAcceptance(outDir, accepted)
      return { deliveryId: id, status: 'accepted' as const, path, accepted }
    } catch (error) {
      return { deliveryId: id, status: 'invalid' as const, path, reason: String(error) }
    }
  })
}
