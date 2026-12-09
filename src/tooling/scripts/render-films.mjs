#!/usr/bin/env node
/**
 * 四条参考片的复刻工程与出片脚本（本次任务的唯一出片入口）。
 *
 * 用法：
 *   node src/tooling/scripts/render-films.mjs --emit                 # 只写 out/projects/*.json
 *   node src/tooling/scripts/render-films.mjs --film tidal --emit    # 写指定片
 *   node src/tooling/scripts/render-films.mjs --film tidal --render  # 写工程并渲染（png-sequence）
 *   node src/tooling/scripts/render-films.mjs --film tidal --render --format mp4
 *   node src/tooling/scripts/render-films.mjs --film tidal --render --head 30   # 只渲染前 N 帧
 *
 * 约定：
 *  - 每条片的工程都由本文件的表格生成，表里写的是「参考片第几秒到第几秒 ↔ 用了哪些组件」；
 *    生成物落在 out/projects/（out/ 已被 .gitignore 忽略）。
 *  - 参考视频只用于阅读结构，不抽帧进产物：本脚本不读参考视频，也不引用任何图片资产。
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../../..')
const OUT = join(ROOT, 'out/projects')
const CLI = join(ROOT, 'packages/sdk/cli/src/index.ts')

/** 段间溶解帧数：两段在时间线上重叠这么多帧，靠各自首尾的透明度坡完成过渡。 */
const BLEND = 6

