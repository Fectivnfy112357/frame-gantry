import { brush, path, band, at, oval, type P, type Layer } from './cel.ts'
import { envelope, type Form } from './head-form.ts'
const shade = '#532339',
  shadow = ['#822f3b', '#581f35', '#311c32', '#6b2e40']
const copper = ['#c25740', '#e77846', '#a93930', '#702034', '#e5653a']
const silk = ['#b54036', '#ec8343', '#b94227', '#802635', '#f48c50']
const rim = '#ffcd86'
type Brush = ReturnType<typeof brush>
export function curl(q: Brush, p: P[], w: number, lit: boolean, depth = 1) {
  const ribbon = band(
    p,
    [w * 0.18, w * 0.84, w, w * 0.65, w * 0.32, 0.01],
    [w * 0.12, w * 0.63, w * 0.89, w * 0.45, w * 0.38, 0]
  )
  q.fill(depth > 0 ? (lit ? silk : copper) : shadow, ribbon)
  const left = ribbon.slice(0, p.length),
    right = ribbon.slice(p.length)
  q.stroke(shade, [0.06, 0.55, 0.95, 0.09], left, 0.86)
  q.stroke(shade, [0.1, 0.85, 0.58, 0.02], right, 0.85)
  for (const k of [-0.7, -0.43, 0.08, 0.62, 0.76]) {
    const edge = k < 0 ? left : [...right].reverse()
    const line = p.map(([x, y], i): P => [x + (edge[i]![0] - x) * Math.abs(k), y + (edge[i]![1] - y) * Math.abs(k)])
    q.stroke(
      k < 0 ? '#692134' : rim,
      [0.02, k === 0.62 ? 0.85 : 0.32, 0.09, 0.47, 0.01],
      line,
      k === 0.62 ? 0.58 : 0.35
    )
  }
  q.stroke(rim, [0.01, 0.65, 0.01], right.slice(0, Math.ceil(right.length * 0.49)), 0.9)
}
export function behind(l: Layer[], f: Form) {
  const start = l.length
  const q = brush(l, [0, 0]),
    wind = f.wind * 29
  const a = f.arc(-1),
    b = f.arc(1)
  const [x, y] = b.at(-1)!
  q.shape(
    shadow,
    [
      ...a.reverse(),
      ...b.slice(1),
      ...path(
        [x, y],
        [x + 4, 86, wind + 68, 87, wind + 43, 85],
        [wind + 21, 99, wind - 42, 68, wind - 66, 89],
        [wind - 45, 81, -69, 60, ...a[0]!]
      ).slice(1)
    ],
    0.9,
    shade
  )
  for (const s of [-1, 1]) {
    const [x] = f.edge(s, 3)
    for (let i = 0; i < 6; i++) {
      const end: P = [x + wind * 0.63 + s * (13 * Math.sin(i * 2.4) - 13), 63 + i * 7]
      const c = path(
        [x - s * (15 + 3 * i), -56 + i * 3],
        [x + s * (16 - i * 6), -3, end[0] - s * 26, end[1] - 19, ...end],
        [end[0] + s * 17, end[1] + 12, end[0] + s * 29 + wind * 0.82, end[1] - 11 - i]
      )
      curl(q, c, 10 - i * 0.74, i % 2 === 0, i < 3 ? 1 : -1)
    }
  }
  for (const s of [-1, 1]) {
    for (let j = 0; j < 4; j++) {
      const t = s * (38 + j * 7)
      const p = path([t, -4], [t - s * 9, 56, t + s * 14 + wind, 76, t - s * 6 + wind, 98])
      q.stroke(j % 2 ? '#ce5c3a' : '#391530', [0.1, 2.4, 0.45, 1.4, 0.1], p, 0.53)
    }
  }
  for (const layer of l.slice(start)) layer.contour = layer.contour.map((p) => envelope(f, p))
}
export function front(l: Layer[], f: Form) {
  const start = l.length
  const q = brush(l, [0, 0]),
    { u, top, part, wind, back } = f
  const a = f.arc(-1).reverse(),
    b = f.arc(1)
  const cover = path(
    b.at(-1)!,
    [58, 39, 51 + u * 0.4, 2],
    [50 + u * 0.5, -25, 32 + u, -43, 18 + u, -45],
    [u, -48, -30 + u, -28, -43 + u * 0.6, -18],
    [-50 + u * 0.48, -8, -49 + u * 0.44, 38, ...a[0]!]
  )
  const cap = [...a, ...b.slice(1), ...cover.slice(1)]
  q.shape(['#ab3a33', '#de5e31', '#db6b37', '#852032', '#462032'], cap, 0.9, shade)
  q.stroke('#ffca73', [0.08, 1.65, 0.2, 0.56, 0.01], [...a, ...b.slice(1)])
  for (const s of [-1, 1]) {
    const [x] = f.edge(s, 3),
      ear = f.ear(s)
    if (s * u < 4) {
      const e = brush(l, ear, -s * 14, s, 1)
      const rim = path([-3, -1], [-2, -13, 11, -15, 9, -4], [8, 2, 5, 10, 1, 10], [-2, 10, -4, 8, -4, 7])
      e.fill(['#ffe4bc', '#f6a17f', '#ffdfb7'], rim)
      e.stroke('#8e3e47', [0.03, 0.78, 0.88, 0.72, 0.05], rim)
      e.stroke('#cc645a', [0.2, 1.4, 0.15], path([1, -3], [5, -13, 11, -7, 4, 1], [2, 3, 4, 6]))
      e.fill('#b94140', oval(1, 1, 2, 3), 0.39)
    }
    const side = path(
      part,
      [back + s * 54, -top * 0.93, x + s * 13, -45, x - s * 7, 7],
      [x - s * 22, 50, x + wind * 19, 76, x + s * 18 + wind * 25, 65]
    )
    curl(q, side, 10, s > 0)
    const fore = path(
      [back + 13, -top * 0.78],
      [back + s * 36, -top * 0.87, ear[0] + s * 31, -53, ear[0] + s * 19, 3],
      [ear[0] + s * 10, 43, ear[0] + s * 29, 67, ear[0] - s * 20 + wind * 19, 83]
    )
    curl(q, fore, 8.4, s < 0)
    q.stroke(shade, [0.02, 0.62, 0.01], path([x, -48], [x + s * 26, -8, x - s * 19, 41, x + s * 18 + wind * 38, 58]))
    q.stroke('#b03e2b', [0.05, 0.7, 0.08], path([x, -19], [x + s * 25, 30, x - s * 21, 89, x + s * 24 + wind * 31, 87]))
    const temple = path(
      [part[0], part[1] + 5],
      [u + s * 40, -62, u + s * 55, -36, u * 0.75 + s * 45.5, -2],
      [u * 0.7 + s * 38, 17, u * 0.56 + s * 33 + wind * 5, 46, u * 0.45 + s * 54 + wind * 9, 65]
    )
    q.stroke(
      '#6f1f34',
      [0.2, 9.5, 5.1, 0.1],
      temple.map((p) => at(p, -s * 2, 0.7)),
      0.18
    )
    curl(q, temple, 4, true)
    const sweep = path(
      [x - s * 14, -42],
      [x - s * 2, 11, x - s * 23, 42, x - s * 11, 62],
      [x - s * 6, 79, x + s * 18, 85, x + s * 26 + wind * 31, 60]
    )
    curl(q, sweep, 5.3, s > 0)
    q.stroke(
      '#783441',
      [0.05, 0.65, 0.05],
      temple.map((p, i) => at(p, -s * 5 * Math.sin((i / temple.length) * 2.9), 1))
    )
  }
  // 每束刘海落在额头采样线附近。两边的发根共用偏分点。
  const fringe = (i: number, shift: number, fall: number, w: number, sweep: number, lit: boolean) => {
    const t = at(f.fringe(i), shift, fall)
    const p = path(at(part, sweep * 0.13, 1), [
      part[0] + sweep * 0.92,
      -top * 0.92,
      t[0] - sweep * 0.12 + Math.sin(sweep) * 7,
      t[1] - 12,
      ...t
    ])
    q.stroke(
      '#982e30',
      [0.05, w * 1.67, w * 1.24, 0.1],
      p.map((p) => at(p, 1.3, 2.65)),
      0.23
    )
    curl(q, p, w, lit)
  }
  fringe(0, -16, 26, 9, -73, false)
  fringe(0, -16, 10, 11, -56, true)
  fringe(0, -8, 8, 10, -43, false)
  fringe(1, -4, -1, 8, -35, true)
  fringe(1, -11, 4, 3, -34, false)
  fringe(2, -3, 9, 9, -31, true)
  fringe(2, 4, -3, 6, -14, false)
  fringe(3, -5, 8, 3, -10, true)
  fringe(4, 18, 7, 9, 19, false)
  fringe(4, 9, -2, 8, 16, true)
  fringe(3, 5, 4, 7, -2, true)
  for (const s of [-1, 1]) {
    const p = path(part, [back + 12 * s, -top * 1.04, back + 52 * s, -top * 0.88, back + 64 * s, -top * 0.57])
    q.stroke('#b4462c', [0.2, 6.2, 0.1], p, 0.7)
    for (let i = 0; i < 5; i++) {
      const light = path(at(part, -2 * i, 0), [
        back + 14 * s,
        -top * (0.97 + i * 0.011),
        back + 54 * s,
        -top * 0.87 + i,
        back + 64 * s,
        -top * 0.54 + i * 2
      ])
      q.stroke(i % 2 ? '#8a2734' : '#ffb25f', [0.03, 0.54, 0.08, 0.21, 0.02], light, 0.52)
    }
  }
  for (let i = -11; i <= 11; i++) {
    const s = Math.sign(i),
      z = i / 11
    const x = back + z * 60
    const line = path(
      [back + 15, -top + 14],
      [x, -top + 7 + 23 * z * z, x + 12 * s, -top * 0.54, x + 5 * s, -top * 0.39 + 12 * z * z]
    )
    q.stroke(i % 3 === 0 ? '#ffe9a6' : '#7f2635', [0.02, 0.44, 0.09, 0.01], line, 0.55)
    const y = -top * 0.54 + z * z * 13 + Math.sin(i * 2) * 1.3
    q.fill(
      i % 4 ? '#ffc26a' : '#ffe79b',
      path([x - 2, y + 1], [x + 4, y - 2.5], [x + 2 - s * 2, y + 1], [x - 3, y + 2 + (i % 4) * 1.13]),
      0.52
    )
  }
  q.stroke('#923a30', [0.05, 1.2, 0.04], path(part, [back - 3, -top - 12, back - 41, -top - 8, back - 43, -top + 4]))
  q.stroke(
    '#953327',
    [0.01, 0.74, 0.12],
    path(at(part, 4, 1), [back + 21, -top - 19, back + 60, -top, back + 49, -top + 9])
  )
  for (const layer of l.slice(start)) layer.contour = layer.contour.map((p) => envelope(f, p))
}
export function jewels(l: Layer[], f: Form) {
  const side = 1
  const [x, y] = f.ear(side)
  const q = brush(l, [x + side * 1.8, y + 6], -f.tilt)
  const gold = ['#ffffc2', '#ffb33a', '#a85023', '#fff69a']
  if (f.u < 4) {
    q.shape(gold, oval(0, 0, 2.3, 2.3), 0.59, shade)
    q.stroke('#ab5423', 1, path([0, 1], [0.1, 17]))
    q.stroke('#ffdf83', 0.47, path([-0.2, 1], [-0.2, 17]))
    q.shape(gold, path([0, 7], [4, 15], [0, 25], [-4, 15]), 0.59, shade)
    q.shape(['#05444f', '#00898c', '#65efe0'], path([0, 10], [2.7, 15], [0, 22], [-2.7, 15]), 0.41, shade)
    q.fill('#fffde2', oval(-1, 15, 0.65, 1.5))
  }
  const pin = brush(l, [f.back + side * 51, -f.top * 0.33], -side * 22, side, 1)
  for (const i of [-1, 1]) {
    pin.stroke(shade, 2.7, path([-11, 4 * i], [9, -4 * i]))
    pin.stroke(gold, 1.64, path([-11, 4 * i], [9, -4 * i]))
  }
  for (let i = 0; i < 5; i++) {
    const petal = brush(l, pin.world([2, 0]), i * 72)
    petal.shape(['#fffdd0', '#ffad54', '#9d4824'], path([0, 0], [-8, -7, 5, -12, 0, 0]), 0.38, shade)
  }
  pin.shape('#0b7178', oval(2, 0, 2.35, 2.35), 0.69, '#ffe189')
}
