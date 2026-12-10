/**
 * demo：用新 SDK 画一个点阵像素二次元少女（验证链路，不是交付物）。
 *
 * 跑法：node src/tooling/demo/draw-pixel-girl.mjs
 * 产物：out/demo/pixel-girl/frame-00000.png（3× 放大，768×960）
 *
 * 作者要写的只有三份文档：FigureDoc（比例 + 部件 + 描边 + cel 区域）、
 * PaletteDoc（语义 ramp）、RasterChainDoc（cell / 调色板 / 阈值 / 抖动）。
 * 没有一行「逐像素操作」。
 */
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdirSync, statSync } from 'node:fs'
import {
  composeProject,
  checkDoc,
  defineFigureDoc,
  definePaletteDoc,
  defineRasterChainDoc,
  defineCameraPlanDoc,
  renderFrames,
  describe
} from '../../../packages/sdk/api/src/authoring.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'pixel-girl')

// ---------- 路径构造小工具（部件本地坐标，y 向下，单位 = design-space） ----------
const d = (segs) => segs.map(([cmd, ...n]) => cmd + (n.length ? ' ' + n.join(' ') : '')).join(' ')
const mir = (segs) => segs.map(([cmd, ...n]) => {
  if (cmd === 'Z') return ['Z']
  const out = [cmd]
  for (let i = 0; i < n.length; i += 2) {
    out.push(-n[i], n[i + 1])
  }
  return out
})
const K = 0.5522847498
const ellipse = (cx, cy, rx, ry) => [
  ['M', cx + rx, cy],
  ['C', cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry],
  ['C', cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
  ['C', cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry],
  ['C', cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy],
  ['Z']
]

// ---------- 部件 ----------
let order = 0
const part = (spec) => ({ ...spec, order: (order += 10) })
const parts = []

// 背景：墙、地面、地面阴影（绑 root，local 原点 = 脚底）
parts.push(part({
  id: 'bg.wall',
  bind: { joint: 'root' },
  geometry: { path: d([['M', -512, -1226], ['L', 512, -1226], ['L', 512, -96], ['L', -512, -96], ['Z']]) },
  fill: { ramp: 'bg' },
  stroke: { width: 0, role: 'ink' }
}))
parts.push(part({
  id: 'bg.floor',
  bind: { joint: 'root' },
  geometry: { path: d([['M', -512, -96], ['L', 512, -96], ['L', 512, 0], ['L', -512, 0], ['Z']]) },
  fill: { ramp: 'floor' },
  stroke: { width: 0, role: 'ink' }
}))
// 去掉 0 宽度描边的两件（stroke width 0 会被 checkDoc 拦住，这里不下发 stroke）
parts[0] = { ...parts[0] }
delete parts[0].stroke
delete parts[1].stroke

// 地面投影（椭圆，压在最底下之后）
parts.push(part({
  id: 'bg.shadow',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(0, -6, 210, 26)) },
  fill: { ramp: 'floor', level: 0 },
  opacity: 1
}))

// 后发（长发 + 双马尾）
parts.push(part({
  id: 'hair.back',
  bind: { joint: 'head' },
  geometry: {
    path: d([
      ['M', 0, -118],
      ['C', 58, -118, 100, -80, 104, -16],
      ['C', 108, 46, 112, 130, 116, 214],
      ['C', 118, 270, 108, 320, 88, 356],
      ['L', -88, 356],
      ['C', -108, 320, -118, 270, -116, 214],
      ['C', -112, 130, -108, 46, -104, -16],
      ['C', -100, -80, -58, -118, 0, -118],
      ['Z']
    ])
  },
  fill: { ramp: 'hair' },
  stroke: { width: 7, role: 'ink' },
  shade: [
    { id: 'gloss', path: d([['M', -90, -86], ['L', 90, -86], ['L', 82, -56], ['L', -82, -56], ['Z']]), bias: 'auto' },
    { id: 'depth', path: d([['M', -92, 140], ['L', 92, 140], ['L', 88, 356], ['L', -88, 356], ['Z']]), bias: -1 }
  ]
}))

