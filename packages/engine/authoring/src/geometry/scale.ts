import { fail } from '../errors.ts'

export interface ScaleTick {
  value: number
  position: number
  text: string
}

export function scaleSeries(input: {
  values: readonly (number | null)[]
  range: readonly [number, number]
  /** Explicit domain may extend the data range for a consistent scale across charts. */
  domain?: readonly [number, number]
  include?: readonly number[]
  tickCount: number
  /** Extent of the real laid-out label along the plotted axis. */
  labelExtent: (text: string) => number
}) {
  const { values, range, tickCount, labelExtent } = input
  const bad = (detail: string): never => fail('E_DOMAIN_2D_SCALE_INPUT', '/scale', detail)
  if (!range.every(Number.isFinite) || !Number.isSafeInteger(tickCount) || tickCount < 1)
    bad('invalid output range or tick count')
  let min = Infinity,
    max = -Infinity
  for (const value of values) {
    if (value === null) continue
    if (!Number.isFinite(value)) bad('invalid datum; use null only for missing values')
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  const kind = min > max ? 'empty' : min === max ? 'constant' : 'linear'
  const included = input.include ?? []
  if (!included.every(Number.isFinite)) bad('invalid included domain anchors')
  const domain =
    input.domain ??
    (kind === 'empty' && !included.length ? null : ([Math.min(min, ...included), Math.max(max, ...included)] as const))
  if (domain && (!domain.every(Number.isFinite) || domain[0] > min || domain[1] < max || domain[1] < domain[0]))
    bad('declared domain does not cover the data')
  const position = (x: number) => {
    if (!domain) return null
    const [lo, hi] = domain
    const weight = lo === hi ? 0.5 : (x - lo) / (hi - lo)
    return range[0] * (1 - weight) + range[1] * weight
  }
  const data = values.map((value) =>
    value === null
      ? { kind: 'missing' as const, value, position: null }
      : {
          kind: value < 0 ? ('negative' as const) : value === 0 ? ('zero' as const) : ('positive' as const),
          value,
          position: position(value)
        }
  )
  const ticks: ScaleTick[] = []
  if (domain && kind !== 'empty') {
    const [lo, hi] = domain
    const count = lo === hi ? 1 : tickCount
    for (let i = 0; i < count; i++) {
      const weight = count === 1 ? 0.5 : i / (count - 1)
      const value = lo * (1 - weight) + hi * weight
      ticks.push({ value, position: position(value)!, text: String(Number(value.toPrecision(12))) })
    }
  }
  const bounds = ticks
    .map((tick, i) => {
      const extent = labelExtent(tick.text)
      if (!Number.isFinite(extent) || extent < 0) return bad('invalid measured label extent')
      return { i, a: tick.position - extent / 2, b: tick.position + extent / 2 }
    })
    .sort((a, b) => a.a - b.a || a.i - b.i)
  const overlaps: Array<readonly [number, number]> = []
  for (let i = 0; i < bounds.length; i++)
    for (let j = i + 1; j < bounds.length && bounds[j]!.a < bounds[i]!.b; j++)
      overlaps.push([bounds[i]!.i, bounds[j]!.i])
  return { kind, domain, range, zero: position(0), ticks, values: data, overlaps }
}