// ── 片 A：潮汐 TIDAL SIGNAL（1280×720 / 24fps / 721 帧）────────────────────────────
const TIDAL_FPS = 24
const tidalSegments = [
  {
    name: 'splash',
    from: 0,
    to: 30,
    plate: { scheme: 'paper', density: 'fine' },
    figure: { mode: 'burst', tone: 'accent' },
    type: { text: '潮汐', mode: 'glitch', size: 'xl', align: 'center', kicker: 'TIDAL SIGNAL' },
    hud: { title: 'TIDAL SIGNAL', channel: 'CH.07 47.2 MHz', caption: 'OPENING MOVIE' }
  },
  {
    name: 'title',
    from: 30,
    to: 62,
    plate: { scheme: 'paper', density: 'fine' },
    type: { text: '潮汐', mode: 'solid', size: 'xl', align: 'center', kicker: 'TIDAL SIGNAL  OP 2:30' },
    hud: { title: 'TIDAL SIGNAL', channel: 'SIGNAL No.07', caption: 'FICTIONAL WORK' }
  },
  {
    name: 'radar',
    from: 62,
    to: 140,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'burst', tone: 'accent' },
    type: { text: '潮水退去之前有人在听', mode: 'vertical', size: 'm', align: 'right' },
    hud: { title: 'CH.07 47.2 MHz', channel: 'DEPTH 3,812 m', caption: 'LISTENING', scheme: 'ink' }
  },
  {
    name: 'portrait',
    from: 140,
    to: 168,
    plate: { scheme: 'ink', density: 'fine' },
    figure: { mode: 'portrait', tone: 'paper' },
    hud: { title: 'SUBJECT 07', channel: 'MAGENTA / INK', caption: 'PORTRAIT', scheme: 'ink' }
  },
  {
    name: 'eye',
    from: 168,
    to: 197,
    plate: { scheme: 'paper', density: 'fine' },
    figure: { mode: 'eye', tone: 'ink' },
    type: { text: 'EYE / MACRO', mode: 'solid', size: 'm', align: 'left', kicker: 'SCAN RING x3' }
  },
  {
    name: 'turn-01',
    from: 197,
    to: 227,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'silhouette', tone: 'paper', index: 1 },
    type: { text: '侧面', mode: 'vertical', size: 'm', align: 'left', kicker: 'SIDE 01/05' }
  },
  {
    name: 'turn-02',
    from: 227,
    to: 257,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'silhouette', tone: 'paper', index: 2 },
    type: { text: '背面', mode: 'vertical', size: 'm', align: 'left', kicker: 'BACK 02/05' }
  },
  {
    name: 'turn-03',
    from: 257,
    to: 288,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'silhouette', tone: 'paper', index: 3 },
    type: { text: '正面', mode: 'vertical', size: 'm', align: 'left', kicker: 'FRONT 03/05' }
  },
  {
    name: 'contact',
    from: 288,
    to: 317,
    plate: { scheme: 'ink', density: 'fine' },
    figure: { mode: 'tentacle', tone: 'accent' },
    type: { text: 'CONTACT', mode: 'solid', size: 'm', align: 'center', kicker: 'DEPTH 3,812 m' }
  },
  {
    name: 'chapter-01',
    from: 317,
    to: 336,
    plate: { scheme: 'paper', density: 'fine' },
    type: { text: '01', mode: 'halftone', size: 'xl', align: 'left', kicker: 'LISTEN  倾听' }
  },
  {
    name: 'chapter-02',
    from: 336,
    to: 356,
    plate: { scheme: 'paper', density: 'fine' },
    type: { text: '02', mode: 'halftone', size: 'xl', align: 'left', kicker: 'SCAN  扫描' }
  },
  {
    name: 'chapter-03',
    from: 356,
    to: 375,
    plate: { scheme: 'paper', density: 'fine' },
    type: { text: '03', mode: 'halftone', size: 'xl', align: 'left', kicker: 'DECODE  解析' }
  },
  {
    name: 'chapter-04',
    from: 375,
    to: 394,
    plate: { scheme: 'paper', density: 'fine' },
    type: { text: '04', mode: 'halftone', size: 'xl', align: 'left', kicker: 'ANSWER  回应' }
  },
  {
    name: 'chapter-05',
    from: 394,
    to: 413,
    plate: { scheme: 'paper', density: 'fine' },
    type: { text: '05', mode: 'halftone', size: 'xl', align: 'left', kicker: 'AWAKEN  觉醒' }
  },
  {
    name: 'hero-listen',
    from: 413,
    to: 459,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'burst', tone: 'accent', index: 1 },
    type: { text: '聆听', mode: 'halftone', size: 'xl', align: 'center', kicker: 'HERO // LISTEN' },
    hud: { title: 'BAR 12/18', channel: '47.2 MHz', caption: 'LISTEN', scheme: 'ink' }
  },
  {
    name: 'hero-decode',
    from: 459,
    to: 505,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'burst', tone: 'accent', index: 2 },
    type: { text: '解析', mode: 'halftone', size: 'xl', align: 'center', kicker: 'HERO // DECODE' },
    hud: { title: 'BAR 13/18', channel: '47.2 MHz', caption: 'DECODE', scheme: 'ink' }
  },
  {
    name: 'hero-answer',
    from: 505,
    to: 552,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'burst', tone: 'accent', index: 3 },
    type: { text: '回应', mode: 'halftone', size: 'xl', align: 'center', kicker: 'HERO // ANSWER' },
    hud: { title: 'BAR 14/18', channel: '47.2 MHz', caption: 'ANSWER', scheme: 'ink' }
  },
  {
    name: 'bands',
    from: 552,
    to: 590,
    plate: { scheme: 'ink', density: 'fine' },
    figure: { mode: 'bands', tone: 'paper' },
    type: { text: '觉醒', mode: 'solid', size: 'l', align: 'center', kicker: 'FIVE SIGNALS', anchor: 'bottom' }
  },
  {
    name: 'contact-2',
    from: 590,
    to: 634,
    plate: { scheme: 'ink', density: 'coarse' },
    figure: { mode: 'tentacle', tone: 'paper' },
    type: { text: 'CONTACT', mode: 'solid', size: 'm', align: 'center', kicker: '所有暗处都能听见' }
  },
  {
    name: 'ring',
    from: 634,
    to: 662,
    plate: { scheme: 'ink', density: 'fine' },
    figure: { mode: 'emblem', tone: 'paper' },
    type: { text: 'END FRAME', mode: 'solid', size: 'm', align: 'center' },
    hud: { title: 'END FRAME', channel: 'OP 2/30', caption: 'TIDAL SIGNAL', scheme: 'ink' }
  },
  {
    name: 'endcard',
    from: 662,
    to: 721,
    plate: { scheme: 'paper', density: 'fine' },
    figure: { mode: 'emblem', tone: 'accent' },
    type: { text: '潮汐信号', mode: 'solid', size: 'l', align: 'center', kicker: 'TIDAL SIGNAL  /  OPENING MOVIE' },
    hud: { title: '潮汐电台', channel: 'OP 2/30', caption: '所有声音都值得被听见' }
  }
]

