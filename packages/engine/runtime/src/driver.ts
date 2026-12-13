import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { watchFrames } from './watchdog.ts'
import type { WatchSnapshot, WatchPolicy } from './watchdog.ts'

export interface DriverOptions {
  binPath: string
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
  return new Promise((resolve) => {
    const child = spawn(opts.binPath, argv, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] })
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
    child.on('error', (err) => {
      watch.stop()
      log.end('spawn error: ' + err.message + '\n')
      resolve({
        exitCode: null,
        signal: null,
        durationMs: Date.now() - startedAt,
        killed,
        logPath: opts.logPath,
        waitingLockMs: watch.snapshot().waitingLockMs,
        watch: watch.snapshot()
      })
    })
    child.on('close', (code, signal) => {
      watch.stop()
      const snap = watch.snapshot()
      log.end(() =>
        resolve({
          exitCode: code,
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
