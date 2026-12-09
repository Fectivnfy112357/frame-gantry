import { statSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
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
  // 视为不可信（G15 要求 < 1ms）。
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

export interface WatchPolicy {
  stallGapMs: number
  totalTimeoutMs: number
  pollMs?: number
}

/**
 * 超时与 stall：真正的 kill 在这里发生。G15 只判结果。
 * 判据依据是帧目录的**新增帧**（mtime），不是宿主自报的心跳。
 */
export function watchFrames(
  framesDir: string,
  policy: WatchPolicy,
  onKill: (reason: 'stall' | 'total-timeout') => void
): () => void {
  const startedAt = Date.now()
  let lastCount = -1
  let lastProgressAt = Date.now()
  let stopped = false
  const timer = setInterval(() => {
    if (stopped) return
    // 帧目录不是稳定存在的：hyperframes 收尾写 PNG 序列时会把 --out 目录**换掉**
    // （实测 2026-12-08：10µs 级采样，4 次 24 帧渲染里 2 次观测到 frames 瞬时消失又出现，窗口 < 1ms）。
    // 定时器里 readdirSync 抛未捕获 ENOENT 会直接打死渲染进程，变成一次假红（4 路并发下约每 3 轮命中 1 次）。
    // 所以护住这次 syscall：读不到就按「这一拍 0 帧」处理 —— 与目录不存在时完全同语义，
    // stall/超时仍由 lastProgressAt 判定，G12/G14/G15 的判据一个都没动。
    const count = countFrames(framesDir)
    if (count !== lastCount) {
      lastCount = count
      lastProgressAt = Date.now()
    }
    if (Date.now() - lastProgressAt >= policy.stallGapMs) {
      stopped = true
      onKill('stall')
      return
    }
    if (Date.now() - startedAt >= policy.totalTimeoutMs) {
      stopped = true
      onKill('total-timeout')
    }
  }, policy.pollMs ?? 100)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}
