import { RefuseError } from '@render-sdk/schema/internal/errors'

// §3.7：argv 的唯一产源。任何调用者追加参数都会让 G11c 的断言失去意义（UT-RT-01）。
export const REQUIRED_FLAGS = [
  '--strict',
  '--no-best-effort',
  '--experimental-fast-capture=false',
  '--no-browser-gpu',
  '--debug',
] as const
export type RequiredFlag = (typeof REQUIRED_FLAGS)[number]

/** §2.4 captureModeRequested 的产出规则：REQUIRED_FLAGS 含 fast-capture=false ⇒ screenshot。 */
export function classifyCaptureMode(argv: readonly string[]): 'beginframe' | 'screenshot' {
  if (argv.some((a) => a === '--experimental-fast-capture=false')) return 'screenshot'
  if (argv.some((a) => a === '--capture-mode=screenshot')) return 'screenshot'
  if (argv.some((a) => a.startsWith('--experimental-fast-capture='))) return 'beginframe'
  throw new Error('E_CAPTURE_MODE_UNSPECIFIED: argv 不携带任何可判定捕获模式的开关')
}

// 宿主 --resolution 只接受预设（render --help 的清单），机制是 deviceScaleFactor。
// 因此「任意 WxH」在宿主侧不可达：匹配不到就不传该参数（返回 undefined）。
const PRESETS: ReadonlyArray<readonly [number, number, string]> = [
  [1920, 1080, 'landscape'],
  [1080, 1920, 'portrait'],
  [3840, 2160, 'landscape-4k'],
  [2160, 3840, 'portrait-4k'],
  [1080, 1080, 'square'],
  [2160, 2160, 'square-4k'],
  [2560, 1440, 'landscape-1440p'],
  [1440, 2560, 'portrait-1440p'],
  [1440, 1440, 'square-1440p'],
]

export function resolutionPresetFor(width: number, height: number): string | undefined {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return undefined
  for (const [w, h, name] of PRESETS) if (w === width && h === height) return name
  return undefined
}

/** §3.7 修正一：宿主 --start/--end 的单位是秒；--end 含末帧需 +1 帧。 */
export function framesToSecondsRange(
  range: { startFrame: number; endFrame: number },
  fps: number,
): { start: number; end: number } {
  return { start: range.startFrame / fps, end: (range.endFrame + 1) / fps }
}

export interface BuildArgvOptions {
  compositionFile: string
  outDir: string
  fps: number
  compositionWidth: number
  compositionHeight: number
  workers: number
  envDrift: boolean
  range?: { startFrame: number; endFrame: number }
  /** 仅 fx- 夹具可用：故意丢掉某个 REQUIRED_FLAG，复现「宿主不达标仍 exit 0」。 */
  faultInjection?: { dropFlags: RequiredFlag[]; projectId?: string }
}

export function buildHyperframesArgv(o: BuildArgvOptions): string[] {
  if (o.workers > 1 && !o.envDrift) {
    throw new RefuseError('G11/WORKERS-DRIFT', {
      what: 'workers=' + String(o.workers) + ' with single-worker reproducibility promise',
      why: 'multi-worker renders are only a C3 control run (architecture 8.3)',
      alternatives: ['set --workers 1', 'add --allow-env-drift to accept unverified output'],
    })
  }

  const dropped = o.faultInjection?.dropFlags ?? []
  const flags = REQUIRED_FLAGS.filter((f) => !dropped.includes(f))

  const argv: string[] = [
    'render',
    '--format=png-sequence',
    '--fps=' + String(o.fps),
    '--workers=' + String(o.workers),
    '--output=' + o.outDir,
    '--composition=' + o.compositionFile,
    ...flags,
  ]

  const preset = resolutionPresetFor(o.compositionWidth, o.compositionHeight)
  if (preset) argv.push('--resolution=' + preset)

  if (o.range) {
    const s = framesToSecondsRange(o.range, o.fps)
    argv.push('--start=' + String(s.start), '--end=' + String(s.end))
  }
  return argv
}
