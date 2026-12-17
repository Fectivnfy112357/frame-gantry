const valueBits = new DataView(new ArrayBuffer(8))

/** Integer units of 2^-1074 for a finite binary64 value. */
export function binary64Units(value: number): bigint {
  valueBits.setFloat64(0, value)
  const bits = valueBits.getBigUint64(0)
  const exponent = Number((bits >> 52n) & 2047n)
  const tail = bits & ((1n << 52n) - 1n)
  const units = exponent === 0 ? tail : (tail | (1n << 52n)) << BigInt(exponent - 1)
  return bits >> 63n ? -units : units
}

/** Round an exact signed rational directly to its nearest binary64 value. */
export function roundBinary64Ratio(numerator: bigint, denominator: bigint): number {
  if (numerator === 0n) return 0
  const negative = numerator < 0n !== denominator < 0n
  let n = numerator < 0n ? -numerator : numerator
  let d = denominator < 0n ? -denominator : denominator
  let exponent = n.toString(2).length - d.toString(2).length
  if (exponent < 0 ? n << BigInt(-exponent) < d : n < d << BigInt(exponent)) exponent--
  // Round the significand once, in units of the smallest representable bit.
  const quantum = Math.max(-1074, exponent - 52)
  if (quantum < 0) n <<= BigInt(-quantum)
  else d <<= BigInt(quantum)
  let result = n / d
  const doubledRemainder = (n % d) * 2n
  if (doubledRemainder > d || (doubledRemainder === d && result & 1n)) result++
  return (negative ? -Number(result) : Number(result)) * 2 ** quantum
}
