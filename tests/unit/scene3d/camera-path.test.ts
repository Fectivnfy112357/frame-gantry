import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { bindSceneCameraPath } from '../../../packages/engine/scene3d/src/camera/path.ts'
import { preparePathCoefficients } from '../../../packages/engine/scene3d/src/camera/path-coefficients.ts'

test('a cold rail sample at half the timeline travels half an uneven collinear rail, not half the knots', () => {
  const declaration = {
    points: [
      [0, 0, 0],
      [2, 0, 0],
      [6, 0, 0]
    ] as [number, number, number][],
    lookAt: [
      [0, 1, 0],
      [2, 1, 0],
      [6, 1, 0]
    ] as [number, number, number][]
  }
  const bind = () =>
    bindSceneCameraPath(THREE, { durationFrames: 101, ease: 'linear' }, preparePathCoefficients(declaration))
  const sample = bind()
  const half = sample(50)
  assert.ok(Math.abs(half.position[0] - 3) < 1e-4)
  assert.equal(half.lookAt[0], half.position[0])
  assert.equal(half.lookAt[1], 1)
  assert.deepEqual(sample(-1).position, [0, 0, 0])
  assert.deepEqual(sample(1e5).position, [6, 0, 0])
  assert.deepEqual(sample(50.5), bind()(50.5))
  const eased = bindSceneCameraPath(THREE, { durationFrames: 101 }, preparePathCoefficients(declaration))
  assert.ok(Math.abs(eased(25).position[0] - 0.75) < 1e-4)
})

test('a closed rail follows the Three curve seam without repeating the first authored control', () => {
  const points: [number, number, number][] = [
    [0, 0, 0],
    [3, 0, 0],
    [3, 0, 3],
    [0, 0, 3]
  ]
  const target: [number, number, number] = [1.5, 1, 1.5]
  const sample = bindSceneCameraPath(
    THREE,
    { durationFrames: 101, ease: 'linear', target },
    preparePathCoefficients({ points, lookAt: target, loop: true })
  )
  assert.deepEqual(sample(0), sample(100))
  const first = new THREE.Vector3(...sample(0.01).position).sub(new THREE.Vector3(...points[0]!))
  const last = new THREE.Vector3(...points[0]!).sub(new THREE.Vector3(...sample(99.99).position))
  assert.ok(first.normalize().dot(last.normalize()) > 0.99999, 'the closed seam changes direction discontinuously')
  const independent = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(...p)),
    true,
    'catmullrom',
    0.5
  )
  independent.arcLengthDivisions *= points.length
  for (const frame of [25, 50, 75, 91.5])
    assert.ok(new THREE.Vector3(...sample(frame).position).distanceTo(independent.getPointAt(frame / 100)) < 1e-10)
})

test('a repeated knot keeps the path finite; a motionless rail or undefined viewing axis refuses distinctly', () => {
  const repeated: [number, number, number][] = [
    [0, 0, 0],
    [0, 0, 0],
    [2, 0, 0]
  ]
  const target: [number, number, number] = [0, 2, 0]
  const bind = (points: [number, number, number][], lookAt = target) =>
    bindSceneCameraPath(THREE, { durationFrames: 24, target: lookAt }, preparePathCoefficients({ points, lookAt }))
  for (const frame of [0, 5, 11.5, 23]) assert.ok(bind(repeated)(frame).position.every(Number.isFinite))
  const still: [number, number, number] = [10, 1, 3]
  assert.throws(() => bind([still, still, still]), /E_DOMAIN_CAMERA_PATH_DEGENERATE/)
  const coincident = bind(
    [
      [0, 0, 0],
      [2, 0, 0]
    ],
    [0, 0, 0]
  )
  assert.throws(() => coincident(0), /no finite direction/)
  assert.throws(() => coincident(NaN), /finite local frame/)
  assert.deepEqual(coincident(23).position, [2, 0, 0])
})

test('an exact arc join uses the incoming target knot when the position rail dwells', () => {
  const sample = bindSceneCameraPath(
    THREE,
    { durationFrames: 101, ease: 'linear' },
    {
      position: {
        segments: [
          [
            [0, 1, 0, 0],
            [0, 0, 0, 0],
            [0, 0, 0, 0]
          ],
          [
            [1, 0, 0, 0],
            [0, 0, 0, 0],
            [0, 0, 0, 0]
          ],
          [
            [1, 1, 0, 0],
            [0, 0, 0, 0],
            [0, 0, 0, 0]
          ]
        ]
      },
      lookAt: {
        line: [
          [0, 1, 0],
          [3, 1, 0]
        ]
      }
    }
  )
  assert.deepEqual(sample(100).lookAt, [3, 1, 0])
  assert.deepEqual(sample(50), { position: [1, 0, 0], lookAt: [1, 1, 0] })
  assert.deepEqual(sample(0).lookAt, [0, 1, 0])
  assert.deepEqual(sample(50).lookAt, [1, 1, 0])
})

test('first and last dwells retain authored endpoint targets rather than skipping them', () => {
  const fixed = (x: number): [number, number, number, number] => [x, 0, 0, 0]
  const sample = bindSceneCameraPath(
    THREE,
    { durationFrames: 9, ease: 'linear' },
    {
      position: {
        segments: [
          [fixed(0), fixed(0), fixed(0)],
          [[0, 1, 0, 0], fixed(0), fixed(0)],
          [fixed(1), fixed(0), fixed(0)]
        ]
      },
      lookAt: {
        line: [
          [0, 1, 0],
          [3, 1, 0]
        ]
      }
    }
  )
  const last = sample(8)
  const middle = sample(4)
  const first = sample(0)
  assert.deepEqual(last, { position: [1, 0, 0], lookAt: [3, 1, 0] })
  assert.deepEqual(first, { position: [0, 0, 0], lookAt: [0, 1, 0] })
  assert.ok(Math.abs(middle.position[0] - 0.5) < 1e-12)
  assert.deepEqual(sample(4), middle)
  assert.deepEqual(sample(8), last)
})
