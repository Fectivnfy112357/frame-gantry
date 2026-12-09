import { fileURLToPath } from 'node:url'
import { mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import type { SpawnSyncOptions, SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from 'node:child_process'

/**
 * 跨进程渲染并发控制（P2-B 建锁 → R1 换成有界池）。
 *
 * 为什么不能删锁（诊断实测，未变）：`node --test` 默认按文件并发；9 个含真渲染的文件
 * 同时 spawn hyperframes + Chrome 时，单次渲染约占 2.8 核，9 路 ≈ 25 核 > 20 vCPU，
 * 会出现真渲染用例失败（G19 的 P 段被前置 block 整体跳过、G3 的 guard 无输出）。
 * 无界并行才是「更慢且偶发红」的区间，所以锁保留。
 *
 * R1 改的是粒度：0/1 硬互斥 → 固定 4 槽位的有界池。
 *   - 上限固定 4，不跟 CPU 数走（实测 4 路 1.89×、2 路 1.47×，再多就过载）。
 *   - 只断言像素与裁决的契约矩阵走 `pooledSpawnSync`（phaseC/phaseD 等）。
 *   - 用例数量多的矩阵（P5b：84 次渲染）走 `pooledSpawn`：把它包进开并发的父用例后，
 *     等待槽位必须是异步的——同步 `Atomics.wait` 会卡住事件循环，让「同时在等」的渲染互相饿死。
 *   - 时序类门（G19 切点、G3b 守卫、带 stall/duration 预算的自测矩阵）走
 *     `lockedSpawnSync`：先立独占标记挡住新申请，再取满全部 4 个槽位 —— 等价于
 *     原来的「独占」语义，既等在跑的渲染收尾，也不再让新渲染插进来。
 *   - 每个渲染仍独占自己的 `--out`（用例侧已按用例分目录）。
 *
 * 目录协议（`out/.render-pool`，跨进程唯一事实来源）：
 *   slot-0..slot-3 → 4 个槽位；`.exclusive` → 独占申请标记。
 * 池申请者每次轮询都先看标记；独占申请者立完标记再等槽位全空。这样独占申请者
 * 不会被源源不断的新申请饿死（没有标记时就是先到先得）。
 */
const root = fileURLToPath(new URL('../../', import.meta.url))
const poolDir = join(root, 'out', '.render-pool')
const SLOTS = 4
const STALE_MS = 20 * 60 * 1000
const WAIT_MS = 20 * 60 * 1000
const POLL_MS = 25

const slotPath = (i: number) => join(poolDir, 'slot-' + i)
const exclusivePath = () => join(poolDir, '.exclusive')

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function existsQuiet(path: string): boolean {
  try {
    statSync(path)
    return true
  } catch {
    return false
  }
}

/** 只判另一个进程是否还活着在占；陈旧的（崩溃残留）顺手清掉。 */
function alive(path: string): boolean {
  if (!existsQuiet(path)) return false
  try {
    if (statSync(path).mtimeMs < Date.now() - STALE_MS) {
      rmSync(path, { recursive: true, force: true })
      return false
    }
  } catch {
    return false // 刚被释放，下一轮再抢
  }
  return true
}

function tryTakeSlot(i: number): boolean {
  try {
    mkdirSync(slotPath(i), { recursive: false })
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    if (alive(slotPath(i))) return false
    try {
      mkdirSync(slotPath(i), { recursive: false })
      return true
    } catch {
      return false // 别人抢先，下一轮再试
    }
  }
}

function dropSlots(held: readonly number[]): void {
  for (const i of held) rmSync(slotPath(i), { recursive: true, force: true })
}

/** 池申请者：独占标记在时不抢槽位。 */
function takeOne(deadline: number): number {
  for (;;) {
    if (!alive(exclusivePath())) {
      for (let i = 0; i < SLOTS; i++) if (tryTakeSlot(i)) return i
    }
    if (Date.now() > deadline) throw new Error('E_RENDER_POOL_TIMEOUT: no render slot for too long')
    sleepSync(POLL_MS)
  }
}

/** 独占申请者：取满全部槽位，慢但守序（不会和各持一个槽位的池申请者死锁）。 */
function takeAll(deadline: number): number[] {
  const held: number[] = []
  try {
    for (let i = 0; i < SLOTS; i++) {
      for (;;) {
        if (tryTakeSlot(i)) {
          held.push(i)
          break
        }
        if (Date.now() > deadline) throw new Error('E_RENDER_POOL_TIMEOUT: exclusive render wait too long')
        sleepSync(POLL_MS)
      }
    }
  } catch (err) {
    dropSlots(held)
    throw err
  }
  return held
}

function claimExclusive(deadline: number): void {
  for (;;) {
    try {
      mkdirSync(exclusivePath(), { recursive: false })
      return
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      if (!alive(exclusivePath())) continue
      if (Date.now() > deadline)
        throw new Error('E_RENDER_POOL_TIMEOUT: exclusive marker held for too long', { cause: err })
      sleepSync(POLL_MS)
    }
  }
}

mkdirSync(poolDir, { recursive: true })

/** 有界池里的一个槽位：只断言像素与裁决的用例用它。 */
export function withRenderSlot<T>(fn: () => T): T {
  const i = takeOne(Date.now() + WAIT_MS)
  try {
    return fn()
  } finally {
    dropSlots([i])
  }
}

/** 异步版取槽：等槽位时让出事件循环（父用例开并发时，多个子用例同时在等）。 */
function takeOneAsync(deadline: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (!alive(exclusivePath())) {
        for (let i = 0; i < SLOTS; i++)
          if (tryTakeSlot(i)) {
            resolve(i)
            return
          }
      }
      if (Date.now() > deadline) {
        reject(new Error('E_RENDER_POOL_TIMEOUT: no render slot for too long'))
        return
      }
      setTimeout(tick, POLL_MS)
    }
    tick()
  })
}

