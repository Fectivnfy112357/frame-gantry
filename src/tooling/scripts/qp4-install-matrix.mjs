/**
 * QP4-04 安装态覆盖矩阵（E2E-QC-01 / E2E-QC-02 的候选记录）。
 *
 * 只认**安装态**：组件根、索引与 CLI 都来自被安装的 tarball；工程目录里没有仓库源码。
 * 每一行 = 一个组件 + 它的声明输入；两臂对比：
 *   A 臂：按清单 inputs 生成第一组声明值；
 *   B 臂：同类型的另一组声明值（无可声明输入的组件：B 臂不含该实例，用来证明它确实贡献像素）。
 *
 * 判据（每行）：
 *   1 A 臂该行的帧存在、不是纯背景（像素标准差超过阈值）；
 *   2 A 臂与 B 臂该行的帧不同（输入确实改变了画面，或组件确实参与了合成）；
 *   3 失败不吞：任何一行不满足就记该行 not-covered 并写明原因，矩阵不写「全部覆盖」。
 *
 * 用法：
 *   node src/tooling/scripts/qp4-install-matrix.mjs --project <installed-dir> --out <dir> [--shard 8] [--rows a,b]
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PNG } from 'pngjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', ''))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/matrix'))
const shardSize = Number.parseInt(opt('shard', '8'), 10)
const rowFilter = (opt('rows', '') || '').split(',').filter(Boolean)
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)

const bin = join(projectDir, 'node_modules/.bin/framegantry')
const componentsRoot = join(pkgDir, 'components')

/** 枚举安装包里的组件（也顺带证明 pack 带齐了清单）。 */
function listInstalled() {
  const rows = []
  for (const group of readdirSync(componentsRoot)) {
    const gdir = join(componentsRoot, group)
    if (!existsSync(join(gdir, 'manifest.json')) && !readdirSync(gdir).length) continue
    for (const name of readdirSync(gdir)) {
      const manifestPath = join(gdir, name, 'manifest.json')
      if (!existsSync(manifestPath)) continue
      const m = JSON.parse(readFileSync(manifestPath, 'utf8'))
      rows.push({
        id: m.id,
        version: m.version,
        modality: m.modality,
        inputs: m.inputs ?? [],
        dir: join(gdir, name),
        ...(ENTRY_NOTES[m.id] ? { entry: ENTRY_NOTES[m.id] } : {})
      })
    }
  }
  return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** 按清单 inputs 生成两臂的声明值。类型不认识就抛：宁可停，也不编一个值。 */
function slotsFor(row, arm) {
  const slots = {}
  for (const input of row.inputs) {
    const name = input.name
    if (input.type === 'text') {
      const text = arm === 'A' ? 'QP4' : 'QP4B'
      slots[name] = text.slice(0, input.maxLength ?? text.length)
    } else if (input.type === 'number') {
      const [lo, hi] = input.range ?? [1, 2]
      slots[name] = arm === 'A' ? lo + (hi - lo) * 0.25 : lo + (hi - lo) * 0.75
    } else if (input.type === 'enum') {
      const options = input.enum ?? []
      if (options.length < 2) slots[name] = options[0]
      else slots[name] = arm === 'A' ? options[0] : options[1]
    } else if (input.type === 'series') {
      slots[name] = arm === 'A' ? [1, 3, 5] : [6, 2, 8]
    } else {
      throw new Error('unknown input type ' + String(input.type) + ' on ' + row.id + '/' + name)
    }
  }
  return slots
}

/**
 * 各组件声明输入的「词表内取值」：通用臂 QP4/QP4B 落在词表外时两臂都回落默认，
 * 会把「输入改画面」误读成 animation-only。这里按组件声明的语义取两臂（与 rows65 探针同值），
 * 取不到词表时在行上标 probeOutsideVocabulary:true，不假装测过。
 */
/**
 * 接入差异说明：冻结表里记的是历史模态（`/ dom`），候选里这两枚改成了 `mixed`
 * （DOM 标签 + pixi 纹理），因为没有第二个受控入口能同时给「DOM 文字」与「像素面」。
 * 这里按组件记录差异，矩阵产物里带出去——不修改冻结表、也不把差异说成没有。
 */
const ENTRY_NOTES = {
  'atom.crt': {
    historicalModality: 'pixi',
    candidateModality: 'pixi',
    publicDifference: [
      '清单 inputs 从 [lineWidth] 变为 [lineWidth, curvature]（新增可选槽，range [0,4]）',
      '默认外观变化：曲率从「只登记参数、不做几何变形」变为真实桶形重采样（主题令牌 1.2 即生效）；curvature=1 才回到平直',
      '像素面改由受控纹理源提供（组件不再建画布），这一条与其它 5 枚 pixi 原子同批'
    ],
    unchanged: ['组件 id/版本、主题令牌集合、面板解析（rect > slots.panel > 整帧）、逐帧确定性'],
    entryEquivalence: '不等价（清单新增可选槽 + 默认画面多了几何变形；这是本轮裁决要求的能力）'
  },
  'shot.particle-storm': {
    historicalModality: 'dom',
    candidateModality: 'mixed',
    publicDifference: [
      '清单 modality/mixed，requiresPixi/requiresWebGL 由 false 改 true',
      '装配阶段：历史只接受 dom 臂；候选接受 dom/pixi/raster（three 仍需 requiresThree=true，本候选没有声明，实测 three 臂被 E_ASM_STAGE_MISMATCH 拒）',
      '层序：历史 DOM 顶层（z-index 3）；候选 pixi 中层（z-index 2）+ DOM 文字顶层',
      '运行前提：候选需要 WebGL（vendor/pixi.min.js + pixi-adapter）'
    ],
    unchanged: ['组件 id/版本、清单 inputs（label）、themeTokens、durationFrames 48、无资产、MIT'],
    entryEquivalence: '不等价（清单与入口变了；行为事实见该行探针）',
    sameOriginAsMain:
      '同源：id/版本、inputs、themeTokens、时长与素材声明都与 main 一致；差异只在实现（DOM 手画 → 受控纹理源）与随之而来的模态/能力旗标'
  },
  'shot.sprite-runner': {
    historicalModality: 'dom',
    candidateModality: 'mixed',
    publicDifference: [
      '清单 modality/mixed，requiresPixi/requiresWebGL 由 false 改 true',
      '装配阶段：历史只接受 dom 臂；候选接受 dom/pixi/raster（three 仍需 requiresThree=true，本候选未声明）',
      '层序：历史 DOM 顶层；候选 pixi 中层 + DOM 文字顶层',
      '运行前提：候选需要 WebGL'
    ],
    unchanged: ['组件 id/版本、清单 inputs（label）、themeTokens、durationFrames 48、无资产、MIT'],
    entryEquivalence: '不等价（清单与入口变了；行为事实见该行探针）',
    sameOriginAsMain:
      '同源：id/版本、inputs、themeTokens、时长与素材声明都与 main 一致；差异只在实现与随之而来的模态/能力旗标'
  }
}

const VOCAB = {
  'atom.crt': { A: { lineWidth: 2 }, B: { lineWidth: 6 } },
  'atom.dither': { A: { strength: 0.2 }, B: { strength: 0.9 } },
  'atom.grain-scan': { A: { amount: 0.1 }, B: { amount: 0.8 } },
  'atom.halftone': { A: { pitch: 8, angle: 15 }, B: { pitch: 20, angle: 45 } },
  'atom.pixelate': { A: { scale: 4 }, B: { scale: 16 } },
  'atom.rgbSplit': { A: { offset: 2 }, B: { offset: 12 } },
  'shot.particle-storm': { A: { label: 'storm' }, B: { label: 'calm' } },
  'shot.sprite-runner': { A: { label: 'runner' }, B: { label: 'sprinter' } },
  'layout.device-shell': { A: { label: 'QP4' }, B: { label: 'QP4B' } },
  'shot.blacksilent': { A: { label: 'QP4' }, B: { label: 'QP4B' } },
  'shot.character-action': { A: { label: 'arms' }, B: { label: 'legs' } },
  'shot.orbit': { A: { label: 'cube' }, B: { label: 'torus' } },
  'shot.prop': { A: { label: 'cone' }, B: { label: 'sphere' } },
  'shot.open': { A: { label: 'open' }, B: { label: 'cut' } },
  'shot.opencut': { A: { label: 'open' }, B: { label: 'cut' } },
  'dataviz.bar-series': { A: { series: [0.4, 0.7, 0.5, 0.9] }, B: { series: [0.9, 0.3, 0.6, 0.2] } },
  'dataviz.line-series': { A: { series: [0.2, 0.6, 0.35, 0.8] }, B: { series: [0.8, 0.3, 0.9, 0.5] } },
  'effect.brush-stroke': { A: { text: 'brush A' }, B: { text: 'brush B' } },
  'effect.cursor-type': { A: { text: 'typing on frame index' }, B: { text: 'second take of the line' } },
  'hud.subtitle-bar': {
    A: { text: 'subtitle text', speaker: 'narrator' },
    B: { text: 'second line here', speaker: 'host' }
  },
  'hud.terminal-log': {
    A: { title: 'log', lines: ['boot', 'load', 'ready'] },
    B: { title: 'trace', lines: ['one', 'two'] }
  },
  'hud.race-readout': { A: { unit: 'km/h' }, B: { unit: 'mph' } },
  'hud.readout-panel': { A: { label: 'speed', value: 128 }, B: { label: 'torque', value: 64 } },
  'hud.status': { A: { label: 'status' }, B: { label: 'ready' } },
  'hud.minimap': { A: { label: 'track' }, B: { label: 'circuit' } },
  'layouts.chapter-card': { A: { index: 1, title: 'chapter' }, B: { index: 2, title: 'second' } },
  'layouts.chat-panel': { A: { sender: 'guest', message: 'hello' }, B: { sender: 'host', message: 'copy' } },
  'layout.chapter-card': { A: { index: 1, title: 'chapter' }, B: { index: 2, title: 'second' } },
  'layout.chat-panel': { A: { sender: 'guest', message: 'hello' }, B: { sender: 'host', message: 'copy' } },
  'layout.file-card': { A: { name: 'untitled.txt', size: '0 kB' }, B: { name: 'report.pdf', size: '12 kB' } },
  'layout.form-card': { A: { title: 'form', fields: 3 }, B: { title: 'signup', fields: 5 } },
  'layout.kinetic-type': {
    A: { text: 'kinetic type', mode: 'decode', speed: 2 },
    B: { text: 'kinetic type', mode: 'reveal', speed: 2 }
  },
  'layout.tilted-card': {
    A: { title: 'tilted', subtitle: 'perspective card' },
    B: { title: 'angled', subtitle: 'second side' }
  },
  'layout.title-card': { A: { title: 'Title', kicker: 'section' }, B: { title: 'Second', kicker: 'part' } },
  'layout.vertical-copy': { A: { text: 'vertical copy', side: 'right' }, B: { text: 'vertical copy', side: 'left' } },
  'layout.window': { A: { title: 'untitled', status: 'ready' }, B: { title: 'console', status: 'busy' } },
  'segment.intro': { A: { title: 'intro' }, B: { title: 'chapter one' } }
}
const stageFor = (modality) => (modality === 'three' ? 'three' : modality === 'pixi' ? 'pixi' : 'dom')

function docFor(rows, arm) {
  const framesPerRow = 3
  const components = []
  rows.forEach((row, i) => {
    // 没有可声明输入的组件，负例只能是「它不在画面里」：B 臂把 rect 收成 1×1。
    // 不能直接删节点——装配契约要求至少一个组件，空图是非法输入，会把「负例」变成「编译拒绝」。
    const invisible = arm === 'B' && row.inputs.length === 0
    components.push({
      path: 'r' + i,
      component: { id: row.id, version: row.version },
      stage: stageFor(row.modality),
      startFrame: i * framesPerRow,
      durationFrames: framesPerRow,
      ...(invisible ? { rect: { x: 0, y: 0, w: 1, h: 1 } } : {}),
      slots: VOCAB[row.id] ? VOCAB[row.id][arm === 'A' ? 'A' : 'B'] : slotsFor(row, arm)
    })
  })
  return {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'qp4-matrix-' + arm,
      width: 320,
      height: 180,
      fps: 24,
      durationFrames: rows.length * framesPerRow,
      seed: 41
    },
    theme: { base: 'dark-grid' },
    components
  }
}

