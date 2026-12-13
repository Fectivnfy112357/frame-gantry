import { figureIk } from './kinematics.ts'
import {
  basis,
  Brush,
  curve,
  measure,
  mix,
  offset,
  oval,
  rad,
  samples,
  strip,
  type Point,
  type Paint
} from './brush.ts'
import type { Colors, Design } from './design.ts'

function reach(root: Point, length: number, angle: number): Point {
  return offset(root, length * Math.sin(rad * angle), length * Math.cos(rad * angle))
}
// 角度相对图像竖直方向。漂浮时双腿延续躯干轴线，支撑姿态只抬一侧腿。
function legAngles(d: Design, side: number, lean: number): Point {
  if (d.subject === 'floating') return [-lean + side * 4, -lean + side * 4 + 2]
  const e = d.energy
  switch (d.pose) {
    case 'dash':
      return side < 0 ? [-28 - 43 * e, -13 - 38 * e] : [10 + 24 * e, 73 + 46 * e]
    case 'balance': {
      const a = side < 0 ? -48 - 55 * e : 2
      return [a, a + 4]
    }
    case 'stroll': {
      const a = side * (7 + 12 * e)
      return [a, a + 4]
    }
    case 'sing':
      return [side * 5 - 5, side * 5 - 3]
    case 'rest':
      return [4 * side, 4 * side + 2]
  }
}
export function skeleton(d: Design) {
  const e = d.energy,
    water = d.subject === 'floating'
  const lean =
    d.subject === 'bust' || d.subject === 'eye'
      ? 0
      : water
        ? 36
        : d.pose === 'dash'
          ? -10 - 13 * e
          : d.pose === 'balance'
            ? 7
            : d.pose === 'sing'
              ? -6
              : 2
  const scale = 0.88 + d.stature * 0.24
  const breadth = 0.81 + d.build * 0.38
  const trunk = basis([0, 0], lean, breadth, scale)
  const head = trunk([0, -278])
  const limbs = [-1, 1].map((side) => {
    const hip = trunk([side * 23, -13])
    const shoulder = trunk([side * 78, -173])
    const [first, second] = legAngles(d, side, lean)
    const knee = reach(hip, scale * 163, first),
      foot = reach(knee, scale * 185, second)
    const upper = scale * (d.pose === 'sing' ? 64 : 103),
      lower = scale * 96
    const angle = water
      ? side * (37 + 29 * e)
      : d.pose === 'dash'
        ? side * (33 + 20 * e)
        : d.pose === 'balance'
          ? side * (82 + 22 * e)
          : side * 9
    let elbow = reach(shoulder, upper, angle - lean)
    let wrist = reach(elbow, lower, angle - lean + (d.pose === 'dash' ? -81 : d.pose === 'balance' ? side * 23 : 0))
    if (d.pose === 'sing' || (d.pose === 'stroll' && side < 0)) {
      const target =
        d.pose === 'sing' ? basis(head, lean + d.tilt)([side * (34 + 9 * e), 65]) : trunk([-113, -119 - 32 * e])
      const joint = figureIk({ root: shoulder, target, lengths: [upper, lower], poleHint: offset(shoulder, 0, 110) })
      elbow = [joint.mid.x, joint.mid.y]
      wrist = joint.reachable
        ? target
        : mix(elbow, target, lower / Math.hypot(target[0] - elbow[0], target[1] - elbow[1]))
    }
    return { side, hip, knee, foot, shoulder, elbow, wrist }
  })
  return { head, trunk, limbs, scale, breadth, lean }
}
type Body = ReturnType<typeof skeleton>
type Limb = Body['limbs'][number]

