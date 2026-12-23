import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { digestOf, OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { issueDeliveryChecks, type DeliveryChecks } from '@framegantry/schema/internal'
import {
  verifyDeliveryRequest,
  verifyFile,
  identifyFile,
  frameBoundary,
  mediaRate,
  mustRun,
  mixAudioFile,
  normalizeAudio,
  mux,
  type DeliveryRequest,
  type MediaReceipt
} from '@framegantry/postprocess'
import { checkDecodedFrames, checkPresentation, checkPulses, type PulseExpectation } from '@framegantry/validator'
import { verdictFile } from '../evidence-file.ts'

async function decode(path: string, audio: boolean) {
  const args = ['-v', 'error', '-xerror', '-copyts', '-i', path]
  const format = audio
    ? ['-map', '0:a:0', '-f', 'f32le']
    : ['-map', '0:v:0', '-fps_mode', 'passthrough', '-f', 'framehash', '-hash', 'sha256']
  const data: Buffer[] = []
  await mustRun('ffmpeg', [...args, ...format, 'pipe:1'], { onBytes: (chunk) => data.push(chunk) })
  return Buffer.concat(data)
}

function match(expected: Buffer, actual: Buffer, field: string) {
  if (!expected.equals(actual)) throw Error('E_DELIVERY_CONTENT: ' + field)
}

/** 对真实文件重新探测和解码。重建成片用于检查对应关系，脉冲的位置及允许误差由调用方另外提供。 */
export async function verifyDelivery(
  input: DeliveryRequest,
  received: MediaReceipt,
  options: { pulses?: readonly PulseExpectation[] } = {}
): Promise<DeliveryChecks> {
  const request = structuredClone(input),
    receipt = structuredClone(received),
    pulses = structuredClone(options.pulses ?? [])
  const { delivery, fps, outFile, framesDir, encodeSpec, target } = request
  const { runId, deliveryId, frameHashes, audioWindow } = delivery
  const dir = mkdtempSync(join(dirname(outFile), 'verification-'))
  // 交付目录已含两个完整摘要。让重编码暂存与核验证据并列，避免 Windows 下再叠一层长路径。
  const tmp = mkdtempSync(join(dirname(outFile), 'scratch-'))
  const identity = { runId, deliveryId, receiptDigest: digestOf(receipt) }
  const verdicts: DeliveryChecks['verdicts'] = []
  const checked = async (rule: string, fn: () => unknown) => {
    try {
      verdicts.push(verdictFile(dir, identity, rule, await fn()))
    } catch (error) {
      verdicts.push(verdictFile(dir, identity, rule, null, error))
    }
  }
  const count = frameHashes.length
  const tracks = request.audioTracks ?? []
  const rate = mediaRate(fps)
  const samples = frameBoundary(count, rate, OUTPUT_SAMPLE_RATE)
  const hasAudio = tracks.length > 0
  let channels: number | undefined
  let decodedSamples = 0
  try {
    await checked('frame-selection', () => {
      verifyDeliveryRequest(request)
      if (
        receipt.requestDigest !== delivery.requestDigest ||
        receipt.deliveryId !== deliveryId ||
        receipt.runId !== runId ||
        outFile !== receipt.media.path ||
        request.audio !== null ||
        !count ||
        samples !== audioWindow.samples
      )
        throw Error('E_DELIVERY_BINDING')
      verifyFile(receipt.media)
      return {
        count,
        firstFrame: delivery.firstFrame,
        framesDir,
        selectionDigest: delivery.selectionDigest,
        frameHashes
      }
    })
    if (verdicts[0]!.status !== 'pass') return issueDeliveryChecks({ ...identity, verdicts })
    await checked('media-clock', async () => {
      verifyFile(receipt.clock)
      const { stdout } = await mustRun('ffprobe', [
        '-v',
        'error',
        '-show_streams',
        '-show_packets',
        '-of',
        'json',
        outFile
      ])
      const probe = JSON.parse(stdout)
      if (digestOf(probe) !== digestOf(JSON.parse(readFileSync(receipt.clock.path, 'utf8'))))
        throw Error('E_DELIVERY_CLOCK')
      const result = checkPresentation(probe, rate, count, hasAudio ? samples : null)
      channels = result.audio?.channels
      decodedSamples = result.decodedSamples
      return result
    })
    let reference: Promise<string> | undefined
    const reconstruct = async () => {
      let audio: string | null = null
      if (hasAudio) {
        if (!receipt.mix || !receipt.muxInput || receipt.normalizationError) throw Error('E_DELIVERY_MIX')
        verifyFile(receipt.mix)
        verifyFile(receipt.muxInput)
        const mix = await mixAudioFile(tracks, samples / OUTPUT_SAMPLE_RATE, join(tmp, 'mix.wav'))
        if (identifyFile(mix).sha256 !== receipt.mix.sha256 || receipt.mix.samples !== samples)
          throw Error('E_DELIVERY_MIX')
        audio = mix
        if (target.lufs !== null || target.truePeakDbtp !== null) {
          audio = join(tmp, 'normalized.wav')
          await normalizeAudio(mix, audio, target)
        }
        if (identifyFile(audio).sha256 !== receipt.muxInput.sha256) throw Error('E_DELIVERY_MUX_INPUT')
      }
      return mux({
        framesDir,
        fps,
        audio,
        encodeSpec,
        outFile: join(tmp, 'reference.mp4'),
        lutCube: request.grade?.cubeFile ?? null
      })
    }
    await checked('decoded-frames', async () => {
      verifyFile(receipt.decodedFrames)
      const actual = await decode(outFile, false)
      match(readFileSync(receipt.decodedFrames.path), actual, 'decoded frame receipt')
      const expected = await decode(await (reference ??= reconstruct()), false)
      return checkDecodedFrames(expected.toString(), actual.toString(), count)
    })
    await checked('audio-samples', async () => {
      if (!hasAudio) {
        if (receipt.decodedAudio || receipt.mix || receipt.muxInput || pulses.length)
          throw Error('unexpected audio evidence')
        return { tracks: 0 }
      }
      const pcm = receipt.decodedAudio
      if (
        !pcm ||
        !channels ||
        pcm.sampleRate !== OUTPUT_SAMPLE_RATE ||
        channels !== pcm.channels ||
        pcm.samples !== decodedSamples ||
        pcm.format !== 'f32le' ||
        pcm.samples * channels * 4 !== pcm.bytes
      )
        throw Error('E_DELIVERY_DECODED_AUDIO')
      verifyFile(pcm)
      const actual = await decode(outFile, true)
      match(readFileSync(pcm.path), actual, 'decoded PCM receipt')
      match(await decode(await (reference ??= reconstruct()), true), actual, 'decoded track')
      const values = new Float32Array(actual.buffer, actual.byteOffset, actual.byteLength / 4)
      return {
        tracks: tracks.length,
        samples,
        channels,
        cueDigest: delivery.cueDigest,
        decodedSamples,
        timing: pulses.length ? 'specified pulse windows only' : 'unknown: no pulse reference or threshold',
        pulses: checkPulses(values, channels, samples, pulses)
      }
    })
    return issueDeliveryChecks({ ...identity, verdicts })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
