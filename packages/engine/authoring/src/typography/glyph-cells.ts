type Coord = readonly [number, number]
type Cell = readonly [number, number, number, number]
interface Glyph {
  advance: number
  cells: readonly Coord[]
}
interface CellFont {
  id: string
  glyphs: Readonly<Record<string, Glyph>>
}
interface GlyphLayout {
  fonts: readonly CellFont[]
  fontId: string
  text: string
  origin: Coord
  size: number
  direction: 'horizontal' | 'vertical'
  maxAdvance: number
}

/** QP1 内部合成字体接口：以显式字形和度量作真值，不触碰浏览器系统字体。 */
export function layoutGlyphCells({ fonts, fontId, text, origin, size, direction, maxAdvance }: GlyphLayout) {
  const matches = fonts.filter((font) => font.id === fontId)
  const font = matches[0]
  if (!font || matches.length !== 1) throw new Error('E_FONT_MISSING: expected one matching font: ' + fontId)
  if (
    ![...origin, size, maxAdvance].every(Number.isFinite) ||
    size <= 0 ||
    maxAdvance < 0 ||
    !['horizontal', 'vertical'].includes(direction)
  )
    throw new Error('E_GLYPH_LAYOUT: invalid origin, size, direction or limit')
  const vertical = direction === 'vertical'
  const cells: Cell[] = []
  let advance = 0
  for (const ch of text) {
    const glyph = Object.hasOwn(font.glyphs, ch) ? font.glyphs[ch] : undefined
    if (!glyph) throw new Error('E_GLYPH_MISSING: no glyph for ' + ch)
    if (!Number.isFinite(glyph.advance) || glyph.advance <= 0)
      throw new Error('E_GLYPH_METRICS: invalid advance for ' + ch)
    const next = advance + glyph.advance * size
    if (next > maxAdvance) throw new Error('E_GLYPH_OVERFLOW: declared advance exceeds layout')
    for (const [x, y] of glyph.cells) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || (vertical ? y : x) + 1 > glyph.advance)
        throw new Error('E_GLYPH_METRICS: invalid glyph cell for ' + ch)
      cells.push([
        origin[0] + x * size + (vertical ? 0 : advance),
        origin[1] + y * size + (vertical ? advance : 0),
        size,
        size
      ])
    }
    advance = next
  }
  return { cells, advance }
}
