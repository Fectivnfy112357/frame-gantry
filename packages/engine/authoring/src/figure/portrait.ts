import { Brush, curve, oval, offset, samples, unit, rad, type Point } from './brush.ts'
import type { Head } from './cranium.ts'
import type { Colors, Design } from './design.ts'

type Eye = Head['eyes'][number]
export const focalEye = (head: Head) => head.eyes[head.s > 0 ? 0 : 1]!
function drawEye(brush: Brush, d: Design, p: Colors, eye: Eye, head: Head) {
  const { alpha, center, width, sign, slope } = eye
  if (width < 0.3 || !alpha) return
  const start = brush.layers.length
  const q = brush.local(center, Math.atan(slope * 0.63) / rad, (sign * width) / 26, 1 - 0.17 * Math.abs(head.h))
  const closed = d.mood === 'rest' || (d.mood === 'wink' && eye === focalEye(head))
  const joy = d.mood === 'joy',
    low = d.mood === 'thoughtful'
  const upper = (t: number) => 1 - 2 * t + (closed ? 3 : low ? -5 : joy ? -6.8 : -8.7) * Math.sin(Math.PI * t) ** 0.74
  const lower = (t: number) => 1 - 2 * t + (low ? 5 : joy ? 4.4 : 6.4) * Math.sin(Math.PI * t) ** 0.8
  const lid = (fn: (t: number) => number) => samples(54, (t) => [26 * t - 13, fn(t)])
  const top = lid(upper)
  q.line(p.shadow, curve([-12, low ? -20 : -17], [-4, low ? -14 : -24, 5, -24, 12, -18]), [0.05, 1.3, 0.65, 0.05])
  q.line(
    '#be7568',
    top.slice(7, 49).map((pt) => offset(pt, 0, -3)),
    [0.05, 0.42, 0.02],
    0.75
  )
  const ink = '#2a172e'
  if (!closed) {
    const socket = top.concat(lid(lower).reverse())
    q.fill(['#a285a0', '#fffcfa', '#fffaec'], socket)
    const pupilX = -1.2 + sign * (d.gaze * 3 + head.s * 2.2)
    const g = q.clip(socket).local([pupilX, low ? -0.4 : -1.25])
    const disc = oval(0, 0, 8.35, 9.1)
    g.fill([ink, p.shadow, p.iris, '#fff7ba'], disc)
    g.line(ink, disc, 1.05)
    g.fill([ink, p.shadow, p.iris, '#fff8d1'], oval(0, 0, 7.65, 8.35))
    const detail = 24 + Math.round(d.detail * 80)
    for (let i = 0; i < detail; i++) {
      const a = i * 2.39996,
        r = 5.6 + 2 * Math.sin(2.89 * i) ** 2
      g.line(
        i % 3 ? '#fff3c2' : ink,
        [
          [3 * Math.cos(a), 3.4 * Math.sin(a)],
          [r * Math.cos(a), r * 1.08 * Math.sin(a)]
        ],
        [0.02, 0.23, 0.01],
        0.34
      )
    }
    g.fill([ink, '#461b3d', ink], oval(0, 0, d.pupil * 3.6, d.pupil * 4.9))
    g.line('#fff4b5', curve([-4, 4], [-3, 6.4, 2, 7, 4, 4.8]), [0.05, 0.78, 0.02], 0.66)
    q.clip(socket).fill(
      ink,
      top.concat(
        top
          .slice()
          .reverse()
          .map(([x, y]) => [x, y + 2.4] as Point)
      ),
      0.26
    )
    for (const [x, y, r] of [
      [-4, -4.4, 1.7],
      [-2, -2.4, 0.55],
      [4.6, 2.85, 0.79],
      [3.15, 4, 0.33]
    ] as const)
      g.fill('#fffef7', oval(x * sign, y, r, r))
    q.line(ink, lid(lower).slice(6), [0.05, 0.32, 0.48, 0.13])
    for (let i = 0; i < 4; i++) {
      const t = 0.56 + 0.1 * i,
        x = 26 * t - 13,
        y = lower(t)
      q.line(ink, curve([x, y], [x + 0.9, y + 0.2, x + 1.3, y + 1.45]), [0.4, 0.02])
    }
  }
  q.line(ink, top, [0.07, 1.32, 1.8, 2.9, 1.55])
  for (const t of [0.53, 0.74, 0.84, 0.92, 1]) {
    const x = 26 * t - 13,
      y = upper(t),
      reach = t ** 4 * 5
    q.fill(
      ink,
      curve(
        [x - 2, y - 0.65],
        [x + 0.8, y - 0.5, x + 1 + reach, y - 2.3 - reach * 0.24],
        [x + 1.7, y + 0.62, x - 0.25, y + 0.8]
      )
    )
  }
  for (const layer of brush.layers.slice(start)) layer.opacity *= alpha
}
export function visage(b: Brush, d: Design, p: Colors, h: Head) {
  b.shape(p.skin, h.outline, '#733849', 0.92)
  const q = b.clip(h.outline)
  for (const eye of h.eyes) {
    if (!eye.alpha) continue
    const cheek = q.local(h.skin(26 * eye.sign, 16))
    for (let i = 0; i < 11; i++) cheek.fill('#ff6262', oval(0, 0, 4 + i, 2 + 0.56 * i), 0.035 * eye.alpha)
    for (let i = -2; i < 3; i++)
      cheek.line(
        '#bf4050',
        [
          [2 * i, -1],
          [2 * i - 1, 1.3]
        ],
        0.27,
        0.48 * eye.alpha
      )
    cheek.fill('#fff3dc', oval(-2, -2, 1, 0.5), eye.alpha)
    drawEye(q, d, p, eye, h)
  }
  const n = q.local(h.nose, 0, h.s < 0 ? -1 : 1, 1)
  n.fill(['#ffddc1', '#c56b62'], curve([-4 * Math.abs(h.s), -7], [0.6, 0.4], [-2, 2, -4, 0.6]), 0.6)
  n.line('#913654', curve([-2.1, 0.87], [0.1, 1.6, 0, -0.5]), [0.04, 0.73, 0.02])
  n.fill('#fff9de', oval(-0.75, -1.4, 0.7, 0.47))
  const smiling = d.mood === 'joy',
    low = d.mood === 'thoughtful'
  const lip = q.local(offset(h.mouth, -4 * h.s ** 3, smiling ? -2 : 0), -h.h * h.s * 45, 0.42 + 0.58 * h.c, 1)
  const corners = low ? 1.8 : smiling ? -2.75 : -0.95
  const mouth = curve([-9, corners], [-4, 0.1, -2, 1, 1, 0.8], [4, 0.85, 9, corners])
  if (smiling) {
    lip.fill(['#69203b', '#d64759', '#ffa89c'], mouth.concat(curve([9, corners], [4, 9, -5, 9, -9, corners])))
    lip.fill('#fffde6', mouth.concat(curve([9, corners], [4, 3, -4, 3, -9, corners])))
  }
  lip.line('#9f3545', mouth, [0.13, 0.62, 0.24, 0.72, 0.12])
  lip.fill('#fff6dd', oval(0, smiling ? 7 : 3, 2.5, 0.56))
}

