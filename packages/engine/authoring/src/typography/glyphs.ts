// @ts-expect-error fontkit 2.0.4 has no declarations. The consumed surface is typed below.
import { create } from 'fontkit'
import { fail } from '../errors.ts'

export interface FontAsset {
  id: string
  /** Content address supplied by the validated asset loader. */
  digest: string
  data: Uint8Array
}

type Point = readonly [number, number]
type GlyphTransform = readonly [number, number, number, number, number, number]
export interface GlyphPlacement {
  gid: number
  cluster: { start: number; end: number }
  origin: Point
  advance: number
  transform: GlyphTransform
}

export interface GlyphLine {
  box: { x: number; y: number; w: number; h: number }
  glyphs: GlyphPlacement[]
}

export interface GlyphRun {
  fontAssetId: string
  fontDigest: string
  direction: 'horizontal' | 'vertical'
  fontSize: number
  tracking: number
  leading: number
  baseline: number
  lines: GlyphLine[]
  overflow: boolean
}

type PathCommand =
  | { command: 'moveTo' | 'lineTo'; args: [number, number] }
  | { command: 'quadraticCurveTo'; args: [number, number, number, number] }
  | { command: 'bezierCurveTo'; args: [number, number, number, number, number, number] }
  | { command: 'closePath'; args: [] }

interface FontFace {
  numGlyphs: number
  getGlyph(gid: number): { path: { commands: PathCommand[] } }

  unitsPerEm: number
  ascent: number
  descent: number
  lineGap: number
  layout(
    text: string,
    features?: string[]
  ): {
    glyphs: { id: number; codePoints: number[]; advanceHeight: number }[]
    positions: { xAdvance: number; xOffset: number; yOffset: number }[]
  }
}

function parseFace(data: Uint8Array): FontFace {
  try {
    return create(data) as FontFace
  } catch (error) {
    return fail('E_AUTHORING_SHAPING_FAILED', '/font', 'font could not be parsed: ' + String(error))
  }
}

export interface ShapeGlyphInput {
  font?: FontAsset
  text: string
  fontSize: number
  direction?: GlyphRun['direction']
  tracking?: number
  leading?: number
  maxAdvance?: number
}

