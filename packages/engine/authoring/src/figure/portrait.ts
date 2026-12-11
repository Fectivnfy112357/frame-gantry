import { fail } from '../errors.ts'
import { portraitCap, portraitCapShadow, portraitStrand } from './portrait-hair.ts'
import type { PathCmd } from '../geometry/path.ts'
import { oval, projectPath, type Contour, type Point } from './face-geometry.ts'

export interface PortraitInput {
  neck: Contour
  headScale?: number
  yaw?: number
  tilt?: number
  face?: { width?: number; jaw?: number; lift?: number; smile?: number }
  eyes?: { width?: number; openness?: number; lift?: number; lashes?: number; browHeight?: number }
  hair?: { sweep?: number; fringe?: number; reach?: number; sheen?: number }
  colors: { skin: string; hair: string; iris: string; accent: string }
  accessories?: boolean
}

interface PortraitLayer {
  id: string
  contour: Contour
  colors: readonly string[]
  clipTo?: string
  opacity?: number
  direction?: Point
}

interface PortraitScene {
  x: number
  y: number
  width: number
  height: number
  layers: PortraitLayer[]
}

function setting(value: number | undefined, name: string, fallback: number, min: number, max: number) {
  const result = value ?? fallback
  if (!Number.isFinite(result) || result < min || result > max)
    fail('E_AUTHORING_PORTRAIT_RANGE', '/' + name, 'expected a number within [' + min + ', ' + max + ']')
  return result
}

function colorMix(color: string, target: string, strength: number) {
  const parts = [1, 3, 5].map((start) => {
    const from = parseInt(color.slice(start, start + 2), 16)
    const to = parseInt(target.slice(start, start + 2), 16)
    return Math.round(from + (to - from) * strength)
      .toString(16)
      .padStart(2, '0')
  })
  return '#' + parts.join('')
}

