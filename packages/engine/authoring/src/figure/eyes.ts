import { fail } from '../errors.ts'
import { at, band, brush, oval, path, type Layer, type P, type Tone } from './cel.ts'
import { iris, lash, type IrisColor } from './iris.ts'

const expressions = ['calm', 'smile', 'focus', 'wink', 'closed', 'surprise'] as const
export interface Look {
  expression?: (typeof expressions)[number]
  yaw?: number
  gaze?: number
  lift?: number
  pupil?: number
  iris?: IrisColor
  print?: boolean
}
export interface View {
  look?: Look
  framing?: 'full' | 'face' | 'eye'
}
export function validateView(d: View) {
  if (d.framing !== undefined && !['full', 'face', 'eye'].includes(d.framing))
    fail('E_AUTHORING_EYE', '/framing', 'invalid framing')
  if (d.look === undefined) return
  const l = d.look
  if (
    !l ||
    (l.print !== undefined && typeof l.print !== 'boolean') ||
    typeof l !== 'object' ||
    Array.isArray(l) ||
    (l.expression !== undefined && !expressions.includes(l.expression)) ||
    (l.iris !== undefined && !['jade', 'sapphire', 'ruby'].includes(l.iris))
  )
    fail('E_AUTHORING_EYE', '/look', 'invalid expression or iris')
  const limits = { yaw: [-32, 32], gaze: [-1, 1], lift: [-1, 1], pupil: [0.6, 1.45] } as const
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const n = l[key]
    if (n !== undefined && (!Number.isFinite(n) || n < limits[key][0] || n > limits[key][1]))
      fail('E_AUTHORING_EYE', '/look/' + key, 'outside supported range')
  }
}
// 眼裂不足约 85 个像素时只保留色带和高光，避免网点混叠。
export const eyePitch = (d: View, scale: number) => (d.look?.print && scale >= 9 ? Math.max(3.75, scale * 0.077) : 0)
const rad = Math.PI / 180
export function sockets(look: Look, y: number) {
  const turn = Math.sin((look.yaw ?? 0) * rad)
  return ([-1, 1] as const).map((side) => {
    // 头部朝向与视线独立。远眼沿面部弧线压缩，近眼保留眼裂宽度。
    const far = Math.max(0, turn * side)
    const origin: P = [turn * 7.25 + side * 7.12 * Math.sqrt(1 - turn * turn), y + 0.48 * turn * side]
    return {
      side,
      origin,
      sx: side * (1 - 0.59 * far + 0.06 * Math.abs(turn)),
      sy: 1 - 0.16 * far,
      closed: look.expression === 'closed' || (look.expression === 'wink' && side === 1)
    }
  })
}
type Socket = ReturnType<typeof sockets>[number]
export function framing(d: View & { width: number; height: number }, y: number, angle: number) {
  if (!d.framing || d.framing === 'full') return
  const list = sockets(d.look ?? {}, y)
  const target = list.filter((e) => !e.closed).sort((a, b) => Math.abs(b.sx) - Math.abs(a.sx))[0] ?? list[0]!
  const single = d.framing === 'eye'
  const scale = Math.min(d.width / (single ? 13.6 : 48), d.height / (single ? 8.6 : 35))
  const offset = brush([], [0, 0], angle, scale).world(single ? target.origin : [0, y - 1.8])
  return { scale, center: [d.width / 2 - offset[0], d.height / 2 - offset[1]] as P }
}

