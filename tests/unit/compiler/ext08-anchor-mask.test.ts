import assert from 'node:assert/strict'
import { test } from 'node:test'
import { routeAnchors } from '../../../packages/engine/authoring/src/geometry/anchor-route.ts'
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
    /E_ANCHOR_PANEL/
  )
  assert.throws(
    () =>
      routeAnchors(
        { a: [0, 0, 10, 10], b: [5, 0, 10, 10] },
        { panel: 'a', edge: 'east', t: 0.5 },
        { panel: 'b', edge: 'west', t: 0.5 }
      ),
    /E_ANCHOR_ROUTE/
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
