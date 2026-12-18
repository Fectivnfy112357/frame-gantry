import assert from 'node:assert/strict'
import test from 'node:test'
import { anchorRoute, type AnchorRouteInput } from '../../../packages/engine/authoring/src/geometry/anchor-route.ts'

const panels = [
  { name: 'left', x: -20, y: -3, w: 10, h: 10 },
  { name: 'right', x: 10, y: -3, w: 10, h: 10 },
  { name: 'top', x: -2, y: -20, w: 10, h: 10 },
  { name: 'bottom', x: -2, y: 10, w: 10, h: 10 }
]

test('reversing a relation leaves crossing lines separate and does not synthesize a station', () => {
  const eastWest: AnchorRouteInput = {
    panels,
    from: { panel: 'left', edge: 'east', t: 0.5 },
    to: { panel: 'right', edge: 'west', t: 0.5 }
  }
  const northSouth: AnchorRouteInput = {
    panels,
    from: { panel: 'top', edge: 'south', t: 0.5 },
    to: { panel: 'bottom', edge: 'north', t: 0.5 }
  }
  for (const input of [eastWest, northSouth]) {
    const { points } = anchorRoute(input)
    const reversed = anchorRoute({ ...input, panels: [...panels].reverse(), from: input.to, to: input.from })
    assert.deepEqual(reversed.points, [...points].reverse())
    assert.equal(points.length, 3)
    // The true crossing at (3, 2) is interior to both routes, never an added waypoint.
    assert.ok(!points.some(([x, y]) => x === 3 && y === 2))
  }
  assert.deepEqual(anchorRoute(eastWest).points, [
    [-10, 2],
    [0, 2],
    [10, 2]
  ])
  assert.deepEqual(anchorRoute(northSouth).points, [
    [3, -10],
    [3, 0],
    [3, 10]
  ])
  assert.throws(() => anchorRoute({ ...eastWest, to: { panel: 'intersection', edge: 'west', t: 0.5 } }), /missing/)
})

test('literal authored station names are indexed, never interpreted as object properties', () => {
  const input: AnchorRouteInput = {
    panels: [
      { ...panels[0]!, name: '__proto__' },
      { ...panels[1]!, name: 'constructor' }
    ],
    from: { panel: '__proto__', edge: 'east', t: 0.5 },
    to: { panel: 'constructor', edge: 'west', t: 0.5 }
  }
  assert.deepEqual(anchorRoute(input).points, [
    [-10, 2],
    [0, 2],
    [10, 2]
  ])
  assert.throws(() => anchorRoute({ ...input, panels: [...input.panels, input.panels[0]!] }), /duplicate panel/)
})