function tidalProject() {
  const total = 721
  const timeline = []
  for (const seg of tidalSegments) {
    const first = timeline.length === 0
    const start = first ? seg.from : seg.from - BLEND
    const dur = seg.to - seg.from + (first ? 0 : BLEND * 2)
    const id = seg.name
    if (seg.plate) {
      timeline.push({
        id: id + '-plate',
        component: { id: 'shot.duotone-wash', version: '1.0.0' },
        startFrame: start,
        durationFrames: dur,
        slots: { scheme: seg.plate.scheme, density: seg.plate.density, frames: dur }
      })
    }
    if (seg.figure) {
      timeline.push({
        id: id + '-fig',
        component: { id: 'effect.halftone-figure', version: '1.0.0' },
        startFrame: start,
        durationFrames: dur,
        slots: {
          mode: seg.figure.mode,
          tone: seg.figure.tone || 'ink',
          index: seg.figure.index || 0,
          frames: dur
        }
      })
    }
    if (seg.type) {
      timeline.push({
        id: id + '-type',
        component: { id: 'layout.display-type', version: '1.0.0' },
        startFrame: start,
        durationFrames: dur,
        slots: {
          text: seg.type.text,
          mode: seg.type.mode,
          size: seg.type.size,
          align: seg.type.align,
          kicker: seg.type.kicker || '',
          // 字色跟着底走：墨底写纸色字，纸底写墨色字（同色叠同色在最早就撞上了）
          tone: seg.type.tone || (seg.plate && seg.plate.scheme === 'ink' ? 'paper' : 'ink'),
          anchor: seg.type.anchor || 'middle',
          frames: dur
        }
      })
    }
    if (seg.hud) {
      timeline.push({
        id: id + '-hud',
        component: { id: 'hud.telemetry-strip', version: '1.0.0' },
        startFrame: start,
        durationFrames: dur,
        slots: {
          title: seg.hud.title || '',
          channel: seg.hud.channel || '',
          caption: seg.hud.caption || '',
          scheme: seg.hud.scheme || 'paper',
          progress: Math.min(1, seg.from / total)
        }
      })
    }
  }
  return {
    id: 'tidal-signal-op',
    fps: TIDAL_FPS,
    width: 1280,
    height: 720,
    durationFrames: total,
    seed: 7031,
    theme: {
      base: 'light-editorial',
      overrides: {
        'color.accent': '#ff2d78',
        'color.muted': '#7d7683',
        'type.family.body': 'Noto Serif CJK SC'
      }
    },
    timeline
  }
}

// ── 片 B：海港遗迹飞越（1280×720 / 24fps / 759 帧）────────────────────────────────
function harborProject() {
  return {
    id: 'harbor-flyover',
    fps: 24,
    width: 1280,
    height: 720,
    durationFrames: 759,
    seed: 4412,
    theme: {
      base: 'light-editorial',
      overrides: {
        'color.surface': '#efe6d6',
        'color.text': '#2a2f36',
        'color.accent': '#bd6a4b',
        'color.muted': '#5f8fa8',
        'light.key.intensity': '1.35',
        'light.ambient.intensity': '0.62'
      }
    },
    timeline: [
      {
        id: 'main',
        component: { id: 'shot.harbor-flyover', version: '1.0.0' },
        startFrame: 0,
        durationFrames: 759,
        slots: {}
      }
    ]
  }
}

