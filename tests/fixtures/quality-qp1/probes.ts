/**
 * QP1-04 的可见行为探针（冻结验收的候选侧那一半）。
 *
 * 探针只读**合成画幅**上的采样点，不读实现、不读 SVG、不看文件名；因此同一份探针能分别跑在
 * 候选声明路径与旧侧实装上。坐标是设计空间（320×180），映射按 contain 规约。
 * 唯一产源：runner（作者自检）与 CT-QP1-04 都从这里读，避免两份断言漂移。
 */
export type Sample = (x: number, y: number) => readonly [number, number, number]

const BG = [16, 24, 32] as const
const PAPER = [244, 244, 244] as const
const GOLD = [255, 170, 34] as const
const TEAL = [85, 238, 221] as const

export function designMapper(width: number, height: number) {
  const s = Math.min(width / 320, height / 180)
  const x0 = (width - 320 * s) / 2
  const y0 = (height - 180 * s) / 2
  return (x: number, y: number): [number, number] => [Math.floor(x0 + s * x), Math.floor(y0 + s * y)]
}

/** 返回失败说明数组（空 = 全部通过）。每个探针一个原子主题，便于把返工归到具体原子。 */
type Rgb = readonly [number, number, number]
export function visibleFailures(sample: Sample, delivery: string, pixel: (x: number, y: number) => Rgb = () => [0, 0, 0]): string[] {
  const out: string[] = []
  const eq = (id: string, at: [number, number], want: readonly [number, number, number]) => {
    const got = sample(at[0], at[1])
    if (got[0] !== want[0] || got[1] !== want[1] || got[2] !== want[2]) out.push(id + ' want ' + want.join(',') + ' got ' + got.join(','))
  }
  eq('panel-solid', [20, 24], PAPER)
  eq('panel-hole', [50, 44], BG)
  eq('ring-center', [117, 45], BG)
  eq('ring-body', [135, 45], GOLD)
  eq('dash-on', [155, 30], TEAL)
  eq('dash-gap', [165, 30], BG)
  eq('clip-outside', [17, 120], BG)
  const linearLeft = sample(215, 28)
  const linearRight = sample(299, 28)
  // 线性渐变左端是蓝、右端是金：蓝通道必须左高右低（与 CT-QP1-01 的既有断言同向）
  if (!(linearLeft[2] > linearRight[2])) out.push('linear-gradient blue channel not higher on the left')
  const radialIn = sample(258, 45)
  const radialOut = sample(258, 23)
  if (!(radialIn[1] > radialOut[1])) out.push('radial-highlight centre not brighter than rim')
  eq('glyph-cell', [29, 80], PAPER)
  let water = 0
  for (let y = 103; y < 149; y++) for (let x = 25; x < 292; x += 3) if (sample(x, y)[1] > 100) water++
  if (!(water > 0)) out.push('water-lanes invisible')
  if (delivery === 'variant') {
    const bar = pixel(180, 120)
    if (bar[0] !== BG[0] || bar[1] !== BG[1] || bar[2] !== BG[2]) out.push('portrait letterbox not background: ' + bar.join(','))
  }
  return out
}