const tail = [
  ['M', -116, -30],
  ['C', -156, 40, -192, 130, -200, 230],
  ['C', -206, 330, -202, 440, -192, 540],
  ['C', -170, 520, -158, 440, -156, 340],
  ['C', -154, 240, -148, 100, -116, -30],
  ['Z']
]
parts.push(part({
  id: 'hair.tailL',
  bind: { joint: 'head' },
  geometry: { path: d(tail) },
  fill: { ramp: 'tail' },
  stroke: { width: 7, role: 'ink' },
  shade: [{ id: 'depth', path: d([['M', -202, 200], ['L', -156, 200], ['L', -156, 540], ['L', -190, 540], ['L', -200, 340], ['Z']]), bias: -1 }]
}))
parts.push(part({
  id: 'hair.tailR',
  bind: { joint: 'head' },
  geometry: { path: d(mir(tail)) },
  fill: { ramp: 'tail' },
  stroke: { width: 7, role: 'ink' },
  shade: [{ id: 'depth', path: d([['M', 202, 200], ['L', 156, 200], ['L', 156, 540], ['L', 190, 540], ['L', 200, 340], ['Z']]), bias: -1 }]
}))
// 发带
parts.push(part({
  id: 'hair.tieL',
  bind: { joint: 'head' },
  geometry: { path: d([['M', -114, -46], ['L', -80, -22], ['L', -102, 2], ['L', -136, -22], ['Z']]) },
  fill: { ramp: 'accent' },
  stroke: { width: 6, role: 'ink' }
}))
parts.push(part({
  id: 'hair.tieR',
  bind: { joint: 'head' },
  geometry: { path: d([['M', 114, -46], ['L', 80, -22], ['L', 102, 2], ['L', 136, -22], ['Z']]) },
  fill: { ramp: 'accent' },
  stroke: { width: 6, role: 'ink' }
}))

// 腿（大腿 → 小腿 → 袜 → 鞋），左右各一套
for (const side of ['L', 'R']) {
  const s = side === 'L' ? -1 : 1
  const leg = (segs) => d(s === 1 ? mir(segs) : segs)
  parts.push(part({
    id: 'leg.thigh' + side,
    bind: { joint: 'hip' + side },
    geometry: { path: leg([['M', -34, -8], ['L', 34, -8], ['L', 29, 312], ['L', -29, 312], ['Z']]) },
    fill: { ramp: 'skin' },
    stroke: { width: 7, role: 'ink' },
    shade: [{ id: 'inner', path: leg([['M', s === -1 ? 8 : -34, 20], ['L', 34, 20], ['L', 29, 312], ['L', 8, 312], ['Z']]), bias: -1 }]
  }))
  parts.push(part({
    id: 'leg.calf' + side,
    bind: { joint: 'knee' + side },
    geometry: { path: leg([['M', -29, -18], ['L', 29, -18], ['L', 24, 269], ['L', -24, 269], ['Z']]) },
    fill: { ramp: 'skin' },
    stroke: { width: 6, role: 'ink' }
  }))
  parts.push(part({
    id: 'leg.sock' + side,
    bind: { joint: 'knee' + side },
    geometry: { path: leg([['M', -25, 26], ['L', 25, 26], ['L', 23, 274], ['L', -23, 274], ['Z']]) },
    fill: { ramp: 'sock' },
    stroke: { width: 6, role: 'ink' }
  }))
  parts.push(part({
    id: 'leg.shoe' + side,
    bind: { joint: 'knee' + side },
    geometry: {
      path: leg([['M', -32, 252], ['C', -36, 282, -16, 308, 8, 308], ['C', 32, 308, 36, 282, 34, 252], ['Z']])
    },
    fill: { ramp: 'shoe' },
    stroke: { width: 6, role: 'ink' }
  }))
}

