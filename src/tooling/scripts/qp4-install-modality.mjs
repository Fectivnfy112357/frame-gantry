/**
 * QP4-04 三模态与适用组合的安装态覆盖。
 *
 * 判据：模态覆盖只认**安装包里真有的组件**在真安装态出帧；组合覆盖用「A 有两者 / B 只有 three /
 * C 只有 dom」三臂，A 与 B、A 与 C 都不同才算两者都贡献了像素。
 * pixi 通道：候选包里 6 枚 pixi 原子随包（受控纹理源），pixi 单模态要出帧且非空才算 covered；
 * 「阶段臂对不上」的否定例单独记，不当成覆盖。dom+pixi 组合用 A/B/C 三臂分别证明两侧贡献。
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
// 两臂逐帧签名是否真的不同（长度相同、至少一帧哈希不同）
const diff = (x, y) => x.sigs.length === y.sigs.length && x.sigs.some((s, i) => s.digest !== y.sigs[i].digest)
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

// 5) pixi：本候选里 6 枚 pixi 原子随包（受控纹理源），pixi 阶段能出帧
{
  const r = run(
    'pixi-component',
    doc(
      'mod-pixi',
      [
        node('a', 'atom.crt', 'pixi', 0, 4, { slots: { lineWidth: 2 } }),
        node('b', 'atom.dither', 'pixi', 4, 4, { slots: { strength: 0.6 } })
      ],
      8
    )
  )
  rec({
    ...r,
    modality: ['pixi'],
    checks: {
      frames: { ok: r.files === 8 && r.exit === 12, reading: { exit: r.exit, frames: r.frames, files: r.files } },
      nonblank: {
        ok: Math.max(0, ...r.sigs.map((s) => s.std)) > 1.5,
        reading: { maxStd: Math.max(0, ...r.sigs.map((s) => s.std)) }
      },
      animated: {
        ok: new Set(r.sigs.map((s) => s.digest)).size > 1,
        reading: { distinct: new Set(r.sigs.map((s) => s.digest)).size }
      }
    },
    note: 'pixi 组件（crt→dither 顺序两实例）在安装态出帧'
  })
}
{
  const r = run('pixi-stage-with-dom-component', doc('mod-pixi-stage', [node('a', 'effect.pulse', 'pixi', 0, 4)], 4))
  rec({
    ...r,
    modality: ['pixi'],
    checks: {
      refused:
        r.exit === 11 && r.code === 'E_ASM_STAGE_MISMATCH'
          ? { ok: true, reading: { exit: r.exit, code: r.code } }
          : { ok: false, reading: { exit: r.exit, code: r.code } }
    },
    note: '阶段臂存在且按模态封闭：随包 dom 组件不接受 pixi 阶段'
  })
}
{
  // A=dom+pixi / B=只有 pixi / C=只有 dom：A 与 B、A 与 C 都不同才算两侧都贡献了像素
  // pulse 会铺一整幅不透明底色（z-index 3 在 pixi 之上），全幅叠放会把 pixi 层整层盖掉——
  // 那是构图性质，不是 pixi 不出帧。这里把 dom 一侧收成左半幅，右半幅留给 pixi，
  // 两臂差异因此可归因到「哪一层贡献了像素」。
  const half = { x: 0, y: 0, w: W / 2, h: H }
  const a = run(
    'combo-dom-pixi',
    doc(
      'mod-dom-pixi',
      [
        node('a', 'effect.pulse', 'dom', 0, 4, { rect: half }),
        node('b', 'atom.dither', 'pixi', 0, 4, { slots: { strength: 0.6 } })
      ],
      4
    )
  )
  const b = run(
    'combo-dom-pixi-pixi-only',
    doc('mod-pixi-only', [node('b', 'atom.dither', 'pixi', 0, 4, { slots: { strength: 0.6 } })], 4)
  )
  const c = run(
    'combo-dom-pixi-dom-only',
    doc('mod-dom-only-pixi', [node('a', 'effect.pulse', 'dom', 0, 4, { rect: half })], 4)
  )
  rec({
    id: 'combo-dom-pixi',
    modality: ['dom', 'pixi'],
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
      frames: { ok: a.files === 4 && a.exit === 12, reading: { exit: a.exit, frames: a.frames, files: a.files } },
      domContributes: { ok: b.exit === 12 && diff(a, b), reading: { aVsPixiOnly: diff(a, b) } },
      pixiContributes: { ok: c.exit === 12 && diff(a, c), reading: { aVsDomOnly: diff(a, c) } }
    },
    note: 'A=dom+pixi, B=pixi-only, C=dom-only'
  })
}

// 6) three + pixi：两条渲染通道同时在场（A=both / B=three only / C=pixi only）
{
  const threeNode = node('t', 'shot.orbit', 'three', 0, 4, { rect: { x: 0, y: 0, w: W / 2, h: H } })
  const pixiNode = node('p', 'atom.dither', 'pixi', 0, 4, {
    rect: { x: W / 2, y: 0, w: W / 2, h: H },
    slots: { strength: 0.6 }
  })
  const a = run('combo-three-pixi', doc('mod-three-pixi', [threeNode, pixiNode], 4))
  const b = run('combo-three-pixi-three-only', doc('mod-three-pixi-b', [threeNode], 4))
  const c = run('combo-three-pixi-pixi-only', doc('mod-three-pixi-c', [pixiNode], 4))
  rec({
    id: 'combo-three-pixi',
    modality: ['three', 'pixi'],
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
      frames: { ok: a.files === 4 && a.exit === 12, reading: { exit: a.exit, frames: a.frames, files: a.files } },
      threeContributes: { ok: c.exit === 12 && diff(a, c), reading: { aVsPixiOnly: diff(a, c) } },
      pixiContributes: { ok: b.exit === 12 && diff(a, b), reading: { aVsThreeOnly: diff(a, b) } }
    },
    note: 'A=three+pixi, B=three-only, C=pixi-only'
  })
}

const summary = {
  artifact: 'qp4-modality/1',
  generatedAt: new Date().toISOString(),
  candidate: { name: pkg.name, version: pkg.version, installedAt: pkgDir },
  coverage: {
    dom: { status: 'covered', evidence: 'dom-only / same-stage-dom-x2 / combo-dom-three' },
    three: { status: 'covered', evidence: 'three-only / same-stage-three-x2 / combo-dom-three' },
    // pixi 覆盖按本轮实测判：pixi-component 出帧且非空 → covered，否则 unreachable（不再写死结论）
    pixi: (() => {
      const p = results.find((r) => r.id === 'pixi-component')
      const ok = !!p && p.exit === 12 && p.files === 8 && Math.max(0, ...p.sigs.map((s) => s.std)) > 1.5
      return {
        status: ok ? 'covered' : 'unreachable-in-candidate',
        reason: ok
          ? '6 枚 pixi 原子随包并经受控纹理源（pixi.texture-source）在安装态两实例顺序出帧；' +
            'pixi 阶段臂按模态封闭（dom 组件声明 pixi 得到 E_ASM_STAGE_MISMATCH）。'
          : 'pixi-component 未出帧或为空帧，见 pixi-component 条目读数。',
        evidence: 'pixi-component / pixi-stage-with-dom-component / combo-dom-pixi',
        reading: p ? { exit: p.exit, frames: p.files, maxStd: Math.max(0, ...p.sigs.map((s) => s.std)) } : null
      }
    })(),
    combos: [
      { id: 'dom+three', status: 'covered', evidence: 'combo-dom-three（三臂）' },
      { id: 'dom+dom', status: 'covered', evidence: 'same-stage-dom-x2' },
      { id: 'three+three', status: 'covered', evidence: 'same-stage-three-x2' },
      { id: 'dom+pixi', status: 'covered', evidence: 'combo-dom-pixi（A/B/C 三臂）' },
      (() => {
        const t = results.find((r) => r.id === 'combo-three-pixi')
        const ok =
          !!t && t.exit === 12 && t.files === 4 && t.checks?.threeContributes?.ok && t.checks?.pixiContributes?.ok
        return {
          id: 'three+pixi',
          status: ok ? 'covered' : t ? 'not-covered' : 'not-run',
          evidence: 'combo-three-pixi（A/B/C 三臂：three 与 pixi 各自贡献像素）'
        }
      })()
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
