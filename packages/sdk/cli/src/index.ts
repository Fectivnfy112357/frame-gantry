import { parseQuality } from '@framegantry/schema'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly, runAssembly, QualityError, inspectFilm, loadTheme } from '../../api/src/index.ts'
import { RefuseError, SdkError } from '@framegantry/schema'

const USAGE = [
  'usage: framegantry <render|preflight> --assembly <file.json> [--out <dir>] [--json] [--workers <n>] [--segment-frames <n>] [--resume] [--total-timeout-ms <n>] [--stall-gap-ms <n>] [--format png-sequence|mp4] [--quality <file.json>] [--check]',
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
      : ['assembly', 'out', 'workers', 'format', 'quality', 'segment-frames', 'total-timeout-ms', 'stall-gap-ms']
  )
  const switches = new Set(cmd === 'inspect' ? ['json'] : ['json', 'check', 'env-drift', 'resume'])
  const seen = new Set<string>()
  for (let i = 1; i < argv.length; i++) {
    const key = argv[i]!
    if (!key.startsWith('--')) fail(20, 'E_USAGE: unexpected argument ' + key)
    const name = key.slice(2)
    if (seen.has(name)) fail(20, 'E_USAGE: duplicate option ' + key)
    seen.add(name)
    if (switches.has(name)) continue
    if (!values.has(name)) fail(20, 'E_USAGE: unknown option ' + key)
    if (!argv[++i] || argv[i]!.startsWith('--')) fail(20, 'E_USAGE: missing value for ' + key)
    if (
      ['workers', 'step', 'max-frames', 'segment-frames', 'total-timeout-ms', 'stall-gap-ms'].includes(name) &&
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
  const qualityPath = opt('quality')
  const quality = parseQuality(qualityPath ? readJson(resolve(qualityPath)) : {})
  const format = opt('format') ?? 'png-sequence'
  if (quality.audio && format !== 'mp4') fail(20, 'audio requires --format mp4')
  if (quality.audio && !existsSync(quality.audio.src)) fail(20, 'missing audio source')
  if (quality.isolatePath && format !== 'png-sequence') fail(20, 'isolation requires PNG')
  let compiled: Awaited<ReturnType<typeof compileAssembly>>
  try {
    compiled = await compileAssembly(doc, {
      quality,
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

  if (!['mp4', 'png-sequence'].includes(format)) fail(20, 'E_USAGE: invalid format')
  const result = await runAssembly(compiled, {
    format: format as 'mp4' | 'png-sequence',
    workers: Number(opt('workers') ?? 1),
    ...(opt('segment-frames') ? { segmentFrames: Number(opt('segment-frames')) } : {}),
    ...(flag('resume') ? { resume: true } : {}),
    ...(opt('total-timeout-ms') ? { totalTimeoutMs: Number(opt('total-timeout-ms')) } : {}),
    ...(opt('stall-gap-ms') ? { stallGapMs: Number(opt('stall-gap-ms')) } : {}),
    envDrift: flag('env-drift'),
    preflight: cmd === 'preflight',
    check: flag('check')
  })
  const payload = {
    entry: 'assembly',
    ...result,
    capture: undefined,
    isolatePath: quality.isolatePath,
    requested: cmd,
    credentialDigest: compiled.credentialDigest,
    assemblyVersion: compiled.doc.assemblyVersion,
    outDir
  }
  process.stdout.write(
    json
      ? JSON.stringify(payload) + '\n'
      : 'assembly: ' +
          compiled.doc.assemblyVersion +
          ' frames=' +
          result.frames +
          ' exit=' +
          result.exitCode +
          ' (' +
          result.status +
          ')\n'
  )
  // 契约：装配链成功也只返回 12（不可标合格），不是 0
  process.exitCode = result.exitCode
}

main(process.argv.slice(2)).catch((err) => {
  process.stderr.write(String((err as Error)?.stack ?? err) + '\n')
  process.exit(
    err instanceof QualityError
      ? err.code
      : err instanceof RefuseError
        ? 11
        : err instanceof SdkError && err.code === 'E_DISK'
          ? 10
          : 1
  )
})