// 裙（A 字）+ 褶
parts.push(part({
  id: 'skirt',
  bind: { joint: 'hip' },
  geometry: {
    path: d([
      ['M', -78, -104],
      ['L', 78, -104],
      ['C', 100, -40, 128, 62, 144, 190],
      ['C', 92, 208, -92, 208, -144, 190],
      ['C', -128, 62, -100, -40, -78, -104],
      ['Z']
    ])
  },
  fill: { ramp: 'skirt' },
  stroke: { width: 7, role: 'ink' },
  shade: [
    { id: 'pleat1', path: d([['M', -52, -100], ['L', -40, -100], ['L', -48, 198], ['L', -68, 198], ['Z']]), bias: -1 },
    { id: 'pleat2', path: d([['M', 30, -100], ['L', 44, -100], ['L', 58, 200], ['L', 38, 200], ['Z']]), bias: -1 },
    { id: 'hem', path: d([['M', -138, 178], ['L', 138, 178], ['L', 146, 200], ['L', -146, 200], ['Z']]), bias: -1 }
  ]
}))

// 上衣
parts.push(part({
  id: 'torso.blouse',
  bind: { joint: 'chest' },
  geometry: {
    path: d([
      ['M', -126, -73],
      ['C', -96, -88, -46, -94, 0, -94],
      ['C', 46, -94, 96, -88, 126, -73],
      ['C', 132, -30, 130, 30, 118, 90],
      ['C', 108, 130, 92, 150, 76, 160],
      ['C', 40, 170, -40, 170, -76, 160],
      ['C', -92, 150, -108, 130, -118, 90],
      ['C', -130, 30, -132, -30, -126, -73],
      ['Z']
    ])
  },
  fill: { ramp: 'cloth' },
  stroke: { width: 7, role: 'ink' },
  shade: [
    { id: 'side', path: d([['M', 84, -56], ['L', 126, -72], ['L', 130, -20], ['L', 128, 40], ['L', 116, 96], ['L', 94, 100], ['Z']]), bias: -1 },
    { id: 'armholeL', path: d([['M', -124, -66], ['L', -98, -62], ['L', -100, 10], ['L', -122, 14], ['Z']]), bias: -1 },
    { id: 'armholeR', path: d([['M', 124, -66], ['L', 98, -62], ['L', 100, 10], ['L', 122, 14], ['Z']]), bias: -1 },
    { id: 'light', path: d([['M', -104, -60], ['L', -40, -84], ['L', 10, -84], ['L', 4, -40], ['L', -96, -30], ['Z']]), bias: 1 }
  ]
}))

// 领口 + 蝴蝶结
parts.push(part({
  id: 'torso.collar',
  bind: { joint: 'chest' },
  geometry: { path: d([['M', -40, -96], ['L', 0, -64], ['L', 40, -96], ['L', 32, -70], ['L', 0, -44], ['L', -32, -70], ['Z']]) },
  fill: { ramp: 'skirt' },
  stroke: { width: 6, role: 'ink' }
}))
parts.push(part({
  id: 'torso.bowL',
  bind: { joint: 'chest' },
  geometry: { path: d([['M', 0, -58], ['L', -40, -76], ['L', -32, -38], ['Z']]) },
  fill: { ramp: 'accent' },
  stroke: { width: 5, role: 'ink' }
}))
parts.push(part({
  id: 'torso.bowR',
  bind: { joint: 'chest' },
  geometry: { path: d([['M', 2, -58], ['L', 40, -76], ['L', 32, -38], ['Z']]) },
  fill: { ramp: 'accent' },
  stroke: { width: 5, role: 'ink' }
}))

