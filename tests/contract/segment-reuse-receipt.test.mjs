import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'

test('续渲返回的段首尾摘要始终对应该段真实 PNG', { timeout: 120000 }, async () => {
  const root = process.cwd()
  const toolchainRoot = process.env.FRAMEGANTRY_RESUME_TOOLCHAIN ?? root
  mkdirSync('out', { recursive: true })
  const outDir = mkdtempSync(resolve('out', 'segment-reuse-receipt-'))
  const themeId = 'dark-grid'
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'resume-receipt', width: 320, height: 180, fps: 24, durationFrames: 6, seed: 6 },
    theme: { base: themeId },
    components: [{ path: 'runner', stage: 'pixi', component: { id: 'shot.sprite-runner', version: '1.0.0' } }]
  }
  const compile = () =>
    compileAssembly(doc, { root, outDir, toolchainRoot, themeId, theme: loadTheme(root, themeId, toolchainRoot) })
  const framesDir = join(outDir, 'frames')
  const segments = [
    { index: 0, start: 0, end: 2, frames: 3 },
    { index: 1, start: 3, end: 5, frames: 3 }
  ]
  const run = ({ artifact, plan }) => {
    const settings = { workers: 1, envDrift: false }
    return renderArtifact(artifact, plan, {
      root,
      outDir,
      framesDir,
      ...settings,
      segments,
      resume: true,
      selfCompare: false,
      argv: buildHyperframesArgv({
        ...settings,
        compositionFile: artifact.entry,
        outDir: framesDir,
        fps: plan.fps,
        compositionWidth: plan.compositionWidth,
        compositionHeight: plan.compositionHeight
      })
    })
  }
  const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
  const proof = (run) =>
    run.segments.map(({ dir, firstSha256, lastSha256 }) => {
      assert.equal(firstSha256, sha(join(dir, 'frame_000001.png')), 'first receipt must survive verified reuse')
      assert.equal(lastSha256, sha(join(dir, 'frame_000003.png')), 'last receipt must survive verified reuse')
      return [firstSha256, lastSha256]
    })
  const cold = await run(await compile())
  const coldProof = proof(cold)
  const completedMeta = join(cold.segments[0].dir, 'segment.meta.json')
  const stamp = statSync(completedMeta).mtimeMs
  rmSync(join(cold.segments[1].dir, 'frame_000003.png'))
  const resumed = await run(await compile())
  assert.deepEqual(
    resumed.segments.filter((s) => s.reused).map((s) => s.index),
    [0]
  )
  assert.equal(statSync(completedMeta).mtimeMs, stamp)
  assert.deepEqual(proof(resumed), coldProof)
})