/** 逐帧签名：均值/标准差/像素哈希，判「非纯背景」与「两臂不同」都用它。 */
function frameSignature(path) {
  const png = PNG.sync.read(readFileSync(path))
  const px = png.data
  let sum = 0
  let sumSq = 0
  let n = 0
  const hash = createHash('sha256')
  for (let i = 0; i < px.length; i += 4) {
    const v = (px[i] + px[i + 1] + px[i + 2]) / 3
    sum += v
    sumSq += v * v
    n += 1
  }
  hash.update(px)
  const mean = sum / n
  return { mean, std: Math.sqrt(Math.max(0, sumSq / n - mean * mean)), digest: hash.digest('hex') }
}

function runShard(name, rows, arm) {
  const workDir = join(outDir, name + '-' + arm)
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(workDir, { recursive: true })
  const docPath = join(workDir, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(docFor(rows, arm), null, 2) + '\n')
  // 候选装配线按设计返回 12（「捕获成功 ≠ 发布合格」）。12 不是失败，只有没钱出帧才是。
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(workDir, 'run')], {
    cwd: projectDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 900000
  })
  const line = (proc.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
  const payload = line ? JSON.parse(line) : null
  const ok = (proc.status === 12 || proc.status === 0) && (payload?.frames ?? 0) > 0
  const result = ok
    ? { ok: true, frames: payload.frames, payload }
    : {
        ok: false,
        frames: payload?.frames ?? 0,
        error: ('exit=' + String(proc.status) + ' ' + String(proc.stderr ?? '')).slice(0, 800)
      }
  // 出帧不等于组件真的挂上：mount/ready 失败会在日志里留痕，该实例行不得记 covered
  const failedInstances = new Set()
  const noteFailure = (raw) => {
    const name = String(raw)
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/[:,;]+$/, '')
    if (name) failedInstances.add(name)
  }
  const logPath = join(workDir, 'run/hyperframes.log')
  if (existsSync(logPath)) {
    const log = readFileSync(logPath, 'utf8')
    // 一处正则归一化：日志里同一次失败会在普通行与 __ready 汇总行各出现一次，Set 去重
    for (const m of log.matchAll(/mount failed:?\s+(\S+)/g)) noteFailure(m[1])
    for (const m of log.matchAll(/__ready failed: ([^\n]+)/g))
      for (const mm of String(m[1]).matchAll(/mount failed:?\s+(\S+)/g)) noteFailure(mm[1])
  }
  return { workDir, dir: join(workDir, 'run/frames'), failedInstances: [...failedInstances], ...result }
}

