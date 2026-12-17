/** Triangle with unequal link lengths. Callers supply positive finite lengths and a reachable separation. */
export function proximalHingeCos(first: number, second: number, separation: number) {
  if (separation === Math.abs(first - second)) return Math.sign(first - second)
  if (separation === first + second) return 1
  const scale = Math.max(first, second, separation)
  const a = first / scale
  const b = second / scale
  // The factored difference preserves small disparities between nearly equal bones.
  return (((first - second) / separation) * (a + b) + separation / scale) / (2 * a)
}
