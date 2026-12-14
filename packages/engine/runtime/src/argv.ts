import { RefuseError } from '@framegantry/schema'

//argv 的唯一产源。任何调用者追加参数都会让 运行环境 的断言失去意义（UT-RT-01）。
export const REQUIRED_FLAGS = [
  '--strict',
  '--no-best-effort',
  '--experimental-fast-capture=false',
  '--browser-gpu',
  '--debug'
] as const
export type RequiredFlag = (typeof REQUIRED_FLAGS)[number]

/**captureModeRequested 的产出规则：REQUIRED_FLAGS 含 fast-capture=false ⇒ screenshot。 */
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
  [1440, 1440, 'square-1440p']
]

export function resolutionPresetFor(width: number, height: number): string | undefined {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return undefined
  for (const [w, h, name] of PRESETS) if (w === width && h === height) return name
  return undefined
}

/**修正一：宿主 --start/--end 的单位是秒；--end 含末帧需 +1 帧。 */
export function framesToSecondsRange(
  range: { startFrame: number; endFrame: number },
  fps: number
): { start: number; end: number } {
  return { start: range.startFrame / fps, end: (range.endFrame + 1) / fps }
}

/**
 * **子帧**的秒区间：只取 `[t, t+1)` 这一帧的时长，`t` 是绝对帧时（可为小数）。
 *
 * 为什么不能复用 `framesToSecondsRange`：那个函数的契约是「整数帧号 + 末帧含入」，
 * 对小数帧时会多渲一帧、或者把 0.5 帧的窗口撑成一整帧——那正是「用同一整数帧冒充子帧」。
 * 这里不取整、不复制：给 0.5 帧就只打开 0.5/fps 到 1.5/fps 这段。
 */
export function subFrameSecondsRange(time: number, fps: number): { start: number; end: number } {
  if (!Number.isFinite(time)) throw new Error('E_SUBFRAME_TIME: time must be finite')
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('E_SUBFRAME_FPS: fps must be > 0')
  return { start: time / fps, end: (time + 1) / fps }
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
  /**
   * 子帧渲染：给一个**绝对帧时**（可为小数），只渲这一帧。
   * 与 `range` 互斥；走这条分支时 `--start/--end` 来自 `subFrameSecondsRange`，
   * 其余参数（含全部 REQUIRED_FLAGS）仍由本函数一处产出，argv 的产源不变。
   */
  subframe?: { time: number }
  /** 仅 fx- 夹具可用：故意丢掉某个 REQUIRED_FLAG，复现「宿主不达标仍 exit 0」。 */
  faultInjection?: { dropFlags: RequiredFlag[]; projectId?: string }
}

export function workerIssue(workers: number, envDrift: boolean) {
  if (!Number.isSafeInteger(workers) || workers < 1) return 'invalid'
  if (workers > 1 && !envDrift) return 'drift'
  return null
}

export function workerArgument(argv: readonly string[]) {
  const flags = argv.filter((a) => a === '--workers' || a.startsWith('--workers='))
  return flags.length === 0 ? 1 : flags.length !== 1 ? NaN : Number(flags[0]!.split('=')[1])
}
export function assertHostArguments(argv: readonly string[], workers: number, envDrift: boolean) {
  if (workerIssue(workers, envDrift) || workerArgument(argv) !== workers)
    throw new Error('E_WORKERS: conflicting or invalid worker configuration')
  if (
    argv.some((a) => /^--(?:no-browser-gpu|browser-gpu=|use-angle|use-gl|disable-gpu)/.test(a)) ||
    argv.filter((a) => a === '--browser-gpu').length !== 1
  )
    throw new Error('E_CAPTURE_GPU_ARGUMENTS: expected --browser-gpu without conflicting flags')
}
/** JS 调用方的后端选择不能被默默丢弃。捕获只产 PNG，编码格式交给 runAssembly。 */
export function assertCaptureOptions(options: object) {
  for (const key of ['backend', 'format', 'browserGpu', 'gpuMode', 'rasterBackend']) {
    if (Object.hasOwn(options, key)) throw new Error('E_CAPTURE_OPTION: unsupported capture option ' + key)
  }
}
export function buildHyperframesArgv(o: BuildArgvOptions): string[] {
  assertCaptureOptions(o)
  const issue = workerIssue(o.workers, o.envDrift)
  if (issue === 'invalid') throw new Error('E_WORKERS: expected a positive safe integer')
  if (issue === 'drift') {
    throw new RefuseError('G11/WORKERS-DRIFT', {
      what: 'workers=' + String(o.workers) + ' with single-worker reproducibility promise',
      why: 'multi-worker renders are only a C3 control run (architecture 8.3)',
      alternatives: ['set --workers 1', 'add --env-drift to accept unverified output']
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
    ...flags
  ]

  const preset = resolutionPresetFor(o.compositionWidth, o.compositionHeight)
  if (preset) argv.push('--resolution=' + preset)

  if (o.subframe) {
    if (o.range) throw new Error('E_SUBFRAME_RANGE: subframe and range are mutually exclusive')
    const s = subFrameSecondsRange(o.subframe.time, o.fps)
    argv.push('--start=' + String(s.start), '--end=' + String(s.end))
  } else if (o.range) {
    const s = framesToSecondsRange(o.range, o.fps)
    argv.push('--start=' + String(s.start), '--end=' + String(s.end))
  }
  return argv
}
