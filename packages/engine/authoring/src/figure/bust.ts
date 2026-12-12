import { spatial } from './bust-space.ts'
import { headForm, type Bust, type Form } from './head-form.ts'
import { behind, front, jewels } from './bust-hair.ts'
import { features } from './bust-features.ts'
import { at, brush, path, oval, type Layer, type P } from './cel.ts'

const outline = '#382136',
  linen = ['#fffde8', '#fff0ce', '#cf9d8e'],
  trim = ['#fff6b0', '#e89d39', '#ab5829', '#ffd773']
function clothes(l: Layer[], f: Form, support?: P) {
  const [x, y] = f.neck
  const q = brush(l, [x, y], 6)
  const dx = support?.[0] ?? 0
  q.shape(
    ['#bb5657', '#d27862', '#ffcd9f', '#ffedce'],
    path([-20 + dx, -19], [-14, 30, -22, 38, -43, 50], [-4, 75], [44, 52], [21, 41, 17, 38, 20 + dx, -19]),
    1,
    outline
  )
  q.fill('#a94447', path([-18 + dx, -11], [18 + dx, -10], [18, 18], [7, 19, -11, 33, -17, 32]), 0.44)
  q.shape(['#dfb8a5', '#fff2d9', '#dbc5b1'], path([-28, 53], [28, 52], [98, 232], [-92, 232]), 1, outline)
  for (const side of [-1, 1]) {
    const b = brush(l, q.world([0, 0]), 6, side * (1 - side * 0.075), 1)
    const shoulder = path(
      [19, 31],
      [43, 48, 88, 42, 103, 68],
      [116, 87, 107, 99, 123, 126],
      [116, 142, 138, 176, 153, 218],
      [26, 231],
      [14, 84]
    )
    b.shape(['#29505a', '#153542', '#112232', '#243d49'], shoulder, 1.5, outline)
    b.fill('#428080', path([69, 51], [96, 55, 105, 66, 109, 94], [103, 95, 97, 64, 69, 51]), 0.58)
    b.stroke('#ffd37a', [0.1, 1.6, 0.02], path([37, 40], [69, 48, 99, 49, 107, 79]), 0.83)
    b.stroke('#b1eed1', [0.1, 0.67, 0.01], path([68, 56], [94, 61, 96, 68, 100, 80]), 0.52)
    b.fill('#10182b', path([108, 83], [100, 122, 112, 143, 92, 179], [106, 163, 113, 172, 107, 213], [73, 217]), 0.63)
    b.fill(
      '#0c1b2f',
      path([106, 83], [94, 111, 86, 109, 92, 141], [92, 122, 110, 121, 110, 105], [100, 112, 104, 101, 109, 80]),
      0.64
    )
    b.fill('#92b9a0', path([115, 122], [106, 122, 104, 140, 94, 144], [103, 133, 112, 138, 115, 122]), 0.57)
    b.stroke('#86b4a1', [0.03, 2, 0.05], path([103, 70], [81, 89, 125, 137, 81, 175]), 0.55)
    const seam = path([21, 32], [52, 50, 63, 51, 75, 62], [55, 82], [65, 88], [45, 113, 30, 156, 27, 203])
    b.shape(['#47716d', '#244b55', '#123043'], seam, 1, outline)
    b.stroke(trim, 1.35, seam)
    b.stroke('#ffe6a8', [0.01, 1.24, 0.04], path([23, 36], [41, 52, 60, 48, 70, 62]))
    for (let i = 0; i < 4; i++) {
      const t = 90 + i * 6
      b.stroke('#ccac6e', [0.08, 0.76, 0.09], path([49 - i * 2, t], [52 - i * 2, t + 1, 54 - i * 2, t - 3]))
    }
    b.stroke(
      '#e79c44',
      [0.01, 0.55, 0.73],
      seam.map((p) => at(p, -3, -0.3))
    )
    b.fill('#d0a381', path([23, 87], [35, 137, 21, 151, 26, 162], [24, 131, 16, 117, 23, 87]), 0.61)
    b.shape(linen, path([18, 27], [24, 34, 45, 44, 43, 54], [33, 85], [0, 59], [17, 42, 18, 27]), 0.83, '#89514a')
    b.fill('#bf8178', path([5, 59], [29, 66, 39, 54], [32, 82]), 0.41)
    for (let i = 0; i < 3; i++) {
      const t = i * 21
      b.stroke('#b48878', [0.1, 0.85, 0.1], path([7, 75 + t], [11, 90 + t, 18, 104 + t, 17, 141 + t]))

      b.shape(trim, oval(65, 115 + t, 3.5, 3.5), 0.78, outline)
      b.stroke('#885133', 0.66, oval(65, 115 + t, 2, 2))
      b.fill('#fffccd', oval(64, 114 + t, 0.59, 0.59))
    }
    b.shape(
      ['#a83433', '#da5636', '#7e202c'],
      path([0, 57], [14, 50, 35, 34, 34, 51], [38, 72, 26, 75, 19, 70], [13, 67, 8, 64, 0, 62]),
      0.92,
      outline
    )
    b.fill('#70142d', path([5, 61], [18, 57, 27, 68, 33, 59], [30, 74, 16, 64, 5, 61]), 0.75)
    b.stroke('#ffc98b', [0.01, 0.97, 0.02], path([6, 55], [22, 50, 28, 40, 33, 48]))
    b.stroke('#ffc47d', [0.1, 1.7, 0.12], path([1, 59], [24, 50, 25, 63, 32, 50]))
    b.shape(
      ['#9d2a33', '#e95c36', '#86263a'],
      path([3, 62], [17, 75, 16, 94, 28, 111], [16, 107], [8, 113], [1, 90, 6, 74, 0, 65]),
      0.75,
      outline
    )
  }
  {
    const chain = path([29, 66], [39, 100, 73, 119, 88, 83])
    q.stroke('#4d2e32', 1.45, chain)
    q.stroke('#ffd37d', 0.7, chain)
    q.stroke('#fab959', 0.43, path([29, 66], [42, 112, 79, 126, 88, 83]))
    q.shape(trim, oval(88, 83, 3.1, 3.1), 0.4, outline)
  }
  q.stroke('#d59872', 0.6, path([0, 87], [-0.4, 141, 0.8, 220]))
  for (let i = 0; i < 4; i++) q.shape(trim, oval(0, 106 + i * 21, 1.54, 1.54), 0.42, '#9b604f')
  q.shape(trim, oval(0, 61, 9, 10), 0.95, outline)
  q.shape(['#122432', '#18656b', '#36b6aa', '#ffffcb'], oval(0, 61, 6.7, 8), 0.7, outline)
  q.stroke('#83fce7', [0.04, 0.66, 0.03], path([-4, 63], [0, 68, 5, 63]))
  q.fill('#fff', oval(-2.4, 57, 1.4, 1.9))
}
export function bust(d: Bust) {
  const f = headForm(d)
  const { width, height } = d,
    scale = Math.min(width / 269, height / 338)
  const l: Layer[] = [],
    local: Layer[] = []
  const q = brush(l, [0, 0]),
    head = brush(l, [0, 0], f.tilt)
  q.fill(['#ffefcd', '#fae5c9', '#e7b294'], path([-1000, -500], [1000, -500], [1000, 500], [-1000, 500]))
  q.fill(['#ed9d6d', '#ffd58e', '#fff0c9'], oval(-4, 4, 118, 118))
  q.stroke('#fffcdd', 0.52, oval(-4, 4, 122, 122))
  function place() {
    l.push(...local.map((layer) => ({ ...layer, contour: layer.contour.map(head.world) })))
    local.length = 0
  }
  const model = d.model === 'spatial' ? spatial(d, f) : undefined
  if (model) {
    local.push(...model.rear)
    place()
    clothes(l, { ...f, neck: [0, 38] }, head.world(model.neck))
    local.push(...model.face, ...model.hair)
    place()
  } else {
    behind(local, f)
    place()
    clothes(l, f)
    features(local, f)
    front(local, f)
    jewels(local, f)
    place()
  }
  for (let i = 0; i < 31; i++) {
    const a = i * 2.399,
      r = 95 + 29 * Math.sin(i * 13.83)
    const x = Math.cos(a) * r,
      y = Math.sin(a) * r * 0.95
    if (Math.abs(x) < 81 && y < 72) continue
    const b = brush(l, [x, y], 0, 1.4 + (i % 5) * 0.6)
    b.fill(
      '#fffde4',
      path([0, -2], [0.15, -0.15, 1, 0], [0.13, 0.09, 0, 2], [-0.13, 0.12, -1, 0], [-0.12, -0.13, 0, -2]),
      0.91
    )
    b.fill('#fff8db', oval(-3, 2, 0.33, 0.33), 0.87)
  }
  const frame = brush([], [width * 0.5, height * 0.397], 0, scale)
  return {
    width,
    height,
    layers: l.map((v) => ({ ...v, contour: v.contour.map(frame.world) })),
    background: '#ffebc9',
    subsamples: 2 as const,
    joints: {
      neck: model ? head.world(model.neck) : f.neck,
      chin: head.world(model?.chin ?? f.chin),
      crown: head.world(model?.crown ?? f.crown)
    }
  }
}