export function shapeGlyphRun({
  font,
  text,
  fontSize,
  direction = 'horizontal',
  tracking = 0,
  leading = 1,
  maxAdvance = Infinity
}: ShapeGlyphInput): GlyphRun {
  if (!font?.id || !font.data?.length || !/^[a-f\d]{64}$/.test(font.digest))
    fail('E_AUTHORING_FONT_MISSING', '/font', 'expected a content-addressed font asset')
  const shapeError = (why: string): never => fail('E_AUTHORING_SHAPING_FAILED', '/text', why)
  if (
    typeof text !== 'string' ||
    !Number.isFinite(fontSize) ||
    fontSize <= 0 ||
    !Number.isFinite(tracking) ||
    tracking < 0 ||
    !Number.isFinite(leading) ||
    leading <= 0 ||
    !(maxAdvance > 0) ||
    (direction !== 'horizontal' && direction !== 'vertical')
  )
    shapeError('invalid layout dimensions or direction')

  const face = parseFace(font.data)
  const { unitsPerEm, ascent, descent, lineGap } = face
  if (
    typeof face.layout !== 'function' ||
    ![unitsPerEm, ascent, descent, lineGap].every(Number.isFinite) ||
    unitsPerEm <= 0 ||
    ascent <= descent
  )
    shapeError('font does not expose valid metrics; select a single font face')
  const scale = fontSize / unitsPerEm
  const baseline = ascent * scale
  const lineStep = (ascent - descent + lineGap) * scale * leading
  const vertical = direction === 'vertical'
  const lines: GlyphLine[] = []
  if (!Number.isFinite(lineStep) || lineStep <= 0) shapeError('font does not expose a positive line height')
  let first = 0
  let overflow = false
  function shape(source: string, start: number) {
    let cursor = start
    const layout = (() => {
      try {
        return face.layout(source, vertical ? ['vert', 'vrt2'] : undefined)
      } catch (error) {
        return shapeError(String(error))
      }
    })()
    const glyphs = layout.glyphs.map((glyph, i) => {
      if (glyph.id === 0)
        fail('E_AUTHORING_GLYPH_MISSING', '/text/' + cursor, 'font has no glyph for the requested text')
      const codePoints = String.fromCodePoint(...glyph.codePoints)
      if (!codePoints || text.slice(cursor, cursor + codePoints.length) !== codePoints)
        shapeError('this text requires a cluster mapping not exposed by the font engine')
      const position = layout.positions[i]!
      const advance = (vertical ? glyph.advanceHeight : position.xAdvance) * scale
      if (![advance, position.xOffset, position.yOffset].every(Number.isFinite)) shapeError('non-finite glyph metrics')
      const cluster = { start: cursor, end: cursor + codePoints.length }
      cursor = cluster.end
      return { gid: glyph.id, cluster, advance, dx: position.xOffset * scale, dy: position.yOffset * scale }
    })
    if (cursor !== start + source.length) shapeError('font engine did not resolve the whole text')
    return glyphs
  }
  type Shaped = ReturnType<typeof shape>
  const lineWidth = (glyphs: Shaped) =>
    glyphs.reduce((total, glyph, i) => total + glyph.advance + (i ? tracking : 0), 0)
  function emit(glyphs: Shaped) {
    let along = 0
    const cross = lines.length * lineStep
    const placed = glyphs.map(({ dx, dy, ...glyph }, i): GlyphPlacement => {
      if (i) along += tracking
      const origin: Point = vertical ? [cross + dx, along + baseline - dy] : [along + dx, cross + baseline - dy]
      along += glyph.advance
      return { ...glyph, origin, transform: [scale, 0, 0, -scale, origin[0], origin[1]] }
    })
    if (along > maxAdvance) overflow = true
    lines.push({
      glyphs: placed,
      box: vertical ? { x: cross, y: 0, w: lineStep, h: along } : { x: 0, y: cross, w: along, h: lineStep }
    })
  }
  // Keep delimiters so glyph clusters continue to address the original input,
  // including the two UTF-16 code units consumed by a Windows line break.
  const paragraphs = text.split(/(\r\n|\n|\r)/)
  for (let i = 0; i < paragraphs.length; i += 2) {
    const paragraph = paragraphs[i]!
    const glyphs = shape(paragraph, first)
    first += paragraph.length + (paragraphs[i + 1]?.length ?? 0)
    if (lineWidth(glyphs) <= maxAdvance || glyphs.length === 0) {
      emit(glyphs)
      continue
    }
    for (let offset = 0; offset < glyphs.length;) {
      let end = offset
      let width = 0
      while (end < glyphs.length) {
        const next = width + glyphs[end]!.advance + (end > offset ? tracking : 0)
        if (end > offset && next > maxAdvance) break
        width = next
        end++
      }
      // OpenType kerning and substitutions at a soft break may differ from the paragraph.
      const start = glyphs[offset]!.cluster.start
      const shapeLine = () => shape(text.slice(start, glyphs[end - 1]!.cluster.end), start)
      let line = shapeLine()
      while (end > offset + 1 && lineWidth(line) > maxAdvance) {
        end--
        line = shapeLine()
      }
      emit(line)
      offset = end
    }
  }
  return {
    fontAssetId: font.id,
    fontDigest: font.digest,
    direction,
    fontSize,
    tracking,
    leading,
    baseline,
    lines,
    overflow
  }
}

export interface GlyphOutline {
  gid: number
  fillRule: 'nonzero'
  units: 'design'
  contours: { points: Point[]; closed: true; orientation: 1 | -1 }[]
}

// Keep one font's placed outlines. The published digest is validated by
// the loader; compare bytes as well so an in-place edit by a direct caller
// cannot make previously prepared geometry appear current.
const maxCachedFontBytes = 4 * 1024 * 1024
const maxCachedOutlinePoints = 8192
type OutlineCache = {
  digest: string
  bytes: Uint8Array
  face: FontFace
  outlines: Map<string, { value: GlyphOutline; cost: number }>
  cost: number
}
let currentOutlineCache: OutlineCache | undefined

function copyOutline(value: GlyphOutline): GlyphOutline {
  return {
    ...value,
    contours: value.contours.map((ring) => ({ ...ring, points: ring.points.map(([x, y]) => [x, y]) }))
  }
}

