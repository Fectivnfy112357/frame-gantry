import { fail } from '../errors.ts'

export interface ScaleTick {
  value: number
  position: number
  text: string
}

type ScaleInput = {
  values: readonly (number | null)[]
  range: readonly [number, number]
  /** Explicit domain may extend the data range for a consistent scale across charts. */
  domain?: readonly [number, number]
  include?: readonly number[]
  tickCount: number
}
type LabelExtent = (text: string) => number
type Overlaps = Array<readonly [number, number]>
type ScaleValue =
  | { kind: 'missing'; value: null; position: null }
  | { kind: 'negative' | 'zero' | 'positive'; value: number; position: number | null }
type ScaleResult<T> = {
  kind: 'empty' | 'constant' | 'linear'
  domain: readonly [number, number] | null
  range: ScaleInput['range']
  zero: number | null
  ticks: ScaleTick[]
  values: ScaleValue[]
  overlaps: T
}

/** With real laid-out labels, conflicts are always available (possibly empty). */
export function scaleSeries(input: ScaleInput & { labelExtent: LabelExtent }): ScaleResult<Overlaps>
/** A chart with unlabelled ticks has no measured label conflicts. */
export function scaleSeries(input: ScaleInput & { labelExtent?: undefined }): ScaleResult<null>
export function scaleSeries(input: ScaleInput & { labelExtent?: LabelExtent }): ScaleResult<Overlaps | null> {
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
    if (range[0] === range[1]) return range[0]
    const span = hi - lo
    // Opposite-sign finite endpoints can have an infinite difference. Halve
    // only in that case so nearby/subnormal domains retain their precision.
    const weight = lo === hi ? 0.5 : Number.isFinite(span) ? (x - lo) / span : (x / 2 - lo / 2) / (hi / 2 - lo / 2)
    const output = range[0] * (1 - weight) + range[1] * weight
    if (Number.isFinite(output)) return output
    // In extrapolation the two weighted terms may overflow independently
    // despite representing opposite signs. Try the affine form before rejecting.
    const affine = range[0] + (range[1] - range[0]) * weight
    return Number.isFinite(affine) ? affine : null
  }
  const data: ScaleValue[] = values.map((value) =>
    value === null
      ? { kind: 'missing' as const, value, position: null }
      : {
          kind: value < 0 ? ('negative' as const) : value === 0 ? ('zero' as const) : ('positive' as const),
          value,
          position: position(value) ?? bad('the requested coordinate is not representable')
        }
  )
  const ticks: ScaleTick[] = []
  if (domain && kind !== 'empty') {
    const [lo, hi] = domain
    const count = lo === hi ? 1 : tickCount
    for (let i = 0; i < count; i++) {
      const weight = count === 1 ? 0.5 : i / (count - 1)
      const value = lo * (1 - weight) + hi * weight
      if (ticks.at(-1)?.value === value) continue
      const rounded = Number(value.toPrecision(12))
      ticks.push({
        value,
        position: position(value) ?? bad('the tick coordinate is not representable'),
        text: String(Number.isFinite(rounded) ? rounded : value)
      })
    }
  }
  const zero = position(0)
  if (!labelExtent) return { kind, domain, range, zero, ticks, values: data, overlaps: null }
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
  return { kind, domain, range, zero, ticks, values: data, overlaps }
}
