/**
 * 主题侧可选档的真实渲染证据（不进测试套件，按需跑：npm run evidence:theme-tiers）。
 *
 * 为什么是独立脚本而不是门禁用例：这三档（景深 / 标准材质可选参数 / 自发光与贴图槽）的判据
 * 已经在 UT-THREE-06/09/10 与契约矩阵里；这里要证明的是「主题真的把档启用了、像素真的变了」，
 * 属于验收留痕，不需要每次 CI 重渲。放进 test:gates 只会让门禁再多 3 次真渲染。
 *
 * 三个变体：
 *  - dark-full        dark-grid（完整集：clearcoat / transmission / ior / 自发光 / 景深）
 *  - dark-dof-off     同一主题，只把 post.dof.aperture 覆盖成 0（A/B 对照：证明景深趟真的改了像素）
 *  - light-selective  light-editorial（选择性集：只有 clearcoat + 自发光 + 柔和景深）
 *
 * 断言的都是可观察量：渲染日志里的档位行、帧数与像素统计、A/B 的逐像素差异。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const OUT = 'out/evidence/theme-tiers'
const BASE_PROJECT = 'tests/fixtures/projects/asset-3d.json'

const VARIANTS = [
  { id: 'dark-full', theme: 'dark-grid', overrides: null },
  { id: 'dark-dof-off', theme: 'dark-grid', overrides: { 'post.dof.aperture': '0' } },
  { id: 'light-selective', theme: 'light-editorial', overrides: null }
]

function projectFor(variant) {
  const base = JSON.parse(readFileSync(join(root, BASE_PROJECT), 'utf8'))
  base.id = base.id + '-' + variant.id
  base.theme = variant.overrides ? { base: variant.theme, overrides: variant.overrides } : { base: variant.theme }
  const dir = join(root, OUT, 'projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, variant.id + '.json')
  writeFileSync(file, JSON.stringify(base, null, 2) + '\n')
  return { file, frames: base.durationFrames }
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function meanLuma(file) {
  const png = PNG.sync.read(readFileSync(file))
  let sum = 0
  for (let i = 0; i < png.data.length; i += 4)
    sum += 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2]
  return Number((sum / (png.data.length / 4)).toFixed(3))
}

/** 两张同尺寸 PNG 的逐像素差（通道均值差 + 超出 1/255 的像素占比）。 */
function pixelDiff(aFile, bFile) {
  const a = PNG.sync.read(readFileSync(aFile))
  const b = PNG.sync.read(readFileSync(bFile))
  if (a.width !== b.width || a.height !== b.height) throw new Error('size mismatch: ' + aFile + ' vs ' + bFile)
  let sum = 0
  let differing = 0
  const pixels = a.data.length / 4
  for (let i = 0; i < a.data.length; i += 4) {
    let maxDelta = 0
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[i + c] - b.data[i + c])
      sum += d
      if (d > maxDelta) maxDelta = d
    }
    if (maxDelta > 1) differing++
  }
  return {
    meanChannelDelta: Number((sum / (pixels * 3)).toFixed(3)),
    differingPixelRatio: Number((differing / pixels).toFixed(4))
  }
}

