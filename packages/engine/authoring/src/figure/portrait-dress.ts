import { along, at, band, brush, oval, path, type Layer, type P } from './cel.ts'
import { lerp } from './study-rig.ts'
import { arc, complexion, dark, knot, lace, line, linen, numberOf, pearl, satin, shade } from './trimmings.ts'

export function fins(l: Layer[], base: P, size: number, angle: number) {
  const b = brush(l, base, angle, size)
  for (const s of [-1, 1]) {
    const q = brush(l, base, angle, size * s, size)
    q.shape(
      ['#303965', '#161e46', '#273361'],
      path([-0.4, 1], [-3, -12, -18, -9, -26, -18], [-24, -6, -21, 1, -14, 2], [-5, 3, -5, 6, -2, 8], [0, 10]),
      0.53,
      dark
    )
    q.stroke('#6679b4', [0, 1.31, 0.06], path([-3, 4], [-8, -4, -19, 3, -25, -15]), 0.57)
    q.stroke('#48588b', [0.01, 0.83, 0.06], path([-6, 1], [-11, -7, -21, -5]), 0.75)
  }
  b.fill('#20254f', oval(0, 5, 3.4, 6))
}
export function train(l: Layer[], flare: number, detail: number) {
  const q = brush(l, [0, 0])
  for (const s of [-1, 1]) {
    const leg = brush(l, [s * 10 - 3, 72], s * -3)
    leg.shape(
      ['#384469', '#637299', '#343f66'],
      path([-10, 1], [11, 0], [8, 30, 7, 69], [4, 75, -5, 83, -9, 77], [-13, 73, -5, 68, -7, 51]),
      0.5
    )
    leg.stroke('#d5d9ec', 1.14, path([-7, 29], [-4, 56, -6, 67]), 0.7)
    leg.stroke(dark, 4, path([-6, 63], [1, 66, 7, 63]))
  }
  const count = numberOf(22, detail)
  const hem = (u: number): P => [
    flare * (u * 80 - 6 + 4 * Math.sin(5 * u)),
    109 - 34 * u * u + 4 * Math.sin(13 * u) + 3 * Math.sin(29 * u) + 9 * u
  ]
  const root = (u: number): P => [u * 16, -4]
  const side = (u: number): P[] => path(root(u), [u * 35 - 3, 10, u * 62 * flare - 1, 53, ...hem(u)])
  const edge = Array.from({ length: 101 }, (_, i) => hem(i / 50 - 1))
  q.shape(['#121633', '#191f41', '#303462', '#181e43'], [...side(-1), ...edge, ...side(1).reverse()], 0.7)
  lace(l, edge, 8, 7.2, detail, true)
  for (let j = 0; j < count; j++) {
    const u = (j * 2) / count - 1,
      v = u + 2 / count,
      m = (u + v) / 2
    const a = side(u),
      b = side(v)
    q.fill(j % 2 ? ['#151632', '#22274c', '#465289'] : ['#272947', '#151b3c', '#373966'], [
      ...a,
      hem(m),
      ...b.slice().reverse()
    ])
    const shaft = side(m)
    q.stroke('#0b1130', [0.15, 1.4, 2.65, 4.4, 0.2], a, 0.45)
    q.stroke(j % 3 ? '#6674ab' : '#929dcd', [0.1, 2, 1, 3, 0.27], shaft, 0.22)
    q.stroke('#a3afd9', [0.03, 0.44, 0.23, 0.9, 0.02], shaft, 0.22)
    q.stroke('#919bc9', [0.2, 1, 0.26], path(hem(u), [...at(hem(m), 0, 3), ...hem(v)]))
  }
  for (const s of [-1, 1]) {
    const seam = side(0.32 * s)
    const pos = arc(seam).point
    q.stroke('#9daed9', [0.15, 1.18, 0.51], seam, 0.56)
    for (let j = 1; j < 11; j++)
      q.stroke(pearl, 0.46, path(at(pos(0.69 + 0.027 * j), -1, -1), at(pos(0.72 + 0.027 * j), 1, 1)), 0.8)
    knot(l, pos(0.83), 0.93, 11 * s)
  }
}
export function pinafore(l: Layer[], flare: number, detail: number) {
  const q = brush(l, [0, 0])
  const skirt = path(
    [-13, 4],
    [-27, 13, -39, 29, -39, 51],
    [-44, 72, -35, 82, -16, 82],
    [10, 82, 20, 59, 20, 32],
    [20, 10, 12, 3],
    [0, -2, -13, 4]
  ).map(([x, y], i): P => [
    x * (0.88 + (flare - 1) * 0.8) + 0.9 * Math.sin(i * 1.8) + 1,
    y * 0.94 + 4 + Math.sin(i * 0.95)
  ])
  q.fill(
    '#0c1232',
    skirt.map((p) => at(p, 2, 4)),
    0.72
  )
  lace(l, skirt, 7.4, 5.6, detail)
  q.shape(['#a8b1d1', '#e6eafa', '#dce3ee', '#e8eff6'], skirt, 0.56, '#888fac')
  const f = brush(l, [0, 2.6], 0, 0.88 + (flare - 1) * 0.8, 0.94)
  f.fill('#b5bed4', path([-11, 6], [-20, 24, -23, 50, -21, 76], [-30, 43, -22, 18, -11, 6]), 0.6)
  f.fill('#adb6d1', path([9, 6], [18, 24, 6, 46, -6, 66], [14, 52, 22, 22, 9, 6]), 0.6)
  for (let j = 0; j < 4; j++) {
    const u = j / 4,
      a = path(
        [-21 - 2 * u, 26 + u * 50],
        [-22 + u * 4, 36 + u * 42, 8 + Math.sin(j * 7) * 7, 11 + u * 56, 17 - u * 5, 4 + u * 53]
      )
    f.stroke('#9ca6bc', [0.12, 2.55, 0.85, 0.09], a, 0.23)
    f.stroke(
      pearl,
      [0.09, 1.6, 0.08],
      a.map((p) => at(p, 0, 1.87)),
      0.51
    )
  }
  for (let i = -4; i < 5; i++) {
    const x = i * 2.6,
      y = 10 + Math.abs(i * 5)
    const a = path([x, 4], [x * 2 - 4, y * 0.4, x * 2.3 - 9, y])
    f.stroke('#9399b6', [1.6, 0.96, 0.06], a, 0.42)
    f.stroke(
      pearl,
      [0.9, 1.8, 0.06],
      a.map((p) => at(p, 1, 0)),
      0.68
    )
  }
  q.stroke(
    pearl,
    0.94,
    skirt.map(([x, y]): P => [x * 0.96, y * 0.974 + 1.2])
  )
  q.stroke(
    '#949db9',
    0.26,
    skirt.map(([x, y]): P => [x * 0.93, y * 0.942 + 2])
  )
  q.shape(
    ['#505079', '#27345d'],
    path([-16, 70], [-13, 69, -13, 65, -10, 65], [-6, 65, -6, 71, -2, 69], [-5, 71, -10, 73, -13, 70]),
    0.33
  )
  q.fill(pearl, oval(-11, 67, 0.58, 0.69))
  fins(l, [-2, 69], 0.136, 38)
}
export function blouse(l: Layer[], detail: number) {
  const q = brush(l, [0, 0])
  q.shape(
    satin,
    path([-19, -38], [-16, -42, 14, -44, 24, -38], [28, -32, 17, -16, 16, 5], [-12, 7], [-15, -10, -23, -21, -19, -38]),
    0.7
  )
  q.shape(
    linen,
    path(
      [-9, -39],
      [10, -39],
      [22, -25, 22, -13, 10, -10],
      [-6, -12, -11, -5, -16, -13],
      [-22, -17, -15, -29, -9, -39]
    ),
    0.45
  )
  q.fill('#888dab', path([-17, -17], [-7, -7, -3, -19], [3, -11, 17, -14, 18, -22], [18, -13, 14, -9, -14, -8]), 0.46)
  for (const s of [-1, 1]) {
    const a = path([s * 14, -41], [s * 22, -32, s * 19, -20, s * 15, -13])
    lace(l, a, -s * 4.6, 4.3, detail)
    q.stroke(dark, [1.4, 2.5, 2], a)
    q.stroke(
      pearl,
      0.44,
      a.map((p) => at(p, s * 0.7, 0))
    )
    const b = brush(l, [0, -9], 0, s, 1)
    b.fill('#535573', path([5, -2], [11, -3], [9, 11], [7, 10]), 0.65)
    for (let j = 0; j < 3; j++) {
      b.shape('#b5c5dc', oval(8 + j * 0.45, j * 3.2, 0.92, 0.81), 0.33)
      b.fill(pearl, oval(8 + j * 0.45, 0.1 + j * 3.2, 0.43, 0.34))
    }
  }
  for (let i = 0; i < 4; i++) {
    const pos: P = [-1.76 - i * 0.4, -26 + i * 4.2]
    q.fill(dark, oval(...pos, 0.84, 0.84))
    q.fill(pearl, oval(...at(pos, -0.22, -0.16), 0.31, 0.31))
  }
  q.stroke(shade, 0.51, path([-0.28, -30], [-3, -18, 0, -12]))
  q.shape(complexion, path([-6, -51], [10, -51], [9, -39, 11, -37], [4, -27, -8, -36], [-6, -42]), 0.5, line)
  q.fill('#995e80', path([-5, -50], [10, -49], [6, -39, 2, -37], [-2, -42, -5, -50]), 0.5)
  q.stroke(dark, 2.44, path([-6, -42], [2, -39, 9, -43]))
  q.shape(linen, path([-7, -42], [-10, -39], [-8, -29], [1, -34]), 0.42, shade)
  q.shape(linen, path([10, -43], [14, -39], [9, -29], [0, -34]), 0.42, shade)
  knot(l, [1, -35], 1.19, 7)
}
export function sleeve(l: Layer[], shoulder: P, elbow: P, wrist: P, s: number, detail: number) {
  const q = brush(l, [0, 0])
  const spine = path(shoulder, [...lerp(shoulder, elbow, 0.62)], [...elbow, ...lerp(elbow, wrist, 0.37)], wrist)
  q.shape(satin, band(spine, [8, 8.3, 6.8, 7.2, 6.8], [7.9, 9, 6.76, 5.9, 6.6]), 0.67)
  q.stroke(
    '#727eae',
    [0.2, 3, 0.59, 2.2, 0.03],
    spine.map((p) => at(p, -s * 3, 0)),
    0.64
  )
  q.shape(satin, oval(...at(shoulder, 0, 5), 9.4, 10.5), 0.44)
  const arm = along(l, elbow, wrist, 26)
  for (let j = 0; j < 5; j++) {
    arm.stroke('#0a1033', [1.83, 0.07], path([s * (5 + j * 0.19), j * 4], [0, 2 + j * 4, -s * 3, 7 + j * 4]), 0.87)
    arm.stroke('#8388b3', [0.12, 0.85, 0.03], path([s * 6, j * 4.5 + 2], [1, 3 + j * 4, -s * 3, 6 + j * 4]), 0.59)
  }
  const puff = brush(l, at(shoulder, s * 0.6, 4), s * 12)
  for (let j = 0; j < 4; j++)
    puff.stroke('#888bb4', [0.03, 0.54, 0.08], path([s * 2, -7 + j], [s * (10 - j * 0.45), -3, s * 6, 6 - j]), 0.37)
  arm.shape(linen, path([-7, 20], [0, 23, 7, 20], [8, 28], [0, 31, -8, 28]), 0.5, line)
  arm.stroke(dark, 0.85, path([-7, 22], [0, 25, 7, 22]))
  const hand = brush(l, wrist, s < 0 ? 34 : -48, s, 1.04)
  hand.shape(complexion, path([-4, 1], [-7, 7, -3, 13], [3, 14], [6, 10, 5, 6], [3, 1]), 0.37, '#985b78')
  for (let i = 0; i < 4; i++) {
    const x = i * 1.79 - 3,
      y = [17, 20, 19, 16][i]!
    const a = path([x, 10], [x - 0.34, 13, x + 0.73 * i, y - 1, x + 1.06 * i, y])
    hand.stroke('#ab657f', [2.91, 2.35, 1.22], a)
    hand.stroke(['#fff4eb', '#ffc0c0'], [2.54, 2.07, 1.21], a)
    hand.fill('#f4c2c1', oval(...a.at(-1)!, 0.61, 0.67))
    hand.stroke('#ffeae1', [0.09, 0.41, 0.05], a.slice(-3))
  }
  hand.stroke('#ffc8c6', [3, 2.4, 1.2], path([-3, 6], [-8, 9, -6, 14]))
  lace(l, path(arm.world([-8, 27]), [...arm.world([0, 31]), ...arm.world([8, 27])]), 3.4, 3.9, detail)
}