// 手臂（泡泡袖 + 上臂 + 前臂 + 手）
for (const side of ['L', 'R']) {
  const s = side === 'L' ? -1 : 1
  const arm = (segs) => d(s === 1 ? mir(segs) : segs)
  parts.push(part({
    id: 'arm.sleeve' + side,
    bind: { joint: 'shoulder' + side },
    geometry: { path: arm([['M', -39, -16], ['C', -43, 26, -25, 58, 0, 62], ['C', 25, 58, 43, 26, 39, -16], ['C', 25, -32, -25, -32, -39, -16], ['Z']]) },
    fill: { ramp: 'cloth' },
    stroke: { width: 7, role: 'ink' },
    shade: [{ id: 'under', path: arm([['M', -34, 24], ['L', 34, 24], ['L', 22, 60], ['L', -22, 60], ['Z']]), bias: -1 }]
  }))
  parts.push(part({
    id: 'arm.upper' + side,
    bind: { joint: 'shoulder' + side },
    geometry: { path: arm([['M', -20, 36], ['L', 20, 36], ['L', 17, 172], ['L', -17, 172], ['Z']]) },
    fill: { ramp: 'skin' },
    stroke: { width: 6, role: 'ink' }
  }))
  parts.push(part({
    id: 'arm.fore' + side,
    bind: { joint: 'elbow' + side },
    geometry: { path: arm([['M', -17, -12], ['L', 17, -12], ['L', 13, 176], ['L', -13, 176], ['Z']]) },
    fill: { ramp: 'skin' },
    stroke: { width: 6, role: 'ink' },
    shade: [{ id: 'side', path: arm([['M', s === -1 ? 3 : -17, -10], ['L', 17, -10], ['L', 13, 176], ['L', 3, 176], ['Z']]), bias: -1 }]
  }))
  parts.push(part({
    id: 'arm.hand' + side,
    bind: { joint: 'wrist' + side },
    geometry: {
      path: arm([['M', -15, 0], ['C', 6, -10, 19, 8, 16, 32], ['C', 13, 54, -12, 52, -15, 34], ['C', -18, 18, -16, 4, -15, 0], ['Z']])
    },
    fill: { ramp: 'skin' },
    stroke: { width: 6, role: 'ink' }
  }))
}

// 颈 + 头
parts.push(part({
  id: 'neck',
  bind: { joint: 'chin' },
  geometry: { path: d([['M', -21, -18], ['L', 21, -18], ['L', 24, 34], ['L', -24, 34], ['Z']]) },
  fill: { ramp: 'skin' },
  stroke: { width: 7, role: 'ink' },
  shade: [{ id: 'jawshadow', path: d([['M', -22, -18], ['L', 22, -18], ['L', 23, 0], ['L', -23, 0], ['Z']]), bias: -1 }]
}))
parts.push(part({
  id: 'head.face',
  bind: { joint: 'head' },
  geometry: {
    path: d([
      ['M', 0, -84],
      ['C', 38, -84, 65, -52, 65, -4],
      ['C', 65, 40, 34, 76, 0, 84],
      ['C', -34, 76, -65, 40, -65, -4],
      ['C', -65, -52, -38, -84, 0, -84],
      ['Z']
    ])
  },
  fill: { ramp: 'skin' },
  stroke: { width: 7, role: 'ink' },
  shade: [
    { id: 'fringes', path: d([['M', -64, -18], ['L', 64, -18], ['L', 60, 6], ['L', -60, 6], ['Z']]), bias: -1 },
    { id: 'cheekL', path: d(ellipse(-46, 40, 16, 12)), bias: -1 },
    { id: 'cheekR', path: d(ellipse(46, 40, 16, 12)), bias: -1 }
  ]
}))

// 表情通道：腮红、眼、眉、嘴
parts.push(part({
  id: 'face.blushL',
  bind: { joint: 'head' },
  geometry: { path: d(ellipse(-47, 38, 17, 9)) },
  fill: { ramp: 'blush', level: 1 },
  stroke: { width: 4, role: 'ink' }
}))
parts.push(part({
  id: 'face.blushR',
  bind: { joint: 'head' },
  geometry: { path: d(ellipse(47, 38, 17, 9)) },
  fill: { ramp: 'blush', level: 1 },
  stroke: { width: 4, role: 'ink' }
}))

