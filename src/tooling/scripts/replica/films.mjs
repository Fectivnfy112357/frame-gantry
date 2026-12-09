#!/usr/bin/env node
// 复刻片的工程生成与出片驱动。
// 为什么分块：宿主的捕获段在本机 1080p 下约 40s 就会被关掉
// （hyperframes.log 里 Page.captureScreenshot: Target closed），1818 帧不可能一次渲完。
// 分块靠「全局相位」保持画面连续：每块把节点整体左移 G 帧，并把 phase=G 传给组件，
// 组件一律用 (frameIndex + phase) 推动画，因此第 k 块的第 n 帧与整片的第 G+n 帧逐像素同源。
import { mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = resolve(process.cwd())
const OUT = join(ROOT, 'out', 'replica')
const PROJ = join(OUT, 'projects')
const FPS = 30
const W = 1920
const H = 1080

const WARM = {
  'color.accent': '#e8873a',
  'color.surface': '#f4efe6',
  'color.text': '#191614',
  'color.muted': '#7b7167',
  'type.family.body': 'sans-serif'
}
const COOL = {
  'color.accent': '#4a86ff',
  'color.surface': '#fbf3ea',
  'color.text': '#201a2e',
  'color.muted': '#7b7183',
  'type.family.body': 'sans-serif'
}

const c = (id) => ({ id, version: '1.0.0' })
const bg = (start, dur, ov) => ({
  id: 'bg',
  component: c('layout.film-backdrop'),
  startFrame: start,
  durationFrames: dur,
  slots: { bias: ov === COOL ? 'cool' : 'warm' }
})
const n = (id, comp, start, dur, slots) => ({
  id,
  component: c(comp),
  startFrame: start,
  durationFrames: dur,
  slots: slots || {}
})

// ---------- 五条片的段落表（帧号 @30fps） ----------
const FILMS = {
  'v1-linger-brand': {
    duration: 1818,
    overrides: WARM,
    nodes: [
      bg(0, 1818, WARM),
      n('ch1', 'layout.chapter-label', 0, 420, { index: 1, label: 'Local, open-source', total: 4 }),
      n('cap1', 'hud.caption-line', 60, 240, { text: 'It catches what matters, before you ask.' }),
      n('h1', 'layout.headline-reveal', 0, 300, { text: 'Your context is everywhere.', align: 'left', scale: 0.78 }),
      n('sc1', 'layout.doc-field', 120, 210, {
        mode: 'scatter',
        items: [
          'Re: Japan launch timeline',
          'Blood test results.pdf',
          'Meeting Notes - 1',
          'Q4 budget review',
          'PR #2314 - localization',
          "Emre's doc 5.docx",
          'Diary - November.md',
          'Launch notes v7',
          'Mom: call me when you can',
          'PayPal - Oct.pdf'
        ]
      }),
      n('h2', 'layout.headline-reveal', 340, 360, {
        text: 'Local. Open-source.',
        align: 'center',
        scale: 0.92,
        caret: true
      }),
      n('ch2', 'layout.chapter-label', 700, 420, { index: 2, label: 'All your context, connected', total: 4 }),
      n('h3', 'layout.headline-reveal', 700, 300, {
        text: 'All your context, connected.',
        sub: 'Every channel, every customer.',
        align: 'left',
        scale: 0.66
      }),
      n('row2', 'layout.doc-field', 860, 260, {
        mode: 'row',
        items: ['PayPal - Oct.pdf', 'Mom: call me when you can', 'Blood test results.pdf', 'Diary - November.md']
      }),
      n('panel', 'layout.ui-panel', 980, 400, {
        title: 'All your context, connected',
        status: 'Live',
        rail: ['Project X', 'Maya Chen', 'Launch package', 'Notes - Nov 2'],
        rows: [
          'Jordan Lee - Q4 pricing',
          'Notes - design review',
          'Blood test results.pdf',
          'Find someone who can help'
        ],
        accentRow: 0
      }),
      n('cap2', 'hud.caption-line', 1000, 260, { text: 'One line that matters.' }),
      n('chat1', 'layout.ui-chat', 1180, 340, {
        title: 'Linger',
        handle: 'on your machine',
        anchor: 'right',
        placeholder: 'Message Linger',
        messages: [
          { role: 'user', text: 'Who can help me get unstuck?' },
          { role: 'agent', text: 'Maya Chen leads localization at Vantis. She met the team in Berlin last spring.' }
        ]
      }),
      n('cap3', 'hud.caption-line', 1220, 260, { text: 'It comes to you - slot held, brief drafted.' }),
      n('ch3', 'layout.chapter-label', 1420, 380, { index: 3, label: 'It makes the real thing', total: 4 }),
      n('h4', 'layout.headline-reveal', 1420, 240, { text: 'Just talk.', align: 'left', scale: 0.9 }),
      n('trio', 'layout.agent-trio', 1500, 300, {
        agents: ['Claude Code', 'ChatGPT', 'Gemini'],
        notes: [
          'Research brief|Office move at 9|Calendar sync|Search speed',
          'Launch copy|X post draft|Fact-check list|Tone check',
          'Key visual|v2.4 crops|Alt text|Export'
        ],
        merge: 'Parallel work, then Linger merges'
      }),
      n('stack', 'layout.artifact-stack', 1660, 300, {
        items: ['a deck', 'a page', 'a sheet', 'an app', 'a game', 'a picture']
      }),
      n('cap4', 'hud.caption-line', 1680, 200, {
        text: 'The package, opened: a deck, a page, a sheet, an app, a game, a picture.'
      }),
      n('ch4', 'layout.chapter-label', 1760, 300, { index: 4, label: 'Quiet, everywhere', total: 4 }),
      n('strip', 'layout.minute-strip', 1760, 260, { label: 'QUIET, EVERYWHERE', time: '6:12', ticks: 14 }),
      n('h5', 'layout.headline-reveal', 1700, 260, {
        text: 'Nothing goes out without you.',
        accent: 'without you.',
        align: 'left',
        scale: 0.7
      }),
      n('end', 'layout.brand-endcard', 1780, 160, {
        wordmark: 'Linger',
        tagline: 'Open-Source Personal Agent That Runs Fully on Your PC.',
        footer: 'your agents - your machine - your rules',
        kicker: 'local, open-source'
      })
    ]
  },
  'v2-linger-search': {
    duration: 836,
    overrides: WARM,
    nodes: [
      bg(0, 836, WARM),
      n('h1', 'layout.headline-reveal', 0, 120, { text: 'Who can help me', align: 'left', scale: 0.86 }),
      n('chips', 'layout.doc-field', 20, 150, { mode: 'row', y: 0.64, items: ['Email', 'Slack', 'Calendar', 'Files'] }),
      n('cap1', 'hud.caption-line', 40, 120, { text: 'Ask Linger anything, in plain words.' }),
      n('panel', 'layout.ui-panel', 150, 300, {
        title: 'All your context, connected',
        status: 'Searching',
        rail: ['Gmail', 'Project X', 'Notes - Nov 2', 'Calendar'],
        rows: [
          'Search mail, chat, files and calendar',
          'Jordan Lee - Q4 pricing',
          'Blood test results.pdf',
          'Find someone who can help'
        ],
        accentRow: 0
      }),
      n('cap2', 'hud.caption-line', 170, 260, { text: 'It searches your mail, chat, files and calendar at once.' }),
      n('sc', 'layout.doc-field', 380, 130, {
        mode: 'scatter',
        items: [
          'Re: Japan launch timeline',
          'Meeting Notes - 1',
          'Diary - November.md',
          'Launch notes v7',
          'PR #2314',
          "Emre's doc 5.docx"
        ]
      }),
      n('h2', 'layout.headline-reveal', 496, 110, { text: 'One line that matters.', align: 'center', scale: 0.8 }),
      n('chat', 'layout.ui-chat', 556, 144, {
        title: 'Linger',
        handle: 'on your machine',
        anchor: 'left',
        placeholder: 'Message Linger',
        messages: [
          { role: 'user', text: 'Who can help me get unstuck?' },
          { role: 'agent', text: 'Maya Chen can help. Here is a draft. Nothing is sent without you.' }
        ]
      }),
      n('cap3', 'hud.caption-line', 570, 120, { text: 'It drafts the email. Nothing is sent without you.' }),
      n('h3', 'layout.headline-reveal', 706, 70, { text: 'Less searching.', align: 'center', scale: 0.9 }),
      n('end', 'layout.brand-endcard', 776, 60, {
        wordmark: 'Linger',
        tagline: 'More moving forward.',
        footer: 'your agents - your machine - your rules',
        kicker: 'local, open-source'
      })
    ]
  },
  'v3-linger-room': {
    duration: 845,
    overrides: WARM,
    nodes: [
      bg(0, 845, WARM),
      n('h1', 'layout.headline-reveal', 0, 150, {
        text: 'Help me prepare the product launch materials.',
        align: 'left',
        scale: 0.56
      }),
      n('chips', 'layout.doc-field', 40, 150, { mode: 'row', y: 0.66, items: ['Claude Code', 'ChatGPT', 'Gemini'] }),
      n('cap1', 'hud.caption-line', 60, 140, { text: 'One request for a whole launch.' }),
      n('room', 'layout.ui-panel', 180, 260, {
        title: 'New Room - v2.4 launch package',
        status: 'Waiting',
        rail: ['Linger', 'Claude Code', 'ChatGPT', 'Gemini'],
        rows: [
          'Linger added Claude Code to this Room',
          'Linger added ChatGPT to this Room',
          'Linger added Gemini to this Room',
          'You approve before anything starts'
        ],
        accentRow: 0
      }),
      n('cap2', 'hud.caption-line', 200, 220, { text: 'You approve before anything starts.' }),
      n('trio', 'layout.agent-trio', 430, 300, {
        agents: ['Claude Code', 'ChatGPT', 'Gemini'],
        notes: [
          'Research brief|Office move at 9|Calendar sync|Search speed',
          'Launch copy|X post draft|Fact-check|Tone check',
          'Key visual|v2.4 crops|Alt text|Export'
        ],
        merge: 'They work in parallel, then Linger merges'
      }),
      n('cap3', 'hud.caption-line', 470, 240, { text: 'They work in parallel, then Linger merges the results.' }),
      n('pkg', 'layout.ui-package', 620, 240, {
        title: 'The v2.4 launch package is ready.',
        badge: '3 / 3',
        items: [
          'Research Brief.md|Claude Code - 412 kB',
          'Launch Copy & X Post.md|ChatGPT - 38 kB',
          'v2.4 Key Visual.png|Gemini - 1.2 MB'
        ],
        footnote: 'Waits for your approve'
      }),
      n('cap4', 'hud.caption-line', 640, 200, { text: 'One launch package, fact-checked and ready for review.' }),
      n('h2', 'layout.headline-reveal', 700, 90, {
        text: 'Bring your next big idea to life.',
        accent: 'to life.',
        align: 'center',
        scale: 0.72,
        caret: true
      }),
      n('end', 'layout.brand-endcard', 780, 65, {
        wordmark: 'Linger',
        tagline: 'Open-Source Personal Agent That Runs Fully on Your PC.',
        footer: 'your agents - your machine - your rules',
        kicker: 'local, open-source'
      })
    ]
  },
  'v4-coast-flythrough': {
    duration: 387,
    overrides: WARM,
    nodes: [n('coast', 'shot.coast-flythrough', 0, 387, { span: 387 })]
  },
  'v5-mascot-typing': {
    duration: 571,
    overrides: COOL,
    nodes: [
      bg(0, 571, COOL),
      n('mascot', 'shot.mascot-stage', 0, 571, { span: 571 }),
      n('demo', 'layout.type-demo', 210, 361, {
        text: 'make something useless',
        button: 'do nothing',
        tip: 'this button does nothing'
      })
    ]
  }
}

const CHUNK_BY_FILM = {
  'v1-linger-brand': 150,
  'v2-linger-search': 150,
  'v3-linger-room': 150,
  'v4-coast-flythrough': 60,
  'v5-mascot-typing': 150
}

function chunks(duration, size) {
  const out = []
  for (let s = 0; s < duration; s += size) out.push({ start: s, end: Math.min(duration, s + size) })
  return out
}

function projectFor(name, film, chunk) {
  const len = chunk.end - chunk.start
  const timeline = []
  for (const node of film.nodes) {
    const from = Math.max(node.startFrame, chunk.start)
    const to = Math.min(node.startFrame + node.durationFrames, chunk.end)
    if (to <= from) continue
    timeline.push({
      ...node,
      startFrame: from - chunk.start,
      durationFrames: to - from,
      // phase：全局帧相位（分块后画面连续）；fadeIn/fadeOut：全局入退场帧，
      // 组件据此淡入淡出，退场后残留的那一帧是完全透明的（宿主没有实例卸载）。
      slots: {
        ...(node.slots || {}),
        phase: from,
        fadeIn: node.startFrame,
        // 片尾仍要可见：节点结束不早于整片时长时干脆不传 fadeOut（组件默认 1e9，不做淡出）
        ...(node.startFrame + node.durationFrames >= film.duration
          ? {}
          : { fadeOut: node.startFrame + node.durationFrames })
      }
    })
  }
  return {
    id: name + '-c' + chunk.start,
    fps: FPS,
    width: W,
    height: H,
    durationFrames: len,
    seed: 20261209,
    theme: { base: 'light-editorial', overrides: film.overrides },
    timeline
  }
}

function sh(cmd, args, opts) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...(opts || {}) })
  return r.status === 0
}

