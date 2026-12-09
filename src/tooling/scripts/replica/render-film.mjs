/**
 * 分段出片：把一条长片切成若干段，再拼回一条 PNG 序列并交给 ffmpeg 编码。
 *
 * 为什么要分段：单次渲染会被 G15 的 stall 看门狗杀掉（帧是缓冲后一次落盘的，渲染期间帧目录 mtime 不动），
 * 实测 640x360 在 46.0s / 1046 帧被杀、1920x1080 在 43.8s / 795 帧被杀；Chrome 端还会偶发更早的
 * "Target closed"（本次 428 帧的段在 17.8s / 270 帧崩过一次）。所以这里做三件事：
 *   1) 已完成的分段直接复用（幂等，重跑不白渲）；
 *   2) 单段失败重试 3 次；
 *   3) 仍失败就把这段对半拆开继续（拆分安全：组件按 offset 槽位算全局帧，相位不依赖分段起点）。
 * 段内的偏移写在槽位里，保证「分段第 0 帧」= 「整片第 a 帧」。
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../../../', import.meta.url)))
const argv = process.argv.slice(2)
const arg = (name, dflt) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt)

const projectPath = resolve(root, arg('--project'))
const outDir = resolve(root, arg('--out'))
const chunkMax = Number(arg('--chunk', '520'))
const crf = arg('--crf', '18')

const project = JSON.parse(readFileSync(projectPath, 'utf8'))
const total = project.durationFrames

const cuts = new Set([0, total])
for (const n of project.timeline) cuts.add(Math.min(total, Math.max(0, n.startFrame)))
const marks = [...cuts].sort((a, b) => a - b)

const chunks = []
let start = 0
for (let i = 1; i < marks.length; i++) {
  const end = marks[i]
  if (end - start > chunkMax) {
    chunks.push([start, marks[i - 1]])
    start = marks[i - 1]
  }
}
chunks.push([start, total])

mkdirSync(outDir, { recursive: true })

function chunkDir(a) {
  return join(outDir, 'chunks', 'p' + String(a).padStart(5, '0'))
}

function framesIn(dir) {
  const f = join(dir, 'frames')
  return existsSync(f) ? readdirSync(f).length : 0
}

const rendered = []

function renderRange(a, b, depth) {
  const len = b - a
  const dir = chunkDir(a)
  if (framesIn(dir) === len) {
    process.stdout.write('reuse   ' + a + '..' + b + '\n')
    rendered.push([a, b])
    return true
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    const timeline = []
    for (const n of project.timeline) {
      const s = n.startFrame
      const e = s + n.durationFrames
      if (e <= a || s >= b) continue
      const slots = Object.assign({}, n.slots)
      slots.offset = Number(slots.offset || 0) + a
      timeline.push({
        id: n.id,
        component: n.component,
        startFrame: Math.max(0, s - a),
        durationFrames: Math.min(e, b) - Math.max(s, a),
        slots: slots
      })
    }
    const chunkProject = Object.assign({}, project, {
      id: project.id + '-part' + String(a).padStart(5, '0'),
      durationFrames: len,
      timeline: timeline
    })
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'project.json')
    writeFileSync(file, JSON.stringify(chunkProject, null, 2) + '\n')
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        'packages/sdk/cli/src/index.ts',
        'render',
        '--project',
        file,
        '--out',
        dir,
        '--workers',
        '1',
        '--force',
        'G19',
        '--reason',
        'segmented render: cut declarations are authored on the whole film, the chunk re-bases beat starts'
      ],
      { cwd: root, encoding: 'utf8', timeout: 600000 }
    )
    // 帧落盘晚于进程退出（host 在收尾时才 flush），这里等目录稳定再判定，避免把「已完成」当失败重来。
    let got = framesIn(dir)
    for (let w = 0; w < 40 && got !== len; w++) {
      const t0 = Date.now()
      while (Date.now() - t0 < 250) {
        /* 等 host flush */
      }
      got = framesIn(dir)
    }
    process.stdout.write('chunk   ' + a + '..' + b + ' frames=' + got + '/' + len + ' try=' + attempt + '\n')
    if (got === len) {
      rendered.push([a, b])
      return true
    }
  }
  if (len > 96 && depth < 3) {
    const mid = a + Math.floor(len / 2)
    process.stdout.write('split   ' + a + '..' + b + ' at ' + mid + '\n')
    return renderRange(a, mid, depth + 1) && renderRange(mid, b, depth + 1)
  }
  return false
}

let ok = true
for (const [a, b] of chunks) {
  if (!renderRange(a, b, 0)) {
    ok = false
    break
  }
}
if (!ok) {
  process.stderr.write('render failed\n')
  process.exit(1)
}

const framesDir = join(outDir, 'frames')
rmSync(framesDir, { recursive: true, force: true })
mkdirSync(framesDir, { recursive: true })
let written = 0
for (let i = 1; i <= total; i++) {
  const seg = rendered.filter((c) => i > c[0] && i <= c[1]).pop()
  if (!seg) continue
  const src = join(chunkDir(seg[0]), 'frames', 'frame_' + String(i - seg[0]).padStart(6, '0') + '.png')
  if (!existsSync(src)) continue
  copyFileSync(src, join(framesDir, 'frame_' + String(i).padStart(6, '0') + '.png'))
  written += 1
}
if (written !== total) {
  process.stderr.write('missing frames: ' + written + '/' + total + '\n')
  process.exit(1)
}

const mp4 = join(outDir, 'out.mp4')
const enc = spawnSync(
  'ffmpeg',
  [
    '-v',
    'error',
    '-y',
    '-framerate',
    String(project.fps),
    '-i',
    join(framesDir, 'frame_%06d.png'),
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    crf,
    '-pix_fmt',
    'yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-movflags',
    '+faststart',
    mp4
  ],
  { encoding: 'utf8' }
)
if (enc.status !== 0) {
  process.stderr.write('ffmpeg failed: ' + (enc.stderr || '') + '\n')
  process.exit(1)
}
process.stdout.write('frames=' + written + ' mp4=' + mp4 + '\n')
