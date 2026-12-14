import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { watchFrames } from './watchdog.ts'
import type { WatchSnapshot, WatchPolicy } from './watchdog.ts'

export interface DriverOptions {
  binPath: string
  browserPath?: string
  cwd: string
  logPath: string
  framesDir: string
  stallGapMs: number
  totalTimeoutMs: number
  firstFrameBudget?: WatchPolicy['firstFrameBudget']
}

export interface DriverResult {
  exitCode: number | null
  signal: NodeJS.Signals | null
  durationMs: number
  killed: WatchSnapshot['killed']
  logPath: string
  /** 等锁时长：只作报告字段，不进 verdict */
  waitingLockMs: number
  watch: WatchSnapshot
}

/** 起进程、收 exit/log。不解析业务错误（交 渲染日志）。 */
export function spawnHyperframes(argv: string[], opts: DriverOptions): Promise<DriverResult> {
  mkdirSync(dirname(opts.logPath), { recursive: true })
  const startedAt = Date.now()
  const log = createWriteStream(opts.logPath)
  return new Promise((resolve, reject) => {
    // 预检和实际 producer 共用一个已选定路径，不让次优先级的环境变量覆盖它。
    const env = { ...process.env }
    if (opts.browserPath) {
      env.HYPERFRAMES_BROWSER_PATH = opts.browserPath
      delete env.PRODUCER_HEADLESS_SHELL_PATH
      delete env.PUPPETEER_EXECUTABLE_PATH
    }
    const child = spawn(opts.binPath, argv, { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let killed: DriverResult['killed'] = null
    const watch = watchFrames(
      opts.framesDir,
      {
        stallGapMs: opts.stallGapMs,
        totalTimeoutMs: opts.totalTimeoutMs,
        heartbeatLogPath: opts.logPath,
        firstFrameBudget: opts.firstFrameBudget
      },
      (reason) => {
        killed = reason
        child.kill('SIGTERM')
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        }, 2000).unref()
      }
    )
    child.stdout?.pipe(log, { end: false })
    child.stderr?.pipe(log, { end: false })
    log.on('error', (err) => {
      watch.stop()
      child.kill('SIGKILL')
      reject(err)
    })
    let spawnError: Error | undefined
    child.on('error', (err) => {
      spawnError = err
      log.write('spawn error: ' + err.message + '\n')
    })
    child.on('close', (code, signal) => {
      watch.stop()
      const snap = watch.snapshot()
      log.end(() =>
        resolve({
          exitCode: spawnError ? null : code,
          signal: signal as NodeJS.Signals | null,
          durationMs: Date.now() - startedAt,
          killed,
          logPath: opts.logPath,
          waitingLockMs: snap.waitingLockMs,
          watch: snap
        })
      )
    })
  })
}
