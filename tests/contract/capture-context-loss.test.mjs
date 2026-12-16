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

test('捕获拒绝绘制返回后丢失上下文的帧，重新编译的冷进程可重绘同一帧', { timeout: 90000 }, async (t) => {
  for (const [stage, id] of [
    ['pixi', 'shot.sprite-runner'],
    ['three', 'shot.scene-gorge']
  ]) {
    await t.test(stage, async () => {
      const root = process.cwd()
      mkdirSync(resolve('out'), { recursive: true })
      const base = mkdtempSync(resolve('out', 'capture-context-loss-'))
      const doc = {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'context', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 4 },
        theme: { base: 'dark-grid' },
        components: [
          {
            path: 'subject',
            stage,
            component: { id, version: '1.0.0' },
            ...(stage === 'three' ? { solve: { level: 'L1', errorBound: 0.01 } } : {})
          }
        ]
      }
      const compile = (mode) =>
        compileAssembly(doc, {
          root,
          outDir: join(base, mode + '-build'),
          packagedComponentRoot: join(root, 'components'),
          toolchainRoot: root,
          theme: loadTheme(root, doc.theme.base, root),
          themeId: doc.theme.base
        })
      const original = await compile('original')
      const { artifact } = original
      const capture = (mode, { artifact, plan } = original) =>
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
      const recovered = await capture('recovered', await compile('recovered'))
      assert.equal(recovered.exitCode, 0)
      assert.equal(recovered.frames.count, 1)
      assert.deepEqual(
        readFileSync(join(base, 'recovered', 'frame_000001.png')),
        readFileSync(join(base, 'healthy', 'frame_000001.png')),
        'cold capture must recover the exact frame from the same source'
      )
    })
  }
})
