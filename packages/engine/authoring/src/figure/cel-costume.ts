import {
  along,
  brush,
  at,
  path,
  oval,
  ink,
  indigo,
  sky,
  blue,
  skin,
  rose,
  night,
  seam,
  snow,
  gold,
  type P,
  type Layer
} from './cel.ts'
export function leg(layers: Layer[], root: P, knee: P, ankle: P, front: boolean) {
  const b = along(layers, root, knee, 48)
  b.shape(
    front ? skin : ['#dc969d', '#ffddcf'],
    path([-9, 0], [-12, 16, -7, 28, -5.9, 44], [-5.3, 52, 5.8, 49], [5.5, 30, 12, 20, 9, 0]),
    0.82
  )
  b.fill(['#c57e97', '#ffd6cf'], path([-9, 0], [-9, 22], [-5, 13, 9, 12], [9, 0]))
  b.fill('#ffd5d1', path([-6, 38], [-4, 44, -1, 45], [-3, 47, -5, 45]))
  b.stroke('#cc8486', [0, 0.54, 0], path([-5, 40], [-3.6, 43, -1.7, 43]))
  const c = along(layers, knee, ankle, 60)
  c.shape(
    skin,
    path([-5.9, -3], [-5.6, 5, -8, 12, -6, 24], [-4, 39, -3, 47, -4, 60], [3, 60], [4, 41, 10, 19, 5.6, -3]),
    0.74
  )
  c.fill(skin, path([-5.5, -4.8], [-5.45, 1.6], [5.45, 1.6], [5.28, -5]))
  c.fill('#ffe2de', path([-5.3, 0], [-4.3, 5, -5.7, 11], [-4.4, 9, -2, 6], [-2.5, 1]))
  const cuff = front ? 14 : -20
  const sock = along(layers, front ? c.world([0, cuff]) : b.world([0, 14]), ankle, 48)
  const w = front ? 6.5 : 7.4
  sock.shape(
    front ? night : ['#272042', '#100f1f'],
    path([-w, 0], [-w - 1, 11, -3.4, 34, -3.7, 48], [4, 48], [4, 35, w + 2, 10, w, 0], [2, 2, -3, 2, -w, 0]),
    0.72
  )
  sock.shape(sky, path([-w, 0], [-1, 2.7, w, 0], [w, 3.6], [1, 7, -w, 4]), 0.54)
  sock.stroke('#837dc0', [0, 1.2, 0.2], path([2, 6], [5, 18, 2, 32]), 0.64)
  sock.fill('#fff', oval(-1, 9, 0.68, 0.98))
}
export function bodice(layers: Layer[], neck: P, waist: P, width: number) {
  const b = along(layers, neck, waist, 49)
  const { shape, fill, stroke } = b
  shape(
    skin,
    path([-5, -11], [-4, 3, -17, 6], [-23, 7, -21, 15], [-12, 27], [9, 33], [22, 12], [19, 5, 7, 3, 5, 0], [5, -13])
  )
  fill(rose, path([-5, -10], [-5, 1], [-2, 6, 5, 2], [5, -10]))
  stroke('#b3667f', [0, 0.62, 0], path([-12, 10], [-7, 10, -2, 13]))
  const w = width
  shape(
    snow,
    path(
      [-19, 16],
      [-14, 22, -8, 22, 0, 19],
      [10, 19, 17, 13],
      [17, 23, w - 1, 30, w, 45],
      [w + 5, 55],
      [2, 67],
      [-w - 5, 54],
      [-w + 2, 39, -19, 30, -19, 16]
    )
  )
  fill('#d5d3f5', path([-16, 20], [13, 24], [13, 34], [5, 40, 2, 35], [-5, 30, -12, 34]))
  fill('#faf9ff', path([-9, 33], [-2, 35], [0, 49], [-4, 45]))
  fill('#cac8fa', path([3, 26], [14, 24], [w - 2, 43, w + 3, 54], [6, 60], [9, 45, 3, 26]))
  for (let i = -1; i <= 1; i++) {
    stroke('#938ece', [0, 0.73, 0.15], path([i * 8, 31], [i * 6 - 3, 38, i * 8, 52]))
  }
  for (let j = 0; j < 3; j++) {
    stroke('#adaad9', [0, 0.52, 0.1], path([-11 + j, 33 + j * 3], [-7 + j, 36 + j * 3, -6 + j, 39 + j * 3]))
  }
  for (const s of [-1, 1]) {
    const p = brush(layers, b.world([0, 0]), (Math.atan2(neck[0] - waist[0], waist[1] - neck[1]) * 180) / Math.PI, s, 1)
    p.shape(sky, path([2, 20], [8, 17, 18, 7], [23, 11, 26, 23, 21, 31], [6, 31, 2, 26, 2, 20]))
    p.fill('#477ff4', path([5, 24], [15, 26, 22, 18], [24, 26, 20, 30], [9, 29, 5, 24]))
    p.fill('#fff', path([5, 19], [14, 14, 18, 7], [19, 9], [7, 20]))
    p.stroke(ink, [0.5, 2.5, 1], path([4, 25], [10, 29, 21, 30]))
    p.shape(snow, path([2, 3], [6, -3], [10, 3], [4, 9]), 0.62)
    p.shape(sky, path([7, -3], [12, 4], [10, 8], [6, 2]), 0.58)
  }
  shape(gold, path([2, 12], [4, 16, 5, 26, 5, 33], [-4, 31], [1, 25, 2, 12]), 0.68)
  fill('#fff384', path([2, 21], [3, 30], [-2, 30]))
  shape(['#7bfafa', '#008f9a'], path([2, 11], [4, 14], [2, 17], [0, 14]), 0.65)
  stroke(indigo, [0.8, 1, 0.65], path([5, 31], [5, 43, 8, 55]))
  shape(blue, path([7, 53], [10, 57], [7, 60], [4, 56]))
}
export function skirt(layers: Layer[], hip: P, angle: number, flare: number) {
  const b = brush(layers, hip, angle, flare, 1)
  const { fill, shape, stroke } = b
  const hem = (x: number) => 19 - 4 * x * x + 1.6 * Math.cos(x * 7) - x * 2
  const edge = (x: number): P => [x * 31, hem(x)]
  shape(night, path([-29, 12], [-42, 22, 27, 29, 32, 12], [0, -1]))
  for (let i = 0; i < 8; i++) {
    const u = i / 4 - 1,
      v = u + 0.25,
      [x, y] = edge(u),
      [xx, yy] = edge(v)
    const root: P = [u * 18, -9]
    shape(
      i % 2 ? blue : ['#649bff', '#346beb'],
      path(
        root,
        [x * 0.87, y * 0.56, x, y],
        [x + 1, y + 3, xx - 1, yy + 2, xx, yy],
        [xx * 0.83, yy * 0.56, v * 18, -9]
      ),
      0.5,
      indigo
    )
    fill('#2849b6', path(root, [x, y], [x + 2.3, y + 0.4], [x * 0.68, 6]), 0.75)
    stroke('#95ccff', [0.12, 0.84, 0.05], path([u * 16 + 2, -2], [x * 0.75 + 3, 8, x + 4, y - 2]))
  }
  shape(
    snow,
    path([-18, -10], [-25, -1, -26, 4], [0, 6, 18, 21], [24, 11, 19, -5], [13, -1, 10, 7], [-10, 3, -18, -10]),
    0.68
  )
  shape(sky, path([-17, -14], [-7, -3, 13, -1], [12, 5], [-6, 4, -21, -8]), 0.66)
  fill('#2061d0', path([-7, -4], [6, 1, 12, 0], [12, 3], [0, 1, -7, -4]))
  stroke('#f0faff', [0, 0.7, 0], path([-18, -7], [-10, 1, 10, 4]))
  stroke('#fff', 0.65, path([-17, -10], [-9, -3, 10, 1]))
  for (const s of [-1, 1]) {
    const p = brush(layers, b.world([s * 19, -3]), angle, s, 1)
    p.shape(gold, path([-3, 2], [8, -4, 10, -6], [10, 1, 7, 7], [2, 7, -3, 2]))
    p.fill('#fffa88', path([1, 2], [9, -4], [6, 4], [2, 4]))
    p.stroke('#a45530', [0.78, 0.15], path([1, 1], [7, -1]))
  }
  shape(blue, path([9, -8], [13, -3], [10, 1], [6, -3]))
  stroke(indigo, [0.6, 1.1, 0.44], path([11, -3], [15, 14, 16, 26], [24, 60, 37, 111]))
  stroke(ink, [0.5, 1.1, 0.3], path([16, 21], [26, 52, 41, 122]))
}
export function bell(
  layers: Layer[],
  shoulder: P,
  elbow: P,
  side: number,
  volume: number,
  raised: boolean,
  fitted: boolean
) {
  if (fitted) {
    const b = along(layers, shoulder, elbow, 34)
    const w = volume * 9
    b.shape(
      snow,
      path([-6, -1], [-w - 6, 2, -w, 13, -6, 25], [-6, 35], [0, 38, 6, 35], [6, 19, w + 5, 6, 6, -1], [0, -5, -6, -1])
    )
    b.fill('#c5c4eb', path([-6, 0], [-w, 6, -6, 20], [-5, 9, -3, 7]))
    b.shape(blue, path([-6, 22], [0, 24, 7, 22], [7, 31], [0, 34, -7, 31]), 0.72)
    b.stroke(gold, 0.8, path([-6, 27], [0, 29, 7, 27]))
    b.shape(sky, oval(0, 7, 3.1, 3.5), 0.55)
    return
  }
  const opening = raised ? at(elbow, -14, -8) : at(elbow, side * 5, 2)
  const b = along(layers, shoulder, opening, 34)
  b.shape(snow, path([-6, 0], [-8, 11, -12, 13, -14, 26], [0, 31, 14, 26], [12, 11, 6, 12, 6, 0]))
  const puff = brush(layers, shoulder, side * 1, side, 1)
  puff.shape(sky, path([-3, 6], [1, -1, 8, -4, 15, -2], [14, 4, 9, 10, 3, 13]), 0.74)
  puff.fill('#e4ffff', path([0, 4], [6, -2, 13, -2], [10, 1, 3, 4]))
  puff.shape(snow, path([5, 6], [15, 3, 15, 10], [10, 11, 12, 17], [4, 14], [2, 10]), 0.6)
  puff.shape('#8fd1c4', path([8, 9], [14, 6], [14, 9], [10, 13]), 0.64)
  const w = volume * (raised ? 16 : 15)
  b.shape(night, path([-w, 32], [-w, 38, w, 39, w, 32], [w, 23, -w, 22, -w, 32]))
  b.shape(blue, path([-7, 7], [-6, 16, -w - 2, 19, -w, 32], [0, 27, w, 32], [w + 2, 25, 6, 17, 7, 6], [2, 11, -7, 7]))
  b.fill(sky, path([-6, 12], [-4, 14, 5, 11], [-2, 16, -6, 24], [-11, 27]))
  b.shape(
    raised ? night : snow,
    path([-w, 32], [-w + 4, 25, -5, 24, 0, 29], [4, 22, 11, 25, w, 32], [1, 37, -w, 32]),
    0.72
  )
  b.fill(raised ? '#110f21' : '#dadbff', path([-w + 0.7, 32], [-6, 28, 0, 29], [-4, 29, -5, 33]))
  b.stroke('#b5b4de', [0, 0.66, 0.1], path([2, 30], [6, 27, 10, 29]))
  b.stroke('#e6f9ff', [0.2, 1, 0.2], path([-9, 17], [-1, 20, 8, 15]))
  b.fill('#254ba9', path([6, 11], [5, 18, 10, 23], [5, 20, 3, 17]), 0.68)
  b.stroke('#d7faff', [0.3, 0.78, 0.15], path([-8, 15], [-1, 18, 8, 13]))
  b.shape('#c2f7ff', path([-1, 17], [0, 15], [1, 17], [0, 19]), 0.33, indigo)
  b.stroke('#d9eaff', [0, 0.87, 0], path([-10, 25], [-6, 22, -3, 21]))
}
export function arm(layers: Layer[], elbow: P, wrist: P, up: boolean, tilt = 0) {
  const b = along(layers, elbow, wrist, 34)
  b.shape(night, path([-5.5, -3], [-7, 2, -4, 23, -3, 34], [3, 34], [4, 21, 8, 4, 5, -3], [2, -6, -5, -6, -5.5, -3]))
  b.stroke(seam, [0.18, 1.1, 0.08], path([3, 0], [4, 12, 2, 24]))
  b.shape(snow, path([-4, 29], [0, 30, 4, 29], [4.6, 36], [1, 38, -4, 36]), 0.6)
  b.stroke('#8c91d0', 0.55, path([-4, 31], [0, 32, 4, 31]))
  const hand = brush(layers, wrist, up ? 201 + tilt : -6)
  if (up) {
    hand.shape(['#77818a', '#d9dfe4'], path([-2, -3], [2, -3], [2.7, 8], [-2.7, 8]), 0.55)
    hand.shape(['#a6bec4', '#526371'], oval(0, 10.7, 3.4, 3.85), 0.6)
    hand.stroke('#d8e6e3', 0.55, path([-2.6, 8], [0, 7, 2.6, 8]))
  }
  hand.shape(skin, path([-3, 2], [-3.1, 7, -1, up ? 8 : 10], [2, up ? 8 : 10], [3.6, 7, 2.7, 2]), 0.6)
  for (let j = 0; j < 4; j++) {
    const x = j * 1.27 - 1.7
    const tip = up ? at([x, 7], -3, -1.15 * j) : ([x + j * 0.3, 11 + Math.sin(j * 1.25) * 2.8] as P)
    hand.stroke('#774e61', 1.75, path([x, up ? 8 - j * 1.18 : 7], [x + 1, up ? 7 - j : 9, ...tip]))
    hand.stroke(skin, 1.16, path([x, up ? 8 - j * 1.18 : 7], [x + 1, up ? 7 - j : 9, ...tip]))
  }
  hand.stroke('#925467', [1.9, 0.6], path([-2, 4], [-4, 6, -3.5, 8]))
  hand.stroke(skin, [1.28, 0.2], path([-2, 4], [-4, 6, -3.5, 8]))
}
