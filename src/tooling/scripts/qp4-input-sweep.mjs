/**
 * QP4-04 的「输入面」补证（E2E-QC-01 的补充记录）。
 *
 * 主矩阵用 3 帧窗口比「同一帧两臂是否不同」，对打字机/揭示类组件会落在还没显示内容的时刻，
 * 于是只能证到「随时间变化」。这里换取证方式：
 *   - 窗口加长到 W 帧；
 *   - 逐帧比（任意一帧不同就算「输入改变了画面」）；
 *   - 按输入类型逐一试（text / number / enum / series / theme），找到真正会改画面的那一个。
 *
 * 判据：某行只要有一个变体让任意一帧不同 → 该行「输入改变画面」成立，并记下是哪个输入。
 * 试遍所有变体都不同 → 这一行的声明输入在观测窗口内都不改画面（如实记成发现，不当通过）。
 *
 * 用法：
 *   node src/tooling/scripts/qp4-input-sweep.mjs --project <installed> --out <dir> --rows a,b,c [--window 12]
 *   node src/tooling/scripts/qp4-input-sweep.mjs --project <installed> --out <dir> --black shot.blacksilent --window 130
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PNG } from 'pngjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', ''))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/sweep'))
const windowFrames = Number.parseInt(opt('window', '12'), 10)
const rowsArg = (opt('rows', '') || '').split(',').filter(Boolean)
const blackRow = opt('black', '')
const variants = (opt('variants', 'text,number,enum,series,theme') || '').split(',').filter(Boolean)
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(bin)) throw new Error('no installed CLI at ' + bin)
const componentsRoot = join(pkgDir, 'components')

function manifestOf(id) {
  const [, name] = id.split('.')
  for (const group of ['atoms', 'effects', 'shots', 'segments', 'layouts', 'dataviz', 'hud', 'shared']) {
    const p = join(componentsRoot, group, name, 'manifest.json')
    if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8'))
  }
  throw new Error('component not found in package: ' + id)
}

function stageFor(modality) {
  return modality === 'three' ? 'three' : modality === 'pixi' ? 'pixi' : 'dom'
}

/** 每个变体给出两臂的槽位；不适用该变体的行给 null（跳过）。 */
function slotsFor(row, variant, arm) {
  const slots = {}
  let touched = false
  for (const input of row.inputs) {
    const name = input.name
    if (input.type === 'text') {
      if (variant === 'text') {
        slots[name] = arm === 'A' ? 'QA' : 'QABB'
        touched = true
      }
    } else if (input.type === 'number') {
      if (variant === 'number') {
        const [lo, hi] = input.range ?? [1, 2]
        slots[name] = arm === 'A' ? lo : hi
        touched = true
      }
    } else if (input.type === 'enum') {
      if (variant === 'enum') {
        const options = input.enum ?? []
        if (options.length >= 2) {
          slots[name] = arm === 'A' ? options[0] : options[1]
          touched = true
        }
      }
    } else if (input.type === 'series') {
      if (variant === 'series') {
        slots[name] = arm === 'A' ? [1, 3, 5] : [6, 2, 8]
        touched = true
      }
    }
  }
  // theme 变体：不动槽位，改主题覆盖（只有消费该 token 的组件会变）。
  if (variant === 'theme')
    return { slots: {}, theme: arm === 'A' ? null : { 'color.accent': '#ff0044', 'color.text': '#ffee00' } }
  if (!touched) return null
  return { slots, theme: null }
}

function docFor(rows, variant, arm) {
  const components = []
  rows.forEach((row, i) => {
    const v = slotsFor(row, variant, arm)
    if (!v) return
    components.push({
      path: 'r' + i,
      component: { id: row.id, version: row.version },
      stage: stageFor(row.modality),
      startFrame: i * windowFrames,
      durationFrames: windowFrames,
      slots: v.slots
    })
  })
  if (components.length === 0) return null
  const overrides = rows.map((row) => slotsFor(row, variant, arm)).find((v) => v && v.theme)
  return {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'qp4-sweep-' + variant + '-' + arm,
      width: 320,
      height: 180,
      fps: 24,
      durationFrames: rows.length * windowFrames,
      seed: 41
    },
    theme: overrides ? { base: 'dark-grid', overrides: overrides.theme } : { base: 'dark-grid' },
    components
  }
}

function digestOf(path) {
  const png = PNG.sync.read(readFileSync(path))
  const h = createHash('sha256')
  h.update(png.data)
  return h.digest('hex')
}

function render(name, doc) {
  const dir = join(outDir, name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const docPath = join(dir, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(doc, null, 2) + '\n')
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(dir, 'run')], {
    cwd: projectDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 900000
  })
  const line = (proc.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
  const payload = line ? JSON.parse(line) : null
  const ok = (proc.status === 12 || proc.status === 0) && (payload?.frames ?? 0) > 0
  return {
    ok,
    frames: payload?.frames ?? 0,
    dir: join(dir, 'run/frames'),
    error: ok ? null : ('exit=' + String(proc.status) + ' ' + String(proc.stderr ?? '')).slice(0, 400)
  }
}

