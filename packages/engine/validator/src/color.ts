/** Convert supported theme token literals to the RGB form consumed by 区域颜色. */
export function tokenToRgb(tokens: Record<string, string>, token: string): { r: number; g: number; b: number } | null {
  const value = tokens[token]
  if (!value) return null
  const hex = value.match(/^#([0-9a-fA-F]{6})$/)
  if (hex) {
    const digits = hex[1] as string
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16)
    }
  }
  const short = value.match(/^#([0-9a-fA-F]{3})$/)
  if (short) {
    const digits = short[1] as string
    return {
      r: Number.parseInt(digits[0]! + digits[0]!, 16),
      g: Number.parseInt(digits[1]! + digits[1]!, 16),
      b: Number.parseInt(digits[2]! + digits[2]!, 16)
    }
  }
  const rgb = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) }
  return null
}
