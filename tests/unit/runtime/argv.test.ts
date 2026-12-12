import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildHyperframesArgv,
  REQUIRED_FLAGS,
  resolveBrowserPath,
  classifyCaptureMode,
  registerBackend
} from '@framegantry/runtime'
import { RefuseError } from '@framegantry/schema'

const base = {
  compositionFile: '/tmp/x/index.html',
  outDir: '/tmp/x/frames',
  fps: 24,
  compositionWidth: 320,
  compositionHeight: 240,
  workers: 1,
  envDrift: false
}

test('UT-RT-01 argv 是唯一产源：必需开关齐备且不含多余后端参数', () => {
  const argv = buildHyperframesArgv(base)
  for (const f of REQUIRED_FLAGS) assert.ok(argv.includes(f), 'missing ' + f)
  assert.equal(argv.filter((a) => a.startsWith('--use-gl=')).length, 0, 'argv 不得自行拼后端参数')
  assert.ok(argv.includes('--format=png-sequence'))
  assert.equal(classifyCaptureMode(argv), 'screenshot')
})

test('UT-RT-01b GR-G01-03 非预设尺寸不传 --resolution', () => {
  assert.ok(
    !buildHyperframesArgv({ ...base, compositionWidth: 1000, compositionHeight: 1000 }).some((a) =>
      a.startsWith('--resolution=')
    )
  )
  assert.ok(
    buildHyperframesArgv({ ...base, compositionWidth: 1920, compositionHeight: 1080 }).includes(
      '--resolution=landscape'
    )
  )
})

test('GT-G11-05 workers>1 且无 drift → 拒绝执行（不发命令）', () => {
  assert.throws(
    () => buildHyperframesArgv({ ...base, workers: 4 }),
    (e: unknown) => e instanceof RefuseError
  )
  assert.doesNotThrow(() => buildHyperframesArgv({ ...base, workers: 4, envDrift: true }))
})

test('UT-RT-02 GR-G11-03 浏览器路径变量优先级与其余项显式清空', () => {
  const r = resolveBrowserPath({
    HYPERFRAMES_BROWSER_PATH: '/a/chrome',
    PRODUCER_HEADLESS_SHELL_PATH: '/b/chrome',
    PUPPETEER_EXECUTABLE_PATH: '/c/chrome'
  })
  assert.equal(r.path, '/a/chrome')
  assert.equal(resolveBrowserPath({ PRODUCER_HEADLESS_SHELL_PATH: '/b', PUPPETEER_EXECUTABLE_PATH: '/c' }).path, '/b')
  assert.equal(resolveBrowserPath({ PUPPETEER_EXECUTABLE_PATH: '/c' }).path, '/c')
  assert.equal(r.varName, 'HYPERFRAMES_BROWSER_PATH')
  assert.deepEqual(r.cleared, ['PRODUCER_HEADLESS_SHELL_PATH', 'PUPPETEER_EXECUTABLE_PATH'])
  assert.deepEqual(resolveBrowserPath({}), { path: null, varName: 'none', cleared: [] })
})

test('UT-RT-12 扩展点 5：node-skia 注册被拒绝（D2 默认不进 v1）', () => {
  assert.throws(
    () => registerBackend({ id: 'node-skia', flags: { backend: [], hostDerived: [] }, captureMode: () => 'n/a' }),
    (e: unknown) => e instanceof RefuseError
  )
  assert.doesNotThrow(() =>
    registerBackend({
      id: 'chrome-swiftshader',
      flags: { backend: ['--use-gl=angle'], hostDerived: [] },
      captureMode: () => 'screenshot'
    })
  )
})

test('faultInjection 只能丢 REQUIRED_FLAGS 里的开关', () => {
  const argv = buildHyperframesArgv({ ...base, faultInjection: { dropFlags: ['--strict'] } })
  assert.ok(!argv.includes('--strict'))
  assert.ok(argv.includes('--debug'))
})
