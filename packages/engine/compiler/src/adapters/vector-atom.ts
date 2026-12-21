/** 内部 SVG 适配器。只序列化受控原子，不接受作者提供的 SVG 标签。 */
export type Point = readonly [number, number]
export type Rect = readonly [number, number, number, number]
export type VectorFillRule = 'evenodd' | 'nonzero'
interface PathInput {
  contours: readonly (readonly Point[])[]
  closed: boolean
  fillRule?: VectorFillRule
  fill?: Fill
  stroke?: Stroke
}

type Stop = Readonly<{ at: number; color: string; opacity?: number }>
type Gradient = Readonly<
  ({ kind: 'linear'; from: Point; to: Point } | { kind: 'radial'; center: Point; radius: number }) & {
    stops: readonly Stop[]
  }
>
type Fill = string | Gradient
type Stroke = Readonly<{
  color: string
  width: number
  dash?: readonly number[]
  cap?: 'butt' | 'round' | 'square'
  join?: 'miter' | 'round' | 'bevel'
}>
const atomData = new WeakMap<
  object,
  {
    d: string
    fillRule: VectorFillRule
    fill: string | ((id: string) => string)
    stroke: string
    paint?: Fill
    line?: Stroke
  }
>()
export type VectorAtom = Readonly<{ readonly kind: 'vector-atom' }>

function atom(d: string, fill?: Fill, stroke?: Stroke, fillRule: VectorFillRule = 'evenodd'): VectorAtom {
  const value: VectorAtom = Object.freeze({ kind: 'vector-atom' })
  atomData.set(value, {
    d,
    fillRule,
    fill: typeof fill === 'object' && fill !== null ? gradient(fill) : fill === undefined ? 'none' : color(fill),
    stroke: strokeAttributes(stroke),
    ...(fill !== undefined ? { paint: structuredClone(fill) } : {}),
    ...(stroke ? { line: structuredClone(stroke) } : {})
  })
  return value
}

/** 同一个已校验的路径在局部纹理上同步重绘，seek 不等待图片解码。 */
export function drawVectorAtoms(ctx: CanvasRenderingContext2D, atoms: readonly VectorAtom[]) {
  for (const value of atoms) {
    const data = atomData.get(value)
    if (!data) throw new Error('E_VECTOR_ATOM')
    const { paint, line } = data
    const path = new Path2D(data.d)
    if (paint) {
      if (typeof paint === 'string') ctx.fillStyle = paint
      else {
        const g =
          paint.kind === 'linear'
            ? ctx.createLinearGradient(...paint.from, ...paint.to)
            : ctx.createRadialGradient(...paint.center, 0, ...paint.center, paint.radius)
        for (const stop of paint.stops) {
          const alpha = Number.parseInt(stop.color.slice(7) || 'ff', 16) * (stop.opacity ?? 1)
          g.addColorStop(stop.at, stop.color.slice(0, 7) + Math.round(alpha).toString(16).padStart(2, '0'))
        }
        ctx.fillStyle = g
      }
      ctx.fill(path, data.fillRule)
    }
    if (line) {
      ctx.strokeStyle = line.color
      ctx.lineWidth = line.width
      ctx.lineCap = line.cap ?? 'butt'
      ctx.lineJoin = line.join ?? 'miter'
      ctx.setLineDash([...(line.dash ?? [])])
      ctx.stroke(path)
    }
  }
}
function gradient(input: Gradient): (id: string) => string {
  const stopList = input.stops
  if (stopList.length < 2) throw new Error('E_VECTOR_STOP: expected at least two stops')
  let previous = -1
  const stops = stopList
    .map(({ at, color: paint, opacity }) => {
      if (
        !Number.isFinite(at) ||
        !(at >= 0 && at <= 1 && at >= previous) ||
        (opacity !== undefined && !(opacity >= 0 && opacity <= 1))
      ) {
        throw new Error('E_VECTOR_STOP: stops must be sorted in [0,1] with valid opacity')
      }
      previous = at
      return (
        '<stop offset="' +
        at +
        '" stop-color="' +
        color(paint) +
        '"' +
        (opacity === undefined ? '' : ' stop-opacity="' + opacity + '"') +
        '/>'
      )
    })
    .join('')
  let props: string
  if (input.kind === 'linear') {
    const [x1, y1] = input.from.map(finite)
    const [x2, y2] = input.to.map(finite)
    if (x1 === x2 && y1 === y2) throw new Error('E_VECTOR_GRADIENT: zero-length axis')
    props = 'x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"'
  } else if (input.kind === 'radial' && finite(input.radius) > 0) {
    props = 'cx="' + finite(input.center[0]) + '" cy="' + finite(input.center[1]) + '" r="' + input.radius + '"'
  } else {
    throw new Error('E_VECTOR_GRADIENT: unsupported gradient or radius')
  }
  const element = input.kind + 'Gradient'
  return (id) =>
    '<' +
    element +
    ' id="' +
    id +
    '" gradientUnits="userSpaceOnUse" color-interpolation="sRGB" ' +
    props +
    '>' +
    stops +
    '</' +
    element +
    '>'
}

