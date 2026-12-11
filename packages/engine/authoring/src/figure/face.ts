import { fail } from '../errors.ts'
import { pointInPoly } from '../geometry/geom.ts'
import type { PathCmd } from '../geometry/path.ts'
import { eyeAperture, eyeUpperBand, type EyeForm } from './eye-form.ts'
import { oval, projectPath, sideHairPaths, type Contour, type Point, type ProjectPoint } from './face-geometry.ts'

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
  jawLength?: number
  expression?: 'calm' | 'smile'
  eyes?: {
    openness?: number
    lift?: number
    spacing?: number
    lashes?: number
    upperLid?: number
    lashFan?: number
    form?: EyeForm
  }
  cheeks?: { light?: number; shade?: number }
  sideHair?: { colors: readonly string[]; reach?: number; sweep?: number; separation?: number }
  appearance?: FaceAppearance
  fringe?: string | { id: string; contour: Contour; keepEyesVisible?: boolean }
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
const IRIS_PROBES: readonly Point[] = [
  [0, 0],
  [-0.29, 0],
  [0.29, 0],
  [0, -0.48],
  [0, 0.48]
]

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

/** 同一个局部脸部坐标系生成所有图层。脸型、表情和转向可独立改变。 */
export function solveFace(input: FaceInput): FaceLayer[] {
  const yaw = fraction(input.yaw, 'yaw', 0, -1, 1)
  const tilt = (fraction(input.tilt, 'tilt', 0, -45, 45) * Math.PI) / 180
  const gaze = fraction(input.gaze, 'gaze', 0, -1, 1)
  const openness = fraction(input.eyes?.openness, 'eyes/openness', 0.72, 0.2, 1)
  const lift = fraction(input.eyes?.lift, 'eyes/lift', 0.12, -0.35, 0.35)
  const spacing = fraction(input.eyes?.spacing, 'eyes/spacing', 1, 0.82, 1.18)
  const lashes = fraction(input.eyes?.lashes, 'eyes/lashes', 0, 0, 1)
  const upperLid = fraction(input.eyes?.upperLid, 'eyes/upperLid', 0, 0, 1)
  const lashFan = fraction(input.eyes?.lashFan, 'eyes/lashFan', 0, 0, 1)
  const form = input.eyes?.form
  const seat = fraction(form?.seat, 'eyes/form/seat', 0, -0.08, 0.16)
  const eyeWidth = fraction(form?.width, 'eyes/form/width', 1, 0.65, 1.25)
  const upperArc = fraction(form?.upperArc, 'eyes/form/upperArc', 1, 0.65, 1.6)
  const lowerArc = fraction(form?.lowerArc, 'eyes/form/lowerArc', 1, 0.65, 1.6)
  const irisHeight = fraction(form?.irisHeight, 'eyes/form/irisHeight', 1, 0.85, 1.5)
  const farDrop = fraction(form?.farDrop, 'eyes/form/farDrop', 0, 0, 0.18)
  const innerTaper = fraction(form?.innerTaper, 'eyes/form/innerTaper', 0, 0, 1)
  const lateral = fraction(form?.lateral, 'eyes/form/lateral', 0, -0.15, 0.15)
  const perspectiveSpread = fraction(form?.perspectiveSpread, 'eyes/form/perspectiveSpread', 0, 0, 0.16)
  const cheekLight = fraction(input.cheeks?.light, 'cheeks/light', 0, 0, 1)
  const cheekShade = fraction(input.cheeks?.shade, 'cheeks/shade', 0, 0, 1)
  const hairReach = fraction(input.sideHair?.reach, 'sideHair/reach', 0, 0, 1)
  const hairSweep = fraction(input.sideHair?.sweep, 'sideHair/sweep', 0, -1, 1)
  const hairSeparation = fraction(input.sideHair?.separation, 'sideHair/separation', 0, 0, 1)
  const jawLength = fraction(input.jawLength, 'jawLength', 0, -0.12, 0.12)
  const head = headBounds(input.head)
  const faceWidth = head.width * 0.75
  const faceHeight = head.height * 0.68
  const cx = head.left + head.width * (0.49 + yaw * 0.026)
  const cy = head.top + head.height * 0.59
  const cos = Math.cos(tilt)
  const sin = Math.sin(tilt)
  const project: ProjectPoint = (x, y) => {
    const dx = x * faceWidth
    const dy = (y - 0.5 + Math.max(y - 0.58, 0) * jawLength) * faceHeight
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
  const fringeId = typeof input.fringe === 'string' ? input.fringe : input.fringe?.id
  add(
    'face',
    skin,
    [
      ['M', -0.48, 0.25],
      ['C', -0.44, -0.09, 0.4, -0.09, 0.48, 0.25],
      ['C', 0.53, 0.54, jaw + 0.03, 0.88, chin + 0.085, 0.966],
      ['Q', chin, 1.027, chin - 0.084, 0.968],
      ['C', -jaw - 0.025, 0.88, -0.52, 0.59, -0.48, 0.25],
      ['Z']
    ],
    {
      direction: [-0.35, 0.95],
      ...(fringeId ? { contactShadow: { from: fringeId, radius: head.width * 0.035, strength: 0.19 } } : {})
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

  const eyes = [-1, 1].map((side) => {
    const id = side === -1 ? 'left-eye' : 'right-eye'
    const near = side * yaw
    const x = center + side * (0.202 + near * 0.025) * spacing + lateral + near * perspectiveSpread
    const y = 0.561 + seat - near * (0.032 + farDrop)
    const w = 0.143 * (1 + near * 0.25) * eyeWidth
    const h = 0.135 * openness * (1 + near * 0.12)
    return { id, side, x, y, w, h, irisX: x + gaze * w * 0.63 }
  })
  for (const { side, x, y, w, h } of eyes) {
    const near = side * yaw
    if (cheekShade > 0) {
      add(
        'cheek-shadow-' + side,
        [skin[0]!, skin[1] ?? skin[0]!],
        [
          ['M', x + side * w * 0.65, y + h * 0.62],
          ['Q', x + side * w * 2.05, y + h * 0.55, x + side * w * 1.86, y + h * 1.81],
          ['Q', x + side * w * 1.08, y + h * 2.28, x - side * w * 0.27, y + h * 1.24],
          ['Q', x + side * w * 0.19, y + h * 1.22, x + side * w * 0.65, y + h * 0.62],
          ['Z']
        ],
        { clipTo: 'face', direction: [-side, 0.23], opacity: cheekShade * (0.48 - near * 0.14) }
      )
    }
    if (cheekLight > 0) {
      add(
        'cheek-light-' + side,
        [skin.at(-1)!, skin[1] ?? skin[0]!],
        oval(x - side * w * 0.15, y + h * 1.38, w * 0.87, h * 0.86),
        { clipTo: 'face', direction: [side, 1], opacity: cheekLight * (0.43 + near * 0.19) }
      )
    }
  }
  // 在同一个脸部坐标系中微调双眼高度，保持原有相对角度和左右比例。
  // 最大行程有界，遮住大半张脸的发型可以保留有意的遮挡。
  let eyeOffset = 0
  if (typeof input.fringe === 'object' && input.fringe.keepEyesVisible !== false) {
    const fringe = input.fringe.contour.map(([x, y]) => ({ x, y }))
    let best = -1
    for (const adjustment of [0, 0.018, 0.036, 0.054]) {
      const score = Math.min(
        ...eyes.map(
          (eye) =>
            IRIS_PROBES.filter(([dx, dy]) => {
              const [x, y] = project(eye.irisX + dx * eye.w, eye.y + adjustment + dy * eye.h)
              return !pointInPoly({ x, y }, fringe)
            }).length
        )
      )
      if (score > best) {
        best = score
        eyeOffset = adjustment
      }
      if (score === IRIS_PROBES.length) break
    }
  }
  for (const { id, side, x, y: baseline, w, h, irisX } of eyes) {
    const y = baseline + eyeOffset
    const outer = y - lift * w
    const inner = y + h * (0.24 - innerTaper * 0.34)
    const geometry = { x, y, w, h, side, inner, outer, upperArc, lowerArc, innerTaper }
    add(id + '-lash', [line], eyeAperture(geometry, form ? 0.011 : 0.022), { clipTo: 'face' })
    add(id, ['#faf8ee', '#d1dedb'], eyeAperture(geometry, 0), { clipTo: 'face', direction: [0, -1] })
    add(id + '-iris', iris, oval(irisX, y - h * 0.06, w * 0.63, h * 1.08 * irisHeight), {
      clipTo: id,
      direction: [0, 1]
    })
    add(id + '-pupil', ['#183943'], oval(irisX, y, w * 0.234, h * 0.73 * irisHeight), { clipTo: id + '-iris' })
    if (upperLid > 0) {
      add(id + '-upper-lid', [line], eyeUpperBand(geometry, upperLid), { clipTo: 'face' })
    }
    if (lashes > 0 && lashFan === 0) {
      const tip = x + side * w * (1 + lashes * 0.34)
      const root = x + side * w * 0.46
      add(
        id + '-upper-lashes',
        [line],
        [
          ['M', root, y - 0.52 * h],
          ['Q', x + side * w * 0.9, outer - 0.28 * h, tip, outer - lashes * h * 0.66],
          ['Q', x + side * w * 1.05, outer, x + side * w * 0.84, outer + h * 0.19],
          ['Q', x + side * w * 0.68, outer - 0.23 * h, root, y - 0.52 * h],
          ['Z']
        ],
        { clipTo: 'face' }
      )
    }
    if (lashes > 0 && lashFan > 0) {
      for (const strand of [0, 1, 2]) {
        const attachX = x + side * w * (0.69 + strand * 0.125)
        const attachY = outer - h * (0.21 - strand * 0.125)
        const reach = w * lashes * (0.63 - strand * 0.12)
        const tipX = attachX + side * reach
        const tipY = attachY - h * (0.55 + lashFan * 0.37 - strand * (0.16 + lashFan * 0.14))
        add(
          id + '-lash-fan-' + strand,
          [line],
          [
            ['M', attachX - side * w * 0.085, attachY + h * 0.04],
            ['Q', attachX + side * reach * 0.42, attachY - h * 0.2, tipX, tipY],
            ['Q', attachX + side * reach * 0.76, attachY - h * 0.03, attachX, attachY + h * 0.19],
            ['Z']
          ],
          { clipTo: 'face' }
        )
      }
    }
    add(id + '-glint', ['#fffbea'], oval(irisX - w * 0.2, y - h * 0.26, w * 0.157, h * 0.27), { clipTo: id + '-iris' })
    add(id + '-catchlight', ['#acf0dc'], oval(irisX + w * 0.23, y + h * 0.34, w * 0.15, h * 0.13), {
      clipTo: id + '-iris'
    })
    add(id + '-cheek', ['#df9a91'], oval(x + side * w * 0.31, y + h * 1.04, w * 0.68, h * 0.29), {
      clipTo: 'face',
      opacity: 0.31
    })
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
    { clipTo: 'face', opacity: 0.55 }
  )
  add('nose-light', [skin.at(-1)!], oval(center - 0.024, 0.728, 0.018, 0.012), { clipTo: 'face' })
  const smile = input.expression === 'smile' ? 0.028 : 0.004
  add(
    'mouth',
    ['#855961'],
    [
      ['M', center - 0.085, 0.83 - smile * 0.35],
      ['Q', center, 0.829 + smile, center + 0.083, 0.829 - smile * 0.68],
      ['Q', center + 0.013, 0.854 + smile, center - 0.085, 0.83 - smile * 0.35],
      ['Z']
    ],
    { clipTo: 'face', opacity: 0.8 }
  )
  if (input.sideHair && hairReach > 0) {
    for (const { id, path, direction } of sideHairPaths({
      yaw,
      chin,
      reach: hairReach,
      sweep: hairSweep,
      separation: hairSeparation
    })) {
      add(id, input.sideHair.colors, path, { direction })
    }
  }
  return layers
}
