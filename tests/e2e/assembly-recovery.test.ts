import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { runAssembly, compileAssembly, loadTheme } from '@framegantry/sdk'
import { buildFixture } from '../helpers/assembly.ts'

test('一个 Three 实例跨四个 worker，超时段不写完成凭据，重试只补缺段', async () => {
  const compiled = await buildFixture('three-24')
  const options = { workers: 4, envDrift: true, segmentFrames: 12, resume: true, totalTimeoutMs: 300000, check: true }
  const { outDir } = compiled
  const first = join(outDir, 'frames/seg-0000/segment.meta.json')
  const second = join(outDir, 'frames/seg-0001/segment.meta.json')
  const render = await runAssembly(compiled, options)
  assert.ok(
    render.verdicts.some((v) => v.gateId === 'G12' && v.status === 'pass'),
    JSON.stringify(render.verdicts.filter((v) => v.gateId === 'G12'))
  )
  assert.equal(render.exitCode, 12, JSON.stringify(render.verdicts))
  assert.equal(render.frames, 24)
  const fingerprint = JSON.parse(readFileSync(join(outDir, 'fingerprint.json'), 'utf8'))
  assert.equal(fingerprint.entry, 'render')
  assert.equal(fingerprint.status, 'unverified')
  assert.equal(fingerprint.workers, 4)
  assert.equal(fingerprint.envDriftAllowed, true)
  assert.equal(fingerprint.rasterBackend, 'chrome-gpu')
  assert.equal(render.capture?.renderEnv.rasterBackend, fingerprint.rasterBackend)
  assert.equal(render.capture?.frameCount, 24)
  assert.equal(render.capture?.exitCode, 0)
  assert.deepEqual(fingerprint.gatesExecuted, [...new Set(render.verdicts.map((v) => v.gateId))])
  const scan = readFileSync(join(outDir, 'validate-scan.ndjson'), 'utf8').trim().split('\n')
  assert.equal(scan.length, 24)
  assert.equal(JSON.parse(scan[12]!).frame, 12)
  assert.deepEqual(render.reusedSegments, [])
  const stamp = statSync(first).mtimeMs
  const original = readFileSync(join(outDir, 'frames/frame_000024.png'))
  rmSync(join(outDir, 'frames/seg-0001/frame_000012.png'))
  await assert.rejects(runAssembly(compiled, { ...options, totalTimeoutMs: 1 }), {
    code: 'E_ASSEMBLY_CAPTURE',
    killed: 'total-timeout'
  })
  assert.equal(JSON.parse(readFileSync(join(outDir, 'fingerprint.json'), 'utf8')).rasterBackend, undefined)
  assert.ok(!existsSync(second))
  assert.equal(statSync(first).mtimeMs, stamp)
  const { root, doc } = compiled
  const fresh = await compileAssembly(doc, {
    root,
    outDir,
    themeId: doc.theme.base,
    theme: loadTheme(root, doc.theme.base),
    allowFixtureRoot: true
  })
  const retry = await runAssembly(fresh, options)
  assert.deepEqual(retry.reusedSegments, [0])
  assert.equal(retry.exitCode, 12, JSON.stringify(retry.verdicts))
  assert.equal(retry.frames, 24)
  assert.deepEqual(readFileSync(join(outDir, 'frames/frame_000024.png')), original)
  assert.ok(existsSync(second))
  assert.equal(statSync(first).mtimeMs, stamp)
})

test('非法分段和时间预算在启动捕获前拒绝', async () => {
  const compiled = await buildFixture('three-24')
  for (const options of [{ segmentFrames: 0.5 }, { totalTimeoutMs: NaN }, { stallGapMs: 0 }, { resume: true }]) {
    await assert.rejects(runAssembly(compiled, options), { code: 11 })
  }
  for (const options of [
    { backend: 'chrome-swiftshader' },
    { format: 'invalid' },
    { envDrift: 'false' },
    { check: 1 },
    { gpuMode: 'software' }
  ]) {
    await assert.rejects(runAssembly(compiled, options as never), { code: 11 })
  }
  assert.ok(!existsSync(join(compiled.outDir, 'hyperframes.log')))
  assert.ok(!existsSync(join(compiled.outDir, 'frames/frame_000001.png')))
})
