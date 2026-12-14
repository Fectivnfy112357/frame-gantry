import assert from 'node:assert/strict'
import test from 'node:test'
import { join, resolve } from 'node:path'
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import {
  collectRenderEnv,
  detectChromeVersion,
  resolveBrowserExecutable,
  spawnHyperframes,
  parseRenderMetaText,
  parseRenderCounts,
  probeFonts,
  watchFrames
} from '@framegantry/runtime'
import { logRecords } from '../../../packages/engine/runtime/src/log-records.ts'

const dir = resolve('out/unit/log-evidence')
mkdirSync(dir, { recursive: true })
test('截断的 trace 和 render-count 保留有效记录，警告集中定位首个损坏行', (t) => {
  const warnings = t.mock.method(process, 'emitWarning', () => {})
  const trace = '[INFO] [Render:trace] '
  const counts = '[Browser] __renderSdk:render-count '
  const log = [
    'header',
    trace + 'null',
    trace + '{"status":"checkpoint","framesCompleted":0}',
    counts + '{"instance":"a","draws":1,"renders":0,"frame":0}',
    counts + 'null',
    trace + '{'
  ].join('\n')
  assert.equal(parseRenderMetaText(log, 'demo.log')[0]?.framesCompleted, 0)
  assert.equal(parseRenderCounts(log, 'demo.log')?.a?.mismatchFrame, 0)
  assert.equal(warnings.mock.callCount(), 2)
  assert.match(String(warnings.mock.calls[0]?.arguments[0]), /demo.log:2 .*invalid records=2/)
  assert.match(String(warnings.mock.calls[1]?.arguments[0]), /demo.log:5 .*invalid records=1/)
  assert.throws(
    () =>
      logRecords('item {}', 'item ', 'test', () => {
        throw new SyntaxError('consumer bug')
      }),
    /consumer bug/
  )
})

test('日志半行等待补齐，零进展及损坏事件均不续期，重复关闭幂等', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 })
  const log = join(dir, 'stall.log')
  writeFileSync(log, 'header\n[INFO] [Render:trace] {"framesCompleted":')
  const handle = watchFrames(
    dir,
    { stallGapMs: 500, totalTimeoutMs: 5000, pollMs: 100, heartbeatLogPath: log },
    () => {}
  )
  t.after(() => handle.stop())
  t.mock.timers.tick(300)
  assert.equal(handle.snapshot().malformedHeartbeat, undefined)
  appendFileSync(log, '0}\n@hf-progress null\n')
  t.mock.timers.tick(200)
  assert.equal(handle.snapshot().malformedHeartbeat, log + ':3')
  assert.equal(handle.snapshot().heartbeatFrames, 0)
  assert.equal(handle.snapshot().killed, 'stall')
  handle.stop()
})

test('指定浏览器缺失不探测其他程序，启动行缺失不冒充已启动', () => {
  const path = join(dir, 'missing-browser')
  const selected = resolveBrowserExecutable({ PRODUCER_HEADLESS_SHELL_PATH: path, PUPPETEER_EXECUTABLE_PATH: 'other' })
  assert.equal(selected.path, path)
  assert.throws(() => detectChromeVersion(path), { code: 'ENOENT', path })
  const env = collectRenderEnv({
    argv: ['--browser-gpu', '--experimental-fast-capture=false'],
    browserPathVar: selected.varName,
    browserPath: path,
    workers: 1,
    hostFramesVersion: 'test'
  })
  assert.equal(env.chromeVersion, 'unknown')
  assert.equal(env.browserPath, 'unknown')
})

test('子进程只接收选定的浏览器路径，父进程环境不变', async () => {
  const logPath = join(dir, 'browser.log')
  const before = process.env.HYPERFRAMES_BROWSER_PATH
  const result = await spawnHyperframes(
    [
      '-e',
      'console.log(JSON.stringify([process.env.HYPERFRAMES_BROWSER_PATH,process.env.PRODUCER_HEADLESS_SHELL_PATH,process.env.PUPPETEER_EXECUTABLE_PATH]))'
    ],
    {
      browserPath: '/selected',
      binPath: process.execPath,
      logPath,
      cwd: dir,
      framesDir: dir,
      stallGapMs: 5000,
      totalTimeoutMs: 6000
    }
  )
  assert.equal(result.exitCode, 0)
  assert.deepEqual(JSON.parse(readFileSync(logPath, 'utf8')), ['/selected', null, null])
  assert.equal(process.env.HYPERFRAMES_BROWSER_PATH, before)
})

test('字体加载异常保留原因并继续检查实际回退及正常字体', async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const fonts = Object.assign([{ family: 'Present', status: 'loaded' }], {
    async load(query: string) {
      if (query.includes('Missing')) throw new Error('font not found')
    },
    check(query: string) {
      return query.includes('Present')
    }
  })
  Object.defineProperty(globalThis, 'document', { value: { fonts }, configurable: true })
  try {
    assert.deepEqual(await probeFonts(['Missing', 'Present']), [
      { family: 'Missing', status: 'unloaded', checkOk: false, loadError: 'font not found' },
      { family: 'Present', status: 'loaded', checkOk: true }
    ])
  } finally {
    if (saved) Object.defineProperty(globalThis, 'document', saved)
    else Reflect.deleteProperty(globalThis, 'document')
  }
})
