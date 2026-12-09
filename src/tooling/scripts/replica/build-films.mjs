/**
 * 三条参考片的复刻工程生成器（只读参考片，不取它的任何像素）。
 *
 * 这个脚本只做一件事：把「结构对照表里的每一拍」写成引擎的 ProjectInput JSON。
 * 量化取舍、渲染命令、比对事实都写在 out/agent-A-report.md 里。
 *
 * 用法：node src/tooling/scripts/replica/build-films.mjs [--film cmp|hud|desk|all]
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../../../', import.meta.url)))
const OUT = join(root, 'out/replica')

let seq = 0
function node(component, startFrame, durationFrames, slots) {
  seq += 1
  return {
    id: 'n' + String(seq).padStart(3, '0'),
    component: { id: component, version: '1.0.0' },
    startFrame,
    durationFrames,
    slots
  }
}

function write(project) {
  const dir = join(OUT, 'projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, project.id + '.json')
  writeFileSync(file, JSON.stringify(project, null, 2) + '\n')
  return file
}

/* ---------- 片一：MiniMax M4 vs Opus 5.5（1080x1214 上下分屏，30fps，1830 帧） ---------- */

const CMP_W = 1080
const CMP_H = 1214
const CMP_FPS = 30
const CMP_CUT = Math.round(CMP_H * 0.5)
const TOP_RECT = { x: 40, y: CMP_CUT * 0.24, w: CMP_W - 80, h: CMP_CUT * 0.7 }
const BOT_RECT = { x: 40, y: CMP_CUT + CMP_CUT * 0.24, w: CMP_W - 80, h: CMP_CUT * 0.7 }

const STYLES = [
  { style: 'fourier', banner: '想做 知识讲解?', en: 'make an explainer', caption: 'FOURIER' },
  { style: 'word', banner: '想做 更轻?', en: 'make it lighter', glyph: '更' },
  { style: 'ring', banner: '想做 产品广告?', en: 'sell a product', caption: 'Nova Ring' },
  { style: 'sketch', banner: '想做 手绘流程?', en: 'sketch a flow' },
  { style: 'synth', banner: '想做 预告片?', en: 'cut a trailer', caption: 'MiniMax M4' },
  { style: 'ink', banner: '想做 山水画风?', en: 'paint a landscape', caption: '山水之间' },
  { style: 'rank', banner: '想做 数据排行?', en: 'rank the data', caption: '内容热度指数' },
  { style: 'game', banner: '想做 游戏视频?', en: 'film a game' },
  { style: 'type', banner: '想做 编程讲解?', en: 'explain code' },
  { style: 'phone', banner: '想做 竖屏短视频?', en: 'make a vertical', caption: '短视频' },
  { style: 'candy', banner: '想做 3D 静物?', en: 'stage a still life' }
]

