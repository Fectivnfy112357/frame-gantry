/**
 * QP4-04 断点拒绝的安装态覆盖：每个拒绝点一组**正反例**。
 *
 * 「断点」= 装配入口按阶段切开的拒绝点（shape → resolve → bind → structure → capture）。
 * 每个点：反例必须给出指定退出码与指名字段（E_ASM_*），正例必须用同一份图只改一个字段就出片（12），
 * 以证明该拒绝不是「什么都拦」。旧入口参数与旧 SDK 导出单列，退出码 20 / 导出面缺失各自取证。
 * 全部只走安装工程里的 CLI 与包（不用仓库路径当交付入口）。
 *
 * 用法：node src/tooling/scripts/qp4-install-breakpoint.mjs --project <installed-dir> --out <dir>
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', 'out/quality-convergence/QP4/inst15'))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/cand/breakpoint'))
// 上一候选的安装工程：只给「引用被拒组件」这条负例用（本候选 rejected 表为空，没有样本）
const prevProject = opt('prev-project', '') ? resolve(opt('prev-project', '')) : ''
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

const W = 320
const H = 180

function baseDoc(over = {}) {
  return {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'bp', width: W, height: H, fps: 24, durationFrames: 4, seed: 7 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'p0',
        component: { id: 'effect.pulse', version: '1.0.0' },
        stage: 'dom',
        startFrame: 0,
        durationFrames: 4
      }
    ],
    ...over
  }
}
const withComponent = (node) => baseDoc({ components: [node] })
const pulse = (stage = 'dom') => ({
  path: 'p0',
  component: { id: 'effect.pulse', version: '1.0.0' },
  stage,
  startFrame: 0,
  durationFrames: 4
})
const shell = (slots = { label: 'QP4' }) => ({
  path: 'p0',
  component: { id: 'layout.device-shell', version: '1.0.0' },
  stage: 'dom',
  startFrame: 0,
  durationFrames: 4,
  slots
})

mkdirSync(outDir, { recursive: true })
function runScenario(s) {
  const dir = join(outDir, s.id)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const argv = [...(s.command ?? ['render'])]
  if (s.doc) {
    const docPath = join(dir, 'assembly.json')
    writeFileSync(docPath, JSON.stringify(s.doc, null, 2) + '\n')
    argv.push('--assembly', docPath)
  }
  argv.push(...(s.extra ?? []))
  if (s.command?.[0] !== 'inspect') argv.push('--json')
  const scenarioBin = s.project ? join(resolve(s.project), 'node_modules/.bin/framegantry') : bin
  const binding = s.project ? resolve(s.project) : projectDir
  const proc = spawnSync(scenarioBin, argv, {
    cwd: s.cwd ?? (s.project ? resolve(s.project) : projectDir),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 600000
  })
  const text = ((proc.stdout ?? '') + '\n' + (proc.stderr ?? '')).trim()
  const code = /refused: (E_[A-Z0-9_]+)/.exec(text)?.[1] ?? /^(E_[A-Z0-9_]+):/m.exec(text)?.[1] ?? null
  const ok = proc.status === s.expectExit && (s.expectCode ? code === s.expectCode : true)
  const entry = {
    id: s.id,
    kind: s.kind,
    point: s.point,
    argv: argv.join(' '),
    cwd: s.cwd ?? (s.project ? resolve(s.project) : projectDir),
    candidateBinding: binding,
    exit: proc.status,
    code,
    expectExit: s.expectExit,
    expectCode: s.expectCode ?? null,
    ok,
    message: text.slice(0, 400),
    artifact: dir
  }
  console.log(entry.id, 'kind=' + entry.kind, 'exit=' + entry.exit, code ?? '', ok ? 'OK' : 'MISMATCH')
  return entry
}

const results = []
const add = (s) => results.push(runScenario(s))

// 1) 唯一入口：合法图出片（正例基线）
add({ id: 'pos-assembly-entry', kind: 'positive', point: 'entry', doc: baseDoc(), expectExit: 12 })
// 2) 旧入口参数一律 20
add({
  id: 'neg-old-project-flag',
  kind: 'negative',
  point: 'entry',
  doc: baseDoc(),
  extra: ['--project', '/tmp'],
  expectExit: 20
})
add({
  id: 'neg-old-segments-flag',
  kind: 'negative',
  point: 'entry',
  doc: baseDoc(),
  extra: ['--segments', '1'],
  expectExit: 20
})
add({ id: 'neg-no-assembly', kind: 'negative', point: 'entry', command: ['render'], expectExit: 20 })
// 3) 契约形状
add({
  id: 'neg-version-missing',
  kind: 'negative',
  point: 'shape',
  doc: { composition: { id: 'x' }, components: [pulse()] },
  expectExit: 11,
  expectCode: 'E_ASM_VERSION_MISSING'
})
// 4) 组件解析
add({
  id: 'neg-component-missing',
  kind: 'negative',
  point: 'resolve',
  doc: withComponent({ ...pulse(), component: { id: 'nope.missing', version: '1.0.0' } }),
  expectExit: 11,
  expectCode: 'E_ASM_COMPONENT_MISSING'
})
// 「引用被候选明确拒绝的组件 → 11 / E_COMPONENT_REMOVED」。
// 本候选的 rejected 表是空的（6 枚 pixi 原子 + 2 枚 shot 都已随包），所以这条负例在
// 本候选上没有可引用的对象——不是判据消失，是没有样本。这里用**上一候选的真包**
// （local.21，8 枚被拒）复现同一条拒绝，并在条目上标明 candidateBinding；
// 它不进本候选的通过计数（summary 按候选分开数）。
add({
  id: 'neg-component-removed',
  kind: 'negative',
  point: 'resolve',
  project: prevProject,
  doc: withComponent({
    path: 'p0',
    component: { id: 'atom.crt', version: '1.0.0' },
    stage: 'pixi',
    startFrame: 0,
    durationFrames: 4,
    slots: { lineWidth: 2 }
  }),
  expectExit: 11,
  expectCode: 'E_COMPONENT_REMOVED',
  note: '本地候选中无被拒组件；该负例绑定上一候选 ' + (prevProject || '(未给 --prev-project)')
})
// 5) 阶段臂
add({
  id: 'neg-stage-mismatch',
  kind: 'negative',
  point: 'bind',
  doc: withComponent(pulse('pixi')),
  expectExit: 11,
  expectCode: 'E_ASM_STAGE_MISMATCH'
})
add({ id: 'pos-stage-dom', kind: 'positive', point: 'bind', doc: withComponent(pulse('dom')), expectExit: 12 })
// 6) 槽位臂
add({
  id: 'neg-slot-unknown',
  kind: 'negative',
  point: 'bind',
  doc: withComponent({ ...pulse(), slots: { nope: 'x' } }),
  expectExit: 11,
  expectCode: 'E_ASM_SLOT_UNKNOWN'
})
add({
  id: 'neg-slot-type',
  kind: 'negative',
  point: 'bind',
  doc: withComponent(shell({ label: 5 })),
  expectExit: 11,
  expectCode: 'E_ASM_SLOT_TYPE'
})
add({
  id: 'neg-slot-range',
  kind: 'negative',
  point: 'bind',
  doc: withComponent(shell({ label: '01234567890123456789' })),
  expectExit: 11,
  expectCode: 'E_ASM_SLOT_RANGE'
})
add({
  id: 'pos-slot-declared',
  kind: 'positive',
  point: 'bind',
  doc: withComponent(shell({ label: 'QP4' })),
  expectExit: 12
})
// 7) 结构臂 R2
const twoShots = {
  components: [
    { path: 'p0', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom', startFrame: 0, durationFrames: 2 },
    { path: 'p1', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom', startFrame: 2, durationFrames: 2 }
  ]
}
add({
  id: 'neg-r2-entity-duplicate',
  kind: 'negative',
  point: 'structure',
  doc: baseDoc({
    ...twoShots,
    entities: [
      { name: 'hero', instance: 'p0' },
      { name: 'hero', instance: 'p1' }
    ]
  }),
  expectExit: 11,
  expectCode: 'E_ASM_R2_ENTITY_DUPLICATE'
})
add({
  id: 'neg-r2-unbound',
  kind: 'negative',
  point: 'structure',
  doc: baseDoc({ ...twoShots, entities: [{ name: 'hero', instance: 'p0', additionalInstances: ['ghost'] }] }),
  expectExit: 11,
  expectCode: 'E_ASM_R2_UNBOUND'
})
add({
  id: 'neg-r2-appearance-duplicate',
  kind: 'negative',
  point: 'structure',
  doc: baseDoc({ ...twoShots, entities: [{ name: 'hero', instance: 'p0', additionalInstances: ['p0'] }] }),
  expectExit: 11,
  expectCode: 'E_ASM_R2_APPEARANCE_DUPLICATE'
})
add({
  id: 'neg-r2-instance-claimed',
  kind: 'negative',
  point: 'structure',
  doc: baseDoc({
    ...twoShots,
    entities: [
      { name: 'hero', instance: 'p0' },
      { name: 'rival', instance: 'p1', additionalInstances: ['p0'] }
    ]
  }),
  expectExit: 11,
  expectCode: 'E_ASM_R2_INSTANCE_CLAIMED'
})
add({
  id: 'pos-r2-cross-shot',
  kind: 'positive',
  point: 'structure',
  doc: baseDoc({ ...twoShots, entities: [{ name: 'hero', instance: 'p0', additionalInstances: ['p1'] }] }),
  expectExit: 12
})
// 8) 根优先级：工程组件只在 cwd 下找
const probeDoc = {
  ...baseDoc(),
  components: [
    {
      path: 'p0',
      component: { id: 'effect.probe-root', version: '1.0.0' },
      stage: 'dom',
      startFrame: 0,
      durationFrames: 2
    }
  ]
}
add({ id: 'pos-root-cwd', kind: 'positive', point: 'root', doc: probeDoc, expectExit: 12 })
add({
  id: 'neg-root-not-cwd',
  kind: 'negative',
  point: 'root',
  doc: probeDoc,
  cwd: join(projectDir, 'qp4-fixtures'),
  expectExit: 11,
  expectCode: 'E_ASM_COMPONENT_MISSING'
})
// 9) inspect：显式诊断，不是入口
add({
  id: 'pos-inspect-film',
  kind: 'positive',
  point: 'inspect',
  command: ['inspect'],
  extra: ['--media', resolve(opt('film', 'out/quality-convergence/QP4/record-demo/out.mp4')), '--json'],
  expectExit: 0
})
add({
  id: 'neg-inspect-usage',
  kind: 'negative',
  point: 'inspect',
  command: ['inspect'],
  expectExit: 20,
  expectCode: 'E_USAGE'
})
add({
  id: 'neg-inspect-undecodable',
  kind: 'negative',
  point: 'inspect',
  command: ['inspect'],
  extra: ['--media', '/tmp/qp4-no-such-film.mp4'],
  expectExit: 13
})

// 10) 旧 SDK 导出面（安装态 import）
const surfaceDir = join(projectDir, '.qp4-surface-probe')
mkdirSync(surfaceDir, { recursive: true })
const surfaceCode = [
  "import('@framegantry/sdk').then((m) => {",
  '  const keys = Object.keys(m).sort()',
  "  const legacy = ['defineProject','compile','render','run','baseline','renderFrames','rawCalls']",
  '  console.log(JSON.stringify({ keys, legacyPresent: legacy.filter((k) => k in m) }))',
  '})'
].join('\n')
writeFileSync(join(surfaceDir, 'probe.mjs'), surfaceCode + '\n')
// 解析口径说明：裸模块名按**脚本所在目录**向上找 node_modules。探针放在安装工程内，
// 才会命中 inst15/node_modules/@framegantry/sdk；放在 out/ 下会命中仓库工作区的同名包。
const surface = spawnSync(process.execPath, [join(surfaceDir, 'probe.mjs')], { cwd: projectDir, encoding: 'utf8' })
let surfaceJson = null
try {
  surfaceJson = JSON.parse(surface.stdout.trim().split('\n').pop())
} catch {
  // 同上：保持已初始化的值
}
const expectedExports = [
  'InternalError',
  'RefuseError',
  'SdkError',
  'buildHyperframesArgv',
  'checkDoc',
  'compileAssembly',
  'describe',
  'inspectFilm',
  'loadTheme',
  'renderArtifact'
].sort()
const surfaceEntry = {
  id: 'sdk-export-surface',
  kind: 'surface',
  point: 'sdk-surface',
  argv: 'node probe.mjs（cwd=安装工程）',
  exit: surface.status,
  code: null,
  expectExit: 0,
  expectCode: null,
  ok:
    surfaceJson !== null &&
    JSON.stringify(surfaceJson.keys) === JSON.stringify(expectedExports) &&
    surfaceJson.legacyPresent.length === 0,
  reading: surfaceJson,
  message: surface.stdout.trim().slice(0, 300) || surface.stderr.trim().slice(0, 300),
  artifact: surfaceDir
}
results.push(surfaceEntry)
console.log(surfaceEntry.id, surfaceEntry.ok ? 'OK' : 'MISMATCH', JSON.stringify(surfaceEntry.reading))

// inspect 正例用的是哪一段片：把实测属性一起落盘，避免下一位读者把它当成「真实长片」
const filmPath = resolve(opt('film', 'out/quality-convergence/QP4/record-demo/out.mp4'))
let filmProbe = null
let filmProbeError
try {
  const pr = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,nb_frames,duration',
      '-of',
      'json',
      filmPath
    ],
    { encoding: 'utf8' }
  )
  filmProbe = JSON.parse(pr.stdout)
  filmProbeError = pr.status === 0 ? null : (pr.stderr ?? '').slice(0, 200)
} catch (err) {
  filmProbeError = String(err?.message ?? err).slice(0, 200)
}
const film = {
  path: filmPath,
  bytes: existsSync(filmPath) ? statSync(filmPath).size : null,
  probe: filmProbe,
  probeError: filmProbeError,
  purpose: 'inspect 正例：只证「可解码成片 → 0」，不支撑「inspect 能处理真实长片」'
}
const inspectPos = results.find((r) => r.id === 'pos-inspect-film')
if (inspectPos) inspectPos.film = film

const byPoint = results.reduce((acc, r) => {
  acc[r.point] = acc[r.point] ?? {}
  acc[r.point][r.kind] = acc[r.point][r.kind] ?? []
  acc[r.point][r.kind].push({ id: r.id, ok: r.ok, exit: r.exit, code: r.code })
  return acc
}, {})
const report = {
  artifact: 'qp4-breakpoint/1',
  generatedAt: new Date().toISOString(),
  candidate: { name: pkg.name, version: pkg.version, installedAt: pkgDir },
  definition:
    '断点=装配入口按阶段切开的拒绝点（shape→resolve→bind→structure→capture）。每点给正反例：反例必须是指定退出码与 E_ASM_* 字段；正例必须只改一个字段就出帧并返回 12（候选链语义：捕获成功、不可标合格）。shape / resolve / sdk-surface 三点没有自有正例，靠 pos-assembly-entry 共享基线（pointPairs 里写明了）。',
  exitSemantics: {
    note: '本批所有「出帧」正例的退出码都是 12（捕获成功、不可标合格）；没有一条到 0 或 deliverable:true。inspect 正例是 0（体检完成），不代表出片合格。',
    accepted: [0, 12]
  },
  inspectPositiveFilm: film,
  pointPairs: Object.fromEntries(
    Object.entries(byPoint).map(([k, v]) => [
      k,
      {
        positive: (v.positive ?? []).map((x) => x.id),
        negative: (v.negative ?? []).map((x) => x.id),
        surface: (v.surface ?? []).map((x) => x.id),
        positiveFallback:
          (v.positive ?? []).length === 0 && k !== 'sdk-surface'
            ? k === 'inspect'
              ? null
              : 'pos-assembly-entry（同一份图，只改该字段）'
            : null,
        positiveFallbackNote: k === 'sdk-surface' ? '导出面检查不配装配图正例：它直接 import 安装包并比对导出名' : null
      }
    ])
  ),
  // 报数口径：本候选单列（这一批同一个包），跨候选复现的负例**单独一栏**，
  // 不把两批合成「24 条同批通过」。
  summary: (() => {
    // 绑定一律显式：面检（kind=surface）没有安装工程绑定，但它是本候选的检查，归本候选。
    // 跨候选只认「显式绑了另一个工程」的条目。
    const cross = results.filter((r) => r.candidateBinding && r.candidateBinding !== projectDir && r.kind !== 'surface')
    const mine = results.filter((r) => !cross.includes(r))
    return {
      scenarios: results.length,
      candidate: {
        scenarios: mine.length,
        ok: mine.filter((r) => r.ok).length,
        failed: mine.filter((r) => !r.ok).map((r) => r.id)
      },
      crossCandidate: {
        scenarios: cross.length,
        ok: cross.filter((r) => r.ok).length,
        failed: cross.filter((r) => !r.ok).map((r) => r.id),
        bindings: [...new Set(cross.map((r) => r.candidateBinding))],
        note: '跨候选复现：本候选 rejected 表为空，这条负例在本候选上没有样本；用上一候选的真包复现同一条拒绝，不计入本候选的通过数'
      },
      ok: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).map((r) => r.id),
      byPoint
    }
  })(),
  results
}
writeFileSync(join(outDir, 'breakpoint.json'), JSON.stringify(report, null, 2) + '\n')
console.log('SUMMARY', JSON.stringify(report.summary))
if (report.summary.failed.length) process.exitCode = 1
