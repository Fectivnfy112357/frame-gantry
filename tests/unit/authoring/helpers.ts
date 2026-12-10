/**
 * authoring 单测的诊断工具（不是夹具、不进仓库的参考数据）。
 *
 * 为什么掩码与轮廓跟踪写在测试里而不是包里：N2 的参考只在**诊断期**读（账本 ws-8eb7fc4766），
 * 生产链路只有一条「声明 → 求解 → 呈现」；把「掩码 → 轮廓」放进 authoring 就等于给复刻开第二个入口。
 * 这里生成的是**程序化参考**（blob），不是任何答案数据。
 */
import type { Poly, Pt } from '../../../packages/engine/authoring/src/types.ts'

export function square(x: number, y: number, w: number, h: number): Poly {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h }
  ]
}

export function polygonArea(poly: readonly Pt[]): number {
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Pt
    const b = poly[(i + 1) % poly.length] as Pt
    s += a.x * b.y - b.x * a.y
  }
  return Math.abs(s) / 2
}

export function inside(p: Pt, poly: readonly Pt[]): boolean {
  let ins = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt
    const b = poly[j] as Pt
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) ins = !ins
  }
  return ins
}

/** 格心覆盖：格 (x,y) 被填 ⇔ 它的中心 (x+0.5, y+0.5) 在轮廓内。 */
export function maskOf(poly: readonly Pt[], n: number): Set<string> {
  const out = new Set<string>()
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (inside({ x: x + 0.5, y: y + 0.5 }, poly)) out.add(x + ',' + y)
  }
  return out
}

/** Moore 邻域轮廓跟踪：把掩码边界转成**有序**轮廓（无序点集做 DP 会得到锯齿，这不是拟合器的错）。 */
export function traceMask(mask: Set<string>, n: number): Poly {
  const has = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < n && y < n && mask.has(x + ',' + y)
  let start: [number, number] | null = null
  for (let y = 0; y < n && !start; y++) {
    for (let x = 0; x < n; x++) {
      if (has(x, y)) {
        start = [x, y]
        break
      }
    }
  }
  if (!start) return []
  const dirs = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1]
  ]
  const out: Poly = []
  let [cx, cy] = start
  let dir = 6
  let guard = 0
  do {
    out.push({ x: cx + 0.5, y: cy + 0.5 })
    let found = false
    for (let k = 0; k < 8; k++) {
      const d = (dir + 6 + k) % 8
      const nx = cx + (dirs[d] as number[])[0]!
      const ny = cy + (dirs[d] as number[])[1]!
      if (has(nx, ny)) {
        dir = d
        cx = nx
        cy = ny
        found = true
        break
      }
    }
    if (!found) break
  } while ((cx !== start[0] || cy !== start[1]) && guard++ < n * n * 4)
  return out
}

export function iouOf(a: Set<string>, b: Set<string>): { iou: number; onlyA: number; onlyB: number; inter: number } {
  let inter = 0
  for (const c of a) if (b.has(c)) inter += 1
  return { iou: inter / (a.size + b.size - inter), onlyA: a.size - inter, onlyB: b.size - inter, inter }
}

/** 程序化参考：带低频摆动的圆（不是任何外部答案数据）。 */
export function blob(cx: number, cy: number, r: number, wobble: number): Poly {
  const pts: Poly = []
  for (let i = 0; i < 96; i++) {
    const t = (i / 96) * Math.PI * 2
    const rr = r * (1 + wobble * Math.sin(3 * t) + 0.12 * Math.sin(5 * t + 1))
    pts.push({ x: cx + rr * Math.cos(t), y: cy + rr * Math.sin(t) })
  }
  return pts
}

export function hueOfHex(hex: string): number {
  const v = parseInt(hex.slice(1), 16)
  const r = (v >> 16) & 255
  const g = (v >> 8) & 255
  const b = v & 255
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  if (max === min) return 0
  const d = max - min
  if (max === rn) return (((gn - bn) / d + (gn < bn ? 6 : 0)) / 6) * 360
  if (max === gn) return (((bn - rn) / d + 2) / 6) * 360
  return (((rn - gn) / d + 4) / 6) * 360
}

export function hueSpanOf(hexes: readonly string[]): number {
  const hues = hexes
    .map(hueOfHex)
    .map((h) => ((h % 360) + 360) % 360)
    .sort((a, b) => a - b)
  if (hues.length < 2) return 0
  let best = 360 - ((hues[hues.length - 1] as number) - (hues[0] as number))
  for (let i = 1; i < hues.length; i++) best = Math.max(best, (hues[i] as number) - (hues[i - 1] as number))
  return 360 - best
}

export function onGrid(points: readonly Pt[]): boolean {
  return points.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))
}

export function meanChannelDelta(a: readonly string[], b: readonly string[]): number {
  let sum = 0
  a.forEach((hex, i) => {
    const va = parseInt(hex.slice(1), 16)
    const vb = parseInt(b[i]?.slice(1) as string, 16)
    const dr = Math.abs(((va >> 16) & 255) - ((vb >> 16) & 255))
    const dg = Math.abs(((va >> 8) & 255) - ((vb >> 8) & 255))
    const db = Math.abs((va & 255) - (vb & 255))
    sum += Math.max(dr, dg, db)
  })
  return sum / a.length
}
