import { fail } from '../errors.ts'
import { formPath, type PathCmd } from '../geometry/path.ts'

type Point = readonly [number, number]
type Contour = readonly Point[]
type ProjectPoint = (x: number, y: number) => Point

export interface FaceAppearance {
  skin?: readonly string[]
  iris?: readonly string[]
  line?: string
}

export interface FaceInput {
  /** 由头部造型生成的轮廓，只取其局部范围，调用方无需重新填写摆放坐标。 */
  head: Contour
  shape?: 'oval' | 'round' | 'angular'
  yaw?: number
  tilt?: number
  gaze?: number
  expression?: 'calm' | 'smile'
  eyes?: { openness?: number; lift?: number }
  appearance?: FaceAppearance
  fringe?: string
}

export interface FaceLayer {
  id: string
  contour: Contour
  colors: readonly string[]
  clipTo?: string
  direction?: Point
  opacity?: number
  contactShadow?: { from: string; radius: number; strength: number }
}

const DEFAULT_SKIN = ['#dfa593', '#ffe9ca', '#fff2db']
const DEFAULT_IRIS = ['#153f52', '#4298a0', '#9ae3d0']

function fraction(input: number | undefined, key: string, fallback: number, min: number, max: number) {
  const value = input ?? fallback
  if (!Number.isFinite(value) || value < min || value > max) {
    fail('E_AUTHORING_FACE_RANGE', '/' + key, 'expected a finite number within [' + min + ', ' + max + ']')
  }
  return value
}

function headBounds(points: Contour) {
  if (!Array.isArray(points) || points.length < 3) {
    fail('E_AUTHORING_FACE_HEAD', '/head', 'head needs a contour with at least three points')
  }
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) {
      fail('E_AUTHORING_FACE_HEAD', '/head', 'head contour points must be finite pairs')
    }
    left = Math.min(left, point[0])
    top = Math.min(top, point[1])
    right = Math.max(right, point[0])
    bottom = Math.max(bottom, point[1])
  }
  if (!(right > left && bottom > top)) {
    fail('E_AUTHORING_FACE_HEAD', '/head', 'head contour needs nonzero width and height')
  }
  return { left, top, width: right - left, height: bottom - top }
}

function projectPath(commands: PathCmd[], project: ProjectPoint, tolerance: number): Contour {
  // 在输出空间细分曲线，重排尺寸时不会沿用旧画幅的采样密度。
  const cmds = commands.map((command): PathCmd => {
    switch (command[0]) {
      case 'M':
      case 'L':
        return [command[0], ...project(command[1], command[2])]
      case 'Q':
        return ['Q', ...project(command[1], command[2]), ...project(command[3], command[4])]
      case 'C':
        return [
          'C',
          ...project(command[1], command[2]),
          ...project(command[3], command[4]),
          ...project(command[5], command[6])
        ]
      case 'Z':
        return command
    }
  })
  return formPath({ cmds, tolerance }).points.map(({ x, y }) => [x, y])
}

function oval(x: number, y: number, rx: number, ry: number): PathCmd[] {
  const dx = rx * 0.5523
  const dy = ry * 0.5523
  return [
    ['M', x, y - ry],
    ['C', x + dx, y - ry, x + rx, y - dy, x + rx, y],
    ['C', x + rx, y + dy, x + dx, y + ry, x, y + ry],
    ['C', x - dx, y + ry, x - rx, y + dy, x - rx, y],
    ['C', x - rx, y - dy, x - dx, y - ry, x, y - ry],
    ['Z']
  ]
}

