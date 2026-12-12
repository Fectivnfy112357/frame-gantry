import { path as p, type P } from './cel.ts'

import type { Tone } from './cel.ts'
export interface IrisPen {
  fill: (color: string | string[], path: P[], tone?: Tone | Tone[], alpha?: number) => void
  stroke: (color: string, width: number[], path: P[], tone: Tone, alpha: number) => void
  ring: (color: string, width: number, path: P[]) => void
}
const colors = {
  ruby: {
    rim: ['#100812', '#29031b', '#40052a', '#1c0719'],
    edge: ['#160813', '#50063b', '#790554', '#a30a71', '#c40983', '#ff37bf', '#ffdfe8'],
    inner: ['#300820', '#9b035e', '#eb008f', '#fc57b6', '#ffdcdf'],
    core: ['#46022f', '#820354', '#970073', '#ff69d2'],
    shade: ['#190816', '#5d083c', '#7d0448', '#b4097c'],
    arc: ['#f829ad', '#ffbade', '#fff8e8'],
    light: '#ffe7e8',
    dark: '#50002f',
    seam: '#500030',
    spoke: '#450528',
    shine: '#fff0f1',
    axis: '#23061d',
    pupil: '#2b061c',
    border: '#160619',
    glow: '#ff1eae',
    bloom: '#ff75c4',
    scar: '#940755',
    glint: '#eae7df'
  },
  jade: {
    rim: ['#121631', '#134053', '#0b4c59', '#233956'],
    edge: ['#09122b', '#13345c', '#154966', '#166e7d', '#269c8a', '#67d8a0', '#d8ffe2'],
    inner: ['#0c2039', '#133c57', '#14989b', '#70efd2', '#fff6ab'],
    core: ['#0e1b37', '#0b3e60', '#137373', '#4cccc0'],
    shade: ['#0d1432', '#0b2644', '#153951', '#247683'],
    arc: ['#39cfca', '#b2f2a1', '#fffbba'],
    light: '#d5ffea',
    dark: '#123251',
    seam: '#154461',
    spoke: '#19816f',
    shine: '#f1ffef',
    axis: '#061c39',
    pupil: '#0b1830',
    border: '#0a1225',
    glow: '#58efff',
    bloom: '#b3fff4',
    scar: '#81e4cf',
    glint: '#fffefb'
  },
  sapphire: {
    rim: ['#110f2e', '#181538', '#223059', '#27365f'],
    edge: ['#17122d', '#191540', '#2a2862', '#305892', '#4786d4', '#83d5ff', '#ffdca2'],
    inner: ['#100e29', '#292258', '#3f6cba', '#92dafe', '#fff2bc'],
    core: ['#14132f', '#292458', '#413680', '#7074cf'],
    shade: ['#0c0d22', '#25204d', '#2f2962', '#373f90'],
    arc: ['#67c0ff', '#cfecfa', '#fff0ad'],
    light: '#eef8ff',
    dark: '#202052',
    seam: '#2b2d64',
    spoke: '#3a559d',
    shine: '#fff5d6',
    axis: '#130e35',
    pupil: '#16102e',
    border: '#100c27',
    glow: '#649cff',
    bloom: '#c3faff',
    scar: '#b9dfff',
    glint: '#fffcf7'
  }
}
export type IrisColor = keyof typeof colors
// 虹膜采用独立局部坐标，外圈半径约 233，屏幕大小、遮挡与左右眼投影由宿主求解。
const curve = (x: number, y: number, a: number, b = a) =>
  p(
    [x + a, y],
    [x + a, y + b * 0.5523, x + a * 0.5523, y + b, x, y + b],
    [x - a * 0.5523, y + b, x - a, y + b * 0.5523, x - a, y],
    [x - a, y - b * 0.5523, x - a * 0.5523, y - b, x, y - b],
    [x + a * 0.5523, y - b, x + a, y - b * 0.5523, x + a, y]
  )