export function readGlyphOutlines(font: FontAsset, run: GlyphRun, tolerance: number): GlyphOutline[] {
  const reject = (why: string): never => fail('E_AUTHORING_OUTLINE_MISSING', '/glyphs', why)
  if (font.id !== run.fontAssetId || font.digest !== run.fontDigest) reject('font asset differs from the shaped run')
  if (!Number.isFinite(tolerance) || tolerance <= 0) reject('curve tolerance must be positive in design units')
  let cache: OutlineCache | undefined
  if (font.data.length <= maxCachedFontBytes) {
    const previous = currentOutlineCache
    if (
      previous?.digest === font.digest &&
      previous.bytes.length === font.data.length &&
      previous.bytes.every((byte, i) => byte === font.data[i])
    )
      cache = previous
    else {
      const bytes = new Uint8Array(font.data)
      cache = { digest: font.digest, bytes, face: parseFace(bytes), outlines: new Map(), cost: 0 }
      currentOutlineCache = cache
    }
  }
  const face = cache?.face ?? parseFace(font.data)
  function distanceToChord(p: Point, a: Point, b: Point) {
    const x = b[0] - a[0],
      y = b[1] - a[1]
    const length = x * x + y * y
    const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / length)) : 0
    return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y)
  }
  return run.lines.flatMap(({ glyphs }) =>
    glyphs.map(({ gid, transform }): GlyphOutline => {
      if (!Number.isInteger(gid) || gid <= 0 || gid >= face.numGlyphs)
        reject('glyph index outside the selected font: ' + gid)
      if (transform.length !== 6 || ![...transform].every(Number.isFinite))
        reject('glyph ' + gid + ': non-finite or incomplete transform')
      const key = cache
        ? JSON.stringify([gid, tolerance, ...transform].map((value) => (Object.is(value, -0) ? '-0' : value)))
        : undefined
      const reused = key === undefined ? undefined : cache?.outlines.get(key)
      if (reused) return copyOutline(reused.value)
      const [xx, yx, xy, yy, tx, ty] = transform
      const point = (x: number, y: number): Point => {
        const placed: Point = [xx * x + xy * y + tx, yx * x + yy * y + ty]
        if (!placed.every(Number.isFinite)) reject('glyph ' + gid + ': contour point is not representable')
        return placed
      }
      const contours: GlyphOutline['contours'] = []
      let points: Point[] = []
      function curve(control: Point[], nesting = 0) {
        if (control.slice(1, -1).every((p) => distanceToChord(p, control[0]!, control.at(-1)!) <= tolerance)) {
          points.push(control.at(-1)!)
          return
        }
        if (nesting >= 20) reject('requested subdivision tolerance could not be established')
        const left: Point[] = [control[0]!],
          right: Point[] = [control.at(-1)!]
        for (let row = control; row.length > 1;) {
          row = row.slice(1).map((p, i): Point => [(p[0] + row[i]![0]) / 2, (p[1] + row[i]![1]) / 2])
          left.push(row[0]!)
          right.unshift(row.at(-1)!)
        }
        curve(left, nesting + 1)
        curve(right, nesting + 1)
      }
      let commands: PathCommand[]
      try {
        commands = face.getGlyph(gid).path.commands
      } catch (error) {
        return reject('cannot read outline for glyph ' + gid + ': ' + String(error))
      }
      for (const command of commands) {
        switch (command.command) {
          case 'moveTo':
            if (points.length) reject('open outline for glyph ' + gid)
            points = [point(...command.args)]
            break
          case 'lineTo':
            points.push(point(...command.args))
            break
          case 'quadraticCurveTo': {
            const [a, b, c, d] = command.args
            if (!points.length) reject('quadratic segment without a contour origin')
            curve([points.at(-1)!, point(a, b), point(c, d)])
            break
          }
          case 'bezierCurveTo': {
            const [a, b, c, d, e, f] = command.args
            if (!points.length) reject('cubic segment without a contour origin')
            curve([points.at(-1)!, point(a, b), point(c, d), point(e, f)])
            break
          }
          case 'closePath': {
            const last = points.at(-1)
            if (points[0] && last?.[0] === points[0][0] && last[1] === points[0][1]) points.pop()
            let area = 0
            const origin = points[0]
            if (origin) {
              // Translation must not change the winding; local products also
              // avoid subtracting two nearly equal world-coordinate products.
              for (let i = 1; i + 1 < points.length; i++) {
                const p = points[i]!,
                  next = points[i + 1]!
                area += (p[0] - origin[0]) * (next[1] - origin[1]) - (next[0] - origin[0]) * (p[1] - origin[1])
              }
            }
            if (!Number.isFinite(area)) reject('glyph ' + gid + ': contour winding is not representable')
            if (points.length >= 3 && area !== 0)
              contours.push({ points, closed: true, orientation: area > 0 ? 1 : -1 })
            points = []
            break
          }
        }
      }
      if (points.length) reject('unterminated outline for glyph ' + gid)
      if (commands.length && !contours.length) reject('glyph ' + gid + ': no representable contour in design space')
      const result: GlyphOutline = { gid, fillRule: 'nonzero', units: 'design', contours }
      if (cache && key !== undefined) {
        const cost = contours.reduce((n, ring) => n + ring.points.length, 16)
        if (cost <= maxCachedOutlinePoints) {
          while (cache.cost + cost > maxCachedOutlinePoints) {
            const oldest = cache.outlines.keys().next().value!
            cache.cost -= cache.outlines.get(oldest)!.cost
            cache.outlines.delete(oldest)
          }
          cache.outlines.set(key, { value: copyOutline(result), cost })
          cache.cost += cost
        }
      }
      return result
    })
  )
}