/** 同一个局部脸部坐标系生成所有图层。脸型、表情和转向可独立改变。 */
export function solveFace(input: FaceInput): FaceLayer[] {
  const yaw = fraction(input.yaw, 'yaw', 0, -1, 1)
  const tilt = (fraction(input.tilt, 'tilt', 0, -45, 45) * Math.PI) / 180
  const gaze = fraction(input.gaze, 'gaze', 0, -1, 1)
  const openness = fraction(input.eyes?.openness, 'eyes/openness', 0.72, 0.2, 1)
  const lift = fraction(input.eyes?.lift, 'eyes/lift', 0.12, -0.35, 0.35)
  const head = headBounds(input.head)
  const faceWidth = head.width * 0.75
  const faceHeight = head.height * 0.68
  const cx = head.left + head.width * (0.49 + yaw * 0.026)
  const cy = head.top + head.height * 0.59
  const cos = Math.cos(tilt)
  const sin = Math.sin(tilt)
  const project: ProjectPoint = (x, y) => {
    const dx = x * faceWidth
    const dy = (y - 0.5) * faceHeight
    return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]
  }
  const tolerance = Math.min(0.14, head.width * 0.0025)
  const layers: FaceLayer[] = []
  const add = (
    id: string,
    colors: readonly string[],
    path: PathCmd[],
    style?: Omit<FaceLayer, 'id' | 'colors' | 'contour'>
  ) => layers.push({ id, colors, contour: projectPath(path, project, tolerance), ...style })

  const skin = input.appearance?.skin ?? DEFAULT_SKIN
  const iris = input.appearance?.iris ?? DEFAULT_IRIS
  const line = input.appearance?.line ?? '#304653'
  const jaw = { oval: 0.3, round: 0.37, angular: 0.25 }[input.shape ?? 'oval']
  const chin = yaw * 0.12
  add(
    'face',
    skin,
    [
      ['M', -0.48, 0.25],
      ['C', -0.44, -0.09, 0.4, -0.09, 0.48, 0.25],
      ['C', 0.54, 0.55, jaw, 0.91, chin + 0.045, 0.995],
      ['Q', chin, 1.017, chin - 0.06, 0.983],
      ['C', -jaw, 0.9, -0.52, 0.59, -0.48, 0.25],
      ['Z']
    ],
    {
      direction: [-0.35, 0.95],
      ...(input.fringe ? { contactShadow: { from: input.fringe, radius: head.width * 0.035, strength: 0.22 } } : {})
    }
  )

  const center = yaw * 0.105
  add(
    'face-light',
    [skin.at(-1)!],
    [
      ['M', center - 0.19, 0.53],
      ['Q', center, 0.44, center + 0.23, 0.52],
      ['Q', center + 0.22, 0.77, chin + 0.02, 0.92],
      ['Q', center - 0.16, 0.83, center - 0.19, 0.53],
      ['Z']
    ],
    { clipTo: 'face', opacity: 0.42 }
  )

  for (const side of [-1, 1]) {
    const id = side === -1 ? 'left-eye' : 'right-eye'
    const near = side * yaw
    const x = center + side * (0.22 + near * 0.025)
    const y = 0.58 - near * 0.045
    const w = 0.151 * (1 + near * 0.28)
    const h = 0.102 * openness * (1 + near * 0.17)
    const outer = y - lift * w
    const inner = y + h * 0.22
    const aperture = (outline: number): PathCmd[] => [
      ['M', x - side * (w + outline), inner],
      [
        'C',
        x - side * w * 0.47,
        y - h * 1.25 - outline,
        x + side * w * 0.54,
        y - h * 1.38 - outline,
        x + side * (w + outline),
        outer
      ],
      [
        'C',
        x + side * w * 0.63,
        y + h * 0.81 + outline / 3,
        x - side * w * 0.5,
        y + h * 0.76 + outline / 3,
        x - side * (w + outline),
        inner
      ],
      ['Z']
    ]
    add(id + '-lash', [line], aperture(0.015), { clipTo: 'face' })
    add(id, ['#fdf9ed', '#d8e2e1'], aperture(0), { clipTo: 'face', direction: [0, -1] })
    const irisX = x + gaze * w * 0.72 + yaw * w * 0.16
    add(id + '-iris', iris, oval(irisX, y - h * 0.02, w * 0.53, h * 0.98), { clipTo: id, direction: [0, 1] })
    add(id + '-pupil', [line], oval(irisX, y, w * 0.206, h * 0.72), { clipTo: id + '-iris' })
    add(id + '-glint', ['#fffbea'], oval(irisX - w * 0.19, y - h * 0.37, w * 0.139, h * 0.23), { clipTo: id + '-iris' })
    const brow = y - h * 1.45 - 0.039
    add(
      id + '-brow',
      [line],
      [
        ['M', x - side * w * 0.76, brow + 0.018],
        ['Q', x + side * w * 0.08, brow - 0.048, x + side * w * 0.94, brow + 0.013],
        ['Q', x + side * w * 0.17, brow - 0.027, x - side * w * 0.76, brow + 0.032],
        ['Z']
      ],
      { clipTo: 'face', opacity: 0.8 }
    )
  }

  add(
    'nose',
    [skin[0]!],
    [
      ['M', center - 0.014, 0.674],
      ['Q', center + 0.002, 0.719, center + 0.048, 0.736],
      ['Q', center + 0.018, 0.772, center - 0.04, 0.744],
      ['Q', center, 0.74, center - 0.014, 0.674],
      ['Z']
    ],
    { clipTo: 'face' }
  )
  add('nose-light', [skin.at(-1)!], oval(center - 0.024, 0.728, 0.018, 0.012), { clipTo: 'face' })
  const smile = input.expression === 'smile' ? 0.048 : 0.009
  add(
    'mouth',
    ['#855961'],
    [
      ['M', center - 0.089, 0.813 - smile * 0.35],
      ['Q', center, 0.825 + smile, center + 0.099, 0.813 - smile],
      ['Q', center + 0.031, 0.846 + smile, center - 0.089, 0.813 - smile * 0.35],
      ['Z']
    ],
    { clipTo: 'face' }
  )
  return layers
}
