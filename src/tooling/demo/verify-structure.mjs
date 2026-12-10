/**
 * 结构原语三层验收：查工序（闭式解对账）/ 查身份（左右、删除、挪动）/ 查结果（脸部指标前后）。
 * 跑法：node --experimental-strip-types src/tooling/demo/verify-structure.mjs
 */
import { join } from 'node:path'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'
import { structureHeight } from '../../../packages/engine/authoring/src/tone.ts'
import { canvasFrame, resolveMeasure } from '../../../packages/engine/authoring/src/layout/frame.ts'
import { cellMask } from '../../../packages/engine/authoring/src/rasterize/gridfill.ts'
import { gridCanvas } from '../../../packages/engine/authoring/src/tone/roles.ts'
import { doc } from './sketch-miku.mjs'

const OUT = join(process.cwd(), 'out', 'verify-structure')
const PITCH = doc.pitch
const canvas = gridCanvas(doc.canvas.width, doc.canvas.height, PITCH)
const COLS = canvas.cols
const ROWS = canvas.rows
const ANCHOR = [0, 0]

const ink = [{ id: 'skin', color: '#dddddd', angle: 0 }]
const baseDoc = { ...doc, inks: ink, paper: '#000000', groups: {} }

// ---------- 查工序：结构单独成景，逐格对数学闭式解 ----------
const slabShape = {
  kind: 'rrect',
  frame: 'canvas',
  u: 0.5,
  v: 0.5,
  w: { cells: 40 },
  h: { cells: 30 },
  r: { cells: 1 }
}
const bump = { kind: 'bump', at: { frame: 'canvas', u: 0.5, v: 0.5 }, r: { of: 'canvas', dim: 'w', k: 0.12 }, h: 0.8 }
const slabNo = { ...baseDoc, id: 'slab-no', parts: [{ id: 'slab', tone: 'mid', ink: 'skin', shape: slabShape }] }
const slabYes = {
  ...baseDoc,
  id: 'slab-yes',
  parts: [{ id: 'slab', tone: 'mid', ink: 'skin', shape: slabShape, structures: [bump] }]
}
const Hno = renderSketch(slabNo, { outDir: OUT, name: 'slab-no', collect: true }).collect.heightOf.slab
const Hyes = renderSketch(slabYes, { outDir: OUT, name: 'slab-yes', collect: true }).collect.heightOf.slab
// 引擎会把 >= 1.5 格的长度对齐到格（142.92px → 140px），所以对账必须用引擎实际解析出的半径；
// 用未对齐的像素值去比，误差会是 0.8×(1/140²−1/142.92²)×d² ≈ 3.2e-2，看起来像实现错了。
const mctx = {
  frames: new Map([['canvas', canvasFrame(doc.canvas.width, doc.canvas.height)]]),
  units: {},
  cell: PITCH,
  snap: doc.snap?.sizes !== 'none'
}
const px = (p) => ({ x: p.u * doc.canvas.width, y: p.v * doc.canvas.height })
const resolveAt = (p) => px(p)

