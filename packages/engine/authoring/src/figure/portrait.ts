import { classic } from './face-layout.ts'
import { eyePitch, framing, validateView, type View } from './eyes.ts'
import { at, band, brush, oval, path, type Layer, type P } from './cel.ts'
import { fail } from '../errors.ts'
import { blouse, fins, pinafore, sleeve, train } from './portrait-dress.ts'
import { head, waves } from './portrait-hair.ts'
import { numberOf } from './trimmings.ts'
import { figureIk } from './kinematics.ts'

export interface Portrait extends View {
  width: number
  height: number
  composition: 'drift'
  roll: number
  tilt: number
  reach: number
  flare: number
  current: number
  detail: number
  immersion: number
}
function validate(d: Portrait) {
  const limits = {
    width: [100, 2048],
    height: [100, 1600],
    roll: [-45, 45],
    tilt: [-28, 28],
    reach: [0, 1],
    flare: [0.8, 1.2],
    current: [-1, 1],
    detail: [0.25, 3],
    immersion: [0, 1]
  } as const
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const [lo, hi] = limits[key]
    if (!Number.isFinite(d[key]) || d[key] < lo || d[key] > hi) fail('E_AUTHORING_PORTRAIT', '/' + key, 'outside range')
  }
  if (d.composition !== 'drift' || !Number.isInteger(d.width) || !Number.isInteger(d.height))
    fail('E_AUTHORING_PORTRAIT', '/', 'invalid composition or dimensions')
}
export function portrait(d: Portrait) {
  validate(d)
  validateView(d)
  const { width, height, roll, reach, detail, current } = d
  const frame = framing(d, classic, roll + d.tilt)
  const scale = frame?.scale ?? Math.min(width / 392, height / 234)
  const crown: P = [3, -62.2]
  const delta = brush([], [0, 0], roll, scale).world(crown)
  const anchor: P = frame ? at(frame.center, -delta[0], -delta[1]) : [width / 2 + 74 * scale, height / 2 - 15 * scale]
  const layers: Layer[] = []
  const view = brush([], anchor, roll, scale).world
  const base: P = [0, 0]
  const q = brush(layers, base)
  const fluke: P = [112 + current * 4, 3 + current * 3]
  const axis = path([5, 56], [43, 70, 96, 83, ...fluke])
  q.fill(['#121d42', '#16396d', '#154175'], band(axis, [32, 33, 27, 9, 3.4], [24, 21, 16, 8, 3.7]))
  q.stroke('#75b9e9', [1, 17, 6, 0.05], axis, 0.18)
  fins(layers, fluke, 0.89, -21 + current * 9)
  q.fill(
    ['#2c477f', '#275899', '#5694c6'],
    path([-27, -38], [39, -66, 83, -36, 82, 29], [55, 72, -41, 86, -42, 26]),
    0.81
  )
  waves(layers, current, detail)
  train(layers, d.flare, detail)
  const arms = ([-1, 1] as const).map((s) => {
    const shoulder: P = [s * 24 + 4, -31]
    const lengths: P = [34, 33]
    const wristX = s * (33 + 26 * reach + 5 * s)
    // 收臂时保留横向开度，将手腕下沿限制在可达圆内，避免伸直时肘部翻转。
    const bottom = shoulder[1] + Math.sqrt((lengths[0] + lengths[1] - 0.25) ** 2 - (wristX - shoulder[0]) ** 2)
    const wrist: P = [wristX, Math.min(34 - 17 * reach - s * 3, bottom)]
    const joint = figureIk({ root: shoulder, target: wrist, lengths, poleHint: [s * 21, 4] })
    if (!joint.reachable) fail('E_AUTHORING_PORTRAIT', '/reach', 'unreachable hand')
    const elbow: P = [joint.mid.x, joint.mid.y]
    sleeve(layers, shoulder, elbow, wrist, s, detail)
    const contact = at(wrist, s * 10, 12)
    const ripple = brush(layers, contact, -roll - 9)
    for (let i = 0; i < numberOf(21, detail); i++) {
      const angle = 2.4 * i,
        radius = 6 + 2.44 * (i % 5)
      const v: P = [Math.cos(angle) * radius, Math.sin(angle) * radius * 0.53]
      ripple.stroke(
        '#edfdff',
        [0, 0.49 + 0.15 * (i % 4), 0],
        path(at(v, -2, 1), [...at(v, 1, -2), ...at(v, 2 + (i % 5), 0.4)]),
        0.59 * d.immersion
      )
      ripple.fill('#e1f9ff', oval(...at(v, 1, -1), 0.37, 0.51), 0.81 * d.immersion)
    }
    return { shoulder, elbow, wrist }
  })
  const top: Layer[] = []
  blouse(top, detail)
  layers.push(
    ...top.map((l) => ({ ...l, contour: l.contour.map(([x, y]): P => [x + 4.3 * clamp((8 - y) / 20), y - 0.6]) }))
  )
  pinafore(layers, d.flare, detail)
  head(layers, crown, d.tilt, detail, d.look, 9.5 * scale)
  const n = numberOf(55, detail)
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996,
      r = 81 + 31 * Math.sin(i * 13.2)
    const p: P = [r * Math.cos(a), r * Math.sin(a) + 17]
    const size = 0.21 + (0.57 * (i % 8)) / 7
    q.fill('#f5ffff', oval(...p, size, size), 0.54)
    if (i % 4 === 0) q.stroke('#defbff', 0.38, oval(...at(p, 1, -2), size * 2.2, size * 2.2), 0.61)
  }
  return {
    width,
    height,
    subsamples: scale < 1.5 ? (4 as const) : (2 as const),
    background: '#00000000',
    layers: layers.map((l) => ({ ...l, contour: l.contour.map(view) })),
    joints: { base, crown, arms, fluke },
    inkPitch: eyePitch(d, scale),
    water: { anchor, scale, roll, immersion: d.immersion }
  }
}

