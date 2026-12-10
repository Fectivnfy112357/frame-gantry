import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring } from '@framegantry/authoring'
import { hueSpanOf, meanChannelDelta, square } from './helpers.ts'

/**
 * N3 颜色模型按区域分色相（§7.4.3）：区域间色相跨度 ≥ 25° 且平均色差不劣化。
 *
 * 反例是「收窄成单轴」：一条窄色带管两个区域，两块颜色一样，跨度塌到 0——
 * 这正是 demo 里「头发色相跨度 25.6° → 3.2°」的同一条机制。
 * **代价写进报告**：区域分色相需要为每个区域各写一条 bands，声明量随区域数线性增长。
 */

const warmRegion = square(0, 0, 40, 20)
const coolRegion = square(0, 20, 40, 20)
const WARM_TARGET = '#b45309'
const COOL_TARGET = '#1e40af'

function midColor(colors: string[]): string {
  return colors[Math.floor(colors.length / 2)] as string
}

test('UT-AUTHORING-N3 区域分色相：跨度 ≥25° 且平均色差不劣化；收窄成单轴必红', () => {
  const perRegion = authoring['palette.ramp']({
    from: '#7c2d12',
    to: '#f59e0b',
    steps: 9,
    derivesFrom: 'theme.color.warm',
    bands: [
      {
        axis: 'region',
        region: warmRegion,
        stops: [
          { at: 0, color: '#7c2d12' },
          { at: 1, color: '#f59e0b' }
        ],
        samples: 9
      },
      {
        axis: 'region',
        region: coolRegion,
        stops: [
          { at: 0, color: '#1e3a8a' },
          { at: 1, color: '#38bdf8' }
        ],
        samples: 9
      }
    ]
  })
  const greenColors = perRegion.bands.map((b) => midColor(b.colors))
  const greenSpan = hueSpanOf(greenColors)
  assert.ok(greenSpan >= 25, '区域间色相跨度 ' + greenSpan.toFixed(1) + '° ≥ 25°')
  const greenDelta = meanChannelDelta(greenColors, [WARM_TARGET, COOL_TARGET])

  // 反例：一条窄色带管两个区域（收窄成单轴）
  const single = authoring['palette.ramp']({
    from: '#1e3a8a',
    to: '#2563eb',
    steps: 9,
    derivesFrom: 'theme.color.cool',
    bands: [
      {
        axis: 'x',
        stops: [
          { at: 0, color: '#1e3a8a' },
          { at: 1, color: '#2563eb' }
        ],
        samples: 9
      }
    ]
  })
  const redColor = midColor(single.bands[0]?.colors ?? [])
  const redColors = [redColor, redColor]
  const redSpan = hueSpanOf(redColors)
  assert.ok(redSpan < 25, '红：收窄成单轴后区域间跨度 ' + redSpan.toFixed(1) + '° < 25°')
  const redDelta = meanChannelDelta(redColors, [WARM_TARGET, COOL_TARGET])
  assert.ok(greenDelta <= redDelta, '平均色差不劣化：分区 ' + greenDelta.toFixed(2) + ' ≤ 收窄 ' + redDelta.toFixed(2))
  // 绝对色差没有正式阈值：这里只报读数，判据是「不劣化」，不是某个具体上限
  assert.ok(greenDelta > 0, '读数：分区方案的绝对平均色差 ' + greenDelta.toFixed(2) + '（上限待定标）')
})
