import { layout, shell, isProfile, type Fit, type Profile } from './face-layout.ts'
import { fail } from '../errors.ts'
import { at, band, brush, oval, path, type Layer, type P, type Tone } from './cel.ts'
import { iris, lash, type IrisColor } from './iris.ts'

const expressions = ['calm', 'smile', 'focus', 'wink', 'closed', 'surprise'] as const
export interface Look {
  profile?: Profile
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
  framing?: 'full' | 'head' | 'face' | 'eye'
}
export function validateView(d: View) {
  if (d.framing !== undefined && !['full', 'head', 'face', 'eye'].includes(d.framing))
    fail('E_AUTHORING_EYE', '/framing', 'invalid framing')
  if (d.look === undefined) return
  const l = d.look
  if (
    !l ||
    (l.print !== undefined && typeof l.print !== 'boolean') ||
    typeof l !== 'object' ||
    Array.isArray(l) ||
    (l.profile !== undefined && !isProfile(l.profile)) ||
    (l.expression !== undefined && !expressions.includes(l.expression)) ||
    (l.iris !== undefined && !['jade', 'sapphire', 'ruby'].includes(l.iris))
  )
    fail('E_AUTHORING_EYE', '/look', 'invalid expression, profile or iris')
  const limits = { yaw: [-32, 32], gaze: [-1, 1], lift: [-1, 1], pupil: [0.6, 1.45] } as const
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const n = l[key]
    if (n !== undefined && (!Number.isFinite(n) || n < limits[key][0] || n > limits[key][1]))
      fail('E_AUTHORING_EYE', '/look/' + key, 'outside supported range')
  }
}
// 低于每造型单位 9 像素时只保留色带和高光，避免网点混叠。
export const eyePitch = (d: View, scale: number) => (d.look?.print && scale >= 9 ? Math.max(3.75, scale * 0.077) : 0)

