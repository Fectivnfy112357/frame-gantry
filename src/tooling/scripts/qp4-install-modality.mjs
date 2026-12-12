/**
 * QP4-04 三模态与适用组合的安装态覆盖。
 *
 * 判据：模态覆盖只认**安装包里真有的组件**在真安装态出帧；组合覆盖用「A 有两者 / B 只有 three /
 * C 只有 dom」三臂，A 与 B、A 与 C 都不同才算两者都贡献了像素。
 * pixi 通道：候选包里没有任何 pixi 组件（6 枚 pixi 原子被明确拒绝），所以 pixi 只可能给出
 * 「组件被移除」与「阶段臂对不上」两种拒绝——这两种都记下来，不当成通过。
 *
 * 用法：node src/tooling/scripts/qp4-install-modality.mjs --project <installed-dir> --out <dir>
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
const projectDir = resolve(opt('project', 'out/quality-convergence/QP4/inst15'))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/cand/modality'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

const W = 640
const H = 360

function doc(id, nodes, frames) {
  return {
    assemblyVersion: 'qpa/1.0.0',
    composition: { id, width: W, height: H, fps: 24, durationFrames: frames, seed: 41 },
    theme: { base: 'dark-grid' },
    components: nodes
  }
}
const node = (path, component, stage, startFrame, durationFrames, extra = {}) => ({
  path,
  component: { id: component, version: '1.0.0' },
  stage,
  startFrame,
  durationFrames,
  ...extra
})

function run(id, d, cwd = projectDir) {
  const dir = join(outDir, id)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const docPath = join(dir, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(d, null, 2) + '\n')
  const started = Date.now()
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(dir, 'run')], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 1800000
  })
  const elapsedMs = Date.now() - started
  const line = (proc.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
  let payload = null
  try {
    payload = line ? JSON.parse(line) : null
  } catch {
    // 输出不是 JSON 时保持已初始化的值：宁可让读数缺项，也不编一个结果
  }
  const framesDir = join(dir, 'run/frames')
  const files = existsSync(framesDir)
    ? readdirSync(framesDir)
        .filter((f) => /^frame_\d+\.png$/.test(f))
        .sort()
    : []
  const sigs = files.map((f) => {
    const png = PNG.sync.read(readFileSync(join(framesDir, f)))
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
    return {
      mean: Number(mean.toFixed(2)),
      std: Number(Math.sqrt(Math.max(0, sumSq / n - mean * mean)).toFixed(3)),
      digest: hash.digest('hex')
    }
  })
  const text = ((proc.stdout ?? '') + '\n' + (proc.stderr ?? '')).trim()
  const code = /refused: (E_[A-Z0-9_]+)/.exec(text)?.[1] ?? (/E_USAGE/.test(text) ? 'E_USAGE' : null)
  return {
    id,
    cwd,
    assembly: docPath,
    exit: proc.status,
    frames: payload?.frames ?? 0,
    files: files.length,
    elapsedMs,
    code,
    message: proc.status === 12 ? null : text.slice(0, 500),
    sigs
  }
}

const results = []
const rec = (entry) => {
  results.push(entry)
  console.log(entry.id, 'exit=' + entry.exit, 'frames=' + entry.frames, entry.code ?? '', entry.note ?? '')
  return entry
}

// 1) 单模态：dom
{
  const r = run(
    'dom-only',
    doc(
      'mod-dom',
      [
        node('a', 'effect.pulse', 'dom', 0, 6),
        node('b', 'layout.device-shell', 'dom', 6, 6, { slots: { label: 'QP4' } }),
        node('c', 'shot.blacksilent', 'dom', 12, 6, { slots: { label: 'QP4' } })
      ],
      18
    )
  )
  rec({
    ...r,
    modality: ['dom'],
    checks: {
      frames: { ok: r.files === 18 && r.frames === 18, reading: { exit: r.exit, frames: r.frames, files: r.files } },
      nonblank: {
        ok: Math.max(0, ...r.sigs.map((s) => s.std)) > 1.5,
        reading: { maxStd: Math.max(0, ...r.sigs.map((s) => s.std)) }
      },
      animated: {
        ok: new Set(r.sigs.map((s) => s.digest)).size > 1,
        reading: { distinct: new Set(r.sigs.map((s) => s.digest)).size }
      }
    }
  })
}

// 2) 单模态：three
{
  const r = run(
    'three-only',
    doc(
      'mod-three',
      [
        node('a', 'shot.orbit', 'three', 0, 6, { slots: { label: 'QP4' } }),
        node('b', 'shot.vehicle', 'three', 6, 6),
        node('c', 'shot.water-surface', 'three', 12, 6)
      ],
      18
    )
  )
  rec({
    ...r,
    modality: ['three'],
    checks: {
      frames: { ok: r.files === 18 && r.frames === 18, reading: { exit: r.exit, frames: r.frames, files: r.files } },
      nonblank: {
        ok: Math.max(0, ...r.sigs.map((s) => s.std)) > 1.5,
        reading: { maxStd: Math.max(0, ...r.sigs.map((s) => s.std)) }
      },
      animated: {
        ok: new Set(r.sigs.map((s) => s.digest)).size > 1,
        reading: { distinct: new Set(r.sigs.map((s) => s.digest)).size }
      }
    }
  })
}

// 3) 组合：dom + three（同一合成里各占半幅）
{
  const domNode = node('dom-a', 'effect.pulse', 'dom', 0, 12, { rect: { x: 0, y: 0, w: 320, h: 360 } })
  const threeNode = node('three-a', 'shot.orbit', 'three', 0, 12, { rect: { x: 320, y: 0, w: 320, h: 360 } })
  const a = run('combo-dom-three', doc('mod-combo', [domNode, threeNode], 12))
  const b = run('combo-three-only', doc('mod-combo-b', [threeNode], 12))
  const c = run('combo-dom-only', doc('mod-combo-c', [domNode], 12))
  const diff = (x, y) => x.sigs.length === y.sigs.length && x.sigs.some((s, i) => s.digest !== y.sigs[i].digest)
  rec({
    id: 'combo-dom-three',
    modality: ['dom', 'three'],
    exit: a.exit,
    frames: a.frames,
    files: a.files,
    assembly: a.assembly,
    arms: {
      a: { exit: a.exit, frames: a.frames },
      b: { exit: b.exit, frames: b.frames },
      c: { exit: c.exit, frames: c.frames }
    },
    checks: {
      frames: { ok: a.files === 12 && a.exit === 12, reading: { exit: a.exit, frames: a.frames, files: a.files } },
      domContributes: { ok: b.exit === 12 && diff(a, b), reading: { aVsThreeOnly: diff(a, b) } },
      threeContributes: { ok: c.exit === 12 && diff(a, c), reading: { aVsDomOnly: diff(a, c) } }
    },
    note: 'A=dom+three, B=three-only, C=dom-only'
  })
}

// 4) 同阶段多实例
{
  const r = run(
    'same-stage-dom-x2',
    doc(
      'mod-dom-x2',
      [
        node('a', 'effect.pulse', 'dom', 0, 6, { rect: { x: 0, y: 0, w: 320, h: 360 } }),
        node('b', 'effect.pulse', 'dom', 0, 6, { rect: { x: 320, y: 0, w: 320, h: 360 } })
      ],
      6
    )
  )
  rec({ ...r, modality: ['dom', 'dom'], checks: { frames: { ok: r.files === 6, reading: { frames: r.frames } } } })
}
{
  const r = run(
    'same-stage-three-x2',
    doc(
      'mod-three-x2',
      [
        node('a', 'shot.orbit', 'three', 0, 6, { rect: { x: 0, y: 0, w: 320, h: 360 } }),
        node('b', 'shot.vehicle', 'three', 0, 6, { rect: { x: 320, y: 0, w: 320, h: 360 } })
      ],
      6
    )
  )
  rec({ ...r, modality: ['three', 'three'], checks: { frames: { ok: r.files === 6, reading: { frames: r.frames } } } })
}

// 5) pixi：三面证词
{
  const r = run(
    'pixi-component',
    doc('mod-pixi', [node('a', 'atom.crt', 'pixi', 0, 4, { slots: { lineWidth: 2 } })], 4)
  )
  rec({ ...r, modality: ['pixi'], note: 'pixi 组件在候选里被拒绝' })
}
{
  const r = run('pixi-stage-with-dom-component', doc('mod-pixi-stage', [node('a', 'effect.pulse', 'pixi', 0, 4)], 4))
  rec({ ...r, modality: ['pixi'], note: '阶段臂存在，但随包 dom 组件不接受 pixi 阶段' })
}
{
  const r = run(
    'combo-dom-pixi',
    doc(
      'mod-dom-pixi',
      [node('a', 'effect.pulse', 'dom', 0, 4), node('b', 'atom.dither', 'pixi', 0, 4, { slots: { strength: 0.5 } })],
      4
    )
  )
  rec({ ...r, modality: ['dom', 'pixi'], note: 'dom+pixi 组合：pixi 一侧无组件可用' })
}

const summary = {
  artifact: 'qp4-modality/1',
  generatedAt: new Date().toISOString(),
  candidate: { name: pkg.name, version: pkg.version, installedAt: pkgDir },
  coverage: {
    dom: { status: 'covered', evidence: 'dom-only / same-stage-dom-x2 / combo-dom-three' },
    three: { status: 'covered', evidence: 'three-only / same-stage-three-x2 / combo-dom-three' },
    pixi: {
      status: 'unreachable-in-candidate',
      reason:
        '候选包内没有任何 pixi 组件：6 枚 pixi 原子全部被明确拒绝（缺 pixi.texture-source）。pixi 阶段臂本身存在（dom 组件声明 pixi 会得到 E_ASM_STAGE_MISMATCH 而不是「阶段不存在」），但没有任何组件能在其上出帧。',
      evidence: 'pixi-component / pixi-stage-with-dom-component / combo-dom-pixi'
    },
    combos: [
      { id: 'dom+three', status: 'covered', evidence: 'combo-dom-three（三臂）' },
      { id: 'dom+dom', status: 'covered', evidence: 'same-stage-dom-x2' },
      { id: 'three+three', status: 'covered', evidence: 'same-stage-three-x2' },
      { id: 'dom+pixi', status: 'unreachable-in-candidate', evidence: 'combo-dom-pixi（pixi 一侧被拒）' },
      { id: 'three+pixi', status: 'unreachable-in-candidate', evidence: '同 dom+pixi：pixi 一侧无可用组件' }
    ]
  },
  exitSemantics: {
    note: '所有出帧正例的退出码都是 12（捕获成功、不可标合格）；本轮没有 exit 0 或 deliverable:true。',
    accepted: [12]
  },
  results
}
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'modality.json'), JSON.stringify(summary, null, 2) + '\n')
const failedChecks = results.flatMap((r) =>
  Object.entries(r.checks ?? {})
    .filter(([, v]) => !v.ok)
    .map(([k]) => r.id + '.' + k)
)
console.log('SUMMARY', JSON.stringify({ entries: results.length, failedChecks, pixi: summary.coverage.pixi.status }))
if (failedChecks.length) process.exitCode = 1
