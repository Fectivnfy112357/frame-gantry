import assert from 'node:assert/strict'
import { test } from 'node:test'
import { solvePortrait, type PortraitInput } from '../../../packages/engine/authoring/src/figure/portrait.ts'
import { compositeMaterials } from '../../../packages/engine/raster/src/material.ts'

const input: PortraitInput = {
  neck: [
    [28, 82],
    [46, 83],
    [52, 98],
    [23, 99]
  ],
  yaw: 0.38,
  colors: { skin: '#ffdfbf', hair: '#327a85', iris: '#286362', accent: '#bc647c' },
  accessories: true
}

test('UT-AUTHORING-PORTRAIT-01 neck translation moves the composited portrait without changing local geometry', () => {
  const first = solvePortrait(input)
  const moved = solvePortrait({ ...input, neck: input.neck.map(([x, y]) => [x + 19, y - 11]) })
  assert.equal(moved.x - first.x, 19)
  assert.equal(moved.y - first.y, -11)
  assert.deepEqual(compositeMaterials(first).data, compositeMaterials(moved).data)
})

test('UT-AUTHORING-PORTRAIT-02 changing pose and shape changes solved eye, brow and hair geometry', () => {
  const first = solvePortrait(input)
  const second = solvePortrait({
    ...input,
    yaw: -0.53,
    face: { width: 0.74, jaw: 0.63 },
    eyes: { openness: 0.076, browHeight: 0.062 },
    hair: { sweep: -0.4, fringe: 0.72, reach: 1.03 }
  })
  for (const id of ['skin', 'eye-1', 'eye-1-brow', 'fringe-1', 'temple-near']) {
    const before = first.layers.find((layer) => layer.id === id)
    const after = second.layers.find((layer) => layer.id === id)
    assert.ok(before && after)
    const world = (scene: typeof first, contour: typeof before.contour) =>
      contour.map(([x, y]) => [x + scene.x, y + scene.y])
    assert.notDeepEqual(world(first, before.contour), world(second, after.contour), id)
  }
  const rendered = compositeMaterials(second)
  assert.ok(rendered.data.some((value, i) => i % 4 === 3 && value === 255))
})