function emit() {
  mkdirSync(PROJ, { recursive: true })
  for (const name of Object.keys(FILMS)) {
    const film = FILMS[name]
    for (const ch of chunks(film.duration, CHUNK_BY_FILM[name] || 240)) {
      const p = projectFor(name, film, ch)
      writeFileSync(join(PROJ, name + '-c' + ch.start + '.json'), JSON.stringify(p, null, 2) + '\n')
    }
  }
  console.log('projects emitted ->', PROJ)
}

function renderChunk(name, film, ch, dir) {
  const proj = join(PROJ, name + '-c' + ch.start + '.json')
  const outDir = join(dir, 'c' + ch.start)
  let ok = false
  for (let attempt = 0; attempt < 3 && !ok; attempt++) {
    rmSync(outDir, { recursive: true, force: true })
    ok = sh(
      'node',
      [
        '--experimental-strip-types',
        'packages/sdk/cli/src/index.ts',
        'render',
        '--project',
        proj,
        '--out',
        outDir,
        '--override-reasons',
        'src/tooling/data/replica-override-reasons.json'
      ],
      { env: { ...process.env, NODE_COMPILE_CACHE: './out/.node-cache' } }
    )
  }
  const framesDir = join(outDir, 'frames')
  const count = existsSync(framesDir) ? readdirSync(framesDir).filter((f) => f.endsWith('.png')).length : 0
  if (count === ch.end - ch.start) return [framesDir]
  const len = ch.end - ch.start
  if (len <= 40) throw new Error('chunk too expensive even at ' + len + ' frames: ' + name + ' @' + ch.start)
  // 二分：重写两个子工程后递归
  const mid = ch.start + Math.floor(len / 2)
  const parts = []
  for (const sub of [
    { start: ch.start, end: mid },
    { start: mid, end: ch.end }
  ]) {
    const p = projectFor(name, film, sub)
    writeFileSync(join(PROJ, name + '-c' + sub.start + '.json'), JSON.stringify(p, null, 2) + '\n')
    parts.push(...renderChunk(name, film, sub, dir))
  }
  return parts
}