// 眼裂由两条凸弧围成，允许眼睑与虹膜相切。逐半平面裁切后可直接沿用独立色块分块合成。
function clip(points: P[], window: P[]) {
  let input = points
  for (let i = 0; i < window.length && input.length; i++) {
    const [x, y] = window[i]!,
      [a, b] = window[(i + 1) % window.length]!
    const distance = ([u, v]: P) => (a - x) * (v - y) - (b - y) * (u - x)
    const output: P[] = []
    let last = input.at(-1)!,
      prev = distance(last)
    for (const point of input) {
      const d = distance(point)
      if (prev < 0 !== d < 0) {
        const t = prev / (prev - d)
        output.push([last[0] + t * (point[0] - last[0]), last[1] + t * (point[1] - last[1])])
      }
      if (d >= 0) output.push(point)
      last = point
      prev = d
    }
    input = output
  }
  return input
}
const dark = '#191528'
const line = '#4b2946'
const symmetric = (w: number[]) => w.map((v) => v * 0.5)
function eye(layers: Layer[], socket: Socket, look: Look, pixels: number) {
  const { side, origin, sx, sy, closed } = socket
  const q = brush(layers, origin, 0, sx / 100, sy / 100)
  const { expression = 'calm', gaze = 0, lift = 0, pupil = 1 } = look
  const joy = expression === 'smile' || expression === 'wink'
  const stern = expression === 'focus'
  const big = expression === 'surprise'
  const top = big ? 355 : stern ? 165 : joy ? 222 : 281
  const bottom = big ? 313 : joy ? 154 : stern ? 215 : 254
  const base = (t: number) => 77 - (stern ? 204 : 126) * t
  const arch = (t: number) => (4 * t * (1 - t)) ** 0.83
  const upper = (t: number): P => [-475 + 950 * t, base(t) + (closed ? (joy ? -130 : 110) : -top) * arch(t)]
  const lower = (t: number): P => [-475 + 950 * t, base(t) + bottom * arch(t)]
  const samples = (f: (t: number) => P) => Array.from({ length: 41 }, (_, i) => f(i / 40))
  const roof = samples(upper)
  const floor = samples(lower)
  const white = [...roof, ...floor.slice(1, -1).reverse()]
  const brow = big ? -570 : joy ? -494 : -465
  q.stroke(
    '#704553',
    [1, 47, 55, 3],
    path(
      [-397, brow + (stern ? 198 : 14)],
      [-212, brow - (stern ? 18 : 130), 154, brow - 128, 402, brow - (stern ? 140 : 12)]
    )
  )
  q.stroke(
    '#c67785',
    [1, 20, 1],
    roof.map(([x, y], i) => [x, y - 65 - arch(i / 40) * 25]),
    0.72
  )
  if (!closed) {
    q.fill(['#847592', '#eae5f6', '#fffbfb', '#fff2ef'], white)
    const center: P = [-28 + side * gaze * 131, -8 - lift * 80]
    const rx = big ? 245 : 274,
      ry = big ? 289 : 310
    // 保持光源方向一致，镜像眼裂时反向补偿虹膜局部横轴。
    const map = ([x, y]: P): P => [center[0] + (x * side * rx) / 233, center[1] + (y * ry) / 233]
    const paint = (color: string | string[], pts: P[], alpha = 1, tone?: Tone | Tone[]) => {
      const contour = clip(pts.map(map), white)
      if (contour.length >= 3) {
        q.fill(color, contour, alpha)
        if (look.print) layers.at(-1)!.screen = tone
      }
    }
    iris(
      {
        fill: (c, pts, _tone, a) => paint(c, pts, a, _tone),
        stroke: (c, w, pts, _tone, a) => paint(c, band(pts, symmetric(w)), a, _tone),
        ring: (c, w, pts) => paint(c, band(pts, [w / 2], [w / 2], true))
      },
      pupil * (big ? 1.05 : 1.28),
      look.iris,
      pixels < 45 ? 18 : pixels < 110 ? 42 : 86
    )
    // 明暗交界的细碎反光。小尺寸只保留大光斑，防止细节混叠成灰边。
    if (pixels > 60) {
      for (let i = 0; i < 25; i++) {
        const angle = i * 2.39
        const x = 171 * Math.cos(angle),
          y = 144 + 45 * Math.sin(angle * 3)
        if (x * x + y * y > 213 ** 2) continue
        const r = 1.6 + (4 * (i % 4)) / 3
        paint('#fffee3', oval(x, y, r, r * 0.82), 0.35 + (i % 5) * 0.12)
      }
    }
    q.fill('#281a49', [...roof, ...roof.map(([x, y], i): P => [x, y + 73 * arch(i / 40)]).reverse()], 0.15)
    if (look.print) layers.at(-1)!.screen = [0.29, 0, 0.65]
    q.stroke('#694154', [2, 12, 4, 20, 1], floor)
    q.stroke('#9c5664', [1, 24, 2], floor.slice(0, 9))
    q.stroke(
      '#fff9ee',
      [1, 19, 1],
      floor.slice(10, 27).map((p) => at(p, 0, 12))
    )
    for (let i = 0; i < 6; i++) {
      const t = 0.38 + i * 0.097,
        root = lower(t)
      const dx = 15 + i * 10
      q.stroke(line, ...lash(root, at(root, dx * 0.55, 4), at(root, dx, 19 + i * 6), 9 + i * 2))
    }
  }
  if (look.print) {
    q.fill('#e8a2ab', [...roof, ...roof.map(([x, y], i): P => [x, y - 120 * arch(i / 40)]).reverse()], 0.21)
    layers.at(-1)!.screen = [0.225, 0, 0.48]
    if (!closed) {
      q.fill('#f2a7bb', [...floor, ...floor.map(([x, y], i): P => [x, y + 63 * arch(i / 40)]).reverse()], 0.15)
      layers.at(-1)!.screen = [0.21, 0, 0.42]
    }
  }
  q.stroke(dark, [1, 43, closed ? 72 : 89, 73, closed ? 51 : 95, 24], roof)
  q.stroke(
    line,
    [1, 20, 1],
    roof.slice(4, 32).map((p) => at(p, 0, -32))
  )
  const end = upper(1)
  if (!closed) {
    q.stroke(dark, [49, 29, 4], floor.slice(33).reverse())
    q.fill(
      dark,
      path(
        upper(0.81),
        [446, end[1] - 3, 537, end[1] - 21, 618, end[1] - 113],
        [571, end[1] - 17, 478, end[1] - 8, ...lower(0.93)],
        [474, end[1] - 31, ...upper(0.81)]
      )
    )
  }
  q.stroke(dark, ...lash(upper(0.9), at(end, 55, 1), at(end, closed ? 85 : 116, closed ? -64 : -47), closed ? 38 : 61))
  const roots = [0.22, 0.41, 0.57, 0.69, 0.78, 0.84, 0.88, 0.924, 0.969]
  for (const [i, t] of roots.entries()) {
    const root = upper(t),
      dx = (t - 0.4) * 295,
      dy = -(38 + 55 * Math.sin(t * 2.3) + [0, 37, 21, 0, 42, 0, 5, 19, 0][i]!) * (closed ? 0.67 : 1)
    const tip = at(root, dx, dy + (t > 0.87 ? 54 : 0))
    q.stroke(dark, ...lash(root, at(root, dx * 0.78, dy * 0.12), tip, 19 + i * 4))
  }
  if (!closed)
    q.stroke(
      '#946277',
      [1, 12, 1],
      roof.slice(14, 22).map((p) => at(p, 0, -12)),
      0.73
    )
}
export function features(layers: Layer[], look: Look, y: number, mouth: number, pixels: number) {
  const q = brush(layers, [0, 0])
  const big = look.expression === 'surprise'
  const x = Math.sin((look.yaw ?? 0) * rad)
  const joy = look.expression === 'smile' || look.expression === 'wink'
  for (const socket of sockets(look, y)) {
    const [a, b] = socket.origin
    for (let i = 1; i <= 7; i++) q.fill('#ff8199', oval(a + socket.side, b + 4.12, 2 + i * 0.36, 0.5 + i * 0.26), 0.056)
    if (look.print) layers.at(-1)!.screen = [0.173, 0, 0.47]
    for (let i = -2; i <= 2; i++)
      q.stroke('#ce6d83', [0.02, 0.15, 0.02], path([a + i + 0.98, b + 3.45], [a + i + 0.25, b + 4.76]), 0.68)
    eye(layers, socket, look, pixels * Math.abs(socket.sx))
  }
  const n = brush(layers, [x * 10, y + (mouth - y) * 0.48])
  n.stroke('#ce8182', [0.01, 0.34, 0.04], path([0.1, -0.68], [-0.32, 0.1, -0.6, 0.21], [0.1, 0.54, 0.58, 0.18]))
  n.fill('#fffaf0', oval(-0.12, -0.42, 0.26, 0.19))
  const m = brush(layers, [x * 7, mouth], 0, 1 - 0.3 * Math.abs(x), 1)
  if (look.expression === 'surprise') {
    m.shape(['#79344c', '#fa9da4'], oval(0, 0.3, 1.24, 1.38), 0.24, '#913f5e')
  } else if (joy) {
    m.fill(['#8b3858', '#ff9297'], path([-2.67, -0.5], [0, 0.06, 2.67, -0.5], [0.75, 3.4, -1.37, 2.15, -2.67, -0.5]))
    m.fill('#fff7ee', path([-2.23, -0.3], [0, 0.18, 2.23, -0.3], [1.6, 0.62, -1.51, 0.8, -2.23, -0.3]))
    m.stroke('#a0465a', [0.03, 0.27, 0.07], path([-2.9, -0.57], [0, 0.08, 2.8, -0.5]))
  } else {
    m.stroke(
      '#a44c5b',
      [0.03, 0.37, 0.05],
      path([-2.13, 0], [-0.45, look.expression === 'focus' ? -0.72 : 0.85, 2.13, -0.16])
    )
  }
  m.stroke(
    '#fffaff',
    [0.04, 0.28, 0.05],
    path([-0.92, joy || big ? 2.1 : 1], [0.35, joy || big ? 2.22 : 1.1, 0.86, joy || big ? 2.05 : 1])
  )
}
