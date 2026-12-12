import { readFileSync } from 'node:fs'
import { brotliDecompressSync, inflateSync } from 'node:zlib'

/**
 * 字体文件的事实读取（QP3-05 的**可证明**部分）。
 *
 * 为什么要读文件而不是问浏览器：`FontFaceSet.check` 只回答「这个字体是否可用」，
 * 不回答「这几个字符有没有字形」；CHAR 缺字时浏览器会静默用别的字体画，宽度也随之变。
 * 要证明覆盖与宽度，只能读字体自己的 cmap / hmtx。
 *
 * 支持范围（不编造）：
 *  - **TrueType / OpenType（sfnt，含 CFF 轮廓）**：cmap（format 4 与 12）、head.unitsPerEm、
 *    hhea/hmtx 的 advance 全支持；
 *  - **WOFF**：表目录里的表按 zlib 解压后再读，与 sfnt 同一套解析；
 *  - WOFF2 变换版 hmtx 直接读取连续 advanceWidth 数组。侧承与轮廓由浏览器解码。
 *
 * 不做的：glyf 变换重建、CFF charstring 解析、亚像素 hinting、kerning/shaping。
 * 这些都不影响「某字符有没有字形」与「advance 之和」，但会影响逐字符视觉宽度，
 * 所以本模块**只声称**覆盖与 advance 宽度，不声称渲染宽度逐像素一致。
 */
export type FontFormat = 'truetype' | 'woff' | 'woff2'

export interface FontFacts {
  format: FontFormat
  unitsPerEm: number
  /** 已映射字符的码点区间（闭区间、已合并、升序） */
  ranges: Array<[number, number]>
  /** 码点 → advance（字体单位）；`null` = 未提供 advance 数据 */
  advances: Record<number, number> | null
}

export class FontFileError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(code + ': ' + message)
    this.name = 'FontFileError'
    this.code = code
  }
}

type Tables = Map<string, Buffer>

const WOFF2_KNOWN = [
  'cmap',
  'head',
  'hhea',
  'hmtx',
  'maxp',
  'name',
  'OS/2',
  'post',
  'cvt ',
  'fpgm',
  'glyf',
  'loca',
  'prep',
  'CFF ',
  'VORG',
  'EBDT',
  'EBLC',
  'gasp',
  'hdmx',
  'kern',
  'LTSH',
  'PCLT',
  'VDMX',
  'vhea',
  'vmtx',
  'BASE',
  'GDEF',
  'GPOS',
  'GSUB',
  'EBSC',
  'JSTF',
  'MATH',
  'CBDT',
  'CBLC',
  'COLR',
  'CPAL',
  'SVG ',
  'sbix',
  'acnt',
  'avar',
  'bdat',
  'bloc',
  'bsln',
  'cvar',
  'fdsc',
  'feat',
  'fmtx',
  'fvar',
  'gvar',
  'hsty',
  'just',
  'lcar',
  'mort',
  'morx',
  'opbd',
  'prop',
  'trak',
  'Zapf',
  'Silf',
  'Glat',
  'Gloc',
  'Feat',
  'Sill'
]

function u16(b: Buffer, o: number): number {
  return b.readUInt16BE(o)
}
function u32(b: Buffer, o: number): number {
  return b.readUInt32BE(o)
}

function sfntTables(b: Buffer, base: number, count: number): Tables {
  const out: Tables = new Map()
  for (let i = 0; i < count; i++) {
    const rec = base + i * 16
    const tag = b.toString('ascii', rec, rec + 4)
    const off = u32(b, rec + 8)
    const len = u32(b, rec + 12)
    out.set(tag, b.subarray(off, off + len))
  }
  return out
}

function woffTables(b: Buffer): Tables {
  const numTables = u16(b, 12)
  const out: Tables = new Map()
  for (let i = 0; i < numTables; i++) {
    const rec = 44 + i * 20
    const tag = b.toString('ascii', rec, rec + 4)
    const off = u32(b, rec + 4)
    const compLength = u32(b, rec + 8)
    const origLength = u32(b, rec + 12)
    const raw = b.subarray(off, off + compLength)
    out.set(tag, compLength === origLength ? raw : inflateSync(raw))
  }
  return out
}

function readBase128(b: Buffer, at: { pos: number }): number {
  let value = 0
  for (let i = 0; i < 5; i++) {
    const byte = b[at.pos++] as number
    value = value * 128 + (byte & 0x7f)
    if ((byte & 0x80) === 0) return value
  }
  throw new FontFileError('E_FONT_WOFF2_DIR', 'UIntBase128 longer than 5 bytes')
}

