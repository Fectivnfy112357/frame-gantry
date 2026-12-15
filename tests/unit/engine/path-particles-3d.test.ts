import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { pathAtPhase } from '../../../packages/engine/authoring/src/geometry/spline.ts'
import { simulateToFrame } from '@framegantry/game'
import { PARTICLE_BUDGET, particlesAt, particlesAtPhase } from '../../../packages/engine/game/src/particles.ts'
import { attachBoxEffects } from '../../../packages/engine/compiler/src/adapters/box-effects.ts'
import { install } from '../../../packages/engine/authoring/src/vendor-entry.ts'

const clock = { fps: 24, frames: 5, holdSeconds: 0 }

/**
 * 生产消费：组件沿路径移动时，弧长与相位都来自 authoring 的**页侧 L1 查询通道**
 * （ctx.authoring.query.path）——组件不自己算弧长，也不另起一套时钟。
 * 下面的 dom 夹具只提供 tree/get 两个受控入口，与宿主注入的 ctx.dom 形状一致。
 */
function domHarness() {
  const nodes: Record<string, Record<string, unknown>> = {}
  const dom = {
    tree(spec: { children?: Array<{ id: string }> }) {
      for (const child of spec.children ?? []) nodes[child.id] = { id: child.id, x: 0, y: 0 }
      return { id: null, set() {} }
    },
    get(id: string) {
      const n = nodes[id]
      if (!n) return null
      return {
        set(patch: Record<string, unknown>) {
          Object.assign(n, patch)
        }
      }
    }
  }
  return { dom, nodes }
}

test('UT 生产通道：页侧 L1 查询暴露 path（归一化弧长 + 唯一时钟）', () => {
  const api = install({} as never) as {
    query: {
      path: (input: unknown, clock: unknown, frame: number) => { s: number; position: { x: number; y: number } }
    }
  }
  assert.equal(typeof api.query.path, 'function', '页侧查询通道必须暴露 path')
  const clock = { fps: 24, frames: 5, holdSeconds: 0 }
  const points = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 6 }
  ]
  const got = [0, 1, 2, 3, 4].map((f) => api.query.path({ points }, clock, f))
  assert.deepEqual(
    got.map((g) => g.s),
    [0, 0.25, 0.5, 0.75, 1],
    '相位来自唯一时钟 motionPhase（hold=0 时逐帧等距）'
  )
  assert.deepEqual(
    got.map((g) => g.position),
    [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 2, y: 4 },
      { x: 2, y: 6 }
    ]
  )
})

test('UT 生产消费：组件沿弧长逐帧移动（边界 + 等距连续）', async () => {
  const api = install({} as never) as {
    query: {
      path: (input: unknown, clock: unknown, frame: number) => { s: number; position: { x: number; y: number } }
    }
  }
  const { dom, nodes } = domHarness()
  const mod = (await import(
    new URL('../../fixtures/component-roots/compositing/shots/pathrunner/src/index.ts', import.meta.url).href
  )) as { default: { mount: (el: unknown, opts: unknown) => void; drawAt: (ctx: unknown) => void } }
  mod.default.mount({}, { dom })
  const frames = 5
  const seen: Array<{ x: number; y: number }> = []
  for (let f = 0; f < frames; f++) {
    mod.default.drawAt({
      authoring: { query: api.query },
      fps: 24,
      frames,
      frameIndex: f,
      dom
    })
    seen.push({ x: nodes.marker!.x as number, y: nodes.marker!.y as number })
  }
  // 路径 (0,0) → (120,0) → (120,80)：总弧长 200，逐帧等距 50。
  assert.deepEqual(seen, [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 100, y: 0 },
    { x: 120, y: 30 },
    { x: 120, y: 80 }
  ])
  // 逐帧连续按**弧长**判：这条路径是直角折线，拐角处直线距离会短于弧长，
  // 所以量的是沿路径的距离（|dx| + |dy|），每帧必须正好 50（总弧长 200 / 4 帧）。
  const steps = seen.slice(1).map((p, i) => Math.abs(p.x - seen[i]!.x) + Math.abs(p.y - seen[i]!.y))
  for (const step of steps) assert.ok(Math.abs(step - 50) < 1e-9, '逐帧按弧长等距，step=' + step)
  assert.deepEqual(seen[0], { x: 0, y: 0 }, '起点边界')
  assert.deepEqual(seen[seen.length - 1], { x: 120, y: 80 }, '终点边界')
})

test('UT motionPhase 驱动归一化弧长位置，逐帧等距连续', () => {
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

test('UT particlesAtPhase 共用 motionPhase 帧相位且可乱序重取', () => {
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

test('UT 粒子超出共享预算即拒绝', () => {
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

test('UT 自造三维盒体线网显式投影并保留显式遮挡约束', () => {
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

test('UT 三维体积使用密度切片绘制，不以泛光替代；附件能力明确有限', () => {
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

// UT-共享时钟在 hold=0 时与「按帧号采样」逐帧一致（改接线不改读数）
test('UT 共享时钟与按帧号采样逐帧一致，且乱序重取不变', () => {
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

// UT-生产侧接线：组件走共享时钟与共用预算（ctx.frames 由宿主给出）
test('UT 组件 drawAt 走共享时钟与共用预算', async () => {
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
    frameIndex: 95,
    clock: { fps: 24, projectSeconds: 10 / 24, instanceStartFrame: 7, localFrame: 3, validFrames: 5 },
    primitives: {
      simulateToFrame,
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
