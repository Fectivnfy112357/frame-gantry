import { projectColor } from '@framegantry/validator'
import { loadedModules } from '@framegantry/runtime'
import { parseQuality, type AudioMeasurement } from '@framegantry/schema'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly, buildHyperframesArgv, renderArtifact, inspectFilm, loadTheme } from '../../api/src/index.ts'
import { encodeFrames } from '@framegantry/postprocess'
import { RefuseError, SdkError } from '@framegantry/schema'

const USAGE = [
  'usage: framegantry <render|preflight> --assembly <file.json> [--out <dir>] [--json] [--workers <n>] [--format png-sequence|mp4] [--quality <file.json>]',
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
      : ['assembly', 'out', 'workers', 'format', 'quality']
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
  const qualityPath = opt('quality')
  const quality = parseQuality(qualityPath ? readJson(resolve(qualityPath)) : {})
  const format = opt('format') ?? 'png-sequence'
  if (quality.audio && format !== 'mp4') fail(20, 'audio requires --format mp4')
  if (quality.audio && !existsSync(quality.audio.src)) fail(20, 'missing audio source')
  if (quality.isolatePath && format !== 'png-sequence') fail(20, 'isolation requires PNG')
  let audio: AudioMeasurement | null = null
  const colors = []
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
    const modules = loadedModules(readFileSync(rendered.first.renderLog.path, 'utf8'))
    for (const b of compiled.artifact.componentClosure) {
      const matches = modules.filter((m) => m.src === './' + b.bundleFile)
      if (!matches.length) fail(12, 'G4/COMP-LOAD-MISSING ' + b.id)
      if (matches.some((m) => m.digest !== b.moduleDigest)) fail(10, 'G4/COMP-DIGEST-MISMATCH ' + b.id)
    }
    for (const [key, config] of Object.entries(quality.colors ?? {})) {
      for (const c of compiled.plan.components) {
        const id = c.id + '@' + c.version
        for (const r of compiled.resolved.manifests.get(id)?.acceptance.colorDeviation?.sampleRegions ?? []) {
          if (key !== id + '#' + r.id) continue
          const check = projectColor(
            rendered.first.frames.dir,
            r,
            compiled.artifact.themeResolved.tokens,
            config,
            c.startFrame,
            c.endFrame
          )
          if (check.status !== 'pass')
            fail(check.status === 'block' ? 10 : 12, 'G20/' + check.status + ' ' + key + ' ' + check.detail)
          colors.push({ key, ...check })
        }
      }
    }
    if (format === 'mp4') {
      outFile = join(outDir, 'out.mp4')
      const encoded = await encodeFrames({
        ...(quality.audio
          ? { audio: quality.audio.src, target: { lufs: quality.audio.lufs, truePeakDbtp: quality.audio.truePeakDbtp } }
          : {}),
        framesDir,
        outFile,
        fps: compiled.plan.fps,
        encodeSpec: quality.audio
          ? { ...compiled.plan.encodeSpec, streamLayout: 'video+audio' }
          : compiled.plan.encodeSpec,
        durationFrames: frames
      })
      if (quality.audio) {
        audio = encoded.audio ?? null
        if (!audio || !Number.isFinite(audio.integratedLufs) || !Number.isFinite(audio.truePeakDbtp))
          fail(12, 'needs-evidence: ' + (encoded.audioError ?? 'decoded audio'))
        if (
          Math.abs(audio.integratedLufs - quality.audio.lufs) > quality.audio.toleranceLu ||
          audio.truePeakDbtp > quality.audio.truePeakDbtp
        )
          fail(10, 'audio outside target ' + JSON.stringify(audio))
      }
    }
  }
  const payload = {
    entry: 'assembly',
    audio,
    colors,
    isolatePath: quality.isolatePath,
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
  process.exit(err instanceof RefuseError ? 11 : err instanceof SdkError && err.code === 'E_DISK' ? 10 : 1)
})
