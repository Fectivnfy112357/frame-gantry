import { at, brush, oval, path, type Layer, type P } from './cel.ts'
import type { Form } from './head-form.ts'

const wine = '#512432',
  ink = '#391f30'
export function lid(layers: Layer[], f: Form, e: Form['eyes'][number]) {
  const { s, span, open, brow } = e
  const q = brush(layers, e.at, 0, (s * span) / 100, span / 100)
  const closed = f.mood === 'rest',
    smile = f.mood === 'joy',
    low = f.mood === 'thoughtful'
  const h = (open / span) * 100 * (low ? 0.7 : smile ? 0.84 : 1)
  const arc = (t: number) => Math.pow(4 * t * (1 - t), 0.78)
  const high = (t: number) => 2 - 9 * t + (closed ? 12 : -h * 0.5) * arc(t) * (1.04 - 0.12 * t)
  const base = (t: number) => 2 - 9 * t + h * 0.47 * arc(t)
  const pts = (fn: (x: number) => number) => Array.from({ length: 49 }, (_, i): P => [(100 * i) / 48 - 50, fn(i / 48)])
  const a = pts(high),
    b = pts(base)
  const by = (-brow / span) * 100
  q.stroke('#824039', [0.2, 4.6, 5, 0.2], path([-46, by + (low ? 14 : 4) + 11], [-23, by - 4, 12, by - 5, 48, by + 11]))
  q.stroke(
    '#c97668',
    [0.05, 2.2, 0.1],
    a.slice(4, 42).map(([x, y]) => [x, y - 10]),
    0.75
  )
  if (!closed) {
    q.fill(['#ae7790', '#eee2ed', '#fffeee', '#fff2de'], [...a, ...b.slice(1, -1).reverse()])
    const cx = -6 + s * f.gaze * 14,
      cy = -7 + (low ? 4 : 0),
      rx = 33.7,
      ry = 39
    // 每列求虹膜椭圆和上下睑交集，光源始终来自画面左上。
    function lens(r: number, colors: string[], x = cx, y = cy) {
      const top: P[] = [],
        bottom: P[] = []
      for (let j = 0; j <= 80; j++) {
        const t = (j - 40) / 40,
          X = x + rx * r * t,
          u = (X + 50) / 100
        if (u < 0 || u > 1) continue
        const d = ry * r * Math.sqrt(1 - t * t),
          m = Math.max(y - d, high(u)),
          n = Math.min(y + d, base(u))
        if (n > m) {
          top.push([X, m])
          bottom.push([X, n])
        }
      }
      if (top.length > 1) q.fill(colors, [...top, ...bottom.reverse()])
    }
    lens(1, [ink, '#582336', '#61223a'])
    lens(0.92, ['#311e34', '#662b32', '#b35124', '#ff9e36', '#ffe78b'])
    lens(0.73, ['#492134', '#82352a', '#eb7628', '#ffd658'])
    for (let i = 0; i < 28; i++) {
      const theta = i * 2.399,
        dx = Math.cos(theta),
        dy = Math.sin(theta),
        x = cx + dx * 26,
        y = cy + dy * 28
      if (y > high((x + 50) / 100) + 2 && y < base((x + 50) / 100) - 2)
        q.stroke(i % 3 ? '#9e3f29' : '#ffed90', [0.1, 1.9, 0.05], path([cx + dx * 13, cy + dy * 16], [x, y]), 0.66)
    }
    lens(0.49, ['#27182c', '#4b202d', '#8c3525'])
    for (let i = 0; i < 17; i++) {
      const theta = 0.42 + i * 0.141,
        dx = Math.cos(theta),
        dy = Math.sin(theta)
      const x = cx + dx * 24,
        y = cy + dy * 27
      if (y < base((x + 50) / 100) - 2)
        q.stroke(i % 3 ? '#ffef93' : '#fff8d3', [0.02, 1.55, 0.01], path([x - dx * 5, y - dy * 5], [x, y]), 0.81)
    }
    for (let i = 0; i < 21; i++) {
      const ang = 0.38 + (2.37 * i) / 20,
        r = 0.7 + 0.19 * Math.sin(i * 1.71)
      const x = cx + rx * r * Math.cos(ang),
        y = cy + ry * r * Math.sin(ang)
      if (y < base((x + 50) / 100) - 2 && y > high((x + 50) / 100) + 2)
        q.fill(i % 3 ? '#fff29a' : '#e57830', oval(x, y, 0.7 + (i % 4) * 0.31, 1.3), 0.95)
    }
    const upper = a.slice(2, -2)
    q.fill(
      '#382039',
      [...upper, ...upper.map(([x, y], i): P => [x, y + 10 * Math.sin((Math.PI * i) / (upper.length - 1))]).reverse()],
      0.22
    )
    for (const [dx, dy, r] of [
      [-14, -6, 7.7],
      [-4, -1, 2.4],
      [14, 11, 3.4],
      [8, 16, 1.4]
    ] as const) {
      const x = cx + dx * s,
        y = cy + dy,
        t = (x + 50) / 100
      if (y > high(t) + r && y < base(t) - r) q.fill('#fffef1', oval(x, y, r, r * 0.88), 0.97)
    }
    q.stroke(
      '#f6a970',
      [0.1, 1.5, 0.01],
      b.slice(12, 35).map(([x, y]) => [x, y + 2])
    )
    q.stroke('#97524f', [0.3, 1.5, 0.4, 2.8], b)
    q.stroke(
      '#fffdf5',
      [0, 2.4, 0],
      b.slice(8, 29).map((p) => at(p, 0, 2))
    )
    for (let i = 0; i < 4; i++) {
      const [x, y] = b[29 + i * 4]!
      q.stroke(wine, [2.6, 0.1], path([x, y], [x + 2, y, x + 4 + i, y + 4.2]))
    }
  }
  q.stroke(ink, [0.3, 6.2, 11.4, 12.6, 7.4], a)
  q.fill(
    ink,
    path(a[31]!, [39, high(0.8) - 10, 51, -9, 67, -21], [59, -8, 55, -6, 49, -4], [39, high(0.88) - 3, ...a[31]!])
  )
  for (let j = 0; j < 7; j++) {
    const [x, y] = a[20 + j * 4]!,
      dx = 3 + j * 1.58
    q.stroke(ink, [0.65 + j * 0.83, 1.75, 0.04], path([x, y], [x + dx * 0.69, y - 3, x + dx, y - (j % 2 ? 13 : 9)]))
  }
  q.stroke('#b46357', [0.1, 1.8, 0.1], a.slice(1, 17))
}
export function features(l: Layer[], f: Form) {
  const q = brush(l, [0, 0])
  q.shape(['#e4957d', '#f8c1a7', '#ffebd3', '#fff0d9', '#ffe5cb'], f.face, 0.79, '#883947')
  for (const e of f.eyes) {
    const s = e.s
    const jaw = f.cheek(s)
    const x0 = 50 * s
    q.fill(
      '#e8826c',
      path(
        [x0 * 0.99, -3],
        [x0 * 0.96, 20, jaw[0] + s * 6, 29, ...jaw],
        [jaw[0] + s * 4, 25, x0 * 0.82, 15, x0 * 0.83, -4]
      ),
      0.18
    )
    const [x] = e.at
    const cheek = brush(l, [x * 0.88 + f.u * 0.12, 16], 0, e.span / 25, 1)
    for (let i = 0; i < 16; i++) cheek.fill('#fc655e', oval(0, 0, 3 + i * 0.73, 1.9 + i * 0.51), 0.019)
    for (let j = -2; j < 3; j++)
      cheek.stroke('#e88275', [0.02, 0.39, 0.01], path([j * 2 + 1, -2], [j * 2 - 0.8, 1.3]), 0.64)
    cheek.fill('#fffaf0', oval(-4, -1, 0.89, 0.5))
    cheek.fill('#fffaf0', oval(-1, 0.1, 0.48, 0.38))
    lid(l, f, e)
  }
  const n = brush(l, f.nose)
  n.fill(['#ffd7b9', '#eb9174'], path([-0.17 * f.u, -6], [f.u * 0.19, 0.1], [1, 1.4, 2.2, 1.1]), 0.69)
  n.stroke('#aa5054', [0.01, 0.71, 0.06], path([-1.7, -0.8], [-1.7, 0.5, 0.5, 0.77]))
  n.fill('#fffef0', oval(-0.5, -1.8, 0.84, 0.62))
  lips(l, f)
}
export function lips(l: Layer[], f: Form) {
  const m = brush(l, f.mouth, 0, 1 - 0.009 * Math.abs(f.u), 1)
  const smile = f.mood === 'joy',
    low = f.mood === 'thoughtful'
  if (smile) {
    const p = path([-11, -2], [-4, 0.6, 5, -0.3, 11, -3], [5, 8, -4, 8, -11, -2])
    m.shape(['#852a3c', '#e8625b', '#ffad86'], p, 0.45, '#a34745')
    m.fill('#fff8df', path([-9, -1.4], [0, 0.4, 9, -2], [5, 1.7, -6, 1.8, -9, -1.4]))
  } else {
    m.fill('#f39780', path([-7, 0], [-2, 2, 4, 0.1, 7, -0.2], [3, 3.2, -3, 3.8, -7, 0]), 0.48)
    m.fill('#ffceaf', oval(0.5, 1.8, 4.3, 0.83), 0.4)
    m.stroke(
      '#a73c46',
      [0.1, 0.82, 0.41, 0.75, 0.04],
      path([-8, low ? 1 : -0.3], [-3, low ? -1 : 1.4, 2, low ? 0 : 1.5, 8, low ? 1 : -1.4])
    )
  }
  m.stroke('#fffef1', [0.1, 1, 0.05], path([-3, smile ? 6.8 : 2.4], [0, smile ? 7.4 : 2.8, 2, smile ? 6.5 : 2]))
}