function strokeAttributes(stroke?: Stroke): string {
  if (!stroke) return ''
  const { width, dash, cap = 'butt', join = 'miter' } = stroke
  if (
    !(finite(width) > 0) ||
    (dash !== undefined && (!dash.length || dash.some((n) => !(Number.isFinite(n) && n > 0)))) ||
    !['butt', 'round', 'square'].includes(cap) ||
    !['miter', 'round', 'bevel'].includes(join)
  ) {
    throw new Error('E_VECTOR_STROKE: invalid width, dash, cap or join')
  }
  return (
    ' stroke="' +
    color(stroke.color) +
    '" stroke-width="' +
    width +
    '"' +
    (dash ? ' stroke-dasharray="' + dash.join(' ') + '"' : '') +
    ' stroke-linecap="' +
    cap +
    '" stroke-linejoin="' +
    join +
    '"'
  )
}

export function annularAtom(
  input: Readonly<{ center: Point; radius: number; inner?: number; start?: number; sweep: number; fill: Fill }>
): VectorAtom {
  const [cx, cy] = input.center.map(finite) as [number, number]
  const { radius, inner = 0, start = 0, sweep } = input
  if (!(
    Number.isFinite(radius) &&
    radius > 0 &&
    inner >= 0 &&
    inner < radius &&
    Number.isFinite(sweep) &&
    sweep !== 0 &&
    Math.abs(sweep) <= 360 &&
    Number.isFinite(start)
  ))
    throw new Error('E_VECTOR_ARC: invalid radius, start or sweep')
  const sign = sweep > 0 ? 1 : 0
  function point(r: number, deg: number): string {
    const a = (deg * Math.PI) / 180
    const snap = (v: number): number => (Math.abs(v) < 1e-14 ? 0 : v)
    return finite(cx + r * snap(Math.cos(a))) + ' ' + finite(cy + r * snap(Math.sin(a)))
  }
  function trace(r: number, angle: number, distance: number, direction: number): string {
    const a = (delta: number, end: number): string =>
      'A' + r + ' ' + r + ' 0 ' + (Math.abs(delta) > 180 ? 1 : 0) + ' ' + direction + ' ' + point(r, end)
    return Math.abs(distance) === 360
      ? a(distance / 2, angle + distance / 2) + a(distance / 2, angle)
      : a(distance, angle + distance)
  }
  const end = start + sweep
  const outside = 'M' + point(radius, start) + trace(radius, start, sweep, sign)
  const tail = inner
    ? (Math.abs(sweep) === 360 ? 'ZM' : 'L') + point(inner, end) + trace(inner, end, -sweep, 1 - sign)
    : Math.abs(sweep) === 360
      ? ''
      : 'L' + cx + ' ' + cy
  return atom(outside + tail + 'Z', input.fill)
}

function finite(n: number): number {
  if (!Number.isFinite(n)) throw new Error('E_VECTOR_NUMBER: expected finite coordinates')
  return n
}

function color(value: string): string {
  if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)) throw new Error('E_VECTOR_COLOR: expected explicit RGB(A)')
  return value
}

function rectAttributes([x, y, w, h]: Rect): string {
  if (!(w > 0 && h > 0)) throw new Error('E_VECTOR_RECT: expected positive size')
  return 'x="' + finite(x) + '" y="' + finite(y) + '" width="' + finite(w) + '" height="' + finite(h) + '"'
}

