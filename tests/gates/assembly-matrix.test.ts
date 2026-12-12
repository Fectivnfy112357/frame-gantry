import { fileURLToPath } from 'node:url'
import test, { after } from 'node:test'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import type { ContractTestReport } from '@framegantry/schema'
import { g03 } from '../../packages/engine/gates/src/pre/g03-theme.ts'
import { g3b } from '../../packages/engine/gates/src/mid/g03b-guard.ts'
import { g20 } from '../../packages/engine/gates/src/post/g20-color.ts'
import { tokenToRgb, type RegionSpec } from '@framegantry/validator'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pooledSpawn } from '../helpers/render-lock.ts'
import { parseThemeViolations } from '@framegantry/runtime'
import { scanSequence, openFrameSource } from '@framegantry/validator'
const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (name: string) => JSON.parse(readFileSync(join(root, name), 'utf8'))
const registry = read('components/registry/index.json').entries as Array<{
  id: string
  modality: string
  version: string
}>
// HyperFrames 共享全局渲染锁，矩阵串行以免把排队时间计作帧超时。
const matrix = read('tests/fixtures/assembly-matrix.json') as Array<{
  component: string
  width: number
  height: number
  frames: number
  slots1?: object
  slots2?: object
}>
assert.deepEqual(matrix.map((r) => r.component).sort(), registry.map((e) => e.id).sort())
const reports: ContractTestReport[] = []
after(() => {
  if (!process.env.FG_CONTRACT_REPORT) return
  assert.equal(reports.length, registry.length)
  writeFileSync(
    process.env.FG_CONTRACT_REPORT,
    JSON.stringify(
      reports.sort((a, b) => a.componentId.localeCompare(b.componentId)),
      null,
      2
    ) + '\n'
  )
})
for (const row of matrix) {
  test('CT-ASM-MATRIX-01 ' + row.component + ' 双主题双输入逐帧检查', async () => {
    const entry = registry.find((e) => e.id === row.component)
    assert.ok(entry)
    const runs: ContractTestReport['runs'] = []
    for (const seed of [7, 11]) {
      const digests = new Set<string>()
      const firstFrames = new Set<string>()
      for (const base of ['dark-grid', 'light-editorial']) {
        const id: string = entry.id.replace('.', '-') + '-' + seed + '-' + base
        const outDir = join(root, 'out/gates/assembly', id)
        mkdirSync(outDir, { recursive: true })
        const file = join(outDir, 'assembly.json')
        const doc = {
          assemblyVersion: 'qpa/1.1.0',
          composition: { id, fps: 24, width: row.width, height: row.height, durationFrames: row.frames, seed },
          theme: { base },
          components: [
            {
              path: 'main',
              stage: entry.modality === 'mixed' ? 'pixi' : entry.modality,
              component: { id: entry.id, version: entry.version },
              startFrame: 0,
              durationFrames: row.frames,
              slots: seed === 7 ? row.slots1 : row.slots2
            }
          ]
        }
        writeFileSync(file, JSON.stringify(doc))
        const res = await pooledSpawn(
          process.execPath,
          ['packages/sdk/cli/src/index.ts', 'render', '--assembly', file, '--out', outDir, '--json'],
          { cwd: root, encoding: 'utf8', timeout: 300000 }
        )
        assert.equal(res.status, 12, String(res.stderr))
        const payload = JSON.parse(String(res.stdout).trim().split('\n').at(-1)!)
        assert.equal(payload.frames, row.frames)
        assert.equal(payload.deliverable, false)
        const frames = openFrameSource(payload.framesDir).frames
        assert.equal(frames.length, row.frames)
        // 独立重建计划，拒绝把不同凭据的图和帧组合成一份证据。
        const compiled = await compileAssembly(doc, {
          root,
          outDir: join(outDir, 'check'),
          theme: loadTheme(root, base),
          themeId: base
        })
        assert.equal(payload.credentialDigest, compiled.credentialDigest)
        const { plan, artifact, resolved } = compiled
        const regions: RegionSpec[] = []
        for (const comp of plan.components) {
          const key = comp.id + '@' + comp.version
          const manifest = resolved.manifests.get(key)
          assert.ok(manifest)
          for (const r of manifest.acceptance.colorDeviation?.sampleRegions ?? []) {
            const e = r.expect
            if (!e || (e.kind !== 'solid' && e.kind !== 'effect')) continue
            const expectRgb = e.kind === 'solid' ? tokenToRgb(artifact.themeResolved.tokens, e.token) : null
            if (e.kind === 'solid') assert.ok(expectRgb)
            assert.ok(plan.thresholds.colorMaxDelta !== null)
            regions.push({
              key: key + '#' + r.id,
              rect: r.rect,
              expectRgb,
              maxDelta: plan.thresholds.colorMaxDelta,
              startFrame: comp.startFrame,
              endFrame: comp.endFrame,
              ...(r.frames ? { frames: r.frames } : {})
            })
          }
        }
        const stats = scanSequence(frames, { regions })
        assert.ok(
          stats.frames.some((f) => f.meanLuma > 0),
          id
        )
        firstFrames.add(stats.frames[0]!.pixelSha256)
        const log = readFileSync(join(outDir, 'hyperframes.log'), 'utf8')
        const themeViolations = parseThemeViolations(log)
        assert.deepEqual(themeViolations, [], id)
        const common = {
          root,
          workDir: outDir,
          plan,
          artifact,
          manifestSet: resolved.manifests,
          project: {
            id,
            theme: doc.theme,
            thresholds: plan.thresholds,
            width: plan.compositionWidth,
            height: plan.compositionHeight,
            fps: plan.fps,
            durationFrames: plan.durationFrames,
            seed: plan.seed,
            renderMode: plan.renderMode,
            timeline: []
          },
          overrides: { forced: [], waivers: [], envDrift: false }
        }
        const verdicts = []
        for (const gate of [g03, g3b, g20]) {
          const hits = await gate.run({
            ...common,
            stage: gate.stage,
            themeViolations,
            frameStats: stats.frames,
            regionStats: stats.regions
          })
          assert.ok(
            hits.length && hits.every((v) => v.status === 'pass'),
            id + JSON.stringify(hits.filter((v) => v.status !== 'pass'))
          )
          verdicts.push(...hits.map((v) => v.ruleId + '=' + v.status))
        }
        runs.push({ theme: base, subject: seed === 7 ? 's1' : 's2', passed: true, verdicts })
        if (entry.id === 'shot.game-race') {
          const m = log.match(/__renderSdk:scene-game (\{[^\n]*\})/)
          assert.ok(m)
          digests.add(JSON.parse(m[1]!).digest)
        }
      }
      if (entry.id === 'shot.game-race') assert.equal(digests.size, 1)
      if (entry.id === 'layout.two-column') assert.equal(firstFrames.size, 2)
    }
    assert.equal(runs.length, 4)
    reports.push({ componentId: entry.id, version: entry.version, runs })
  })
}