/** spawn 的 promise 版：返回与 spawnSync 同形的结果（stdout/stderr 是字符串），供断言原样读。 */
function spawnAsync(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions
): Promise<SpawnSyncReturns<string>> {
  return new Promise((resolve) => {
    const child = spawn(command, args as string[], {
      cwd: options.cwd as string | undefined,
      env: options.env as NodeJS.ProcessEnv | undefined
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = options.timeout
      ? setTimeout(() => {
          timedOut = true
          child.kill('SIGKILL')
        }, options.timeout)
      : null
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => (stdout += d))
    child.stderr?.on('data', (d: string) => (stderr += d))
    let error: Error | undefined
    child.on('error', (e) => {
      error = e
    })
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer)
      const failed: Error | undefined =
        error ?? (timedOut ? new Error('ETIMEDOUT: killed after ' + String(options.timeout) + 'ms') : undefined)
      resolve({
        pid: child.pid ?? 0,
        output: [stdout, stderr],
        stdout,
        stderr,
        status: code,
        signal,
        ...(failed ? { error: failed } : {})
      } as SpawnSyncReturns<string>)
    })
  })
}

/**
 * 异步有界池 spawn：契约矩阵在「父用例开并发」时用它，避免同步等槽卡住事件循环。
 * 语义与 `pooledSpawnSync` 相同：拿一个槽位 → 跑完 → 释放；上限固定 4。
 */
export async function pooledSpawn(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions
): Promise<SpawnSyncReturns<string>> {
  const slot = await takeOneAsync(Date.now() + WAIT_MS)
  try {
    return await spawnAsync(command, args, options)
  } finally {
    dropSlots([slot])
  }
}

/** 独占（时序类门）：挡住新申请 + 取满全部槽位。 */
export function withRenderLock<T>(fn: () => T): T {
  const deadline = Date.now() + WAIT_MS
  claimExclusive(deadline)
  let held: number[] = []
  try {
    held = takeAll(deadline)
    return fn()
  } finally {
    if (held.length > 0) dropSlots(held)
    rmSync(exclusivePath(), { recursive: true, force: true })
  }
}

/** 有界池版 spawnSync：契约矩阵用（只断言像素与裁决，不依赖时序）。 */
export function pooledSpawnSync(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding
): SpawnSyncReturns<string>
export function pooledSpawnSync(
  command: string,
  args: readonly string[],
  options?: SpawnSyncOptions
): SpawnSyncReturns<string | Buffer>
export function pooledSpawnSync(
  command: string,
  args: readonly string[],
  options?: SpawnSyncOptions
): SpawnSyncReturns<string | Buffer> {
  return withRenderSlot(() => spawnSync(command, args as string[], options as SpawnSyncOptions)) as SpawnSyncReturns<
    string | Buffer
  >
}

/** 独占版 spawnSync：时序类门（G19 切点、G3b 守卫、duration/stall 预算）必须用它。 */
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
