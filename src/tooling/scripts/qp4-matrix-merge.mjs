/**
 * 把多次跑法的矩阵合成一份可复核的并集（QP4-04），并挂上输入面补证与黑场长窗口证据。
 *
 * 合并规则写死并打印：同一个 id 取优先级最高的状态
 *   covered > covered-animated > static > blank > missing-frames > render-failed
 * （有更强的证据就用更强的），每行记下它来自哪一次跑法。
 *
 * 证据分两层，**不合并成一个 covered**：
 *   status      —— 帧级：有内容、两臂不同 / 随时间变化 / 静态
 *   inputFace   —— 输入面：哪一个声明输入真的改变了画面（来自 sweep 的逐帧比较）
 *   black       —— 黑场：长窗口里声明黑场是否被观测到（来自 black-window）
 *
 * 用法：
 *   node src/tooling/scripts/qp4-matrix-merge.mjs --out <dir> --run <dir>[:tag]... [--sweep <dir>] [--black <file>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const outDir = resolve(opt('out', 'out/quality-convergence/QP4'))
const sweepDir = opt('sweep', '')
const blackFile = opt('black', '')
const runs = []
for (let i = 0; i < args.length; i++) {
  if (args[i] !== '--run') continue
  const spec = args[i + 1] ?? ''
  const [dir, tag] = spec.split(':')
  runs.push({ dir: resolve(dir), tag: tag ?? resolve(dir).split('/').pop() })
}
if (runs.length === 0) throw new Error('give at least one --run <dir>[:tag]')

const PRIORITY = ['covered', 'covered-animated', 'static', 'blank', 'missing-frames', 'render-failed']
const rank = (status) => {
  const i = PRIORITY.indexOf(status)
  return i < 0 ? PRIORITY.length : i
}

const merged = new Map()
const sources = []
for (const run of runs) {
  const file = join(run.dir, 'matrix.json')
  if (!existsSync(file)) throw new Error('no matrix.json in ' + run.dir)
  const doc = JSON.parse(readFileSync(file, 'utf8'))
  sources.push({ tag: run.tag, file, rows: doc.rows, covered: doc.covered, byStatus: doc.byStatus })
  for (const row of doc.matrix) {
    const prev = merged.get(row.id)
    if (!prev || rank(row.status) < rank(prev.status)) merged.set(row.id, { ...row, source: run.tag })
  }
}

// 输入面补证：每个 id 取「第一个让画面改变的变体」，否则取「试过但没有效果」的变体清单。
const inputFace = new Map()
if (sweepDir) {
  const file = join(resolve(sweepDir), 'sweep.json')
  if (!existsSync(file)) throw new Error('no sweep.json in ' + resolve(sweepDir))
  const doc = JSON.parse(readFileSync(file, 'utf8'))
  for (const r of doc.results) {
    const prev = inputFace.get(r.id) ?? { id: r.id, windowFrames: doc.windowFrames, hit: null, tried: [] }
    if (r.status === 'input-changes-picture') {
      prev.hit = prev.hit ?? r.variant
    } else {
      prev.tried.push({ variant: r.variant, status: r.status })
    }
    inputFace.set(r.id, prev)
  }
}

const black = new Map()
if (blackFile) {
  const file = resolve(blackFile)
  if (!existsSync(file)) throw new Error('no black window file at ' + file)
  for (const r of JSON.parse(readFileSync(file, 'utf8')).results) black.set(r.id, r)
}

const matrix = [...merged.values()]
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  .map((row) => {
    const face = inputFace.get(row.id) ?? null
    const blackRow = black.get(row.id) ?? null
    // 证据分级（互斥，按强弱）。四类分开，**不把「组件可见」算成「输入改变画面」**：
    //   declared-input-changes-picture —— 有声明槽位，B 臂换值后画面不同
    //   theme-or-value-changes-picture —— 槽位换值没变画面，但主题 token / 数值参数变了（sweep 命中）
    //   component-visible-only         —— 组件**没有声明输入**，B 臂把 rect 收成 1×1 后画面不同（证明它贡献像素）
    //   declared-black                 —— 长窗口里声明黑场被观测到
    const hasInputs = (row.inputs ?? []).length > 0
    let behavior = 'none'
    if (blackRow && blackRow.status === 'declared-black-observed') behavior = 'declared-black'
    else if (row.status === 'covered' && hasInputs) behavior = 'declared-input-changes-picture'
    else if (row.status === 'covered' && !hasInputs) behavior = 'component-visible-only'
    else if (face && face.hit) behavior = 'theme-or-value-changes-picture'
    else if (row.status === 'covered-animated') behavior = 'animation-only'
    else if (row.status === 'static') behavior = 'static'
    return {
      id: row.id,
      modality: row.modality,
      inputs: row.inputs,
      status: row.status,
      source: row.source,
      frameRange: row.frameRange,
      aMaxStd: row.aMaxStd,
      armDiffers: row.armDiffers,
      probeOutsideVocabulary: row.probeOutsideVocabulary === true,
      aAnimated: row.aAnimated,
      inputFace: face ? { windowFrames: face.windowFrames, hitVariant: face.hit, tried: face.tried } : null,
      blackWindow: blackRow,
      behavior
    }
  })

const byStatus = matrix.reduce((acc, r) => {
  acc[r.status] = (acc[r.status] ?? 0) + 1
  return acc
}, {})
const byBehavior = matrix.reduce((acc, r) => {
  acc[r.behavior] = (acc[r.behavior] ?? 0) + 1
  return acc
}, {})
const payload = {
  matrixVersion: 'qp4-2-merged',
  generatedAt: new Date().toISOString(),
  mergeRule: 'per id: ' + PRIORITY.join(' > '),
  sources,
  sweep: sweepDir ? resolve(sweepDir) : null,
  blackWindow: blackFile ? resolve(blackFile) : null,
  rows: matrix.length,
  covered: matrix.filter((r) => r.status === 'covered' || r.status === 'covered-animated').length,
  withInputEffect: matrix.filter(
    (r) => r.behavior === 'declared-input-changes-picture' || r.behavior === 'theme-or-value-changes-picture'
  ).length,
  visibleOnly: matrix.filter((r) => r.behavior === 'component-visible-only').length,
  declaredBlackObserved: matrix.filter((r) => r.behavior === 'declared-black').length,
  animationOnly: matrix.filter((r) => r.behavior === 'animation-only').length,
  red: matrix.filter((r) => r.behavior === 'static' || r.behavior === 'none').map((r) => r.id),
  byStatus,
  byBehavior,
  matrix
}
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'matrix-merged.json'), JSON.stringify(payload, null, 2) + '\n')
console.log(
  'MERGED',
  JSON.stringify({
    rows: payload.rows,
    covered: payload.covered,
    withInputEffect: payload.withInputEffect,
    visibleOnly: payload.visibleOnly,
    declaredBlackObserved: payload.declaredBlackObserved,
    animationOnly: payload.animationOnly,
    red: payload.red,
    byBehavior
  })
)