for (const side of ['L', 'R']) {
  const s = side === 'L' ? -1 : 1
  const eye = (segs) => d(s === 1 ? mir(segs) : segs)
  parts.push(part({
    id: 'eye.white' + side,
    bind: { joint: 'head' },
    geometry: { path: eye(ellipse(-34, 14, 25, 21)) },
    fill: { ramp: 'white' },
    stroke: { width: 5, role: 'ink' }
  }))
  parts.push(part({
    id: 'eye.iris' + side,
    bind: { joint: 'head' },
    geometry: { path: eye(ellipse(-34, 16, 18, 19)) },
    fill: { ramp: 'eye' },
    shade: [{ id: 'lower', path: eye([['M', -52, 24], ['L', -16, 24], ['L', -18, 36], ['L', -50, 36], ['Z']]), bias: 1 }]
  }))
  parts.push(part({
    id: 'eye.pupil' + side,
    bind: { joint: 'head' },
    geometry: { path: eye(ellipse(-34, 17, 8, 10)) },
    fill: { ramp: 'eye', level: 0 }
  }))
  parts.push(part({
    id: 'eye.glint' + side,
    bind: { joint: 'head' },
    geometry: { path: eye(ellipse(-41, 7, 7, 6)) },
    fill: { ramp: 'white', level: 1 }
  }))
  parts.push(part({
    id: 'eye.glint2' + side,
    bind: { joint: 'head' },
    geometry: { path: eye(ellipse(-27, 22, 3.5, 3)) },
    fill: { ramp: 'white', level: 1 }
  }))
  parts.push(part({
    id: 'eye.lash' + side,
    bind: { joint: 'head' },
    geometry: {
      path: eye([
        ['M', -59, 4],
        ['C', -58, -14, -46, -24, -34, -24],
        ['C', -22, -24, -10, -14, -9, 4],
        ['L', -9, 10],
        ['C', -12, -8, -22, -15, -34, -15],
        ['C', -46, -15, -56, -8, -59, 10],
        ['Z']
      ])
    },
    fill: { ramp: 'ink' }
  }))
  parts.push(part({
    id: 'eye.brow' + side,
    bind: { joint: 'head' },
    geometry: { path: eye([['M', -55, -34], ['C', -44, -42, -24, -42, -13, -32], ['L', -15, -26], ['C', -26, -35, -44, -35, -54, -28], ['Z']]) },
    fill: { ramp: 'ink' }
  }))
}

// 鼻与嘴（表情通道的 mouthShape 目前只驱动一个档位）
parts.push(part({
  id: 'face.nose',
  bind: { joint: 'head' },
  geometry: { path: d([['M', 0, 33], ['L', 6, 35], ['L', 1, 39], ['Z']]) },
  fill: { ramp: 'skin', level: 0 }
}))
parts.push(part({
  id: 'face.mouth',
  bind: { joint: 'head' },
  geometry: { path: d([['M', -12, 52], ['C', -5, 61, 5, 61, 12, 52], ['C', 5, 55, -5, 55, -12, 52], ['Z']]) },
  fill: { ramp: 'mouth', level: 0 }
}))

// 呆毛
parts.push(part({
  id: 'hair.ahoge',
  bind: { joint: 'head' },
  geometry: {
    path: d([
      ['M', -6, -100],
      ['C', 2, -124, 26, -134, 34, -118],
      ['C', 26, -124, 10, -116, 6, -98],
      ['Z']
    ])
  },
  fill: { ramp: 'hair', level: 2 },
  stroke: { width: 5, role: 'ink' }
}))

// 刘海（压在脸上，最后一层）
parts.push(part({
  id: 'hair.bangs',
  bind: { joint: 'head' },
  geometry: {
    path: d([
      ['M', -66, -6],
      ['C', -68, -58, -38, -88, 0, -88],
      ['C', 38, -88, 68, -58, 66, -6],
      ['L', 56, -2],
      ['L', 48, -26],
      ['L', 38, 2],
      ['L', 28, -28],
      ['L', 16, 4],
      ['L', 4, -30],
      ['L', -8, 4],
      ['L', -20, -28],
      ['L', -32, 2],
      ['L', -44, -26],
      ['L', -56, 0],
      ['Z']
    ])
  },
  fill: { ramp: 'hair' },
  stroke: { width: 7, role: 'ink' },
  shade: [{ id: 'gloss', path: d([['M', -54, -66], ['L', 54, -66], ['L', 46, -44], ['L', -46, -44], ['Z']]), bias: 'auto' }]
}))

