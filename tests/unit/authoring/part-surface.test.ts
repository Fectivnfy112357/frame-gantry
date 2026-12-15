import assert from 'node:assert/strict'
import test from 'node:test'
import { solvePartSurface } from '../../../packages/engine/authoring/src/geometry/part-surface.ts'
import { compositeMaterials, compositeTiled, inspectMaterials } from '../../../packages/engine/raster/src/material.ts'

const viewport = { width: 100, height: 100, seed: 71 }
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b)

test('carrier and attached families follow the same curved projection and inverse without rotating the light', () => {
  const slots = {
    support: 'ellipse',
    supportRadius: 0.3,
    surfaceCrown: 0.48,
    surfaceGroups: [
      { id: 'inside', count: 1, startAngle: 85, radius: 0.12, lift: 0.015, finish: 'relief' },
      { id: 'outside', count: 1, startAngle: -90, radius: 0.37, lift: 0, finish: 'relief' }
    ]
  }
  const poses = [0, 35, -35].map((t) => solvePartSurface({ ...slots, surfaceTilt: t }, viewport))
  for (const [idx, result] of poses.entries()) {
    const angle = ([0, 35, -35][idx]! * Math.PI) / 180
    const expected = [
      [0, 7.2],
      [12 * Math.sin((85 * Math.PI) / 180), (0.48 * (30 - 144 / 30)) / 2 + 1.5],
      [-37, 0.48 * (30 - 37)]
    ]
    assert.deepEqual(
      result.map(({ id }) => id),
      ['support', 'inside/part-0', 'outside/part-0']
    )
    for (const [j, part] of result.entries()) {
      const [y, z] = expected[j]!
      close(part.root.x, j === 1 ? 50 + 12 * Math.cos((85 * Math.PI) / 180) : 50)
      close(part.root.y, 50 + y! * Math.cos(angle) - z! * Math.sin(angle))
      const sample = part.projection(part.root.x, part.root.y)
      close(sample.point[1], 50 + y!)
      close(sample.depth, y! * Math.sin(angle) + z! * Math.cos(angle))
      if (j) assert.deepEqual(part.relief?.light, [-115, 40])
      for (const p of part.contours[0]!.points) {
        const sample = part.projection(...p)
        assert.ok(sample.point.every(Number.isFinite))
      }
    }
  }
  assert.notDeepEqual(poses[1]![0]!.contours[0]!.points, poses[0]![0]!.contours[0]!.points)
  assert.notDeepEqual(poses[1]![1]!.angle, poses[0]![1]!.angle)
})

test('at one screen sample the nearer colored fragment changes with inclination, regardless of declaration order', () => {
  const sameShape = {
    count: 1,
    radius: 0.24,
    startAngle: -90,
    orientation: 'fixed',
    partTurn: 180,
    length: 0.45,
    width: 0.2,
    band: 0,
    profile: [0.72, 0.72]
  }
  const groups = [
    { id: 'red', lift: 0.0664, rise: 0.14, ...sameShape },
    { id: 'blue', lift: 0.1336, rise: -0.14, ...sameShape }
  ]
  const scene = (tilt: number, reversed: boolean) => ({
    width: 100,
    height: 100,
    subsamples: 1 as const,
    layers: solvePartSurface(
      { surfaceGroups: reversed ? [...groups].reverse() : groups, surfaceTilt: tilt },
      viewport
    ).map((p) => ({
      id: p.id,
      contour: p.contours[0]!.points,
      colors: [p.id.startsWith('red') ? '#ff0000' : '#0000ff'],
      projection: p.projection
    }))
  })
  const pixel = 50 * 100 + 50
  for (const [tilt, winner] of [
    [30, 'red'],
    [-30, 'blue']
  ] as const) {
    const result = scene(tilt, false)
    // Verify both parts would paint this pixel when isolated, then test actual visible contribution.
    for (const layer of result.layers)
      assert.equal(inspectMaterials({ ...result, layers: [layer] }, layer.id).contribution[pixel], 1)
    assert.equal(inspectMaterials(result, winner + '/part-0').contribution[pixel], 1)
    const loser = winner === 'red' ? 'blue' : 'red'
    assert.equal(inspectMaterials(result, loser + '/part-0').contribution[pixel], 0)
    assert.deepEqual(compositeMaterials(result), compositeTiled(result, true).image)
    assert.deepEqual(compositeMaterials(result), compositeMaterials(scene(tilt, true)))
    assert.deepEqual(
      compositeMaterials(result),
      compositeMaterials({ ...result, layers: [...result.layers].reverse() })
    )
  }
})

test('surface parts reject unknown geometry, unsupported overrides and overfull layouts including disabled groups', () => {
  for (const [slots, path] of [
    [{ surfaceGroups: [{ id: 'a', contour: [] }] }, 'surfaceGroups/0/contour'],
    [{ surfaceGroups: [{ id: 'a' }, { id: 'a' }] }, 'surfaceGroups/1/id'],
    [{ surfaceGroups: [{ id: 'a', count: 1.5 }] }, 'surfaceGroups/0/count'],
    [{ surfaceGroups: [{ id: 'a', rise: 0.15 }] }, 'surfaceGroups/0/rise'],
    [{ surfaceGroups: [{ id: 'a', visible: 1 }] }, 'surfaceGroups/0/visible'],
    [{ surfaceGroups: [{ id: 'a' }], layoutAspect: 0.7 }, 'layoutAspect'],
    [{ surfaceGroups: ['a', 'b', 'c', 'd'].map((id) => ({ id, visible: false, count: 384 })) }, 'surfaceGroups']
  ] as const)
    assert.throws(() => solvePartSurface(slots, viewport), { code: 'E_AUTHORING_PART_PATTERN', path: '/slots/' + path })
  const base = {
    support: 'ellipse',
    surfaceTilt: 40,
    surfaceGroups: [
      { id: 'x', variation: 0.4 },
      { id: 'y', variation: 0.2 }
    ]
  }
  const full = solvePartSurface(base, viewport)
  const isolated = solvePartSurface(
    { ...base, surfaceGroups: [{ ...base.surfaceGroups[0], visible: false }, base.surfaceGroups[1]] },
    viewport
  )
  assert.deepEqual(
    full.filter((part) => !part.id.startsWith('x/')).map(({ projection: _, ...part }) => part),
    isolated.map(({ projection: _, ...part }) => part)
  )
})