// 三种分支都要对账：点+圆滑（凹/凸）、线段+圆滑（脊/沟）、线段+折线（褶）。
// 名词的符号由引擎给，所以这里按名词写正幅度（凹/沟传正数）。
const cases = [
  { label: '凸 bump（点·圆滑）', spec: bump },
  {
    label: '凹 dent（点·圆滑, 负）',
    spec: { kind: 'dent', at: { frame: 'canvas', u: 0.4, v: 0.45 }, r: { of: 'canvas', dim: 'w', k: 0.09 }, h: 0.5 }
  },
  {
    label: '脊 ridge（线段·圆滑）',
    spec: {
      kind: 'ridge',
      at: { frame: 'canvas', u: 0.3, v: 0.55 },
      to: { frame: 'canvas', u: 0.7, v: 0.42 },
      r: { of: 'canvas', dim: 'w', k: 0.07 },
      h: 0.6
    }
  },
  {
    label: '沟 groove（线段·圆滑, 负）',
    spec: {
      kind: 'groove',
      at: { frame: 'canvas', u: 0.3, v: 0.4 },
      to: { frame: 'canvas', u: 0.7, v: 0.6 },
      r: { of: 'canvas', dim: 'w', k: 0.06 },
      h: 0.5
    }
  },
  {
    label: '褶 fold（线段·折线）',
    spec: {
      kind: 'fold',
      at: { frame: 'canvas', u: 0.25, v: 0.5 },
      to: { frame: 'canvas', u: 0.75, v: 0.5 },
      r: { of: 'canvas', dim: 'w', k: 0.1 },
      h: 0.45
    }
  }
]
const SIGN = { bump: 1, ridge: 1, dent: -1, groove: -1, fold: 0 }
for (const c of cases) {
  const s = c.spec
  const yes = renderSketch(
    {
      ...baseDoc,
      id: 'slab-' + s.kind,
      parts: [
        {
          id: 'slab',
          tone: 'mid',
          ink: 'skin',
          shape: slabShape,
          structures: [{ ...s, h: SIGN[s.kind] === 0 ? s.h : Math.abs(s.h) }]
        }
      ]
    },
    { outDir: OUT, name: 'slab-' + s.kind, collect: true }
  ).collect.heightOf.slab
  const a = resolveAt(s.at)
  const b = s.to ? resolveAt(s.to) : undefined
  const closed = {
    kind: s.kind,
    at: [a.x, a.y],
    to: b ? [b.x, b.y] : undefined,
    r: resolveMeasure(s.r, mctx),
    h: SIGN[s.kind] === 0 ? s.h : Math.abs(s.h) * SIGN[s.kind],
    sharp: s.kind === 'fold' ? 1 : s.sharp
  }
  let maxErr = 0
  let sumErr = 0
  let n = 0
  for (let i = 0; i < COLS * ROWS; i++) {
    if (Hno[i] === 0 && yes[i] === 0) continue
    const col = i % COLS
    const row = (i - col) / COLS
    const x = ANCHOR[0] + (col + 0.5) * PITCH
    const y = ANCHOR[1] + (row + 0.5) * PITCH
    const e = Math.abs(yes[i] - Hno[i] - structureHeight(closed, x, y))
    maxErr = Math.max(maxErr, e)
    sumErr += e
    n++
  }
  console.log(
    '【查工序·' +
      c.label +
      '】格数 ' +
      n +
      '  最大误差 ' +
      maxErr.toExponential(2) +
      '  平均误差 ' +
      (sumErr / n).toExponential(2) +
      (maxErr < 1e-5 ? ' ✓' : ' ✗')
  )
}

// ---------- 查身份 ----------
// 1) 左右不绑反：只在左边放一个凸起
const leftOnly = {
  ...baseDoc,
  id: 'left',
  parts: [
    {
      id: 'slab',
      tone: 'mid',
      ink: 'skin',
      shape: slabShape,
      structures: [{ ...bump, at: { frame: 'canvas', u: 0.25, v: 0.5 } }]
    }
  ]
}
const HL = renderSketch(leftOnly, { outDir: OUT, name: 'left', collect: true }).collect.heightOf.slab
let bestI = 0
let bestH = -Infinity
for (let i = 0; i < HL.length; i++)
  if (HL[i] > bestH) {
    bestH = HL[i]
    bestI = i
  }
const bestCol = bestI % COLS
const bestX = ANCHOR[0] + (bestCol + 0.5) * PITCH
console.log(
  '【查身份·左右】声明在 u=0.25（左），高度最高点落在 x=' +
    bestX.toFixed(1) +
    '（画布中线 ' +
    (doc.canvas.width / 2).toFixed(1) +
    '）→ ' +
    (bestX < doc.canvas.width / 2 ? '在左侧 ✓' : '在右侧 ✗')
)

// 2) 删一条声明只影响该部件；3) 挪一条声明只影响目标部件
// 对照必须基于**本文档自己的**组定义：miku 文档用 { use:'figure', params:{…} } 覆盖了一大串参数，
// 另起一份 figureGroups.figure 原参数当对照，比出来的是参数差、不是结构差（踩过一次）。
const groupParts = doc.groups.figure.parts
const faceStructures = groupParts.find((p) => p.id === 'face').structures
const variant = (id, edit) => ({
  ...doc,
  id,
  groups: { ...doc.groups, figure: { ...doc.groups.figure, parts: groupParts.map(edit) } }
})
const withoutLast = (p) =>
  p.id === 'face' ? { ...p, structures: faceStructures.slice(0, faceStructures.length - 1) } : p
