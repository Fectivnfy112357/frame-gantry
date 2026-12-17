import test from 'node:test'
import assert from 'node:assert/strict'
import { fitParts } from '../../../packages/engine/authoring/src/geometry/part-framing.ts'
import { projectedOutlineCache } from '../../../packages/engine/authoring/src/geometry/projected-outline.ts'
import type { SurfacePart } from '../../../packages/engine/authoring/src/geometry/part-surface.ts'

test('fit only remaps changed contours unless their shared placement changes', () => {
  const remapped: string[] = []
  const reuse = projectedOutlineCache()
  const draw = (width: number, edge: number, paint: SurfacePart['material']) => {
    const inset: [number, number][] = [
      [10, 10],
      [edge, 20],
      [10, 30]
    ]
    const outline: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100]
    ]
    const parts: SurfacePart[] = [
      {
        id: 'shell',
        root: { x: 0, y: 0 },
        angle: 0,
        material: paint,
        projection: (x, y) => ({ point: [x, y], depth: 0, normal: [0, 0, 1], inverseY: [0, 1] }),
        contours: [{ id: 'frame', role: 'base', points: outline }]
      },
      {
        id: 'inner',
        root: { x: 10, y: 10 },
        angle: 0,
        material: 'neutral',
        projection: (x, y) => ({ point: [x, y], depth: 0, normal: [0, 0, 1], inverseY: [0, 1] }),
        clips: [outline],
        contours: [{ id: 'insert', role: 'base', points: inset }]
      }
    ]
    return fitParts(parts, width, 110, 0.1, 'right', (identity, placement, vertices, compute) =>
      reuse(identity, placement, vertices, () => {
        remapped.push(String(identity[0]))
        return compute()
      })
    ) as SurfacePart[]
  }
  const first = draw(110, 35, 'primary')
  assert.deepEqual(remapped.splice(0), ['shell', 'inner'])
  const painted = draw(110, 35, 'warning')
  assert.deepEqual(remapped.splice(0), [])
  assert.equal(painted[0]!.material, 'warning')
  assert.deepEqual(painted[0]!.contours[0]!.points, first[0]!.contours[0]!.points)
  assert.equal(painted[1]!.clips![0], painted[0]!.contours[0]!.points)
  painted[0]!.contours[0]!.points[0]![0] = -1
  const edited = draw(110, 37, 'warning')
  assert.deepEqual(remapped.splice(0), ['inner'])
  assert.deepEqual(edited[0]!.contours[0]!.points, first[0]!.contours[0]!.points)
  assert.notDeepEqual(edited[1]!.contours[0]!.points, first[1]!.contours[0]!.points)
  const wider = draw(130, 37, 'warning')
  assert.deepEqual(remapped, ['shell', 'inner'])
  assert.notDeepEqual(wider[0]!.contours[0]!.points, first[0]!.contours[0]!.points)
})
