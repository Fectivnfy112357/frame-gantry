import { type P, type Layer, ink, at, brush, path, oval } from './cel.ts'
import { type Study, type Rig, rig, palettes, lerp } from './study-rig.ts'
import { scarf, silk, limb, torso, coatTails } from './study-cloth.ts'
import { profile } from './study-head.ts'
export type { Study } from './study-rig.ts'

function umbrella(layers: Layer[], r: Rig, d: Study) {
  const p = palettes[d.palette]
  const q = brush(layers, [0, 0])
  const shaft = lerp(r.canopy, r.grip, 1.16)
  q.stroke(ink, 2.2, path(shaft, r.canopy))
  q.stroke('#e9bc77', 0.95, path(shaft, r.canopy))
  q.stroke(ink, 2.4, path(shaft, [...at(shaft, 3, 10), ...at(shaft, -7, 11), ...at(shaft, -7, 3)]))
  const tilt = (Math.atan2(r.grip[0] - r.canopy[0], r.canopy[1] - r.grip[1]) * 180) / Math.PI
  const b = brush(layers, r.canopy, tilt - 180)
  b.shape('#412236', oval(0, 34, 87, 10))
  b.stroke(ink, 2, path([0, 1], [0, -8]))
  for (let i = -5; i < 5; i++) {
    const edge = (n: number): P => [89 * Math.sin((n * Math.PI) / 10), 32 + 8 * Math.cos((n * Math.PI) / 10)]
    const a = edge(i),
      c = edge(i + 1),
      m = lerp(a, c, 0.5)
    b.shape(
      [p[0], i % 2 ? p[2] : p[1], p[2]],
      path([0, 0], [a[0] * 0.86, 3, ...a], [m[0], m[1] - 5, ...c], [c[0] * 0.86, 3, 0, 0]),
      0.52
    )
    b.stroke('#ffefc5', 0.9, path(lerp(a, [0, 0], 0.14), [m[0] * 0.86, m[1] * 0.86 - 5, ...lerp(c, [0, 0], 0.14)]))
    b.fill('#fff1bc', oval(...a, 1, 1))
  }
  b.shape('#fff3bd', oval(0, 0, 4, 1.9))
}

function landscape(layers: Layer[], setting: Study['setting'], ground: number) {
  const q = brush(layers, [0, 0])
  const rect = (x: number, y: number, w: number, h: number): P[] => [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h]
  ]
  const rain = setting === 'rain',
    sun = setting === 'sunset'
  if (setting === 'paper') return
  q.fill(
    rain
      ? ['#202a51', '#46627d', '#dfafa4']
      : sun
        ? ['#e47056', '#ffbc70', '#ffe6be']
        : ['#87bdc1', '#f5ebcc', '#fff3da'],
    rect(-400, -100, 800, ground + 100)
  )
  q.fill(rain ? '#fcd095' : sun ? '#fff4c2' : '#fffad9', oval(rain ? 65 : 53, 86, rain ? 31 : 54, rain ? 31 : 54), 0.9)
  for (let i = 0; i < 15; i++) {
    const x = 114 * Math.cos(i * 19),
      y = 35 + ((i * 37) % 115)
    q.fill('#fff3d7', path([x - 54, y], [x - 21, y - 3, x + 42, y - 2, x + 64, y], [x + 13, y + 1, x - 54, y]), 0.25)
  }
  if (rain) {
    for (let j = 0; j < 2; j++)
      for (let i = -8; i < 9; i++) {
        const x = i * 21 + j * 11,
          y = 125 + j * 39 + Math.sin(i * 73 + j * 5) * 41
        q.fill(j ? '#293752' : '#565878', rect(x, y, 22, ground - y))
        q.fill('#2b395b', rect(x + 3, y - 4, 6, 4))
        for (let k = 0; k < 4; k++)
          q.fill(k % 2 ? '#ffda97' : '#ff977b', rect(x + 3 + (k % 2) * 9, y + 8 + k * 8, 5, 4), 0.72)
      }
  } else {
    for (let j = 0; j < 3; j++) {
      const ridge: P[] = Array.from({ length: 80 }, (_, i) => [
        i * 5 - 200,
        ground - 78 + j * 27 + 11 * Math.sin(i * 0.37 + j) + 6 * Math.sin(i * 1.1 + j * 2) + 3 * Math.cos(i * 5)
      ])
      q.fill((sun ? ['#ef9064', '#bd605b', '#773858'] : ['#7db9ab', '#428e86', '#195465'])[j]!, [
        ...ridge,
        [200, ground],
        [-200, ground]
      ])
    }
    for (let i = 0; i < 4; i++) {
      const x = -112 + 12 * i,
        y = 78 - 13 * Math.sin(i)
      q.stroke(
        sun ? '#672941' : '#2b585e',
        [0.08, 0.7, 1.05, 0.44, 0.06],
        path([x - 6, y - 2], [x - 2, y - 2, x, y + 1], [x + 3, y - 3, x + 7, y - 2])
      )
    }
  }
  q.fill(
    rain
      ? ['#29374d', '#58617e', '#1e2b48']
      : sun
        ? ['#f4955e', '#cc5450', '#723751']
        : ['#a1c9ae', '#579e94', '#1e5969'],
    rect(-400, ground, 800, 140)
  )
  for (let i = 0; i < 46; i++) {
    const x = Math.sin(i * 83) * 130,
      y = ground + ((i * 23) % 49)
    q.fill(i % 3 ? '#fff4cd' : '#f18a5a', oval(x, y, (i % 13) + 2, 0.42), 0.39)
  }
  if (sun) for (let i = 0; i < 3; i++) q.fill('#ffe6bb', rect(-300, ground + 4 + i * 15, 600, 0.9), 0.75)
}
function foreground(layers: Layer[], setting: Study['setting']) {
  const q = brush(layers, [0, 0])
  if (setting === 'rain') {
    for (let i = 0; i < 100; i++) {
      const a: P = [Math.sin(i * 25) * 162, (i * 83) % 303]
      q.stroke('#d0f5ff', 0.36, path(a, at(a, 4, 16)), 0.39)
    }
  } else if (setting === 'garden') {
    for (const s of [-1, 1])
      for (let j = 0; j < 9; j++) {
        const x = s * (84 + ((j * 23 + (s + 1) * 7) % 68)),
          y = 181 + ((j * 41 + (s + 1) * 13) % 122)
        q.stroke('#174954', 0.8, path([s * 137, 316], [x - s * 22, y + 19, x, y]))
        for (let k = 0; k < 5; k++) {
          const flower = brush(layers, [x, y], k * 72 + j * 17, 0.56 + j * 0.085)
          flower.fill(j % 2 ? '#ffcfba' : '#fff3cf', oval(0, 3.5, 2.7, 4.7))
        }
        q.fill('#f9a044', oval(x, y, 2, 2))
        q.fill('#1d575b', path([x - s * 4, y + 20], [x + 9, y + 22, x + 16, y + 9], [x + 4, y + 10, x - s * 4, y + 20]))
      }
  }
}

