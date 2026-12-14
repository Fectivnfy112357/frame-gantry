import { statSync, readdirSync, writeFileSync, rmSync, openSync, readSync, closeSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TimingObserved } from '@framegantry/schema'
import { scanFrameFiles } from './capture.ts'

/**
 * 只有「路径不存在」这一类 fs 错误算预期状态：读不到就是这一拍没有进展。
 * 其它错误（EACCES/ENOSPC/EIO…）是环境故障，必须冒出来——把它当成「0 帧」会把
 * 「磁盘坏了」渲染成「渲染很慢」，最后只报一条 stall 超时，真正的故障被盖掉。
 */
export function isMissingPathError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** 文件系统 mtime 粒度实测：同一文件连续 stat 的最小非零差（纳秒）。 */
export function measureGranularityNs(dir: string): number {
  // 连写两次同一文件，比较 mtimeNs 的差：差为 0 说明该 fs 的时间戳粒度 >= 两次写入间隔，
  // 视为不可信（渲染进展 要求 < 1ms）。
  const p = join(dir, '.mtime-probe')
  try {
    let prev = 0n
    let min = 0n
    for (let i = 0; i < 8; i++) {
      writeFileSync(p, 'x'.repeat(i + 1))
      const t = statSync(p, { bigint: true }).mtimeNs
      if (prev !== 0n) {
        const d = t - prev
        if (d > 0n && (min === 0n || d < min)) min = d
      }
      prev = t
    }
    rmSync(p, { force: true })
    return min === 0n ? 1_000_000_000 : Number(min)
  } catch (err) {
    // 目录不存在/不是目录：粒度无从测量 → 返回「不可信」哨兵（不是 0，也不是通过）
    if (isMissingPathError(err)) return 1_000_000_000
    throw err
  }
}

/** L4 从帧文件 mtime 独立重算 timingObserved（不读 L5 自报的 timingReported）。 */
export function computeTimingObserved(dir: string, segmentStarts?: ReadonlySet<number>): TimingObserved {
  const files = scanFrameFiles(dir)
  const intervalsMs: number[] = []
  for (let i = 1; i < files.length; i++) {
    // 不同捕获进程之间可能相隔数小时，暂停时间不属于任一进程的帧间隔。
    if (segmentStarts?.has(i)) continue
    intervalsMs.push((files[i] as { mtimeMs: number }).mtimeMs - (files[i - 1] as { mtimeMs: number }).mtimeMs)
  }
  const maxGapMs = intervalsMs.length ? Math.max(...intervalsMs) : 0
  const totalMs = intervalsMs.reduce((sum, ms) => sum + ms, 0)
  const granularityNs = measureGranularityNs(dir)
  return { source: 'mtime', granularityNs, intervalsMs, maxGapMs, totalMs }
}

/** 读不到（目录被宿主换掉 / 尚未创建）一律按 0 帧：这是「这一拍没有进展」，不是错误。 */
function countFrames(framesDir: string): number {
  try {
    return readdirSync(framesDir).filter((f) => f.startsWith('frame_')).length
  } catch (err) {
    if (isMissingPathError(err)) return 0
    // 非「路径不存在」的读失败不得被当成 0 帧：抛出去，让这次渲染失败并带上原因，
    // 而不是等 45s stall 超时（那时日志里只剩「没有新帧」）。
    throw err
  }
}

/**
 * 项目锁与用户级渲染锁的通知频率不同。用户锁只在持有者变化时重发。
 * `[hyperframes] waiting for <command> (pid N, running Ns) to finish with this project; waiting up to Ns`。
 * 别的 `waiting for …`（browser initialization / fonts）不是锁等待，不能算进度。
 */
const LOCK_WAIT_RE = /^\s*\[hyperframes\] waiting for .* to finish with this project/
const SLOT_WAIT_RE =
  /^\s*Waiting for another render to finish \((?:pid \d+, project .+, running (?:\d+m )?\d+s|holder unknown)\)\. Renders run one at a time per user account;/

export function isWaitingLockLine(line: string): boolean {
  return LOCK_WAIT_RE.test(line) || SLOT_WAIT_RE.test(line)
}

/** 宿主锁等待提示的间隔（dist 的 NOTICE_EVERY_MS = 30s）；窗口取两倍提示间隔。 */
export const LOCK_NOTICE_INTERVAL_MS = 30_000

/**
 * 取同一批 trace 和 capture 事件的最高帧号。重复和乱序通知不能延长存活时间。
 * 任意文本里的数字不得当成进度（否则「打印了一个帧数」就等于「出了帧」）。
 */
