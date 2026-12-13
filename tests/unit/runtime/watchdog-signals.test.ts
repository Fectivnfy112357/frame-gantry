import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { watchFrames, isWaitingLockLine, readHeartbeat } from '@framegantry/runtime/watchdog'

const root = fileURLToPath(new URL('../../../', import.meta.url))

function tmpDir(name: string): string {
  const dir = join(root, 'out/tests/watchdog-signals', name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  return dir
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 宿主进展正例：宿主是缓冲落盘（帧目录不动），但 trace 心跳在走。
 * 只喂「每 40ms 一条 [Render:trace] framesCompleted 递增」，帧目录永远空。
 * 判据：**不得判 stall**；这不是放宽阈值，而是把进度信号改成双通道。
 */
test('GN-WD-01 假心跳（只出 trace 不出帧）不误杀', async () => {
  const dir = tmpDir('heartbeat')
  const frames = join(dir, 'frames')
  mkdirSync(frames, { recursive: true })
  const log = join(dir, 'hyperframes.log')
  writeFileSync(log, '')
  let n = 0
  const timer = setInterval(() => {
    n += 1
    appendFileSync(log, '[INFO] [Render:trace] ' + JSON.stringify({ status: 'render', framesCompleted: n }) + '\n')
  }, 40)
  let killed: string | null = null
  const handle = watchFrames(
    frames,
    { stallGapMs: 150, totalTimeoutMs: 5000, pollMs: 10, heartbeatLogPath: log },
    (r) => {
      killed = r
    }
  )
  await sleep(600)
  const snap = handle.snapshot()
  handle.stop()
  clearInterval(timer)
  assert.equal(killed, null, 'heartbeat must count as progress')
  assert.ok(snap.heartbeatFrames !== null && snap.heartbeatFrames > 3, JSON.stringify(snap))
  assert.equal(snap.state, 'running')
})

/**
 * 渲染停滞反例（成对存在，防止「双信号」把判据放宽成「永远不 kill」）：
 * 日志存在但既没有 trace 也没有帧 → 仍判 stall。
 */
test('GN-WD-02 真静默（日志在但无心跳无帧）仍判 stall', async () => {
  const dir = tmpDir('silent')
  const frames = join(dir, 'frames')
  mkdirSync(frames, { recursive: true })
  const log = join(dir, 'hyperframes.log')
  writeFileSync(log, '[INFO] starting\n')
  let killed: string | null = null
  const handle = watchFrames(
    frames,
    { stallGapMs: 120, totalTimeoutMs: 5000, pollMs: 10, heartbeatLogPath: log },
    (r) => {
      killed = r
    }
  )
  await sleep(400)
  handle.stop()
  assert.equal(killed, 'stall')
})

/**
 * 等锁不是 stall。宿主在等项目锁时会周期性打印
 * `[hyperframes] waiting for <cmd> (pid …) to finish with this project; …`。
 * 判据：只要还没出帧、且锁等待信号在走 → 不 kill，并记 waiting-lock 状态与等待时长。
 */
test('GN-WD-03 等锁（锁等待行在走、无帧）不判 stall', async () => {
  const dir = tmpDir('lock')
  const frames = join(dir, 'frames')
  mkdirSync(frames, { recursive: true })
  const log = join(dir, 'hyperframes.log')
  writeFileSync(log, '')
  const line =
    '[hyperframes] waiting for render (pid 4242, running 3s) to finish with this project; waiting up to 900s\n'
  const timer = setInterval(() => appendFileSync(log, line), 40)
  let killed: string | null = null
  const handle = watchFrames(
    frames,
    { stallGapMs: 120, totalTimeoutMs: 5000, pollMs: 10, heartbeatLogPath: log },
    (r) => {
      killed = r
    }
  )
  await sleep(500)
  const snap = handle.snapshot()
  handle.stop()
  clearInterval(timer)
  assert.equal(killed, null)
  assert.equal(snap.state, 'waiting-lock')
  assert.ok(snap.waitingLockMs >= 200, String(snap.waitingLockMs))
})

/**
 * B6 的反例（成对）：拿到锁之后真静默（已有帧，随后日志与帧目录都不动）→ 仍判 stall。
 * 防止「等锁豁免」被写成「一律不判 stall」。
 */
test('GN-WD-04 出过帧后再静默仍判 stall（等锁豁免不得扩成全体豁免）', async () => {
  const dir = tmpDir('after-lock')
  const frames = join(dir, 'frames')
  mkdirSync(frames, { recursive: true })
  const log = join(dir, 'hyperframes.log')
  writeFileSync(log, '[INFO] [Render:trace] {"status":"render","framesCompleted":2}\n')
  writeFileSync(join(frames, 'frame_000001.png'), 'x')
  let killed: string | null = null
  const handle = watchFrames(
    frames,
    { stallGapMs: 120, totalTimeoutMs: 5000, pollMs: 10, heartbeatLogPath: log },
    (r) => {
      killed = r
    }
  )
  await sleep(400)
  handle.stop()
  assert.equal(killed, 'stall')
})

const slotNotice =
  '  Waiting for another render to finish (pid 42, project /work/影片, running 10s). Renders run one at a time per user account; pass --no-wait to stop instead.\n'

test('账号锁只报告一次也能排队，收到流水线开始记录后恢复静默超时', async () => {
  const dir = tmpDir('queued-render')
  const log = join(dir, 'hyperframes.log')
  writeFileSync(log, slotNotice.slice(0, 30))
  const kills: string[] = []
  const handle = watchFrames(
    dir,
    { stallGapMs: 150, totalTimeoutMs: 3000, pollMs: 10, heartbeatLogPath: log },
    (reason) => kills.push(reason)
  )
  try {
    await sleep(40)
    appendFileSync(log, slotNotice.slice(30))
    await sleep(230)
    assert.equal(handle.snapshot().state, 'waiting-lock')
    assert.deepEqual(kills, [])
    appendFileSync(log, '[INFO] [Render:trace] {"phase":"pipeline","status":"checkpoint","message":"started"}\n')
    await sleep(65)
    assert.equal(handle.snapshot().state, 'running')
    const wait = handle.snapshot().waitingLockMs
    assert.ok(wait > 0)
    appendFileSync(log, slotNotice)
    await sleep(230)
    assert.deepEqual(kills, ['stall'])
    assert.equal(handle.snapshot().waitingLockMs, wait)
  } finally {
    handle.stop()
  }
})

test('账号锁等待仍受任务总时限约束', async () => {
  const dir = tmpDir('queue-timeout')
  const log = join(dir, 'hyperframes.log')
  writeFileSync(log, slotNotice)
  const kills: string[] = []
  const handle = watchFrames(
    dir,
    { stallGapMs: 80, totalTimeoutMs: 200, pollMs: 10, heartbeatLogPath: log },
    (reason) => kills.push(reason)
  )
  await sleep(350)
  handle.stop()
  assert.deepEqual(kills, ['total-timeout'])
})

test('UT-WD-06 锁等待行只认宿主项目和账号提示，别的 waiting for 不算等锁', () => {
  assert.equal(isWaitingLockLine(slotNotice), true)
  assert.equal(isWaitingLockLine('[Browser:LOG] ' + slotNotice), false)
  assert.equal(
    isWaitingLockLine(
      '[hyperframes] waiting for render (pid 1, running 2s) to finish with this project; waiting up to 900s'
    ),
    true
  )
  assert.equal(isWaitingLockLine('[hyperframes] waiting for browser initialization... (3s elapsed)'), false)
  assert.equal(isWaitingLockLine('[hyperframes] waiting for fonts'), false)
})

test('UT-WD-07 心跳解析只认结构化的 framesCompleted（不得从任意文本猜进度）', () => {
  assert.deepEqual(readHeartbeat('[INFO] [Render:trace] {"status":"render","framesCompleted":12}'), {
    framesCompleted: 12,
    lockWait: false
  })
  assert.deepEqual(readHeartbeat('[INFO] [Render:trace] {"status":"render"}'), {
    framesCompleted: null,
    lockWait: false
  })
  assert.deepEqual(readHeartbeat('[INFO] rendered 12 frames'), { framesCompleted: null, lockWait: false })
})
