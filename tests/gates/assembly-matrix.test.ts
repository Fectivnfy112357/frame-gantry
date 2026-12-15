import { matrixIssue } from '../../packages/engine/gates/src/publish/matrix.ts'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { sha256Hex, digestOf } from '@framegantry/schema'
import test, { after, describe } from 'node:test'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import type { ContractTestReport } from '@framegantry/schema'
import { themeContractGate } from '../../packages/engine/gates/src/pre/theme-contract.ts'
import { themeUsageGate } from '../../packages/engine/gates/src/mid/theme-usage.ts'
import { regionColorsGate } from '../../packages/engine/gates/src/post/region-colors.ts'
import { regionSampleKey, tokenToRgb, type RegionSpec } from '@framegantry/validator'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pooledSpawn } from '../helpers/render-lock.ts'
import { loadedModules, parseThemeViolations } from '@framegantry/runtime'
import { scanSequence, openFrameSource } from '@framegantry/validator'
const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (name: string) => JSON.parse(readFileSync(join(root, name), 'utf8'))
const registry = read('components/registry/index.json').entries as Array<{
  id: string
  modality: string
  version: string
}>

const matrix = read('tests/fixtures/assembly-matrix.json') as Array<{
  component: string
  width: number
  height: number
  frames: number
  contextWidth?: number
  slots1?: object
  slots2?: object
}>
assert.deepEqual(matrix.map((r) => r.component).sort(), registry.map((e) => e.id).sort())
const selectedIds = process.env.FG_CONTRACT_ONLY ? process.env.FG_CONTRACT_ONLY.split(',') : undefined
if (
  selectedIds &&
  (!selectedIds.length ||
    new Set(selectedIds).size !== selectedIds.length ||
    selectedIds.some((id) => !registry.some((entry) => entry.id === id)))
)
  throw new Error('E_CONTRACT_SELECTION: invalid component selection')
const selected = selectedIds ? matrix.filter((row) => selectedIds.includes(row.component)) : matrix
const reports: ContractTestReport[] = []
after(() => {
  if (!process.env.FG_CONTRACT_REPORT) return
  assert.equal(reports.length, selected.length)
  writeFileSync(
    process.env.FG_CONTRACT_REPORT,
    JSON.stringify(
      reports.sort((a, b) => a.componentId.localeCompare(b.componentId)),
      null,
      2
    ) + '\n'
  )
})
describe('assembly', { concurrency: 3 }, () => {
  for (const row of selected) {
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
          const scene = digestOf(row.slots1 ?? {}) === digestOf(row.slots2 ?? {})
          const doc = {
            assemblyVersion: 'qpa/1.1.0',
            composition: { id, fps: 24, width: row.width, height: row.height, durationFrames: row.frames, seed: 7 },
            theme: { base },
            components: [
              {
                path: 'main',
                stage: entry.modality === 'mixed' ? 'pixi' : entry.modality,
                component: { id: entry.id, version: entry.version },
                startFrame: 0,
                durationFrames: row.frames,
                slots: seed === 7 ? row.slots1 : row.slots2
              },
              ...(scene
                ? [
                    {
                      path: 'context',
                      stage: 'dom',
                      component: { id: 'hud.status', version: '1.0.0' },
                      startFrame: 0,
                      durationFrames: row.frames,
                      rect: { x: 0, y: row.height - 30, w: row.contextWidth ?? row.width, h: 30 },
                      slots: { label: seed === 7 ? 'RACE RESULTS' : 'WEATHER REPORT' }
                    }
                  ]
                : [])
            ]
          }
          writeFileSync(file, JSON.stringify(doc))
          const res = await pooledSpawn(
            process.execPath,
            ['packages/sdk/cli/src/index.ts', 'render', '--assembly', file, '--out', outDir, '--json'],
            { cwd: root, encoding: 'utf8', timeout: 300000 }
          )
          assert.equal(res.status, 12, String(res.stderr) + String(res.stdout).slice(-2000))
          const payload = JSON.parse(String(res.stdout).trim().split('\n').at(-1)!)
          assert.ok(
            payload.verdicts.length > 0 && payload.verdicts.every((v: { status: string }) => v.status === 'pass'),
            id + JSON.stringify(payload.verdicts)
          )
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
          const targets: typeof plan.components = plan.components.filter((c) => c.id === entry.id)
          assert.equal(targets.length, 1)
          for (const comp of targets) {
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
                key: regionSampleKey(comp.instancePath, r.id),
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
          const verdicts: string[] = payload.verdicts.map(
            (v: { ruleId: string; status: string }) => v.ruleId + '=' + v.status
          )
          for (const gate of [themeContractGate, themeUsageGate, regionColorsGate]) {
            const hits = await gate.run({
              ...common,
              plan: gate === regionColorsGate ? { ...plan, components: targets } : plan,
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
          assert.ok(log.includes('__renderSdk:theme-guard-channel'))
          const bundle = artifact.componentClosure.find((b) => b.id === entry.id)!
          const loaded = loadedModules(log).filter((b) => b.src === './' + bundle.bundleFile)
          assert.ok(loaded.length && loaded.every((b) => b.digest === bundle.moduleDigest), id + JSON.stringify(loaded))
          const pixels = frames.map((f) => {
            const { data, width, height } = PNG.sync.read(readFileSync(f.path))
            return sha256Hex(data.subarray(0, width * 4 * (height - (scene ? 30 : 0))))
          })
          runs.push({
            theme: base,
            subject: (scene ? 'scene' : 'slots') + (seed === 7 ? '1' : '2'),
            contentDigest: digestOf(doc.components),
            themeDigest: digestOf(artifact.themeResolved.tokens),
            sceneDigest: digestOf(stats.frames.map((f) => f.pixelSha256)),
            pixelDigest: digestOf(pixels),
            moduleDigest: loaded[0]!.digest,
            passed: true,
            verdicts
          })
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
      assert.equal(matrixIssue(runs, true), null, entry.id)
      writeFileSync(
        join(root, 'out/gates/assembly', entry.id + '.json'),
        JSON.stringify({ componentId: entry.id, version: entry.version, runs })
      )
      reports.push({ componentId: entry.id, version: entry.version, runs })
    })
  }
})
