/**
 * 组件验收片（每批 2 段，按需跑：npm run evidence:acceptance）。
 *
 * 设计 §9.3 要求「每批按通用形态选 2–3 个用法各出一段验收片」。既有证据只有契约矩阵
 * （两套主题 × 两种题材的裁决）与单帧目检，没有成片。本脚本用产品自己的 mp4 出片链路
 * （--format mp4）渲染，再把片子里三张关键帧解回来算 sha256——验收有实物，不是只有断言。
 *
 * 为什么独立脚本：10 段真渲染进 test:gates 会把门禁从分钟级推到十几分钟，而验收片是
 * 批次级留痕，不需要每次 CI 重出。片子在 out/acceptance-clips/（不进版本库），
 * 报告落在 components/registry/acceptance-clips.json（只存元数据与哈希，不含大文件）。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const OUT = 'out/acceptance-clips'
const FPS = 24
const FRAMES = 48
// 画幅跟组件自己的验收采样区域走：区域是按绝对矩形声明的，画幅小于区域的右/下边界时
// G20 会报 COL-EFFECT-BOUNDS（设计 §10.2「区域必须完全落在合成画面内」）。
// dom 组件在 320x240 就够；栅格与三维组件的区域到 440x280 / 620x340，必须用 640x360
// ——与契约矩阵（phaseP5b）用的画幅一致。
const DEFAULT_WIDTH = 320
const DEFAULT_HEIGHT = 240
const LARGE_WIDTH = 640
const LARGE_HEIGHT = 360

/** 五批各选 2 个代表性用法：覆盖版式 / 界面物料 / 栅格原子 / 三维镜头 / 动效与游戏读数。 */
const ENTRIES = [
  {
    batch: '批一 版式与叙事',
    id: 'b1-title-card',
    component: 'layout.title-card',
    theme: 'dark-grid',
    slots: { title: 'Frame Gantry', kicker: 'render sdk' }
  },
  {
    batch: '批一 版式与叙事',
    id: 'b1-line-series',
    component: 'dataviz.line-series',
    theme: 'light-editorial',
    slots: { series: [0.15, 0.4, 0.28, 0.62, 0.5, 0.82, 0.7, 0.95] }
  },
  {
    batch: '批二 界面物料',
    id: 'b2-window',
    component: 'layout.window',
    theme: 'dark-grid',
    slots: { title: 'build log', status: 'running' }
  },
  {
    batch: '批二 界面物料',
    id: 'b2-chat-panel',
    component: 'layout.chat-panel',
    theme: 'light-editorial',
    slots: { sender: 'guest', message: 'acceptance clip for batch two' }
  },
  {
    batch: '批三 栅格与印刷',
    id: 'b3-halftone',
    component: 'atom.halftone',
    theme: 'dark-grid',
    width: LARGE_WIDTH,
    height: LARGE_HEIGHT,
    slots: {}
  },
  {
    batch: '批三 栅格与印刷',
    id: 'b3-crt',
    component: 'atom.crt',
    theme: 'dark-grid',
    width: LARGE_WIDTH,
    height: LARGE_HEIGHT,
    slots: {}
  },
  {
    batch: '批四 三维对象与镜头',
    id: 'b4-product-stage',
    component: 'shot.product-stage',
    theme: 'dark-grid',
    width: LARGE_WIDTH,
    height: LARGE_HEIGHT,
    slots: {}
  },
  {
    batch: '批四 三维对象与镜头',
    id: 'b4-terrain-flyover',
    component: 'shot.terrain-flyover',
    theme: 'light-editorial',
    width: LARGE_WIDTH,
    height: LARGE_HEIGHT,
    slots: {}
  },
  {
    batch: '批五 动效与游戏画面',
    id: 'b5-hit-impact',
    component: 'effect.hit-impact',
    theme: 'dark-grid',
    slots: { intensity: 4 }
  },
  {
    batch: '批五 动效与游戏画面',
    id: 'b5-minimap',
    component: 'hud.minimap',
    theme: 'light-editorial',
    slots: { label: 'sector 3' }
  }
]

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

