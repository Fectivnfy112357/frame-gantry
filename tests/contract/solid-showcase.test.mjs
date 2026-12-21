import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { sha256Hex } from '@framegantry/schema'
import { showcase } from '../fixtures/lifting-stage/showcase.mjs'

const modes = ['still', 'revolve', 'fillet', 'extrude', 'array', 'boolean', 'combined', 'bevel', 'sharp', 'cutplate']
test('两组独立造型在同一世界时刻对照基准、单项和组合，分段重入保留每帧画面', async (t) => {
  for (const layout of ['wall', 'slope']) {
    const full = await showcase('solid', modes, layout)
    t.diagnostic(full.outDir)
    const { w, h, cols } = full
    const rows = full.read().samples.map((sample) => {
      assert.equal(sample.reads.filter((r) => r.indices.length === 1 && r.view).length, modes.length)
      const image = PNG.sync.read(readFileSync(sample.evidence.image.path))
      const row = modes.map((mode, i) => {
        const data = []
        let colored = 0
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const at = 4 * ((Math.floor(i / cols) * h + y) * image.width + (i % cols) * w + x)
            const [r, g, b] = image.data.subarray(at, at + 3)
            if ((r > 130 && r > b + 20) || (b > 150 && g > 130 && g > r + 20)) colored++
            data.push(r, g, b)
          }
        assert.ok(colored > 50, 'missing colored surface ' + mode + ' ' + sample.frame + ' ' + full.outDir)
        const ray = sample.reads.find((r) => r.instancePath === 'view-' + i).rays?.[0]
        if (!['still', 'array'].includes(mode)) {
          assert.ok(ray.complete)
          const z = ray.hits[0]?.worldPoint[2]
          if (mode === 'cutplate' || (mode === 'extrude' && layout === 'slope')) assert.equal(ray.hits.length, 0)
          else if (mode === 'boolean' || mode === 'extrude' || (mode === 'bevel' && layout === 'wall')) {
            const expected = mode === 'boolean' ? (layout === 'wall' ? 0 : 0.8) : 0.55
            assert.ok(Math.abs(z - expected) < 1e-5, JSON.stringify({ mode, z, expected }))
            assert.ok(ray.hits[0].worldNormal[2] > 0.99)
          } else if (mode === 'sharp' || mode === 'fillet')
            assert.ok(Math.abs(z - Math.sqrt(0.9 ** 2 - 0.2 ** 2)) < 0.005)
        }
        return { mode, colored, sha256: sha256Hex(Buffer.from(data)), ray }
      })
      assert.equal(new Set(row.map((item) => item.sha256)).size, modes.length)
      return row
    })
    writeFileSync(join(full.outDir, 'solids.json'), JSON.stringify({ layout, modes, rows }, null, 2))
    for (const [index, item] of rows[0].entries()) assert.notEqual(item.sha256, rows[8][index].sha256, item.mode)
    const part = await showcase('solid', modes, layout, true)
    const retimed = await showcase('solid', modes, layout, true, 48)
    t.diagnostic(retimed.outDir)
    assert.deepEqual(
      retimed
        .read()
        .samples.filter((s) => s.frame % 2 === 0)
        .map((s) => s.evidence.image.sha256),
      part.read().samples.map((s) => s.evidence.image.sha256)
    )
    t.diagnostic(part.outDir)
    assert.deepEqual(
      part.read().samples.map((s) => s.evidence.image.sha256),
      full
        .read()
        .samples.slice(3, 10)
        .map((s) => s.evidence.image.sha256)
    )
  }
})
test('布尔操作数开放时真实页拒绝降级结果', async () => {
  await assert.rejects(showcase('solid', ['invalid', 'still'], 'wall'), /E_SOLID/)
})
