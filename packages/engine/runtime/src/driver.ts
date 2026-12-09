import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { watchFrames } from './watchdog.ts'

export interface DriverOptions {
  binPath: string
  cwd: string
  logPath: string
  framesDir: string
  stallGapMs: number
  totalTimeoutMs: number
}

export interface DriverResult {
  exitCode: number | null
  signal: NodeJS.Signals | null
  durationMs: number
  killed: 'stall' | 'total-timeout' | null
  logPath: string
}

/** 起进程、收 exit/log。不解析业务错误（交 G12）。 */
export function spawnHyperframes(argv: string[], opts: DriverOptions): Promise<DriverResult> {
  mkdirSync(dirname(opts.logPath), { recursive: true })
  const startedAt = Date.now()
  const log = createWriteStream(opts.logPath)
  return new Promise((resolve) => {
    const child = spawn(opts.binPath, argv, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let killed: DriverResult['killed'] = null
    const stop = watchFrames(
      opts.framesDir,
      { stallGapMs: opts.stallGapMs, totalTimeoutMs: opts.totalTimeoutMs },
      (reason) => {
        killed = reason
        child.kill('SIGTERM')
        setTimeout(() => {
          if (!child.killed) child.kill('SIGKILL')
        }, 2000).unref()
      }
    )
    child.stdout?.pipe(log, { end: false })
    child.stderr?.pipe(log, { end: false })
    child.on('error', (err) => {
      stop()
      log.end('spawn error: ' + err.message + '\n')
      resolve({ exitCode: null, signal: null, durationMs: Date.now() - startedAt, killed, logPath: opts.logPath })
    })
    child.on('close', (code, signal) => {
      stop()
      log.end()
      resolve({
        exitCode: code,
        signal: signal as NodeJS.Signals | null,
        durationMs: Date.now() - startedAt,
        killed,
        logPath: opts.logPath
      })
    })
  })
}
