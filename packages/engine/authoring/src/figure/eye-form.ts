import type { PathCmd } from '../geometry/path.ts'

export interface EyeForm {
  seat?: number
  width?: number
  upperArc?: number
  lowerArc?: number
  irisHeight?: number
  farDrop?: number
  innerTaper?: number
  lateral?: number
  perspectiveSpread?: number
}

interface EyeCurves {
  x: number
  y: number
  w: number
  h: number
  side: number
  inner: number
  outer: number
  upperArc: number
  lowerArc: number
  innerTaper: number
}

export function eyeAperture(
  { x, y, w, h, side, inner, outer, upperArc, lowerArc, innerTaper }: EyeCurves,
  outline: number
): PathCmd[] {
  const innerWidth = (w + outline) * (1 - innerTaper * 0.38)
  return [
    ['M', x - side * innerWidth, inner],
    [
      'C',
      x - side * w * (0.47 - innerTaper * 0.15),
      y - h * (1.12 - innerTaper * 0.46) * upperArc - outline,
      x + side * w * 0.54,
      y - h * 1.33 * upperArc - outline,
      x + side * (w + outline),
      outer
    ],
    [
      'C',
      x + side * w * 0.63,
      y + h * 1.04 * lowerArc + outline / 3,
      x - side * w * (0.5 - innerTaper * 0.11),
      y + h * (0.94 - innerTaper * 0.34) * lowerArc + outline / 3,
      x - side * innerWidth,
      inner
    ],
    ['Z']
  ]
}

export function eyeUpperBand(geometry: EyeCurves, thickness: number): PathCmd[] {
  const { x, y, w, h, side, inner, upperArc, innerTaper } = geometry
  const band = h * thickness
  const [start, upper] = eyeAperture(geometry, 0)
  return [
    start!,
    upper!,
    [
      'C',
      x + side * w * 0.53,
      y - h * 1.33 * upperArc - band * 0.91,
      x - side * w * (0.45 - innerTaper * 0.15),
      y - h * (1.12 - innerTaper * 0.46) * upperArc - band * 0.3,
      x - side * w * (1 - innerTaper * 0.38),
      inner
    ],
    ['Z']
  ]
}