// 双马尾放在袖子之后：长头发被自己的躯干与袖子挡住是几何事实，靠 order 把它提到手臂之上
const reorder = { 'hair.tailL': 262, 'hair.tailR': 264, 'hair.tieL': 266, 'hair.tieR': 268 }
for (const p of parts) if (reorder[p.id] !== undefined) p.order = reorder[p.id]

// ---------- 三份文档 ----------
const figure = defineFigureDoc({
  kind: 'figure',
  schemaVersion: 1,
  id: 'figure.pixel-girl',
  units: 'design',
  rig: {
    proportions: { headRatio: 1 / 6.88, shoulderWidth: 1.46, waistWidth: 0.9, hipWidth: 1.28, headWidth: 0.78, armLength: 1.75, armOut: 0.6 },
    feet: [512, 1226],
    totalHeight: 1176
  },
  parts,
  poses: {
    idle: { head: -1.5, shoulderL: 2, shoulderR: -2, elbowL: 3, elbowR: -3 },
    wave: { shoulderL: 148, elbowL: -32, head: -4 }
  },
  expressions: {
    neutral: { browRaise: 0, eyeOpen: 1, mouthShape: 0, blush: 0.5 },
    smile: { browRaise: 0.2, eyeOpen: 0.9, mouthShape: 1, blush: 0.8 }
  }
})

const palette = definePaletteDoc({
  kind: 'palette',
  schemaVersion: 1,
  id: 'girl-palette',
  ramps: {
    bg: ['#cdb9a7', '#f2ead9', '#fffaf0'],
    floor: ['#8d7867', '#a8927f', '#c6b09b'],
    skin: ['#e3a08d', '#ffd9c5', '#fff0e7'],
    hair: ['#8d3a63', '#d2609a', '#ffb0d3'],
    tail: ['#7d3157', '#c3518b', '#f79ac6'],
    cloth: ['#b3ada0', '#f2ece0', '#ffffff'],
    skirt: ['#1f2438', '#39405f', '#5d6694'],
    sock: ['#cfc9bf', '#fbf8f1', '#ffffff'],
    shoe: ['#33241f', '#54403a', '#7a5f55'],
    eye: ['#17475c', '#2f8fb0', '#8ad9ea'],
    white: ['#dfe7ee', '#ffffff', '#ffffff'],
    ink: ['#221a29', '#221a29', '#221a29'],
    mouth: ['#9e3346', '#c4526a', '#e2828f'],
    blush: ['#eda0a0', '#ffb9b9', '#ffd2d2'],
    accent: ['#9c2f28', '#d94b3f', '#f88270']
  }
})

const chain = defineRasterChainDoc({
  kind: 'raster-chain',
  schemaVersion: 1,
  id: 'chain.pixel',
  source: { kind: 'layer', ref: 'figure.pixel-girl' },
  grid: { cell: 4, anchor: [0, 0] },
  palette: 'girl-palette',
  // 顺序固定：quantize 先于 dither（反序会被 checkDoc 判 E_RASTER_OP_ORDER）
  ops: [
    { op: 'quantize', palette: 'girl-palette', metric: 'rgb' },
    { op: 'dither', matrix: 4, strength: 0.35, mode: 'ordered' }
  ]
})

// 第二条链：证明 threshold 这条 op 真的被执行（多阶 posterize 会明显压平层次，这是它的定义行为）
const posterChain = defineRasterChainDoc({
  kind: 'raster-chain',
  schemaVersion: 1,
  id: 'chain.poster',
  source: { kind: 'layer', ref: 'figure.pixel-girl' },
  grid: { cell: 4, anchor: [0, 0] },
  palette: 'girl-palette',
  ops: [
    { op: 'threshold', levels: 4 },
    { op: 'quantize', palette: 'girl-palette', metric: 'rgb' },
    { op: 'dither', matrix: 8, strength: 0.7, mode: 'ordered' }
  ]
})

