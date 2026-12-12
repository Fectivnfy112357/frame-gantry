/**
 * 候选 CLI 的唯一入口（QP4-04）：只接受装配图 `--assembly`。
 *
 * 已移除：`--project/--stdin`、`declare/preflight/probe/render/full` 的 Project 入口、
 * `--components-dir/--primitive`、发布门禁编排（候选装配线本来就不跑门禁）。
 * 保留：`render|preflight`（装配）、`inspect`（显式诊断）、退出码 11/12/20 与 0/13。
 * 被拒绝的旧组件由包内 `components/registry/rejected.json` 具名拒绝（缺哪个原子、归属工作项）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, renderArtifact, inspectFilm, loadTheme } from '../../api/src/assembly-entry.ts'
import { RefuseError } from '@framegantry/schema'

const USAGE = [
  'usage: framegantry <render|preflight> --assembly <file.json> [--out <dir>] [--json] [--workers <n>]',
  '       framegantry inspect --media <film> [--structure <record.json>] [--out <runDir>] [--json]',
  '',
  'candidate: qpa/1.1.0 是唯一的组件表达与唯一入口；没有 --project/--stdin/--components-dir/--primitive。',
  'render/preflight 成功返回 12（候选链不产生发布合格结论）；图不可解释 11；用法错 20。',
  'inspect 是显式诊断，不是入口：0 完成 / 20 用法错 / 13 成片不可解码。'
].join('\n')

function fail(code: number, message: string): never {
  process.stderr.write(message + '\n')
  process.exit(code)
}

function readJson(path: string): unknown {
  if (!existsSync(path)) fail(20, 'E_USAGE: cannot read ' + path)
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    fail(20, 'E_USAGE: not JSON: ' + path)
  }
}

function rejectedTable(root: string): Record<string, { missingAtom?: string; workItem?: string; reason?: string }> {
  const p = join(root, 'components/registry/rejected.json')
  if (!existsSync(p)) return {}
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as Record<
      string,
      { missingAtom?: string; workItem?: string; reason?: string }
    >
  } catch {
    return {}
  }
}

async function main(argv: string[]): Promise<void> {
  const cmd = argv[0]
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    process.stdout.write(USAGE + '\n')
    return
  }
  const root = process.cwd()
  const pkgRoot = fileURLToPath(new URL('../../../../', import.meta.url))
  const toolchainRoot = pkgRoot
  const opt = (name: string): string | undefined => {
    const i = argv.indexOf('--' + name)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const flag = (name: string): boolean => argv.includes('--' + name)
  const outDir = resolve(opt('out') ?? join(root, 'out', 'assembly-' + Date.now()))
  const json = flag('json')

  if (cmd === 'inspect') {
    const media = opt('media')
    if (!media) fail(20, 'E_USAGE: inspect needs --media')
    const structure = opt('structure')
    const list = (name: string): string[] => {
      const out: string[] = []
      for (let i = 0; i < argv.length; i++) if (argv[i] === '--' + name && argv[i + 1]) out.push(argv[i + 1] as string)
      return out
    }
    try {
      const readList = (name: string): unknown[] =>
        list(name).flatMap((p) => {
          const v = readJson(resolve(p))
          return Array.isArray(v) ? v : [v]
        })
      const report = await inspectFilm({
        mediaPath: resolve(media),
        ...(structure ? { structureRecordPath: resolve(structure) } : {}),
        ...(opt('out') ? { outDir: resolve(opt('out') as string) } : {}),
        ...(list('credential').length ? { credentials: readList('credential') as never[] } : {}),
        ...(list('preset').length ? { presets: readList('preset') as never[] } : {}),
        ...(opt('expected-black')
          ? { expectedBlack: readJson(resolve(opt('expected-black') as string)) as never[] }
          : {}),
        ...(opt('step') ? { step: Number(opt('step')) } : {}),
        ...(opt('max-frames') ? { maxFrames: Number(opt('max-frames')) } : {})
      })
      process.stdout.write(JSON.stringify(report) + '\n')
    } catch (err) {
      fail(13, String((err as Error)?.message ?? err))
    }
    return
  }

  if (cmd !== 'render' && cmd !== 'preflight') fail(20, 'E_USAGE: unknown command ' + cmd)
  const assemblyPath = opt('assembly')
  if (!assemblyPath) fail(20, 'E_USAGE: ' + cmd + ' needs --assembly')
  const forbidden = ['project', 'stdin', 'components-dir', 'primitive', 'range', 'segments']
  for (const f of forbidden)
    if (argv.includes('--' + f)) fail(20, 'E_USAGE: --' + f + ' was removed in the candidate entry')
  const doc = readJson(resolve(assemblyPath))
  const components = (doc as { components?: Array<{ component?: { id?: string } }> }).components ?? []
  const rejected = rejectedTable(pkgRoot)
  for (const c of components) {
    const id = c.component?.id
    if (id && rejected[id]) {
      const r = rejected[id] as {
        missingAtom?: string
        missingAtoms?: string[]
        workItem?: string
        workItems?: string[]
        reason?: string
      }
      const atoms = r.missingAtoms ?? (r.missingAtom ? [r.missingAtom] : ['unknown'])
      const works = r.workItems ?? (r.workItem ? [r.workItem] : ['unknown'])
      fail(
        11,
        'refused: E_COMPONENT_REMOVED ' +
          id +
          ' — ' +
          (r.reason ?? 'removed from the candidate') +
          '; missing atoms=' +
          atoms.join(' + ') +
          '; work items=' +
          works.join(' + ')
      )
    }
  }
  const themeBase = (doc as { theme?: { base?: unknown } }).theme?.base
  const themeId = typeof themeBase === 'string' ? themeBase : ''
  let compiled: Awaited<ReturnType<typeof compileAssembly>>
  try {
    compiled = await compileAssembly(doc, {
      root,
      outDir,
      packagedComponentRoot: join(pkgRoot, 'components'),
      toolchainRoot,
      theme: themeId ? loadTheme(root, themeId, toolchainRoot) : null,
      themeId,
      candidate: true
    })
  } catch (err) {
    if (err instanceof RefuseError) fail(11, 'refused: ' + err.message)
    throw err
  }
  let frames = 0
  let framesDir: string | undefined
  if (cmd === 'render') {
    const argvOut = buildHyperframesArgv({
      compositionFile: compiled.artifact.entry,
      outDir: join(outDir, 'frames'),
      fps: compiled.plan.fps,
      compositionWidth: compiled.plan.compositionWidth,
      compositionHeight: compiled.plan.compositionHeight,
      workers: Number(opt('workers') ?? 1),
      envDrift: flag('env-drift')
    })
    const rendered = await renderArtifact(compiled.artifact, compiled.plan, {
      root: existsSync(join(root, 'node_modules/.bin/hyperframes')) ? root : toolchainRoot,
      outDir,
      workers: Number(opt('workers') ?? 1),
      envDrift: flag('env-drift'),
      argv: argvOut
    })
    frames = rendered.finalFrames.count
    framesDir = rendered.finalFrames.dir
    if (frames !== compiled.plan.durationFrames) throw new Error('E_FINAL_FRAME_COUNT')
  }
  const payload = {
    entry: 'assembly',
    requested: cmd,
    exitCode: 12,
    frames,
    framesDir,
    status: 'unverified',
    deliverable: false,
    assemblyVersion: compiled.doc.assemblyVersion,
    outDir
  }
  process.stdout.write(
    json
      ? JSON.stringify(payload) + '\n'
      : 'assembly: ' + compiled.doc.assemblyVersion + ' frames=' + frames + ' exit=12 (unverified)\n'
  )
  // 契约：装配链成功也只返回 12（不可标合格），不是 0
  process.exitCode = 12
}

main(process.argv.slice(2)).catch((err) => {
  process.stderr.write(String((err as Error)?.stack ?? err) + '\n')
  process.exit(1)
})
