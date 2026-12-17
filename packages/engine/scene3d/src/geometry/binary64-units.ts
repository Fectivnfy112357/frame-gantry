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