const withAll = { ...doc, id: 'all' }
const dropOne = variant('drop1', withoutLast)
const moved = variant('moved', (p) =>
  p.id === 'body'
    ? { ...p, structures: [...(p.structures ?? []), faceStructures[faceStructures.length - 1]] }
    : withoutLast(p)
)
const A = renderSketch(withAll, { outDir: OUT, name: 'all', collect: true }).collect
const B = renderSketch(dropOne, { outDir: OUT, name: 'drop1', collect: true }).collect
const C = renderSketch(moved, { outDir: OUT, name: 'moved', collect: true }).collect
// NaN 参与比较恒为 false：整层 NaN 会看起来「没变化」。所以这里用「不满足 |a-b| <= 1e-6 就算变化」，
// 非有限值一律算作变化；缺键也单独报出来，不让缺失伪装成 0。
const nonFinite = (g) => {
  if (!g) return -1
  let n = 0
  for (const v of g) if (!Number.isFinite(v)) n++
  return n
}
const samePart = (x, y) => {
  const a = x ?? new Float32Array(COLS * ROWS)
  const b = y ?? new Float32Array(COLS * ROWS)
  let d = 0
  for (let i = 0; i < a.length; i++) if (!(Math.abs(a[i] - b[i]) <= 1e-6)) d++
  return d
}
const missing = (o, id) => (o.heightOf[id] ? 'ok' : '缺键')
console.log(
  '【探针】高度场键 ' +
    Object.keys(A.heightOf).length +
    ' 个；非有限值 ' +
    ['miku.face', 'miku.body', 'miku.hair']
      .map((id) => id + ' ' + missing(A, id) + '/' + nonFinite(A.heightOf[id]))
      .join(' ') +
    '；单件对账 nonFinite：无结构 ' +
    nonFinite(Hno) +
    '、有结构 ' +
    nonFinite(Hyes)
)
const faceDiff = samePart(A.heightOf['miku.face'], B.heightOf['miku.face'])
const bodyDiffWhenDrop = samePart(A.heightOf['miku.body'], B.heightOf['miku.body'])
const bodyDiffWhenMove = samePart(B.heightOf['miku.body'], C.heightOf['miku.body'])
const faceDiffWhenMove = samePart(B.heightOf['miku.face'], C.heightOf['miku.face'])
const othersWhenMove = ['miku.hair', 'miku.neck', 'miku.bang', 'miku.eyeWh']
  .map((id) => id + ':' + samePart(A.heightOf[id], C.heightOf[id]))
  .join(' ')
console.log(
  '【查身份·删除】删掉脸的第 6 条结构：脸自身变化格 ' +
    faceDiff +
    '，躯干变化格 ' +
    bodyDiffWhenDrop +
    ' → ' +
    (faceDiff > 0 && bodyDiffWhenDrop === 0 ? '只影响该部件 ✓' : '✗')
)
console.log(
  '【查身份·挪动】把这条从脸挪到躯干：躯干变化格 ' +
    bodyDiffWhenMove +
    '，脸变化格 ' +
    faceDiffWhenMove +
    '（应为 0），其余件 ' +
    othersWhenMove +
    ' → ' +
    (bodyDiffWhenMove > 0 && faceDiffWhenMove === 0 ? '只影响目标部件 ✓' : '✗')
)

