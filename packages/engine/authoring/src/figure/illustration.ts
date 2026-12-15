import { Brush, curve, oval, offset, samples, basis, type Point, type Layer } from './brush.ts'
import { resolveDesign, pigments, type Design, type IllustrationDesign, type Colors } from './design.ts'
import { projectHead } from './cranium.ts'
import { coiffure, visage } from './portrait.ts'
import { focalEye } from './eye.ts'
import { arm, collar, legs, skeleton, skirt, torso } from './outfit.ts'
import { subjectLayout } from '../geometry/perspective.ts'
import { corridor } from './setting.ts'
export type { IllustrationDesign } from './design.ts'

function backdrop(b: Brush, d: Design, p: Colors) {
  const { width: w, height: h, setting } = d
  if (setting === 'transparent') return
  const pool = setting === 'pool',
    rain = setting === 'rain',
    sunset = setting === 'sunset',
    plain = setting === 'paper'
  const colors = pool
    ? ['#e4f6fa', '#b5e5ee', '#6cb5cb']
    : rain
      ? ['#203355', '#73678b', '#fadbaa']
      : sunset
        ? ['#f28a51', '#ffe595', '#ffa49a']
        : ['#ffeed9', '#f8dfcb', '#e8b69f']
  b.fill(colors, [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h]
  ])
  if (d.framing !== 'full') return
  if (pool) {
    for (let i = 0; i < 120 + d.detail * 180; i++) {
      const x = w * (0.5 + 0.5 * Math.cos(i * 16)),
        y = h * (0.5 + 0.5 * Math.sin(i * 29))
      b.fill('#ffffff', oval(x, y, 1 + (i % 3), 0.5 + (i % 2)), 0.43)
    }
    return
  }
  const r = Math.min(w, h) * (plain ? 0.43 : 0.22),
    x = plain ? w * 0.5 : w * 0.67,
    y = h * (plain ? 0.39 : 0.3)
  b.fill(['#ffb766', '#ffffcb'], oval(x, y, r, r), rain ? 0.5 : 0.81)
  b.line('#ffffe7', oval(x, y, r * 1.04, r * 1.04), 1.2)
  if (plain) return
  const ground = h * 0.91
  for (let i = 0; i < 3; i++) {
    const hill = samples(90, (t) => [
      t * w,
      h * (0.56 + 0.1 * i + 0.075 * Math.sin(10 * t + i * 2) + 0.029 * Math.cos(t * 22))
    ])
    b.fill(
      sunset ? ['#aa4c58', p.dark] : ['#76b7a4', '#1c4953'],
      hill.concat([
        [w, h],
        [0, h]
      ]),
      0.38 + 0.2 * i
    )
  }
  if (rain) {
    for (let i = 0; i < 18; i++) {
      const x = (w * i) / 18,
        y = h * (0.34 + 0.32 * Math.sin(i * 3.71) ** 2)
      b.fill(
        [p.cloth, p.dark],
        [
          [x, y],
          [x + w / 17, y],
          [x + w / 17, h],
          [x, h]
        ]
      )
      for (let j = 0; j < 16; j++) if ((j + i) % 3) b.fill('#fff1b8', oval(x + w * 0.023, y + 12 + j * 14, 2, 3), 0.7)
    }
    for (let i = 0; i < 128; i++) {
      const x = (w * (i % 27)) / 27,
        y = h * ((i * 0.618) % 1)
      b.line(
        '#def4ff',
        [
          [x, y],
          [x + 3, y + 20]
        ],
        0.73,
        0.6
      )
    }
  }
  b.fill(
    [rain ? '#3d4659' : p.cloth, p.dark],
    [
      [0, ground],
      [w, ground],
      [w, h],
      [0, h]
    ],
    0.89
  )
  if (setting === 'garden')
    for (let i = 0; i < 42; i++) {
      const x = w * ((i * 0.618) % 1),
        y = ground - h * 0.14 * Math.sin(i * 3.2) ** 2
      b.line(
        '#1a633e',
        [
          [x, y],
          [x + 6, ground]
        ],
        1
      )
      for (let j = 0; j < 5; j++) b.local([x, y], j * 72).fill('#fff2d1', oval(0, -4, 2.8, 4.2))
      b.fill(p.accent, oval(x, y, 2, 2))
    }
}

