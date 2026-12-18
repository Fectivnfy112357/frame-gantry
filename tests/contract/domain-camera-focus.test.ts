import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { cameraSolve, type CameraPlan } from '../../packages/engine/authoring/src/solve.ts'
import { installThreeRuntime } from '../../packages/engine/compiler/src/adapters/three-page.ts'
import type { CameraPose } from '../../packages/engine/compiler/src/adapters/box-effects.ts'
import { solveCameraTrack } from '../../packages/engine/compiler/src/structure-record.ts'
import { hostPathTrack } from '../../packages/engine/compiler/src/shot-camera.ts'

test('adopted shot focus drives the actual depth composite, resetting on cut and cold seek', () => {
  const swatches: Array<{ bands: number[]; hasDepth: boolean }> = []
  type CompositeScene = { children: readonly { material?: { uniforms?: Record<string, { value: unknown }> } }[] }
  const viewOf = (scene: CompositeScene) => {
    const u = scene.children[0]?.material?.uniforms
    if (!u?.uDofNear) return
    swatches.push({
      bands: ['uDofNear', 'uDofFar', 'uDofScale', 'uDofLimit'].map((key) => Number(u[key]!.value)),
      hasDepth: u.uDepth!.value instanceof THREE.DepthTexture
    })
  }
  const host = installThreeRuntime({
    THREE: {
      ...THREE,
      WebGLRenderer: class {
        shadowMap = {}
        target: unknown
        setPixelRatio() {}
        setSize() {}
        setRenderTarget(target: unknown) {
          this.target = target
        }
        getRenderTarget() {
          return this.target
        }
        render(scene: CompositeScene) {
          viewOf(scene)
        }
        dispose() {}
      }
    },
    document: { createElement: () => ({}) },
    console: { info() {}, error: console.error }
  } as any)
  const config = {
    instancePath: 'scene/focus',
    width: 144,
    height: 120,
    material: {},
    camera: { position: [0, 3, 7], lookAt: [0, 0, 0], fov: 50, near: 0.1, far: 100 },
    shadows: { enabled: false },
    clearColor: '#000000',
    post: { enabled: true, bloom: { threshold: 1, strength: 0 }, vignette: 0, grain: 0, dof: null }
  }
  const plan = {
    id: 'focus',
    shots: [
      { span: [0, 6], rig: 'dolly', dof: { focus: 10, range: 4, aperture: 2 } },
      { span: [6, 12], rig: 'dolly' },
      { span: [12, 18], rig: 'dolly', dof: { focus: 4, range: 2, aperture: 1 } }
    ]
  } as CameraPlan
  const sample = (f: number): CameraPose => ({
    ...cameraSolve(plan, f),
    position: [0, 3, 7],
    target: [0, 0, 0],
    fov: 50
  })
  const mount = (dof: { focus: number; aperture: number; range: number } | null) =>
    host.create({ appendChild() {} }, { ...config, post: { ...config.post, dof } } as any, [
      sample(0),
      sample(6),
      sample(12)
    ])
  const consume = (api: ReturnType<typeof mount>, f: number) => {
    api.lockView(sample(f), !Number.isInteger(f))
    api.render(f)
  }
  const a = mount(null)
  for (const f of [0, 5.5, 6, 12, 6, 5.5]) consume(a, f)
  assert.deepEqual(
    swatches.splice(0).map((entry) => entry.bands),
    [
      [8, 12, 0.2, 1],
      [8, 12, 0.2, 1],
      [0, 0, 0, 0],
      [3, 5, 0.25, 1],
      [0, 0, 0, 0],
      [8, 12, 0.2, 1]
    ]
  )
  const b = mount({ focus: 15, aperture: 0.5, range: 2 })
  consume(b, 6)
  consume(b, 0)
  consume(b, 6)
  assert.deepEqual(swatches, [
    { bands: [13, 17, 0.25, 0.5], hasDepth: true },
    { bands: [8, 12, 0.2, 1], hasDepth: true },
    { bands: [13, 17, 0.25, 0.5], hasDepth: true }
  ])
  a.dispose()
  b.dispose()
})

