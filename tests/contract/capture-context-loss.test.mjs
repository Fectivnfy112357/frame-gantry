import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { renderFrames } from '../../packages/engine/runtime/src/index.ts'

// Lose only this test canvas after the adapter completed, but before HyperFrames reads it.
const faultScript = `<script>
const originalInfo = console.info.bind(console)
let queued = false
console.info = (...args) => {
  originalInfo(...args)
  const prefix = '__renderSdk:render-count '
  if (!queued && typeof args[0] === 'string' && args[0].startsWith(prefix) &&
      JSON.parse(args[0].slice(prefix.length)).frame === 6) {
    queued = true
    queueMicrotask(() => {
      const canvas = document.querySelector('canvas[data-instance="subject"]')
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
      const ext = gl.getExtension('WEBGL_lose_context')
      if (ext) ext.loseContext()
      originalInfo('context-control: after draw lost=' + gl.isContextLost())
    })
  }
}
</script>`

test('捕获运行期拒绝绘制返回后丢失上下文的同一帧，不接受已写出的 PNG', { timeout: 45000 }, async () => {
  const root = process.cwd()
  mkdirSync(resolve('out'), { recursive: true })
  const base = mkdtempSync(resolve('out', 'capture-context-loss-'))
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'context', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 4 },
    theme: { base: 'dark-grid' },
    components: [{ path: 'subject', stage: 'pixi', component: { id: 'shot.sprite-runner', version: '1.0.0' } }]
  }
  const { artifact, plan } = await compileAssembly(doc, {
    root,
    outDir: join(base, 'build'),
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, doc.theme.base, root),
    themeId: doc.theme.base
  })
  const capture = (mode) =>
    renderFrames(artifact, plan, {
      workers: 1,
      envDrift: false,
      binPath: resolve('node_modules/.bin/hyperframes'),
      startFrame: 6,
      endFrame: 6,
      framesDir: join(base, mode),
      logPath: join(base, mode + '.log')
    })
  const control = await capture('healthy')
  assert.equal(control.exitCode, 0)
  assert.equal(control.frames.count, 1)

  // Isolate the injected failure to the temporary compiled page; no credential or runtime change.
  const entry = readFileSync(artifact.entry, 'utf8')
  assert.ok(entry.includes('<head>'))
  writeFileSync(artifact.entry, entry.replace('<head>', '<head>' + faultScript))
  await assert.rejects(
    capture('lost'),
    (e) =>
      e.code === 'E_COMPONENT_DRAW' &&
      e.cause.code === 'E_GRAPHICS_CONTEXT_LOST' &&
      e.cause.instance === 'subject' &&
      e.cause.frame === 6
  )
  const log = readFileSync(join(base, 'lost.log'), 'utf8')
  assert.match(log, /context-control: after draw lost=true/)
  assert.equal(log.match(/\[Browser:ERROR\] __renderSdk:draw-failed /g)?.length, 1)
  const lostFrame = join(base, 'lost', 'frame_000001.png')
  // The external tool may still write its own file. Runtime refusal is the acceptance boundary.
  if (existsSync(lostFrame))
    assert.notDeepEqual(readFileSync(lostFrame), readFileSync(join(base, 'healthy', 'frame_000001.png')))
})
