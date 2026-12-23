import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  countFrames,
  frameBoundary,
  mediaRate,
  measureAudio,
  mustRun,
  muxArgs,
  probeMedia
} from '@framegantry/postprocess'
import { film, optics } from './grade.mjs'
import { seconds, fps } from './src/flight.mjs'

const root = resolve(process.argv[2]),
  assembled = existsSync(join(root, 'assembly.json')),
  framesDir = join(root, assembled ? 'frames' : 'capture/frames'),
  out = join(root, 'release')
const load = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const receipt = load(assembled ? 'assembly.json' : 'receipt.json'),
  { times, path, shot } = load('flight.json')
const names = readdirSync(framesDir)
  .filter((x) => x.endsWith('.png'))
  .sort()
const n = seconds * fps
if (
  receipt.frames.count !== n ||
  names.length !== n ||
  times.length !== n ||
  times.some((t, i) => t !== i / fps || names[i] !== 'frame_' + String(i + 1).padStart(6, '0') + '.png')
)
  throw Error('expected full sequence')
const log = readFileSync(join(root, assembled ? 'views.log' : 'capture/hyperframes.log'), 'utf8')
const views = new Map()
const tracePrefix = '[Browser] estuary:pathTrace '
let traces = 0
for (const line of log.split('\n')) {
  if (line.startsWith(tracePrefix)) {
    if (line.trimEnd() !== tracePrefix + JSON.stringify(shot)) throw Error('inconsistent path trace evidence')
    traces++
  }
  const key = '__renderSdk:adopted-view '
  if (!line.includes(key)) continue
  const view = JSON.parse(line.split(key)[1])
  views.set(view.frame, view)
}
if (views.size !== n || traces < (assembled ? receipt.segments.length : 1))
  throw Error('missing camera or path trace evidence')
const route = path.map((p, i) => {
  const view = views.get(i)
  const [x, y, z] = view.matrix.slice(12, 15)
  if (Math.hypot(x - p.x, y - p.y, z - p.z) > 1e-5) throw Error('view diverged at ' + i)
  return { x, y, z }
})
const distance = route
  .slice(1)
  .reduce((a, p, i) => a + Math.hypot(p.x - route[i].x, p.y - route[i].y, p.z - route[i].z), 0)
mkdirSync(out, { recursive: true })
const outFile = join(out, 'Neon-Estuary.mp4')
const encodeSpec = { ...receipt.encodeSpec, streamLayout: 'video+audio' }
const args = muxArgs(
  { framesDir, audio: join(root, 'transit.wav'), encodeSpec, fps, outFile },
  frameBoundary(n, mediaRate(fps), 48000)
)
args.splice(
  -1,
  0,
  '-filter_threads',
  '5',
  '-vf',
  film,
  '-crf',
  '14',
  '-preset',
  'fast',
  '-threads',
  '9',
  '-b:a',
  '256k',
  '-metadata',
  'title=Neon Estuary / 霓虹港',
  '-movflags',
  '+faststart'
)
if (!process.argv.includes('--check-existing')) await mustRun('ffmpeg', args)
const probe = await probeMedia(outFile),
  audio = await measureAudio(outFile),
  frames = await countFrames(outFile)
const video = probe.streams.find((s) => s.codecType === 'video')
if (
  frames !== n ||
  video.width !== 1920 ||
  video.height !== 1080 ||
  audio.channels !== 2 ||
  audio.sampleRate !== 48000 ||
  audio.truePeakDbtp >= 0 ||
  Math.abs(probe.format.durationSec - seconds) > 0.001
)
  throw Error('invalid movie')
for (const [name, t] of [
  ['skyline', 0],
  ['flyby', 1.8],
  ['avenue', 9.13],
  ['transit', 11.13],
  ['gate', 17.98],
  ['harbour', 21.95]
]) {
  const input = join(framesDir, names[Math.round(t * fps)])
  await mustRun('ffmpeg', [
    '-y',
    '-i',
    input,
    '-filter_threads',
    '4',
    '-vf',
    optics,
    '-frames:v',
    '1',
    join(out, name + '.png')
  ])
}
const details = {
  runId: receipt.runId,
  segments: receipt.segments,
  frames,
  views: views.size,
  shot,
  distance,
  lowest: Math.min(...route.map((p) => p.y)),
  highest: Math.max(...route.map((p) => p.y)),
  probe,
  audio
}
writeFileSync(join(out, 'media.json'), JSON.stringify(details, null, 2))
console.log(details)
