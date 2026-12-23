import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync, openSync, closeSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname } from 'node:path'
import { watchFrames } from './watchdog.ts'
import type { WatchSnapshot, WatchPolicy } from './watchdog.ts'

export interface DriverOptions {
  binPath: string
  browserPath?: string
  cwd: string
  logPath: string
  records?: { path: string; budget?: number }
  usableRecordBytes?: number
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
  const records = opts.records
  const fd = records && openSync(records.path, 'wx')
  const log = createWriteStream(opts.logPath)
  return new Promise((resolve, reject) => {
    // 预检和实际 producer 共用一个已选定路径，不让次优先级的环境变量覆盖它。
    const env: NodeJS.ProcessEnv = { ...process.env, HF_STATIC_DEDUP: '0' }
    if (opts.browserPath) {
      env.HYPERFRAMES_BROWSER_PATH = opts.browserPath
      delete env.PRODUCER_HEADLESS_SHELL_PATH
      delete env.PUPPETEER_EXECUTABLE_PATH
    }
    const moduleEntry = opts.binPath.endsWith('.mjs')
    const child = spawn(moduleEntry ? process.execPath : opts.binPath, moduleEntry ? [opts.binPath, ...argv] : argv, {
      cwd: opts.cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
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
    let failure: unknown
    if (fd === undefined) {
      child.stdout.pipe(log, { end: false })
      child.stderr.pipe(log, { end: false })
    } else {
      // 每个流独立拼行；大块记录同步写入专用文件，反压传回 producer，禁止堆积到整片日志。
      let bytes = 0
      for (const input of [child.stdout, child.stderr]) {
        createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
          if (failure) return
          if (!line.startsWith('[Browser] __renderSdk:commit ')) {
            log.write(line + '\n')
            return
          }
          try {
            bytes += Buffer.byteLength(line) + 1
            if (!Number.isSafeInteger(bytes) || bytes > (records?.budget ?? Infinity))
              throw new Error('E_CAPTURE_RECORD_BUDGET')
            if (bytes > (opts.usableRecordBytes ?? Infinity))
              throw Error('E_DISK: capture records and decoded copy exceed available budget')
            writeFileSync(fd, line + '\n')
          } catch (error) {
            failure = error
            child.kill('SIGKILL')
          }
        })
      }
    }
    log.on('error', (err) => {
      watch.stop()
      child.kill('SIGKILL')
      failure ??= err
    })
    let spawnError: Error | undefined
    child.on('error', (err) => {
      spawnError = err
      log.write('spawn error: ' + err.message + '\n')
    })
    child.on('close', (code, signal) => {
      if (fd !== undefined) {
        try {
          closeSync(fd)
        } catch (err) {
          failure ??= err
        }
      }
      watch.stop()
      if (failure) {
        log.end()
        reject(failure)
        return
      }
      const snap = watch.snapshot()
      log.end(() =>
        failure
          ? reject(failure)
          : resolve({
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
