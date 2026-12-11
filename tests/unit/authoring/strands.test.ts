import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring } from '@framegantry/authoring'

/**
 * N1 细条 / 发丝原语（§7.4.3）：沿曲线、由粗到细、**每根带自己的明暗**。
 *
 * 形状侧落在 form.offset 的 ribbon 分支（原 form/ribbon.ts 与 form/taper.ts）；
 * 明暗侧落在 cel.shade 的「每区域自带 light」。这两条是同一个能力的两个半边，缺一条就成了
 * 「能画带、但一束发丝共享一份明暗」——那正是 demo 记下的缺口。
 */

const RAMP = [0, 0.14, 0.28, 0.42, 0.57, 0.71, 0.85, 1]

function strand(y0: number, angle = 0): { polygon: Array<{ x: number; y: number }>; widths: number[]; length: number } {
  const points = []
  const widths = []
  const steps = 12
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = t * 12 * Math.cos(angle)
    const y = y0 + t * 12 * Math.sin(angle)
    points.push({ x, y })
    widths.push(2.5 - 1.6 * t)
  }
  const band = authoring['form.offset']({ path: points, widths })
  return { polygon: band.polygons[0] as Array<{ x: number; y: number }>, widths, length: 12 }
}

test('UT-AUTHORING-N1 发丝：由粗到细与弧长/宽度闭式对账，一束 ≥8 根各自明暗，改一根不动邻根', () => {
  const strands = Array.from({ length: 8 }, (_, i) => strand(i * 4, 0))
  // 闭式对账：直脊线 L=12、半宽 2.5→0.9 时面积 = (w0+w1)·L
  for (const [i, s] of strands.entries()) {
    const band = authoring['form.offset']({
      path: Array.from({ length: 13 }, (_, k) => ({ x: (k / 12) * 12, y: i * 4 })),
      widths: s.widths
    })
    assert.equal(band.meta.area.toFixed(6), ((2.5 + 0.9) * 12).toFixed(6), '第 ' + i + ' 根面积闭式')
  }

  const regions = strands.map((s, i) => {
    const a = (i / 8) * Math.PI * 2
    return {
      id: 's' + i,
      poly: s.polygon,
      light: { dir: [Math.cos(a), Math.sin(a)] as [number, number], intensity: 1, ambient: 0.2 },
      step: 1
    }
  })
  const perStrand = authoring['cel.shade']({ ramp: RAMP, regions })
  const means = perStrand.regions.map((r) => r.mean)
  assert.equal(
    new Set(means.map((m) => m.toFixed(6))).size,
    8,
    '8 根各自的平均档位互不相同：' + means.map((m) => m.toFixed(3)).join(' ')
  )

  // 改一根：只动第 3 根的光，其余 7 根逐格不变
  const tweaked = regions.map((r, i) =>
    i === 3 ? { ...r, light: { dir: [0.2, -1] as [number, number], intensity: 1, ambient: 0.2 } } : r
  )
  const after = authoring['cel.shade']({ ramp: RAMP, regions: tweaked })
  assert.notEqual(after.regions[3]?.mean, perStrand.regions[3]?.mean, '第 3 根变了')
  for (const i of [0, 1, 2, 4, 5, 6, 7]) {
    assert.deepEqual(after.regions[i]?.cells, perStrand.regions[i]?.cells, '第 ' + i + ' 根不受影响')
  }

  // 反例：把明暗合回整件一份（只给全局光，不给每根光）→ 8 根一个读数
  const merged = authoring['cel.shade']({
    ramp: RAMP,
    light: { dir: [0.3, 0.9], intensity: 1, ambient: 0.2 },
    regions: strands.map((s, i) => ({ id: 's' + i, poly: s.polygon, step: 1 }))
  })
  const mergedMeans = merged.regions.map((r) => r.mean)
  assert.equal(
    new Set(mergedMeans.map((m) => m.toFixed(6))).size,
    1,
    '红：整件一份 relief 时 8 根同值（' + mergedMeans[0]?.toFixed(4) + '）'
  )
})
