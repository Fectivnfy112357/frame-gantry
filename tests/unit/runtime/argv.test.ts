import test from 'node:test'
import assert from 'node:assert/strict'
import { buildHyperframesArgv, REQUIRED_FLAGS, resolveBrowserPath, classifyCaptureMode } from '@framegantry/runtime'
import { renderArtifact } from '../../../packages/engine/runtime/src/render-segments.ts'
import { buildFixture } from '../../helpers/assembly.ts'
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

test('JS 捕获选项不会静默忽略后端和编码请求，透明通道不接收设备名', async () => {
  const { artifact, plan, outDir } = await buildFixture('contract-a')
  const argv = buildHyperframesArgv({ ...base, compositionFile: artifact.entry })
  const capture = (args: Record<string, unknown>) =>
    renderArtifact(artifact, plan, { root: process.cwd(), outDir, argv, workers: 1, envDrift: false, ...args })
  for (const args of [
    { backend: 'software' },
    { format: 'mp4' },
    { browserGpu: false },
    { gpuMode: 'software' },
    { rasterBackend: 'other' }
  ]) {
    assert.throws(() => buildHyperframesArgv({ ...base, ...args }), /E_CAPTURE_OPTION/)
    await assert.rejects(capture(args), /E_CAPTURE_OPTION/)
  }
  await assert.rejects(capture({ captureBackend: 'software' }), /E_CAPTURE_OPTION/)
})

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

test('faultInjection 只能丢 REQUIRED_FLAGS 里的开关', () => {
  const argv = buildHyperframesArgv({ ...base, faultInjection: { dropFlags: ['--strict'] } })
  assert.ok(!argv.includes('--strict'))
  assert.ok(argv.includes('--debug'))
})