function woff2Tables(b: Buffer): { tables: Tables; transformedHmtx: boolean } {
  const numTables = u16(b, 12)
  const totalCompressedSize = u32(b, 20)
  const at = { pos: 48 }
  const entries: Array<{ tag: string; origLength: number; transform: number; transformLength?: number }> = []
  for (let i = 0; i < numTables; i++) {
    const flags = b[at.pos++] as number
    const index = flags & 0x3f
    const transform = (flags >> 6) & 0x03
    const tag = index === 63 ? b.toString('ascii', at.pos, (at.pos += 4)) : (WOFF2_KNOWN[index] as string)
    const origLength = readBase128(b, at)
    const outline = tag === 'glyf' || tag === 'loca'
    if (outline ? transform !== 0 && transform !== 3 : transform !== 0 && !(tag === 'hmtx' && transform === 1))
      throw new FontFileError('E_FONT_TABLE', 'unsupported WOFF2 transform: ' + tag)
    const transformed = outline ? transform === 0 : transform !== 0
    const transformLength = transformed ? readBase128(b, at) : undefined
    entries.push({ tag, origLength, transform, ...(transformLength !== undefined ? { transformLength } : {}) })
  }
  // 压缩字体数据紧跟在表目录之后（`at.pos`），长度由 totalCompressedSize 给出；
  // 文件尾部可能还有 metadata / private 块，所以不能按「文件长度 − 压缩长度」反推起点。
  const raw = brotliDecompressSync(b.subarray(at.pos, at.pos + totalCompressedSize))
  const tables: Tables = new Map()
  let off = 0
  let transformedHmtx = false
  for (const e of entries) {
    const len = e.transformLength ?? e.origLength
    const data = raw.subarray(off, off + len)
    if (data.length !== len) throw new FontFileError('E_FONT_TABLE', 'truncated ' + e.tag)
    off += len
    if (e.tag === 'glyf' || e.tag === 'loca') continue
    if (e.tag === 'hmtx' && e.transform !== 0) {
      transformedHmtx = true
    }
    tables.set(e.tag, data)
  }
  return { tables, transformedHmtx }
}

function cmapRanges(advances: Record<number, number>): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const key of Object.keys(advances)) {
    const c = Number(key)
    const last = ranges.at(-1)
    if (last && c === last[1] + 1) last[1] = c
    else ranges.push([c, c])
  }
  if (!ranges.length) throw new FontFileError('E_FONT_CMAP', 'no mapped Unicode glyphs')
  return ranges
}

function advancesOf(
  tables: Tables,
  cmap: Buffer,
  transformed: boolean
): { advances: Record<number, number>; units: number } {
  const head = tables.get('head')
  const hhea = tables.get('hhea')
  const hmtx = tables.get('hmtx')
  if (!head || !hhea || !hmtx) throw new FontFileError('E_FONT_TABLE', 'head/hhea/hmtx missing')
  const units = u16(head, 18)
  const numHMetrics = u16(hhea, 34)
  const maxp = tables.get('maxp')
  if (!maxp) throw new FontFileError('E_FONT_TABLE', 'missing maxp')
  const glyphs = u16(maxp, 4)
  if (!numHMetrics || numHMetrics > glyphs) throw new FontFileError('E_FONT_TABLE', 'invalid metric count')
  if (transformed) {
    // WOFF2 §5.4 两组侧承可以分别省略，宽度数组始终紧接 Flags。
    const flags = hmtx[0] ?? 0
    const expected = 1 + 2 * (numHMetrics + (flags & 1 ? 0 : numHMetrics) + (flags & 2 ? 0 : glyphs - numHMetrics))
    if (flags < 1 || flags > 3 || hmtx.length !== expected)
      throw new FontFileError('E_FONT_TABLE', 'invalid transformed hmtx')
  }
  const advance = (gid: number) => {
    const i = Math.min(gid, numHMetrics - 1)
    return u16(hmtx, transformed ? 1 + i * 2 : i * 4)
  }
  // 码点 → 字形号（与 coverage 同一张 cmap：format 12 的 startGlyphID、format 4 的 idDelta 链）
  const advances: Record<number, number> = {}
  const numTables = u16(cmap, 2)
  for (let i = 0; i < numTables; i++) {
    const rec = 4 + i * 8
    const platform = u16(cmap, rec)
    const encoding = u16(cmap, rec + 2)
    const sub = cmap.subarray(u32(cmap, rec + 4))
    const format = u16(sub, 0)
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10))
    if (!unicode) continue
    if (format === 12) {
      const groups = u32(sub, 12)
      for (let g = 0; g < groups; g++) {
        const r = 16 + g * 12
        const start = u32(sub, r)
        const end = u32(sub, r + 4)
        const startGlyph = u32(sub, r + 8)
        if (end > 0x10ffff || end < start || startGlyph + end - start >= glyphs)
          throw new FontFileError('E_FONT_CMAP', 'invalid glyph group')
        for (let c = start; c <= end; c++) {
          const gid = startGlyph + (c - start)
          if (gid) advances[c] = advance(gid)
        }
      }
    } else if (format === 4) {
      // format 4 的映射可能有空洞，不能把整个分段当作已覆盖。
      const segCount = u16(sub, 6) / 2
      const endAt = 14
      const startAt = endAt + segCount * 2 + 2
      const deltaAt = startAt + segCount * 2
      const rangeAt = deltaAt + segCount * 2
      for (let s = 0; s < segCount; s++) {
        const end = u16(sub, endAt + s * 2)
        const start = u16(sub, startAt + s * 2)
        const delta = u16(sub, deltaAt + s * 2)
        const rangeOffset = u16(sub, rangeAt + s * 2)
        for (let c = start; c <= end && c !== 0xffff; c++) {
          if (advances[c] !== undefined) continue
          let gid = 0
          if (rangeOffset === 0) gid = (c + delta) & 0xffff
          else {
            const at = rangeAt + s * 2 + rangeOffset + (c - start) * 2
            if (at + 1 < sub.length) {
              const raw = u16(sub, at)
              gid = raw === 0 ? 0 : (raw + delta) & 0xffff
            }
          }
          if (gid === 0) continue
          if (gid < glyphs) advances[c] = advance(gid)
        }
      }
    }
  }
  return { advances, units }
}

