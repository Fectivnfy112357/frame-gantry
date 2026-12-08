import { mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import type { SpawnSyncOptions, SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from 'node:child_process'

/**
 * 跨进程渲染互斥锁（P2-B）。
 *
 * 背景：`node --test` 默认按文件并发；多个用例文件同时 spawn hyperframes + Chrome 时，
 * 全量跑出现约 1/5 概率的真渲染用例失败（G19 的 P 段被前置 block 整体跳过、G3 的 guard 无输出）。
 * 门禁判据本身没问题，问题是资源争用 + 固定 out 目录：单个用例跑 3/3 通过、并发全量偶发失败。
 *
 * 代价：真渲染用例之间串行。实测全量 `test:gates` 墙钟 203–250s（111 例；串行前约 150s）。
 * 注：契约覆盖扩到 7 组件 × 2 主题 × 2 题材后用例数由 107 升到 111，墙钟随之上升。
 * 非渲染用例（纯函数、契约、schema）仍按文件并发，不受影响。
 */
const root = new URL('../../', import.meta.url).pathname
const lockDir = join(root, 'out', '.render-lock')
const STALE_MS = 20 * 60 * 1000
const WAIT_MS = 20 * 60 * 1000

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function acquire(): void {
  mkdirSync(join(root, 'out'), { recursive: true })
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    try {
      mkdirSync(lockDir, { recursive: false })
      return
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      try {
        if (statSync(lockDir).mtimeMs < Date.now() - STALE_MS) {
          rmSync(lockDir, { recursive: true, force: true })
          continue
        }
      } catch {
        /* 锁刚被释放 */
      }
      if (Date.now() > deadline) throw new Error('E_RENDER_LOCK_TIMEOUT: render lock held for too long', { cause: err })
      sleepSync(200)
    }
  }
}

export function withRenderLock<T>(fn: () => T): T {
  acquire()
  try {
    return fn()
  } finally {
    rmSync(lockDir, { recursive: true, force: true })
  }
}

/** 所有真渲染的 CLI 调用都走这里（等价 spawnSync，只是全局串行）。 */
export function lockedSpawnSync(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding
): SpawnSyncReturns<string>
export function lockedSpawnSync(
  command: string,
  args: readonly string[],
  options?: SpawnSyncOptions
): SpawnSyncReturns<string | Buffer>
export function lockedSpawnSync(
  command: string,
  args: readonly string[],
  options?: SpawnSyncOptions
): SpawnSyncReturns<string | Buffer> {
  return withRenderLock(() => spawnSync(command, args as string[], options as SpawnSyncOptions)) as SpawnSyncReturns<
    string | Buffer
  >
}