// 只对独立、无跨层引用的透明轮廓分块。保留完整路径，避免渐变在块边界重置。
type Scene = ReturnType<typeof portrait>
export function tiles<S extends Pick<Scene, 'width' | 'height' | 'layers'>>(
  scene: S,
  composite: (scene: S) => { data: ArrayLike<number> },
  step = 32
) {
  const { width, height, layers } = scene
  const data = new Uint8ClampedArray(width * height * 4)
  const nx = Math.ceil(width / step)
  const bins = Array.from({ length: nx * Math.ceil(height / step) }, () => [] as Layer[])
  for (const l of layers) {
    const xs = l.contour.map((p) => p[0]),
      ys = l.contour.map((p) => p[1])
    const x0 = Math.max(0, Math.floor(Math.min(...xs) / step)),
      x1 = Math.min(nx - 1, Math.floor(Math.max(...xs) / step))
    const y0 = Math.max(0, Math.floor(Math.min(...ys) / step)),
      y1 = Math.min(Math.ceil(height / step) - 1, Math.floor(Math.max(...ys) / step))
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) bins[j * nx + i]!.push(l)
  }
  bins.forEach((bin, i) => {
    if (!bin.length) return
    const x = (i % nx) * step,
      y = Math.floor(i / nx) * step,
      w = Math.min(step, width - x),
      h = Math.min(step, height - y)
    const tile = composite({
      ...scene,
      width: w,
      height: h,
      layers: bin.map((l) => ({ ...l, contour: l.contour.map((p) => at(p, -x, -y)) }))
    })
    for (let j = 0; j < h; j++)
      for (let k = 0; k < w * 4; k++) data[((y + j) * width + x) * 4 + k] = tile.data[j * w * 4 + k]!
  })
  return data
}
const clamp = (t: number) => Math.min(1, Math.max(0, t))
const hash = (x: number, y: number) => {
  const i = Math.imul(x, 198491317) ^ Math.imul(y, 6542989)
  const j = Math.imul(i ^ (i >>> 16), 1597334677)
  return ((j ^ (j >>> 13)) >>> 0) / 4294967296
}
const noise = (u: number, v: number) => {
  const x = Math.floor(u),
    y = Math.floor(v),
    a = u - x,
    b = v - y
  return (1 - b) * ((1 - a) * hash(x, y) + a * hash(x + 1, y)) + b * ((1 - a) * hash(x, y + 1) + a * hash(x + 1, y + 1))
}
// 在画面坐标计算散射和入射光，在人物局部坐标估算浸没深度。所有尺度与输出采样率分离。
export function submerge(scene: Scene, data: Uint8ClampedArray<ArrayBuffer>) {
  const {
    width,
    height,
    water: { scale, roll, anchor, immersion }
  } = scene
  const s = Math.sin((roll * Math.PI) / 180),
    c = Math.cos((roll * Math.PI) / 180)
  const src = data.slice()
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5) / width,
        v = (j + 0.5) / height
      const a = (i + 0.5 - anchor[0]) / scale,
        b = (j + 0.5 - anchor[1]) / scale
      const x = c * a + s * b,
        y = c * b - s * a
      const t = noise(a / 15, b / 15),
        fine = noise(a / 2, b / 2)
      const peripheral = clamp((Math.hypot(a * 0.95, b * 0.78) - 60) / 66)
      const depth =
        immersion *
        clamp(
          0.078 +
            Math.max(0, y - 77) * 0.011 +
            Math.max(0, -x - 30) * 0.013 +
            Math.max(0, x - 32) * 0.0019 +
            (fine - 0.5) * 0.22 * peripheral +
            Math.max(0, -x - 24) * Math.max(0, -y) * 0.00026
        )
      const wash = immersion * clamp((Math.hypot(x, y) - 59) / 37) * clamp((y + 64) / 36)
      const wave = (depth * 1.54 + wash * 0.69) * (2.7 * t - 1.35 + fine - 0.5)
      const sx = Math.min(width - 1.001, Math.max(0, i + wave * scale))
      const sy = Math.min(height - 1.001, Math.max(0, j + (fine - 0.5) * (depth + wash * 0.44) * scale * 3))
      const k = (Math.floor(sy) * width + Math.floor(sx)) * 4,
        dx = sx % 1,
        dy = sy % 1
      const wa = ((1 - dx) * (1 - dy) * src[k + 3]!) / 255,
        wb = (dx * (1 - dy) * src[k + 7]!) / 255
      const wc = ((1 - dx) * dy * src[k + 4 * width + 3]!) / 255,
        wd = (dx * dy * src[k + 4 * width + 7]!) / 255
      const alpha = wa + wb + wc + wd
      const d = clamp(0.15 + u * 0.38 + v * 0.67 + (t - 0.5) * 0.09)
      const pool = immersion * Math.exp(-((a / 118) ** 2 + ((b - 66) / 89) ** 2))
      const penumbra =
        immersion * clamp((1.04 - Math.hypot(a / 111, (b - 44) / 78)) * 2.54 + 0.09 * (fine - 0.5) + 0.26 * (t - 0.5))
      const bg = [
        230 - 74 * d - 52 * pool - 66 * penumbra,
        243 - 35 * d - 38 * pool - 52 * penumbra,
        245 - 23 * d - 13 * pool - 24 * penumbra
      ]
      const fog = [158, 207, 237]
      const ray = Math.sin(a * 0.063 + b * 0.03 + fine * 0.7) + Math.sin(a * 0.19 + b * 0.14 + t)
      const sparkle = Math.pow(noise(a, b), 21) * peripheral * pool
      const caustic = noise(a / 4 + b / 12, b / 3 + 2 * t)
      const ring = clamp(1 - Math.abs(Math.hypot(x * 1.12, y) - 91) / 29)
      const foam = clamp(1 - Math.abs(caustic - 0.44) * 8) * ring * pool * clamp((t - 0.22) * 2)
      const reflected = clamp((noise(a / 6, b / 5) - 0.45) * 2.2) * pool * ring
      const glint =
        immersion *
        ((fine - 0.5) * 9 + ray * 3 * pool + sparkle * 138 + (hash(i, j) - 0.5) * 3 + foam * 67 + reflected * 19)
      const submerged = immersion * clamp((y - 48) / 50) * clamp((x + 84) / 82) * clamp((92 - x) / 25)
      const haze = immersion * clamp((y - 80) * 0.003 + (x - 58) * 0.005) * clamp((110 - x) * 0.045)
      const dusk = immersion * clamp((-y - 21) / 32) * clamp((35 - Math.abs(x)) / 13)
      const dst = (j * width + i) * 4
      for (let m = 0; m < 3; m++) {
        const h = k + m
        const pigment = src[h]! * wa + src[h + 4]! * wb + src[h + width * 4]! * wc + src[h + width * 4 + 4]! * wd

        const color = bg[m]! * (1 - alpha) + pigment * (1 - depth) + fog[m]! * depth * alpha
        data[dst + m] = color * (1 - haze - 0.058 * dusk) + fog[m]! * haze + glint - submerged * (m === 2 ? 4 : 11)
      }
      data[dst + 3] = 255
    }
  // 水下邻域散射。细节在入水处融入水色，眼部和离水衣片保留原有笔锋。
  if (immersion > 0) {
    const fresh = data.slice()
    const stride = Math.max(1, Math.round(scale * 0.68))
    for (let j = stride; j < height - stride; j++)
      for (let i = stride; i < width - stride; i++) {
        const x = (i - anchor[0]) / scale,
          y = (j - anchor[1]) / scale
        const depth = clamp((Math.hypot(x, y) - 44) * 0.022) * clamp((y + 58) / 46)
        const amount = immersion * (0.115 / scale + 0.285 * depth)
        const k = (j * width + i) * 4
        for (let m = k; m < k + 3; m++) {
          const avg =
            (fresh[m - stride * 4]! +
              fresh[m + stride * 4]! +
              fresh[m - stride * 4 * width]! +
              fresh[m + stride * 4 * width]!) *
            0.25
          data[m] = fresh[m]! + (avg - fresh[m]!) * Math.min(0.72, amount)
        }
      }
  }
  return data
}
