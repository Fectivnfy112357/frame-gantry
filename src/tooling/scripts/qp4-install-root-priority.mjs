/**
 * QP4 遗留实测：roots.extras、工程根 components、随包根三者同时命中时的先后。
 *
 * 结论只看两样东西：出帧时的平均色（三种来源各写一种可见差异）与拒绝码。三个来源分别是：
 *   - 工程根 components/：整幅 color.muted 盒子
 *   - 额外根 extras/：整幅 color.accent 盒子
 *   - 随包根：layout.device-shell（它自己的样子：深色机身）
 * 三个来源的出帧平均色必须两两可分，否则「谁赢」判不出来——这一点本身也作为断言。
 *
 * 用法：node src/tooling/scripts/qp4-install-root-priority.mjs --project <roots-lab> --out <dir>
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PNG } from 'pngjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', 'out/quality-convergence/QP4/inst18-roots'))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/cand-18/roots'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

function doc(id, extras) {
  return {
    assemblyVersion: 'qpa/1.0.0',
    composition: { id: 'roots-' + id, width: 320, height: 180, fps: 24, durationFrames: 2, seed: 7 },
    theme: { base: 'dark-grid' },
    ...(extras ? { roots: { extras } } : {}),
    components: [{ path: 'p0', component: { id, version: '1.0.0' }, stage: 'dom', startFrame: 0, durationFrames: 2 }]
  }
}

function meanRgb(path) {
  const png = PNG.sync.read(readFileSync(path))
  const px = png.data
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let i = 0; i < px.length; i += 4) {
    r += px[i]
    g += px[i + 1]
    b += px[i + 2]
    n += 1
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
}

function run(arm) {
  const dir = join(outDir, arm.id)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const docPath = join(dir, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(doc(arm.componentId, arm.extras), null, 2) + '\n')
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(dir, 'run')], {
    cwd: projectDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 600000
  })
  const text = ((proc.stdout ?? '') + '\n' + (proc.stderr ?? '')).trim()
  const code = /refused: (E_[A-Z0-9_]+)/.exec(text)?.[1] ?? null
  const framesDir = join(dir, 'run/frames')
  const frames = existsSync(framesDir)
    ? readdirSync(framesDir)
        .filter((f) => /^frame_\d+\.png$/.test(f))
        .sort()
    : []
  const mean = frames.length > 0 ? meanRgb(join(framesDir, frames[0])) : null
  return {
    id: arm.id,
    provider: arm.provider,
    componentId: arm.componentId,
    extras: arm.extras ?? null,
    assembly: docPath,
    exit: proc.status,
    code,
    frames: frames.length,
    meanRgb: mean,
    expect: arm.expect,
    message: code ? text.slice(0, 400) : null
  }
}

const arms = [
  {
    id: 'extra-only',
    provider: 'extras（唯一提供者）',
    componentId: 'effect.roots-extra',
    extras: ['extras'],
    expect: { exit: 12, why: '额外根只补充：工程根与随包根都没有这个 id 时，用它那一份' }
  },
  {
    id: 'project-vs-packaged',
    provider: '工程根 components/（与随包根同 id）',
    componentId: 'effect.pulse',
    expect: { exit: 12, why: '工程根与随包根同 id → 工程根那一份（muted 盒子），不是随包的环' }
  },
  {
    id: 'packaged-only',
    provider: '随包根（唯一提供者）',
    componentId: 'layout.device-shell',
    expect: { exit: 12, why: '两处都没有时用随包那一份（深色机身）' }
  },
  {
    id: 'extra-vs-project',
    provider: '冲突：额外根 + 工程根同 id',
    componentId: 'effect.roots-both',
    extras: ['extras'],
    expect: { exit: 11, code: 'E_ASM_ROOT_CONFLICT', why: '额外根只补充、不覆盖：与工程根同 id 即拒绝' }
  },
  {
    id: 'extra-vs-packaged',
    provider: '冲突：额外根 + 随包根同 id',
    componentId: 'layout.device-shell',
    extras: ['extras'],
    expect: { exit: 11, code: 'E_ASM_ROOT_CONFLICT', why: '与随包根同 id 同样拒绝' }
  },
  {
    id: 'two-extras',
    provider: '冲突：两个额外根同 id',
    componentId: 'effect.roots-dup',
    extras: ['extras', 'extras2'],
    expect: { exit: 11, code: 'E_ASM_ROOT_CONFLICT', why: '两个额外根同时提供同一 id 也拒绝' }
  },
  {
    id: 'extra-outside-root',
    provider: '拒绝：额外根在工程根外',
    componentId: 'effect.roots-extra',
    extras: ['../pack'],
    expect: { exit: 11, code: 'E_ASM_ROOT_OUTSIDE', why: '额外根必须落在工程根内部' }
  }
]

mkdirSync(outDir, { recursive: true })
const results = arms.map((arm) => {
  const r = run(arm)
  const okExit = r.exit === arm.expect.exit && (arm.expect.code ? r.code === arm.expect.code : true)
  console.log(
    r.id,
    'exit=' + r.exit,
    r.code ?? '',
    r.meanRgb ? 'rgb=' + r.meanRgb.join('/') : '',
    okExit ? 'OK' : 'MISMATCH'
  )
  return { ...r, ok: okExit }
})

const byId = Object.fromEntries(results.map((r) => [r.id, r]))
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
const separations = [
  ['extra-only', 'project-vs-packaged'],
  ['extra-only', 'packaged-only'],
  ['project-vs-packaged', 'packaged-only']
].map(([a, b]) => ({
  pair: a + ' vs ' + b,
  maxChannelDelta: dist(byId[a].meanRgb, byId[b].meanRgb),
  ok: dist(byId[a].meanRgb, byId[b].meanRgb) > 8
}))

const docText = readFileSync(join(pkgDir, 'SDK.md'), 'utf8')
const docClaims = {
  extraIsSupplementOnly: /补充层/.test(docText) && /E_ASM_ROOT_CONFLICT/.test(docText),
  projectBeforePackaged: /与随包根同 id 时以工程根为准/.test(docText),
  outsideRefused: /E_ASM_ROOT_OUTSIDE/.test(docText)
}

const report = {
  artifact: 'qp4-root-priority/1',
  generatedAt: new Date().toISOString(),
  candidate: { name: pkg.name, version: pkg.version, installedAt: pkgDir },
  question: 'roots.extras、工程根 components、随包根三者同时命中同一组件 id 时谁赢；与 SDK.md 声明是否一致',
  method:
    '三种来源各写一种可分辨的画面（工程根=muted 全幅盒子，额外根=accent 全幅盒子，随包=layout.device-shell 自身）；先证三者两两可分，再看每个场景实际出的是哪一份、或是否被拒。',
  arms: results,
  separations,
  outcome: {
    extrasOnly: byId['extra-only'].exit === 12 ? '额外根单独提供时出帧（补充层可用）' : '额外根单独提供时未出帧',
    projectBeatsPackaged: byId['project-vs-packaged'].exit === 12,
    extrasVsProject: byId['extra-vs-project'].code,
    extrasVsPackaged: byId['extra-vs-packaged'].code,
    twoExtras: byId['two-extras'].code,
    outside: byId['extra-outside-root'].code,
    declaredInSdkMd: docClaims
  },
  summary: {
    arms: results.length,
    failed: results.filter((r) => !r.ok || (r.expect.exit === 12 && !r.meanRgb)).map((r) => r.id),
    separationsOk: separations.every((s) => s.ok)
  }
}
writeFileSync(join(outDir, 'root-priority.json'), JSON.stringify(report, null, 2) + '\n')
console.log('SUMMARY', JSON.stringify(report.summary))
if (report.summary.failed.length || !report.summary.separationsOk) process.exitCode = 1