function hostProgress(text: string) {
  let framesCompleted: number | null = null
  let signal: 'heartbeat' | 'capture-progress' = 'heartbeat'
  let lockWait = false
  let slotWait = false
  let started = false
  let malformedLine: number | undefined
  for (const [index, line] of text.split('\n').entries()) {
    slotWait ||= SLOT_WAIT_RE.test(line)
    lockWait ||= slotWait || LOCK_WAIT_RE.test(line)
    const event = /^(?:\[INFO\] )?(\[Render:trace\]|@hf-progress) (.+)$/.exec(line.trim())
    if (!event) continue
    let parsed
    try {
      parsed = JSON.parse(event[2]!)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      malformedLine ??= index + 1
      continue
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      malformedLine ??= index + 1
      continue
    }
    const capture = event[1] === '@hf-progress'
    if (!capture && parsed.phase === 'pipeline' && parsed.message === 'started') started = true
    const n = capture ? parsed.done : parsed.framesCompleted
    if (capture && (parsed.code !== 'capture' || !Number.isSafeInteger(parsed.total) || n > parsed.total)) continue
    if (Number.isSafeInteger(n) && n > (framesCompleted ?? -1)) {
      framesCompleted = n
      signal = capture ? 'capture-progress' : 'heartbeat'
    }
  }
  return { framesCompleted, lockWait, slotWait, signal, started, malformedLine }
}

export function readHeartbeat(text: string): { framesCompleted: number | null; lockWait: boolean } {
  const { framesCompleted, lockWait } = hostProgress(text)
  return { framesCompleted, lockWait }
}

export interface WatchPolicy {
  stallGapMs: number
  totalTimeoutMs: number
  pollMs?: number
  /** 宿主结构化 trace 日志（`[Render:trace]` 心跳与锁等待行的来源） */
  heartbeatLogPath?: string
  firstFrameBudget?: { frames: number; usableBytes: number }
}

export interface WatchSnapshot {
  state: 'running' | 'waiting-lock' | 'stopped'
  killed: 'stall' | 'total-timeout' | 'disk-budget' | null
  waitingLockMs: number
  malformedHeartbeat?: string
  framesSeen: number
  heartbeatFrames: number | null
  lastSignal: 'frames' | 'heartbeat' | 'capture-progress' | 'lock' | 'none'
}

export interface WatchHandle {
  stop(): void
  snapshot(): WatchSnapshot
}

/**
 * 帧目录、宿主 trace 心跳和 capture 进度任一前进就不判 stall。
 *
 * 为什么必须两条：宿主是缓冲落盘，帧目录会长时间不动而画面其实在出（这是「45s 误杀」的
 * 直接机制，不是「阈值调小了」）；反过来只看心跳也会漏掉「心跳通道死了但帧还在落」。
 *
 * 项目锁按周期提示，用户锁等待首条管线启动记录。等待仍计总预算，开始渲染后不再豁免。
 */