// ---------- 查结果：脸部指标前后 ----------
const faceNoStructures = variant('face-no', (p) => (p.id === 'face' ? { ...p, structures: [] } : p))
const Rno = renderSketch(faceNoStructures, { outDir: OUT, name: 'face-no', collect: true }).collect
const Ryes = A
const face = resolveSketch(doc).parts.find((p) => p.id === 'miku.face')
const faceMask = cellMask(face.polygon, canvas)
const faceCells = []
for (let i = 0; i < faceMask.on.length; i++) if (faceMask.on[i] === 1) faceCells.push(i)
const LEVELS = 6
// 按脸**自己**的点径量（radiusOf），不用合成结果：脸有 1/3 被头发压着，
// 用 cellRadius 量到的主要是头发，件内结构大半进不了指标。
function band(run) {
  const own = run.radiusOf['miku.face'] ?? new Float32Array(COLS * ROWS)
  const vals = faceCells.map((i) => own[i])
  const hi = Math.max(0.01, ...vals)
  const lv = new Map(
    faceCells.map((i, k) => [i, Math.min(LEVELS - 1, Math.max(0, Math.floor((vals[k] / hi) * LEVELS)))])
  )
  let pairs = 0
  let jump = 0
  for (const i of faceCells) {
    const c = i % COLS
    const r = (i - c) / COLS
    if (c + 1 < COLS && faceMask.on[i + 1] === 1) {
      pairs++
      if (Math.abs(lv.get(i) - lv.get(i + 1)) >= 2) jump++
    }
    if (r + 1 < ROWS && faceMask.on[i + COLS] === 1) {
      pairs++
      if (Math.abs(lv.get(i) - lv.get(i + COLS)) >= 2) jump++
    }
  }
  const rowsSet = new Set(faceCells.map((i) => (i - (i % COLS)) / COLS))
  let widest = 0
  let bands5 = 0
  for (const r of rowsSet) {
    let start = -1
    let cur = -2
    for (let c = 0; c <= COLS; c++) {
      const i = r * COLS + c
      const inside = c < COLS && faceMask.on[i] === 1
      const v = inside ? lv.get(i) : -9
      if (v !== cur) {
        if (cur >= 0 && start >= 0) {
          const w = c - start
          widest = Math.max(widest, w)
          if (w >= 5) bands5++
        }
        start = inside ? c : -1
        cur = v
      }
    }
  }
  return { jumpRatio: pairs ? jump / pairs : 0, widest, bands5 }
}
const bNo = band(Rno)
const bYes = band(Ryes)
const f2 = (v) => (v * 100).toFixed(2) + '%'
console.log('【查结果·脸】无结构 → 有结构')
console.log('  最宽等色带 ' + bNo.widest + ' 格 → ' + bYes.widest + ' 格')
console.log('  ≥5 格等色带 ' + bNo.bands5 + ' 条 → ' + bYes.bands5 + ' 条')
console.log('  相邻格差两档以上 ' + f2(bNo.jumpRatio) + ' → ' + f2(bYes.jumpRatio))

// 细线 + 确定性
const lines = resolveSketch(doc).parts.filter((p) => p.material === 'line' || (p.stroke && p.stroke.cells <= 2))
let unbroken = 0
const lineRows = []
for (const p of lines) {
  const m = cellMask(p.polygon, canvas)
  const colsHit = new Set()
  let x0 = 1e9,
    x1 = -1
  for (let i = 0; i < COLS * ROWS; i++) {
    if (m.on[i] !== 1) continue
    const isGap = p.material === 'line'
    if (isGap ? Ryes.knockMask[i] < 0.5 : Ryes.cellRadius[i] <= 0.25) continue
    const c = i % COLS
    colsHit.add(c)
    x0 = Math.min(x0, c)
    x1 = Math.max(x1, c)
  }
  const span = x1 - x0 + 1
  const cont = span > 0 ? colsHit.size / span : 0
  if (cont >= 0.95) unbroken++
  lineRows.push(p.id + ' ' + (cont * 100).toFixed(0) + '%')
}
console.log('【查结果·细线】' + lines.length + ' 条，连续度≥95% 的 ' + unbroken + ' 条：' + lineRows.join(', '))
const shas = []
for (let k = 0; k < 10; k++) shas.push(renderSketch(doc, { outDir: join(OUT, 'det'), name: 'r' + k }).sha256)
console.log('【查结果·确定性】连渲 10 次唯一 sha ' + new Set(shas).size)
const all = A.visibility.filter((v) => v.declared > 20).map((v) => v.id + ' ' + (v.ratio * 100).toFixed(1) + '%')
console.log('【可见率】' + all.join(', '))
