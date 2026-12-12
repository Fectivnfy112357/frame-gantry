import { compact, layout, clearFringe } from './face-layout.ts'
import { brows, features, type Look } from './eyes.ts'
import { brush, at, path, oval, band, ink, sky, blue, snow, skin, rose, indigo, type P, type Layer } from './cel.ts'
const hair = ['#89859d', '#69667e', '#413f5b']
const dark = '#39334e'
export function coiffure(
  layers: Layer[],
  locks: Layer[],
  head: P,
  tilt: number,
  length: number,
  wind: number,
  bob: boolean
) {
  const h = brush(layers, head, tilt)
  h.shape(
    hair,
    path(
      [-18, -7],
      [-24, 6, -16, 16, -23, 19],
      [-20, 20, -16, 19],
      [-13, 26, -6, 23],
      [6, 22],
      [17, 26, 22, 20],
      [16, 13, 21, -8],
      [0, -19, -15, -18, -18, -7]
    )
  )
  for (const side of [-1, 1]) {
    if (bob) {
      for (let j = 0; j < 4; j++) {
        const x = side * (12 + 2 * j)
        const spine = path([x * 0.72, -10], [x * 1.32, 1, x * 0.75, 21, x + wind * 7, (29 - j * 2) * length])
        h.shape(hair, band(spine, [3.5, 5, 0.07], [4, 3, 0.02]), 0.58)
        h.stroke('#b3aac7', [0.1, 0.85, 0], spine)
      }
      continue
    }
    const bun = brush(layers, h.world([side * 9, -19]), tilt + side * 32)
    const loop = path([-6, 1], [-10, -12, 10, -12, 6, 1])
    bun.shape(hair, band(loop, [2.2, 2.7, 2]), 0.65)
    bun.stroke('#bbb4c9', [0, 1.1, 0], path([-6, -3], [-4, -9, 3, -10, 6, -5]))
    for (let j = -1; j <= 1; j++)
      bun.stroke(dark, [0.58, 0.05], path([j * 4, -10 + j * j * 2], [j * 3.7 + 1, -6 + j * j]))
    const [x, y] = h.world([side * 14, 14])
    const endX = x + side * (side < 0 ? 22 : 42) * length + wind * 6
    const endY = y + (side < 0 ? 93 : 74) * length
    const reach = side * (side < 0 ? 41 : 52) * length
    const sweep = path(
      [x, y],
      [x + side * 2, y + length * 66, x + reach, y + length * 37, x + reach, y + length * (side < 0 ? 72 : 62)],
      [x + reach, endY - 3, endX - side * 6, endY - 6, endX, endY + 3]
    )
    const b = brush(locks, [0, 0])
    b.shape(hair, band(sweep, [2.55, 1.9, 1.15, 0.75, 0.62, 1.3, 0.01], [3, 2.4, 1.45, 0.9, 0.7, 2, 0]), 0.46)
    b.stroke('#ada5bc', [0, 1.8, 0.4, 0.1, 0], sweep)
  }
}
export function face(
  layers: Layer[],
  head: P,
  tilt: number,
  eyes: 'closed' | 'open',
  wind: number,
  bob: boolean,
  look?: Look,
  pixels = 0
) {
  const { fill, shape, stroke, world } = brush(layers, head, tilt)
  const anchors = look ? layout(look, compact) : undefined
  const chin = anchors?.fringe ?? 0
  if (look && anchors) {
    const local: Layer[] = []
    features(local, { iris: 'jade', ...look }, anchors, pixels)
    layers.push(...local.map((l) => ({ ...l, contour: l.contour.map(world) })))
  } else {
    shape(
      skin,
      path(
        [-15, -6],
        [-17, 8, -11, 14, chin - 1, 19],
        [chin + 1, 20, chin + 4, 18],
        [14, 13, 16, 6, 15, -7],
        [6, -18, -9, -17, -15, -6]
      )
    )
    fill(
      '#f4ccc6',
      path([-15, -3], [-10, 6, -12, 10], [-12, 4, -6, -1], [1, 5], [4, 0], [14, 5], [13, -10], [-12, -10])
    )
    for (const side of [-1, 1]) {
      const e = brush(layers, world([side * 7, 5]), tilt, side, 1)
      e.stroke('#766178', [0.15, 0.68, 0.08], path([-3, -4.5], [0, -6.6, 4, -5.1]))
      e.fill('#ffadac', oval(1, 3.8, 4.4, 1.55), 0.27)
      for (let j = -1; j <= 1; j++) e.stroke(rose, 0.33, path([j * 1.4 + 0.4, 3.2], [j * 1.4 - 0.1, 4.25]))
      if (eyes === 'closed') {
        e.stroke(ink, [0.12, 0.86, 1.12, 0.05], path([-3.8, -0.3], [-1, 1.1, 2, 1.4, 5, -0.8]))
        e.stroke(ink, [0.82, 0.05], path([3, 0.3], [4.6, -1.2]))
      } else {
        e.shape('#fff', path([-4, 0], [0, -4, 4, -1], [3, 3, -2, 2], [-4, 0]), 0.32)
        e.shape(['#124c6c', '#36ac98', '#c8f27f'], oval(0, 0.1, 2, 2.1), 0.44)
        e.fill(ink, oval(0, -0.3, 1.16, 1.52))
        e.fill('#fff', oval(-0.8, -0.65, 0.69, 0.7))
        e.stroke(ink, [0.1, 1.28, 1.42, 0], path([-4, 0], [0, -4, 5, -1.4]))
      }
    }
    stroke('#d28c91', [0.6, 0.1], path([-0.8, 8], [-1.2, 8.8]))
    fill('#ef9a98', path([-2, 12], [0, 11.2, 1.8, 11.5], [0.7, 14, -2, 12]))
    stroke('#963e53', [0.1, 0.56, 0.1], path([-2.6, 11.9], [0, 11.2, 2.1, 11.6]))
  }
  const front: Layer[] = []
  const { fill: paint, stroke: line, shape: mass } = brush(front, [0, 0])
  mass(
    hair,
    path(
      [-18, 9],
      [-27, -3, -17, -23, -1, -21],
      [15, -22, 19, -8, 26, -3],
      [21, -3, 18, -5],
      [23, 1, 20, 9],
      [16, 3, 11, -1],
      [3, -4, -6, -9, -12, -2],
      [-17, 2, -18, 9]
    )
  )
  const lock = (start: P, mid: P, end: P, w: number, sheen: boolean) => {
    const tip = at(end, wind * 2 + chin * (Math.abs(end[0]) < 14 ? 0.87 : 0.18), 0)
    const curve = path(start, [...at(mid, chin * 0.36, 0), ...tip])
    const strand = band(curve, [w * 0.69, w, w * 0.75, 0.02], [w * 0.64, w * 0.86, w * 0.46, 0])
    if (look && Math.abs(end[0]) < 15)
      line(
        '#91566f',
        [0.1, w * 1.4, w, 0.05],
        curve.map((p) => at(p, 0.22, 0.87)),
        0.18
      )
    paint(hair, strand)
    if (look) {
      for (const k of [-0.42, 0.23, 0.61]) {
        const fine = curve.map((p, i) => at(p, k * w * Math.sin(Math.PI * ((i / curve.length) * 0.82 + 0.18)), 0.15))
        line(k < 0 ? '#42385e' : '#dcd7f8', [0.03, 0.24, 0.16, 0.02], fine, k < 0 ? 0.44 : 0.28)
      }
    }
    line(dark, look ? [0, 0.34, 0.52, 0.06] : [0, 0.56, 0.95, 0.3], strand.slice(0, curve.length))
    line(ink, look ? [0.18, 0.41, 0.03] : [0.5, 0.84, 0.05], strand.slice(curve.length))
    if (sheen) {
      const t = curve[Math.floor(curve.length * 0.42)]!
      line(
        '#d3d2e5',
        [0.05, 1.6, 0.11],
        path(at(t, -w * 0.7, 0.7), [...at(t, 0.25, -0.5), ...at(t, w * 0.6, -0.3)]),
        0.8
      )
    }
  }
  for (const side of [-1, 1]) {
    lock([side * 8, -14], [side * 22, -4], [side * 24, 10], 3.5, true)
    lock([side * 10, -13], [side * 22, 3], [side * 14, 18], 3.3, true)
    lock([side * 8, -14], [side * 15, 2], [side * 18, 11], 2.5, false)
  }
  lock([1, -16], [-11, -12], [look ? -24 : -28, -6], 3.7, false)
  lock([-1, -17], [-15, -11], [look ? -14 : -12, look ? 4 : 6], look ? 3.3 : 4.1, true)
  lock([2, -17], [8, -6], [21, 1], 4.2, true)
  lock([1, -16], [6, -1], [12, look ? 0.1 : 4], look ? 2.8 : 3.5, false)
  lock([-3, -16], [look ? -7 : -6, -5], [look ? 1 : 2, look ? 4.2 : 6], look ? 3.5 : 5.1, false)
  lock([-4, -12], [-2, -3], [-0.2, 2.8], 2.25, false)
  if (look) {
    lock([-4, -15], [-12, -3], [-4, 1.8], 1.5, false)
    lock([0, -15], [1, -4], [6, 1], 1.25, false)
    lock([0, -17], [4, -8], [15, -4], 1.75, false)
  }
  paint(
    ['#9793ac', '#807c95'],
    path([-15, -12], [-9, -23, 7, -24, 15, -12], [10, -14, 7, -11], [3, -14, -2, -10], [-10, -15, -15, -12])
  )
  if (look) {
    for (let i = -7; i <= 7; i++) {
      const root: P = [i * 0.74, -20 + 0.035 * i * i]
      const tip: P = [i * 1.96, -9 - 0.44 * Math.cos(i * 3) + 0.06 * i * i]
      line(
        i % 3 === 0 ? '#4c4761' : '#e1dafa',
        [0.01, 0.23, 0.08, 0.01],
        path(root, [i * 1.4, -17, i * 1.2, -15, ...tip]),
        0.35
      )
    }
  }
  line('#ccc8e2', [0, 1.45, 0], path([-14, -12], [-10, -17, -6, -17]))
  line('#f4f1ff', [0, 1.24, 0], path([9, -14], [14, -12, 17, -8]))
  line('#423c5a', [0, 0.44, 0], path([2, -17], [3, -8, 8, -4]))
  line('#4f4768', [0, 0.48, 0.06], path([-5, -17], [-9, -10, -9, -4]))
  line('#eedff7', [0.08, 0.6, 0.05], path([-9, -12], [-6, -11, -3, -12]))
  for (const side of [-1, 1]) {
    line(dark, [0, 0.47, 0.1], path([side * 15, -14], [side * 25, -6, side * 25, 7, side * 19, 12]))
    line('#efedf8', [0, 0.73, 0], path([side * 13, -8], [side * 15, -6, side * 16, -5]))
  }
  if (anchors && look) {
    clearFringe(front, 0, anchors)
    brows(front, anchors, look, 0.54)
  }
  layers.push(...front.map((l) => ({ ...l, contour: l.contour.map(world) })))
  for (const side of [-1, 1]) {
    const b = brush(layers, world([side * 15, 11]), tilt + side * 8)
    b.shape(blue, oval(0, 0, 3.6, 5), 0.8)
    b.shape(sky, path([-3, -1], [0, -6], [3, 0], [0, 4]), 0.55)
    b.shape(snow, path([-3, 4], [3, 3], [2, 9], [-1, 11], [-3, 8]), 0.55, indigo)
    b.fill('#fff', oval(-0.5, -2, 0.9, 1.4))
  }
  const bow = brush(layers, world(bob ? [15, -7] : [0, -21]), tilt + (bob ? 50 : 0))
  for (const s of [-1, 1]) {
    bow.shape(s < 0 ? sky : blue, path([0, 0], [s * 1, -7, s * 5, -9], [s * 7, -4, s * 5, 1, s * 1, 2]), 0.7)
    bow.fill('#fff', path([s * 4, -6], [s * 4, -2], [s * 2, -1]))
  }
  bow.shape('#d5fcff', oval(0, 0, 1.6, 1.6), 0.45)
}