// ── 片 C：武侠水墨（1920×1080 / 30fps / 1072 帧）──────────────────────────────────
function inkProject() {
  return {
    id: 'ink-wuxia',
    fps: 30,
    width: 1920,
    height: 1080,
    durationFrames: 1072,
    seed: 1121,
    theme: {
      base: 'light-editorial',
      overrides: { 'color.accent': '#a8231b', 'light.key.intensity': '1.15' }
    },
    timeline: [
      {
        id: 'world',
        component: { id: 'shot.ink-landscape', version: '1.0.0' },
        startFrame: 0,
        durationFrames: 1072,
        slots: {}
      },
      {
        id: 'hud',
        component: { id: 'hud.telemetry-strip', version: '1.0.0' },
        startFrame: 0,
        durationFrames: 1072,
        slots: {
          title: '长坂桥',
          channel: '单骑救主',
          caption: '左键重击 / Shift 奔跑 / 空格跳跃',
          scheme: 'paper',
          progress: 0.35
        }
      },
      {
        id: 'title',
        component: { id: 'layout.display-type', version: '1.0.0' },
        startFrame: 1012,
        durationFrames: 60,
        slots: {
          text: '单骑救主',
          mode: 'veil',
          size: 'xl',
          align: 'center',
          kicker: '长坂坡 · 建安十三年',
          frames: 60
        }
      }
    ]
  }
}

// ── 片 D：手绘风飞行（1920×1080 / 30fps / 1002 帧）────────────────────────────────
function airProject() {
  return {
    id: 'airscape-flight',
    fps: 30,
    width: 1920,
    height: 1080,
    durationFrames: 1002,
    seed: 3319,
    theme: {
      base: 'light-editorial',
      overrides: {
        'color.surface': '#cfe6f2',
        'color.text': '#2b332a',
        'color.accent': '#d8452e',
        'color.muted': '#6f9e58',
        'post.bloom.strength': '0.8',
        'post.bloom.threshold': '0.5'
      }
    },
    timeline: [
      {
        id: 'main',
        component: { id: 'shot.airscape', version: '1.0.0' },
        startFrame: 0,
        durationFrames: 1002,
        slots: {}
      }
    ]
  }
}

/**
 * 门禁放行（只放行「宿主 lint 提示」，不放行任何内容判据）：
 * 21 段题序列必然生成 65 个时间线节点 → 合成文件 309 行，hyperframes 发 composition_file_too_large
 * 警告，而 G7 把不在白名单里的警告一律判 block → 渲染阶段被跳过（连帧都不出）。
 * 这是引擎侧的缺口，复刻时按 CLI 的 --force 通道放行，并把结果记为 unverified。
 */
const FORCES = {
  tidal: [
    {
      gateId: 'G7',
      reason:
        '复刻工程有 65 个时间线节点（21 段题序列），合成 HTML 309 行触发 hyperframes ' +
        'composition_file_too_large；该警告指的是合成文件体积，不是内容缺陷，按 CLI 放行通道放行'
    }
  ]
}

const FILMS = {
  tidal: { project: tidalProject, label: '潮汐 TIDAL SIGNAL' },
  harbor: { project: harborProject, label: '海港遗迹飞越' },
  ink: { project: inkProject, label: '武侠水墨' },
  air: { project: airProject, label: '手绘风飞行' }
}

function countFrames(dir) {
  if (!existsSync(dir)) return 0
  return readdirSync(dir).filter((f) => f.endsWith('.png')).length
}

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  if (i === -1) return fallback
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : true
}

const only = arg('film', null)

const doRender = process.argv.includes('--render')
const format = arg('format', 'png-sequence')
const head = arg('head', null)

