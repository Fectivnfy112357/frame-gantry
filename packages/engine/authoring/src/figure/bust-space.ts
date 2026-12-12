import { brush, path, oval, at, type Layer, type P } from './cel.ts'
import { camera, cranium, depthQuery, loft, silhouette, type V } from './cranial.ts'
import { lid, lips } from './bust-features.ts'
import { curl } from './bust-hair.ts'
import type { Form, Bust } from './head-form.ts'

const rad = Math.PI / 180
const ink = '#633041'
const gold = ['#fff7bd', '#ffc652', '#af5c2d', '#ffe486']
const clamp = (v: number) => Math.max(0, Math.min(1, v))
export function spatial(d: Bust, f: Form) {
  const { yaw = -17, pitch = 0 } = d
  const cam = camera(yaw, pitch),
    { project, c, s, h } = cam
  const skull = cranium(f)
  const shell = silhouette(skull.mesh, project)
  const depthAt = depthQuery(skull.mesh, cam)
  const unobstructed = (p: V) => cam.rotate(p)[2] + 0.55 >= depthAt(project(p))
  const skin = (x: number, y: number) => project(skull.surface(x, y))
  const rear: Layer[] = [],
    face: Layer[] = [],
    hair: Layer[] = []
  const q = brush(face, [0, 0]),
    r = brush(rear, [0, 0]),
    b = brush(hair, [0, 0])
  const nose = skin(0, 18),
    mouth = skin(0, f.mouth[1]),
    chin = skin(0, f.chin[1])
  const neck = project([0, 30, 0])
  // 先检查眼眶表面是否可见，再将眼睛中心向颅内缩进，保留侧视眼裂。
  const eyes = f.eyes.map((e) => {
    const center = skull.surface(...e.at)
    const visible = unobstructed(center)
    // 以眶面向外一个单位的投影宽度估计切向压缩，避免中心被遮挡时整眼跳变。
    const tangent = e.s * (skin(e.at[0] + e.s, e.at[1])[0] - project(center)[0])
    const t = e.s * s > 0 ? clamp((tangent - 0.04) / 0.16) : 1
    const coverage = t * t * (3 - 2 * t)
    center[2] -= 6.6 - 3.4 * clamp(e.s * s) ** 2
    const [x, y] = project(center)
    const side = e.s * s
    const far = side > 0
    const width = e.span * (far ? Math.max(0, c - 0.11 * side) : 0.55 + 0.45 * c + 0.26 * Math.abs(s))
    const [l, r] = shell.row(y)
    const available = e.s === 1 ? r - x : x - l
    const span = Math.max(0, Math.min(width, available * 1.79)) * Math.sqrt(coverage)
    return { ...e, at: [x, y] as P, span, coverage, visible: visible && span > 0.35 }
  })
  q.shape(['#c87e75', '#efab88', '#ffdfbf', '#ffedd6', '#ffe1c4'], shell.contour, 0.81, ink)
  // 五官的局部笔触保留屏幕线宽。把投影后的笔触限制在颊面以内。
  function onSkin(layers: Layer[], map: (p: P) => P) {
    for (const a of layers) {
      a.contour = a.contour.map((p) => {
        const [x, y] = map(p),
          [l, r] = shell.row(y)
        return [Math.max(l + 0.35, Math.min(r - 0.35, x)), y]
      })
      face.push(a)
    }
  }
  for (const eye of eyes) {
    if (!eye.visible) continue
    const [x, y] = eye.at
    const cheek = skin(eye.s * 26, 16)
    const glow: Layer[] = []
    const g = brush(glow, cheek, 0, Math.min(1, eye.span / 22), 1)
    for (let i = 0; i < 14; i++) g.fill('#f56962', oval(0, 0, 3 + i * 0.86, 2 + i * 0.52), 0.024)
    for (let j = -2; j <= 2; j++)
      g.stroke('#dd7e71', [0.03, 0.43, 0.02], path([j * 2 + 1, -2], [j * 2 - 0.7, 1.6]), 0.55)
    g.fill('#fffbe5', oval(-2, -1, 0.83, 0.48))
    for (const layer of glow) layer.opacity *= eye.coverage
    onSkin(glow, (p) => p)
    const lines: Layer[] = []
    lid(lines, { ...f, gaze: Math.max(-1, Math.min(1, f.gaze + 0.8 * s ** 3)) }, { ...eye, at: [0, 0], span: 25.5 })
    for (const layer of lines) layer.opacity *= eye.coverage
    const sy = (1 - 0.2 * Math.abs(h)) * Math.min(1, 0.68 + eye.span / 43)
    onSkin(lines, ([a, v]) => [
      x + (a * eye.span) / 25.5,
      y + v * sy + (a * h * (0.35 * eye.s * c - s) * eye.span) / 36
    ])
  }
  const details: Layer[] = []
  const n = brush(details, nose, 0, s < 0 ? -1 : 1, 1)
  n.fill(['#ffddbf', '#dc7f68'], path([-4 * Math.abs(s), -7], [0.3, 0], [-3, 1.6, -4, 0.5]), 0.55)
  n.stroke('#9a4f49', [0.04, 0.69, 0.03], path([-2.1, 0.9], [-0.1, 1.1, 0.04, -0.4]))
  n.fill('#fffee1', oval(-0.81, -1.3, 0.67, 0.49))
  onSkin(details, (p) => p)
  const lip: Layer[] = []
  lips(lip, { ...f, mouth: [0, 0] })
  onSkin(lip, ([x, y]) => [
    mouth[0] + x * (0.43 + 0.57 * c) - s ** 3 * 4.8,
    mouth[1] + y * (0.86 + 0.14 * c) - h * s * x * 0.62
  ])
  const radius = f.edge(1, 3)[0],
    height = f.top - 18
  const scalp = (angle: number, t: number, lift = 0): V => [
    (radius + lift) * Math.sin(angle) * Math.sin(t),
    -18 - (height + lift) * Math.cos(t),
    -6 + (radius + lift) * Math.cos(angle) * Math.sin(t)
  ]
  const dome = loft((t, a) => scalp(a, Math.PI * t), 60, 96)
  const cap = silhouette(dome, project)
  const root = project(scalp(0.53, 0.43))
  const crown = project(scalp(0, 0))
  const backX = project([0, -18, -6])[0]
  // 头发后部只向后脑半球延伸。俯仰时，前侧裁到发际，净空留给脸和鼻梁。
  const hairline = (a: number) => {
    const longitude = a - yaw * rad
    const height = Math.cos(longitude)
    const down = clamp((0.52 - height) * 2.4)
    return project(scalp(longitude, 1.21 + 0.38 * down))
  }

  const arc = Array.from({ length: 65 }, (_, i) => project(scalp(Math.PI * (1.5 - i / 64), Math.PI / 2)))
  const arcX = arc.map((p) => p[0] * 0.91)
  const left = Math.min(...arcX),
    right = Math.max(...arcX)
  r.shape(
    ['#a24235', '#762739', '#3c1e33', '#94353b'],
    path(
      [left, -22],
      [left - 3, 46, left + 28, 71, left + 7, 88],
      [left + 37, 75, right - 21, 102, right - 6, 74],
      [right - 15, 52, right + 2, 26, right, -27]
    ),
    1,
    ink
  )
  const mid = project([0, -18, -6])[1]
  const outer = cap.contour.filter(([, y]) => y < mid).reverse()
  outer.sort((a, b) => a[0] - b[0])
  const hairEdge = Array.from({ length: 81 }, (_, i) => hairline((i / 80 - 0.5) * Math.PI))
  const arch = [...outer, ...hairEdge.reverse()]
  r.fill(['#b64131', '#7a2a34'], arch)
  b.shape(['#b53931', '#d9683b', '#a8362d', '#722338'], arch, 0.71, ink)
  // 靠近相机的后发铺在耳后，遮住后颅；肩部和远侧发仍在底层。
  const ear = (side: number) => project([side * 50, 9, 0])
  const earVisible = (side: number) => unobstructed([side * 50, 9, 0])
  for (const side of [-1, 1]) {
    if (!earVisible(side)) continue
    const [x, y] = ear(side)
    const edge = backX + side * (radius - 7)
    const base = path(
      [x, -48],
      [edge, -64, edge, -32, edge, 0],
      [edge, 42, edge - side * 19, 58, edge - side * 27, 68],
      [x + side * 18, 46, x + side * 3, 51, x, y],
      [x, -48]
    )
    b.fill(['#922f30', '#6a2330', '#451e31', '#782835'], base)
  }
  for (const side of [-1, 1]) {
    const edge = side < 0 ? left : right
    const near = -side * s
    for (let i = 0; i < 5; i++) {
      const x = edge - side * (7 + i * 4)
      const drift = 26 * f.wind - Math.abs(s) * s * 24
      const dx = side * (14 + 11 * Math.sin(i * 4.8)) * clamp(1 + near)
      const end: P = [x + drift + side * 7, 64 + i * 6 + 8 * Math.sin(i * 2) - 11 * h]
      const p = path(
        [x, -37],
        [x + side * 19, 12, x + drift - side * (23 + i), end[1] - 21, ...end],
        [end[0] + dx * 0.68, end[1] + 10, end[0] + dx, end[1] - 7]
      )
      curl(r, p, 9 - i * 0.65, i % 2 === 0, i < 3 ? 1 : -1)
    }
  }
  const ears: Layer[] = []
  for (const side of [-1, 1]) {
    if (!earVisible(side)) continue
    const e = brush(ears, ear(side), -side * 15, side * (0.8 + 0.35 * Math.abs(s)), 1)
    const p = path([-4, -3], [-1, -14, 11, -15, 9, -4], [8, 4, 4, 10, 1, 10], [-1, 10, -3, 9, -3, 6])
    e.fill(['#ffdfb9', '#ed8e72', '#ffce9c'], p)
    e.stroke('#8e3e47', [0.01, 0.86, 0.71, 0.02], p)
    e.stroke('#cb6250', [0.15, 1.25, 0.1], path([1, -3], [4, -12, 12, -5, 3, 1], [2, 3, 4, 6]))
    e.fill('#bb4850', oval(2, 1, 1.8, 3), 0.32)
  }

  // 沿头皮走向采样，而不是移动一张已完成的平面立绘。
  // 颅顶的分缝和细发投影到头皮，低头时仍保留后脑纹理。
  for (let i = 0; i < 44; i++) {
    const a = (i * Math.PI) / 22
    const line = Array.from({ length: 22 }, (_, j) =>
      project(scalp(a + 0.28 * Math.sin(j / 7), 0.028 + j * 0.038, 0.24))
    )
    b.stroke(i % 2 ? '#ffb357' : '#853030', [0.01, 0.81, 0.26, 0.1], line, 0.46)
  }
  const locks: { a: number; end: number; w: number; length: number; index: number }[] = []
  for (let i = -22; i <= 21; i++) {
    const u = (i * Math.PI) / 22
    const short = Math.abs(u) < 1.19
    const a = short ? u : u + Math.sign(u) * Math.max(0, -h) * 0.41 * clamp(2 - Math.abs(u))
    locks.push({
      a,
      end: a - 0.03 + 0.035 * Math.sin(i * 4) + (short ? 0.086 * Math.sin(1.7 * i) : 0),
      w: short ? 10 : 10.3,
      length: short
        ? f.fringe(Math.round(2 + 2 * Math.sin(a)))[1] + 7 * Math.cos(i * 3.58)
        : 72 + 17 * Math.sin(i * 1.74),
      index: i
    })
  }
  locks.sort((a, b) => Math.cos(a.end + yaw * rad) - Math.cos(b.end + yaw * rad))
  for (const { a, end, w, length, index: i } of locks) {
    const view = Math.cos(end + yaw * rad)
    if (view < -0.1) continue
    const p: P[] = []
    for (let j = 0; j <= 32; j++) {
      const t = j / 32
      const angle =
        0.53 +
        (a - 0.53) * (1 - (1 - t) ** 2.9) +
        (end - a) * t * t +
        0.088 * Math.sin(t * Math.PI * 2 + i * 0.86) * Math.sin(t * Math.PI)
      const v =
        (Math.abs(a) < 1.3 ? 0.31 : 0.05) * (1 - t) +
        Math.acos(Math.max(-0.14, Math.min(0.9, (-18 - length) / height))) * t
      const [x, y] = project(scalp(angle, v, Math.sin(t * Math.PI) * 2.5))
      p.push([x, y])
    }
    const [x, y] = p.at(-1)!
    if (length > 0) {
      const side = Math.sign(a)
      const dx = side * (5 + 11 * Math.sin(i * 4.1)) + f.wind * 18 - s * (21 + 6 * Math.cos(i * 2))
      const endY = length - 13 * h
      const tangent = p.at(-3)!
      const len = Math.hypot(x - tangent[0], y - tangent[1]) || 1
      const gain = Math.min(29, (endY - y) * 0.44) / len
      p.push(
        ...path(
          [x, y],
          [x + (x - tangent[0]) * gain, y + (y - tangent[1]) * gain, x + dx - side * 17, endY - 10, x + dx, endY],
          [x + dx + side * 8, endY + 5, x + dx + side * (12 + 9 * Math.sin(i * 5)), endY - 6 + 8 * Math.cos(i)]
        ).slice(1)
      )
    }
    const width = w * (0.34 + 0.66 * clamp(view))
    if (length < 0)
      b.stroke(
        '#902636',
        [0.03, width * 1.35, width, 0.1],
        p.map((z) => at(z, 0.85, 2.4)),
        0.22
      )
    curl(b, p, width, i % 3 === 1)
    const [hx, hy] = p[17]!
    b.fill('#ffd684', path([hx - 3, hy], [hx + 3, hy - 1.7], [hx + 2, hy + 1], [hx - 2, hy + 1 + (i % 3)]), 0.49)
  }
  hair.push(...ears)
  for (const side of [-1, 1]) {
    if (!earVisible(side)) continue
    const start = project(scalp(side * 1.17, 0.81)),
      [x, y] = ear(side)
    const lock = path(
      start,
      [x + side * 6, y - 29, x - side * 4, y - 5, x - side * 3, y + 13],
      [x - side * 6, y + 45, x - side * 9 + f.wind * 12, y + 49, x + side * 8 + f.wind * 15, y + 58]
    )
    curl(b, lock, 6.1, true)
  }
  b.stroke(
    '#7e2b30',
    [0.04, 1.2, 0.02],
    path(root, [backX - 15, cap.min - 14, backX - 42, cap.min - 6, backX - 43, cap.min + 6])
  )
  if (earVisible(1)) {
    const e = brush(hair, at(ear(1), 2, 6), -f.tilt)
    e.stroke('#ac582d', 1, path([0, 0], [0, 14]))
    e.shape(gold, oval(0, 0, 2.1, 2.1), 0.55, ink)
    e.shape(gold, path([0, 7], [4, 15], [0, 25], [-4, 15]), 0.6, ink)
    e.shape(['#064553', '#169e96', '#85f6d8'], path([0, 10], [2.6, 15], [0, 22], [-2.6, 15]), 0.4, ink)
  }
  if (Math.cos(0.86 + yaw * rad) > 0) {
    const pin = brush(hair, project(scalp(0.86, 1.32, 3)), -21)
    for (const i of [-1, 1]) {
      pin.stroke(ink, 2.6, path([-11, 4 * i], [9, -4 * i]))
      pin.stroke(gold, 1.5, path([-11, 4 * i], [9, -4 * i]))
    }
    for (let i = 0; i < 5; i++)
      brush(hair, pin.world([2, 0]), i * 72).shape(gold, path([0, 0], [-8, -7, 5, -12, 0, 0]), 0.42, ink)
    pin.shape('#0b7178', oval(2, 0, 2.35, 2.35), 0.7, '#ffe189')
  }
  return { rear, face, hair, chin, crown, neck, nose, eyes, mouth, shell }
}