function render(variant) {
  const { file, frames } = projectFor(variant)
  const outDir = join(root, OUT, variant.id)
  rmSync(outDir, { recursive: true, force: true })
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      file,
      '--out',
      outDir,
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 900000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  if (!line) throw new Error('render produced no JSON payload: ' + (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line)
  if (payload.frames !== frames) throw new Error(variant.id + ': frames ' + payload.frames + ' != ' + frames)

  const log = readFileSync(join(outDir, 'hyperframes.log'), 'utf8')
  const observations = log
    .split('\n')
    .filter((l) => /__renderSdk:(post-pipeline|material-tier|material-options) /.test(l))
    .map((l) => l.slice(l.indexOf('__renderSdk:')))

  const framesDir = join(outDir, 'frames')
  const names = readdirSync(framesDir)
    .filter((n) => n.endsWith('.png'))
    .sort()
  const frameHashes = names.map((n) => ({ frame: n, sha256: sha256(readFileSync(join(framesDir, n))) }))

  const graded = payload.verdicts
    .filter((v) => ['G18', 'G20', 'G14'].includes(v.gateId))
    .map((v) => ({
      gateId: v.gateId,
      ruleId: v.ruleId,
      status: v.status
    }))

  return {
    id: variant.id,
    theme: variant.theme,
    overrides: variant.overrides,
    frames: payload.frames,
    observations,
    gates: graded,
    framesDir,
    frameHashes,
    meanLuma: {
      first: meanLuma(join(framesDir, names[0])),
      middle: meanLuma(join(framesDir, names[Math.floor(names.length / 2)]))
    }
  }
}

function tierOf(run) {
  const tier = run.observations.find((l) => l.startsWith('__renderSdk:material-tier '))
  const pipe = run.observations.find((l) => l.startsWith('__renderSdk:post-pipeline '))
  const options = run.observations.filter((l) => l.startsWith('__renderSdk:material-options '))
  if (!tier || !pipe) throw new Error(run.id + ': missing observation lines')
  return {
    material: JSON.parse(tier.slice(tier.indexOf(' '))),
    post: JSON.parse(pipe.slice(pipe.indexOf(' '))),
    options: options.map((l) => JSON.parse(l.slice(l.indexOf(' '))))
  }
}

const runs = VARIANTS.map(render)
const tiers = Object.fromEntries(runs.map((r) => [r.id, tierOf(r)]))

// ---- 断言：档位真的启用、像素真的跟着变（不是只看日志自报）----
if (tiers['dark-full'].post.dof !== 1) throw new Error('dark-full: dof must be enabled')
if (tiers['dark-full'].material.physical !== 1) throw new Error('dark-full: material must be physical')
if (tiers['dark-full'].material.clearcoat === null) throw new Error('dark-full: clearcoat missing')
if (tiers['dark-full'].material.transmission === null) throw new Error('dark-full: transmission missing')
if (tiers['dark-full'].material.ior === null) throw new Error('dark-full: ior missing')

const darkOptions = tiers['dark-full'].options
if (!darkOptions.some((o) => o.emissive === 'material.emissive')) throw new Error('dark-full: emissive not applied')
if (!darkOptions.some((o) => o.map === 1)) throw new Error('dark-full: texture slot not applied')

if (tiers['light-selective'].post.dof !== 1) throw new Error('light-selective: dof must be enabled')
if (tiers['light-selective'].material.transmission !== null)
  throw new Error('light-selective: transmission must stay unregistered (selective set)')
if (tiers['light-selective'].material.ior !== null) throw new Error('light-selective: ior must stay unregistered')
if (tiers['light-selective'].material.clearcoat === null) throw new Error('light-selective: clearcoat missing')

for (const run of runs) {
  if (run.meanLuma.first < 5) throw new Error(run.id + ': first frame is effectively black')
  for (const g of run.gates) if (g.status !== 'pass') throw new Error(run.id + ': ' + g.gateId + '=' + g.status)
}

const dofAB = pixelDiff(
  join(runs[0].framesDir, runs[0].frameHashes[12].frame),
  join(runs[1].framesDir, runs[1].frameHashes[12].frame)
)
if (dofAB.differingPixelRatio < 0.05) throw new Error('dof A/B changed too few pixels: ' + JSON.stringify(dofAB))

const themeAB = pixelDiff(
  join(runs[0].framesDir, runs[0].frameHashes[12].frame),
  join(runs[2].framesDir, runs[2].frameHashes[12].frame)
)

const report = {
  generatedAt: new Date().toISOString(),
  project: BASE_PROJECT,
  note: '真实渲染证据：主题登记的可选档、渲染日志里的档位行、逐帧 sha256、与景深 A/B 的逐像素差异',
  runs: runs.map(({ framesDir, ...rest }) => ({ ...rest, framesDir: framesDir.replace(root + '/', '') })),
  tiers,
  diffs: {
    'dark-full vs dark-dof-off (仅 post.dof.aperture 0.8→0)': dofAB,
    'dark-full vs light-selective (整套主题不同)': themeAB
  }
}

mkdirSync(join(root, OUT), { recursive: true })
writeFileSync(join(root, OUT, 'report.json'), JSON.stringify(report, null, 2) + '\n')
mkdirSync(join(root, 'components/registry'), { recursive: true })
writeFileSync(join(root, 'components/registry/theme-tier-evidence.json'), JSON.stringify(report, null, 2) + '\n')

console.log(JSON.stringify({ tiers, diffs: report.diffs, runs: report.runs.map((r) => r.id) }, null, 2))