function umbrella(b: Brush, wrist: Point, p: Colors) {
  const q = b.local(wrist, -17)
  q.line(
    p.ink,
    [
      [0, 28],
      [0, -351]
    ],
    6
  )
  q.line(
    p.metal,
    [
      [0, 28],
      [0, -351]
    ],
    2
  )
  q.line(p.ink, curve([0, 26], [0, 58, -37, 49, -28, 29]), 6)
  q.fill(p.ink, oval(0, -244, 228, 19))
  for (let i = -5; i < 5; i++) {
    const x = (j: number) => 230 * Math.sin((j * Math.PI) / 10)
    const a = x(i),
      c = x(i + 1)
    q.shape(
      [p.shine, i % 2 ? p.accent : p.hair, p.shadow],
      curve([0, -339], [a * 0.86, -333, a, -240], [(a + c) / 2, -260, c, -240], [c * 0.86, -333, 0, -339]),
      p.ink,
      1.3
    )
    q.line(p.metal, curve([0, -339], [a * 0.86, -333, a, -240]), 1.2)
  }
}
export function composeFigure(input: IllustrationDesign) {
  const d = resolveDesign(input),
    p = pigments(d),
    h = projectHead(d)
  const body = skeleton(d)
  const layers: Layer[] = [],
    front: Layer[] = [],
    face: Layer[] = []
  const b = new Brush(layers)
  const full = d.subject === 'figure' || d.subject === 'floating'
  const turn = body.lean + d.tilt,
    head = basis(body.head, turn)
  coiffure(new Brush(layers, head), new Brush(front, head), d, p, h)
  const suit = new Brush(layers, body.trunk)
  const armsOnTop = d.armLayer === 'inFrontOfTorso'
  if (full) {
    legs(b, d, p, body)
    if (d.prop === 'umbrella') {
      const prop: Layer[] = []
      umbrella(new Brush(prop), body.limbs[0]!.wrist, p)
      layers.push(...prop.map((layer, i) => ({ ...layer, id: 'umbrella-' + i })))
    }
    if (!armsOnTop) paintArms()
    skirt(suit, d, p)
  }
  // 将由头部驱动的颈部锚点转换回衣领坐标，肩宽和身高对它没有二次缩放。
  const neck = head(h.neck)
  const localNeck = basis([0, 0], -body.lean)(neck)
  torso(suit, d, p, [localNeck[0] / body.breadth, localNeck[1] / body.scale])
  if (d.clothes !== 'track' && d.clothes !== 'silk' && d.clothes !== 'gown') collar(suit, p)
  visage(new Brush(face, head), d, p, h)
  layers.push(...face, ...front)
  if (full && armsOnTop) paintArms()
  function paintArms() {
    for (const l of body.limbs) {
      const parts: Layer[] = []
      arm(new Brush(parts), d, p, l)
      layers.push(...parts.map((layer, i) => ({ ...layer, id: 'arm-' + l.side + '-' + i })))
    }
  }
  const result: Layer[] = []
  const { width, height } = d
  let focus = body.head,
    span = 266,
    depth = 330
  if (d.framing === 'eye') {
    focus = head(focalEye(h).center)
    span = 50
    depth = 24
  } else if (d.framing === 'face') {
    focus = head([0, -7])
    span = 155
    depth = 161
  } else if (full) {
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const layer of layers)
      for (const [x, y] of layer.contour) {
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    span = (right - left) * 1.1
    depth = (bottom - top) * 1.13
    focus = [(left + right) / 2, (top + bottom) / 2]
  } else focus = offset(focus, 0, 35)
  const zoom =
    d.framing === 'eye'
      ? Math.min(width / 34, height / 19, Math.max(width / span, height / depth))
      : Math.min(width / span, height / depth)
  const center = subjectLayout(width, span, zoom, d.alignment)
  const frame = ([x, y]: Point): Point => [(x - focus[0]) * zoom + center, (y - focus[1]) * zoom + height * 0.5]
  const background = new Brush(result)
  if (d.framing === 'full' && (d.setting === 'arcade' || d.setting === 'avenue')) {
    const protection = [
      { center: frame(body.head), radius: zoom * 89 },
      ...body.limbs.map((l) => ({ center: frame(l.wrist), radius: zoom * 46 }))
    ]
    corridor(background, d, p, center, protection)
    const ground = Math.max(...body.limbs.map((l) => frame(l.foot)[1]))
    background.glow('#130e24', [center, ground + zoom * 11], zoom * 165, zoom * 26, 0.87)
  } else backdrop(background, d, p)
  for (const l of layers) {
    const contour = l.contour.map(frame)
    if (
      contour.every(([x]) => x < 0) ||
      contour.every(([x]) => x > width) ||
      contour.every(([, y]) => y < 0) ||
      contour.every(([, y]) => y > height)
    )
      continue
    result.push({ ...l, contour, clips: l.clips?.map((c) => c.map(frame)) })
  }
  const ripple = d.ripple && {
    mask: d.ripple.mask.map(([x, y]): Point => [x * width, y * height]),
    direction: d.ripple.direction,
    strength: d.ripple.strength
  }
  const wrist = frame(body.limbs[0]!.wrist)
  return { width, height, layers: result, quality: d.quality, finish: d.finish, ripple, wrist }
}