/** 主题覆盖的原因表（G29 从 --override-reasons 读）：逐 token 说明为什么这个项目要改主题值。 */
const OVERRIDE_REASONS = {
  'color.accent': '参考片的主强调色不是主题默认值，按参考片主色重设（题序列为洋红、水墨为朱红、飞行为机翼红）',
  'color.muted': '参考片的中性色偏冷/偏暖，按场景主色重设',
  'color.surface': '参考片的纸／天空底色不是主题默认值，按画面底色重设',
  'color.text': '参考片的墨色／轮廓色按画面重设',
  'type.family.body': '题序列与题字需要中日文衬线体；主题默认 generic serif 在本机 lang=en 下解析成黑体（见缺口清单）',
  'light.key.intensity': '平涂水墨要去掉主光造成的明暗梯度，压主光提环境光',
  'light.ambient.intensity': '同上：环境光抬高让纸色接近留白',
  'post.bloom.strength': '手绘风画面需要明显的泛光（参考片逆光光晕），主题默认强度不足',
  'post.bloom.threshold': '同上：降低阈值让高光先于背景起晕'
}

mkdirSync(OUT, { recursive: true })

/** 分块渲染的块长：这台机器在并发复刻时，宿主渲染进程跑过 100 多帧就偶发 Target closed。 */
const CHUNK = 60

/**
 * 宿主渲染锁是「每用户一次一条渲染」：并发的复刻任务会互相排队。
 * 排队时宿主会一直等，等到 CLI 自己的看门狗把进程杀掉 → 帧数 0。
 * 所以在每次尝试前先等锁空出来（pid 不存活即视为陈旧锁）。
 */
const LOCK = join(process.env.HOME ?? '/root', '.cache/hyperframes/locks/render.lock')

function lockHeld() {
  if (!existsSync(LOCK)) return false
  try {
    const info = JSON.parse(readFileSync(LOCK, 'utf8'))
    if (!info || typeof info.pid !== 'number') return false
    process.kill(info.pid, 0)
    return true
  } catch {
    return false
  }
}

/** 阻塞等待：本进程没有 setTimeout，用子进程 sleep 实现（每秒一次，最多 waitSec 秒）。 */
function waitForLock(waitSec) {
  let waited = 0
  while (lockHeld() && waited < waitSec) {
    spawnSync('sleep', ['2'])
    waited += 2
  }
  return waited
}

/**
 * 把工程切成 [a,b) 的块：
 *  - 只保留与窗口相交的节点，startFrame 平移、durationFrames 裁剪
 *  - 每个节点的 offset 槽写「从节点第几帧开始」，组件内部仍按节点相对帧推进
 *    → 分块产物与整片渲染逐帧一致（不是「重新开始一段动画」）
 */
function sliceProject(project, a, b) {
  const timeline = []
  for (const node of project.timeline) {
    const start = node.startFrame
    const end = start + node.durationFrames
    if (end <= a || start >= b) continue
    const clipStart = Math.max(start, a)
    const clipEnd = Math.min(end, b)
    timeline.push(
      Object.assign({}, node, {
        startFrame: clipStart - a,
        durationFrames: clipEnd - clipStart,
        slots: Object.assign({}, node.slots, { offset: clipStart - start })
      })
    )
  }
  return Object.assign({}, project, { id: project.id + '-c' + a, durationFrames: b - a, timeline })
}

/** 与 packages/engine/postprocess/src/mux.ts 完全同一组 ffmpeg 参数（引擎没有「给现成帧序列封装」的入口）。 */
function muxLikeEngine(framesDir, fps, outFile) {
  const args = [
    '-hide_banner',
    '-nostats',
    '-y',
    '-framerate',
    String(fps),
    '-i',
    join(framesDir, 'frame_%06d.png'),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-x264-params',
    'colorprim=bt709:transfer=bt709:colormatrix=bt709',
    '-an',
    outFile
  ]
  const res = spawnSync('ffmpeg', args, { cwd: ROOT, stdio: 'inherit' })
  return res.status === 0
}