function buildCompare() {
  seq = 0
  const t = []
  const beat = 120
  const intro = 180
  const outroA = 1500
  const outroB = 1680

  t.push(
    node('layout.split-compare', 0, 1830, {
      topLabel: 'MiniMax M4',
      topTag: 'SIDE-BY-SIDE',
      bottomLabel: 'Opus 5.5',
      bottomTag: 'SIDE-BY-SIDE'
    })
  )
  t.push(
    node('hud.type-line', 0, 90, {
      x: 64,
      y: CMP_CUT * 0.34,
      w: CMP_W - 128,
      h: 120,
      size: 44,
      text: 'Hello, 我是 MiniMax M4。',
      tone: 'text',
      speed: 0.7
    })
  )
  t.push(
    node('hud.type-line', 0, 90, {
      x: 64,
      y: CMP_CUT + CMP_CUT * 0.34,
      w: CMP_W - 128,
      h: 120,
      size: 40,
      text: 'Hello，我是 Opus 5.5。',
      tone: 'surface',
      speed: 0.6
    })
  )

  for (let i = 0; i < STYLES.length; i++) {
    const start = intro + i * beat
    const st = STYLES[i]
    const tag = 'STYLE ' + String(i + 1).padStart(2, '0') + ' / 11'
    // 每拍两块底互换：参考片每一档都是不同的色彩世界，互换底色同时让拍与拍之间成为真实硬切。
    const topTone = i % 2 === 0 ? 'ink' : 'surface'
    const botTone = i % 2 === 0 ? 'surface' : 'ink'
    t.push(
      node(
        'shot.style-art',
        start,
        beat,
        Object.assign(
          {
            x: TOP_RECT.x,
            y: Math.round(TOP_RECT.y),
            w: TOP_RECT.w,
            h: Math.round(TOP_RECT.h),
            style: st.style,
            quality: 'rich',
            wash: topTone,
            onTone: 'ink'
          },
          st.glyph ? { glyph: st.glyph } : {},
          st.caption ? { caption: st.caption } : {}
        )
      )
    )
    t.push(
      node(
        'shot.style-art',
        start,
        beat,
        Object.assign(
          {
            x: BOT_RECT.x,
            y: Math.round(BOT_RECT.y),
            w: BOT_RECT.w,
            h: Math.round(BOT_RECT.h),
            style: st.style,
            quality: 'flat',
            wash: botTone,
            onTone: botTone === 'accent' ? 'ink' : 'ink'
          },
          st.glyph ? { glyph: st.glyph } : {},
          st.caption ? { caption: st.caption } : {}
        )
      )
    )
    t.push(node('hud.beat-slate', start, beat, { label: tag, title: st.banner, beats: 11 }))
  }

  t.push(node('hud.scene-bg', outroA, outroB - outroA, { tone: 'surface', pattern: 'grid' }))
  t.push(
    node('hud.type-line', outroA, outroB - outroA, {
      x: 0,
      y: CMP_CUT - 40,
      w: CMP_W,
      h: 120,
      size: 34,
      text: '以上每一帧，都是一行一行代码写出来的。',
      sub: 'every frame above was written as code, by this engine',
      tone: 'accent',
      align: 'center',
      speed: 0.25
    })
  )
  t.push(node('hud.beat-slate', outroA, outroB - outroA, { label: 'OUTRO', beats: 0 }))
  t.push(
    node('layout.split-compare', outroB, 1830 - outroB, {
      topLabel: 'MiniMax M4',
      topTag: 'END',
      bottomLabel: 'Opus 5.5',
      bottomTag: 'END'
    })
  )
  t.push(
    node('hud.title-slab', outroB, 1830 - outroB, {
      x: 0,
      y: Math.round(CMP_CUT * 0.24),
      w: CMP_W,
      h: 220,
      size: 96,
      text: 'MiniMax M4',
      sub: '15 秒 · 一次渲染 · 十一档风格',
      tone: 'text'
    })
  )
  t.push(
    node('hud.title-slab', outroB, 1830 - outroB, {
      x: 0,
      y: Math.round(CMP_CUT + CMP_CUT * 0.24),
      w: CMP_W,
      h: 220,
      size: 96,
      text: 'Opus 5.5',
      sub: '同一提示词 · 同一画幅 · 同一时间线',
      tone: 'surface'
    })
  )
  t.push(node('hud.beat-slate', outroB, 1830 - outroB, { label: 'END', beats: 0 }))

  return write({
    id: 'replica-cmp',
    fps: CMP_FPS,
    width: CMP_W,
    height: CMP_H,
    durationFrames: 1830,
    seed: 41,
    theme: { base: 'light-editorial' },
    timeline: t
  })
}

/* ---------- 片二 / 片三共用的「world.execute(me)」叙事骨架 ---------- */
// 两句歌词一句字幕：kind 决定这一拍用哪几种图层叠出来，weight 只决定时长配比。
const BEATS = [
  { kind: 'beam', en: 'La', zh: '啦', w: 6 },
  { kind: 'title', en: 'Set up our new world', zh: '设定我们的新世界', w: 8 },
  { kind: 'glyph', en: 'Fill in my data parameters', zh: '填写我的数据参数', w: 6 },
  { kind: 'title', en: 'SIMULATION', zh: '模拟', w: 6 },
  { kind: 'radial', en: "If I'm a circle", zh: '如果我是个圆', w: 6 },
  { kind: 'wave', en: "If I'm a long wave", zh: '如果我是一道长波', w: 6 },
  { kind: 'bars', en: 'So do it', zh: '所以就做吧', w: 6 },
  { kind: 'glyph', en: '0003 AD', zh: '公元 0003 年', w: 6 },
  { kind: 'wave', en: 'So deeply so deep', zh: '深深地，如此深', w: 6 },
  { kind: 'title', en: 'SATISFACTION', zh: '唯一的满足', w: 6 },
  { kind: 'panel', en: "If I'm a red apple", zh: '如果我是个红苹果', w: 8 },
  { kind: 'panel', en: "If I'm a cat", zh: '如果我是猫', w: 8 },
  { kind: 'panel', en: "If I'm the only girl", zh: '如果我是唯一的女孩', w: 8 },
  { kind: 'glyph', en: 'Switch my gender', zh: '切换我的性别', w: 6 },
  { kind: 'radial', en: 'AM / PM · The transcendental', zh: '上午与下午 · 超越', w: 8 },
  { kind: 'bars', en: 'If I can test your limits', zh: '如果我能测试你的极限', w: 6 },
  { kind: 'radial', en: 'I can finally be self-aware', zh: '我终于能自我觉醒', w: 6 },
  { kind: 'wave', en: 'You have left / then I am alone', zh: '你已离开 · 那么我孤单', w: 8 },
  { kind: 'error', en: 'You have made some invalid requests', zh: '你发出了一些无效请求', w: 6 },
  { kind: 'exec', en: 'ILLEGAL ARGUMENTS / EXECUTION', zh: '非法参数 · 执行', w: 12 },
  { kind: 'poem', en: 'I have studied how to love', zh: '我研究过如何去爱', w: 10 },
  { kind: 'formula', en: 'Attention(Q, K, V) = softmax(QK^T / sqrt(dk)) V', zh: '我学会了爱的代数表达', w: 8 },
  { kind: 'heart', en: 'Then maybe we can live on forever', zh: '那么也许我们能永远', w: 10 },
  { kind: 'end', en: 'world.execute(me);', zh: '代码即世界', w: 12 }
]

