import { createPlanarSurface } from '../../../packages/engine/scene3d/src/materials/planar-surface.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {
  createDomainClock,
  frameAt,
  localSecondsOf,
  progressOf,
  rngStream,
  timeOf,
  type DomainClock
} from '../../../packages/engine/det/src/index.ts'
import { createSceneDoc } from '../../../packages/engine/scene3d/src/scene-doc.ts'
import { createSurface } from '../../../packages/engine/scene3d/src/materials/surface.ts'
import { createScenery } from '../../../packages/engine/scene3d/src/scenery.ts'
import { createStaging } from '../../../packages/engine/scene3d/src/staging.ts'
import { createSetPieces } from '../../../packages/engine/scene3d/src/set-pieces.ts'

/**
 * B-C1 时钟：同一秒在 24、30、60、120 fps 与分数帧下必须得到同一相位与同一角度。
 * 现状基线是「第 1 秒相位分别为 1.44 与 3.60」（设计 L460），目标是不再按帧数放大。
 */

const TOKENS: Record<string, string> = {
  'color.accent': '#38bdf8',
  'color.surface': '#1f2937',
  'color.muted': '#94a3b8',
  'color.text': '#e2e8f0',
  'light.key.color': '#ffffff',
  'light.key.intensity': '1.4',
  'light.fill.color': '#7fb3ff',
  'light.fill.intensity': '0.5',
  'light.ambient.color': '#22303f',
  'light.ambient.intensity': '0.35',
  'light.shadow.softness': '0.35',
  'camera.fov': '42',
  'material.roughness': '0.55',
  'material.metalness': '0.2'
}
const resolveToken = (t: string): string | null => TOKENS[t] ?? null
const sceneApi = createSceneDoc({
  THREE: T,
  resolveToken,
  buildModel: () => {
    throw new Error('unused buildModel')
  }
})
const sceneDoc = {
  terrain: null,
  water: { level: 0, size: [10, 10], color: 'color.accent', speed: 1.44, amplitude: 0 },
  camera: { type: 'fixed', position: [0, 2, 5], lookAt: [0, 0, 0], fov: 50 },
  sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 45 } },
  entities: [],
  lights: [],
  timeline: { durationFrames: 600 }
}

function clockAt(fps: number, seconds: number): DomainClock {
  return createDomainClock({
    fps,
    projectSeconds: (60 + seconds * fps) / fps,
    instanceStartFrame: 60,
    localFrame: seconds * fps,
    validFrames: 600
  })
}

test('24、30、60、120 fps 与分数帧在同一秒得到同一水面相位（角速度为弧度/秒）', () => {
  const FPS = [24, 30, 60, 120]
  const SECONDS = 1.25
  const phases = FPS.map((fps) => {
    const clock = clockAt(fps, SECONDS)
    assert.ok(Math.abs(localSecondsOf(clock) - SECONDS) < 1e-12, 'local seconds must match across fps')
    const built = sceneApi.build(sceneDoc, { clock: clockAt(fps, 0) })
    assert.ok(built.water, 'water must be built')
    built.water!.setFrame(clock)
    return (built.water!.mesh.material.uniforms.uPhase as { value: number }).value
  })
  for (const phase of phases) {
    assert.ok(Math.abs(phase - 1.44 * SECONDS) < 1e-12, 'phase must be seconds * angular speed, got ' + phase)
  }
  assert.equal(new Set(phases.map((p) => p.toFixed(12))).size, 1, 'all frame rates must agree at the same second')
})

test('同一秒的组转角与帧率无关，spin 是弧度/秒', () => {
  const scenery = createScenery(T)
  const staging = createStaging(T, scenery.staticGroup)
  const floor = createPlanarSurface(T, {
    planarReflection: () => {},
    shader: () => new T.ShaderMaterial()
  })
  const { setPieces } = createSetPieces(
    T,
    { ...staging, ...floor, surface: createSurface(T, resolveToken) },
    resolveToken
  )
  const SECONDS = 1.25
  const angles = [24, 30, 60, 120].map((fps) => {
    const pieces = setPieces({
      materials: { plate: { kind: 'metal', color: 'color.text' } },
      groups: [
        {
          from: [0, 0, 0],
          to: [0, 0, 0],
          spin: [0, 0.8, 0],
          parts: [{ kind: 'box', at: [0, 0, 0], size: [1, 1, 1], material: 'plate' }]
        }
      ]
    })
    pieces.setFrame(clockAt(fps, SECONDS))
    return pieces.root.children[0]!.rotation.y
  })
  for (const angle of angles) {
    assert.ok(Math.abs(angle - 0.8 * SECONDS) < 1e-12, 'angle must be seconds * radians per second, got ' + angle)
  }
})

