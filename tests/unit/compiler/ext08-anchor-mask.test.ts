import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anchorRoute, routeAnchors } from '../../../packages/engine/authoring/src/geometry/anchor-route.ts'
import { DOM_ATOM_PAGE_INLINE } from '../../../packages/engine/compiler/src/dom-atom.ts'
import { inspectMaterials } from '../../../packages/engine/raster/src/material.ts'
import type { MaterialScene } from '../../../packages/engine/raster/src/material.ts'
import { pathAtom, renderVectorAtoms } from '../../../packages/engine/compiler/src/adapters/vector-atom.ts'

const square = [
  [0, 0],
  [8, 0],
  [8, 8],
  [0, 8]
] as const

test('UT-EXT-08-01 命名容器边比例锚定随容器位置变化', () => {
  const panels = { left: [20, 10, 40, 30], right: [100, 40, 20, 50] } as const
  const route = routeAnchors(panels, { panel: 'left', edge: 'east', t: 0.25 }, { panel: 'right', edge: 'west', t: 0.5 })
  assert.deepEqual(route[0], [60, 17.5])
  assert.deepEqual(route.at(-1), [100, 65])
  assert.notDeepEqual(route[0], [0, 0])
  assert.notDeepEqual(
    routeAnchors(
      { ...panels, right: [120, 40, 20, 50] },
      { panel: 'left', edge: 'east', t: 0.25 },
      { panel: 'right', edge: 'west', t: 0.5 }
    ).at(-1),
    route.at(-1)
  )
})

test('UT-EXT-08-02 锚点声明缺容器或端口朝向错误时显式拒绝', () => {
  assert.throws(
    () => routeAnchors({}, { panel: 'missing', edge: 'east', t: 0.5 }, { panel: 'also-missing', edge: 'west', t: 0.5 }),
    /E_AUTHORING_ANCHOR_PANEL/
  )
  assert.throws(
    () =>
      routeAnchors(
        { a: [0, 0, 10, 10], b: [5, 0, 10, 10] },
        { panel: 'a', edge: 'east', t: 0.5 },
        { panel: 'b', edge: 'west', t: 0.5 }
      ),
    /E_AUTHORING_ANCHOR_ROUTE/
  )
})

test('UT-EXT-08-03 遮罩按合成父层裁切且只追踪目标层贡献', () => {
  const scene: MaterialScene = {
    width: 8,
    height: 8,
    subsamples: 1 as const,
    layers: [
      {
        id: 'container',
        contour: [
          [2, 2],
          [6, 2],
          [6, 6],
          [2, 6]
        ],
        colors: ['#ffffff']
      },
      { id: 'unrelated', contour: square, colors: ['#0000ff'] },
      { id: 'target', contour: square, clipTo: 'container', colors: ['#ff0000'] }
    ]
  }
  const result = inspectMaterials(scene, 'target')
  assert.equal(result.contribution[0], 0)
  assert.equal(result.contribution[1 * 8 + 1], 0)
  assert.ok(result.contribution[2 * 8 + 2]! > 0)
  assert.equal(result.contribution[2 * 8 + 6], 0)
  assert.throws(() => inspectMaterials(scene, 'not-a-layer'), /unknown layer/)
})

test('UT-EXT-08-04 受控矢量原子能输出带裁剪路径的既有矢量表面', () => {
  const shape = pathAtom({ contours: [square], closed: true, fill: '#ffffff' })
  const svg = renderVectorAtoms(8, 8, [shape], [2, 2, 4, 4])
  assert.match(svg, /<clipPath/)
  assert.match(svg, /<path d=/)
  assert.throws(() => renderVectorAtoms(8, 8, [shape], [2, 2, 0, 4]), /E_VECTOR_RECT/)
})

test('UT-EXT-08-05 遮罩轮廓无效拒绝，不以默认全画幅掩盖错误', () => {
  assert.throws(
    () =>
      inspectMaterials(
        {
          width: 8,
          height: 8,
          layers: [
            {
              id: 'target',
              contour: [
                [0, 0],
                [1, 1]
              ],
              colors: ['#ffffff']
            }
          ]
        },
        'target'
      ),
    /material polygon needs at least three/
  )
})

