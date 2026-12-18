import test from 'node:test'
import assert from 'node:assert/strict'
import { outlineCoverage, measuredCoverage } from '../../../packages/engine/authoring/src/geometry/coverage.ts'

/** Ray crossings use a half-open vertical interval so shared vertices count only once. */
function outlineContains(
  contours: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
  rule: 'nonzero' | 'evenodd',
  [x, y]: readonly [number, number]
): boolean {
  let winding = 0
  let parity = 0
  for (const ring of contours) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i]!
      const [bx, by] = ring[(i + 1) % ring.length]!
      if (ay > y === by > y) continue
      if (ax + ((y - ay) * (bx - ax)) / (by - ay) <= x) continue
      parity ^= 1
      winding += by > ay ? 1 : -1
    }
  }
  return rule === 'evenodd' ? parity === 1 : winding !== 0
}

const rect = (x: number, y: number, w: number, h: number) =>
  [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h]
  ] as const
const outer = rect(0, 0, 6, 6)
const inner = rect(2, 2, 2, 2)
const another = rect(8, 0, 2, 2)
const bounds = { x: 0, y: 0, width: 10, height: 6 }

test('轮廓的填充规则保留孔洞和分离区域，不把重叠正向环误当成孔', () => {
  assert.equal(outlineContains([outer, inner], 'nonzero', [3, 3]), true)
  assert.equal(outlineContains([outer, inner], 'evenodd', [3, 3]), false)
  const hole = [...inner].reverse()
  assert.equal(outlineContains([outer, hole], 'nonzero', [3, 3]), false)
  const mask = outlineCoverage({
    contours: [outer, hole, another],
    rule: 'nonzero',
    bounds,
    scale: 2,
    budgetBytes: 256,
    layer: 'text',
    outlineError: 0
  })
  assert.equal(mask.samples.reduce((n, x) => n + Number(x > 0), 0) / 4, 32 + 4)
  assert.equal(mask.source, 'outline-rasterized')
  assert.ok(mask.errorNote.includes('0.5'))
})

test('实测覆盖缺误差说明时拒用；没有轮廓时具名指出图层，不退化成矩形', () => {
  assert.throws(
    () => measuredCoverage({ width: 1, height: 1, scale: 1, samples: new Uint8Array([255]), errorNote: ' ' }),
    /E_DOMAIN_2D_COVERAGE/
  )
  const measured = measuredCoverage({
    width: 1,
    height: 1,
    scale: 1,
    samples: new Uint8Array([128]),
    errorNote: 'alpha quantization ±1/255'
  })
  assert.equal(measured.source, 'measured')
  assert.equal(measured.samples[0], 128)
  assert.throws(
    () =>
      outlineCoverage({
        contours: [],
        rule: 'nonzero',
        bounds,
        scale: 2,
        budgetBytes: 256,
        layer: 'poster/title',
        outlineError: 0
      }),
    /E_AUTHORING_OUTLINE_MISSING.*poster\/title/
  )
})

test('镜像后孔洞和分离轮廓保持位置关系与有效面积', () => {
  const rings = [outer, [...inner].reverse(), another]
  const mirrored = rings.map((ring) => ring.map(([x, y]) => [10 - x, y] as const))
  const input = { rule: 'nonzero', bounds, scale: 2, budgetBytes: 256, layer: 'label', outlineError: 0 } as const
  const a = outlineCoverage({ ...input, contours: rings })
  const b = outlineCoverage({ ...input, contours: mirrored })
  for (let row = 0; row < a.height; row++)
    for (let col = 0; col < a.width; col++)
      assert.equal(a.samples[row * a.width + col], b.samples[row * b.width + (b.width - 1 - col)])
})