export function study(d: Study) {
  const r = rig(d),
    body: Layer[] = [],
    head: Layer[] = []
  const dance = d.pose === 'balance',
    run = d.pose === 'dash'
  profile(body, head, d, r)
  if (d.pose === 'stroll') umbrella(body, r, d)
  if (d.clothes !== 'silk') scarf(body, d, r)
  limb(body, d, r.farArm, true, false)
  brush(body, [0, 0]).fill(d.clothes === 'silk' ? palettes[d.palette][2] : '#202237', oval(0, -1, 13 * d.build, 10))
  limb(body, d, r.farLeg, false, false)
  limb(body, d, r.nearLeg, false, true)
  torso(body, d, r)
  if (d.clothes === 'coat') coatTails(body, d, r)
  if (d.clothes === 'silk') silk(body, d, r)
  limb(body, d, r.nearArm, true, true)
  body.push(...head)
  const pts = body.flatMap((l) => l.contour)
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1])
  const lo = Math.min(...xs),
    hi = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys)
  const aspect = d.width / d.height
  const scale = Math.min((run ? 242 : 262) / (bottom - top), (264 * aspect) / (hi - lo))
  const ground = 277,
    sole = ground - (run ? 4 + 9 * d.energy : 0)
  const project = ([x, y]: P): P => [(x - (hi + lo) / 2) * scale, sole + (y - bottom) * scale]
  const layers: Layer[] = []
  landscape(layers, d.setting, ground)
  const shadow = project(dance ? r.nearLeg[2] : r.hip)
  brush(layers, [0, 0]).fill('#291834', oval(shadow[0], ground + 1, run ? 68 : dance ? 32 : 58, 4.5), 0.32)
  if (d.setting === 'rain') {
    for (const l of body) {
      if (!l.contour.some((p) => project(p)[1] > 242)) continue
      layers.push({
        ...l,
        opacity: l.opacity * 0.34,
        contour: l.contour.map((p) => {
          const [x, y] = project(p)
          return [x + Math.sin(y * 3) * 2, ground + (ground - y) * 0.94]
        })
      })
    }
  }
  layers.push(...body.map((l) => ({ ...l, contour: l.contour.map(project) })))
  foreground(layers, d.setting)
  const screen = ([x, y]: P): P => [d.width / 2 + (x * d.height) / 310, (y * d.height) / 310]
  return {
    width: d.width,
    height: d.height,
    background: '#fbefdb',
    subsamples: 2 as const,
    layers: layers.map((l) => ({ ...l, contour: l.contour.map(screen) })),
    joints: r,
    finish: d.finish,
    bounds: {
      left: project([lo, 0])[0],
      right: project([hi, 0])[0],
      top: project([0, top])[1],
      bottom: sole,
      ground,
      scale
    }
  }
}

// 纸纹取决于成图坐标。每次重新 seek 仍能得到同一份纸面。
// 保留暖高光，在阴影和边缘增加干笔的断续感。
export function pigment(data: Uint8ClampedArray, w: number) {
  const src = data.slice()
  let state = 731
  const noise = () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0
    return (state >>> 0) / 4294967296 - 0.5
  }
  for (let i = 0; i < src.length; i += 4) {
    const x = (i / 4) % w,
      y = Math.floor(i / 4 / w)
    const n = noise(),
      fiber = noise()
    const dx = Math.max(-x, Math.min(w - x - 1, Math.round(n * 2.3)))
    const dy = Math.max(-y, Math.min(src.length / (4 * w) - 1 - y, Math.round(fiber * 2.2)))
    const j = i + 4 * (dx + dy * w)
    const tooth = (noise() + fiber * 0.54) * 17 + 2 * Math.sin(x * 0.08 + y * 0.34) + 1.8 * Math.sin(y * 2.5)
    for (let k = 0; k < 3; k++) {
      const color = src[i + k]! * 0.76 + src[j + k]! * 0.24
      data[i + k] = color * 0.956 + [255, 224, 183][k]! * 0.044 + tooth
    }
  }
}
