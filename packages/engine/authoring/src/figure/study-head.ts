import { path, brush, ink, band, oval, at, type Layer, type P } from './cel.ts'
import { palettes, tones, type Study, type Rig } from './study-rig.ts'
const gleam = '#fff3c9'
export function profile(back: Layer[], front: Layer[], d: Study, r: Rig) {
  const { head, pitch } = r
  const skin = tones[d.tone],
    p = palettes[d.palette]
  const [light, hair, shade] =
    d.hair === 'knot'
      ? ['#f09060', '#ae433b', '#52213a']
      : d.hair === 'crop'
        ? ['#e7dbc1', '#8c999a', '#384455']
        : ['#886078', '#392844', '#151934']
  const rear = brush(back, head, pitch)
  const { shape, fill, stroke, world } = brush(front, head, pitch)
  const breeze = d.wind,
    broad = d.build
  const flow = d.pose === 'dash' ? 1 : 0.28
  const root: P = [11, -10]
  if (d.hair === 'tail') {
    for (let j = 0; j < 7; j++) {
      const t = j / 6
      const end: P = [12 + flow * 44 + 24 * t + 12 * breeze, 54 - 39 * flow - 21 * t + 9 * Math.sin(t * 6)]
      const spine = path(root, [42, -38 + 26 * t, 24 + 23 * t, end[1] + 4 - 20 * t, ...end])
      rear.shape([shade, hair, shade], band(spine, [3, 6, 3, 0.03], [1, 5, 2, 0]), 0.56)
      rear.stroke(light, [0.1, 1.2, 0.38, 0.04], spine, 0.65)
      rear.stroke(
        hair,
        [0.1, 0.53, 0],
        path([13, -11], [40, -38 + 26 * t, 31, end[1] + 10, end[0] + 4, end[1] + j - 4])
      )
    }
    rear.shape(p[1], oval(14, -11, 4, 6))
  } else if (d.hair === 'knot') {
    rear.shape([light, hair, shade], oval(9, -17, 11, 10), 0.72)
    for (let j = 0; j < 6; j++)
      rear.stroke(shade, [0.06, 0.72, 0.1], path([0, -17], [5 + j, -28, 20, -24 + j, 15, -10]))
    rear.stroke(gleam, [0.2, 2, 0.4], path([-1, -19], [13, -16, 14, -8]))
    for (let j = 0; j < 5; j++) rear.shape(j % 2 ? p[0] : p[1], oval(2 + 3 * j, -19 + j * 1.7, 1.75, 1.68), 0.26)
  }
  rear.shape(shade, oval(2, 0, 17, 19))
  const jaw = 17 + 4 * (broad - 1)
  shape(
    [skin[0], skin[1]],
    path(
      [-14, -8],
      [-17, -3, -15, 1, -16, 3],
      [-19, 6, -18, 6.5],
      [-15.8, 7.3],
      [-16, 10, -14, 11],
      [-13, 16, -10, jaw],
      [-6, jaw + 1, 1, 14, 6, 9],
      [14, 0, 8, -14, -2, -14]
    ),
    0.65
  )
  fill(skin[2], path([-14, -7], [-15, 0], [-11, -4, -8, -5], [-3, -3, 1, 7], [3, 12], [11, 4, 8, -10]), 0.53)
  fill(skin[2], oval(-7, 6, 5, 2.5), 0.35)
  stroke('#924045', [0.14, 0.65, 0.08], path([-15.6, 9.8], [-13, 10, -11.5, 9.2]))
  stroke(skin[2], 0.44, path([-17, 6.1], [-15, 6.7]))
  stroke(shade, [0.12, 1.1, 0.36], path([-14, -2.8], [-11, -4.1, -6, -3.1]))
  if (d.pose === 'balance') {
    stroke(ink, [0.3, 1.16, 0.08], path([-15, 0.6], [-11, 3, -7, 1.8]))
  } else {
    fill('#fff4de', path([-14, 1], [-11, -1, -7, 1.2], [-11, 4.5, -14, 2.3]))
    fill(ink, oval(-12, 1.38, 1.38, 1.9))
    fill('#fcffeb', oval(-12.6, 0.83, 0.46, 0.46))
    stroke(ink, [0.1, 1.25, 0.28], path([-15.4, -0.1], [-13, 1, -11, -1.4, -7, 1.5]))
  }
  for (let i = 0; i < 4; i++) stroke(skin[3], 0.23, path([-10 + i * 1.2, 5.8], [-9.3 + i * 1.2, 4.6]), 0.6)
  shape(
    [hair, shade],
    path(
      [-17, -4],
      [-21, -14, -7, -23, 5, -20],
      [22, -18, 23, 4, 14, 14],
      [12, 17, 5, 18],
      [6, 13, 2, 9],
      [-2, 6, -4, -6, -9, -10],
      [-13, -8, -17, -4]
    ),
    0.8
  )
  for (let j = 0; j < 7; j++) {
    const t = j / 6
    const axis = path(
      [-9 + t * 9, -16],
      [3 + 14 * t, -14, 3 + 12 * t, 3 + 8 * t, 10 + 12 * t + 4 * breeze, 10 + 6 * Math.cos(t * 6)]
    )
    fill([hair, shade], band(axis, [1.6, 4.5, 3, 0.01], [1, 4, 3.7, 0]))
    stroke(shade, [0, 0.7, 0.2], axis)
    stroke(light, [0, 1.18, 0.4, 0], axis, 0.6)
  }
  for (let j = 0; j < 5; j++) {
    const x = -11 + j * 3
    const tip = -20 + j * 5 + breeze
    const spine = path([x, -15], [x - 6, -12, tip + 1, -4, tip, -1 + j * 0.8])
    fill([hair, shade], band(spine, [1.2, 2.6, 0.05], [1.2, 3.1, 0.06]))
    stroke(shade, [0, 0.52, 0.09], spine)
  }
  stroke(light, [0, 1.2, 0.14], path([-16, -11], [-9, -20, 4, -17, 10, -10]))
  stroke(gleam, [0.12, 0.73, 0.05], path([-14, -14], [-8, -19, -3, -18]))
  stroke(hair, [0.25, 0.48, 0.01], path([-17, 1], [-25, -15, -5, -24, 7, -20]))
  shape(skin[1], oval(3.5, 5.2, 3.3, 4.2), 0.55)
  stroke(skin[3], [0.08, 0.7, 0.18], path([2, 5], [5, 1, 7, 5, 3, 7]))
  shape(gleam, oval(3.6, 8.7, 1.23, 1.23), 0.39)
  if (d.hair === 'knot') {
    stroke(gleam, 0.53, path([3.6, 9], [2, 15]))
    shape(p[1], path([2, 13], [4, 16], [2, 20], [0, 16]), 0.43)
  }
  if (d.hair === 'crop') {
    stroke(ink, 0.85, path([-6, 0.5], [3, 3]))
    shape('#9baaa4', oval(-11, 1.6, 4.75, 4), 0.65)
    stroke(ink, [0.12, 1.14, 0.08], path([-15, 1.4], [-12, 0.3, -8, 1.4]))
    fill(ink, oval(-12, 1.6, 1.03, 1.23))
    stroke('#fff', 1, path([-12, 4], [-8, -1]))
    const beard = path([0, 4], [-5, 15, -12, 10], [-16, 10], [-17, 18, -10, 23], [4, 18, 4, 8])
    shape([hair, shade], beard, 0.52)
    for (let j = 0; j < 6; j++)
      stroke(light, [0.1, 0.6, 0.08], path([-14 + j * 2, 13], [-12 + j * 2, 17, -11 + j * 1.2, 19]))
  }
  const flick = world([10, 0])
  brush(front, [0, 0]).stroke(
    shade,
    [0, 0.58, 0.07],
    path(flick, [...at(flick, 9, 14), ...at(flick, 15 + 4 * breeze, 11)])
  )
}