export function iris(q: IrisPen, aperture: number, palette: IrisColor = 'ruby', fibers = 86) {
  const c = colors[palette]
  const { fill, stroke } = q
  const tone: Tone = [0.225, 0, 0.56],
    darkTone: Tone = [0.32, 0, 0.8]
  fill(c.rim, curve(-2, 1, 232.7, 237.2))
  fill(c.edge, curve(-2, 9, 215, 224), [
    [0.3, 0, 0.77],
    [0.36, 0, 0.67],
    [0.29, 0, 0.45],
    [0.265, 0, 0.32],
    [0.28, 0, 0.8]
  ])
  fill(
    c.inner,
    p([-190, -40], [-172, -202, 165, -177, 185, -34], [220, 90, 128, 229, -2, 230], [-131, 231, -212, 66, -190, -40]),
    [
      [0.31, 0, 0.58],
      [0.28, 0, 0.42],
      [0.23, 0, 0.51],
      [0.265, 0, 0.58]
    ]
  )
  fill(
    c.core,
    curve(0, -26, 156, 172),
    [
      [0.27, 0, 0.74],
      [0.3, 0, 0.57],
      [0.21, 0, 0.19],
      [0.25, 0, 0.51]
    ],
    0.87
  )
  fill(
    c.shade,
    p([-214, -4], [-228, -134, -136, -217, -1, -219], [142, -223, 223, -122, 212, -5], [165, -61, -122, -81, -214, -4]),
    [darkTone, [0.33, 0, 0.7], [0.32, 0, 0.31]],
    0.73
  )
  fill(
    c.arc,
    p(
      [-168, 98],
      [-92, 139, -57, 164, 12, 143],
      [82, 131, 136, 115, 170, 78],
      [149, 178, 73, 218, -5, 226],
      [-94, 228, -142, 163, -168, 98]
    ),
    [
      [0.32, 0, 0.82],
      [0.22, 0, 0.43],
      [0.25, 0, 0.31]
    ],
    0.85
  )
  for (let i = 0; i < fibers; i++) {
    const theta = (i * 2 * Math.PI) / fibers + 0.022 * Math.sin(i * 14)
    const r = 85 + 25 * Math.sin(i * 7.18),
      d = 181 + 33 * Math.sin(i * 18.16)
    const pt = (length: number, turn = 0): P => [Math.cos(theta + turn) * length, Math.sin(theta + turn) * length]
    const ray = p(pt(r), [...pt((r + d) * 0.55, 0.024), ...pt(d)])
    stroke(i % 3 === 0 ? c.light : c.dark, [0.01, 1 + (i % 5) * 1.1, 0.01], ray, tone, i % 3 === 0 ? 0.26 : 0.39)
  }
  for (const s of [-1, 1]) {
    const seam = p([s * 53, 2], [s * 106, -1, s * 151, 18, s * 198, 42])
    stroke(c.seam, [1.5, 5, 1.4], seam, darkTone, 0.77)
    stroke(c.spoke, [0.1, 7, 0.07], p([s * 42, 63], [s * 117, 120, s * 140, 160]), tone, 0.67)
    stroke(c.shine, [0, 2, 0.1], p([s * 67, 87], [s * 104, 123, s * 132, 165]), tone, 0.71)
  }
  stroke(c.axis, [0.4, 8, 1], p([0, -64], [12, -121, -5, -155, 5, -201]), darkTone, 0.67)
  fill(c.pupil, curve(0, 0, aperture * 61, aperture * 78))
  q.ring(c.border, 5.1, curve(0, 0, aperture * 60, aperture * 77))
  for (const [x, y, r] of [
    [-114, -104, 40.8],
    [-78, -48, 11.8],
    [88, 69, 16.4]
  ] as const) {
    for (let n = 1; n <= 4; n++) fill(c.glow, curve(x, y, r + 3 + n * 2.6), undefined, 0.095)
    fill(c.bloom, curve(x, y, r + 4.3), undefined, 0.27)
    fill(c.glint, curve(x, y, r))
  }
  stroke(c.scar, [0.03, 1.7, 0.2], p([71, 82], [85, 63, 96, 44]), tone, 0.76)
}

export function lash(root: P, control: P, tip: P, width: number): [number[], P[]] {
  return [[width, width * 0.74, width * 0.35, 0.04], p(root, [...control, ...tip])]
}