const rows = rowsArg.map((id) => {
  const m = manifestOf(id)
  return { id: m.id, version: m.version, modality: m.modality, inputs: m.inputs ?? [] }
})

const results = []

if (blackRow) {
  // 单行、长窗口：黑场组件从第 120 帧才开始画声明黑场，3 帧窗口测不到。
  const m = manifestOf(blackRow)
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'qp4-black-window',
      width: 320,
      height: 180,
      fps: 24,
      durationFrames: windowFrames,
      seed: 41
    },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'r0',
        component: { id: m.id, version: m.version },
        stage: stageFor(m.modality),
        startFrame: 0,
        durationFrames: windowFrames,
        slots: {}
      }
    ]
  }
  const r = render('black-' + m.id, doc)
  if (!r.ok) {
    results.push({ id: m.id, kind: 'black', status: 'render-failed', error: r.error })
  } else {
    const frames = []
    for (let i = 1; i <= windowFrames; i++) {
      const p = join(r.dir, 'frame_' + String(i).padStart(6, '0') + '.png')
      if (!existsSync(p)) continue
      const png = PNG.sync.read(readFileSync(p))
      let dark = 0
      let n = 0
      for (let k = 0; k < png.data.length; k += 4) {
        const v = (png.data[k] + png.data[k + 1] + png.data[k + 2]) / 3
        if (v < 10) dark += 1
        n += 1
      }
      frames.push({ frame: i, darkFraction: dark / n })
    }
    const late = frames.filter((f) => f.frame >= 120)
    const early = frames.filter((f) => f.frame < 120)
    // 「整段全黑」不能只看 max/min：把逐帧 darkFraction 落盘，读的人自己判连续性。
    const blackFrames = frames.filter((f) => f.darkFraction >= 0.99).map((f) => f.frame)
    const firstBlack = blackFrames.length > 0 ? Math.min(...blackFrames) : null
    const contiguous =
      blackFrames.length > 0 && blackFrames.every((f, i) => i === 0 || f === (blackFrames[i - 1] ?? 0) + 1)
    results.push({
      id: m.id,
      kind: 'black',
      windowFrames,
      frames: frames.length,
      maxDarkLate: late.length > 0 ? Math.max(...late.map((f) => f.darkFraction)) : null,
      minDarkEarly: early.length > 0 ? Math.min(...early.map((f) => f.darkFraction)) : null,
      firstDarkFrame: firstBlack,
      darkFramesContiguous: contiguous,
      perFrameDark: frames.map((f) => [f.frame, Number(f.darkFraction.toFixed(4))]),
      status: firstBlack !== null && contiguous && firstBlack >= 120 ? 'declared-black-observed' : 'no-black-observed'
    })
  }
} else {
  for (const variant of variants) {
    const docA = docFor(rows, variant, 'A')
    const docB = docFor(rows, variant, 'B')
    if (!docA || !docB) continue
    const a = render('sweep-' + variant + '-A', docA)
    const b = render('sweep-' + variant + '-B', docB)
    for (const [i, row] of rows.entries()) {
      const v = slotsFor(row, variant, 'A')
      if (!v) continue
      const entry = { id: row.id, variant, status: 'unknown' }
      if (!a.ok || !b.ok) {
        entry.status = 'render-failed'
        entry.error = a.error ?? b.error
        results.push(entry)
        continue
      }
      let differs = false
      let compared = 0
      for (let k = 1; k <= windowFrames; k++) {
        const fa = join(a.dir, 'frame_' + String(i * windowFrames + k).padStart(6, '0') + '.png')
        const fb = join(b.dir, 'frame_' + String(i * windowFrames + k).padStart(6, '0') + '.png')
        if (!existsSync(fa) || !existsSync(fb)) continue
        compared += 1
        if (digestOf(fa) !== digestOf(fb)) differs = true
      }
      entry.status = compared === 0 ? 'missing-frames' : differs ? 'input-changes-picture' : 'no-effect'
      entry.framesCompared = compared
      results.push(entry)
    }
  }
}

mkdirSync(outDir, { recursive: true })
const file = join(outDir, blackRow ? 'black-window.json' : 'sweep.json')
writeFileSync(file, JSON.stringify({ generatedAt: new Date().toISOString(), windowFrames, results }, null, 2) + '\n')
const summary = results.reduce((acc, r) => {
  acc[r.status] = (acc[r.status] ?? 0) + 1
  return acc
}, {})
console.log('SWEEP', JSON.stringify({ rows: results.length, byStatus: summary }))