function projectFor(entry) {
  const project = {
    id: 'accept-' + entry.id,
    fps: FPS,
    width: entry.width ?? DEFAULT_WIDTH,
    height: entry.height ?? DEFAULT_HEIGHT,
    durationFrames: FRAMES,
    seed: 7,
    theme: { base: entry.theme },
    timeline: [
      {
        id: 'main',
        component: { id: entry.component, version: '1.0.0' },
        startFrame: 0,
        durationFrames: FRAMES,
        slots: entry.slots
      }
    ],
    encode: {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video'
    }
  }
  const dir = join(root, OUT, 'projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, entry.id + '.json')
  writeFileSync(file, JSON.stringify(project, null, 2) + '\n')
  return file
}

function probe(clip) {
  const res = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,r_frame_rate,nb_frames,pix_fmt',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      clip
    ],
    { encoding: 'utf8' }
  )
  if (res.status !== 0) throw new Error('ffprobe failed: ' + res.stderr)
  const parsed = JSON.parse(res.stdout)
  const s = parsed.streams[0]
  return {
    codec: s.codec_name,
    pixFmt: s.pix_fmt,
    width: s.width,
    height: s.height,
    fps: s.r_frame_rate,
    nbFrames: Number(s.nb_frames ?? 0),
    durationSeconds: Number(Number(parsed.format.duration).toFixed(3))
  }
}

/** 解回三张关键帧（首帧 / 中段 / 末段）并算 sha256：片子里真的有这些内容。 */
function keyframes(clip, id, frameIndexes) {
  const dir = join(root, OUT, id, 'keyframes')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const select = frameIndexes.map((n) => 'eq(n\\,' + n + ')').join('+')
  const res = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-i',
      clip,
      '-vf',
      'select=' + select,
      '-fps_mode',
      'passthrough',
      join(dir, 'frame_%03d.png')
    ],
    { encoding: 'utf8' }
  )
  if (res.status !== 0) throw new Error('ffmpeg extract failed: ' + res.stderr)
  const entries = []
  for (let i = 0; i < frameIndexes.length; i++) {
    const name = 'frame_' + String(i + 1).padStart(3, '0') + '.png'
    const buf = readFileSync(join(dir, name))
    entries.push({
      sourceFrame: frameIndexes[i],
      png: 'out/acceptance-clips/' + id + '/keyframes/' + name,
      sha256: sha256(buf)
    })
  }
  return entries
}

const report = []
for (const entry of ENTRIES) {
  if (only && entry.id !== only) continue
  const file = projectFor(entry)
  const outDir = join(root, OUT, entry.id)
  rmSync(outDir, { recursive: true, force: true })
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      file,
      '--out',
      outDir,
      '--format',
      'mp4',
      '--contract-tests',
      'components/registry/contract-tests.json',
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 1800000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  if (!line) throw new Error(entry.id + ': no JSON payload: ' + (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line)
  const mp4 = join(outDir, 'out.mp4')
  const clipPath = statSync(mp4, { throwIfNoEntry: false }) ? mp4 : join(outDir, 'deliver', 'out.mp4')
  const media = probe(clipPath)
  const verdicts = payload.verdicts.map((v) => ({ gateId: v.gateId, ruleId: v.ruleId, status: v.status }))
  const nonPass = verdicts.filter((v) => v.status !== 'pass').map((v) => v.gateId + '/' + v.ruleId + '=' + v.status)
  report.push({
    batch: entry.batch,
    componentId: entry.component,
    projectId: 'accept-' + entry.id,
    theme: entry.theme,
    clip: relative(root, clipPath),
    bytes: statSync(clipPath).size,
    clipSha256: sha256(readFileSync(clipPath)),
    media,
    keyframes: keyframes(clipPath, entry.id, [0, Math.floor(FRAMES / 2), FRAMES - 1]),
    nonPassVerdicts: nonPass
  })
  console.log(
    entry.id +
      ' ' +
      entry.component +
      ' ' +
      media.width +
      'x' +
      media.height +
      ' ' +
      media.durationSeconds +
      's ' +
      media.fps +
      ' ' +
      media.codec
  )
}

mkdirSync(join(root, OUT), { recursive: true })
const outFile = only
  ? join(root, OUT, 'report-' + only + '.json')
  : join(root, 'components/registry/acceptance-clips.json')
if (only) {
  writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), clips: report }, null, 2) + '\n')
} else {
  writeFileSync(
    join(root, OUT, 'report.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), clips: report }, null, 2) + '\n'
  )
  writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), clips: report }, null, 2) + '\n')
}
console.log('clips: ' + report.length)
