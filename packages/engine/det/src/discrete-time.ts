import { binary64Units, roundBinary64Ratio } from './binary64.ts'

/** Relation between two integer index grids, using the exact rates supplied by the caller. */
export function relateTimeGrids(fromRate: number, toRate: number) {
  if (![fromRate, toRate].every((rate) => rate > 0 && Number.isFinite(rate)))
    throw new Error('E_TIME_GRID: invalid rate')
  const from = binary64Units(fromRate)
  const to = binary64Units(toRate)
  const whole = to % from === 0n ? Number(to / from) : null
  const safe = (n: number) => {
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('E_TIME_GRID: invalid index')
    return n
  }
  const scaled = (index: number) => BigInt(safe(index)) * to
  return {
    floor: (index: number) => (whole !== null ? safe(safe(index) * whole) : safe(Number(scaled(index) / from))),
    ceil: (index: number) =>
      whole !== null ? safe(safe(index) * whole) : safe(Number((scaled(index) + from - 1n) / from)),
    locate(index: number) {
      if (whole !== null) return { step: safe(safe(index) * whole), offset: 0 }
      const numerator = scaled(index)
      const step = safe(Number(numerator / from))
      const part = numerator % from
      if (part === 0n) return { step, offset: 0 }
      const offset = roundBinary64Ratio(part << 1074n, from * to)
      if (!(offset > 0 && offset < 1 / toRate)) throw new Error('E_TIME_GRID: interior sample aliases a boundary')
      return { step, offset }
    }
  }
}