export function pathAtom(input: PathInput): VectorAtom {
  if (input.fillRule !== undefined && input.fillRule !== 'evenodd' && input.fillRule !== 'nonzero')
    throw new Error('E_VECTOR_FILL_RULE: expected evenodd or nonzero')
  if (!input.closed && input.fill !== undefined) throw new Error('E_VECTOR_OPEN_FILL: fill requires closed contours')
  if (!input.contours.length) throw new Error('E_VECTOR_CONTOUR: empty path')
  const d = input.contours
    .map((points) => {
      if (points.length < (input.closed ? 3 : 2)) throw new Error('E_VECTOR_CONTOUR: insufficient points')
      return (
        points.map(([x, y], i) => (i ? 'L' : 'M') + finite(x) + ' ' + finite(y)).join('') + (input.closed ? 'Z' : '')
      )
    })
    .join('')
  return atom(d, input.fill, input.stroke, input.fillRule)
}

/**
 * 根 SVG 的原生光栅化摆放。
 *
 * 给了 frame 就按**设备尺寸**出根元素，而 viewBox 仍是设计尺寸——于是浏览器在合成分辨率上
 * 直接光栅化这份矢量（每条边按真实覆盖取抗锯齿），而不是先按设计尺寸画一遍再 CSS 放大
 * （那是对位图做重采样）。宽高可以是小数（1.125 倍下就是 202.5 这种），不取整。
 *
 * 不给 frame 时输出与既有形态逐字相同（`x/y/width/height` = 设计尺寸）。
 * 尺寸由 `containPanel`（authoring/src/geometry/relative-panel.ts）给出，这里不重算摆放。
 */
export interface VectorFrame {
  /** 设备像素宽（可为小数） */
  width: number
  /** 设备像素高（可为小数） */
  height: number
}

function frameAttributes(frame: VectorFrame, designWidth: number, designHeight: number): string {
  if (!Number.isFinite(frame.width) || !(frame.width > 0) || !Number.isFinite(frame.height) || !(frame.height > 0))
    throw new Error('E_VECTOR_FRAME: expected positive device size')
  return (
    'width="' + frame.width + '" height="' + frame.height + '" viewBox="0 0 ' + designWidth + ' ' + designHeight + '"'
  )
}

export function renderVectorAtoms(
  width: number,
  height: number,
  atoms: readonly VectorAtom[],
  clip?: Rect,
  frame?: VectorFrame,
  mask?: readonly VectorAtom[],
  prefix = 'vp-'
): string {
  const size = frame ? frameAttributes(frame, width, height) : rectAttributes([0, 0, width, height])
  if (!/^[a-z][a-z0-9-]*$/i.test(prefix)) throw new Error('E_VECTOR_ID')
  const defs = clip ? ['<clipPath id="' + prefix + 'clip"><rect ' + rectAttributes(clip) + '/></clipPath>'] : []
  const shapesOf = (list: readonly VectorAtom[], group: string) =>
    list
      .map((value, index) => {
        const data = atomData.get(value)
        if (!data) throw new Error('E_VECTOR_ATOM: expected an engine-created atom')
        const { d, fill, stroke, fillRule } = data
        const id = prefix + group + index
        if (typeof fill === 'function') defs.push(fill(id))
        return (
          '<path d="' +
          d +
          '" fill="' +
          (typeof fill === 'string' ? fill : 'url(#' + id + ')') +
          '" fill-rule="' +
          fillRule +
          '"' +
          stroke +
          '/>'
        )
      })
      .join('')
  let shapes = shapesOf(atoms, 'g')
  if (mask) {
    if (!mask.length) throw new Error('E_VECTOR_MASK: empty mask')
    const content = shapesOf(mask, 'mg')
    defs.push(
      '<mask id="' +
        prefix +
        'mask" mask-type="alpha" maskUnits="userSpaceOnUse" ' +
        rectAttributes([0, 0, width, height]) +
        '>' +
        content +
        '</mask>'
    )
    shapes = '<g mask="url(#' + prefix + 'mask)">' + shapes + '</g>'
  }
  const body =
    (defs.length ? '<defs>' + defs.join('') + '</defs>' : '') +
    (clip ? '<g clip-path="url(#' + prefix + 'clip)">' + shapes + '</g>' : shapes)
  return '<svg xmlns="http://www.w3.org/2000/svg" ' + size + '>' + body + '</svg>'
}