const camera = defineCameraPlanDoc({
  kind: 'camera-plan',
  schemaVersion: 1,
  id: 'camera.still',
  rig: { kind: 'static', from: [512, 640], to: [512, 640] },
  target: [512, 640],
  damping: 0.8,
  fov: [32, 32]
})

// ---------- 校验 → 组合 → 渲染 ----------
const checks = {
  figure: checkDoc(figure),
  palette: checkDoc(palette),
  chain: checkDoc(chain),
  camera: checkDoc(camera)
}
for (const [name, c] of Object.entries(checks)) {
  console.log('[check]', name, c.ok ? 'ok' : 'FAILED', 'errors=' + c.errors.length)
  for (const e of c.errors) console.log('   ', e.code, e.pointer, '-', e.detail)
}
const totalPaths = checks.figure.closures.totalPaths
const closedPaths = checks.figure.closures.closedPaths
console.log('[check] closed paths', closedPaths + '/' + totalPaths)
const rem = (a, cell) => ((a % cell) + cell) % cell
console.log(
  '[check] grid remainder cell=' + chain.grid.cell +
  ' design=' + 1024 + 'x' + 1280 +
  ' → (' + rem(1024, chain.grid.cell) + ',' + rem(1280, chain.grid.cell) + ')'
)

const project = composeProject({
  id: 'demo.pixel-girl',
  fps: 24,
  canvas: { width: 1024, height: 1280 },
  upscale: 3,
  figure,
  palette,
  chain,
  camera,
  durationFrames: 1,
  background: '#f2ead9'
})
console.log('[compose] assets', JSON.stringify(project.assets, null, 0))

if (process.env.DEBUG_LAYERS) {
  const { shapeSolve } = await import('../../../packages/engine/authoring/src/solve.ts')
  const { measure } = await import('../../../packages/engine/authoring/src/geometry/measure.ts')
  const solved = shapeSolve(figure, { frame: 0 })
  console.log('[layers]', solved.layers.length)
  for (const l of solved.layers.slice(0, 200)) {
    let info = 'degenerate'
    try {
      const m = measure(l.polygon)
      info = 'bbox ' + [m.bbox.x, m.bbox.y, m.bbox.w, m.bbox.h].map((n) => Math.round(n)).join(',')
    } catch (e) {
      info = 'measure failed: ' + e.message
    }
    console.log('  ', String(l.order).padStart(4), l.id.padEnd(22), l.role.padEnd(7), 'L' + l.level, info)
  }
}

mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const result = await renderFrames(project, { outDir: OUT, range: 0 })
const ms = Date.now() - t0

console.log('[render] frames', result.frames.length, 'in', ms + 'ms')
for (const f of result.frames) {
  const st = statSync(f.path)
  console.log('[render] ', f.path.replace(REPO + '/', ''), st.size + 'B', 'sha256=' + f.sha256.slice(0, 16))
}
console.log('[render] layers', result.observations.layers, 'uniqueColors', result.observations.uniqueColors, 'paletteSize', result.observations.paletteSize)
console.log('[render] ops', result.observations.ops.join(' → '))
if (result.observations.warnings.length) console.log('[render] warnings', result.observations.warnings)
// 第二条链：同一份角色文档 + 另一条栅格链 → 另一张图（换链只改数字，不改角色）
const posterProject = composeProject({
  id: 'demo.pixel-girl-poster',
  fps: 24,
  canvas: { width: 1024, height: 1280 },
  upscale: 3,
  figure,
  palette,
  chain: posterChain,
  durationFrames: 1,
  background: '#f2ead9'
})
const posters = await renderFrames(posterProject, { outDir: join(REPO, 'out', 'demo', 'pixel-girl-poster'), range: 0 })
for (const f of posters.frames) {
  const st = statSync(f.path)
  console.log('[render] ', f.path.replace(REPO + '/', ''), st.size + 'B', 'sha256=' + f.sha256.slice(0, 16))
}
console.log('[render] poster uniqueColors', posters.observations.uniqueColors, 'ops', posters.observations.ops.join(' → '))

console.log('[describe]', JSON.stringify(describe()).slice(0, 240), '...')
