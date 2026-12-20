import assert from 'node:assert/strict'
import test from 'node:test'
import {
  depthProvesForeground,
  nearestRigidDepth,
  rigidDepthExtent,
  rigidDepthRectangle
} from '../../../packages/engine/scene3d/src/camera/depth-witness.ts'

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

test('depth only proves a foreground sample strictly before every addressed target vertex', () => {
  const bound = nearestRigidDepth(identity, identity, [
    [-1, 0, -0.4],
    [1, 0, 0.7],
    [0, 1, 0.9]
  ])!
  assert.ok(bound > 0.29 && bound < 0.3)
  assert.equal(depthProvesForeground(Math.floor(0.25 * 65535), 24, bound), true)
  assert.equal(depthProvesForeground(Math.floor(0.4 * 65535), 24, bound), false, 'closer than pivot is insufficient')
  assert.equal(depthProvesForeground(Math.floor(bound * 65535), 24, bound), false)
  assert.equal(depthProvesForeground(65535, 24, bound), false, 'far clear value cannot occlude')
  assert.equal(
    nearestRigidDepth(identity, identity, [
      [0, 0, -1],
      [0, 1, 0.4]
    ]),
    null
  )
})

test('depth witness refuses near-plane and cancellation-ambiguous target bounds', () => {
  const moved = identity.slice()
  moved[14] = -(2 ** 24)
  assert.equal(nearestRigidDepth(moved, identity, [[0, 0, 2 ** 24]]), null)
  assert.equal(nearestRigidDepth(identity, identity, []), null)
})

test('rigid extents cover interior pixels, viewport clipping, and top-left addressing', () => {
  const extent = rigidDepthExtent(identity, identity, [
    [-1.2, 0.2, 0],
    [0.5, 0.8, 0],
    [0, 0.2, 0.4]
  ])!
  assert.deepEqual(rigidDepthRectangle(extent, { width: 10, height: 10 }), [0, 0, 8, 5])
  assert.equal(rigidDepthRectangle(extent, { width: 0, height: 10 }), null)
  const out = rigidDepthExtent(identity, identity, [[2, 0, 0]])!
  assert.equal(rigidDepthRectangle(out, { width: 10, height: 10 }), null)
})

test('region depth uses the least-occluding texel so even a single hole cannot certify occlusion', () => {
  const foreground = Math.floor(0.1 * 65535)
  assert.equal(depthProvesForeground(Math.max(foreground, foreground), 24, 0.3), true)
  assert.equal(depthProvesForeground(Math.max(foreground, 65535, foreground), 24, 0.3), false)
})
