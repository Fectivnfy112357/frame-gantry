import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBrowserLaunch } from '@framegantry/runtime'

const REAL_LINE =
  '[BrowserManager] Browser launched (HeadlessChrome/158.0.8127.88, screenshot, gl=--use-gl=angle --use-angle=swiftshader, protocol=cdp)'

test('UT-RT-13 解析宿主启动行：真实出片浏览器 / 捕获模式 / gl flags', () => {
  const o = parseBrowserLaunch(REAL_LINE)
  assert.equal(o.version, '158.0.8127.88', '必须是真正出片的 headless shell，不是系统 Chrome')
  assert.equal(o.captureMode, 'screenshot')
  assert.deepEqual(o.glFlags.sort(), ['--use-angle=swiftshader', '--use-gl=angle'])
})

test('UT-RT-13b 没有启动行时不猜（全部为 null/空）', () => {
  const o = parseBrowserLaunch('some other log line')
  assert.equal(o.version, null)
  assert.equal(o.captureMode, null)
  assert.deepEqual(o.glFlags, [])
})

test('UT-RT-13c hardware 模式可被识别（不被当成 software）', () => {
  const line =
    '[BrowserManager] Browser launched (HeadlessChrome/158.0.8127.88, screenshot, gl=--use-gl=desktop, workerCount=1)'
  const o = parseBrowserLaunch(line)
  assert.deepEqual(o.glFlags, ['--use-gl=desktop'])
  assert.equal(o.captureMode, 'screenshot')
})