function lace(b: Brush, path: Point[], p: Colors, spacing: number) {
  const { length, at } = measure(path),
    n = Math.max(1, Math.round(length / spacing))
  for (let i = 0; i < n; i++) {
    const a = at(i / n),
      c = at((i + 1) / n),
      center = mix(a, c, 0.5)
    const small = b.local(center, Math.atan2(c[1] - a[1], c[0] - a[0]) / rad, spacing / 10)
    small.shape(p.linen, curve([-5, 0], [-6, 8, 6, 8, 5, 0]), p.shadow, 0.46)
    small.fill(p.cloth, oval(0, 2, 1.1, 1.25), 0.55)
  }
  b.line(p.linen, path, 2)
}
function limb(b: Brush, path: Point[], width: number[], color: Paint, p: Colors) {
  // 取各段端点圆的外公切线，合并成一条轮廓，避免关节处的渐变重复起色。
  const flank = (sign: number) => {
    const result: Point[] = []
    for (let i = 0; i < path.length; i++) {
      const center = path[i]!,
        a = path[i - 1] ?? center,
        z = path[i + 1] ?? center
      const r = width[i]! / 2
      const start = Math.atan2(center[1] - a[1], center[0] - a[0])
      const end = Math.atan2(z[1] - center[1], z[0] - center[0])
      const bend = Math.atan2(Math.sin(end - start), Math.cos(end - start))
      const arc = (angle: number, delta: number) =>
        samples(12, (t) => offset(center, r * Math.cos(angle + t * delta), r * Math.sin(angle + t * delta)))
      if (i === 0) result.push(...arc(end + sign * Math.PI, (-sign * Math.PI) / 2))
      else if (i === path.length - 1) result.push(...arc(start + (sign * Math.PI) / 2, (-sign * Math.PI) / 2))
      else if (bend * sign <= 0) result.push(...arc(start + (sign * Math.PI) / 2, bend))
      else {
        const angle = start + bend / 2 + (sign * Math.PI) / 2,
          dist = r / Math.max(0.43, Math.cos(bend / 2))
        result.push(offset(center, dist * Math.cos(angle), dist * Math.sin(angle)))
      }
    }
    return result
  }
  b.shape(color, flank(1).concat(flank(-1).reverse()), p.ink, 1)
}
export function legs(b: Brush, d: Design, p: Colors, body: Body) {
  for (const { hip, knee, foot } of body.limbs) {
    const trouser = d.clothes === 'track'
    limb(b, [hip, knee, foot], [53, 36, 22], trouser ? [p.dark, p.cloth, p.dark] : p.skin, p)
    if (!trouser) limb(b, [mix(hip, knee, 0.71), knee, foot], [41, 36, 22], [p.dark, p.cloth, p.dark], p)
    b.line(p.shine, [mix(hip, knee, 0.78), knee, foot], [0.2, 3, 0.2], 0.68)
    const shoe = b.local(foot, d.pose === 'balance' ? -51 : d.pose === 'dash' ? (foot[0] > 0 ? -82 : -17) : 0)
    shoe.shape(
      [p.cloth, p.dark],
      curve([11, -6], [17, 7, 16, 17, 8, 18], [-39, 21], [-47, 17, -39, 9, -24, 6], [-10, -5]),
      p.ink,
      1.8
    )
    shoe.line(
      p.accent,
      [
        [-37, 15],
        [-9, 14],
        [13, 12]
      ],
      3
    )
  }
}

