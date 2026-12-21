import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fitObservedDistance,
  readShotFraming,
  type ObservedShotFraming
} from '../../../packages/engine/scene3d/src/camera/framing.ts'
import { solveShotTrack } from '../../../packages/engine/compiler/src/shot-camera.ts'
import type { AssemblyDoc, Vec3 } from '@framegantry/schema'

test('视图角点先验证齐次坐标，再区分深度、侧边裁剪与有效占比', () => {
  const bounds = { min: [-1, -1, -1] as Vec3, max: [1, 1, 1] as Vec3 }
  for (const w of [-1, 0, 1e-120, 1]) {
    const matrix = [w, 0, 0, 0, 0, w * 0.5, 0, 0, 0, 0, w, 0, 0, 0, 0, w]
    assert.deepEqual(
      readShotFraming(matrix, bounds),
      w > 0 ? { height: 0.5, fit: true, depthFit: true, crop: 0 } : undefined
    )
  }
  const matrix = [0.3, 0.2, 0, 0, 0, 0.6, 0, 0, 0, 0, -1.5, -1, 0, 0, -2.5, 0]
  for (const [near, far] of [
    [1, 5],
    [0.5, 1],
    [2, 5.01]
  ] as const) {
    const box = { min: [-1, -1, -far] as Vec3, max: [1, 1, -near] as Vec3 }
    const actual = readShotFraming(matrix, box)!
    const rows = [0, 1, 2, 3].map((i) => matrix.filter((_, j) => j % 4 === i))
    const corners = [-1, 1].flatMap((x) =>
      [-1, 1].flatMap((y) =>
        [-near, -far].map((z) => {
          const values = rows.map((row) => row.reduce((sum, k, i) => sum + k * [x, y, z, 1][i]!, 0))
          return values.slice(0, 3).map((v) => v / values[3]!)
        })
      )
    )
    assert.equal(
      actual.depthFit,
      corners.every(([, , z]) => Math.abs(z!) <= 1)
    )
    const ys = corners.map((c) => c[1]!)
    assert.equal(actual.height, (Math.max(...ys) - Math.min(...ys)) / 2)
  }
  assert.equal(readShotFraming(matrix, bounds), undefined)
})

test('镜头拟合尊重细长主体、滚转和极端画幅，平行上方向不可用', () => {
  const framing: ObservedShotFraming[number] = {
    from: 0,
    to: 0,
    center: [2, 0, 0],
    halfExtents: [2, 0.01, 0.25],
    aspect: 1,
    referenceUp: [0, 1, 0]
  }
  const subject = { subjectHeight: 1, referenceHeight: 1, unit: 'meter', framing: 0.5 }
  for (const aspect of [0.001, 1000]) {
    for (const roll of [0, 90]) {
      const doc = {
        composition: { fps: 24, durationFrames: 1 },
        camera: { shots: [{ from: 0, to: 0, view: { azimuth: 0, elevation: 0, roll, fov: 90 }, scale: subject }] }
      } as unknown as AssemblyDoc
      const pose = solveShotTrack(doc, { frameHeightPx: 800, observed: [{ ...framing, aspect }] })!.hostTrack[0]!
      const expected = 0.25 + Math.max((roll === 0 ? 2 : 0.01) / aspect, (roll === 0 ? 0.01 : 2) / 0.5)
      assert.ok(Math.abs(pose.position[2] - expected) < expected * 1e-10)
      assert.deepEqual(pose.target, framing.center)
    }
  }
  assert.throws(
    () => fitObservedDistance({ position: [0, 1, 0], roll: 0, fov: 60 }, framing, 0.5),
    /E_CAMERA_SELECTION/
  )
})
