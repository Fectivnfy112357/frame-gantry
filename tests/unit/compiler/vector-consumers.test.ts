import assert from 'node:assert/strict'
import test from 'node:test'
import { buildVectorLayer, type VectorLayerSpec } from '../../../packages/engine/compiler/src/adapters/vector-layer.ts'
import { renderVectorAtoms } from '../../../packages/engine/compiler/src/adapters/vector-atom.ts'
import { exposureShot } from '../../../packages/engine/runtime/src/exposure-capture.ts'
import { exposureCapturePlan } from '../../../packages/engine/compiler/src/exposure.ts'
const fill = { kind: 'solid', token: 'ink' } as const
const clock = { fps: 24, frames: 5, holdSeconds: 0 }
function render(spec: VectorLayerSpec, frame = 0) {
  const layer = buildVectorLayer(spec, () => '#123456', { clock, frame })
  return renderVectorAtoms(layer.width, layer.height, layer.atoms, layer.clip, undefined, layer.mask)
}
test('UT-EXT-08-20 容器移动改变连线，透明度遮罩包住整层', () => {
  const route = {
    panels: [
      { name: 'a', x: 10, y: 0, w: 10, h: 10 },
      { name: 'b', x: 80, y: 20, w: 10, h: 10 }
    ],
    from: { panel: 'a', edge: 'east' as const, t: 0.5 },
    to: { panel: 'b', edge: 'west' as const, t: 0.5 }
  }
  const spec: VectorLayerSpec = {
    width: 100,
    height: 50,
    atoms: [{ kind: 'route', route, stroke: { token: 'ink', width: 1 } }],
    mask: [{ kind: 'arc', center: [40, 20], radius: 15, sweep: 360, fill }]
  }
  assert.match(render(spec), /<g mask="url\(#vp-mask\)"><path d="M20 5L50 5L50 25L80 25"/)
  route.panels[1]!.x = 60
  assert.match(render(spec), /M20 5L40 5L40 25L60 25/)
  assert.throws(() => render({ ...spec, mask: [] }), /E_VECTOR_MASK/)
  route.panels.pop()
  assert.throws(() => render(spec), /E_AUTHORING_ANCHOR_ROUTE/)
})
test('UT-EXT-09-20 非等长分段与粒子按相同帧独立采样，合并预算拒绝超额', () => {
  const field = {
    count: 1,
    originX: 0,
    originY: 4,
    velocityX: 2,
    velocityY: 0,
    gravity: 0,
    lifeFrames: 4,
    jitter: 0,
    seed: 1
  }
  const particles = { kind: 'particles', field, radius: 2, fill } as const
  const spec: VectorLayerSpec = {
    width: 100,
    height: 50,
    atoms: [
      {
        kind: 'marker',
        points: [
          [0, 0],
          [1, 0],
          [20, 0]
        ],
        radius: 2,
        fill
      },
      particles
    ]
  }
  const middle = render(spec, 2)
  assert.match(middle, /M12 0A/)
  assert.match(middle, /M5 4A/)
  assert.notEqual(render(spec, 1), middle)
  assert.equal(render(spec, 2), middle)
  assert.throws(
    () => render({ ...spec, mask: [{ ...particles, field: { ...field, count: 4096 } }] }),
    /E_GAME_PARTICLE_BUDGET/
  )
  assert.throws(() => buildVectorLayer(spec, () => null), /E_VECTOR_CLOCK/)
})
test('UT-EXPOSURE-CUT-01 切点归下一镜，单帧镜头只采一次', () => {
  const times = (frame: number) =>
    exposureCapturePlan(
      { frame, fps: 24, shutter: 1, shot: exposureShot({ start: 0, end: 9 }, frame, [4, 5]) },
      4,
      true
    ).times
  assert.deepEqual(times(4), [4])
  assert.equal(times(3).length, 4)
  assert.ok(times(3).every((t) => t <= 3))
  assert.ok(times(5).every((t) => t >= 5))
})
