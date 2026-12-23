import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { countFrames, measureAudio, mustRun, probeMedia } from '@framegantry/postprocess'
import { run } from '../../scripts/example-runner.mjs'
import { renderPreview } from './preview.mjs'
import { fps, seconds } from './src/flight.mjs'
import { draftGrade } from './grade.mjs'

const stride = 4
const rate = fps / stride
const shot = { width: 960, height: 540, samples: 8, bounces: 4 }

// 轮流分配相邻时刻，让每个浏览器都分到一部分高开销街景。
// 保留原始 60 Hz 时钟，声音、交通和相机继续使用相同的绝对时刻。
export function draftPlan(args) {
  const { values } = parseArgs({ args, options: { workers: { type: 'string', default: '3' } } })
  if (!/^[1-3]$/.test(values.workers)) throw Error('预览并行数 --workers 可选 1、2 或 3')
  const groups = Array.from({ length: Number(values.workers) }, () => [])
  for (let i = 0; i < seconds * rate; i++) groups[i % groups.length].push(i * stride)
  return groups
}

export async function captureDraft(work, groups) {
  const frames = join(work, 'frames')
  mkdirSync(frames)
  const output = (frame) => join(frames, 'frame_' + String(frame / stride).padStart(4, '0') + '.png')
  await Promise.all(
    groups.map((list, i) => renderPreview(work, shot, list, { root: join(work, 'preview-' + i), output }))
  )
  copyFileSync(join(work, 'preview-0', 'flight.json'), join(work, 'flight.json'))
  return frames
}

export async function renderDraft(work, groups) {
  const frames = await captureDraft(work, groups)
  run('examples/estuary/sound.py', [work])
  console.log(await encodeDraft(work, frames))
}

export async function encodeDraft(work, frames) {
  const out = join(work, 'Neon-Estuary-draft.mp4')
  const { width, height } = shot
  await mustRun('ffmpeg', [
    '-v',
    'error',
    '-n',
    '-framerate',
    String(rate),
    '-i',
    join(frames, 'frame_%04d.png'),
    '-i',
    join(work, 'transit.wav'),
    '-filter_threads',
    '5',
    '-vf',
    draftGrade(width, height),
    '-c:v',
    'libx264',
    '-crf',
    '16',
    '-preset',
    'fast',
    '-colorspace',
    'bt709',
    '-c:a',
    'aac',
    '-b:a',
    '256k',
    '-movflags',
    '+faststart',
    out
  ])
  const probe = await probeMedia(out)
  const v = probe.streams.find((s) => s.codecType === 'video')
  const audio = await measureAudio(out)
  if (
    (await countFrames(out)) !== seconds * rate ||
    v?.avgFrameRate !== rate + '/1' ||
    v.width !== width ||
    v.height !== height ||
    audio.channels !== 2 ||
    audio.sampleRate !== 48000 ||
    audio.truePeakDbtp >= 0 ||
    Math.abs(probe.format.durationSec - seconds) > 0.001
  )
    throw Error('预览影片的帧数、画幅、时钟或音轨异常')
  return out
}