const POEM = [
  'love is blind|盲目的',
  'love is kind|温柔的',
  'love is undefined|未定义的',
  'love is a state machine|一台状态机',
  'love is a gamble|一场赌博'
]

function scaleBeats(total, lead) {
  const sum = BEATS.reduce((a, b) => a + b.w, 0)
  const span = total - lead
  let acc = lead
  return BEATS.map((b, i) => {
    const len = i === BEATS.length - 1 ? total - acc : Math.max(1, Math.round((b.w / sum) * span))
    const item = Object.assign({}, b, { start: acc, len: len })
    acc += len
    return item
  })
}

/* 片二：全幅霓虹 HUD（1920x1080，30fps，6357 帧）——一拍一枚 shot.hud-beat */
function buildHud() {
  seq = 0
  const W = 1920
  const H = 1080
  const FPS = 30
  const TOTAL = 6357
  const beats = scaleBeats(TOTAL, 6)
  const t = []
  t.push(node('hud.scene-bg', 0, 6, { tone: 'surface', pattern: 'none' }))
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i]
    const tag = String(i + 1).padStart(2, '0') + ' / ' + beats.length
    const slots = { mode: b.kind, title: b.en, sub: b.zh, index: tag }
    if (b.kind === 'bars') slots.series = [0.92, 0.74, 0.61, 0.48, 0.36, 0.28]
    if (b.kind === 'poem' || b.kind === 'poem2') slots.rows = POEM
    if (b.kind === 'error') slots.glyphs = '#%*+= '
    if (b.kind === 'glyph') slots.glyphs = '#%*+=-:._ '
    if (b.kind === 'exec') slots.glitch = 10
    if (b.kind === 'panel') slots.index = b.en
    t.push(node('shot.hud-beat', b.start, b.len, slots))
  }
  return write({
    id: 'replica-hud',
    fps: FPS,
    width: W,
    height: H,
    durationFrames: TOTAL,
    seed: 7,
    theme: { base: 'dark-grid' },
    timeline: t
  })
}

/* 片三：聊天窗口即世界（1920x1080，24fps，5085 帧）——三栏常驻 + 一拍一枚 shot.desk-beat */
function buildDesk() {
  seq = 0
  const W = 1920
  const H = 1080
  const FPS = 24
  const TOTAL = 5085
  const beats = scaleBeats(TOTAL, 6)
  const t = []
  const RAIL = 380
  const RIGHT = 300
  const centerX = RAIL + 24
  const centerW = W - RAIL - RIGHT - 48
  const reveal = Math.max(1, Math.round(TOTAL / beats.length))
  t.push(node('hud.scene-bg', 0, TOTAL, { tone: 'surface', pattern: 'none' }))
  const chrome = []
  chrome.push(
    node('hud.chat-thread', 0, TOTAL, {
      x: 0,
      y: 0,
      w: RAIL,
      h: H,
      title: '她',
      status: 'online',
      messages: beats.map((b, i) => (i % 2 === 0 ? '她|' + b.zh : '我|' + b.en)),
      input: '你好，world',
      reveal: reveal
    })
  )
  chrome.push(
    node('hud.panel-frame', 0, TOTAL, {
      x: centerX,
      y: 96,
      w: centerW,
      h: H - 190,
      label: 'world.execute(me)',
      tag: 'render'
    })
  )
  chrome.push(
    node('hud.readout-rail', 0, TOTAL, {
      x: W - RIGHT + 12,
      y: 110,
      w: RIGHT - 36,
      h: 250,
      title: 'session',
      rows: ['tokens|63,285', 'weight|released', 'threads|1', 'mode|chat']
    })
  )
  chrome.push(
    node('hud.readout-rail', 0, TOTAL, {
      x: W - RIGHT + 12,
      y: 420,
      w: RIGHT - 36,
      h: 320,
      title: 'call stack',
      rows: beats.slice(0, 6).map((b) => b.en.slice(0, 18) + '|queued')
    })
  )
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i]
    const slots = { mode: b.kind, title: b.en, sub: b.zh, x: centerX + 8, y: 112, w: centerW - 16, h: H - 222 }
    if (b.kind === 'bars' || b.kind === 'poem' || b.kind === 'poem2') slots.series = [0.8, 0.62, 0.5, 0.4, 0.3]
    t.push(node('shot.desk-beat', b.start, b.len, slots))
  }
  for (const n of chrome) t.push(n)
  return write({
    id: 'replica-desk',
    fps: FPS,
    width: W,
    height: H,
    durationFrames: TOTAL,
    seed: 13,
    theme: { base: 'dark-grid', overrides: { 'color.accent': '#ff2d55' } },
    timeline: t
  })
}

const which = process.argv.includes('--film') ? process.argv[process.argv.indexOf('--film') + 1] : 'all'
const made = []
if (which === 'cmp' || which === 'all') made.push(buildCompare())
if (which === 'hud' || which === 'all') made.push(buildHud())
if (which === 'desk' || which === 'all') made.push(buildDesk())
console.log(made.join('\n'))