export function arm(b: Brush, d: Design, p: Colors, l: Limb) {
  const { shoulder, elbow, wrist, side } = l
  const cloth = [p.dark, p.cloth, p.dark]
  const bare = d.clothes === 'silk'
  const end = mix(elbow, wrist, 0.87)
  const sleeveWidth = d.clothes === 'coat' ? 48 : 39
  limb(b, [shoulder, elbow, wrist], [34, 26, 18], p.skin, p)
  if (!bare) {
    limb(b, [shoulder, elbow, end], [sleeveWidth, 33, 37], cloth, p)
    b.line(p.shine, [shoulder, offset(elbow, side * 10, 0), offset(end, side * 10, 0)], [0.4, 3, 0.2], 0.67)
    b.line(p.linen, [mix(elbow, wrist, 0.78), mix(elbow, wrist, 0.94)], 37)
    for (const t of [0.4, 0.57, 0.66]) {
      const pt = mix(elbow, wrist, t)
      b.line(p.ink, curve(offset(pt, -13, -3), [pt[0], pt[1] + 9, pt[0] + 10, pt[1] + 1]), [0.1, 2, 0.1], 0.43)
    }
  }
  if (bare) {
    const r = b.local(shoulder, side * 23, side, 1)
    r.shape(p.linen, curve([-15, -10], [3, -25, 19, -14, 21, 2], [12, 1, 9, 11], [3, 7, -10, 15]), p.ink, 0.9)
    r.line(p.metal, curve([-12, -8], [2, -19, 17, 1]), [0.3, 3, 0.4])
  }
  const hand = b.local(
    wrist,
    d.pose === 'sing' ? side * 159 : Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]) / rad - 90
  )
  const closed = d.pose === 'stroll' || d.pose === 'dash'
  hand.shape(p.skin, oval(0, 7, 11, 14), p.shadow, 0.85)
  for (let i = 0; i < 4; i++) {
    const x = i * 5 - 7.5
    hand.line(
      p.shadow,
      [
        [x, 10],
        [x * 1.3, closed ? 17 : 32 - Math.abs(i - 1) * 3]
      ],
      5.4
    )
    hand.line(
      p.skin,
      [
        [x, 10],
        [x * 1.3, closed ? 17 : 32 - Math.abs(i - 1) * 3]
      ],
      4.5
    )
  }
  hand.line(
    p.skin,
    [
      [-6, 2],
      [-14, 14]
    ],
    6
  )
}
export function torso(b: Brush, d: Design, p: Colors, neck: Point) {
  b.shape(
    p.skin,
    curve(
      offset(neck, -19, -9),
      [-13, -218, -23, -208, -43, -190],
      [0, -161],
      [44, -190],
      [24, -208, 13, -218, ...offset(neck, 19, -9)]
    ),
    p.ink,
    1.5
  )
  b.fill('#ae4448', [offset(neck, -18, 0), offset(neck, 19, -2), [-18, -209]], 0.41)
  if (d.clothes === 'track') {
    b.shape([p.cloth, p.dark], curve([-57, -40], [-65, 16, -33, 32], [0, 23], [42, 34, 64, 10, 57, -40]), p.ink, 1)
  }
  if (d.clothes === 'silk') {
    b.shape(
      [p.cloth, p.accent, p.shadow],
      curve(
        [-54, -186],
        [-81, -137, -46, -95, -57, -27],
        [0, -10, 57, -27],
        [46, -96, 80, -141, 54, -186],
        [0, -146, -54, -186]
      ),
      p.ink,
      1.45
    )
    for (const sign of [-1, 1]) {
      const g = b.local([0, 0], 0, sign, 1)
      g.line(p.cloth, curve([51, -156], [64, -183, 75, -173]), [20, 19, 5])
      g.line(p.metal, curve([7, -38], [47, -92, 42, -136]), [1, 3, 1])
    }
    b.line(p.metal, curve([-56, -32], [0, -21, 56, -32]), 6)
    return
  }
  const coat = curve(
    [-33, -196],
    [-104, -168, -86, -196, -95, -128],
    [-49, -66, -57, -18],
    [-64, -19],
    [64, -19],
    [57, -18],
    [57, -91, 91, -126],
    [93, -177, 94, -171, 33, -196],
    [0, -155]
  )
  if (d.subject === 'bust')
    for (const side of [-1, 1]) {
      const g = b.local([0, 0], 0, side, 1)
      g.shape([p.cloth, p.dark, p.dark], curve([62, -173], [128, -164, 99, -106, 142, -27], [58, -21]), p.ink, 1.4)
      g.line(p.shine, curve([82, -163], [111, -136, 87, -127]), [0.1, 1.6, 0.1])
    }
  b.shape([p.cloth, p.dark, p.dark, p.cloth], coat, p.ink, 1.6)
  const front = b.clip(coat)
  if (d.clothes === 'track') {
    for (const side of [-1, 1])
      front.line(
        p.accent,
        [
          [0, -86],
          [side * 95, -156]
        ],
        14
      )
    front.line(
      p.metal,
      [
        [0, -166],
        [0, -26]
      ],
      2
    )
    return
  }
  const half = d.clothes === 'apron' ? 53 : 26
  front.fill(p.linen, curve([-half, -201], [half, -201], [half * 0.55, -40], [-half * 0.6, -40]))
  for (const sign of [-1, 1]) {
    const g = front.local([0, 0], 0, sign, 1)
    const lapel = curve([30, -196], [66, -160], [52, -148], [61, -144], [35, -101, 18, -45])
    g.line(p.metal, lapel, 1.65)
    g.line(p.shine, curve([30, -192], [81, -176, 89, -163]), [0.3, 3, 0.05])
    for (let i = 0; i < 4; i++) g.shape(p.metal, oval(46, -112 + 22 * i, 3.5, 3.5), p.ink, 0.75)
    if (d.clothes === 'apron') lace(g, curve([49, -193], [65, -125, 30, -55]), p, 10)
  }
  for (let i = 0; i < 4; i++) front.fill(p.dark, oval(0, -128 + 17 * i, 2.1, 2.1))
  b.shape([p.ink, p.dark, p.ink], curve([-61, -52], [0, -41, 61, -52], [58, -28], [0, -18, -58, -28]), p.ink)
  b.shape(p.metal, oval(0, -33, 12, 9), p.ink)
}
export function collar(b: Brush, p: Colors) {
  for (const sign of [-1, 1]) {
    const g = b.local([0, -175], 0, sign, 1)
    g.shape(
      p.linen,
      [
        [30, -22],
        [43, 24],
        [4, 2]
      ],
      p.ink
    )
    g.shape(
      [p.accent, p.shadow, p.accent],
      curve([0, 0], [17, 32, 12, 42, 28, 63], [12, 55], [8, 62], [2, 36, 12, 24, 0, 0]),
      p.ink
    )
    g.shape([p.accent, p.shadow, p.accent], curve([1, 1], [27, -16, 39, -20, 36, 7], [34, 25, 13, 11, 1, 1]), p.ink)
    g.line(p.metal, curve([5, 0], [31, 5, 35, -4]), [0.3, 1.3, 0.1])
  }
  b.shape(p.metal, oval(0, -174, 10, 11), p.ink, 1.2)
  b.shape([p.dark, '#0b8a92', '#9bfff2'], oval(0, -174, 7, 8), p.ink)
  b.fill('#fff7ce', oval(-2, -178, 2, 2))
}
export function skirt(b: Brush, d: Design, p: Colors) {
  if (d.clothes === 'track') return
  const laceWork = d.clothes === 'apron',
    long = laceWork || d.clothes === 'coat'
  const drop = laceWork ? 224 : long ? 146 : 98
  const radius = (laceWork ? 185 : long ? 104 : 144) + d.energy * 24
  const dx = d.wind * 51
  const point = (t: number, v: number): Point => [
    (2 * t - 1) * (57 + (radius - 57) * v) + dx * v * v,
    -26 + v * (drop + 21 * Math.sin(t * Math.PI) + 5 * Math.cos(14 * Math.PI * t))
  ]
  const edge = samples(90, (t) => point(t, 1))
  const fabric = [...samples(20, (t) => point(0, 1 - t)), ...samples(20, (t) => point(1, t))]
  const dress = fabric.concat(edge.slice().reverse())
  b.shape([p.dark, p.cloth, p.dark, p.cloth], dress, p.ink, 1.6)
  const pleats = b.clip(dress)
  const count = 10 + Math.round(d.detail * 18)
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count
    const path = samples(20, (v) => point(t, v))
    pleats.fill(i % 2 ? p.ink : p.shine, strip(path, [0.1, 7, 15, 0.1]), 0.32)
    pleats.line(p.shine, path, [0.1, 0.9, 1.8, 0.05], 0.56)
  }
  b.line(
    p.metal,
    edge.map((v) => offset(v, 0, -6)),
    2.5
  )
  if (laceWork) {
    lace(b, edge, p, 14 - d.detail * 6)
    const apron = curve(
      [-51, -27],
      [-55, 12, -95 + dx, 68, -73 + dx, 113],
      [dx - 39, 171, dx + 42, 171, dx + 73, 113],
      [dx + 103, 64, 53, 24, 51, -27]
    )
    b.shape(p.linen, apron, p.ink, 1)
    lace(b, apron, p, 10 - d.detail * 3)
    for (let i = -2; i < 3; i++)
      b.line('#8583a4', curve([i * 12, -21], [i * 10, 29, dx + 32 * i, 108]), [1, 7, 0.05], 0.28)
  }
}
