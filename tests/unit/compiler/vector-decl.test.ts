import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { candidate } from '../../fixtures/vector-authoring/scene.ts'
import {
  renderDeclarationFrame,
  type Declaration,
  type FontTable
} from '../../fixtures/vector-authoring/declaration.ts'

const read = (name: string) =>
  JSON.parse(readFileSync(new URL('../../fixtures/vector-authoring/' + name, import.meta.url), 'utf8'))
const decl = read('decl-reference.json') as Declaration
const fontFile = read('fonts.json') as FontTable
const fonts: FontTable[] = [{ id: fontFile.id, glyphs: fontFile.glyphs }]
const clone = (): Declaration => JSON.parse(JSON.stringify(decl)) as Declaration

const firstSvg = (html: string) => html.slice(html.indexOf('<svg'), html.indexOf('</svg>') + 6)
const lastSvg = (html: string) => html.slice(html.lastIndexOf('<svg'), html.lastIndexOf('</svg>') + 6)

test('UT 声明式作者入口与实现者夹具逐字节同图，坏声明按具名错误拒绝', () => {
  // 正面：声明路径解析出的两组 SVG 与既有夹具完全一致（只有组级 clip id 前缀不同）。
  for (const delivery of ['initial', 'variant'] as const) {
    for (const frame of [0, 29, 100]) {
      // 版本化：默认臂已按合成尺寸原生光栅化，与实现者夹具逐字节同图的是**历史 design 臂**；
      // 该臂保留为对照，默认臂的形态由下面那条断言单独固定。
      const resolved = renderDeclarationFrame(decl, delivery, frame, fonts, 'design')
      const reference = candidate(delivery, frame)
      assert.equal(resolved.groups[0]?.svg, firstSvg(reference), delivery + '/' + frame + ' main group')
      const water = (resolved.groups[1]?.svg ?? '')
        .replaceAll('decl-clip-water', 'water-clip')
        .replaceAll('decl-g-water-', 'vp-g')
      assert.equal(water, lastSvg(reference), delivery + '/' + frame + ' lane group')
    }
  }

  // 盒相对渐变：作者写 [0,1] 分数，解析后落在盒的实际端点上（不许作者自己算 306）。
  const gradientFrame = renderDeclarationFrame(clone(), 'initial', 0, fonts)
  assert.match(gradientFrame.groups[0]?.svg ?? '', /x1="210" y1="20" x2="306" y2="20"/)
  assert.match(gradientFrame.groups[0]?.svg ?? '', /cx="258" cy="45" r="18"/)

  // 负面：每个坏输入都要有独立的具名错误，不能静默画错或退化成空图。
  const bad = (mutate: (d: Declaration) => void, code: string, label: string) => {
    const copy = clone()
    mutate(copy)
    assert.throws(() => renderDeclarationFrame(copy, 'initial', 0, fonts), new RegExp(code), label)
  }
  bad((d) => ((d as { version: string }).version = 'vector-decl-v2'), 'E_DECL_VERSION', 'version')
  bad(
    (d) => ((d.groups[1]!.atoms[0] as unknown as Record<string, unknown>).at = [18, 100]),
    'E_DECL_FIELD',
    'lane-field with an unknown at field is not silently ignored'
  )
  bad((d) => ((d.groups[0]!.atoms[0] as unknown as { kind: string }).kind = 'blob'), 'E_DECL_KIND', 'unknown kind')
  bad((d) => ((d.groups[0]!.atoms[0] as unknown as { size: number[] }).size = [0, 50]), 'E_DECL_BOX', 'zero panel size')
  bad(
    (d) => ((d.groups[0]!.atoms[3] as unknown as { gradient: { from: number[] } }).gradient.from = [210, 20]),
    'E_DECL_GRADIENT',
    'gradient endpoints in design pixels instead of fractions'
  )
  bad(
    (d) =>
      ((d.groups[0]!.atoms[3] as unknown as { gradient: { stops: unknown[] } }).gradient.stops = [
        { at: 0, color: '#2255aa' }
      ]),
    'E_DECL_STOPS',
    'single stop'
  )
  bad(
    (d) => ((d.groups[0]!.atoms[5] as unknown as { font: string }).font = 'no-such-font'),
    'E_DECL_FONT',
    'missing fixture font'
  )
  bad(
    (d) => ((d.groups[1]!.atoms[0] as unknown as { budget: number }).budget = 20),
    'E_VECTOR_BUDGET',
    'lane budget refusal'
  )
  bad(
    (d) => ((d.groups[1]!.atoms[0] as unknown as { bounds?: number[] }).bounds = [18, 100, 280, 40]),
    'E_DECL_LANES',
    'lane bounds disagree with the group clip'
  )
  assert.throws(
    () =>
      renderDeclarationFrame(
        { ...clone(), groups: [{ id: 'water', atoms: decl.groups[1]!.atoms }] },
        'initial',
        0,
        fonts
      ),
    /E_DECL_LANES/,
    'lane-field without group clip'
  )
  assert.throws(() => renderDeclarationFrame(clone(), 'nope', 0, fonts), /E_DECL_DELIVERY/, 'unknown delivery')
})