const ids = only ? [only] : Object.keys(FILMS)
for (const key of ids) {
  const film = FILMS[key]
  if (!film) {
    console.error('unknown film: ' + key)
    process.exit(2)
  }
  const project = film.project()
  const file = join(OUT, key + '.json')
  writeFileSync(file, JSON.stringify(project, null, 2) + '\n')
  const segs = key === 'tidal' ? tidalSegments.length : 1
  console.log(
    'emitted ' +
      file +
      '  (' +
      film.label +
      ', ' +
      project.width +
      '×' +
      project.height +
      ' @' +
      project.fps +
      'fps, ' +
      project.durationFrames +
      ' frames, ' +
      project.timeline.length +
      ' nodes, ' +
      segs +
      ' segments)'
  )
  if (!doRender) continue

  const total = head ? Number(head) : project.durationFrames
  const suffix = head ? '-head' + head : ''
  const outDir = join(ROOT, 'out/' + key + suffix)
  const framesDir = join(outDir, 'frames')
  rmSync(framesDir, { recursive: true, force: true })
  mkdirSync(framesDir, { recursive: true })

  const reasonsFile = join(OUT, key + '-override-reasons.json')
  const reasons = {}
  for (const n of Object.keys(project.theme.overrides ?? {}))
    reasons[n] = OVERRIDE_REASONS[n] ?? '按参考片画面重设该主题值'
  writeFileSync(reasonsFile, JSON.stringify(reasons, null, 2) + '\n')

  let assembled = 0
  for (let a = 0; a < total; a += CHUNK) {
    const b = Math.min(total, a + CHUNK)
    const slice = sliceProject(project, a, b)
    const sliceFile = join(OUT, key + suffix + '-chunk-' + String(a).padStart(5, '0') + '.json')
    writeFileSync(sliceFile, JSON.stringify(slice, null, 2) + '\n')
    const chunkOut = join(outDir, 'chunks/p' + String(a).padStart(5, '0'))
    let ok = false
    for (let attempt = 1; attempt <= 8 && !ok; attempt++) {
      const args = [
        '--experimental-strip-types',
        CLI,
        'render',
        '--project',
        sliceFile,
        '--out',
        chunkOut,
        '--format',
        'png-sequence',
        '--override-reasons',
        reasonsFile
      ]
      for (const force of FORCES[key] ?? []) args.push('--force', force.gateId, '--reason', force.reason)
      const waited = waitForLock(600)
      if (waited > 0) console.log('  chunk ' + a + ': 等宿主渲染锁 ' + waited + 's')
      const logFile = join(outDir, 'chunks', 'p' + String(a).padStart(5, '0') + '-attempt' + attempt + '.log')
      const res = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' })
      writeFileSync(logFile, (res.stdout ?? '') + (res.stderr ?? '') + '\n')
      const n = countFrames(join(chunkOut, 'frames'))
      ok = n >= b - a
      if (!ok) {
        const why = ((res.stdout ?? '') + (res.stderr ?? '')).match(/(Target closed|Render failed|E_[A-Z_]+|exit \d+)/g)
        console.log(
          '  chunk ' +
            a +
            ' 只出 ' +
            n +
            '/' +
            (b - a) +
            ' 帧，重试 ' +
            attempt +
            '（' +
            (why ?? []).join(',') +
            '，日志 ' +
            logFile +
            '）'
        )
        rmSync(join(chunkOut, 'frames'), { recursive: true, force: true })
      }
    }
    if (!ok) {
      console.error('chunk ' + a + ' 连续失败，停止')
      process.exit(3)
    }
    // 拼装：块内 frame_000001.. 映射到全局帧号
    const names = readdirSync(join(chunkOut, 'frames'))
      .filter((f) => f.endsWith('.png'))
      .sort()
    for (let i = 0; i < names.length; i++) {
      const global = a + i + 1
      copyFileSync(
        join(chunkOut, 'frames', names[i]),
        join(framesDir, 'frame_' + String(global).padStart(6, '0') + '.png')
      )
      assembled++
    }
    console.log('  chunk ' + a + '-' + b + ' ok（累计 ' + assembled + '/' + total + '）')
  }

  if (format === 'mp4') {
    const outFile = join(outDir, 'out.mp4')
    const ok = muxLikeEngine(framesDir, project.fps, outFile)
    console.log('mux ' + (ok ? 'ok' : 'failed') + ': ' + outFile)
  }
  console.log('done ' + key + ': ' + assembled + '/' + total + ' frames → ' + outDir)
}