type Socket = ReturnType<typeof layout>['sockets'][number]
export function framing(d: View & { width: number; height: number }, fit: Fit, angle: number) {
  if (!d.framing || d.framing === 'full') return
  const { sockets: list, eyeY: y } = layout(d.look ?? {}, fit)
  const target = list.filter((e) => !e.closed).sort((a, b) => Math.abs(b.sx) - Math.abs(a.sx))[0] ?? list[0]!
  const single = d.framing === 'eye'
  const bust = d.framing === 'head'
  const scale = Math.min(d.width / (single ? 11.4 : bust ? 70 : 55), d.height / (single ? 7.5 : bust ? 72 : 43))
  const offset = brush([], [0, 0], angle, scale).world(single ? target.origin : [0, bust ? y - 4 : y + 0.7])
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
// 眉形与眼眶共用同一投影。在发束前再淡描一次，保留被刘海遮挡的表情。
export function brows(layers: Layer[], face: ReturnType<typeof layout>, look: Look, opacity = 1) {
  const stern = look.expression === 'focus'
  const raised = look.expression === 'surprise' || look.expression === 'wink'
  for (const { origin, sx, sy, brow } of face.sockets) {
    const q = brush(layers, origin, 0, sx / 100, sy / 100)
    const y = brow - (raised ? 70 : 0)
    q.stroke(
      '#583853',
      [1, 43, 54, 2],
      path([-397, y + (stern ? 216 : 14)], [-212, y - (stern ? 18 : 130), 154, y - 128, 402, y - (stern ? 140 : 12)]),
      opacity
    )
  }
}
function eye(layers: Layer[], socket: Socket, look: Look, pixels: number) {
  const { side, origin, sx, sy, closed } = socket
  const q = brush(layers, origin, 0, sx / 100, sy / 100)
  const { expression = 'calm', gaze = 0, lift = 0, pupil = 1 } = look
  const joy = expression === 'smile' || expression === 'wink'
  const stern = expression === 'focus'
  const big = expression === 'surprise'
  const top = big ? 355 : stern ? 165 : joy ? 222 : 281
  const bottom = big ? 313 : joy ? 154 : stern ? 215 : 254
  const base = (t: number) => (t - 0.5) * (stern ? -120 : socket.slope)
  const arch = (t: number) => (4 * t * (1 - t)) ** 0.83
  const upper = (t: number): P => [-475 + 950 * t, base(t) + (closed ? (joy ? -130 : 110) : -top) * arch(t)]
  const lower = (t: number): P => [-475 + 950 * t, base(t) + bottom * arch(t)]
  const samples = (f: (t: number) => P) => Array.from({ length: 41 }, (_, i) => f(i / 40))
  const roof = samples(upper)
  const floor = samples(lower)
  const white = [...roof, ...floor.slice(1, -1).reverse()]
  q.stroke(
    '#c67785',
    [1, 20, 1],
    roof.map(([x, y], i) => [x, y - 65 - arch(i / 40) * 25]),
    0.72
  )
  if (!closed) {
    q.fill(['#847592', '#eae5f6', '#fffbfb', '#fff2ef'], white)
    const center: P = [-28 + side * gaze * 131, -24 - lift * 80]
    const rx = big ? 264 : 312,
      ry = big ? 281 : 310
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
      pupil * (big ? 1.05 : 1.18),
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
export function features(layers: Layer[], look: Look, face: ReturnType<typeof layout>, pixels: number) {
  shell(layers, face)
  brows(layers, face, look)

  const big = look.expression === 'surprise'
  const x = face.fringe / face.width
  const joy = look.expression === 'smile' || look.expression === 'wink'
  for (const socket of face.sockets) {
    const [a, b] = socket.origin
    const cheek = brush(
      layers,
      [a * 0.88 + face.fringe * 0.12, b + face.width * 0.153],
      0,
      Math.abs(socket.sx),
      face.width / 29
    )
    for (let i = 1; i <= 12; i++)
      cheek.fill('#f87b89', oval(0, 0, 1.65 + i * 0.265, 0.54 + i * 0.164), joy ? 0.036 : 0.025)
    if (look.print) layers.at(-1)!.screen = [0.173, 0, 0.47]
    for (let i = -2; i <= 2; i++)
      cheek.stroke('#cd697e', [0.01, 0.115, 0.01], path([i * 0.94 + 0.32, -0.58], [i * 0.94 - 0.31, 0.52]), 0.55)
    cheek.fill('#fffdf5', oval(-1.58, -0.54, 0.33, 0.15), 0.88)
    eye(layers, socket, look, pixels * Math.abs(socket.sx))
  }
  const n = brush(layers, face.nose)
  n.fill('#f9b399', path([-0.2 - x * 4, -1.22], [0.22, -0.38, 0.48 + x, 0.1], [-0.1, 0.51, -0.51, 0.06]), 0.31)
  n.stroke(
    '#ce8182',
    [0.01, 0.22, 0.04],
    path([0.1, -0.45], [-0.25 + x * 2, 0.12, -0.38 + x * 3, 0.17], [-0.08, 0.38, 0.37, 0.15])
  )
  n.fill('#fffaf0', oval(-0.12, -0.42, 0.26, 0.19))
  const m = brush(
    layers,
    face.mouth,
    0,
    (((joy ? 1.14 : 1) * face.width) / 27) * (1 - 1.2 * Math.abs(x)),
    face.width / 28
  )
  if (look.expression === 'surprise') {
    m.shape(['#79344c', '#fa9da4'], oval(0, 0.3, 1.24, 1.38), 0.24, '#913f5e')
  } else if (joy) {
    m.fill(['#8b3858', '#ff9297'], path([-2.67, -0.5], [0, 0.06, 2.67, -0.5], [0.75, 3.4, -1.37, 2.15, -2.67, -0.5]))
    m.fill('#fff7ee', path([-2.23, -0.3], [0, 0.18, 2.23, -0.3], [1.6, 0.62, -1.51, 0.8, -2.23, -0.3]))
    m.stroke('#a0465a', [0.03, 0.27, 0.07], path([-2.9, -0.57], [0, 0.08, 2.8, -0.5]))
  } else {
    m.fill('#f79a99', oval(0, 0.35, 1.5, 0.45), 0.22)
    m.stroke(
      '#a44c5b',
      [0.03, 0.29, 0.05],
      path([-2.13, 0], [-0.45, look.expression === 'focus' ? -0.72 : 0.85, 2.13, -0.16])
    )
  }
  m.stroke(
    '#fffaff',
    [0.04, 0.28, 0.05],
    path([-0.92, joy || big ? 2.1 : 1], [0.35, joy || big ? 2.22 : 1.1, 0.86, joy || big ? 2.05 : 1])
  )
}
