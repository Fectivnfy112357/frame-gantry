import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { sha256Hex } from '@framegantry/schema'
import { showcase } from '../fixtures/lifting-stage/showcase.mjs'

const modes = ['still', 'spread', 'flow', 'morph', 'surface', 'combined']
test('星图和斜坡分别对照静止、聚散、流场、形态、面积采样与组合，分段与整片相同', async (t) => {
  for (const layout of ['wall', 'slope']) {
    const full = await showcase('cloud', modes, layout)
    t.diagnostic(full.outDir)
    const { w, h, cols } = full
    const rows = full.read().samples.map((sample) => {
      assert.equal(sample.reads.filter((r) => r.view).length, 6)
      const image = PNG.sync.read(readFileSync(sample.evidence.image.path))
      return modes.map((mode, i) => {
        const pixels = []
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const at = 4 * ((Math.floor(i / cols) * h + y) * image.width + (i % cols) * w + x)
            const [r, g, b] = image.data.subarray(at, at + 3)
            if (r > 175 && g < 155 && b > 160) pixels.push(y * w + x)
          }
        assert.ok(pixels.length > 10, 'missing points ' + mode + ' ' + sample.frame + ' ' + full.outDir)
        if (mode === 'morph' || mode === 'flow') {
          // 首个显式点的独立轨迹，按固定视场手工投影。检查多个中间时刻及形态键左右。
          const slope = layout === 'slope',
            u = (sample.frame % 6) / 6,
            smooth = u * u * (3 - 2 * u)
          const start = slope ? [-1.2, -0.75] : [0.65, 0],
            middle = slope ? [-1, 0] : [-0.6, -1]
          let [x, y] = start
          if (mode === 'morph') {
            const a = sample.frame < 6 ? start : middle,
              b = sample.frame < 6 ? middle : [-1, -0.5]
            x = a[0] + (b[0] - a[0]) * smooth
            y = a[1] + (b[1] - a[1]) * smooth
          } else {
            const weight = 4 * u * (1 - u),
              angle = (((slope ? -1 : 1) * Math.PI) / 2) * weight
            if (!slope) x += 0.4 * weight
            ;[x, y] = [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]
            if (slope) x -= 0.7 * weight
          }
          const scale = h / (12 * Math.tan(Math.PI / 8)),
            px = w / 2 + scale * x,
            py = h / 2 - scale * y
          if (px > 2 && px < w - 2 && py > 2 && py < h - 2 && (!slope || y >= -0.3))
            assert.ok(
              pixels.some((k) => Math.abs((k % w) + 0.5 - px) < 2 && Math.abs(Math.floor(k / w) + 0.5 - py) < 2),
              JSON.stringify({ mode, layout, frame: sample.frame, px, py })
            )
        }
        return sha256Hex(JSON.stringify(pixels))
      })
    })
    writeFileSync(join(full.outDir, 'cloud.json'), JSON.stringify({ layout, modes, rows }, null, 2))
    assert.equal(rows[0][0], rows[3][0])
    assert.equal(rows[0][0], rows[6][1])
    assert.equal(rows[0][0], rows[6][2])
    assert.equal(rows[0][4], rows[6][4])
    assert.notEqual(rows[0][0], rows[6][3])
    assert.notEqual(rows[0][0], rows[0][4])
    assert.equal(new Set(rows[3]).size, 6)
    const part = await showcase('cloud', modes, layout, true)
    const retimed = await showcase('cloud', modes, layout, true, 48)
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
test('真实点批次缺分区时拒绝挂载', async () => {
  await assert.rejects(showcase('cloud', ['missing', 'still'], 'wall'), /E_POINT_CLOUD/)
})
