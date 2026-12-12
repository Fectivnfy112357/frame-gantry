import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly, buildHyperframesArgv, renderArtifact, inspectFilm, loadTheme } from '../../api/src/index.ts'
import { encodeFrames } from '@framegantry/postprocess'
import { RefuseError, SdkError } from '@framegantry/schema'

const USAGE = [
  'usage: framegantry <render|preflight> --assembly <file.json> [--out <dir>] [--json] [--workers <n>] [--format png-sequence|mp4]',
  '       framegantry inspect --media <film> [--structure <record.json>] [--out <runDir>] [--json]',
  '',
  '输入格式 qpa/1.1.0。render 的 JSON 输出包含最终 PNG 目录 framesDir。',
  'render/preflight 成功返回 12（不产生发布合格结论）；首帧磁盘预算超限 10；图不可解释 11；用法错 20。',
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

async function main(argv: string[]): Promise<void> {
  const cmd = argv[0]
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    process.stdout.write(USAGE + '\n')
    return
  }
  const root = process.cwd()
  const values = new Set(
    cmd === 'inspect'
      ? ['media', 'structure', 'credential', 'preset', 'expected-black', 'step', 'max-frames', 'out']
      : ['assembly', 'out', 'workers', 'format']
  )
  const switches = new Set(cmd === 'inspect' ? ['json'] : ['json', 'env-drift'])
  for (let i = 1; i < argv.length; i++) {
    const key = argv[i]!
    if (!key.startsWith('--')) fail(20, 'E_USAGE: unexpected argument ' + key)
    const name = key.slice(2)
    if (switches.has(name)) continue
    if (!values.has(name)) fail(20, 'E_USAGE: unknown option ' + key)
    if (!argv[++i] || argv[i]!.startsWith('--')) fail(20, 'E_USAGE: missing value for ' + key)
    if (
      ['workers', 'step', 'max-frames'].includes(name) &&
      (!Number.isSafeInteger(Number(argv[i])) || Number(argv[i]) < 1)
    )
      fail(20, 'E_USAGE: expected positive integer for ' + key)
  }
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
  const doc = readJson(resolve(assemblyPath))
  const themeBase = (doc as { theme?: { base?: unknown } } | null)?.theme?.base
  const themeId = typeof themeBase === 'string' ? themeBase : ''
  let compiled: Awaited<ReturnType<typeof compileAssembly>>
  try {
    compiled = await compileAssembly(doc, {
      root,
      outDir,
      packagedComponentRoot: join(pkgRoot, 'components'),
      toolchainRoot,
      theme: themeId ? loadTheme(root, themeId, toolchainRoot) : null,
      themeId
    })
  } catch (err) {
    if (err instanceof RefuseError) fail(11, 'refused: ' + err.message)
    throw err
  }
  const format = opt('format') ?? 'png-sequence'
  if (!['mp4', 'png-sequence'].includes(format)) fail(20, 'E_USAGE: invalid format')
  let frames = 0
  let outFile: string | undefined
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
    if (format === 'mp4') {
      outFile = join(outDir, 'out.mp4')
      await encodeFrames({
        framesDir,
        outFile,
        fps: compiled.plan.fps,
        encodeSpec: compiled.plan.encodeSpec,
        durationFrames: frames
      })
    }
  }
  const payload = {
    entry: 'assembly',
    requested: cmd,
    exitCode: 12,
    frames,
    framesDir,
    outFile,
    credentialDigest: compiled.credentialDigest,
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
  process.exit(err instanceof SdkError && err.code === 'E_DISK' ? 10 : 1)
})
