import { classic, layout, clearFringe } from './face-layout.ts'
import { brows, features, type Look } from './eyes.ts'
import { at, band, brush, oval, path, type Layer, type P } from './cel.ts'
import { dark, lace, numberOf, pearl } from './trimmings.ts'

const blue = ['#344279', '#5268a4', '#283e7c', '#6487c7']
const shadow = '#202857',
  ice = '#b8e2ff'
function lock(l: Layer[], axis: P[], w: number, lit: number, detail: number) {
  const q = brush(l, [0, 0])
  q.shape(
    lit > 0.65 ? blue : ['#1e2954', '#2c4989', '#4165a6', '#749edd'],
    band(axis, [w * 0.64, w, w * 0.72, w * 0.52, 0.01], [w * 0.4, w * 0.86, w * 0.64, w * 0.26, 0]),
    0.21,
    shadow
  )
  q.stroke('#819fe1', [0.06, w * 0.33, 0.32, w * 0.46, 0.03], axis, lit * 0.64)
  const n = numberOf(3, detail)
  for (let j = 0; j < n; j++) {
    const k = (j / n - 0.43) * w
    const fine = axis.map((p, i) => at(p, k * 0.4, k * Math.sin((i / axis.length) * 3.3 + 0.51)))
    q.stroke(j % 2 === 0 ? shadow : ice, [0.07, 0.24 + 0.19 * lit, 0.11, 0.36, 0.03], fine, 0.26 + lit * 0.35)
  }
}
export function waves(l: Layer[], current: number, detail: number) {
  const n = numberOf(10, detail)
  for (const side of [-1, 1]) {
    const span = (side < 0 ? 78 : 80) * (1 + side * current * 0.14)
    const q = brush(l, [0, 0])
    for (let j = 0; j < n; j++) {
      const t = (j * 0.61803) % 1,
        y = (side < 0 ? -1 : -47) + 30 * t + Math.sin(j * 2) * 9,
        x = side * (span - 21 * t + 10 * Math.sin(j * 17))
      const curl = side * (14 + 12 * Math.cos(j * 15)),
        drift = 15 * current + side * 12
      const wave = Math.sin(j * 31.7 + side * 6.7),
        crest = -55 + 40 * t + 16 * wave
      const axis = path(
        [side * 9, -61 + t * 12],
        [side * (19 + 12 * t), -53 + 36 * t, x * 0.4, crest + (side < 0 ? 32 : 0), x * 0.68, y - 9],
        [x * 0.88, y - 10 - wave * 15, x + curl * 0.72, y + wave * 19, x, y + 13],
        [x - curl, y + 32, x - curl * 1.66, y + wave * 20, x - curl * 0.69, y + 5 + 22 * wave],
        [x + curl * 0.87, y + 36 * wave, x * 0.48 + drift, y + 55, x * (0.42 + t * 0.5), y + 39 + 24 * wave]
      )
      lock(l, axis, (side < 0 ? 4.35 : 8.7) - 3.6 * t, 0.36 + (0.51 * (j % 3)) / 2, detail)
      q.stroke(
        ice,
        [0.1, 0.65, 0.17, 0.09],
        axis.map((p) => at(p, 2, -1.2)),
        0.2
      )
    }
    for (let j = 0; j < numberOf(9, detail); j++) {
      const x = side * (35 + (j % 6) * 9 + current * side * 7),
        y = (side < 0 ? -19 : -50) + 10 * Math.sin(j * 17) + (j % 7) * 3
      const s = path(
        [side * 11, -64],
        [x * 0.64, -23, x * 0.82, y - 26, x, y],
        [x + side * 18, y + 14, x * 0.61, y + 18, x * 0.71, y + 8],
        [x * 0.68, y - 13, x * 1.45, y + 13, x * 0.53, y + 36]
      )
      q.stroke(j % 3 ? '#395d9a' : '#c5e2ff', [0.07, 0.94, 0.06, 0.65, 0.1], s, 0.66)
      if (j % 3 === 1) lock(l, s, 0.81, 0.38, detail)
    }
    for (let j = 0; j < numberOf(4, detail); j++) {
      const u = j % 4,
        x = side * (62 + 6 * u),
        y = (side < 0 ? -6 : -49) + 7 * u
      const stream = path(
        [side * 12, -58],
        [side * 28, -28, side * 54, -59 + 7 * u, x, y],
        [x + side * 18, y + 16, x + side * 8, y + 33, x, y + 19],
        [x - side * 6, y + 8, x + side * 17, y - 9, x + side * 20, y + 18]
      )
      q.stroke('#3d639f', [0.07, 1.33, 0.42, 1, 0.03], stream, 0.78)
      q.stroke(
        '#b6e3ff',
        [0.03, 0.45, 0.22, 0.74, 0.02],
        stream.map((p) => at(p, 0, -0.6)),
        0.84
      )
    }
    for (let j = 0; j < numberOf(5, detail); j++) {
      const h = Math.sin(j * 18) * 15
      const drift = side * (51 + 7 * Math.cos(j * 21))
      const spine = path(
        [side * 13, -63],
        [side * 28, -39 + h, side * 49, -79 + h, drift, -44 + h],
        [drift, -30 + h, side * 34, -41 + h, side * 39, -48 + h],
        [side * 46, -55 + h, side * 68, -28 + h, side * 72, -15 + h]
      )
      const ribbon = spine.map(([x, y]): P => [x, y + (side < 0 ? 17 : 2) * Math.min(1, (Math.abs(x) - 13) / 30)])
      q.stroke('#202957', [0.38, 2.36, 0.97, 2.21, 0.02], ribbon, 0.82)
      q.stroke('#8eafe4', [0, 0.55, 0.24, 0.67, 0], ribbon, 0.83)
    }
  }
}
function eye(l: Layer[], side: number, detail: number) {
  const q = brush(l, [side * 7.65 - 1.8, -0.62], side * 3, side * (side < 0 ? 0.88 : 0.95), 0.86)
  const a = path(
    [-4.2, -0.25],
    [-2.7, -3.5, 2.1, -4.3, 4.1, -1.65],
    [3.5, 1.4, 2.4, 3.4, -0.4, 3.1],
    [-2.1, 3.1, -3.4, 1.5, -4.2, -0.25]
  )
  q.fill(['#bdb5cc', '#fff6f0'], a)
  q.shape(['#1a1b34', '#564352', '#83756a', '#b5e4e4'], oval(-0.37, 0.02, 2.95, 3.36), 0.42, dark)
  q.fill('#171b31', oval(-0.66, -0.38, 1.69, 2.19))
  q.stroke('#fbe4b5', [0.2, 0.74, 0.04], path([-2.6, 1], [0, 4.2, 2, 1]), 0.8)
  for (let i = 0; i < numberOf(6, detail); i++) {
    const a = 0.35 + (i * 2.3) / numberOf(6, detail)
    q.stroke(
      ice,
      0.14,
      path([Math.cos(a) * 1.6 - 0.5, Math.sin(a) * 1.9], [Math.cos(a) * 2.4 - 0.5, Math.sin(a) * 2.85])
    )
  }
  q.fill(pearl, oval(-1.4, -1.49, 0.82, 0.86))
  q.fill(pearl, oval(1.38, 0.81, 0.49, 0.38))
  q.fill('#a0b8e8', oval(-1.62, 0.92, 0.33, 0.33))
  q.stroke(
    '#151326',
    [0.06, 1.5, 1.28, 1.95, 0.09],
    path([-4.66, 0.6], [-2.6, -4.3, 2.4, -4.33, 4.32, -1.59], [5.02, -1.54, 5.7, -2.35])
  )
  q.stroke('#453149', [0.07, 0.68, 0.03], path([4.59, -1.8], [3.69, 2.2, 1.45, 3.12]))
  for (let i = 0; i < 3; i++)
    q.stroke('#201d38', [0.75, 0.04], path([2 + i * 0.9, -2.6 + i * 0.51], [3.8 + i * 0.96, -4.1 + i * 0.55]))
  q.stroke('#995b73', [0.05, 0.34, 0.02], path([-3, -3.3], [-0.58, -5.6, 3, -3.4]), 0.71)
  q.stroke('#312541', [0.09, 0.76, 0.04], path([-4, -6.8], [0.7, -8.3, 4, -7.3]))
}
export function head(l: Layer[], pivot: P, tilt: number, detail: number, look?: Look, pixels = 0) {
  const anchors = look ? layout(look, classic) : undefined
  const chin = anchors?.fringe ?? 0
  const local: Layer[] = [],
    q = brush(local, [0, 0])
  q.shape(blue, oval(1, look ? -5 : -3.2, 22.9, look ? 20.8 : 18.8), 0.56, shadow)
  if (look && anchors) features(local, { iris: 'sapphire', ...look }, anchors, pixels)
  else {
    q.shape(
      ['#ad8caa', '#f0dcdf', '#ffede8', '#dc9fb3'],
      path(
        [-15, -6],
        [-17, 3, -12, 11, -5, 15],
        [chin - 3, 16.7, chin - 1, 17.9, chin + 0.38, 17.5],
        [7, 15.2, 17, 7, 16, -1],
        [16, -21, -10, -20, -15, -6]
      ),
      0.43,
      '#734960'
    )
    for (const side of [-1, 1]) {
      for (let j = 1; j <= 5; j++) q.fill('#ff8e9c', oval(9.8 * side, 5, 1 + j * 0.7, 0.46 * j), 0.064)
      for (let j = 0; j < 5; j++)
        q.stroke('#dc8092', 0.22, path([side * (8 + j), 5], [side * (8 + j) - 0.68, 6.3]), 0.7)
      eye(local, side, detail)
    }
    q.stroke('#b17283', [0.08, 0.52, 0.08], path([-1.6, 5.7], [-2, 6.7, -0.55, 6.1]))
    q.fill('#fffbf5', oval(-1.55, 5.15, 0.42, 0.35))
    q.stroke('#b25772', [0.04, 0.67, 0.08], path([-3.53, 10], [-1.7, 10.77, 0.2, 9.87]))
    q.stroke(pearl, 0.49, path([-2, 11.45], [-0.55, 11.48]))
  }
  for (const side of [-1, 1]) {
    for (let j = 0; j < 4; j++) {
      const y = 29 + 10 * Math.sin(j * 5)
      const axis = path(
        [side * 10, -16],
        [side * (20 + j), -7, side * (12 + j * 2), 10, side * (15 + j * 2), 17],
        [side * (19 + j), y - 7, side * (19 + 3 * j), y, side * (14 + j * 2), y + 6]
      )
      lock(local, axis, 2.9 - j * 0.36, 0.65, detail)
    }
  }
  const start = local.length
  q.shape(
    blue,
    path(
      [-20, 1],
      [-22, look ? -30 : -25, 8, look ? -36 : -31, 18, -10],
      [21, -5, 18, 1, 16, 6],
      [11, -8, 4, -6, -1, -10],
      [-6, -4, -14, -2, -17, 7]
    ),
    0.42,
    shadow
  )
  const tips = [-16, -14, -11, -8, -6, -3, -1, 2, 6, 11, 14, 17]
  for (const [j, x] of tips.entries()) {
    const y = [7, 2, -1, -4, -2, 1.8, 3.4, -5, -4, -2, 1, 5][j]!
    const a = path(
      [x * 0.45 + 2, look ? -22 : -19],
      [
        x * 0.7,
        -16,
        x * (look ? 0.81 : 0.65) - 1 + chin * 0.45,
        -6,
        x + chin * (1 - Math.abs(x) / 20) + (look ? x * 0.06 : 0),
        y - (look && Math.abs(x) > 5 ? 1.5 : 0)
      ]
    )
    q.stroke(
      '#a57997',
      [0.2, 2, 0.04],
      a.map((p) => at(p, 0.49, 1.16)),
      0.35
    )
    q.fill(j % 2 ? blue : ['#303668', '#4d619f', '#7897d6'], band(a, [1.3, 2.95, 1.83, 0.03], [1, 2.5, 1.4, 0]))
    q.stroke(shadow, [0.02, 0.54, 0.06], a, 0.52)
    q.stroke(ice, [0.08, 0.67, 0.05], a.slice(1, Math.max(3, Math.floor(a.length * 0.79))), 0.43)
  }
  for (let i = -8; i <= 8; i++) {
    const x = i * 2,
      y = -11 + 0.018 * x * x
    q.fill(
      i % 2 ? ice : '#8095d7',
      path([x - 0.8, y], [x + 1, y - 0.5], [x + 0.86, y + 0.32 + (i % 3) * 0.74], [x - 0.58, y + 0.93]),
      0.45
    )
  }
  for (const s of [-1, 1]) {
    const a = path([s * 12, -15], [s * 14, -7, s * 21, 8, s * 13, 16], [s * 11, 18, s * 16, 25, s * 13, 28])
    q.stroke('#2b3765', [0.08, 0.71, 0.46, 0.04], a)
    q.stroke(
      '#9bc6ff',
      [0.05, 0.45, 0.31, 0.01],
      a.map((p) => at(p, 0.67, 0))
    )
  }
  if (anchors && look) {
    clearFringe(local, start, anchors)
    brows(local, anchors, look, 0.51)
  }
  const tiara = path([-20, 0], [-19, look ? -31 : -26, 9, look ? -37 : -32, 20, -9], [22, -7, 22, -4, 22, -1])
  lace(local, tiara, -4.2, 4.1, detail)
  q.stroke(dark, [0.3, 1.14, 0.33], tiara)
  q.stroke(
    pearl,
    0.44,
    tiara.map((p) => at(p, 0, -0.85))
  )
  const curl = path(
    [-8, look ? -24 : -20],
    [-16, -28, -9, -35, -3, -34],
    [7, -35, 10, -34, 8, -29],
    [8, -26, 10, -24, 6, -24]
  )
  q.stroke(dark, [0.18, 1.27, 0.42, 0.78, 0.07], curl)
  q.stroke(
    '#9abce8',
    0.31,
    curl.map((p) => at(p, 0.36, -0.24))
  )
  const { world } = brush(l, pivot, tilt)
  l.push(...local.map((layer) => ({ ...layer, contour: layer.contour.map(world) })))
}
