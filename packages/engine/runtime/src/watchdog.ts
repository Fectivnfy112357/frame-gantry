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
export function computeTimingObserved(dir: string): TimingObserved {
  const files = scanFrameFiles(dir)
  const intervalsMs: number[] = []
  for (let i = 1; i < files.length; i++) {
    intervalsMs.push((files[i] as { mtimeMs: number }).mtimeMs - (files[i - 1] as { mtimeMs: number }).mtimeMs)
  }
  const maxGapMs = intervalsMs.length ? Math.max(...intervalsMs) : 0
  const totalMs =
    files.length >= 2
      ? (files[files.length - 1] as { mtimeMs: number }).mtimeMs - (files[0] as { mtimeMs: number }).mtimeMs
      : 0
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
 * 宿主有两种等待协议。项目锁定期提示，账号渲染槽只在持有者改变时提示。
 * 别的 `waiting for …`（browser initialization / fonts）不是锁等待，不能算进度。
 */
const LOCK_WAIT_RE = /\[hyperframes\] waiting for .* to finish with this project/
const SLOT_WAIT_RE =
  /^\s*Waiting for another render to finish \((?:pid \d+, project .+, running (?:\d+m )?\d+s|holder unknown)\)\. Renders run one at a time per user account;/

export function isWaitingLockLine(line: string): boolean {
  return LOCK_WAIT_RE.test(line) || SLOT_WAIT_RE.test(line)
}

/** 宿主锁等待提示的间隔（dist 的 NOTICE_EVERY_MS = 30s）；窗口取两倍提示间隔。 */
export const LOCK_NOTICE_INTERVAL_MS = 30_000

/**
 * 从一段日志里读结构化进度：只认 `[Render:trace] {…framesCompleted}`。
 * 任意文本里的数字不得当成进度（否则「打印了一个帧数」就等于「出了帧」）。
 */
export function readHeartbeat(text: string): { framesCompleted: number | null; lockWait: boolean } {
  const { framesCompleted, lockWait } = readProgress(text)
  return { framesCompleted, lockWait }
}

function readProgress(text: string) {
  let framesCompleted: number | null = null
  let started = false
  let at = text.indexOf('[Render:trace] ')
  while (at >= 0) {
    const rest = text.slice(at + '[Render:trace] '.length)
    const end = rest.indexOf('\n')
    const json = (end >= 0 ? rest.slice(0, end) : rest).trim()
    try {
      const parsed = JSON.parse(json) as { framesCompleted?: unknown; phase?: unknown; message?: unknown }
      if (parsed.phase === 'pipeline' && parsed.message === 'started') started = true
      if (typeof parsed.framesCompleted === 'number') framesCompleted = parsed.framesCompleted
    } catch {
      // 截断行：当作缺失，不猜
    }
    at = text.indexOf('[Render:trace] ', at + 1)
  }
  const lines = text.split('\n')
  const slotWait = lines.some((line) => SLOT_WAIT_RE.test(line))
  return { framesCompleted, started, slotWait, lockWait: slotWait || lines.some((line) => LOCK_WAIT_RE.test(line)) }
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
  framesSeen: number
  heartbeatFrames: number | null
  lastSignal: 'frames' | 'heartbeat' | 'lock' | 'none'
}

export interface WatchHandle {
  stop(): void
  snapshot(): WatchSnapshot
}

/**
 * 双信号看门狗：**帧目录**与**宿主结构化 trace 心跳**任一有进展就不判 stall。
 *
 * 为什么必须两条：宿主是缓冲落盘，帧目录会长时间不动而画面其实在出（这是「45s 误杀」的
 * 直接机制，不是「阈值调小了」）；反过来只看心跳也会漏掉「心跳通道死了但帧还在落」。
 *
 * waiting-lock 只计总时限。首条流水线启动记录、出帧心跳或落盘结束等待，之后不再豁免。
 */
export function watchFrames(
  framesDir: string,
  policy: WatchPolicy,
  onKill: (reason: NonNullable<WatchSnapshot['killed']>) => void
): WatchHandle {
  const startedAt = Date.now()
  let lastProgressAt = Date.now()
  let framesSeen = 0
  let heartbeatFrames: number | null = null
  let lastSignal: WatchSnapshot['lastSignal'] = 'none'
  let lastLockAt = 0
  let queuedForSlot = false
  let partialLine = ''
  let waitingLockStart: number | null = null
  let waitingLockEndedAt: number | null = null
  let state: WatchSnapshot['state'] = 'running'
  let killed: WatchSnapshot['killed'] = null
  let stopped = false
  let logOffset = 0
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
    // 账号锁的唯一一行可能跨两次轮询，保留尚未结束的行。
    const chunk = partialLine + buf.subarray(0, read).toString('utf8')
    const boundary = chunk.lastIndexOf('\n') + 1
    partialLine = chunk.slice(boundary)
    const text = chunk.slice(0, boundary)
    const hb = readProgress(text)
    if (hb.lockWait && waitingLockEndedAt === null) {
      lastLockAt = Date.now()
      lastProgressAt = lastLockAt
      lastSignal = 'lock'
      waitingLockStart ??= lastLockAt
      if (hb.slotWait) queuedForSlot = true
    }
    if (waitingLockEndedAt === null && (hb.framesCompleted !== null || hb.started)) {
      waitingLockEndedAt = Date.now()
      if (waitingLockStart !== null) lastProgressAt = waitingLockEndedAt
    }
    if (hb.framesCompleted !== null) {
      if (heartbeatFrames === null || hb.framesCompleted > heartbeatFrames) {
        heartbeatFrames = hb.framesCompleted
        lastProgressAt = Date.now()
        lastSignal = 'heartbeat'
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
    if (count !== framesSeen) {
      framesSeen = count
      lastProgressAt = Date.now()
      lastSignal = 'frames'
      if (waitingLockEndedAt === null) waitingLockEndedAt = Date.now()
    }
    pump()
    const now = Date.now()
    const waitingLock =
      waitingLockEndedAt === null && (queuedForSlot || (lastLockAt > 0 && now - lastLockAt <= lockGraceMs))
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
        } catch {
          /* 已关闭 */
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
        framesSeen,
        heartbeatFrames,
        lastSignal
      }
    }
  }
}
