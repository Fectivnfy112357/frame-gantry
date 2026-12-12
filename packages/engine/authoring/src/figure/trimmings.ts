import { at, brush, oval, path, type Layer, type P } from './cel.ts'
import { dist, lerp } from './study-rig.ts'

export const dark = '#171b36',
  line = '#35395d',
  pearl = '#f7fbff',
  shade = '#8c92b4'
export const linen = ['#fffaff', '#e0e7f4', '#acb7d3']
export const complexion = ['#e8ccdb', '#fff1e9', '#ffebe3', '#eaa9b7']
export const satin = ['#43456d', '#1a1e3f', '#242850', '#121633']
export const numberOf = (n: number, density: number) => Math.max(2, Math.round(n * density))
export const arc = (spine: P[]) => {
  const lengths = [0]
  for (let i = 1; i < spine.length; i++) lengths.push(lengths[i - 1]! + dist(spine[i - 1]!, spine[i]!))
  const length = lengths.at(-1)!
  const point = (t: number) => {
    const u = Math.min(1, Math.max(0, t)) * length
    let i = 1
    while (i < lengths.length - 1 && lengths[i]! < u) i++
    return lerp(spine[i - 1]!, spine[i]!, (u - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]! || 1))
  }
  return { length, point }
}
// 走向由缝线切向决定，正负幅宽控制翻折方向。每个波谷共享相邻两枚褶的端点。
export function lace(layers: Layer[], seam: P[], breadth: number, pitch: number, density: number, dim = false) {
  const { length, point } = arc(seam)
  const n = numberOf(length / pitch, density)
  const q = brush(layers, [0, 0])
  const offset = (u: number, h: number): P => {
    const a = point(u - 0.23 / n),
      b = point(u + 0.23 / n),
      k = (breadth * h) / (dist(a, b) || 1)
    return at(point(u), (a[1] - b[1]) * k, (b[0] - a[0]) * k)
  }
  q.stroke(dim ? '#838fb8' : '#8f99be', 1.3, seam)
  for (let i = 0; i < n; i++) {
    const p = (v: number, h: number) => offset((i + v) / n, h * (0.88 + 0.21 * Math.sin(i * 4.1)))
    const rim = path(p(-0.07, 0.7), [...p(0.25, 1.29), ...p(0.83, 1.16), ...p(1.08, 0.67)])
    const pleat = path(p(0.06, -0.22), [...p(0.2, 0.3), ...rim[0]!], ...rim.slice(1), [
      ...p(0.82, 0.4),
      ...p(0.98, -0.17)
    ])
    q.shape(dim ? ['#a2aed2', '#e5eafa', '#8e9ec4'] : ['#e4edfb', '#f7f9ff', '#c5cfe4'], pleat, 0.2, shade)
    q.fill(dim ? '#656ea1' : '#9297b9', path(p(0.75, 0), p(0.9, 0.79), p(0.53, 0.47)), 0.42)
    q.stroke(pearl, [0.1, 0.65, 0.07], rim, 0.97)
    if (density >= 0.9) {
      q.stroke('#6f7da9', [0.15, 0.52, 0.07], path(p(0.2, 0.02), [...p(0.19, 0.45), ...p(0.02, 0.76)]), 0.66)
      q.fill(pearl, oval(...p(0.48, 0.72), 0.45, 0.41))
    }
  }
  q.stroke(dim ? '#bdcbea' : pearl, 0.68, seam)
}
export function knot(layers: Layer[], pos: P, size: number, angle: number) {
  const q = brush(layers, pos, angle, size)
  for (const side of [-1, 1]) {
    const b = brush(layers, pos, angle, side * size, size)
    b.shape(satin, path([0, 0], [4, 1, 4, 6, 8, 7], [4, 7], [3, 9], [2, 4, 0, 3]), 0.24)
    b.shape(['#535571', dark, '#272947'], path([0, -0.4], [3, -3, 6, -5, 6, -2], [6, 2, 8, 6, 0, 1]), 0.32)
    b.stroke('#9796b5', [0.1, 0.7, 0.08], path([1, 0], [5, -1, 5, -2]), 0.57)
    b.fill('#0d1025', path([1, 0.2], [6, 0.1, 5, 2], [3, 0.2, 1, 0.2]))
  }
  q.shape(['#8892b0', dark], oval(0, 0, 1.8, 1.67), 0.3)
  q.fill(pearl, oval(-0.6, -0.62, 0.54, 0.33))
}