export function watchFrames(
  framesDir: string,
  policy: WatchPolicy,
  onKill: (reason: NonNullable<WatchSnapshot['killed']>) => void
): WatchHandle {
  const startedAt = Date.now()
  let lastProgressAt = Date.now()
  // 续渲目标可能仍有上一次的帧。不能把它们记为本轮进展或据此结束等锁。
  let baseline = countFrames(framesDir)
  let framesSeen = 0
  let heartbeatFrames: number | null = null
  let lastSignal: WatchSnapshot['lastSignal'] = 'none'
  let lastLockAt = 0
  let waitingLockStart: number | null = null
  let waitingLockEndedAt: number | null = null
  let state: WatchSnapshot['state'] = 'running'
  let killed: WatchSnapshot['killed'] = null
  let stopped = false
  let logOffset = 0
  let tail = ''
  let offsetLines = 0
  let malformedHeartbeat: string | undefined
  let waitingSlot = false
  let startedCapture = false
  const endWait = () => {
    if (!startedCapture && waitingLockStart !== null) {
      waitingLockEndedAt = Date.now()
      lastProgressAt = Date.now()
    }
    startedCapture = true
    waitingSlot = false
  }
  let logFd: number | null = null
  const lockGraceMs = LOCK_NOTICE_INTERVAL_MS * 2

  const pump = () => {
    if (!policy.heartbeatLogPath || !existsSync(policy.heartbeatLogPath)) return
    if (logFd === null) {
      try {
        logFd = openSync(policy.heartbeatLogPath, 'r')
      } catch (err) {
        if (isMissingPathError(err)) return
        throw err
      }
    }
    const size = statSync(policy.heartbeatLogPath).size
    if (size <= logOffset) return
    const buf = Buffer.alloc(size - logOffset)
    const read = readSync(logFd, buf, 0, buf.length, logOffset)
    logOffset += read
    const batch = tail + buf.subarray(0, read).toString('utf8')
    const end = batch.lastIndexOf('\n') + 1
    tail = batch.slice(end)
    const text = batch.slice(0, end)
    const hb = hostProgress(text)
    if (hb.malformedLine) malformedHeartbeat ??= policy.heartbeatLogPath + ':' + (offsetLines + hb.malformedLine)
    offsetLines += (text.match(/\n/g) ?? []).length
    if (!startedCapture && hb.lockWait) {
      waitingSlot ||= hb.slotWait
      lastLockAt = Date.now()
      lastProgressAt = Date.now()
      lastSignal = 'lock'
      waitingLockStart ??= Date.now()
    }
    if (hb.started || (hb.framesCompleted ?? 0) > 0 || /^\[INFO\] \[Render\] Pipeline started /m.test(text)) endWait()
    if (hb.framesCompleted !== null) {
      if (hb.framesCompleted === 0) heartbeatFrames ??= 0
      else if (heartbeatFrames === null || hb.framesCompleted > heartbeatFrames) {
        heartbeatFrames = hb.framesCompleted
        lastProgressAt = Date.now()
        lastSignal = hb.signal
      }
    }
  }

  let budget = policy.firstFrameBudget
  const timer = setInterval(() => {
    if (stopped || killed) return
    // 帧目录不是稳定存在的：hyperframes 收尾写 PNG 序列时会把 --out 目录**换掉**
    // （实测 2026-12-08：10µs 级采样，4 次 24 帧渲染里 2 次观测到 frames 瞬时消失又出现，窗口 < 1ms）。
    // 定时器里 readdirSync 抛未捕获 ENOENT 会直接打死渲染进程，变成一次假红（4 路并发下约每 3 轮命中 1 次）。
    // 所以护住这次 syscall：读不到就按「这一拍 0 帧」处理 —— 与目录不存在时完全同语义，
    // stall/超时仍由 lastProgressAt 判定，G12/G14/渲染进展 的判据一个都没动。
    const count = countFrames(framesDir)
    if (count && budget) {
      try {
        const first = statSync(join(framesDir, 'frame_000001.png'))
        // 写入中的大小是下界，已超限即可停止。复用目录时不计入上次产物。
        if (first.ctimeMs >= startedAt && first.size * budget.frames > budget.usableBytes) {
          killed = 'disk-budget'
          onKill(killed)
          return
        }
        if (first.ctimeMs >= startedAt && count > 1) budget = undefined
      } catch (err) {
        if (!isMissingPathError(err)) throw err
      }
    }
    baseline = Math.min(baseline, count)
    if (count > baseline && count > framesSeen) {
      endWait()
      framesSeen = count
      lastProgressAt = Date.now()
      lastSignal = 'frames'
    }
    pump()
    const now = Date.now()
    const waitingLock = !startedCapture && (waitingSlot || (lastLockAt > 0 && now - lastLockAt <= lockGraceMs))
    state = waitingLock ? 'waiting-lock' : 'running'
    if (!waitingLock && now - lastProgressAt >= policy.stallGapMs) {
      stopped = true
      killed = 'stall'
      onKill('stall')
      return
    }
    if (now - startedAt >= policy.totalTimeoutMs) {
      stopped = true
      killed = 'total-timeout'
      onKill('total-timeout')
    }
  }, policy.pollMs ?? 100)

  return {
    stop() {
      stopped = true
      state = 'stopped'
      clearInterval(timer)
      if (logFd !== null) {
        try {
          closeSync(logFd)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EBADF')
            process.emitWarning(String(policy.heartbeatLogPath) + ': ' + String(err), { code: 'FG_WATCH_CLOSE' })
        }
        logFd = null
      }
    },
    snapshot(): WatchSnapshot {
      const lockEnd = waitingLockEndedAt ?? Date.now()
      return {
        state,
        killed,
        waitingLockMs: waitingLockStart === null ? 0 : Math.max(0, lockEnd - waitingLockStart),
        ...(malformedHeartbeat ? { malformedHeartbeat } : {}),
        framesSeen,
        heartbeatFrames,
        lastSignal
      }
    }
  }
}
