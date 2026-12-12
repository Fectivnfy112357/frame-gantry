import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { pathAtPhase } from '../../../packages/engine/authoring/src/geometry/spline.ts'
import { PARTICLE_BUDGET, particlesAt, particlesAtPhase } from '../../../packages/engine/game/src/particles.ts'
import { attachBoxEffects } from '../../../packages/engine/compiler/src/adapters/box-effects.ts'

const clock = { fps: 24, frames: 5, holdSeconds: 0 }

test('UT-EXT-09-01 motionPhase 驱动归一化弧长位置，逐帧等距连续', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 6 }
  ]
  const sampled = [0, 1, 2, 3, 4].map((frame) => pathAtPhase({ points }, clock, frame))
  assert.deepEqual(
    sampled.map((p) => p.position),
    [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 2, y: 4 },
      { x: 2, y: 6 }
    ]
  )
  assert.deepEqual(
    sampled.map((p) => p.s),
    [0, 0.25, 0.5, 0.75, 1]
  )
})

test('UT-EXT-09-02 particlesAtPhase 共用 motionPhase 帧相位且可乱序重取', () => {
  const field = {
    count: 1,
    originX: 0,
    originY: 0,
    velocityX: 2,
    velocityY: 0,
    gravity: 0,
    lifeFrames: 5,
    jitter: 0,
    seed: 1
  }
  const at2 = particlesAtPhase(field, clock, 2, 1)
  particlesAtPhase(field, clock, 4, 1)
  assert.deepEqual(particlesAtPhase(field, clock, 2, 1), at2)
  assert.equal(at2[0]?.x, 4)
})

test('UT-EXT-09-03 粒子超出共享预算即拒绝', () => {
  const field = {
    count: 2,
    originX: 0,
    originY: 0,
    velocityX: 0,
    velocityY: 0,
    gravity: 0,
    lifeFrames: 5,
    jitter: 0,
    seed: 1
  }
  assert.throws(() => particlesAtPhase(field, clock, 0, 1), /E_GAME_PARTICLE_BUDGET/)
})

test('UT-EXT-09-04 自造三维盒体线网显式投影并保留显式遮挡约束', () => {
  const attached = attachBoxEffects(THREE, {
    view: [-3, -2, 3, 2],
    eyeZ: 8,
    far: 20,
    volume: { min: [-2, -1, -1], max: [2, 1, 1], density: 0.7, color: '#ff0000' },
    occluder: { min: [-0.5, -0.45, 0.4], max: [0.5, 0.45, 0.6], color: '#000000' },
    wire: { min: [-2.5, -1.5, -1], max: [2.5, 1.5, 0], color: '#00ff00' }
  })
  assert.equal(attached.object.children.length, 3)
  const sheet = attached.object.children[2] as {
    geometry: { type: string }
    material: { fragmentShader: string; depthTest: boolean; uniforms: Record<string, { value: number }> }
  }
  const shader = sheet.material as {
    fragmentShader: string
    depthTest: boolean
    uniforms: Record<string, { value: number }>
  }
  assert.match(shader.fragmentShader, /hasOccluder/)
  assert.match(shader.fragmentShader, /hideLow\.xy,hideHigh\.xy/)
  assert.equal(shader.depthTest, false)
  assert.equal((attached.object.children[1] as { isLineSegments: boolean }).isLineSegments, true)
  attached.dispose()
})

test('UT-EXT-09-05 三维体积使用密度切片绘制，不以泛光替代；附件能力明确有限', () => {
  const attached = attachBoxEffects(THREE, {
    view: [-2, -2, 2, 2],
    eyeZ: 8,
    far: 20,
    volume: { min: [-1, -1, -1], max: [1, 1, 1], density: 0.5, color: '#ffffff' }
  })
  const sheet = attached.object.children[0] as {
    geometry: { type: string }
    material: { fragmentShader: string; depthTest: boolean; uniforms: Record<string, { value: number }> }
  }
  assert.equal(sheet.geometry.type, 'PlaneGeometry')
  assert.equal(
    (sheet.material as { fragmentShader: string; depthTest: boolean; uniforms: Record<string, { value: number }> })
      .uniforms.density?.value,
    0.5
  )
  attached.dispose()
})

// UT-EXT-09-06 共享时钟在 hold=0 时与「按帧号采样」逐帧一致（改接线不改读数）
test('UT-EXT-09-06 共享时钟与按帧号采样逐帧一致，且乱序重取不变', () => {
  const field = {
    count: 3,
    originX: 5,
    originY: 7,
    velocityX: 2,
    velocityY: -1,
    gravity: 0.5,
    lifeFrames: 5,
    jitter: 0,
    seed: 9
  }
  for (let frame = 0; frame < clock.frames; frame++) {
    assert.deepEqual(
      particlesAtPhase(field, clock, frame, 3),
      particlesAt(field, frame),
      'hold=0 时共享时钟的读数必须与按帧号采样逐帧一致（帧 ' + frame + '）'
    )
  }
})

// UT-EXT-09-07 生产侧接线：组件走共享时钟与共用预算（ctx.frames 由宿主给出）
test('UT-EXT-09-07 组件 drawAt 走共享时钟与共用预算', async () => {
  // 组件用**非字面量 import()** 加载（与 tests/unit/components/texture-atoms.test.ts 同一口径）：
  // 组件源码是分发物（无类型注解），字面量 import 会把它拉进 tsc 的程序并放大隐式 any 噪声。
  const mod = (await import(
    new URL('../../../components/shots/particle-storm/src/index.ts', import.meta.url).href
  )) as {
    default: { drawAt: (ctx: unknown) => void }
  }
  const storm = mod.default as unknown as { drawAt: (ctx: unknown) => void }
  const calls: unknown[][] = []
  const fakeR = {
    create: () => ({ width: 1, height: 1 }),
    setPixel() {},
    parseColor: () => ({ r: 0, g: 0, b: 0, a: 255 })
  }
  const st = {
    R: fakeR,
    w: 1,
    h: 1,
    tex: { commit() {} },
    surface: [0, 0, 0, 255],
    accent: [1, 1, 1, 255],
    text: [1, 1, 1, 255],
    field: {
      count: 4,
      originX: 0,
      originY: 0,
      velocityX: 1,
      velocityY: 0,
      gravity: 0,
      lifeFrames: 4,
      jitter: 0,
      seed: 1
    },
    simInitial: { x: 0, y: 0, vx: 0, vy: 0 },
    simStep: () => ({ x: 0, y: 0, vx: 0, vy: 0 })
  }
  storm.drawAt({
    el: { __storm: st },
    frameIndex: 3,
    fps: 24,
    frames: 5,
    primitives: {
      PARTICLE_BUDGET,
      particlesAtPhase: (...args: unknown[]) => {
        calls.push(args)
        return []
      }
    }
  })
  assert.equal(calls.length, 1, '组件必须走共享时钟的采样入口')
  const [field, clockArg, frameArg, budgetArg] = calls[0] as [unknown, unknown, unknown, unknown]
  assert.equal(field, st.field)
  assert.deepEqual(clockArg, { fps: 24, frames: 5, holdSeconds: 0 }, '时钟规格来自宿主，不另起一套')
  assert.equal(frameArg, 3)
  assert.equal(budgetArg, PARTICLE_BUDGET, '预算取 game 的共用上限')
  // 宿主没给预算时，缺省仍是同一个共用上限（不另起一套）
  assert.equal(particlesAtPhase(st.field, { fps: 24, frames: 5, holdSeconds: 0 }, 0).length, 4)
})
