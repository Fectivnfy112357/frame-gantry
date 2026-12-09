/**
 * 分段出片：把一条长片切成若干段（每段 < 45s，绕开 stall 看门狗），
 * 段内把时间偏移写进组件槽位，保证「分段的第 0 帧」与「整片的第 a 帧」画面完全一致；
 * 最后把 PNG 序列拼回一条并交给 ffmpeg 编码（与引擎 postprocess 同样的参数）。
 *
 * 为什么必须分段：单次渲染到约 45 秒就被 G15 的 stall 看门狗 SIGTERM（帧是缓冲后一次落盘的，
 * 帧目录 mtime 在渲染期间不动）。这条限制与分辨率无关：640x360 与 1920x1080 都在 46 秒被杀。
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

// 切点只落在「实例开始帧」上：跨段截断会重置组件自己的动画相位。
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
const framesDir = join(outDir, 'frames')
rmSync(framesDir, { recursive: true, force: true })
mkdirSync(framesDir, { recursive: true })

let written = 0
for (const [a, b] of chunks) {
  const len = b - a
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
  const dir = join(outDir, 'chunks', 'p' + String(a).padStart(5, '0'))
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'project.json')
  writeFileSync(file, JSON.stringify(chunkProject, null, 2) + '\n')
  const res = spawnSync(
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
      // 分段是技术产物：硬切点在整片工程里声明，分段把拍首重定位到 0 会让 G19 判「声明了却看不到切」。
      // 这里显式记一条 forced 留痕，不带它整段会被 G19 拦掉。
      '--force',
      'G19',
      '--reason',
      'segmented render: cut declarations are authored on the whole film, the chunk re-bases beat starts to frame 0'
    ],
    { cwd: root, encoding: 'utf8', timeout: 600000 }
  )
  const got = existsSync(join(dir, 'frames')) ? readdirSync(join(dir, 'frames')).length : 0
  process.stdout.write('chunk ' + a + '..' + b + ' frames=' + got + '/' + len + '\n')
  if (got !== len) {
    process.stderr.write(
      'chunk failed: ' +
        a +
        '..' +
        b +
        ' (exit ' +
        res.status +
        ')\n' +
        (res.stdout || '').slice(-800) +
        (res.stderr || '').slice(-800) +
        '\n'
    )
    process.exit(1)
  }
  for (let i = 0; i < len; i++) {
    copyFileSync(
      join(dir, 'frames', 'frame_' + String(i + 1).padStart(6, '0') + '.png'),
      join(framesDir, 'frame_' + String(a + i + 1).padStart(6, '0') + '.png')
    )
    written += 1
  }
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