// UT-EXT-08-06：DOM 原子的 abs 对 SVG 元素同样生效。
// 根因：SVG 元素原先不吃 abs（make() 只对 HTML 元素设绝对定位），
// 于是 SVG 层留在流式里——CSS 绘制顺序里流式内容先于绝对定位层，
// 同级的背景层就把整层 SVG 盖住：DOM 侧声明了路由却画不出来（静默无画面）。
test('UT-EXT-08-06 SVG 层的 abs:true 真的绝对定位，否则会被同级绝对定位层盖住', () => {
  const created: Array<{ tag: string; style: Record<string, string> }> = []
  const fake = {
    createElement: (tag: string) => {
      const e = { tag, style: {} as Record<string, string>, setAttribute() {}, appendChild() {}, textContent: '' }
      created.push(e)
      return e
    },
    createElementNS: (_ns: string, tag: string) => {
      const e = { tag, style: {} as Record<string, string>, setAttribute() {}, appendChild() {}, textContent: '' }
      created.push(e)
      return e
    }
  }
  const make = new Function('document', 'return ' + DOM_ATOM_PAGE_INLINE) as (doc: unknown) => any
  const dom = make(fake)({ appendChild() {} }, {})
  dom.tree({
    children: [
      { id: 'bg', style: { inset: true, background: 'color.surface' } },
      {
        id: 'layer',
        tag: 'svg',
        abs: true,
        style: { x: 0, y: 0, w: 320, h: 180 },
        attrs: { viewBox: '0 0 320 180' },
        children: [{ id: 'route', tag: 'path', attrs: { d: 'M 0 0' } }]
      }
    ]
  })
  const svg = created.find((e) => e.tag === 'svg')
  assert.ok(svg, 'the svg layer must be created')
  assert.equal(svg.style.position, 'absolute', 'abs: true must position the SVG layer absolutely')
  const bg = created.find((e) => e.tag === 'div')
  assert.ok(bg, 'the bg layer must be created')
  assert.equal(bg.style.position, 'absolute', 'the bg layer stays absolutely positioned')
})

// UT-EXT-08-07：anchor.route 成员的生产入口语义。
// 正例：容器 rect 变了，折线跟着变（多容器锚定，不退化成固定位置）。
// 反例：容器重名、容器缺失、端口朝向错误——都显式拒绝，不静默给一条「差不多」的折线。
test('UT-EXT-08-07 anchor.route：容器变化即折线变化；重名/缺容器/朝向错误显式拒绝', () => {
  const panels = [
    { name: 'left', x: 20, y: 20, w: 80, h: 50 },
    { name: 'right', x: 200, y: 90, w: 80, h: 50 }
  ]
  const from = { panel: 'left', edge: 'east', t: 0.5 } as const
  const to = { panel: 'right', edge: 'west', t: 0.5 } as const
  const wide = anchorRoute({ panels, from, to })
  assert.deepEqual(wide.points, [
    [100, 45],
    [150, 45],
    [150, 115],
    [200, 115]
  ])
  const moved = anchorRoute({
    panels: [panels[0]!, { ...panels[1]!, x: 140 }],
    from,
    to
  })
  assert.notDeepEqual(moved.points, wide.points, 'the route must follow the declared containers')
  assert.equal((moved.points.at(-1) as readonly number[])[0], 140)

  assert.throws(
    () => anchorRoute({ panels: [panels[0]!, { ...panels[1]!, name: 'left' }], from, to }),
    /E_AUTHORING_ANCHOR_PANEL/
  )
  assert.throws(() => anchorRoute({ panels: [panels[0]!], from, to }), /E_AUTHORING_ANCHOR_ROUTE/)
  assert.throws(
    () => anchorRoute({ panels, from: { panel: 'left', edge: 'west', t: 0.5 }, to }),
    /E_AUTHORING_ANCHOR_ROUTE/
  )
})
