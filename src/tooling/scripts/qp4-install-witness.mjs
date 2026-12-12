/**
 * QP4-04 的 A01 安装态证据：合成期可见性见证（进入画面且未被完全遮没）。
 *
 * 判定链全部来自候选包：包内 compiler 造单点差异对照图、包内 postprocess 做整帧逐像素差、
 * 包内 schema/internal 把见证套到结构记录的 firstVisible 上；渲染走安装后的 CLI。
 * 直接 import .ts 被 Node 的 node_modules 类型剥离限制挡住（原文记进 moduleFormatBlocked），
 * 因此用包自带的 esbuild 打一份临时 bundle；不改包导出面、不改仓库源码。
 *
 * 用例：
 *   A01-visible-from-0   主体从第 0 帧起就有像素贡献 → firstVisible confirmed 0
 *   A01-visible-from-3   主体第 3 帧才进窗口 → firstVisible confirmed 3（不是声明值照抄）
 *   A01-fully-occluded   主体被上方不透明层完全盖住 → 每帧差为 0，不确认；同一张图里
 *                        上层的见证必须非 0（证明这套判据不是恒为 0 的空操作）
 *   A01-noop-variant     本来就不在窗口内的实例不能当见证对象 → E_VIS_VARIANT_NOOP
 *
 * 用法：node src/tooling/scripts/qp4-install-witness.mjs --project <installed-dir> --out <dir>
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', 'out/quality-convergence/QP4/inst'))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/witness'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
const bin = join(projectDir, 'node_modules/.bin/framegantry')
const engineFile = (p) => join(pkgDir, 'packages/engine', p)
const modules = {
  compile: engineFile('compiler/src/assembly.ts'),
  variant: engineFile('compiler/src/assembly-variant.ts'),
  assemblySchema: engineFile('schema/src/assembly.ts'),
  record: engineFile('schema/src/internal/structure-record.ts'),
  witness: engineFile('postprocess/src/visibility-witness.ts')
}
for (const [name, file] of Object.entries(modules))
  if (!existsSync(file)) throw new Error('missing ' + name + ' at ' + file)

const entry = [
  '// 由 qp4-install-witness.mjs 生成：只 import 已安装包里的引擎模块。',
  'import { compileAssembly } from ' + JSON.stringify(modules.compile),
  'import { visibilityWitnessVariant } from ' + JSON.stringify(modules.variant),
  'import { applyVisibilityWitness, readStructureRecord } from ' + JSON.stringify(modules.record),
  'import { witnessFrames } from ' + JSON.stringify(modules.witness),
  // 只读主题 JSON 的 11 行胶水放在证据脚本里（tarball 不随带 sdk/api 源码，只随 index.js bundle，
  // 而那个 bundle 内含 esbuild 打不进 bundle）。主题解析本身仍由包内 compileAssembly 调 resolveTheme。
  "import { existsSync as __exists, readFileSync as __read } from 'node:fs'",
  'function loadTheme(root, id) {',
  '  const p = root + "/components/themes/" + id + "/theme.json"',
  '  return __exists(p) ? JSON.parse(__read(p, "utf8")) : null',
  '}',
  '',
  'export const baseDoc = {',
  '  assemblyVersion: "qpa/1.0.0",',
  '  composition: { id: "qp4-witness", width: 320, height: 180, fps: 24, durationFrames: 8, seed: 7 },',
  '  theme: { base: "dark-grid" },',
  '  components: [],',
  '  operations: []',
  '}',
  '',
  'export function subjectDoc(mode) {',
  '  const subject = {',
  '    path: "subject",',
  '    component: { id: "shot.blacksilent", version: "1.0.0" },',
  '    stage: "dom",',
  '    rect: { x: 20, y: 20, w: 120, h: 90 },',
  '    ...(mode === "visible-from-3"',
  '      ? { startFrame: 3, durationFrames: 5 }',
  '      : mode === "noop-variant"',
  '        ? { startFrame: 30, durationFrames: 2 }',
  '        : { startFrame: 0, durationFrames: 8 })',
  '  }',
  '  const components = [subject]',
  '  if (mode === "fully-occluded") {',
  '    components.push({',
  '      path: "cover",',
  '      component: { id: "layout.device-shell", version: "1.0.0" },',
  '      stage: "dom",',
  '      rect: { x: 0, y: 0, w: 320, h: 180 },',
  '      startFrame: 0,',
  '      durationFrames: 8',
  '    })',
  '  }',
  '  return {',
  '    ...baseDoc,',
  '    composition: { ...baseDoc.composition, id: "qp4-witness-" + mode },',
  '    components,',
  '    operations: [',
  '      {',
  '        id: "op",',
  '        trigger: { frame: 0 },',
  '        source: { path: "subject", frame: 0 },',
  '        state: { path: "subject", frame: 4 },',
  '        visible: ["subject"]',
  '      }',
  '    ]',
  '  }',
  '}',
  '',
  'export async function buildRecord(doc, outDir) {',
  '  return compileAssembly(doc, {',
  '    root: ' + JSON.stringify(pkgDir) + ',',
  '    outDir,',
  '    packagedComponentRoot: ' + JSON.stringify(join(pkgDir, 'components')) + ',',
  '    toolchainRoot: ' + JSON.stringify(pkgDir) + ',',
  '    theme: loadTheme(' + JSON.stringify(pkgDir) + ', doc.theme.base, ' + JSON.stringify(pkgDir) + '),',
  '    themeId: doc.theme.base,',
  '    candidate: true',
  '  })',
  '}',
  '',
  'export function variantOf(doc, instancePath) {',
  '  return visibilityWitnessVariant(doc, instancePath)',
  '}',
  '',
  'export function witnessOf(o) {',
  '  return witnessFrames(o)',
  '}',
  '',
  'export function withWitness(artifact, witnesses) {',
  '  const record = readStructureRecord(artifact)',
  '  if (!record) throw new Error("E_WITNESS_RECORD_MISSING")',
  '  return applyVisibilityWitness(record, witnesses)',
  '}',
  ''
].join('\n')

mkdirSync(outDir, { recursive: true })
const buildDir = join(outDir, 'build')
mkdirSync(buildDir, { recursive: true })
writeFileSync(join(buildDir, 'entry.ts'), entry)
const bundlePath = join(buildDir, 'engine-bundle.mjs')
const built = spawnSync(
  join(projectDir, 'node_modules/.bin/esbuild'),
  [
    join(buildDir, 'entry.ts'),
    '--bundle',
    '--format=esm',
    '--platform=node',
    '--outfile=' + bundlePath,
    // 编译器用 esbuild 打组件；esbuild 是 CJS + 动态 require，不能进 ESM bundle。
    // 外置后在运行期按 Node 解析（bundle 在仓库 out/ 下，向上可解析到仓库 node_modules/esbuild）。
    '--external:esbuild',
    '--log-level=error'
  ],
  { cwd: projectDir, encoding: 'utf8' }
)
if (built.status !== 0) throw new Error('esbuild failed: ' + (built.stderr || built.stdout))
const engine = await import(pathToFileURL(bundlePath).href)

let directImport
try {
  await import(pathToFileURL(modules.witness).href)
  directImport = 'allowed'
} catch (err) {
  directImport = String(err && err.message ? err.message.split('\n')[0] : err)
}

function renderCase(name, doc) {
  const work = join(outDir, name)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const docPath = join(work, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(doc, null, 2) + '\n')
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(work, 'run')], {
    cwd: projectDir,
    encoding: 'utf8',
    timeout: 900000
  })
  const line = (proc.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
  const payload = line ? JSON.parse(line) : null
  return {
    work,
    exit: proc.status,
    frames: payload?.frames ?? 0,
    framesDir: join(work, 'run/frames'),
    stderr: (proc.stderr ?? '').slice(0, 400)
  }
}

const rows = []
const runCase = async (name, mode, targets) => {
  const doc = engine.subjectDoc(mode)
  const base = renderCase(name + '-base', doc)
  const record = await engine.buildRecord(doc, join(outDir, name + '-compile'))
  const witnesses = []
  for (const target of targets) {
    const variant = engine.variantOf(doc, target)
    const variantRun = renderCase(name + '-' + target + '-variant', variant.doc)
    const witness = engine.witnessOf({
      instancePath: target,
      baseDir: base.framesDir,
      variantDir: variantRun.framesDir,
      startFrame: 0
    })
    witnesses.push(witness)
    rows.push({
      case: name + '/' + target,
      baseExit: base.exit,
      baseFrames: base.frames,
      variantExit: variantRun.exit,
      variantFrames: variantRun.frames,
      originalWindow: variant.originalWindow,
      variantDigest: variant.variantDigest,
      baseDigest: variant.baseDigest,
      frames: witness.frames,
      changedFrames: witness.frames.filter((f) => f.changedPixels > 0).length,
      firstChangedFrame: witness.frames.find((f) => f.changedPixels > 0)?.frame ?? null
    })
  }
  const withFacts = engine.withWitness(record.artifact, witnesses)
  return { record: withFacts, firstVisible: withFacts.operations.value[0].firstVisible }
}

const visibleFrom0 = await runCase('visible-from-0', 'visible-from-0', ['subject'])
const visibleFrom3 = await runCase('visible-from-3', 'visible-from-3', ['subject'])
const occluded = await runCase('fully-occluded', 'fully-occluded', ['subject', 'cover'])
let noop
try {
  engine.variantOf(engine.subjectDoc('noop-variant'), 'subject')
  noop = { rejected: false }
} catch (err) {
  noop = { rejected: true, message: String(err && err.message ? err.message : err) }
}

const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const report = {
  candidate: { name: pkg.name, version: pkg.version },
  installedAt: pkgDir,
  moduleFormatBlocked: directImport,
  cases: {
    visibleFrom0: { expected: 'confirmed@0', firstVisible: visibleFrom0.firstVisible },
    visibleFrom3: { expected: 'confirmed@3', firstVisible: visibleFrom3.firstVisible },
    fullyOccluded: { expected: 'declared-unconfirmed', firstVisible: occluded.firstVisible },
    noopVariant: { expected: 'E_VIS_VARIANT_NOOP', ...noop }
  },
  rows
}
writeFileSync(join(outDir, 'witness.json'), JSON.stringify(report, null, 2) + '\n')

const summary = {
  candidate: report.candidate,
  visibleFrom0: [visibleFrom0.firstVisible.status, visibleFrom0.firstVisible.value?.witness?.firstVisibleFrame ?? null],
  visibleFrom3: [visibleFrom3.firstVisible.status, visibleFrom3.firstVisible.value?.witness?.firstVisibleFrame ?? null],
  fullyOccluded: [occluded.firstVisible.status, occluded.firstVisible.reason],
  noopVariant: noop.rejected ? String(noop.message).split(':')[0] : 'NOT REJECTED',
  changedFrames: rows.map((r) => [r.case, r.changedFrames, r.firstChangedFrame])
}
console.log(JSON.stringify(summary, null, 2))

const ok =
  visibleFrom0.firstVisible.status === 'confirmed' &&
  visibleFrom0.firstVisible.value?.witness?.firstVisibleFrame === 0 &&
  visibleFrom3.firstVisible.status === 'confirmed' &&
  visibleFrom3.firstVisible.value?.witness?.firstVisibleFrame === 3 &&
  occluded.firstVisible.status === 'declared-unconfirmed' &&
  rows.find((r) => r.case === 'fully-occluded/cover').changedFrames > 0 &&
  noop.rejected
if (!ok) process.exitCode = 1