function renderFilm(name) {
  const film = FILMS[name]
  const dir = join(OUT, name)
  mkdirSync(dir, { recursive: true })
  const list = []
  const size = CHUNK_BY_FILM[name] || 240
  for (const ch of chunks(film.duration, size)) {
    const framesDirs = renderChunk(name, film, ch, dir)
    for (const d of framesDirs) list.push(d)
  }
  // 把各块的 PNG 顺序硬链成一个连续编号的序列，再用 -framerate 精确编码。
  // 不能走 concat demuxer：图片序列在 concat 里按 25fps 解释，再用 -r 重采样会凭空补帧（实测 387 帧变 464）。
  const seq = join(dir, 'seq')
  rmSync(seq, { recursive: true, force: true })
  mkdirSync(seq, { recursive: true })
  let idx = 0
  for (const d of list) {
    const files = readdirSync(d)
      .filter((f) => f.endsWith('.png'))
      .sort()
    for (const f of files) {
      idx++
      const to = join(seq, 'f' + String(idx).padStart(6, '0') + '.png')
      try {
        sh('ln', [join(d, f), to])
      } catch {
        /* ignore */
      }
      if (!existsSync(to)) sh('cp', [join(d, f), to])
    }
  }
  const mp4 = join(OUT, name + '.mp4')
  const okMp4 = sh('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-framerate',
    String(FPS),
    '-i',
    join(seq, 'f%06d.png'),
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '16',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(FPS),
    mp4
  ])
  if (!okMp4) throw new Error('ffmpeg failed: ' + name)
  console.log('  ->', mp4, idx, 'frames')
}

const mode = process.argv[2] || 'emit'
const only = process.argv[3]
if (mode === 'emit') emit()
else if (mode === 'render') {
  emit()
  for (const name of Object.keys(FILMS)) {
    if (only && only !== name) continue
    console.log('== render', name, FILMS[name].duration, 'frames')
    renderFilm(name)
  }
} else if (mode === 'list') {
  for (const name of Object.keys(FILMS))
    console.log(name, FILMS[name].duration, 'chunks', chunks(FILMS[name].duration, CHUNK_BY_FILM[name] || 240).length)
}
