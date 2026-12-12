import { fail } from '../errors.ts'
import { brush, path, type P } from './cel.ts'

export interface Bust {
  subject: 'bust'
  width: number
  height: number
  model?: 'spatial'
  pitch?: number
  yaw?: number
  tilt?: number
  volume?: number
  wind?: number
  gaze?: number
  mood?: 'quiet' | 'joy' | 'thoughtful' | 'rest'
}
const limits = {
  width: [240, 1600],
  height: [300, 2000],
  yaw: [-30, 30],
  pitch: [-25, 25],
  tilt: [-15, 15],
  volume: [0, 1],
  wind: [-1, 1],
  gaze: [-1, 1]
} as const
export function headForm(d: Bust) {
  if (d.model !== undefined && d.model !== 'spatial') fail('E_AUTHORING_BUST', '/model', 'unknown head model')
  if (d.pitch !== undefined && !d.model) fail('E_AUTHORING_BUST', '/pitch', 'pitch requires spatial model')
  for (const k of Object.keys(limits) as (keyof typeof limits)[]) {
    const n = d[k]
    const [min, max] = k === 'yaw' && d.model === 'spatial' ? ([-90, 90] as const) : limits[k]
    if (n === undefined && k !== 'width' && k !== 'height') continue
    if (
      typeof n !== 'number' ||
      !Number.isFinite(n) ||
      n < min ||
      n > max ||
      ((k === 'width' || k === 'height') && !Number.isInteger(n))
    )
      fail('E_AUTHORING_BUST', '/' + k, 'invalid portrait parameter')
  }
  const { mood = 'quiet', yaw: turn = -17, tilt = -6, volume = 0.51, wind = 0.37, gaze = 0.09 } = d
  if (!['quiet', 'joy', 'thoughtful', 'rest'].includes(mood)) fail('E_AUTHORING_BUST', '/mood', 'invalid mood')
  // 脸宽为 100。眼中点偏移是转向代理，转角只作为美术控制量。
  const yaw = d.model ? 0 : turn
  const u = 23.5 * Math.sin((yaw * Math.PI) / 180),
    k = (u * u) / 100,
    a = Math.abs(u),
    v = volume * 2 - 1
  const top = 102.3 + 13 * v + 4 * k
  const back = -1.18 * u
  const crown: P = [back, -top]
  const slices: P[] = [
    [-top * 0.84, 51 + 3 * v + 3 * k],
    [-top * 0.56, 68.5 + 4 * v + 6.6 * k],
    [-top * 0.25, 75 + 5 * v + 6 * k],
    [0, 77 + 5 * v + 7 * k],
    [26, 75 + 6 * v + 6 * k],
    [50, 69 + 7 * v + 6 * k]
  ]
  const edge = (s: number, i: number): P => {
    const [y, half] = slices[i]!
    return [back * (i < 4 ? 1 : i === 4 ? 0.8 : 0.64) + s * half, y]
  }
  // 同一组横截面约束发冠、鬓发、后发和发饰，首段水平切线。
  function arc(s: number) {
    const points = slices.map((_, i) => edge(s, i))
    const [x, y] = points[0]!
    const curve = path(crown, [back + s * 21, -top, back + s * 39, -top * 0.945, x, y])
    for (let i = 0; i < points.length - 1; i++) {
      const p = points[i]!,
        q = points[i + 1]!,
        l = points[i - 1] ?? [back + s * 39, -top * 0.945],
        r = points[i + 2] ?? q
      curve.push(
        ...path(p, [
          p[0] + (q[0] - l[0]) / 6,
          p[1] + (q[1] - l[1]) / 6,
          q[0] - (r[0] - p[0]) / 6,
          q[1] - (r[1] - p[1]) / 6,
          ...q
        ]).slice(1)
      )
    }
    return curve
  }
  const chin: P = [u * 1.26, 57.7 + 3.7 * k - 1.9 * v]
  const jaw = 37.45 + 0.34 * a - 0.3 * v,
    jawY = 33.6 - v * 2.1
  const cheek = (s: number): P => [u * 0.16 + s * jaw, jawY]
  const jawline = (s: number) => {
    const [x, y] = cheek(s)
    return path(
      [50 * s, 0],
      [s * 49.8, 19, x + s * 6.9, y - 6.4, x, y],
      [x - s * 9.9, y + 9.2, chin[0] + s * 10.6, chin[1], ...chin]
    )
  }
  const face = [
    ...jawline(-1),
    ...jawline(1).reverse().slice(1),
    ...path([50, 0], [52, -83, -49, -84, -50, 0]).slice(1)
  ]
  const eyes = ([-1, 1] as const).map((s) => ({
    s,
    at: [u + (s * (56.8 + v - 2.52 * k)) / 2, 0] as P,
    span: 25.5 + 0.5 * v - 1.65 * k - s * u * 0.49,
    open: 15.1 + 0.3 * v + 0.43 * k,
    brow: 23.4 + 0.7 * v
  }))
  const nose: P = [u * (2.74 - 0.026 * a), 19.4 + 1.53 * k]
  const mouth: P = [u * 1.25, 35.9 + 2.8 * k - 0.6 * v - (mood === 'joy' ? 2.1 : 0)]
  const ear = (s: number): P => [s * 45.4 + 0.44 * u, 9 + u * s * 0.13]
  const part: P = [back * 0.53 + 19, -top * 0.81]
  const fringe = (i: number): P => [u + 15.2 * (i - 2), [-26, -22, -14, -24, -22][i]! - v * 0.8]
  const neck = brush([], [0, 0], tilt).world([back * 0.21, chin[1] - 19])
  return {
    mood,
    wind,
    gaze,
    tilt,
    u,
    top,
    back,
    crown,
    arc,
    edge,
    face,
    chin,
    cheek,
    eyes,
    nose,
    mouth,
    ear,
    part,
    fringe,
    neck
  }
}
export type Form = ReturnType<typeof headForm>

// 发束有真实宽度。按同一截面在侧边逐渐收拢外层轮廓，下方随风释放。
// 发顶保留顶部弧线的水平切线，软限制不产生一整排齐切的发梢。
export function envelope(f: Form, [x, y]: P): P {
  const t = Math.max(0, Math.min(1, (y + f.top * 0.81) / 24, (84 - y) / 32))
  if (!t) return [x, y]
  const s = x < f.back ? -1 : 1
  let lo = f.edge(s, 0),
    hi = lo
  for (let i = 1; i < 6; i++) {
    hi = f.edge(s, i)
    if (y <= hi[1]) break
    lo = hi
  }
  const b = Math.min(1, Math.max(0, (y - lo[1]) / (hi[1] - lo[1] || 1)))
  const edge = lo[0] + (hi[0] - lo[0]) * b
  const d = (x - edge) * s + 16
  if (d <= 0) return [x, y]
  return [x - s * t * t * (3 - 2 * t) * (d - 18 * Math.tanh(d / 18)), y]
}
