import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { test } from 'node:test'
import { advanceWidth, coversCodepoint, readFontFacts } from '../../../packages/engine/compiler/src/font-file.ts'

const WOFF2 = new URL('../../../components/themes/font-present/assets/inter-present.woff2', import.meta.url)

test('UT-FONT-FACTS-01 真实 woff2：覆盖与单位可读，未覆盖码点如实判否', () => {
  const facts = readFontFacts(WOFF2)
  assert.equal(facts.format, 'woff2', 'fixture is a woff2 file')
  assert.ok(facts.unitsPerEm > 0, 'unitsPerEm must be readable, got ' + facts.unitsPerEm)
  assert.ok(facts.ranges.length > 0, 'cmap must yield at least one mapped range')
  for (const ch of 'ABCabc0123') {
    assert.equal(coversCodepoint(facts, ch.codePointAt(0) as number), true, 'covered: ' + ch)
  }
  // 未映射码点必须判否（用私用区，任何常规字体都不会声明）
  assert.equal(coversCodepoint(facts, 0xf8ff), false, 'private-use area must not be claimed as covered')
})

test('UT-FONT-FACTS-02 非字体字节具名拒绝，不做近似解析', () => {
  assert.throws(() => readFontFacts(new URL('../../../package.json', import.meta.url)), /E_FONT_FORMAT_UNSUPPORTED/)
  // advance 在所有分支上都由同一接口给出：要么是表，要么明确 null（woff2 变换 hmtx），不返回 undefined
  const facts = readFontFacts(WOFF2)
  assert.ok(facts.advances === null || typeof facts.advances === 'object')
  if (facts.advances) {
    const w = advanceWidth(facts, 'AB', 16)
    assert.ok(w.width > 0 && w.missing.length === 0, 'two covered glyphs must have positive advance')
  }
})

test('UT-FONT-FACTS-04 Inter 表重排构造 hmtx 变换样本，advance 必须与原表一致', () => {
  // 只验证度量读取，构造数据不作为浏览器可加载的真实字体证据。
  const input = readFileSync(WOFF2)
  let pos = 48,
    offset = 0,
    entry = 0,
    metricOffset = 0
  function size() {
    let n = 0,
      b: number
    do {
      b = input[pos++]!
      n = n * 128 + (b & 127)
    } while (b & 128)
    return n
  }
  for (let i = 0; i < input.readUInt16BE(12); i++) {
    const flag = input[pos++]!,
      tag = flag & 63
    if (tag === 63) pos += 4
    if (tag === 3) {
      entry = pos - 1
      metricOffset = offset
    }
    const length = size()
    offset += tag === 10 || tag === 11 ? size() : length
  }
  const raw = brotliDecompressSync(input.subarray(pos, pos + input.readUInt32BE(20)))
  const count = raw.readUInt16BE(metricOffset - 2)
  assert.equal(count, 207)
  const stream = Buffer.alloc(1 + count * 2)
  stream[0] = 3
  for (let i = 0; i < count; i++) stream.writeUInt16BE(raw.readUInt16BE(metricOffset + i * 4), 1 + i * 2)
  const data = brotliCompressSync(
    Buffer.concat([raw.subarray(0, metricOffset), stream, raw.subarray(metricOffset + 4 * count)])
  )
  input[entry] = 67
  const out = Buffer.concat([
    input.subarray(0, entry + 3),
    Buffer.from([0x83, 0x1f]),
    input.subarray(entry + 3, pos),
    data
  ])
  out.writeUInt32BE(out.length, 8)
  out.writeUInt32BE(data.length, 20)
  mkdirSync('out', { recursive: true })
  const file = mkdtempSync('out/font-transform-') + '/metrics.woff2'
  writeFileSync(file, out)
  assert.deepEqual(readFontFacts(file), readFontFacts(WOFF2))
})

test('UT-FONT-FACTS-03 覆盖判定与区间表一致（逐码点对照区间扫）', () => {
  const facts = readFontFacts(WOFF2)
  const inRanges = (cp: number): boolean => facts.ranges.some(([a, b]) => cp >= a && cp <= b)
  for (const cp of [0x41, 0x7a, 0x30, 0x2e, 0x2014, 0x4e2d, 0x1f600]) {
    assert.equal(coversCodepoint(facts, cp), inRanges(cp), 'U+' + cp.toString(16))
  }
})
