import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { digestOf, OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { countSequenceFrames, verifyFinalClock } from './mux.ts'
import { mustRun, toolVersion } from './ffmpeg.ts'
import type { PostprocessInput } from './index.ts'

export type MediaFile = { path: string; sha256: string; bytes: number }
export type DeliveryBinding = {
  nonce: string
  runId: string
  deliveryId: string
  requestDigest: string
  firstFrame: number
  frameHashes: string[]
  assets: MediaFile[]
  grade?: MediaFile
  audioWindow: { from: number; to: number; samples: number; endAdjustment: number }
  selectionDigest: string
  cueDigest: string
}
type Pcm = MediaFile & { format: string; sampleRate: number; samples: number; channels: number }
export type MediaReceipt = {
  runId: string
  deliveryId: string
  requestDigest: string
  media: MediaFile
  clock: MediaFile
  decodedFrames: MediaFile
  decodedAudio?: Pcm
  mix?: Pcm
  muxInput?: Pcm
  normalizationError: string | null
  ffmpeg: string
  ffprobe: string
}

export function identifyFile(path: string): MediaFile {
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(65536)
  const fd = openSync(path, 'r')
  let bytes = 0
  try {
    for (;;) {
      const n = readSync(fd, buffer)
      if (!n) break
      bytes += n
      hash.update(buffer.subarray(0, n))
    }
  } finally {
    closeSync(fd)
  }
  return { path, sha256: hash.digest('hex'), bytes }
}
export function verifyFile(file: MediaFile) {
  if (
    !file ||
    digestOf(identifyFile(file.path)) !== digestOf({ path: file.path, sha256: file.sha256, bytes: file.bytes })
  )
    throw Error('E_DELIVERY_FILE: ' + file?.path)
}

export type DeliveryRequest = PostprocessInput & { delivery: DeliveryBinding }
/** 输出目录从 ID 导出。除该目录及自身以外，请求的每个输入都参与身份，包括独立封装次数。 */
export function deliveryIdentity(request: DeliveryRequest) {
  return digestOf({
    ...request,
    outFile: undefined,
    delivery: { ...request.delivery, deliveryId: undefined, requestDigest: undefined }
  })
}
export function requestDigest(request: DeliveryRequest) {
  const { delivery, ...input } = request
  return digestOf({ ...input, delivery: { ...delivery, requestDigest: undefined } })
}
export function verifyDeliveryRequest(request: DeliveryRequest, verifyFrames = true) {
  const { delivery, framesDir, audioTracks, grade, outFile } = request
  const dir = dirname(outFile)
  if (
    !delivery ||
    deliveryIdentity(request) !== delivery.deliveryId ||
    requestDigest(request) !== delivery.requestDigest ||
    digestOf(JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8'))) !== digestOf(request)
  )
    throw Error('E_DELIVERY_REQUEST')
  if ((audioTracks?.length ?? 0) !== delivery.assets.length) throw Error('E_DELIVERY_TRACKS')
  for (const [i, file] of delivery.assets.entries()) {
    if (audioTracks?.[i]?.src !== file.path) throw Error('E_DELIVERY_TRACKS')
    verifyFile(file)
  }
  if (grade?.cubeFile !== delivery.grade?.path) throw Error('E_DELIVERY_GRADE')
  if (delivery.grade) verifyFile(delivery.grade)
  if (verifyFrames) {
    if (countSequenceFrames(framesDir) !== delivery.frameHashes.length) throw Error('E_DELIVERY_FRAMES')
    for (const [i, hash] of delivery.frameHashes.entries()) {
      const frame = join(framesDir, 'frame_' + String(i + 1).padStart(6, '0') + '.png')
      if (identifyFile(frame).sha256 !== hash) throw Error('E_DELIVERY_FRAMES: ' + frame)
    }
  }
}

async function savePcm(input: string, path: string): Promise<Pcm> {
  copyFileSync(input, path)
  const result = await mustRun('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_name,sample_rate,channels,time_base,duration_ts',
    '-of',
    'json',
    path
  ])
  const stream = JSON.parse(result.stdout).streams[0]
  if (
    !/^pcm_/.test(stream.codec_name) ||
    !Number.isSafeInteger(stream.channels) ||
    stream.time_base !== '1/' + stream.sample_rate ||
    !Number.isSafeInteger(stream.duration_ts)
  )
    throw Error('E_DELIVERY_PCM: ' + path)
  return {
    ...identifyFile(path),
    sampleRate: Number(stream.sample_rate),
    channels: stream.channels,
    samples: stream.duration_ts,
    format: stream.codec_name
  }
}

/** 记录送入封装前后的不同数据。原始流时间和编码器预滚信息由 ffprobe 给出，独立解码不移动原点。 */
export async function recordMedia(
  request: DeliveryRequest,
  mix: string | null,
  muxInput: string | null,
  normalizationError: string | null
): Promise<MediaReceipt> {
  verifyDeliveryRequest(request)
  const { outFile, fps, delivery } = request
  const { runId, deliveryId, requestDigest, frameHashes } = delivery
  const dir = dirname(outFile)
  await verifyFinalClock(outFile, fps, frameHashes.length, !!mix)
  const ffmpeg = await toolVersion('ffmpeg'),
    ffprobe = await toolVersion('ffprobe')
  if (!ffmpeg || !ffprobe) throw Error('E_DELIVERY_TOOLS')
  const probe = await mustRun('ffprobe', ['-v', 'error', '-show_streams', '-show_packets', '-of', 'json', outFile])
  const clock = join(dir, 'clock.json')
  writeFileSync(clock, probe.stdout, { flag: 'wx' })
  const decodedFrames = join(dir, 'decoded.framehash')
  const decode = ['-v', 'error', '-xerror', '-copyts', '-i', outFile]
  await mustRun('ffmpeg', [
    ...decode,
    '-map',
    '0:v:0',
    '-fps_mode',
    'passthrough',
    '-f',
    'framehash',
    '-hash',
    'sha256',
    decodedFrames
  ])
  if (
    readFileSync(decodedFrames, 'utf8')
      .split('\n')
      .filter((s) => s && s[0] !== '#').length !== frameHashes.length
  )
    throw Error('E_DELIVERY_DECODE')
  const receipt: MediaReceipt = {
    runId,
    deliveryId,
    requestDigest,
    ffmpeg,
    ffprobe,
    media: identifyFile(outFile),
    clock: identifyFile(clock),
    decodedFrames: identifyFile(decodedFrames),
    normalizationError
  }
  if (mix && muxInput) {
    receipt.mix = await savePcm(mix, join(dir, 'mix.wav'))
    receipt.muxInput = await savePcm(muxInput, join(dir, 'mux-input.wav'))
    const decoded = join(dir, 'decoded.f32le')
    await mustRun('ffmpeg', [...decode, '-map', '0:a:0', '-f', 'f32le', decoded])
    const file = identifyFile(decoded)
    const audio = JSON.parse(probe.stdout).streams.find((s: { codec_type: string }) => s.codec_type === 'audio')
    const samples = file.bytes / 4 / audio.channels
    if (
      !Number.isSafeInteger(samples) ||
      samples < delivery.audioWindow.samples ||
      receipt.mix.samples !== delivery.audioWindow.samples
    )
      throw Error('E_DELIVERY_PCM: insufficient samples')
    receipt.decodedAudio = {
      ...file,
      channels: audio.channels,
      samples,
      sampleRate: OUTPUT_SAMPLE_RATE,
      format: 'f32le'
    }
  }
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify(receipt), { flag: 'wx' })
  return receipt
}