function strand(q: Brush, p: Colors, axis: Point[], w: number, lit: boolean) {
  q.line(p.ink, axis, [0.5, w * 0.93 + 1, w + 1, w * 0.6, 0.32])
  q.line([p.shadow, lit ? p.shine : p.hair, p.hair, p.shadow, p.hair], axis, [0.1, w * 0.93, w, w * 0.56, 0.01])
  for (const k of [-0.28, 0.18, 0.32]) {
    const hair = axis.map(([x, y], i): Point => [x + k * w * Math.sin((Math.PI * i) / (axis.length - 1)), y])
    q.line(k < 0 ? p.ink : p.shine, hair, [0.02, 0.59, 0.25, 0.02], 0.56)
  }
}
export function coiffure(back: Brush, front: Brush, d: Design, p: Colors, h: Head) {
  const width = 72 + 9 * d.volume,
    height = 78 + 13 * d.volume,
    fall = d.hair === 'waves' ? 138 : d.hair === 'bob' ? 75 : 43
  const { s, c, project } = h
  const scalp = (a: number, t: number, r = 0): Point =>
    project([
      (width + r) * Math.sin(t) * Math.sin(a),
      -18 - (height + r) * Math.cos(t),
      -6 + (width + r) * Math.sin(t) * Math.cos(a)
    ])
  const drift = d.wind * 38 - 18 * s

  const skullCenter = project([0, -18, -6])
  const [bx, by] = skullCenter
  if (d.subject === 'floating' && d.hair === 'waves') {
    for (const side of [-1, 1])
      for (let i = 0; i < 9 + d.detail * 11; i++) {
        const reach = 143 + 39 * Math.sin(i * 3.8)
        const x = side * (reach + 51 * Math.sin(4 * i)),
          y = 108 + i * 8
        const line = curve(
          [side * 29, -62],
          [
            side * (145 + 17 * Math.cos(i * 3.11)),
            -24 + i * 3,
            side * (64 + 43 * Math.sin(i)),
            y - 132,
            side * reach,
            y - 110
          ],
          [side * (reach + 75), y - 88, x - 95 * side, y - 10, x, y],
          [x + side * 55, y + 9, x + side * 61, y - 38, x + side * 34, y - 31]
        )
        strand(back, p, line, 16 + (i % 8), i % 4 === 0)
      }
  }
  const rearRadius = width * (1 - 0.57 * Math.abs(s)),
    rearX = bx - s * width * 0.46
  const rear = back.local([rearX, 0], 0, rearRadius / width, 1).local([-bx, 0])
  rear.fill(
    [p.hair, p.shadow, p.ink, p.shadow],
    curve(
      [bx - width, -18],
      [bx - 71, -129, bx + 75, -121, bx + width, -18],
      [bx + width, 28, bx + drift + 46, fall],
      [bx + drift, fall - 18, bx + drift - 54, fall + 6],
      [bx - 74, 26, bx - width, -18]
    )
  )
  if (d.hair === 'knot' || d.hair === 'tail') {
    const [x, y] = project([30, -68, -60])
    if (d.hair === 'tail') {
      for (let i = 0; i < 9; i++)
        strand(
          back,
          p,
          curve(
            [x, y],
            [
              x + 90 + 5 * i,
              y - 88 + 7 * i,
              x + 78 + drift + i * 6,
              58 - 13 * i,
              x + 123 + drift + i * 3,
              32 - i * 6 + 22 * Math.sin(i * 2)
            ]
          ),
          28 - i,
          i % 3 === 1
        )
    }
    back.shape([p.shadow, p.hair, p.ink], oval(x, y, 34, 36), p.ink)
    for (let i = 0; i < 6; i++)
      back.line(p.shine, curve([x - 25, y + 19], [x - 23 + i * 5, y - 32, x + 19, y - 28]), [0.1, 0.91, 0.06], 0.7)
  }
  for (let i = 0; i < 16; i++) {
    const t = i / 15,
      x = bx + (t - 0.5) * width * 1.86,
      y = fall + 12 * Math.sin(i * 21)
    const end = x + drift + 16 * Math.cos(i * 2)
    strand(
      rear,
      p,
      curve([x, -40], [x - 24, 24, end + 22, y - 18, end, y], [end - 7, y + 9, end - 14, y - 1]),
      18 + (i % 4),
      i % 4 === 0
    )
  }
  // 颅顶发盖沿旋转后的发际闭合。前额与耳后使用不同的终止纬度。
  const cap = samples(80, (t) => [bx - width * Math.cos(t * Math.PI), by - height * Math.sin(t * Math.PI)])
  const edge = samples(72, (t) => {
    const a = (0.5 - t) * Math.PI - d.yaw * rad
    return scalp(a, 1.22 + 0.46 * unit((0.56 - Math.cos(a)) * 2.6))
  })
  front.shape([p.hair, p.shadow, p.hair], cap.concat(edge), p.ink, 0.7)
  for (const side of [-1, 1]) {
    const ear: [number, number, number] = [50 * side, 9, 0]
    if (!h.visible(ear)) continue
    const [x, y] = project(ear)
    const outer = bx + side * (width - 4)
    front.fill(
      [p.hair, p.ink, p.shadow],
      curve([x, -44], [outer, -60, outer, 4], [outer, 38, x + side * 17, fall * 0.79], [x, 31, x, y])
    )
  }
  for (let j = 0; j < 32; j++)
    front.line(
      j % 2 ? p.shine : p.ink,
      samples(14, (t) => scalp((j * Math.PI) / 16 + 0.19 * t, 0.02 + 0.67 * t)),
      [0.02, 0.71, 0.01],
      0.49
    )
  const locks = Array.from({ length: 36 }, (_, i) => ((i - 18) * Math.PI) / 18)
  const facing = (a: number) => Math.cos(a + d.yaw * rad)
  for (const a of locks.sort((u, v) => facing(u) - facing(v))) {
    const near = facing(a)
    if (near < -0.09) continue
    const short = Math.abs(a) < 1.28,
      i = Math.round((a * 18) / Math.PI)
    const end = short ? 1.5 + 0.1 * Math.cos(i * 2.1) - 0.11 * Math.abs(a) : 1.69
    const axis = samples(34, (t) => {
      const wave = 0.093 * Math.sin(6 * t + i * 0.75) * Math.sin(Math.PI * t)
      const away = short ? 0 : Math.sign(a) * 0.105 * unit(2 - Math.abs(a))
      const angle = 0.41 + (a + away - 0.41) * (1 - (1 - t) ** 3) + wave - 0.047 * t * t
      return scalp(angle, (short ? 0.31 : 0.06) * (1 - t) + t * end, Math.sin(t * Math.PI) * 3)
    })
    const [x, y] = axis.at(-1)!
    const side = Math.sign(a)
    if (!short) {
      const tx = x + drift * 0.63 + side * (3 + 11 * Math.sin(i * 2)),
        ty = fall + 15 * Math.sin(i * 1.7)
      const v = axis.at(-3)!
      axis.push(
        ...curve(
          [x, y],
          [x + (x - v[0]) * 2, y + (y - v[1]) * 2, tx - side * 25, ty - 10, tx, ty],
          [tx + side * 12, ty + 4, tx + side * 19, ty - 11]
        ).slice(1)
      )
    }
    const w = (short ? 18 : 21) * (0.28 + 0.72 * unit(near))
    if (short)
      front.line(
        p.shadow,
        axis.map((v) => offset(v, 1, 3)),
        [1, w, w, 0.2],
        0.2
      )
    strand(front, p, axis, w, i % 4 === 0)
    const [u, v] = axis[17]!
    front.fill('#fff3bc', curve([u - 3, v], [u + 3, v - 2], [u + 2, v + 1], [u - 2, v + 2]), 0.36)
  }
  for (const side of [-1, 1]) {
    const anchor: [number, number, number] = [side * 50, 9, 0]
    if (!h.visible(anchor)) continue
    const [x, y] = project(anchor),
      ear = front.local([x, y], -side * 11, side, 1)
    ear.shape(p.skin, curve([-2, 6], [-7, -16, 10, -19, 8, -5], [7, 5, 0, 17, -2, 6]), '#914054', 0.58)
    ear.line('#b85752', curve([1, -3], [3, -12, 10, -6, 3, 2], [1, 3, 4, 5]), [0.1, 1, 0.2])
    strand(
      front,
      p,
      curve(
        scalp(side * 1.2, 0.74),
        [x + side * 9, y - 23, x - side * 6, y - 9, x - side * 4, y + 12],
        [x - side * 5, y + 39, x - side * 14 + drift, y + 50, x + side * 9 + drift * 0.7, y + 59]
      ),
      10,
      false
    )
    const jewel = front.local([x + side * 2, y + 7], -d.tilt)
    jewel.line(
      p.metal,
      [
        [0, 0],
        [0, 12]
      ],
      1
    )
    jewel.shape(p.metal, oval(0, 0, 2, 2), p.ink, 0.6)
    jewel.shape(
      p.metal,
      [
        [0, 7],
        [4, 15],
        [0, 24],
        [-4, 15]
      ],
      p.ink,
      0.7
    )
    jewel.fill(
      [p.dark, p.accent, p.shine],
      [
        [0, 10],
        [2.6, 15],
        [0, 21],
        [-2.6, 15]
      ]
    )
  }
  if (facing(0.85) > 0) {
    const pin = front.local(scalp(0.85, 1.28, 2), -24)
    for (const sign of [-1, 1])
      pin.line(
        p.metal,
        [
          [-11, sign * 4],
          [10, -sign * 4]
        ],
        2
      )
    for (let i = 0; i < 5; i++)
      pin.local([0, 0], 72 * i).shape(p.metal, curve([0, 0], [-9, -10, 5, -12, 0, 0]), p.ink, 0.53)
    pin.shape(p.accent, oval(0, 0, 2.48, 2.48), p.ink, 0.75)
  }
  front.line(
    p.shadow,
    curve(scalp(0.51, 0.4), [bx - 8 * c, by - height - 17, bx - 39, by - height - 7, bx - 42, by - height + 6]),
    [0.1, 1.1, 0.05]
  )
}
