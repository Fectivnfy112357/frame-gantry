import { writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  muxArgs,
  mustRun,
  measureAudio,
  probeMedia,
  countFrames,
  frameBoundary,
  mediaRate
} from '@framegantry/postprocess'
const base = dirname(fileURLToPath(import.meta.url))
const root = resolve(process.argv[2]),
  fps = 24
const receipt = JSON.parse(readFileSync(join(root, 'receipt.json'), 'utf8'))
const framesDir = join(root, 'picture', 'frames')
const names = readdirSync(framesDir)
  .filter((s) => s.endsWith('.png'))
  .sort()
const n = names.length
const preview = process.argv.includes('--proof')
if (
  n !== receipt.frames.count ||
  (!preview && n !== 720) ||
  names.some((s, i) => s !== 'frame_' + String(i + 1).padStart(6, '0') + '.png')
)
  throw Error('Invalid frame sequence')
const high = process.argv.includes('--native')
const width = high ? 3200 : 1920,
  height = (width * 9) / 16
const title = preview ? 'proof' : high ? 'VEYRA-PULSE-01-Engine-3200' : 'VEYRA-PULSE-01-Engine'
const outFile = join(base, title + '.mp4')
const spec = { ...receipt.encoder, streamLayout: 'video+audio' }
const samples = frameBoundary(n, mediaRate(fps), 48000)
const args = muxArgs({ framesDir, audio: join(base, 'pulse.wav'), encodeSpec: spec, fps, outFile }, samples)
const params = [
  '-vf',
  'scale=' + width + ':' + height + ':flags=spline+accurate_rnd+full_chroma_int:out_color_matrix=bt709',
  '-crf',
  high ? '16' : '14',
  '-threads',
  '10',
  '-preset',
  'medium',
  '-b:a',
  '256k',
  '-movflags',
  '+faststart',
  '-metadata',
  'title=VEYRA  /  PULSE 01',
  '-metadata',
  'comment=Original 3D product film • FrameGantry'
]
args.splice(-1, 0, ...params)
await mustRun('ffmpeg', args)
const probe = await probeMedia(outFile),
  audio = await measureAudio(outFile),
  frames = await countFrames(outFile)
const details = { runId: receipt.runId, exposure: receipt.exposure, shots: 10, frames, probe, audio }
console.log(details)
writeFileSync(join(base, title + '.json'), JSON.stringify(details, null, 2))
const image = probe.streams.find((s) => s.codecType === 'video')
if (
  frames !== n ||
  image.width !== width ||
  image.height !== height ||
  audio.channels !== 2 ||
  audio.sampleRate !== 48000 ||
  audio.truePeakDbtp >= 0 ||
  Math.abs(probe.format.durationSec - n / fps) > 0.001
)
  throw Error('Output does not match source')