/** 读一份字体文件的事实。格式不认识就具名拒绝，不做「猜一个近似」。 */
export function readFontFacts(file: string | URL): FontFacts {
  const b = readFileSync(file)
  let tables: Tables
  let format: FontFormat
  let transformed = false
  if (b.length >= 4 && b.toString('ascii', 0, 4) === 'wOF2') {
    format = 'woff2'
    const parsed = woff2Tables(b)
    tables = parsed.tables
    transformed = parsed.transformedHmtx
  } else if (b.length >= 4 && b.toString('ascii', 0, 4) === 'wOFF') {
    format = 'woff'
    tables = woffTables(b)
  } else if (b.length >= 4 && (b.readUInt32BE(0) === 0x00010000 || b.toString('ascii', 0, 4) === 'OTTO')) {
    format = 'truetype'
    tables = sfntTables(b, 12, u16(b, 4))
  } else {
    throw new FontFileError('E_FONT_FORMAT_UNSUPPORTED', 'not a TrueType/OpenType/WOFF/WOFF2 font: ' + String(file))
  }
  const cmap = tables.get('cmap')
  if (!cmap) throw new FontFileError('E_FONT_CMAP', 'no cmap table: ' + String(file))
  const { advances, units } = advancesOf(tables, cmap, transformed)
  const ranges = cmapRanges(advances)
  return { format, unitsPerEm: units, ranges, advances }
}

/** 文本的 advance 宽度（字体单位之和 → 像素）。缺字形即返回缺失的码点，不按 0 宽度糊过去。 */
export function advanceWidth(facts: FontFacts, text: string, sizePx: number): { width: number; missing: number[] } {
  if (!facts.advances) throw new FontFileError('E_FONT_ADVANCES_UNAVAILABLE', 'this format carries no readable hmtx')
  if (!(facts.unitsPerEm > 0)) throw new FontFileError('E_FONT_UNITS', 'unitsPerEm is not readable')
  const missing: number[] = []
  let units = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    const adv = facts.advances[cp]
    if (adv === undefined) {
      missing.push(cp)
      continue
    }
    units += adv
  }
  return { width: (units * sizePx) / facts.unitsPerEm, missing }
}

/** 覆盖判定：某码点在该字体里有没有字形（按 cmap 区间，不看浏览器加载状态）。 */
export function coversCodepoint(facts: FontFacts, cp: number): boolean {
  let lo = 0
  let hi = facts.ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const [a, b] = facts.ranges[mid] as [number, number]
    if (cp < a) hi = mid - 1
    else if (cp > b) lo = mid + 1
    else return true
  }
  return false
}