test('existing declared camera path produces the same boundary for integer and fractional host seeks', () => {
  const plan = {
    id: 'path-focus',
    shots: [
      { span: [0, 2], rig: 'dolly', dof: { focus: 4, aperture: 1, range: 2 } },
      { span: [2, 4], rig: 'dolly' }
    ].map((shot) => ({
      ...shot,
      path: {
        points: [
          [0, 3, 7],
          [1, 3, 7]
        ],
        tension: 0
      },
      lookAt: { kind: 'point', at: [0, 0, 0] }
    }))
  } as CameraPlan
  const prepared = solveCameraTrack({ cameraPlan: plan, durationFrames: 4, fps: 24, cutFrames: [2] })
  const track = hostPathTrack(plan as Parameters<typeof hostPathTrack>[0], [], prepared, 4)!
  assert.equal(track.length, 4)
  assert.deepEqual(
    track.map((pose) => pose.depthOfField),
    [
      cameraSolve(plan, 0).depthOfField,
      cameraSolve(plan, 1.9).depthOfField,
      cameraSolve(plan, 2).depthOfField,
      cameraSolve(plan, 3.9).depthOfField
    ]
  )
  assert.deepEqual(track[1]!.depthOfField, { near: 3, far: 5, cocScale: 0.25 })
  assert.equal(track[2]!.depthOfField, undefined)
  const outside = structuredClone(plan)
  outside.shots.push({ span: [4, 6], rig: 'dolly' })
  assert.throws(
    () => hostPathTrack(outside as Parameters<typeof hostPathTrack>[0], [], prepared, 4),
    /E_DOMAIN_CAMERA_FOCUS_SOURCE:.*cut at frame 4 lies outside/
  )
  const invalid = structuredClone(plan)
  invalid.shots[0]!.dof!.focus = 0
  assert.throws(() => cameraSolve(invalid, 0), /E_AUTHORING_DOF_FOCUS/)
})

test('compiled and fractional rails finish on the last frame, hold until the cut and reverse without prior state', () => {
  const left: [number, number, number] = [0, 3, 7]
  const right: [number, number, number] = [8, 3, 7]
  const lookAt = { kind: 'point', at: [0, 0, 0] } as const
  const plan: CameraPlan = {
    id: 'rail-ends',
    shots: [
      {
        span: [0, 5],
        rig: 'dolly',
        path: { points: [left, right] },
        ease: 'quad-in',
        lookAt: { ...lookAt, at: [...lookAt.at] }
      },
      {
        span: [5, 10],
        rig: 'dolly',
        path: { points: [right, left] },
        ease: 'quad-out',
        lookAt: { ...lookAt, at: [...lookAt.at] }
      },
      { span: [10, 11], rig: 'dolly', path: { points: [right, left] }, from: 0.25, to: 0.75 }
    ]
  }
  const prepared = solveCameraTrack({ cameraPlan: plan, durationFrames: 11, fps: 24, cutFrames: [] })
  const hosts = hostPathTrack(plan as Parameters<typeof hostPathTrack>[0], [], prepared, 11)!
  const x = (f: number) => cameraSolve(plan, f).position[0]
  assert.equal(hosts[4]!.position[0], 8)
  assert.equal(hosts[5]!.position[0], 8)
  assert.equal(hosts[9]!.position[0], 0)
  assert.deepEqual(prepared.cutBreaks, [5, 10])
  assert.ok(!prepared.speeds.some(({ frame }) => frame === 5 || frame === 10))
  for (const [f, expected] of [
    [9.9, 0],
    [1.5, 1.125],
    [4.75, 8],
    [5.5, 6.125],
    [10.9, 6]
  ] as const)
    assert.ok(Math.abs(x(f) - expected) < 1e-10, 'source frame ' + f)
})
