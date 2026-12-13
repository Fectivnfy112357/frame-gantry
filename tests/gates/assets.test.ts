import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { assetIntegrityGate } from '@framegantry/gates/pre/asset-integrity'
import { referenceClosureGate } from '@framegantry/gates/pre/reference-closure'

test('CT-ASM-ASSETS-01 带资产组件逐项检查磁盘内容与独立编译引用', async () => {
  const root = process.cwd()
  const read = (name: string) => JSON.parse(readFileSync(join(root, name), 'utf8'))
  const rows = read('tests/fixtures/assembly-matrix.json') as Array<{
    component: string
    width: number
    height: number
    frames: number
    slots1?: object
  }>
  const entries = read('components/registry/index.json').entries as Array<{
    id: string
    version: string
    modality: string
    assetBytes: number
  }>
  const owners = entries.filter((e) => e.assetBytes > 0)
  assert.ok(owners.length)
  mkdirSync(join(root, 'out'), { recursive: true })
  for (const { id, version, modality } of owners) {
    const row = rows.find((r) => r.component === id)
    assert.ok(row, id)
    const outDir = mkdtempSync(join(root, 'out/asset-audit-'))
    try {
      const base = 'dark-grid'
      const theme = { base }
      const doc = {
        assemblyVersion: 'qpa/1.1.0',
        composition: {
          id: id.replace('.', '-'),
          fps: 24,
          width: row.width,
          height: row.height,
          durationFrames: row.frames,
          seed: 7
        },
        theme,
        components: [
          {
            path: 'main',
            stage: modality === 'mixed' ? 'pixi' : modality,
            component: { id, version },
            startFrame: 0,
            durationFrames: row.frames,
            slots: row.slots1
          }
        ]
      }
      const { plan, artifact, resolved } = await compileAssembly(doc, {
        root,
        outDir,
        theme: loadTheme(root, base),
        themeId: base
      })
      assert.ok(plan.assets.length, id)
      for (const gate of [assetIntegrityGate, referenceClosureGate]) {
        const vs = await gate.run({
          plan,
          artifact,
          stage: gate.stage,
          manifestSet: resolved.manifests,
          componentDirs: Object.fromEntries(resolved.componentDirs),
          root,
          workDir: outDir,
          project: {
            id,
            theme,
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
        })
        assert.ok(vs.length && vs.every((v) => v.status === 'pass'), id + JSON.stringify(vs))
      }
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  }
})
