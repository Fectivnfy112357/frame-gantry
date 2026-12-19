import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type { WorldBounds } from '@framegantry/schema'
import { trackingPixels } from '../../../packages/engine/scene3d/src/camera/tracking.ts'

test('tracking proposes bounded interior pixel centers even if a world box crosses the near plane', () => {
  const camera = new T.PerspectiveCamera(50, 1, 0.5, 20)
  const bounds: WorldBounds = { objectId: 'crop', seconds: 2, min: [0.25, -0.2, -2], max: [1, 0.2, -0.25] }
  const viewport = { width: 4096, height: 4096 }
  const pixels = trackingPixels(bounds, camera.projectionMatrix.elements, viewport)
  assert.ok(pixels.length > 0 && pixels.length <= 9)
  assert.ok(pixels.every(([x, y]) => x >= 0.5 && x < 4096 && y >= 0.5 && y < 4096 && x % 1 === 0.5 && y % 1 === 0.5))
  assert.deepEqual(
    trackingPixels({ ...bounds, min: [1, 1, 1], max: [2, 2, 2] }, camera.projectionMatrix.elements, viewport),
    []
  )
})