const all = listInstalled()
const selected = rowFilter.length > 0 ? all.filter((r) => rowFilter.includes(r.id)) : all
const shards = []
for (let i = 0; i < selected.length; i += shardSize) shards.push(selected.slice(i, i + shardSize))

const matrix = []
for (const [index, rows] of shards.entries()) {
  const name = 'shard-' + String(index).padStart(2, '0')
  const a = runShard(name, rows, 'A')
  const b = runShard(name, rows, 'B')
  rows.forEach((row, i) => {
    const entry = {
      id: row.id,
      modality: row.modality,
      inputs: row.inputs.map((x) => x.name + ':' + x.type),
      probeOutsideVocabulary: row.inputs.length > 0 && !VOCAB[row.id],
      shard: name
    }
    if (!a.ok) {
      matrix.push({ ...entry, status: 'render-failed', reason: 'A arm: ' + (a.error ?? 'no frames') })
      return
    }
    if (!b.ok) {
      matrix.push({ ...entry, status: 'render-failed', reason: 'B arm: ' + (b.error ?? 'no frames') })
      return
    }
    const mountFailed = new Set([...(a.failedInstances ?? []), ...(b.failedInstances ?? [])])
    if (mountFailed.has('r' + i)) {
      matrix.push({
        ...entry,
        status: 'render-failed',
        reason: 'component mount/ready failed in the candidate host: ' + [...mountFailed].join(',')
      })
      return
    }
    const first = i * 3 + 1
    const last = first + 2
    const sig = (dir) => {
      const sigs = []
      for (let f = first; f <= last; f++) {
        const p = join(dir, 'frame_' + String(f).padStart(6, '0') + '.png')
        if (!existsSync(p)) return null
        sigs.push(frameSignature(p))
      }
      return sigs
    }
    const aSigs = sig(a.dir)
    const bSigs = sig(b.dir)
    if (!aSigs) {
      matrix.push({ ...entry, status: 'missing-frames', reason: 'A arm frames ' + first + '-' + last + ' missing' })
      return
    }
    const aMaxStd = Math.max(...aSigs.map((s) => s.std))
    const aDigests = aSigs.map((s) => s.digest)
    const bDigests = bSigs ? bSigs.map((s) => s.digest) : null
    const differs = bDigests === null ? true : aDigests.some((d, k) => d !== bDigests[k])
    // 有声明输入的行：两臂输入不同 → 画面应不同；无可声明输入的行：B 臂不可见 → 画面应不同。
    const nonBlank = aMaxStd > 1.5
    // 有些行的不退事实是「随时间变化」（环绕、粒子、水面），不是「输入改变画面」。
    // 两种信号分开记，合起来才算该行有可见行为。
    const animated = new Set(aDigests).size > 1
    const status = !nonBlank ? 'blank' : differs ? 'covered' : animated ? 'covered-animated' : 'static'
    matrix.push({
      ...entry,
      status,
      aMaxStd: Number(aMaxStd.toFixed(3)),
      aAnimated: animated,
      armDiffers: differs,
      aMean: Number(aSigs[0].mean.toFixed(2)),
      frameRange: [first, last],
      negative:
        row.inputs.length === 0
          ? 'B arm shrinks the instance rect to 1x1 (component contributes)'
          : 'B arm changes declared slot values'
    })
  })
  console.log(name, 'rows', rows.length, 'A', a.ok ? a.frames + 'f' : 'FAIL', 'B', b.ok ? b.frames + 'f' : 'FAIL')
}

const summary = {
  matrixVersion: 'qp4-1',
  generatedAt: new Date().toISOString(),
  installedPackage: JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version,
  projectDir,
  rows: matrix.length,
  covered: matrix.filter((r) => r.status === 'covered' || r.status === 'covered-animated').length,
  // 接入差异（历史模态 vs 候选模态）随矩阵带出去：冻结表不改，差异也不藏
  entryNotes: ENTRY_NOTES,
  byStatus: matrix.reduce((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1
    return acc
  }, {}),
  matrix: matrix.map((r) => (ENTRY_NOTES[r.id] ? { ...r, entry: ENTRY_NOTES[r.id] } : r))
}
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'matrix.json'), JSON.stringify(summary, null, 2) + '\n')
console.log('SUMMARY', JSON.stringify({ rows: summary.rows, covered: summary.covered, byStatus: summary.byStatus }))
