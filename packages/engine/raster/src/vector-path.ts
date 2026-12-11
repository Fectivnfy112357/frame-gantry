import { RasterError } from './image.ts'

export interface VectorBounds {
  x: number
  y: number
  width: number
  height: number
}

const NUMBER = /[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/y
const COMMAND = /[MLCQZmlcqz]/
const sizes: Record<string, number> = { M: 2, L: 2, C: 6, Q: 4, Z: 0 }

function fail(message: string): never {
  throw new RasterError('E_RASTER_VECTOR_PATH', message)
}

function segmentExtrema(points: number[]) {
  const [a, b, c, d] = points
  if (c === undefined) return []
  if (d === undefined) {
    const denominator = a! - 2 * b! + c
    if (denominator === 0) return []
    const t = (a! - b!) / denominator
    const s = 1 - t
    return t > 0 && t < 1 ? [s * s * a! + 2 * s * t * b! + t * t * c] : []
  }
  const k = -a! + 3 * b! - 3 * c + d
  const m = 2 * (a! - 2 * b! + c)
  const n = b! - a!
  const discriminant = m * m - 4 * k * n
  const roots =
    Math.abs(k) < 1e-12
      ? Math.abs(m) < 1e-12
        ? []
        : [-n / m]
      : discriminant < 0
        ? []
        : [(-m + Math.sqrt(discriminant)) / (2 * k), (-m - Math.sqrt(discriminant)) / (2 * k)]
  return roots
    .filter((t) => t > 0 && t < 1)
    .map((t) => {
      const s = 1 - t
      return s ** 3 * a! + 3 * s * s * t * b! + 3 * s * t * t * c + t ** 3 * d
    })
}

/** 求曲线实际极值，渐变边界不含未落在曲线上的控制点与描边。 */
export function vectorPathBounds(source: string): VectorBounds {
  let position = 0
  let command = ''
  let relative = false
  let current: [number, number] = [0, 0]
  let start: [number, number] = current
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  let bottom = -Infinity
  function skip() {
    while (position < source.length && /[\s,]/.test(source[position]!)) position++
  }
  function extend(x: number, y: number) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  skip()
  if (source[position]?.toUpperCase() !== 'M') fail('path must start with M')
  while (position < source.length) {
    const token = source[position]!
    if (COMMAND.test(token)) {
      command = token.toUpperCase()
      relative = token !== command
      position++
    }
    const size = sizes[command]
    if (size === undefined) fail('unsupported path command at ' + position)
    if (command === 'Z') {
      current = start
      command = ''
      skip()
      continue
    }
    const values: number[] = []
    for (let i = 0; i < size; i++) {
      skip()
      NUMBER.lastIndex = position
      const hit = NUMBER.exec(source)
      if (!hit || !Number.isFinite(Number(hit[0]))) fail('invalid path coordinate at ' + position)
      values.push(Number(hit[0]) + (relative ? current[i % 2]! : 0))
      position = NUMBER.lastIndex
    }
    const to: [number, number] = [values[size - 2]!, values[size - 1]!]
    if (command === 'M') {
      start = to
      command = 'L'
    } else if (command === 'Q' || command === 'C') {
      for (const x of segmentExtrema([current[0], ...values.filter((_, i) => i % 2 === 0)])) extend(x, current[1])
      for (const y of segmentExtrema([current[1], ...values.filter((_, i) => i % 2 === 1)])) extend(current[0], y)
    }
    extend(...to)
    current = to
    skip()
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}