/** 在局部颈部附着坐标系求解，从发束脊线同时算轮廓、阴影和高光。 */
export function solvePortrait(input: PortraitInput): PortraitScene {
  const { neck, colors } = input
  if (
    !Array.isArray(neck) ||
    neck.length < 3 ||
    neck.length > 4096 ||
    neck.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))
  )
    fail('E_AUTHORING_PORTRAIT_NECK', '/neck', 'expected a finite neck contour')
  const xs = neck.map(([x]) => x)
  const top = Math.min(...neck.map(([, y]) => y))
  const left = Math.min(...xs)
  const right = Math.max(...xs)
  if (right <= left) fail('E_AUTHORING_PORTRAIT_NECK', '/neck', 'expected nonzero neck width')
  for (const [name, color] of Object.entries(colors ?? {})) {
    if (!/^#[\da-f]{6}$/i.test(color)) fail('E_AUTHORING_PORTRAIT_COLOR', '/colors/' + name, 'expected a hex color')
  }
  if (!colors?.skin || !colors.hair || !colors.iris || !colors.accent)
    fail('E_AUTHORING_PORTRAIT_COLOR', '/colors', 'expected skin, hair, iris and accent colors')

  const size = (right - left) * setting(input.headScale, 'headScale', 2.35, 1.4, 3.4)
  const yaw = setting(input.yaw, 'yaw', 0, -0.8, 0.8)
  const tilt = (setting(input.tilt, 'tilt', 0, -30, 30) * Math.PI) / 180
  const width = setting(input.face?.width, 'face/width', 0.63, 0.48, 0.78)
  const jaw = setting(input.face?.jaw, 'face/jaw', 0.46, 0.2, 0.75)
  const faceLift = setting(input.face?.lift, 'face/lift', 0, -0.1, 0.12)
  const smile = setting(input.face?.smile, 'face/smile', 0.42, 0, 1)
  const eyeWidth = setting(input.eyes?.width, 'eyes/width', 0.2, 0.12, 0.25)
  const eyeOpen = setting(input.eyes?.openness, 'eyes/openness', 0.12, 0.045, 0.16)
  const eyeLift = setting(input.eyes?.lift, 'eyes/lift', 0.19, -0.35, 0.45)
  const lashes = setting(input.eyes?.lashes, 'eyes/lashes', 0.52, 0, 1)
  const browHeight = setting(input.eyes?.browHeight, 'eyes/browHeight', 0.09, 0.045, 0.13)
  const sweep = setting(input.hair?.sweep, 'hair/sweep', 0.42, -1, 1)
  const fringe = setting(input.hair?.fringe, 'hair/fringe', 0.95, 0.55, 1.1)
  const reach = setting(input.hair?.reach, 'hair/reach', 0.94, 0.63, 1.12)
  const sheen = setting(input.hair?.sheen, 'hair/sheen', 0.78, 0, 1)
  const cx = (left + right) / 2 - size * 0.027
  const cy = top - size * 0.295
  const sin = Math.sin(tilt)
  const cos = Math.cos(tilt)
  const project = (x: number, y: number): Point => [cx + size * (x * cos - y * sin), cy + size * (x * sin + y * cos)]
  const layers: PortraitLayer[] = []
  const add = (
    id: string,
    path: PathCmd[],
    paint: readonly string[],
    style?: Omit<PortraitLayer, 'id' | 'contour' | 'colors'>
  ) => layers.push({ id, contour: projectPath(path, project, 0.085), colors: paint, ...style })

  const ink = '#26404a'
  const glow = '#d8eee3'
  const hair = (value: number) => colorMix(colors.hair, value < 0 ? ink : glow, Math.abs(value))
  const skin = (value: number) => colorMix(colors.skin, value < 0 ? '#666750' : '#fff7df', Math.abs(value))
  const iris = (value: number) => colorMix(colors.iris, value < 0 ? '#152e39' : '#cee7ce', Math.abs(value))

  const surface = { project, hair, glow, sheen }
  function lock(id: string, spine: readonly [Point, Point, Point, Point], breadth: number, tone = 0, clipTo?: string) {
    layers.push(...portraitStrand(surface, id, spine, breadth, tone, clipTo))
  }

  add('hair-cap', portraitCap(), [hair(-0.13), hair(0.44), hair(0.14), hair(-0.63)], {
    direction: [0.34, 1]
  })
  for (const side of [-1, 1]) {
    layers.push({
      id: 'cap-shadow-' + side,
      contour: portraitCapShadow(project, side),
      colors: [hair(0.09), hair(-0.8), hair(-0.33)],
      direction: [0, 1],
      opacity: 0.72
    })
  }
  for (const side of [-1, 1]) {
    lock(
      'nape-' + side,
      [
        [side * 0.37, -0.24],
        [side * 0.51, 0.07],
        [side * 0.38, 0.43],
        [side * 0.06, reach * 0.59]
      ],
      0.066
    )
  }

  const half = width / 2
  const center = -yaw * 0.108
  const chin = center + yaw * 0.1
  const bottom = 0.48 - faceLift
  add(
    'skin',
    [
      ['M', center - half, 0.005],
      ['C', center - half * 0.95, -0.26, center + half * 0.7, -0.23, center + half, 0.05],
      ['C', center + half * 1.26, 0.25, chin + half * (jaw + 0.11), bottom - 0.036, chin + half * 0.17, bottom],
      ['Q', chin, bottom + 0.041, chin - half * 0.22, bottom - 0.01],
      ['C', center - half * (jaw + 0.19), bottom - 0.045, center - half * 1.12, 0.19, center - half, 0.005],
      ['Z']
    ],
    [skin(-0.59), skin(0.34), colors.skin, skin(-0.08)],
    { direction: [0.13, 1] }
  )
  add(
    'jaw-shade',
    [
      ['M', center - half * 0.78, bottom - 0.16],
      ['C', center - half * 0.69, bottom - 0.063, chin - half * 0.19, bottom, chin, bottom - 0.015],
      [
        'C',
        chin + half * 0.25,
        bottom - 0.027,
        center + half * 0.65,
        bottom - 0.065,
        center + half * 0.91,
        bottom - 0.18
      ],
      ['C', center + half * 0.74, bottom - 0.025, chin + half * 0.2, bottom + 0.05, chin, bottom + 0.046],
      ['Q', center - half * 0.67, bottom + 0.018, center - half * 0.78, bottom - 0.16],
      ['Z']
    ],
    [skin(-0.46), skin(-0.69)],
    { clipTo: 'skin', opacity: 0.52 }
  )
  for (const side of [-1, 1]) {
    const near = 1 + side * yaw * 0.18
    const x = center + yaw * 0.044 + side * width * 0.271 * near
    const perspective = side * yaw
    const y = 0.221 - faceLift - perspective * 0.057 - Math.max(0, perspective) * 0.022
    const w = eyeWidth * (1 + side * yaw * 0.09)
    const h = eyeOpen * (1 + side * yaw * 0.16)
    const inner = x - side * w * (0.51 + Math.max(0, perspective) * 0.22)
    const outer = x + side * w * 0.51
    const outerY = y - w * eyeLift
    const innerY = y + h * (0.27 - perspective * 0.38)
    const crest = 0.27 + perspective * 0.19
    const eye = 'eye-' + side
    const lid = (lift: number): PathCmd[] => [
      ['M', inner, innerY],
      [
        'C',
        x - side * w * 0.24,
        y - h * (0.62 - perspective * 0.39) - lift,
        x + side * w * crest,
        outerY - h * 0.59 - lift,
        outer,
        outerY
      ],
      ['C', x + side * w * 0.48, y + h * 0.7, x - side * w * 0.24, y + h * 0.93, inner, innerY],
      ['Z']
    ]
    add(eye + '-blush', oval(x, y + h * 0.81, w * 0.55, h * 0.48), ['#eea89b', colors.skin], {
      clipTo: 'skin',
      opacity: 0.56
    })
    add(eye + '-rim', lid(h * (0.48 - perspective * 0.14)), ['#343230'], { clipTo: 'skin' })
    add(eye, lid(0), ['#bebda5', '#f7ebd7'], { clipTo: 'skin', direction: [0, 1] })
    const irisX = x + w * yaw * 0.24
    add(eye + '-iris', oval(irisX, y + h * 0.025, w * 0.257, h * 0.62), [iris(-0.52), colors.iris, iris(0.65)], {
      clipTo: eye,
      direction: [0, 1]
    })
    add(eye + '-pupil', oval(irisX, y - h * 0.13, w * 0.105, h * 0.44), [iris(-0.76), iris(-0.35), iris(0.16)], {
      clipTo: eye + '-iris',
      direction: [0, 1]
    })
    add(eye + '-light', oval(irisX - w * 0.13, y - h * 0.23, w * 0.09, h * 0.17), ['#c6e6d6'], {
      clipTo: eye + '-iris'
    })
    add(eye + '-reflect', oval(irisX + w * 0.12, y + h * 0.29, w * 0.13, h * 0.11), [iris(0.8)], {
      clipTo: eye + '-iris'
    })
    for (let strand = 0; strand < 2 && lashes > 0; strand++) {
      const base = outer - side * w * (0.13 + strand * 0.15)
      const lineY = outerY - h * (0.15 + strand * 0.14)
      add(
        eye + '-lash-' + strand,
        [
          ['M', base, lineY],
          ['Q', outer, lineY - h * 0.16, base + side * w * lashes * 0.46, lineY - h * lashes * 0.55],
          ['Q', base + side * w * 0.3, lineY, base + side * w * 0.13, lineY + h * 0.19],
          ['Z']
        ],
        ['#483833'],
        { clipTo: 'skin' }
      )
    }
    const brow = 0.218 - faceLift - browHeight - side * yaw * 0.038
    add(
      eye + '-brow',
      [
        ['M', inner + side * w * 0.105, brow + h * 0.08],
        ['Q', x, brow - h * 0.45, outer - side * w * 0.04, brow - w * eyeLift * 0.64],
        ['Q', x, brow - h * 0.23, inner + side * w * 0.105, brow + h * 0.19],
        ['Z']
      ],
      [hair(-0.55)],
      { clipTo: 'skin', opacity: 0.71 + Math.max(0, perspective) * 0.2 }
    )
  }
  const nose = center + width * yaw * 0.12
  add('nose', oval(nose, 0.316 - faceLift, 0.012, 0.015), [skin(-0.44)], { opacity: 0.68 })
  const mouth = 0.405 - faceLift
  add(
    'mouth',
    [
      ['M', nose - 0.033, mouth],
      ['Q', nose + 0.032, mouth + 0.021 * smile, nose + 0.085, mouth - 0.028 * smile],
      ['Q', nose + 0.048, mouth + 0.042 * smile + 0.01, nose - 0.033, mouth + 0.012],
      ['Z']
    ],
    [skin(-0.42)],
    { opacity: 0.76 }
  )

  lock(
    'crown',
    [
      [0.258, -0.448],
      [0.04, -0.512],
      [-0.233, -0.418],
      [-0.105 + sweep * 0.1, -0.264]
    ],
    0.114,
    0.27,
    'hair-cap'
  )
  // 支撑层位于分束下方。覆盖发根间的缝，末端由上层各自的收尖决定。
  lock(
    'fringe-underlay',
    [
      [-0.286, -0.266],
      [-0.09 + sweep * 0.16, -0.283],
      [0.036 + sweep * 0.49, -0.081],
      [0.17 + sweep * 0.39, fringe * 0.078]
    ],
    0.11,
    -0.12
  )
  for (const [index, offset] of [-1, 0, 1].entries()) {
    const x = -0.23 + offset * 0.126
    const fan = offset * (offset < 0 ? 0.189 : 0.105)
    const tipX = x + sweep * 0.49 + 0.1 + fan
    const tipY = (0.149 - Math.max(0, offset) * browHeight * 0.34 - Math.max(0, -offset) * 0.032) * fringe
    lock(
      'fringe-' + index,
      [
        [x, -0.282 - (offset + 1) * 0.025],
        [x + sweep * 0.11 - fan * 0.23, -0.137],
        [tipX - 0.076 - fan * 0.31, tipY - 0.086 + Math.max(0, offset) * 0.079],
        [tipX, tipY]
      ],
      0.097 - Math.abs(offset) * 0.027
    )
  }
  const edgeSweep = sweep * 0.074
  lock(
    'temple-underlay-far',
    [
      [-0.367, -0.189],
      [-0.528, 0.027],
      [-0.319, 0.42],
      [-0.109 + edgeSweep, reach * 0.486]
    ],
    0.05,
    -0.19
  )
  lock(
    'temple-underlay-near',
    [
      [0.232, -0.145],
      [0.451, -0.065],
      [0.369, 0.37],
      [0.073 + edgeSweep, reach * 0.542]
    ],
    0.061,
    -0.12
  )
  lock(
    'temple-far',
    [
      [-0.365, -0.215],
      [-0.418, 0.075],
      [-0.277, 0.342],
      [-0.114 + edgeSweep, reach * 0.445]
    ],
    0.046
  )
  lock(
    'temple-near',
    [
      [-0.056, -0.222],
      [0.41, -0.352],
      [0.463, 0.19],
      [0.089 + edgeSweep, reach * 0.545]
    ],
    0.057,
    0.02
  )
  if (input.accessories) {
    for (const side of [-1, 1]) {
      const near = side * yaw
      const x = side * (0.386 - 0.031 * near)
      const y = -0.384 - near * 0.11
      const reach = 0.21 + near * 0.12
      const hook: PathCmd[] = [
        ['M', x - side * 0.051, y],
        ['Q', x + side * 0.011, y - 0.078, x + side * 0.022, y - 0.006],
        ['L', x - side * 0.005, y + reach * 0.64],
        ['L', x + side * (0.021 + near * 0.18), y + reach],
        ['L', x + side * (-0.012 + near * 0.18), y + reach + 0.013],
        ['L', x - side * 0.04, y + reach * 0.65],
        ['L', x - side * 0.005, y + 0.001],
        ['Q', x - side * 0.008, y - 0.035, x - side * 0.047, y + 0.028],
        ['Z']
      ]
      add('clip-' + side, hook, ['#322e38', '#5e5060'], { direction: [0.1, 1] })
      add('clip-inlay-' + side, oval(x, y + reach * 0.3, 0.007, reach * 0.24), [colors.accent], { opacity: 0.92 })
    }
    const ear = yaw >= 0 ? 1 : -1
    const seat = ear * 0.42
    const shell = (inset: number): PathCmd[] => [
      ['M', seat - ear * (0.022 - inset), 0.102 + inset],
      ['Q', seat + ear * 0.018, 0.124 + inset, seat + ear * (0.07 - inset), 0.09 + inset],
      ['C', seat + ear * (0.061 - inset), 0.219, seat + ear * 0.027, 0.268 - inset, seat - ear * 0.018, 0.29 - inset],
      ['L', seat - ear * (0.061 - inset), 0.246],
      ['Z']
    ]
    add('earcup', shell(0), ['#28343d', '#415057'], { direction: [0, 1] })
    add('earcup-inlay', shell(0.022), [colors.accent, '#733f58'], { direction: [0, 1] })
  }
  const points = layers.flatMap((layer) => layer.contour)
  const x = Math.floor(Math.min(...points.map((point) => point[0])))
  const y = Math.floor(Math.min(...points.map((point) => point[1])))
  return {
    x,
    y,
    width: Math.ceil(Math.max(...points.map((point) => point[0]))) - x,
    height: Math.ceil(Math.max(...points.map((point) => point[1]))) - y,
    layers: layers.map((layer) => ({
      ...layer,
      contour: layer.contour.map(([px, py]) => [px - x, py - y])
    }))
  }
}