test('时钟构造与派生量：进度按有效帧数，非法帧率与帧号分别报错', () => {
  const clock = createDomainClock({
    fps: 30,
    projectSeconds: 4,
    instanceStartFrame: 0,
    localFrame: 15,
    validFrames: 31
  })
  assert.equal(localSecondsOf(clock), 0.5)
  assert.equal(progressOf(clock), 0.5)
  assert.equal(progressOf({ ...clock, localFrame: 100 }), 1)
  assert.equal(progressOf({ ...clock, localFrame: -4 }), 0)
  // 单帧曝光中的分数帧也只能取起始构图，局部秒仍然连续。
  const single = { ...clock, localFrame: 0.5, validFrames: 1 }
  assert.equal(progressOf(single), 0)
  assert.equal(localSecondsOf(single), 0.5 / clock.fps)

  assert.throws(() => createDomainClock({ ...clock, fps: 0 }), /E_TIME_FPS/)
  assert.throws(() => createDomainClock({ ...clock, fps: NaN }), /E_TIME_FPS/)
  assert.throws(() => createDomainClock({ ...clock, localFrame: NaN }), /E_TIME_FRAME/)
  assert.throws(() => createDomainClock({ ...clock, instanceStartFrame: 1.5 }), /E_TIME_FRAME/)
  assert.throws(() => createDomainClock({ ...clock, validFrames: 0 }), /E_TIME_FRAME/)

  assert.equal(timeOf(24, 24), 1)
  assert.equal(frameAt(1, 24), 24)
  assert.throws(() => timeOf(1.5, 24), /E_TIME_FRAME/)
  assert.throws(() => timeOf(-1, 24), /E_TIME_FRAME/)
  assert.throws(() => timeOf(1, 0), /E_TIME_FPS/)
  assert.throws(() => timeOf(1, NaN), /E_TIME_FPS/)
})

test('随机子流按实例种子与用途隔离：同标签同序列，无关用途不推进目标游标', () => {
  const a = rngStream(42, 'athlete.appearance.height')
  const b = rngStream(42, 'athlete.appearance.height')
  assert.equal(a.next(), b.next())
  assert.equal(a.next(), b.next())

  const target = rngStream(42, 'athlete.appearance.height')
  const before = [target.next(), target.next(), target.next()]
  // 观众/别的用途各自消费，不该推进目标角色的游标
  const noise = rngStream(42, 'spectators[-5,1,1>5,1,1][0].appearance.height')
  for (let i = 0; i < 8; i++) noise.next()
  const after = [target.next(), target.next(), target.next()]
  const fresh = rngStream(42, 'athlete.appearance.height')
  const ordered = [0, 1, 2, 3, 4, 5].map(() => fresh.next())
  assert.deepEqual([...before, ...after], ordered)

  assert.notEqual(rngStream(42, 'athlete.appearance.height').next(), rngStream(42, 'athlete.appearance.outfit').next())

  // at(index) 与调用顺序无关：乱序取值等于顺序取值
  const stream = rngStream(7, 'particle')
  const orderedAt = [0, 1, 2, 3, 4].map((i) => stream.at(i))
  const shuffled = [3, 0, 4, 1, 2].map((i) => rngStream(7, 'particle').at(i))
  assert.deepEqual(shuffled, [orderedAt[3], orderedAt[0], orderedAt[4], orderedAt[1], orderedAt[2]])

  assert.throws(() => rngStream(NaN, 'x'), /E_DET_SEED/)
  assert.throws(() => rngStream(1, ''), /E_DET_LABEL/)
})
