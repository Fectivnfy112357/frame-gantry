/**
 * QP4-04 的 A02 安装态证据：R2 加性「一实体多表象」。
 *
 * 用候选包自己的解释器与编译器（不是仓库源码）证：
 *   正例：同一实体 instance + additionalInstances 跨两个帧窗 → 契约接纳、编译出片、结构记录给同一
 *        entityId 两条 appearances（各自实例与帧窗）；
 *   反例：同名不同实体仍拒（不合并）、额外表象未绑定、同一实体里重复、一个实例被两个实体认领——
 *        四条都由包内解释器具名拒绝。
 * 直接 import .ts 被 Node 的 node_modules 类型剥离限制挡住（原文记进 moduleFormatBlocked），
 * 因此用包自带 esbuild 打 bundle；不改包导出面。
 *
 * 用法：node src/tooling/scripts/qp4-install-r2.mjs --project <installed-dir> --out <dir>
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
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/r2'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
const engineFile = (p) => join(pkgDir, 'packages/engine', p)
const modules = {
  compile: engineFile('compiler/src/assembly.ts'),
  record: engineFile('schema/src/internal/structure-record.ts')
}
for (const [name, file] of Object.entries(modules))
  if (!existsSync(file)) throw new Error('missing ' + name + ' at ' + file)

const entry = [
  '// 由 qp4-install-r2.mjs 生成：只 import 已安装包里的解释器/编译器。',
  'import { compileAssembly, interpretAssembly } from ' + JSON.stringify(modules.compile),
  'import { readStructureRecord } from ' + JSON.stringify(modules.record),
  "import { existsSync as __exists, readFileSync as __read } from 'node:fs'",
  'function loadTheme(root, id) {',
  '  const p = root + "/components/themes/" + id + "/theme.json"',
  '  return __exists(p) ? JSON.parse(__read(p, "utf8")) : null',
  '}',
  '',
  'const COMPONENTS = [',
  '  { path: "a", component: { id: "effect.pulse", version: "1.0.0" }, stage: "dom", startFrame: 0, durationFrames: 4 },',
  '  { path: "b", component: { id: "effect.pulse", version: "1.0.0" }, stage: "dom", startFrame: 4, durationFrames: 4 }',
  ']',
  '',
  'export function docWith(entities) {',
  '  return {',
  '    assemblyVersion: "qpa/1.1.0",',
  '    composition: { id: "qp4-r2-install", width: 320, height: 180, fps: 24, durationFrames: 8, seed: 5 },',
  '    theme: { base: "dark-grid" },',
  '    components: COMPONENTS,',
  '    entities',
  '  }',
  '}',
  '',
  'export function interpret(entities) {',
  '  const d = docWith(entities)',
  '  const root = ' + JSON.stringify(pkgDir),
  '  const manifest = JSON.parse(__read(root + "/components/effects/pulse/manifest.json", "utf8"))',
  '  const resolution = {',
  '    ok: true,',
  '    faults: [],',
  '    components: d.components.map((c) => ({',
  '      declaredPath: c.path,',
  '      instancePath: c.path,',
  '      id: c.component.id,',
  '      version: c.component.version,',
  '      stage: c.stage,',
  '      dir: root + "/components/effects/pulse",',
  '      rootKind: "packaged",',
  '      manifest',
  '    })),',
  '    roots: [{ kind: "packaged", path: root + "/components" }],',
  '    extras: []',
  '  }',
  '  const out = interpretAssembly(d, resolution)',
  '  return { faults: out.faults.map((f) => f.code) }',
  '}',
  '',
  'export async function compile(entities, outDir) {',
  '  const d = docWith(entities)',
  '  const compiled = await compileAssembly(d, {',
  '    root: ' + JSON.stringify(pkgDir) + ',',
  '    outDir,',
  '    packagedComponentRoot: ' + JSON.stringify(join(pkgDir, 'components')) + ',',
  '    toolchainRoot: ' + JSON.stringify(pkgDir) + ',',
  '    theme: loadTheme(' + JSON.stringify(pkgDir) + ', d.theme.base),',
  '    themeId: d.theme.base,',
  '    candidate: true',
  '  })',
  '  const record = readStructureRecord(compiled.artifact)',
  '  return { record }',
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
    '--external:esbuild',
    '--log-level=error'
  ],
  { cwd: projectDir, encoding: 'utf8' }
)
if (built.status !== 0) throw new Error('esbuild failed: ' + (built.stderr || built.stdout))
const engine = await import(pathToFileURL(bundlePath).href)

let moduleFormatBlocked
try {
  await import(pathToFileURL(modules.record).href)
  moduleFormatBlocked = 'allowed'
} catch (err) {
  moduleFormatBlocked = String(err && err.message ? err.message.split('\n')[0] : err)
}

const heroCrossShot = [{ name: 'hero', instance: 'a', additionalInstances: ['b'], appearance: {} }]
const positive = engine.interpret(heroCrossShot)
const compiled = await engine.compile(heroCrossShot, join(outDir, 'compile'))
const entities = compiled.record?.entities?.value
const negatives = {
  sameNameDifferentEntity: engine.interpret([
    { name: 'hero', instance: 'a', appearance: {} },
    { name: 'hero', instance: 'b', appearance: {} }
  ]),
  unboundAppearance: engine.interpret([
    { name: 'hero', instance: 'a', additionalInstances: ['ghost'], appearance: {} }
  ]),
  duplicateAppearance: engine.interpret([{ name: 'hero', instance: 'a', additionalInstances: ['a'], appearance: {} }]),
  instanceClaimedTwice: engine.interpret([
    { name: 'hero', instance: 'a', appearance: {} },
    { name: 'rival', instance: 'b', additionalInstances: ['a'], appearance: {} }
  ])
}

// 安装态出片：同一实体跨两个 4 帧窗，CLI 必须能渲完 8 帧（候选链返回 12）
const renderDir = join(outDir, 'render')
rmSync(renderDir, { recursive: true, force: true })
mkdirSync(renderDir, { recursive: true })
const docPath = join(renderDir, 'assembly.json')
writeFileSync(docPath, JSON.stringify(engine.docWith(heroCrossShot), null, 2) + '\n')
const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(renderDir, 'run')], {
  cwd: projectDir,
  encoding: 'utf8',
  timeout: 900000
})
const line = (proc.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
const payload = line ? JSON.parse(line) : null

const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const report = {
  candidate: { name: pkg.name, version: pkg.version },
  installedAt: pkgDir,
  moduleFormatBlocked,
  positive: {
    faults: positive.faults,
    entitiesStatus: compiled.record?.entities?.status ?? null,
    dedupCount: entities?.dedupCount ?? null,
    unclaimedInstances: entities?.unclaimedInstances ?? null,
    appearances: (entities?.entities ?? []).map((e) => ({
      entityId: e.entityId,
      instancePaths: e.appearances.map((a) => a.instancePath),
      startFrames: e.appearances.map((a) => a.startFrame)
    })),
    render: { exit: proc.status, frames: payload?.frames ?? 0 }
  },
  negatives,
  expected: {
    sameNameDifferentEntity: 'E_ASM_R2_ENTITY_DUPLICATE',
    unboundAppearance: 'E_ASM_R2_UNBOUND',
    duplicateAppearance: 'E_ASM_R2_APPEARANCE_DUPLICATE',
    instanceClaimedTwice: 'E_ASM_R2_INSTANCE_CLAIMED'
  }
}
writeFileSync(join(outDir, 'r2.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))

const negOk = Object.entries(report.expected).every(([k, code]) => (negatives[k].faults[0] ?? null) === code)
const posOk =
  positive.faults.length === 0 &&
  compiled.record?.entities?.status === 'confirmed' &&
  entities?.dedupCount === 1 &&
  report.positive.appearances[0]?.instancePaths.join(',') === 'a,b' &&
  (proc.status === 12 || proc.status === 0) &&
  (payload?.frames ?? 0) === 8
if (!posOk || !negOk) process.exitCode = 1
