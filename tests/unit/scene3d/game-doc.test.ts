import { createDomainScheduler } from '@framegantry/authoring/internal'
import { createDomainClock } from '@framegantry/det'
import { prepareHorizontalRegions } from '../../../packages/engine/scene3d/src/motion/horizontal-regions.ts'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'
import {
  encodeCheckpointJson,
  replayDomainCheckpoint,
  type ResolvedDomainNode
} from '../../../packages/engine/authoring/src/levels.ts'
import { deriveInstanceSeed } from '../../../packages/engine/registry/src/seed.ts'
import { commitVehicleFrame } from '../../../packages/engine/scene3d/src/motion/vehicle-frame-table.ts'
import { bakeGameWindow, prepareGame } from '../../../packages/engine/scene3d/src/game-doc.ts'
import { createVehicleSession } from '../../../packages/engine/scene3d/src/motion/vehicle-session.ts'
import { encodeViewTrace, readViewTrace } from '../../../packages/engine/scene3d/src/motion/vehicle-view-history.ts'
import { prepareVehicleInput } from '../../../packages/engine/scene3d/src/motion/vehicle-input.ts'
import {
  bindLiveVehicle,
  bindVehicleMotion,
  type VehicleCaptureCheckpoint
} from '../../../packages/engine/scene3d/src/motion/index.ts'
import { solveVehicleMotion, initialVehicleMotion } from '../../../packages/engine/scene3d/src/motion/vehicle-step.ts'
import {
  sampleHorizontalMotion,
  solveHorizontalContact
} from '../../../packages/engine/scene3d/src/motion/horizontal-contact.ts'
import {
  SceneDocError,
  bakeGame,
  bindDomain,
  domains,
  heightFieldOf,
  estimateTable,
  validateGameSpec,
  validateSceneDoc
} from '../../../packages/engine/scene3d/src/index.ts'
import type {
  BakeEntityInput,
  BuiltScene,
  GameSpec,
  GameValidateContext
} from '../../../packages/engine/scene3d/src/index.ts'

function advanceVehicleMotion(...args: Parameters<typeof solveVehicleMotion>) {
  const accepted = solveVehicleMotion(...args)
  accepted.adoptConstraints()
  return accepted.end
}

/**
 * 三维游戏系统：烘焙表、固定步长物理、街机载具层、AI、HUD。
 * 这一组全部是纯函数，不需要浏览器：烘焙表是数值，不是 three 对象。
 */

const CTX: GameValidateContext = {
  entityIds: new Set(['kart', 'pylon', 'arch']),
  dynamicIds: new Set(['kart']),
  durationFrames: 240
}

function vehicle(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    entity: 'kart',
    mass: 240,
    wheelbase: 2.4,
    track: 1.6,
    wheelRadius: 0.32,
    rideHeight: 0.45,
    engineForce: 4200,
    brakeForce: 6000,
    drag: 0,
    maxSpeed: 40,
    steerMax: 24,
    grip: 1,
    suspension: { stiffness: 60, damping: 12 },
    nitro: { boost: 0.6, durationSec: 1.5, rechargeSec: 6 },
    wheelNodes: ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'],
    start: { position: [0, 0.45, 0], heading: 0 },
    ...over
  }
}

function gameDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { vehicle: vehicle(), inputs: [], ...over }
}

function specOf(raw: Record<string, unknown>): GameSpec {
  return validateGameSpec(raw, CTX)
}

const ENTITIES: BakeEntityInput[] = [
  {
    id: 'kart',
    position: [0, 0.45, 0],
    rotation: [0, 0, 0],
    motion: 'dynamic',
    collider: { shape: 'box', size: [1.8, 0.8, 3] }
  },
  {
    id: 'pylon',
    position: [6, 0.5, 20],
    rotation: [0, 0, 0],
    motion: 'static',
    collider: { shape: 'box', size: [0.4, 1, 0.4] }
  },
  {
    id: 'arch',
    position: [-8, 2, -4],
    rotation: [0, 0, 0],
    motion: 'static',
    collider: { shape: 'sphere', radius: 1.2 }
  }
]

function mountedFixture(spec: GameSpec, terrain: unknown = null, members = ENTITIES): BuiltScene {
  const root = new THREE.Group()
  const entities = members.map((physics) => {
    const object = new THREE.Object3D()
    object.position.fromArray(physics.position)
    object.rotation.set(...physics.rotation)
    root.add(object)
    return { id: physics.id, physics: structuredClone(physics), object }
  })
  return { root, entities, gameSpec: spec, terrain } as unknown as BuiltScene
}

function bake(
  spec: GameSpec,
  over: Partial<Parameters<typeof bakeGame>[0]> & { fps?: number; durationFrames?: number } = {}
) {
  const { fps = 24, durationFrames = 240, ...options } = over
  const clock = { fps, projectSeconds: 48 / fps, instanceStartFrame: 48, localFrame: 0, validFrames: durationFrames }
  return bakeGame({ spec, entities: ENTITIES, clock, ...options })
}

test('UT-SCENE-10 游戏文档：未知字段、动作封闭、值域越界都在校验期拒绝', () => {
  const cases: Array<{ raw: Record<string, unknown>; code: string; what: string }> = [
    { raw: { ...gameDoc(), drift: 1 }, code: 'E_SCENE_UNKNOWN_FIELD', what: 'unknown field' },
    {
      raw: gameDoc({ inputs: [{ frame: 0, action: 'drift', value: 1 }] }),
      code: 'E_GAME_ACTION',
      what: 'closed action enum'
    },
    {
      raw: gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1.2 }] }),
      code: 'E_SCENE_NUMBER',
      what: 'throttle range'
    },
    {
      raw: gameDoc({ inputs: [{ frame: 0, action: 'steer', value: -1.5 }] }),
      code: 'E_SCENE_NUMBER',
      what: 'steer range'
    },
    {
      raw: gameDoc({ inputs: [{ frame: 240, action: 'throttle', value: 1 }] }),
      code: 'E_SCENE_NUMBER',
      what: 'frame range'
    },
    {
      raw: gameDoc({ inputs: [{ frame: 1.5, action: 'throttle', value: 1 }] }),
      code: 'E_SCENE_NUMBER',
      what: 'integer frame'
    },
    {
      raw: gameDoc({ inputs: [{ frame: 3, action: 'camera', value: 0.5 }] }),
      code: 'E_GAME_ACTION',
      what: 'camera is a switch'
    }
  ]
  for (const c of cases) {
    assert.throws(
      () => specOf(c.raw),
      (err: unknown) => (err as SceneDocError).code === c.code,
      c.what + ' 应返回 ' + c.code
    )
  }
})

test('UT-SCENE-11 车辆必须是场景里的 dynamic 实体：静态实体与未知 id 都被拒绝', () => {
  assert.throws(
    () => specOf(gameDoc({ vehicle: vehicle({ entity: 'pylon' }) })),
    (err: unknown) => (err as SceneDocError).code === 'E_GAME_VEHICLE_MOTION'
  )
  assert.throws(
    () => specOf(gameDoc({ vehicle: vehicle({ entity: 'ghost' }) })),
    (err: unknown) => (err as SceneDocError).code === 'E_GAME_REF_MISSING'
  )
})

test('UT-SCENE-12 同帧同动作后写覆盖先写，覆盖逐条留痕（不静默）', () => {
  const spec = specOf(
    gameDoc({
      inputs: [
        { frame: 1, action: 'throttle', value: 0.25 },
        { frame: 1, action: 'throttle', value: 0.75 }
      ]
    })
  )
  const table = bake(spec, { durationFrames: 3 })
  assert.deepEqual(table.overrides, [{ frame: 1, action: 'throttle', from: 0.25, to: 0.75 }])
  // 后写生效：第 1 帧用 0.75 而非 0.25（dt=1/24，速度 = F/m * 0.75 * dt）
  // 帧语义：第 f 帧姿态 = 执行了第 0..f-1 帧控制的结果，所以第 1 帧的事件首次体现在第 2 帧
  const expected = (4200 / 240) * 0.75 * (1 / 24)
  assert.ok(Math.abs(table.speedAt(2) - expected) < 1e-6, 'got ' + table.speedAt(2) + ' want ' + expected)
})

test('UT-SCENE-13 同一输入两次烘焙摘要相同；实体书写顺序不影响摘要', () => {
  const spec = specOf(
    gameDoc({
      ai: {
        waypoints: [
          [0, 0, 0],
          [10, 0, 10],
          [20, 0, 0]
        ],
        targetSpeed: 12,
        lookahead: 6
      }
    })
  )
  const a = bake(spec)
  const b = bake(spec)
  assert.equal(a.digest, b.digest)
  const shuffled = bake(spec, { entities: [ENTITIES[2]!, ENTITIES[0]!, ENTITIES[1]!] })
  assert.equal(a.digest, shuffled.digest, '构造顺序按 id 排序后必须消掉')
  assert.deepEqual(a.entityIds, ['arch', 'kart', 'pylon'])
  assert.equal(a.mode, 'per-frame')
  assert.equal(a.framesStored, 240)
})

test('UT-SCENE-14 乱序抽样与顺序抽样逐值相等：poseAt 是帧号的纯函数', () => {
  const spec = specOf(
    gameDoc({
      ai: {
        waypoints: [
          [0, 0, 0],
          [12, 0, 12],
          [24, 0, 0]
        ],
        targetSpeed: 14,
        lookahead: 7
      }
    })
  )
  const order = Array.from({ length: 240 }, (_, i) => i)
  const sequential = order.map((f) => JSON.stringify(bake(spec).poseAt(f)))
  const shuffled = [...order].sort((x, y) => ((x * 7919) % 233) - ((y * 7919) % 233))
  const table = bake(spec)
  for (const f of shuffled) {
    assert.equal(JSON.stringify(table.poseAt(f)), sequential[f] as string, 'frame ' + f)
    // 同一帧取两次也必须一致（没有内部状态）
    assert.equal(JSON.stringify(table.poseAt(f)), JSON.stringify(table.poseAt(f)))
  }
})

test('状态型游戏表拒绝子帧采样而不是静默截断', () => {
  const table = bake(specOf(gameDoc()))
  for (const query of [table.poseAt, table.cameraAt, table.hudAt, table.speedAt, table.wheelSpinAt]) {
    assert.throws(() => query(1.5), /E_GAME_SUBFRAME/)
    assert.doesNotThrow(() => query(1))
  }
})

test('游戏烘焙使用宿主实例时钟并拒绝非法帧率', () => {
  const spec = specOf(gameDoc())
  const clock = { fps: 0, projectSeconds: 2, instanceStartFrame: 48, localFrame: 0, validFrames: 240 }
  assert.throws(() => bake(spec, { clock }), /E_TIME_FPS/)
})

test('UT-SCENE-15 固定步长：dt = 1/fps，速度按帧积分，不读墙钟', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const table = bake(spec)
  // 每步 accel = (F/m)*1，连续 24 步后速度 = F/m（dt 被 24 步抵消）
  assert.ok(Math.abs(table.speedAt(24) - 4200 / 240) < 1e-4, 'speed@24 = ' + table.speedAt(24))
  // 同样的总时长换成 12 fps：每步位移变了，但速度积分点落在同一秒上仍等于 F/m
  const slow = bake(spec, { fps: 12, durationFrames: 120 })
  assert.ok(Math.abs(slow.speedAt(12) - 4200 / 240) < 1e-4, 'speed@12fps = ' + slow.speedAt(12))
  // 位移由帧号决定：第 0 帧必须正好是起点（表按 float32 存，浮点相等按 1e-6 判）
  const start = table.poseAt(0).find((e) => e.id === 'kart')!.position
  assert.ok(
    Math.abs(start[0]) < 1e-6 && Math.abs(start[1] - 0.45) < 1e-6 && Math.abs(start[2]) < 1e-6,
    JSON.stringify(start)
  )
})

test('UT-SCENE-16 地形与物理同源：y 收敛到同一份 heightAt + rideHeight', () => {
  let calls = 0
  const heightAt = (x: number, z: number): number => {
    calls++
    return 1.25 + 0.02 * x + 0.01 * z
  }
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 0.2 }] }))
  const table = bake(spec, { heightAt, durationFrames: 120 })
  const kartAt = (f: number) => table.poseAt(f).find((e) => e.id === 'kart')!
  const p = kartAt(90)
  const want = heightAt(p.position[0], p.position[2]) + 0.45
  assert.ok(Math.abs(p.position[1] - want) < 0.05, 'y=' + p.position[1] + ' want≈' + want)
  assert.ok(calls > 0, '物理侧必须读调用方给的那份采样函数，而不是自己重新对噪声采样')
})

test('vehicle chase view processes all source samples even when only keyframes are stored', () => {
  const spec = specOf(
    gameDoc({
      camera: { mode: 'chase', distance: 7, height: 3, lookAhead: 5, damping: 0.65 },
      inputs: [
        { frame: 0, action: 'throttle', value: 1 },
        { frame: 0, action: 'camera', value: 1 },
        { frame: 5, action: 'steer', value: 0.25 }
      ]
    })
  )
  const reduced = bake(spec, { durationFrames: 40, maxTableFloats: 360 })
  const dense = bake(spec, { durationFrames: 40 })
  assert.equal(reduced.mode, 'keyframe')
  const frames = [...new Set([39, reduced.stride * 2, 0, reduced.stride, 39])]
  for (const frame of frames) {
    assert.equal(dense.cameraAt(frame).kind, 'chase')
    assert.deepEqual(reduced.cameraAt(frame), dense.cameraAt(frame), 'stored camera at frame ' + frame)
    assert.deepEqual(reduced.poseAt(frame), dense.poseAt(frame), 'stored poses at frame ' + frame)
  }
})

test('UT-SCENE-17 内存降级：超表上限切关键帧 + 插值，再超则渲前拒绝', () => {
  const spec = specOf(
    gameDoc({
      ai: {
        waypoints: [
          [0, 0, 0],
          [30, 0, 0],
          [30, 0, 30]
        ],
        targetSpeed: 10,
        lookahead: 5
      }
    })
  )
  const estimate = estimateTable(240, ENTITIES.length)
  assert.equal(estimate.floats, 240 * (3 * 6 + 3 + 5))

  const table = bake(spec, { maxTableFloats: 1000 })
  assert.equal(table.mode, 'keyframe')
  assert.ok(table.stride > 1)
  assert.ok(table.floatsStored <= 1000)
  assert.ok(table.framesStored < 240)
  const full = bake(spec)
  assert.notEqual(table.digest, full.digest, '存储模式进摘要：两种模式不能撞成同一个哈希')

  // 只在整数帧查询，奇数步距下按真实分数对照。
  const a = table.poseAt(0).find((e) => e.id === 'kart')!.position
  const b = table.poseAt(table.stride).find((e) => e.id === 'kart')!.position
  const f = Math.floor(table.stride / 2)
  const mid = table.poseAt(f).find((e) => e.id === 'kart')!.position
  assert.ok(Math.abs(mid[2] - (a[2] + ((b[2] - a[2]) * f) / table.stride)) < 1e-4, 'mid=' + mid[2])

  assert.throws(
    () => bake(spec, { maxTableFloats: 7 }),
    (err: unknown) => (err as SceneDocError).code === 'E_GAME_BAKE_BUDGET'
  )
})

test('vehicle replay budgets reserve the final row before selecting a sparse stride', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const row = estimateTable(1, ENTITIES.length).floats
  for (const [durationFrames, slots, expectedStride] of [
    [4, 2, 3],
    [8, 4, 3]
  ] as const) {
    const dense = bake(spec, { durationFrames })
    const sparse = bake(spec, { durationFrames, maxTableFloats: slots * row })
    assert.equal(sparse.mode, 'keyframe')
    assert.equal(sparse.stride, expectedStride)
    assert.equal(sparse.floatsStored, slots * row)
    // Read backwards first so the final clipped row cannot be reconstructed
    // by an incremental reader or replaced with the preceding sample.
    for (const frame of [durationFrames - 1, 0, expectedStride, durationFrames - 1])
      assert.deepEqual(sparse.poseAt(frame), dense.poseAt(frame))
  }
  assert.throws(() => bake(spec, { durationFrames: 4, maxTableFloats: 2 * row - 1 }), {
    code: 'E_GAME_BAKE_BUDGET'
  })
})

test('车辆世界速度包含朝向、侧滑与悬架，字节与全部浮点通道一致', () => {
  const spec = specOf(
    gameDoc({
      vehicle: vehicle({ grip: 0.3, start: { position: [0, 2, 0], heading: 40 } }),
      inputs: [
        { frame: 0, action: 'throttle', value: 1 },
        { frame: 0, action: 'steer', value: 1 }
      ]
    })
  )
  const table = bake(spec)
  const [vx, vy, vz] = table.worldVelocityAt(5)
  const pose = (f: number) => table.poseAt(f).find((e) => e.id === 'kart')!
  const h = pose(5).rotation[1]
  assert.ok(Math.abs(vx * Math.cos(h) - vz * Math.sin(h)) > 0.001)
  assert.ok(vy < 0)
  for (const [i, v] of [vx, vy, vz].entries())
    assert.ok(Math.abs(v - (pose(5).position[i]! - pose(4).position[i]!) * 24) < 1e-5)
  assert.equal(table.bytesStored, 240 * (18 + 3 + 5) * 4)
  const chase = { ...spec, camera: { mode: 'chase' as const, distance: 5, height: 2, lookAhead: 2, damping: 0 } }
  const full = bake(chase)
  assert.equal(full.bytesStored, 240 * ((18 + 3 + 5 + 6) * 4 + 1))
  assert.equal(full.bytesStored, estimateTable(240, 3, true).bytes)
  assert.notEqual(
    full.digest,
    bake({ ...chase, inputs: [...spec.inputs, { frame: 0, action: 'camera', value: 1 }] }).digest
  )
})

test('UT-SCENE-18 AI：航点 + 前瞻 + 速度剖面让车沿中心线前进，转向始终在值域内', () => {
  const spec = specOf(
    gameDoc({
      ai: {
        waypoints: [
          [0, 0, 0],
          [20, 0, 0],
          [20, 0, 20],
          [0, 0, 20]
        ],
        targetSpeed: 15,
        speeds: [15, 8, 15, 8],
        lookahead: 6
      }
    })
  )
  // Measure lane following without a collider blocking a waypoint. The
  // driver is not an obstacle planner; the contact path is tested separately.
  const table = bake(spec, { entities: [ENTITIES[0]!] })
  const end = table.hudAt(239)
  // Progress wraps at the finish, so check points over the whole run.
  assert.ok(Array.from({ length: 240 }, (_, f) => table.hudAt(f).progress).some((progress) => progress > 0.75))
  assert.ok(end.speedMs > 1, 'speed=' + end.speedMs)
  for (const f of [30, 60, 120, 200]) {
    const s = table.hudAt(f).steering
    assert.ok(s >= -1 && s <= 1, 'steering ' + s + ' at ' + f)
  }
})

test('UT-SCENE-19 HUD 是「帧号 → 数值」的纯函数', () => {
  const spec = specOf(
    gameDoc({
      ai: {
        waypoints: [
          [0, 0, 0],
          [15, 0, 15],
          [30, 0, 0]
        ],
        targetSpeed: 12,
        lookahead: 5
      }
    })
  )
  const table = bake(spec)
  const a = table.hudAt(120)
  const b = table.hudAt(120)
  assert.deepEqual(a, b)
  assert.ok(Math.abs(a.speedKmh - a.speedMs * 3.6) < 1e-6)
  assert.ok(a.progress >= 0 && a.progress <= 1)
  assert.ok(a.nitro >= 0 && a.nitro <= 1)
  // 只由帧号决定：先取第 200 帧再取第 120 帧，结果不变
  table.hudAt(200)
  assert.deepEqual(table.hudAt(120), a)
})

test('UT-SCENE-20 声明式碰撞体拦停：车不会穿过障碍，撞击后速度下降', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const entities: BakeEntityInput[] = [
    {
      id: 'kart',
      position: [0, 0.45, 0],
      rotation: [0, 0, 0],
      motion: 'dynamic',
      collider: { shape: 'box', size: [1.8, 0.8, 3] }
    },
    {
      id: 'wall',
      position: [0, 0.5, 8],
      rotation: [0, 0, 0],
      motion: 'static',
      collider: { shape: 'box', size: [2, 1, 2] }
    }
  ]
  const table = bake(spec, { entities, durationFrames: 120 })
  const kart = table.poseAt(120 - 1).find((e) => e.id === 'kart')!
  const r = Math.hypot(0.9, 1.5) + Math.hypot(1, 1)
  assert.ok(
    kart.position[2] < 8 - r + 0.05,
    'z=' + kart.position[2] + ' must stay outside the wall (limit ' + (8 - r) + ')'
  )
  assert.ok(table.speedAt(119) < (4200 / 240) * 0.6, 'speed after impact = ' + table.speedAt(119))
})

test('UT-SCENE-21 视角切换：camera 事件在场景轨与烘焙跟随轨之间切换', () => {
  const spec = specOf(
    gameDoc({
      inputs: [
        { frame: 0, action: 'camera', value: 0 },
        { frame: 60, action: 'camera', value: 1 }
      ],
      camera: { mode: 'chase', distance: 6, height: 3, lookAhead: 4, damping: 0 }
    })
  )
  const table = bake(spec, { durationFrames: 120 })
  assert.equal(table.cameraAt(30).kind, 'scene')
  const chase = table.cameraAt(90)
  assert.equal(chase.kind, 'chase')
  const kart = table.poseAt(90).find((e) => e.id === 'kart')!
  if (chase.kind === 'chase') {
    // 跟随轨在车后 distance 处、高 height
    const dx = chase.position[0] - kart.position[0]
    const dz = chase.position[2] - kart.position[2]
    assert.ok(Math.abs(Math.hypot(dx, dz) - 6) < 0.2, 'horizontal distance ' + Math.hypot(dx, dz))
    assert.ok(Math.abs(chase.position[1] - (kart.position[1] + 3)) < 0.2)
  }
})

test('UT-SCENE-22 场景文档携带 game 段：引用完整性在校验期可判（构造期不需要 three）', () => {
  const scene = {
    units: 'm',
    terrain: {
      size: [40, 40],
      segments: 16,
      heightScale: 2,
      seed: 3,
      colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
    },
    sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 20, azimuth: 45 } },
    lights: [{ id: 'sun', type: 'sun', direction: [0.4, 0.8, 0.3] }],
    entities: [
      {
        id: 'kart',
        model: 'kart',
        transform: { position: [0, 0.45, 0] },
        physics: { motion: 'dynamic', collider: { shape: 'box', size: [1.8, 0.8, 3] } }
      }
    ],
    camera: { type: 'fixed', position: [0, 4, -8], lookAt: [0, 0, 0] },
    timeline: { durationFrames: 240 },
    game: { vehicle: vehicle(), inputs: [{ frame: 0, action: 'throttle', value: 1 }] }
  }
  const normalized = validateSceneDoc(scene)
  assert.equal(normalized.game?.vehicle.entity, 'kart')
  assert.equal(normalized.game?.inputs.length, 1)

  // 引用不存在的实体 → 校验期就拒绝（不是等到渲染）
  const broken = { ...scene, game: { vehicle: vehicle({ entity: 'ghost' }), inputs: [] } }
  assert.throws(
    () => validateSceneDoc(broken),
    (err: unknown) => (err as SceneDocError).code === 'E_GAME_REF_MISSING'
  )
  // 静态实体当车辆 → 拒绝（烘焙驱动静态实体等于改场景语义）
  const staticKart = {
    ...scene,
    entities: [
      {
        id: 'kart',
        model: 'kart',
        transform: { position: [0, 0.45, 0] },
        physics: { motion: 'static', collider: { shape: 'box', size: [1.8, 0.8, 3] } }
      }
    ]
  }
  assert.throws(
    () => validateSceneDoc(staticKart),
    (err: unknown) => (err as SceneDocError).code === 'E_GAME_VEHICLE_MOTION'
  )
})

test('UT-SCENE-23 橡皮筋与不可用档位：显式拒绝而不是静默忽略', () => {
  assert.throws(
    () =>
      specOf(
        gameDoc({
          ai: {
            waypoints: [
              [0, 0, 0],
              [10, 0, 10]
            ],
            targetSpeed: 10,
            lookahead: 5,
            rubberBand: 0.2
          }
        })
      ),
    (err: unknown) => (err as SceneDocError).code === 'E_GAME_RUBBER_BAND_NOT_IMPLEMENTED'
  )
  // 0 = 关，可用
  const ok = specOf(
    gameDoc({
      ai: {
        waypoints: [
          [0, 0, 0],
          [10, 0, 10]
        ],
        targetSpeed: 10,
        lookahead: 5,
        rubberBand: 0
      }
    })
  )
  assert.equal(ok.ai?.rubberBand, 0)
})

test('地形尺寸、配色和输出帧率更新只重算真实车辆读取的输入', async () => {
  const bindVehicle = bindDomain(domains.motion, THREE).vehicle
  type VehicleFrame = Parameters<Parameters<typeof bindVehicle>[2]>[0]
  const spec = specOf(gameDoc({ vehicle: vehicle({ start: { position: [1, 0.45, 1], heading: 0 } }) }))
  function terrain(width: number, tint = 'color.muted') {
    return heightFieldOf({
      size: [width, width],
      segments: 8,
      heightScale: 2,
      seed: 17,
      colorBand: { low: tint, mid: tint, high: tint }
    })
  }
  function fixture(initialWidth: number, initialFps: number, reverse = false) {
    const scheduler = createDomainScheduler()
    const counts = { vehicle: 0, unrelated: 0 }
    let latest: VehicleFrame | undefined
    let scenery: unknown
    const scenerySeed = deriveInstanceSeed(7, 'scenery')
    const unrelated: ResolvedDomainNode = {
      identity: { instancePath: 'scenery', objectId: 'ground', resultName: 'heights' },
      inputVersion: 'static terrain',
      cache: { seed: scenerySeed, units: 'm', assets: [], stepSeconds: null, solverVersion: 'terrain-v1' },
      dependencies: [],
      control: [],
      window: { fromSeconds: 0, toSeconds: 2 },
      execution: {
        level: 'L0',
        prepare() {
          counts.unrelated++
          return heightFieldOf({
            size: [4, 4],
            segments: 2,
            heightScale: 1,
            seed: scenerySeed,
            colorBand: { low: 'color.muted', mid: 'color.muted', high: 'color.muted' }
          }).heights
        }
      }
    }
    function registerVehicle(width: number, fps: number, tint?: string) {
      let node!: ResolvedDomainNode
      bindVehicle(
        {
          instancePath: 'race',
          clock: { fps, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: fps * 2 },
          domain: {
            add(value: ResolvedDomainNode) {
              node = value
            }
          }
        },
        mountedFixture(spec, terrain(width, tint)),
        (frame) => {
          latest = frame
        }
      )
      const execution = node.execution
      assert.equal(execution.level, 'L2')
      return {
        ...node,
        execution: {
          ...execution,
          bake: (...args: Parameters<typeof execution.bake>) => {
            counts.vehicle++
            return execution.bake(...args)
          }
        }
      }
    }
    let next = registerVehicle(initialWidth, initialFps)
    let view: Awaited<ReturnType<typeof scheduler.prepare>>
    async function prepare() {
      view = await scheduler.prepare(reverse ? [next, unrelated] : [unrelated, next])
    }
    return {
      counts,
      prepare,
      async update(node: ResolvedDomainNode) {
        next = node as typeof next
        await prepare()
      },
      dispose: () => scheduler.dispose(),
      registerVehicle,
      sample() {
        view.sample(
          1.5,
          (values) => values,
          (values) => {
            latest = values[view.identities.findIndex(({ instancePath }) => instancePath === 'race')] as VehicleFrame
            scenery = values[view.identities.findIndex(({ instancePath }) => instancePath === 'scenery')]
          },
          true
        )
        assert.ok(latest)
        return { vehicle: latest, scenery }
      }
    }
  }

  const warm = fixture(8, 24)
  const resizedCold = fixture(16, 24, true)
  const fpsCold = fixture(16, 48, true)
  try {
    const a = terrain(8)
    const b = terrain(16)
    assert.deepEqual(a.heights, b.heights)
    assert.notEqual(a.heightAt(1, 1), b.heightAt(1, 1))
    await warm.prepare()
    const initial = warm.sample()
    await resizedCold.prepare()
    const resized = resizedCold.sample()
    assert.notEqual(resized.vehicle.root.position[1], initial.vehicle.root.position[1])
    await warm.update(warm.registerVehicle(16, 24))
    assert.deepEqual(warm.sample(), resized)
    assert.equal(warm.sample().scenery, initial.scenery)
    assert.deepEqual(warm.counts, { vehicle: 2, unrelated: 1 })
    await warm.update(warm.registerVehicle(16, 24, 'color.accent'))
    assert.deepEqual(warm.sample(), resized)
    assert.deepEqual(warm.counts, { vehicle: 2, unrelated: 1 })
    await fpsCold.prepare()
    await warm.update(warm.registerVehicle(16, 48))
    assert.deepEqual(warm.sample(), fpsCold.sample())
    assert.equal(warm.sample().scenery, initial.scenery)
    assert.deepEqual(warm.counts, { vehicle: 3, unrelated: 1 })
  } finally {
    await Promise.all([warm.dispose(), resizedCold.dispose(), fpsCold.dispose()])
  }
})

test('车辆步进不能把不有限的地面求值写进渲染表', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  let calls = 0
  assert.throws(() => bake(spec, { durationFrames: 4, heightAt: () => (++calls > 12 ? NaN : 0) }), {
    code: 'E_GAME_STEP_STATE'
  })
})

test('固定步状态拆分保留已有生产路径的完整表字节', () => {
  const spec = specOf(
    gameDoc({
      vehicle: vehicle({ drag: 0.18, grip: 0.63, start: { position: [0, 0.45, 0], heading: 7 } }),
      camera: { mode: 'chase', distance: 7, height: 3, lookAhead: 4, damping: 0.36 },
      inputs: [
        { frame: 0, action: 'throttle', value: 0.85 },
        { frame: 0, action: 'camera', value: 1 },
        { frame: 8, action: 'steer', value: 0.46 },
        { frame: 15, action: 'nitro', value: 1 },
        { frame: 31, action: 'steer', value: -0.4 },
        { frame: 39, action: 'brake', value: 0.6 },
        { frame: 44, action: 'nitro', value: 0 }
      ]
    })
  )
  const heightAt = (x: number, z: number) => x * 0.08 + Math.sin(z / 3) * 0.16
  const digests = [24, 60].map((fps) => bake(spec, { fps, durationFrames: 64, heightAt }).digest)
  // Measured first on the untouched renderer so extraction cannot silently change the trajectory.
  assert.deepEqual(digests, ['588b4703', 'a0095f17'])
})

test('车辆单步从独立保存的前态恢复，失败不发布状态，分叉不回写前缀', () => {
  const spec = specOf(gameDoc({ vehicle: vehicle({ drag: 0.15, grip: 0.56 }) }))
  const initial = Object.freeze(initialVehicleMotion(spec.vehicle))
  const model = {
    vehicle: spec.vehicle,
    dt: 1 / 24,
    ground: (x: number, z: number) => x / 30 + Math.sin(z / 3) / 9,
    collisionCircles: [{ x: 0.2, z: 4, radius: 1.1 }]
  }
  const adopted = (index: number) => ({
    throttle: 0.75,
    brake: index > 40 ? 0.7 : 0,
    steer: index > 15 ? 0.23 : -0.12,
    nitro: index > 12 && index < 29 ? 1 : 0
  })
  const history = [initial]
  for (let i = 0; i < 52; i++) history.push(Object.freeze(advanceVehicleMotion(history[i]!, adopted(i), model)))
  const boundary = 28
  const value = JSON.stringify(history[boundary])
  const branch = Object.freeze(JSON.parse(value)) as typeof initial
  assert.throws(() => advanceVehicleMotion(branch, adopted(boundary), { ...model, ground: () => NaN }), {
    code: 'E_GAME_STEP_STATE'
  })
  assert.equal(JSON.stringify(branch), value)
  assert.equal(JSON.stringify(history[boundary]), value)
  const version = 'demo-owned-motion-inputs'
  const checkpoints = [{ version, step: boundary, state: branch }]
  const serializedBytes = new TextEncoder().encode(JSON.stringify(checkpoints)).length
  const replay = {
    version,
    initial,
    checkpoints,
    maxCheckpointBytes: serializedBytes,
    maxReplaySteps: 52 - boundary,
    budgetMs: 2000,
    step: (state: typeof initial, i: number) => advanceVehicleMotion(state, adopted(i), model)
  }
  for (let target = boundary; target <= 52; target++) {
    const restored = replayDomainCheckpoint({ ...replay, targetStep: target })
    assert.deepEqual(restored.value, history[target])
    assert.equal(restored.record.replaySteps, target - boundary)
    assert.equal(restored.record.checkpointBytes, serializedBytes)
  }
  assert.throws(
    () => replayDomainCheckpoint({ ...replay, version: 'changed-inputs', targetStep: 52 }),
    /E_DOMAIN_CHECKPOINT_STEPS/
  )
  const alternate = advanceVehicleMotion(JSON.parse(value), { ...adopted(boundary), steer: -1 }, model)
  assert.notDeepEqual(alternate, history[boundary + 1])
  assert.equal(JSON.stringify(history[boundary]), value)
})

test('载具无法同时满足既有碰撞约束时不提交相互穿入的步末状态', () => {
  const spec = specOf(gameDoc())
  const initial = Object.freeze(initialVehicleMotion(spec.vehicle))
  const input = { throttle: 0, brake: 0, steer: 0, nitro: 0 }
  const first = { x: -0.5, z: 0, radius: 1 }
  const second = { x: 1.1, z: 0, radius: 1 }
  const model = { vehicle: spec.vehicle, dt: 1 / 24, ground: () => 0, collisionCircles: [first, second] }
  // Correcting the first moves the center to 0.5; correcting the second
  // then puts it at about 0.1, inside the first one again.
  assert.throws(() => advanceVehicleMotion(initial, input, model), {
    code: 'E_GAME_STEP_CONTACT_CONFLICT'
  })
  assert.equal(initial.x, 0)
  const resolvable = advanceVehicleMotion(initial, input, { ...model, collisionCircles: [first] })
  assert.equal(resolvable.x, 0.5)
  const separated = advanceVehicleMotion(initial, input, {
    ...model,
    collisionCircles: [first, { x: 4, z: 0, radius: 1 }]
  })
  assert.deepEqual(separated, resolvable)
})

test('车辆渲染表拒绝本来有限但无法写进 Float32 的实体姿态', () => {
  const spec = specOf(gameDoc())
  const entities = ENTITIES.map((entity) =>
    entity.id === 'arch' ? { ...entity, position: [1e40, 2, -4] as [number, number, number] } : entity
  )
  assert.throws(() => bake(spec, { durationFrames: 2, entities }), { code: 'E_GAME_FRAME_CHANNEL' })
})

test('机位最后校验失败不会写入已经准备好的车辆帧，重试提交完整一行', () => {
  const targets = {
    poses: new Float32Array(12),
    velocity: new Float32Array(6),
    scalars: Array.from({ length: 5 }, () => new Float32Array(2)),
    camera: new Float32Array(12)
  }
  const view = () => structuredClone(targets)
  const valid = {
    poses: new Float32Array([1, 2, 3, 4, 5, 6]),
    velocity: [7, 8, 9],
    scalars: [10, 11, 12, 13, 14],
    camera: [15, 16, 17, 18, 19, 20]
  }
  commitVehicleFrame(0, targets, valid)
  const before = view()
  assert.throws(() => commitVehicleFrame(1, targets, { ...valid, camera: [15, 16, 17, 18, 19, 1e40] }), {
    code: 'E_GAME_FRAME_CHANNEL'
  })
  assert.deepEqual(view(), before)
  commitVehicleFrame(1, targets, valid)
  assert.deepEqual([...targets.poses.subarray(6)], [...valid.poses])
  assert.deepEqual([...targets.velocity.subarray(3)], valid.velocity)
  assert.deepEqual(
    targets.scalars.map((channel) => channel[1]),
    valid.scalars
  )
  assert.deepEqual([...targets.camera.subarray(6)], valid.camera)
})

test('车辆真实采用的转向符号在检查点恢复后不丢失', () => {
  const spec = specOf(gameDoc())
  const initial = initialVehicleMotion(spec.vehicle)
  const adopted = { throttle: 0.3, brake: 0, steer: -0, nitro: 0 }
  const model = { vehicle: spec.vehicle, dt: 1 / 24, ground: () => 0, collisionCircles: [] }
  const previous = advanceVehicleMotion(initial, adopted, model)
  assert.ok(Object.is(previous.steerNow, -0))
  const recovered = replayDomainCheckpoint({
    version: 'signed-steering',
    initial,
    targetStep: 1,
    checkpoints: [{ version: 'signed-steering', step: 1, state: previous }],
    maxCheckpointBytes: 2048,
    maxReplaySteps: 0,
    budgetMs: 2000,
    step: () => {
      throw new Error('already complete')
    }
  })
  assert.ok(Object.is(recovered.value.steerNow, -0))
  assert.equal(Math.atan2(recovered.value.steerNow, -1), -Math.PI)
  const oldByteCount = new TextEncoder().encode(
    JSON.stringify([{ version: 'signed-steering', step: 1, state: previous }])
  ).byteLength
  assert.equal(recovered.record.checkpointBytes, oldByteCount + 1)
  const codec = new URL('../../../packages/engine/authoring/src/levels.ts', import.meta.url)
  const serialized = encodeCheckpointJson({ state: previous, sample: [-0, 0], label: '驾驶' })
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { replayDomainCheckpoint } from ${JSON.stringify(codec.href)}
      const snapshot = JSON.parse(process.argv[1])
      const restored = replayDomainCheckpoint({
        version:'fresh',initial:snapshot.state,targetStep:1,
        checkpoints:[{version:'fresh',step:1,state:snapshot.state}],
        maxCheckpointBytes:2048,maxReplaySteps:0,budgetMs:2000,step:()=>{throw Error('already complete')}
      })
      process.stdout.write(JSON.stringify([Object.is(restored.value.steerNow,-0), Object.is(snapshot.sample[0],-0), Object.is(snapshot.sample[1],0), snapshot.label]))
    `,
      serialized
    ],
    { encoding: 'utf8' }
  )
  assert.deepEqual(JSON.parse(output), [true, true, true, '驾驶'])
})

test('车辆输入可从远处检查点直接定位，值为零仍接管对应通道', () => {
  const finalStep = 10_000_000_000
  const records = [
    { frame: 15, action: 'throttle', value: 0.5 },
    { frame: finalStep, action: 'throttle', value: 0 },
    { frame: 4, action: 'steer', value: -0 },
    { frame: 15, action: 'throttle', value: 0.75 }
  ] as const
  const { at, overrides } = prepareVehicleInput(records, finalStep + 1)
  assert.equal(at('throttle', finalStep), 0)
  assert.equal(at('throttle', 14), undefined)
  assert.equal(at('throttle', finalStep - 1), 0.75)
  assert.equal(at('steer', 3), undefined)
  assert.ok(Object.is(at('steer', finalStep), -0))
  assert.deepEqual(overrides, [{ frame: 15, action: 'throttle', from: 0.5, to: 0.75 }])
})

test('a late camera window adopts the prevailing cut, not expired or excluded cuts', () => {
  const base = 10_000_000
  const timeline = prepareVehicleInput(
    [
      { frame: base + 2, action: 'camera', value: 0 },
      { frame: base - 11, action: 'camera', value: 0 },
      { frame: base, action: 'camera', value: 1 },
      { frame: base + 4, action: 'camera', value: 1 },
      { frame: base + 7, action: 'camera', value: 1 }
    ],
    base + 10
  )
  assert.deepEqual([...timeline.cameraTrack(base + 1, base + 4)], [1, 0, 0])
  assert.deepEqual([...timeline.cameraTrack(base, base + 5)], [1, 1, 0, 0, 1])
  assert.deepEqual([...timeline.cameraTrack(base - 13, base - 11)], [0, 0])
  assert.deepEqual([...timeline.cameraTrack(base + 7, base + 10)], [1, 1, 1])
})

test('dense signed zero retains the original interpolation at zero and terminal slots', () => {
  const entities = [
    ...ENTITIES,
    { ...ENTITIES[1]!, id: 'signed-position', position: [-0, 1, 120] as [number, number, number] }
  ]
  const spec = specOf(gameDoc())
  const row = (frame: number, durationFrames: number) =>
    bake(spec, { durationFrames, entities })
      .poseAt(frame)
      .find(({ id }) => id === 'signed-position')!.position[0]
  assert.ok(Object.is(row(-0, 2), -0), 'negative zero at a dense row with a successor')
  assert.ok(Object.is(row(+0, 2), +0), 'positive zero at the same dense row')
  assert.ok(Object.is(row(1, 2), +0), 'terminal row has no interpolation')
  assert.ok(Object.is(row(-0, 1), +0), 'singleton row has no interpolation')
})

test('exposed entity IDs cannot add, remove or relabel stored pose rows', () => {
  const table = bake(specOf(gameDoc()), { durationFrames: 3 })
  const expected = table.poseAt(1)
  table.entityIds.splice(0, 2)
  assert.deepEqual(table.poseAt(1), expected)
  table.entityIds.push('foreign', 'fake', 'unbound', 'extra')
  assert.deepEqual(table.poseAt(1), expected)
})

test('an adopted vehicle row reads the same state, HUD and camera as the prepared window in arbitrary order', () => {
  const durationFrames = 72
  const spec = specOf(
    gameDoc({
      camera: { mode: 'chase', distance: 7, height: 3, lookAhead: 5, damping: 0.47 },
      inputs: [
        { frame: 41, action: 'steer', value: -0 },
        { frame: 0, action: 'throttle', value: 0.75 },
        { frame: 36, action: 'camera', value: 1 },
        { frame: 61, action: 'camera', value: 0 },
        { frame: 42, action: 'steer', value: 0.35 }
      ]
    })
  )
  const entities = [...ENTITIES, ...Array.from({ length: 48 }, (_, i) => ({ ...ENTITIES[1]!, id: 'stationary-' + i }))]
  const opts = {
    spec,
    entities,
    clock: createDomainClock({
      fps: 120,
      projectSeconds: 0,
      instanceStartFrame: 0,
      validFrames: durationFrames,
      localFrame: 0
    }),
    sourceClock: { authoredFps: 120, physicsFps: 53, maxStepsPerOutputFrame: 1 }
  }
  const whole = prepareGame(opts)
  const prefix = bakeGameWindow(opts, { from: 0, to: 50 })
  const recovered = prepareGame(opts, { from: 50, to: durationFrames, checkpoints: [prefix.checkpoint] })
  const cold = prepareGame(opts, { from: 50, to: durationFrames, recoverPrefix: true })
  assert.ok(recovered.steps < cold.steps)
  assert.equal(recovered.table.digest, cold.table.digest)
  assert.equal(recovered.checkpoint.inputPrefix, cold.checkpoint.inputPrefix)
  assert.equal(
    recovered.checkpoint.inputPrefix,
    JSON.stringify([
      { frame: 41, action: 'steer', value: { negativeZero: true } },
      { frame: 0, action: 'throttle', value: 0.75 },
      { frame: 42, action: 'steer', value: 0.35 }
    ])
  )
  for (const frame of [71, 50, 62, 61, 60, 51, 50]) {
    const { table } = whole
    const expected = {
      pose: table.poseAt(frame).find(({ id }) => id === 'kart'),
      velocity: table.worldVelocityAt(frame),
      camera: table.cameraAt(frame),
      hud: table.hudAt(frame),
      spin: table.wheelSpinAt(frame)
    }
    assert.deepEqual(recovered.readVehicleFrame(frame), expected)
    assert.deepEqual(cold.readVehicleFrame(frame), expected)
  }
  assert.throws(() => recovered.readVehicleFrame(49), { code: 'E_GAME_WINDOW_MISS' })
  assert.throws(() => recovered.readVehicleFrame(50.5), { code: 'E_GAME_SUBFRAME' })
  assert.throws(() => recovered.readVehicleFrame(durationFrames), { code: 'E_GAME_WINDOW_MISS' })
})

test('车辆实烘焙：乱序记录不改变输入持有边界，结束后不读取未来输入', () => {
  const ordered = specOf(
    gameDoc({
      camera: { mode: 'chase', distance: 6, height: 3, lookAhead: 4, damping: 0.6 },
      inputs: [
        { frame: 1, action: 'throttle', value: 0.7 },
        { frame: 4, action: 'camera', value: 1 },
        { frame: 7, action: 'throttle', value: 0 },
        { frame: 8, action: 'camera', value: 0 }
      ]
    })
  )
  const baseline = bake(ordered, { durationFrames: 12 })
  const reversed = bake(
    { ...ordered, inputs: [...ordered.inputs].reverse().concat({ frame: 100, action: 'throttle', value: 1 }) },
    { durationFrames: 12 }
  )
  assert.equal(reversed.digest, baseline.digest)
  assert.equal(reversed.speedAt(1), 0)
  assert.ok(reversed.speedAt(2) > 0)
  assert.equal(reversed.speedAt(8), reversed.speedAt(7))
  assert.equal(reversed.cameraAt(3).kind, 'scene')
  assert.equal(reversed.cameraAt(4).kind, 'chase')
  assert.equal(reversed.cameraAt(8).kind, 'scene')
})

test('车辆按已提交窗口续算；下一窗口从真实输入边界开始，独立比较各读出通道', () => {
  const durationFrames = 69
  const spec = specOf(
    gameDoc({
      vehicle: vehicle({ drag: 0.25, grip: 0.66 }),
      ai: {
        waypoints: [
          [0, 0, 0],
          [3, 0, 14],
          [-4, 0, 17]
        ],
        targetSpeed: 8,
        lookahead: 3
      },
      camera: { mode: 'chase', distance: 7, height: 3, lookAhead: 5, damping: 0.5 },
      inputs: [
        { frame: 1, action: 'camera', value: 1 },
        { frame: 16, action: 'steer', value: 0.4 },
        { frame: 19, action: 'nitro', value: 1 },
        { frame: 20, action: 'throttle', value: 0 },
        { frame: 39, action: 'nitro', value: 0 },
        { frame: 46, action: 'camera', value: 0 },
        { frame: 52, action: 'camera', value: 1 }
      ]
    })
  )
  const clock = { fps: 24, projectSeconds: 2, instanceStartFrame: 48, localFrame: 0, validFrames: durationFrames }
  const heightAt = (x: number, z: number) => Math.sin(x * 0.3 + z * 0.1) * 0.15
  const opts = { clock, spec, entities: ENTITIES, heightAt }
  const reference = bakeGame(opts)
  const terrainVersion = 'fixture-height-v1'
  const initial = bakeGameWindow(opts, { from: 0, to: 20, terrainVersion })
  const persisted = JSON.stringify(initial.checkpoint)
  let groundCalls = 0
  const continuedOpts = {
    ...opts,
    entities: [...ENTITIES].reverse(),
    heightAt(x: number, z: number) {
      groundCalls++
      return heightAt(x, z)
    }
  }
  const continued = bakeGameWindow(continuedOpts, {
    from: 20,
    to: durationFrames,
    terrainVersion,
    checkpoints: [JSON.parse(persisted)]
  })
  assert.equal(groundCalls, (durationFrames - 20) * (4 + 8) + 4, 'continued generation did not re-run the prefix')
  assert.equal(continued.table.framesStored, durationFrames - 20)
  assert.equal(initial.table.framesStored, 20)
  assert.equal(initial.table.bytesStored + continued.table.bytesStored, reference.bytesStored)
  const inspect = (table: ReturnType<typeof bakeGame>, frame: number) => [
    table.poseAt(frame),
    table.worldVelocityAt(frame),
    table.hudAt(frame),
    table.cameraAt(frame),
    table.wheelSpinAt(frame)
  ]
  for (const frame of [68, 0, 19, 52, 46, 21, 20, 1, 68]) {
    assert.deepEqual(inspect((frame < 20 ? initial : continued).table, frame), inspect(reference, frame))
  }
  assert.equal(
    groundCalls,
    (durationFrames - 20) * (4 + 8) + 4,
    'seeking the prepared window does not advance simulation'
  )
  assert.throws(() => continued.table.cameraAt(19), { code: 'E_GAME_WINDOW_MISS' })
  assert.throws(() => initial.table.poseAt(20), { code: 'E_GAME_WINDOW_MISS' })
  const restart = { from: 20, to: durationFrames, terrainVersion, checkpoints: [initial.checkpoint] }
  assert.throws(() => bakeGameWindow(continuedOpts, { ...restart, terrainVersion: 'height-v2' }), {
    code: 'E_GAME_WINDOW_CHECKPOINT'
  })
  assert.throws(() => bakeGameWindow(continuedOpts, { ...restart, from: 21 }), { code: 'E_GAME_WINDOW_CHECKPOINT' })
  assert.throws(() => bakeGameWindow({ ...continuedOpts, clock: { ...clock, fps: 48 } }, restart), {
    code: 'E_GAME_WINDOW_CHECKPOINT'
  })
  assert.throws(
    () =>
      bakeGameWindow(
        { ...continuedOpts, maxTableFloats: 10 },
        {
          ...restart,
          get checkpoints(): never {
            throw new Error('capacity refusal must not touch checkpoint candidates')
          }
        }
      ),
    { code: 'E_GAME_BAKE_BUDGET' }
  )
  assert.equal(groundCalls, (durationFrames - 20) * (4 + 8) + 4, 'refused histories do not begin solving')
  const tailSpec = { ...spec, inputs: [...spec.inputs, { frame: 20, action: 'steer' as const, value: -0.6 }] }
  const fullTail = bakeGame({ ...opts, spec: tailSpec })
  const recoveredTail = bakeGameWindow({ ...opts, spec: tailSpec }, restart)
  assert.notDeepEqual(inspect(fullTail, 22), inspect(reference, 22), 'an unconsumed boundary input changes the tail')
  assert.deepEqual(inspect(recoveredTail.table, 68), inspect(fullTail, 68))
  assert.throws(
    () =>
      bakeGameWindow(
        { ...opts, spec: { ...spec, inputs: [...spec.inputs, { frame: 19, action: 'steer', value: -0.6 }] } },
        restart
      ),
    { code: 'E_GAME_WINDOW_CHECKPOINT' }
  )
  assert.equal(JSON.stringify(initial.checkpoint), persisted)

  const gameModule = new URL('../../../packages/engine/scene3d/src/game-doc.ts', import.meta.url)
  const coldRead = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { readFileSync } from 'node:fs'
      import { bakeGameWindow, prepareGame } from ${JSON.stringify(gameModule.href)}
      const input = JSON.parse(readFileSync(0, 'utf8'))
      let calls = 0
      const {table} = bakeGameWindow({
        ...input.opts,
        heightAt(x,z) { calls++; return Math.sin(x * 0.3 + z * 0.1) * 0.15 }
      }, input.restart)
      const frames = input.frames.map((f) => [table.poseAt(f), table.worldVelocityAt(f), table.hudAt(f), table.cameraAt(f), table.wheelSpinAt(f)])
      process.stdout.write(JSON.stringify({calls, frames}))
      `
    ],
    {
      input: encodeCheckpointJson({ opts: { spec, entities: ENTITIES, clock }, restart, frames: [68, 20, 46, 68] }),
      encoding: 'utf8'
    }
  )
  const expected = [68, 20, 46, 68].map((frame) => inspect(reference, frame))
  assert.deepEqual(JSON.parse(coldRead), { calls: groundCalls, frames: JSON.parse(JSON.stringify(expected)) })
})

test('宿主 L2 车辆只读捕获窗口，并在绝对帧使用真实局部源时间', async () => {
  const fps = 24,
    instanceStartFrame = 37,
    validFrames = 17
  const spec = specOf(
    gameDoc({
      camera: { mode: 'chase', distance: 7, height: 3, lookAhead: 5, damping: 0.5 },
      inputs: [
        { frame: 0, action: 'throttle', value: 0.8 },
        { frame: 6, action: 'steer', value: 0.7 },
        { frame: 7, action: 'camera', value: 1 }
      ]
    })
  )
  const built = mountedFixture(spec)
  type Receipt = { checkpoint: VehicleCaptureCheckpoint; steps: number }
  type Sample = Parameters<Parameters<ReturnType<typeof bindVehicleMotion>>[2]>[0]
  const make = (
    range?: { from: number; to: number; checkpoints?: readonly VehicleCaptureCheckpoint[] },
    name = 'race',
    ownerKey = 'installed-author-vehicle'
  ) => {
    const mount = createDomainMount([])
    const receipts: Receipt[] = []
    let seen: Sample | null = null
    bindVehicleMotion(
      THREE,
      range
        ? (instancePath, objectId) => {
            assert.equal(instancePath, name)
            assert.equal(objectId, 'kart')
            return { ...range, stage: (checkpoint, steps) => receipts.push({ checkpoint, steps }) }
          }
        : undefined,
      { worldKey: 'declared-world', bindings: [{ instancePath: name, ownerKey }] }
    )(
      {
        instancePath: name,
        clock: { fps, projectSeconds: instanceStartFrame / fps, instanceStartFrame, localFrame: 0, validFrames },
        domain: mount.forInstance(name)
      },
      built,
      (sample) => {
        seen = sample
      }
    )
    return {
      mount,
      receipts,
      draw(localFrame: number) {
        seen = null
        mount.sample((instanceStartFrame + localFrame) / fps)
        return seen as Sample | null
      }
    }
  }
  const baseline = make()
  const initial = make({ from: 0, to: 7 })
  const candidates = [baseline, initial]
  try {
    const baselinePreparation = await baseline.mount.prepare()
    const initialPreparation = await initial.mount.prepare()
    assert.equal(baselinePreparation.records[0]!.checkpoint, undefined)
    assert.equal(initialPreparation.records[0]!.checkpoint?.checkpointBytes, 0)
    assert.equal(initialPreparation.records[0]!.checkpoint?.replaySteps, 7)
    const [receipt] = initial.receipts
    assert.equal(receipt!.steps, 7)
    const checkpoint = JSON.parse(encodeCheckpointJson(receipt!.checkpoint))
    assert.throws(
      () => make({ from: 7, to: 17, checkpoints: [checkpoint] }, 'other-race'),
      /E_DOMAIN_MOTION_CHECKPOINT_OWNER/
    )
    const continued = make({ from: 7, to: 17, checkpoints: [checkpoint] })
    candidates.push(continued)
    const continuedPreparation = await continued.mount.prepare()
    const continuedRecord = continuedPreparation.records[0]!
    assert.equal(
      continuedRecord.checkpoint?.checkpointBytes,
      Buffer.byteLength(encodeCheckpointJson([checkpoint.state]))
    )
    assert.equal(continuedRecord.checkpoint?.replaySteps, 11)
    assert.ok(
      continuedRecord.checkpoint!.elapsedMs >= 0 && continuedRecord.checkpoint!.elapsedMs <= continuedRecord.elapsedMs
    )
    assert.equal(continuedRecord.tableBytes, estimateTable(10, ENTITIES.length, true).bytes)
    assert.equal(continued.receipts[0]!.steps, 11)
    assert.equal(continued.draw(6), null)
    const publicChannels = ({ root, camera, hud, spin }: Sample) => ({ root, camera, hud, spin })
    for (const frame of [16, 7, 12, 8, 7]) {
      const output = continued.draw(frame)
      assert.ok(output)
      assert.equal(output.root.seconds, frame / fps)
      assert.deepEqual(publicChannels(output), publicChannels(baseline.draw(frame)!))
    }
    assert.equal(continued.draw(17), null)
    assert.equal(continued.receipts.length, 1)
    // Missing an intermediate receipt must not expose prefix frames or
    // change pose, velocity, HUD or chase history in the resumed window.
    const replayed = make({ from: 11, to: 17, checkpoints: [checkpoint] })
    const stale = make({
      from: 11,
      to: 17,
      checkpoints: [{ ...checkpoint, state: { ...checkpoint.state, inputPrefix: 'another input history' } }]
    })
    const cold = make({ from: 11, to: 17 })
    // Even at the identical local address with the identical inputs, a
    // different declared object cannot adopt the other entity's work.
    const reassigned = make({ from: 11, to: 17, checkpoints: [checkpoint] }, 'race', 'other-author-vehicle')
    candidates.push(replayed, stale, cold, reassigned)
    for (const candidate of [replayed, stale, cold, reassigned]) {
      const { checkpoint: replay, tableBytes } = (await candidate.mount.prepare()).records[0]!
      assert.equal(replay?.replaySteps, candidate === replayed ? 11 : 17)
      assert.equal(replay?.checkpointBytes === 0, candidate === cold)
      assert.equal(tableBytes, estimateTable(6, ENTITIES.length, true).bytes)
      assert.equal(candidate.draw(10), null)
      assert.equal(candidate.draw(17), null)
      for (const frame of [16, 11, 15, 11]) {
        assert.deepEqual(publicChannels(candidate.draw(frame)!), publicChannels(baseline.draw(frame)!))
      }
    }
    assert.equal(replayed.receipts[0]!.steps, 11)
    assert.equal(stale.receipts[0]!.steps, 17)
    assert.equal(cold.receipts[0]!.steps, 17)
    assert.equal(reassigned.receipts[0]!.steps, 17)
    assert.notEqual(reassigned.receipts[0]!.checkpoint.state.source, replayed.receipts[0]!.checkpoint.state.source)
    const staleState = stale.receipts[0]!.checkpoint.state
    const resumedState = replayed.receipts[0]!.checkpoint.state
    assert.deepEqual({ ...staleState, viewTrace: null }, { ...resumedState, viewTrace: null })
    assert.deepEqual(readViewTrace(staleState.viewTrace, 17)?.slice(7), readViewTrace(resumedState.viewTrace, 17))
  } finally {
    await Promise.all(candidates.map((candidate) => candidate.mount.dispose()))
  }
})

test('实际车辆烘焙检测一步内穿过的障碍，切触不减速，右端命中归下一步', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  const obstacle: BakeEntityInput = {
    ...ENTITIES[1]!,
    position: [0, 0.45, 4],
    collider: { shape: 'sphere', radius: 0.5 }
  }
  const run = (position: [number, number, number]) =>
    bake(spec, { fps: 1, durationFrames: 4, entities: [kart, { ...obstacle, position }] })
  const hit = run([0, 0.45, 4])
  assert.deepEqual([hit.poseAt(1)[0]!.position[2], hit.worldVelocityAt(1)[2]], [3, 0])
  assert.equal(hit.poseAt(2)[0]!.position[2], 3)
  assert.equal(hit.wheelSpinAt(1), Math.fround(3 / 0.32))
  assert.equal(hit.wheelSpinAt(2), hit.wheelSpinAt(1))
  const tangent = run([1, 0.45, 4])
  assert.deepEqual([tangent.poseAt(1)[0]!.position[2], tangent.worldVelocityAt(1)[2]], [17.5, 17.5])
  const atEnd = run([0, 0.45, 18.5])
  assert.deepEqual([atEnd.poseAt(1)[0]!.position[2], atEnd.worldVelocityAt(1)[2]], [17.5, 0])
  assert.deepEqual([atEnd.poseAt(2)[0]!.position[2], atEnd.worldVelocityAt(2)[2]], [17.5, 0])
})

test('同刻两条可共同满足的约束读同一前态，原子发布两事件和停车余步，不按枚举顺序处理', () => {
  const v = specOf(gameDoc()).vehicle
  const before = Object.freeze(initialVehicleMotion(v))
  const obstacles = [
    { ownerId: 'left', z: 4, radius: 1.25, x: -0.75 },
    { ownerId: 'right', z: 4, radius: 1.25, x: 0.75 }
  ]
  const run = (collisionCircles: typeof obstacles) =>
    solveVehicleMotion(
      before,
      { throttle: 1, brake: 0, steer: 0, nitro: 0 },
      {
        vehicle: v,
        dt: 1,
        ground: () => 0,
        collisionCircles
      }
    )
  const a = run(obstacles)
  const b = run([...obstacles].reverse())
  assert.deepEqual(a.end, b.end)
  assert.deepEqual(a.horizontalContacts, b.horizontalContacts)
  assert.equal(a.horizontalContacts.length, 2)
  assert.deepEqual(a.horizontalContacts[0]!.incoming, a.horizontalContacts[1]!.incoming)
  assert.equal(a.horizontalContacts[0]!.seconds, a.horizontalContacts[1]!.seconds)
  assert.deepEqual(
    a.horizontalContacts.map(({ ownerId }) => ownerId),
    ['left', 'right']
  )
  assert.deepEqual(
    a.horizontalContacts.map(({ outgoing }) => outgoing),
    [
      [0, 0],
      [0, 0]
    ]
  )
  assert.equal(a.at(0.9).z, a.end.z)
  assert.ok(Math.abs(a.end.z - 3) < 1e-12)
  a.adoptConstraints()
  assert.deepEqual(before, initialVehicleMotion(v))
  assert.throws(() => run([obstacles[0]!, { ...obstacles[1]!, z: 4 + 2 ** -48 }]), {
    code: 'E_GAME_STEP_CONTACT_CONFLICT'
  })
})

test('车辆擦撞后重查剩余步长：旧路径上的障碍不再阻挡；冷恢复与正序烘焙相同', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  const obstacle: BakeEntityInput = {
    ...ENTITIES[1]!,
    position: [0.6, 0.45, 4],
    collider: { shape: 'sphere', radius: 0.5 }
  }
  const coincidesWithDiscardedPath: BakeEntityInput = {
    ...obstacle,
    id: 'behind',
    position: [0, 0.45, 9]
  }
  const clock = { fps: 1, projectSeconds: 10, instanceStartFrame: 10, localFrame: 0, validFrames: 4 }
  const withSecond = { spec, entities: [coincidesWithDiscardedPath, kart, obstacle], clock }
  const a = bakeGame(withSecond)
  const b = bakeGame({ ...withSecond, entities: [kart, obstacle] })
  const getKart = (table: ReturnType<typeof bakeGame>) => table.poseAt(1).find(({ id }) => id === 'kart')!
  // Hit (0,3.2) with normal (-.6,-.8). Project a 17.5 m/s forward
  // velocity onto the tangent and keep 35% of the tangential component.
  const vx = -17.5 * 0.6 * 0.8 * 0.35
  const vz = 17.5 * 0.6 * 0.6 * 0.35
  const residual = 1 - 3.2 / 17.5
  assert.deepEqual(a.worldVelocityAt(1), [Math.fround(vx), 0, Math.fround(vz)])
  assert.deepEqual(getKart(a).position.map(Math.fround), [
    Math.fround(vx * residual),
    Math.fround(0.45),
    Math.fround(3.2 + vz * residual)
  ])
  assert.deepEqual(getKart(a), getKart(b))
  const prefix = bakeGameWindow(withSecond, { from: 0, to: 2 })
  const cold = bakeGameWindow(withSecond, {
    from: 2,
    to: 4,
    checkpoints: [JSON.parse(JSON.stringify(prefix.checkpoint))]
  })
  for (const f of [3, 2, 3]) {
    assert.deepEqual(cold.table.poseAt(f), a.poseAt(f))
    assert.deepEqual(cold.table.worldVelocityAt(f), a.worldVelocityAt(f))
  }
  const formerSource = JSON.parse(prefix.checkpoint.source)
  formerSource.splice(1, 1)
  assert.throws(
    () =>
      bakeGameWindow(withSecond, {
        from: 2,
        to: 4,
        checkpoints: [{ ...prefix.checkpoint, source: JSON.stringify(formerSource) }]
      }),
    { code: 'E_GAME_WINDOW_CHECKPOINT' }
  )
})

test('一次固定步擦过第一障碍后命中第二障碍，按重算后的路径而非声明顺序推进', () => {
  const v = specOf(gameDoc()).vehicle
  const before = Object.freeze(initialVehicleMotion(v))
  const glancing = { x: 0.6, z: 4, radius: 1 }
  const afterTurn = { x: -1.6, z: 4.4, radius: 0.5 }
  const input = { throttle: 1, brake: 0, steer: 0, nitro: 0 }
  const run = (collisionCircles: [typeof glancing, typeof glancing]) =>
    advanceVehicleMotion(before, input, { vehicle: v, dt: 1, ground: () => 0, collisionCircles })
  const a = run([glancing, afterTurn])
  const b = run([afterTurn, glancing])
  assert.deepEqual(a, b)
  // First hit (0,3.2); the deflected ray advances 1.5 m along (-.8,.6)
  // before the second circle removes the remaining inward motion.
  for (const [value, expected] of [
    [a.x, -1.2],
    [a.z, 4.1],
    [a.speed, 0],
    [a.lateral, 0]
  ])
    assert.ok(Math.abs(value! - expected!) < 1e-13)
  assert.deepEqual(before, initialVehicleMotion(v))
})

test('步末零点与提前、延后一位的真实进入不合并为同一触点', () => {
  const start = { x: 0, z: 0, vx: 0, vz: 1 }
  const run = (z: number) => solveHorizontalContact(start, 1, [{ x: 0, z, radius: 20 }], 0.35)
  for (const [z, hit] of [
    [21 - 2 ** -47, true],
    [21, false],
    [21 + 2 ** -47, false]
  ] as const) {
    assert.equal(run(z).affected, hit, 'circle center z=' + z)
    assert.equal(run(z).vz, hit ? 0 : 1)
  }
  for (let distance = 1; distance <= 80; distance++) {
    for (let radius = 1; radius <= 100; radius++) {
      const result = solveHorizontalContact(
        { ...start, vz: distance },
        1,
        [{ x: 0, z: distance + radius, radius }],
        0.35
      )
      assert.equal(result.affected, false, 'right endpoint at distance=' + distance + ', radius=' + radius)
    }
  }
})

test('已采用的运动段在接触时刻右侧生效，乱序读取不会使用作废预测', () => {
  const initial = Object.freeze({ x: 0, z: 0, vx: 0, vz: 1 })
  const step = solveHorizontalContact(initial, 1, [{ x: 0, z: 0.75, radius: 0.25 }], 0.35)
  assert.deepEqual(
    step.legs.map(({ from, to }) => [from, to]),
    [
      [0, 0.5],
      [0.5, 1]
    ]
  )
  for (const [time, expectedZ, expectedVelocity] of [
    [0.875, 0.5, 0],
    [0.25, 0.25, 1],
    [0.5, 0.5, 0],
    [1, 0.5, 0]
  ] as const) {
    const sample = sampleHorizontalMotion(step, time)
    assert.equal(sample.z, expectedZ)
    assert.equal(Math.abs(sample.vz), expectedVelocity)
  }
  assert.equal(step.contacts.length, 1)
  const contact = step.contacts[0]!
  assert.equal(contact.kind, 'enter')
  assert.equal(contact.seconds, 0.5)
  assert.deepEqual(contact.centreAtContact, [0, 0.5])
  assert.deepEqual(contact.normal, [0, -1])
  assert.deepEqual(contact.incoming, [0, 1])
  assert.ok(contact.outgoing.every((v) => v === 0))
  const initialOverlap = solveHorizontalContact(initial, 1, [{ x: 0, z: 0.25, radius: 0.5 }], 0.35)
  assert.deepEqual(
    initialOverlap.contacts.map(({ kind, seconds }) => [kind, seconds]),
    [['initial-correction', 0]]
  )
  const exactEnd = solveHorizontalContact(initial, 0.5, [{ x: 0, z: 0.75, radius: 0.25 }], 0.35)
  assert.deepEqual(exactEnd.contacts, [])
  assert.throws(() => sampleHorizontalMotion(step, 1.125), { code: 'E_GAME_STEP_STATE' })
  assert.deepEqual(initial, { x: 0, z: 0, vx: 0, vz: 1 })
})

test('同一创作输入与物理步长在不同交付帧率下共享整步世界状态', () => {
  const spec = specOf(
    gameDoc({
      inputs: [
        { frame: 0, action: 'throttle', value: 1 },
        { frame: 12, action: 'throttle', value: 0 },
        { frame: 18, action: 'steer', value: 0.7 }
      ]
    })
  )
  const sourceClock = { authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 5 }
  const make = (fps: number) => ({
    spec,
    sourceClock,
    entities: ENTITIES,
    clock: { fps, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: fps * 2 }
  })
  const low = bakeGame(make(24))
  const high = bakeGame(make(60))
  for (const seconds of [0, 0.5, 1, 1.5]) {
    const a = seconds * 24
    const b = seconds * 60
    assert.deepEqual(low.poseAt(a), high.poseAt(b))
    assert.deepEqual(low.worldVelocityAt(a), high.worldVelocityAt(b))
  }
  const first = bakeGameWindow(make(24), { from: 0, to: 24 })
  const resumed = bakeGameWindow(make(24), { from: 24, to: 26, checkpoints: [first.checkpoint] })
  assert.equal(first.steps, 116)
  assert.equal(resumed.steps, 11)
  assert.deepEqual(resumed.table.worldVelocityAt(24), high.worldVelocityAt(60))
  const offGrid = bakeGame(make(50))
  assert.deepEqual(offGrid.poseAt(25), high.poseAt(30))
  const through = bakeGame(make(120))
  const z = (table: ReturnType<typeof bakeGame>, frame: number) =>
    table.poseAt(frame).find(({ id }) => id === 'kart')!.position[2]
  // At output frame 1, completed source step 2 is followed by 0.4
  // of the adopted step 2→3. A held previous pose would fail.
  assert.ok(z(offGrid, 1) > z(through, 2) && z(offGrid, 1) < z(through, 3))
  assert.throws(() => offGrid.poseAt(1.5), { code: 'E_GAME_SUBFRAME' })
  const prefix = bakeGameWindow(make(50), { from: 0, to: 2 })
  const resumedOffGrid = bakeGameWindow(make(50), { from: 2, to: 4, checkpoints: [prefix.checkpoint] })
  assert.deepEqual(resumedOffGrid.table.poseAt(3), offGrid.poseAt(3))
  assert.deepEqual(resumedOffGrid.table.worldVelocityAt(3), offGrid.worldVelocityAt(3))
  assert.equal(resumedOffGrid.steps, 6, 'restore recalculates only the overlapping source step and requested suffix')
})

test('接触轨迹不能因表容量不足而静默变成稀疏帧插值', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  const obstacle: BakeEntityInput = {
    ...ENTITIES[1]!,
    position: [0, 0.45, 4],
    collider: { shape: 'sphere', radius: 0.5 }
  }
  const settings = { fps: 1, durationFrames: 10 }
  const full = bake(spec, { ...settings, entities: [kart, obstacle] })
  assert.equal(full.poseAt(1)[0]!.position[2], 3)
  const maxTableFloats = estimateTable(4, 2).floats
  assert.throws(
    () => bake(spec, { ...settings, entities: [kart, obstacle], maxTableFloats }),
    /horizontal contact requires per-frame storage/
  )
  const clear = bake(spec, {
    ...settings,
    entities: [kart, { ...obstacle, position: [10, 0.45, 4] }],
    maxTableFloats
  })
  assert.equal(clear.mode, 'keyframe')
})

test('地面读取期间约束换代时，车辆不发布含旧碰撞的整步状态', () => {
  const v = specOf(gameDoc()).vehicle
  const before = Object.freeze(initialVehicleMotion(v))
  const input = { throttle: 1, brake: 0, steer: 0, nitro: 0 }
  let generation = 1
  const regions = prepareHorizontalRegions([{ id: 'seam', circle: { x: 0, z: 4, radius: 1 } }], () => generation)
  const model = { vehicle: v, dt: 1, collisionCircles: regions }
  const changedGround = () => {
    generation = 2
    return 0
  }
  assert.throws(
    () => advanceVehicleMotion(before, input, { ...model, ground: changedGround }),
    /E_GAME_CONSTRAINT_STALE: seam/
  )
  assert.deepEqual(before, initialVehicleMotion(v))
  const retried = advanceVehicleMotion(before, input, { ...model, ground: () => 0 })
  assert.equal(retried.z, 3)
  assert.equal(retried.speed, 0)
})

test('零时刻侧向纠正与斜碰只施加瞬时响应，不提前借用未来加速', () => {
  const spec = specOf(
    gameDoc({ vehicle: vehicle({ engineForce: 960 }), inputs: [{ frame: 0, action: 'throttle', value: 1 }] })
  )
  const clock = { fps: 2, validFrames: 4, instanceStartFrame: 0, projectSeconds: 0, localFrame: 0 }
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  const side: BakeEntityInput = {
    ...ENTITIES[1]!,
    position: [0.5, 0.45, 0],
    collider: { shape: 'sphere', radius: 0.5 }
  }
  const inputs = { jump: true, left: false, right: false }
  for (const useSeparateClock of [false, true]) {
    const sourceClock = useSeparateClock ? { authoredFps: 2, physicsFps: 2, maxStepsPerOutputFrame: 1 } : undefined
    for (const obstacle of [side, null]) {
      const entities = obstacle ? [kart, obstacle] : [kart]
      const options = { spec, clock, entities, sourceClock }
      const expected = obstacle ? -0.5 : 0
      const before = bakeGameWindow(options, { from: 0, to: 1 })
      const full = bakeGameWindow(options, { from: 0, to: 4 })
      const warm = bakeGameWindow(options, { from: 1, to: 4, checkpoints: [before.checkpoint] })
      const live = createVehicleSession(options)
      live.adopt(0, inputs)
      assert.equal(live.read(0).motion.x, expected)
      assert.equal(live.read(0).motion.speed, 0)
      assert.equal(full.table.poseAt(0)[0]?.position[0], expected)
      assert.equal(full.table.speedAt(0), 0)
      assert.equal(live.receipt().eventCount, 0)
      live.adopt(1, inputs)
      assert.equal(live.receipt().eventCount, obstacle ? 1 : 0)
      assert.equal(full.contacts.length, obstacle ? 1 : 0)
      assert.deepEqual(warm.contacts, full.contacts)
    }
  }
  const prior = { ...initialVehicleMotion(spec.vehicle), speed: 1 }
  const step = solveVehicleMotion(
    prior,
    { throttle: 0.5, brake: 0, nitro: 0, steer: 0 },
    {
      vehicle: spec.vehicle,
      dt: 0.5,
      ground: () => 0,
      collisionCircles: [{ x: -3, z: 4, radius: 5 }]
    }
  )
  assert.equal(step.horizontalContacts[0]?.seconds, 0)
  assert.deepEqual(step.horizontalContacts[0]?.incoming, [0, 1])
  assert.ok(Math.abs(step.horizontalContacts[0]!.outgoing[1] - 0.126) < 1e-12)
  assert.ok(Math.abs(step.atStart().speed - 0.126) < 1e-12, 'only the already witnessed velocity is projected')
  assert.ok(Math.abs(step.end.speed - 0.252) < 1e-12, 'the rest of the step still integrates the declared input')
})

test('独立时钟在整步边界读到即时接触，不消费下一步末态或普通加速', () => {
  const spec = specOf(
    gameDoc({
      vehicle: vehicle({ engineForce: 960 }),
      inputs: [{ frame: 0, action: 'throttle', value: 1 }]
    })
  )
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  const obstacle: BakeEntityInput = {
    ...ENTITIES[1]!,
    position: [0, 0.45, 2],
    collider: { shape: 'sphere', radius: 0.5 }
  }
  const sourceClock = { authoredFps: 2, physicsFps: 2, maxStepsPerOutputFrame: 1 }
  const clock = { fps: 2, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 4 }
  const opts = { spec, entities: [kart, obstacle], sourceClock, clock }
  const cold = bakeGame(opts)
  assert.equal(cold.speedAt(0), 0, 'ordinary acceleration is not an instantaneous state change')
  assert.equal(cold.poseAt(1)[0]!.position[2], 1)
  assert.equal(cold.speedAt(1), 0, 'entry on the boundary takes effect in the next step')
  const normalClock = bakeGameWindow({ ...opts, sourceClock: undefined }, { from: 0, to: 4 })
  const liveBoundary = createVehicleSession({ ...opts, sourceClock: undefined })
  const input = { jump: true, left: false, right: false }
  liveBoundary.adopt(0, input)
  liveBoundary.adopt(1, input)
  assert.equal(liveBoundary.receipt().eventCount, 0, 'at-start read does not commit a step')
  assert.equal(liveBoundary.read(1).motion.speed, 0)
  assert.equal(normalClock.table.speedAt(1), 0)
  assert.deepEqual(normalClock.table.worldVelocityAt(1), cold.worldVelocityAt(1))
  liveBoundary.adopt(2, input)
  assert.equal(liveBoundary.receipt().contacts.filter(({ seconds }) => seconds === 0.5).length, 1)
  const clear = bakeGame({ ...opts, entities: [kart] })
  assert.equal(clear.speedAt(1), 2, 'without contact, do not publish the next full speed')
  const before = bakeGameWindow(opts, { from: 0, to: 2 })
  assert.equal(before.steps, 2)
  assert.equal(before.checkpoint.motion.speed, 2, 'checkpoint retains the completed step, before the next contact')
  assert.equal(before.checkpoint.contactPrefix.count, 0, 'right-side lookahead does not commit its contact')
  const resumed = bakeGameWindow(opts, { from: 2, to: 4, checkpoints: [before.checkpoint] })
  const full = bakeGameWindow(opts, { from: 0, to: 4 })
  const rebuilt = bakeGameWindow(opts, {
    from: 2,
    to: 4,
    recoverPrefix: true,
    checkpoints: [{ ...before.checkpoint, contactPrefix: { count: -1, digest: 0 } }]
  })
  assert.equal(resumed.checkpoint.contactPrefix.count, 2)
  assert.deepEqual(before.contacts, [])
  assert.deepEqual(resumed.contacts, full.contacts)
  assert.deepEqual(rebuilt.contacts, full.contacts)
  assert.equal(full.contacts[0]?.step, 1)
  assert.equal(full.contacts[0]?.seconds, 0.5)
  assert.equal(full.contacts[0]?.contact.ownerId, obstacle.id)
  const coldLater = bakeGameWindow(opts, { from: 3, to: 4, recoverPrefix: true })
  assert.deepEqual(
    coldLater.contacts,
    full.contacts.filter(({ step }) => step >= 2)
  )
  assert.deepEqual(resumed.checkpoint.contactPrefix, full.checkpoint.contactPrefix)
  assert.deepEqual(rebuilt.checkpoint.contactPrefix, full.checkpoint.contactPrefix)
  for (const frame of [3, 2]) {
    assert.deepEqual(resumed.table.poseAt(frame), cold.poseAt(frame))
    assert.deepEqual(resumed.table.worldVelocityAt(frame), cold.worldVelocityAt(frame))
  }
  const newInput = specOf(
    gameDoc({
      vehicle: vehicle({ engineForce: 960 }),
      inputs: [
        { frame: 0, action: 'throttle', value: 1 },
        { frame: 1, action: 'throttle', value: 0 }
      ]
    })
  )
  assert.throws(
    () => bakeGameWindow({ ...opts, spec: newInput }, { from: 2, to: 4, checkpoints: [before.checkpoint] }),
    {
      code: 'E_GAME_WINDOW_CHECKPOINT'
    }
  )
})

test('改切镜输入、注视点或无碰撞装饰不重算车辆前缀，改道路约束或积累参数必须拒绝', () => {
  const camera = { mode: 'chase' as const, distance: 7, height: 3, lookAhead: 5, damping: 0.5 }
  const spec = specOf(
    gameDoc({
      camera,
      inputs: [
        { frame: 0, action: 'throttle', value: 1 },
        { frame: 3, action: 'camera', value: 0 }
      ]
    })
  )
  const clock = { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 40 }
  const opts = { spec, entities: ENTITIES, clock }
  const head = bakeGameWindow(opts, { from: 0, to: 20 })
  const range = { from: 20, to: 40, checkpoints: [head.checkpoint] }
  const effect: BakeEntityInput = { id: 'badge', position: [0, 2, 1], rotation: [0, 0, 0], motion: 'static' }
  const changed = {
    ...opts,
    entities: [...ENTITIES, effect],
    spec: {
      ...spec,
      camera: { ...camera, lookAhead: 9, height: 6, distance: 11 },
      inputs: [...spec.inputs, { frame: 4, action: 'camera' as const, value: 1 }]
    }
  }
  const continued = bakeGameWindow(changed, range)
  const cold = bakeGameWindow(changed, { from: 20, to: 40, recoverPrefix: true })
  assert.equal(continued.steps, 21)
  assert.equal(cold.steps, 40)
  assert.equal(continued.table.digest, cold.table.digest)
  assert.equal(continued.table.cameraAt(24).kind, 'chase')
  assert.equal(continued.checkpoint.source, head.checkpoint.source)
  const withoutChase = bakeGameWindow({ ...opts, spec: { ...spec, camera: null } }, range)
  assert.equal(withoutChase.steps, continued.steps)
  assert.equal(withoutChase.checkpoint.chase, null)
  assert.deepEqual(withoutChase.checkpoint.motion, continued.checkpoint.motion)
  assert.deepEqual(continued.checkpoint.contactPrefix, cold.checkpoint.contactPrefix)
  assert.throws(
    () =>
      bakeGameWindow(
        { ...opts, entities: [...ENTITIES, { ...effect, collider: { shape: 'sphere', radius: 0.5 } }] },
        range
      ),
    { code: 'E_GAME_WINDOW_CHECKPOINT' }
  )
  const moreDamping = { ...opts, spec: { ...spec, camera: { ...camera, damping: 0.8 } } }
  const changedView = bakeGameWindow(moreDamping, range)
  const changedCold = bakeGameWindow(moreDamping, { from: 20, to: 40, recoverPrefix: true })
  assert.equal(changedView.steps, 21)
  assert.equal(changedCold.steps, 40)
  assert.equal(changedView.table.digest, changedCold.table.digest)
  assert.notDeepEqual(changedView.table.cameraAt(24), continued.table.cameraAt(24))
  const inaccessible = { ...head.checkpoint, viewTrace: null }
  assert.throws(() => bakeGameWindow(moreDamping, { ...range, checkpoints: [inaccessible] }), {
    code: 'E_GAME_VIEW_HISTORY'
  })
  const earlier = bakeGameWindow(opts, { from: 0, to: 12 })
  const prior = bakeGameWindow(moreDamping, {
    ...range,
    checkpoints: [earlier.checkpoint, inaccessible],
    recoverPrefix: true
  })
  assert.equal(prior.adopted?.nextFrame, 12)
  assert.equal(prior.table.digest, changedCold.table.digest)
  const fromOrigin = bakeGameWindow(moreDamping, {
    ...range,
    checkpoints: [inaccessible],
    recoverPrefix: true
  })
  assert.equal(fromOrigin.adopted, null)
  assert.deepEqual(fromOrigin.checkpoint, changedCold.checkpoint)
  assert.equal(fromOrigin.table.digest, changedCold.table.digest)
})

test('同一车辆固定源步在线采用真实键输入，离线用等价控制重建；绘制不会增加步数', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const clock = { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 24 }
  const offline = bakeGame({ spec, clock, entities: ENTITIES })
  const live = createVehicleSession({ spec, clock, entities: ENTITIES })
  for (let i = 0; i < 24; i++) {
    live.adopt(i, { left: false, right: false, jump: true })
    const { motion, rotation } = live.read(i)
    const kart = offline.poseAt(i).find(({ id }) => id === 'kart')!
    assert.deepEqual([motion.x, motion.y, motion.z].map(Math.fround), kart.position)
    assert.ok(rotation.every((value, axis) => Math.fround(value) === kart.rotation[axis]))
    assert.deepEqual(live.read(i).motion, motion)
    assert.equal(live.receipt().evaluations, i + 1)
  }
  assert.throws(() => live.read(0), /E_GAME_SESSION_SAMPLE/)
  assert.throws(() => live.adopt(24, { left: false, right: false, jump: true }), /E_GAME_SESSION_INPUT/)
})

test('线上真实约束对象卸载或恢复到相同名称时，旧源步不得提交', () => {
  const spec = specOf(gameDoc())
  const items = ENTITIES.map((entity) =>
    entity.id === 'pylon' ? { ...entity, position: [0, 0.5, 1] as [number, number, number] } : entity
  )
  const built = mountedFixture(spec, null, items)
  const clock = { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 24 }
  let latest: unknown
  const create = bindLiveVehicle(THREE)(built, clock, (value) => {
    latest = value
  })
  const run = create()
  const key = { left: false, right: false, jump: true }
  run.adopt(0, key)
  run.present(0)
  const first = latest
  const pylon = built.entities.find(({ id }) => id === 'pylon')!.object
  built.root.remove(pylon)
  assert.throws(() => run.adopt(1, key), /E_GAME_CONSTRAINT_MISSING: pylon/)
  built.root.add(pylon)
  assert.throws(() => run.adopt(1, key), /E_GAME_CONSTRAINT_MISSING: pylon/)
  run.present(0)
  assert.deepEqual(latest, first)
  assert.equal(run.receipt().sourceTicks, 0)
  assert.equal(run.receipt().eventCount, 0)

  const nextScene = mountedFixture(spec, null, items)
  const refreshed = bindLiveVehicle(THREE)(nextScene, clock, () => {})()
  refreshed.adopt(0, key)
  refreshed.adopt(1, key)
  assert.equal(refreshed.receipt().sourceTicks, 1)
})

test('已挂牌静态障碍移进或移出扫掠区会使整个目录失效，未移动远物不挡路径', () => {
  const spec = specOf(gameDoc({ vehicle: vehicle({ engineForce: 960 }) }))
  const clock = { fps: 2, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 4 }
  const key = { left: false, right: false, jump: true }
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  for (const [from, to] of [
    [1.5, 1.5],
    [1.5, 20],
    [20, 1.5],
    [20, 20]
  ]) {
    const built = mountedFixture(spec, null, [
      kart,
      {
        ...ENTITIES[1]!,
        position: [0, 0.45, from!],
        collider: { shape: 'sphere', radius: 0.5 }
      }
    ])
    let z = 0
    const run = bindLiveVehicle(THREE)(built, clock, ({ root }) => {
      z = root.position[2]
    })()
    run.adopt(0, key)
    run.present(0)
    const before = run.receipt()
    const position = built.entities.find(({ id }) => id === 'pylon')!.object.position
    const move = () => {
      position.z = to
    }
    if (from !== to) {
      assert.throws(move, /E_GAME_CONSTRAINT_STATIC: pylon/)
      assert.equal(position.z, from)
      assert.throws(() => run.adopt(1, key), /E_GAME_CONSTRAINT_MISSING: pylon/)
      assert.deepEqual(run.receipt(), before)
    } else {
      move()
      run.adopt(1, key)
      run.present(1)
      assert.equal(z, from === 1.5 ? 0.5 : 1)
      assert.equal(run.receipt().eventCount, from === 1.5 ? 1 : 0)
    }
  }
})

test('静态目录的正常步只读变更位，所有绑定随真实场景拆卸一起退役', () => {
  const spec = specOf(gameDoc({ vehicle: vehicle({ engineForce: 960 }) }))
  const clock = { fps: 2, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 4 }
  const keys = { left: false, right: false, jump: true }
  const base = { ...ENTITIES[0]!, collider: { shape: 'sphere' as const, radius: 0.5 } }
  const obstacle = (i: number): BakeEntityInput => ({
    ...ENTITIES[1]!,
    id: 'far-' + i,
    position: [i + 20, 0.45, 50],
    collider: { shape: 'sphere', radius: 0.5 }
  })
  const host = new THREE.Scene()
  const built = mountedFixture(spec, null, [base, ...Array.from({ length: 150 }, (_, i) => obstacle(i))])
  host.add(built.root)
  let physicsReads = 0
  for (const entity of built.entities.slice(1)) {
    entity.physics = new Proxy(entity.physics, {
      get(target, key, receiver) {
        if (key === 'collider') physicsReads++
        return Reflect.get(target, key, receiver)
      }
    })
  }
  const bind = bindLiveVehicle(THREE)
  const one = bind(built, clock, () => {})()
  const two = bind(built, clock, () => {})()
  assert.ok(physicsReads >= 150)
  physicsReads = 0
  one.adopt(0, keys)
  one.adopt(1, keys)
  two.adopt(0, keys)
  assert.equal(physicsReads, 0, 'registered constraints are not rescanned during normal steps')
  const far = built.entities.find(({ id }) => id === 'far-5')!
  assert.throws(() => {
    far.object.position.z = 0
  }, /E_GAME_CONSTRAINT_STATIC: far-5/)
  assert.throws(() => one.adopt(2, keys), /E_GAME_CONSTRAINT_MISSING: far-5/)
  assert.throws(() => two.adopt(1, keys), /E_GAME_CONSTRAINT_MISSING: far-5/)
  host.remove(built.root)
  far.object.position.z = 3
  assert.equal(far.object.position.z, 3, 'owned proxies are restored on world teardown')
  const edited = mountedFixture(spec, null, [base, { ...obstacle(5), position: [0, 0.45, 1.5] }])
  const restarted = bind(edited, clock, () => {})()
  restarted.adopt(0, keys)
  restarted.adopt(1, keys)
  assert.equal(restarted.receipt().eventCount, 1, 'a new authored world really adopts the changed static position')
  const invalid = mountedFixture(spec, null, [base, obstacle(0), obstacle(1)])
  Object.defineProperty(invalid.entities[2]!.object, 'position', { configurable: false })
  assert.throws(() => bind(invalid, clock, () => {}), /E_GAME_CONSTRAINT_OWNER: cannot protect far-1/)
  invalid.entities[1]!.object.position.z = 35
  assert.equal(invalid.entities[1]!.object.position.z, 35, 'failed enrollment rolls its own changes back')
})

test('静态目录拒绝修改或剪切盒子尺寸；原作者数组不与已挂牌世界共享', () => {
  const spec = specOf(gameDoc())
  const clock = { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 4 }
  const keys = { left: false, right: false, jump: true }
  for (const splice of [false, true]) {
    const built = mountedFixture(spec, null, [
      ENTITIES[0]!,
      { ...ENTITIES[1]!, id: 'static-box', position: [0, 0.45, 8], collider: { shape: 'box', size: [1, 1, 1] } }
    ])
    const staticBox = built.entities[1]!
    const raw = staticBox.physics.collider
    assert.equal(raw.shape, 'box')
    const oldPosition = staticBox.object.position
    const run = bindLiveVehicle(THREE)(built, clock, () => {})()
    run.adopt(0, keys)
    const stateBefore = run.receipt()
    const registered = staticBox.physics.collider
    assert.equal(registered.shape, 'box')
    oldPosition.z = -100
    raw.size.splice(0, 3, 200, 200, 200)
    assert.equal(staticBox.object.position.z, 8)
    assert.deepEqual(registered.size, [1, 1, 1])
    assert.throws(() => {
      if (splice) registered.size.splice(0, 3, 20, 20, 20)
      else registered.size[0] = 20
    }, /E_GAME_CONSTRAINT_STATIC: static-box/)
    assert.deepEqual(registered.size, [1, 1, 1])
    assert.throws(() => run.adopt(1, keys), /E_GAME_CONSTRAINT_MISSING: static-box/)
    assert.deepEqual(run.receipt(), stateBefore)
  }
})

test('侧向擦碰后的有符号纵向速度与事件一致，跨到下一步也不会消失', () => {
  const v = specOf(gameDoc({ vehicle: vehicle({ grip: 0, drag: 0 }) })).vehicle
  const prior = { ...initialVehicleMotion(v), heading: 0, lateral: 5, speed: 1 }
  const coast = { throttle: 0, brake: 0, nitro: 0, steer: 0 }
  const model = { vehicle: v, dt: 0.5, ground: () => 0, collisionCircles: [{ x: 3, z: 4, radius: 5 }] }
  const expectVector = (x: readonly number[], y: readonly number[]) =>
    x.every((value, i) => Math.abs(value - y[i]!) < 1e-12)
  const read = ({ lateral, speed }: typeof prior) => [lateral, speed]
  const beginning = solveVehicleMotion(prior, coast, model)
  assert.equal(beginning.horizontalContacts[0]?.seconds, 0)
  const accepted = beginning.horizontalContacts[0]!.outgoing
  assert.ok(expectVector(accepted, [0.952, -0.714]))
  assert.ok(expectVector(read(beginning.atStart()), accepted))
  assert.ok(expectVector(read(beginning.at(0.25)), accepted))
  assert.ok(expectVector(read(beginning.end), accepted))
  const middle = solveVehicleMotion(prior, coast, { ...model, collisionCircles: [{ x: 4.25, z: 4.25, radius: 5 }] })
  const impact = middle.horizontalContacts[0]!
  assert.ok(Math.abs(impact.seconds - 0.25) < 1e-12)
  assert.ok(expectVector(read(middle.at(0.125)), [5, 1]))
  assert.ok(expectVector(read(middle.at(impact.seconds)), impact.outgoing))
  assert.ok(expectVector(read(middle.end), impact.outgoing))
  const later = solveVehicleMotion(beginning.end, coast, { ...model, collisionCircles: [] })
  assert.equal(later.atStart().speed, beginning.end.speed)
  assert.equal(later.end.speed, beginning.end.speed)
  assert.ok(later.end.z < beginning.end.z)
  const braked = solveVehicleMotion(beginning.end, { ...coast, brake: 1 }, { ...model, collisionCircles: [] })
  assert.equal(
    Math.abs(braked.end.speed),
    0,
    'braking can arrest collision-induced backwards motion without driving forwards'
  )
})

test('实际车辆换阻尼只重建显示前缀，不再调用已经采用的物理地面采样', () => {
  const base = {
    entities: ENTITIES,
    clock: { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 60 }
  }
  const camera = { mode: 'chase' as const, distance: 7, height: 3, lookAhead: 5, damping: 0.3 }
  const input = specOf(
    gameDoc({
      camera,
      inputs: [
        { frame: 0, action: 'throttle', value: 1 },
        { frame: 12, action: 'steer', value: 0.4 }
      ]
    })
  )
  let queries = 0
  const heightAt = (x: number, z: number) => {
    queries++
    return x * 0.01 - z * 0.02
  }
  const range = { from: 30, to: 60, terrainVersion: 'same-terrain-v1' }
  const prefix = bakeGameWindow({ ...base, spec: input, heightAt }, { ...range, from: 0, to: 30 })
  const next = { ...base, spec: { ...input, camera: { ...camera, damping: 0.87 } }, heightAt }
  queries = 0
  const reused = bakeGameWindow(next, { ...range, checkpoints: [prefix.checkpoint], recoverPrefix: true })
  const warmQueries = queries
  queries = 0
  const cold = bakeGameWindow(next, { ...range, recoverPrefix: true })
  assert.ok(warmQueries > 0 && queries > warmQueries)
  assert.equal(reused.steps, 31)
  assert.equal(cold.steps, 60)
  assert.deepEqual(reused.checkpoint.motion, cold.checkpoint.motion)
  assert.deepEqual(reused.checkpoint.contactPrefix, cold.checkpoint.contactPrefix)
  assert.deepEqual(
    readViewTrace(reused.checkpoint.viewTrace, 60),
    readViewTrace(cold.checkpoint.viewTrace, 60)?.slice(30)
  )
  assert.equal(reused.table.digest, cold.table.digest)
  for (let f = 30; f < 60; f++) assert.deepEqual(reused.table.cameraAt(f), cold.table.cameraAt(f))
})

test('vehicle window adopts the same latest physical checkpoint irrespective of delivery order', () => {
  const camera = { mode: 'chase' as const, distance: 7, height: 3, lookAhead: 5, damping: 0.5 }
  const spec = specOf(gameDoc({ camera, inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const clock = { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 40 }
  const opts = { spec, entities: ENTITIES, clock }
  const { checkpoint: earlier } = bakeGameWindow(opts, { from: 0, to: 12 })
  const { checkpoint: latest } = bakeGameWindow(opts, { from: 0, to: 20 })
  const window = { from: 20, to: 40 }
  const single = bakeGameWindow(opts, { ...window, checkpoints: [latest] })
  const cold = bakeGameWindow(opts, { ...window, recoverPrefix: true })
  assert.deepEqual(single.checkpoint.motion, cold.checkpoint.motion)
  assert.equal(single.table.digest, cold.table.digest)
  const retry = {
    ...structuredClone(latest),
    motion: Object.fromEntries(Object.entries(latest.motion).reverse()) as typeof latest.motion,
    viewTrace: null // A compatible chase recurrence is sufficient; the trace is not the adopted physical state.
  }
  for (const checkpoints of [
    [earlier, latest, retry],
    [retry, latest, earlier]
  ]) {
    const recovered = bakeGameWindow(opts, { ...window, checkpoints, recoverPrefix: true })
    assert.equal(recovered.adopted?.nextFrame, 20)
    assert.equal(recovered.steps, single.steps)
    assert.equal(recovered.table.digest, single.table.digest)
    assert.deepEqual(recovered.checkpoint, single.checkpoint)
  }
  const changedView = { ...opts, spec: { ...spec, camera: { ...camera, damping: 0.8 } } }
  const direct = bakeGameWindow(changedView, { from: 0, to: 20 }).checkpoint
  for (const checkpoints of [
    [latest, direct],
    [direct, latest]
  ]) {
    const resumed = bakeGameWindow(changedView, { ...window, checkpoints })
    assert.equal(resumed.table.digest, bakeGameWindow(changedView, { ...window, recoverPrefix: true }).table.digest)
  }
  const stale = { ...latest, inputPrefix: 'not the source input prefix', motion: { ...latest.motion, x: 12 } }
  assert.equal(bakeGameWindow(opts, { ...window, checkpoints: [stale, latest] }).table.digest, single.table.digest)
  const conflicting = [
    { ...latest, motion: { ...latest.motion, speed: latest.motion.speed + 1 } },
    {
      ...latest,
      contactPrefix: { count: latest.contactPrefix.count + 1, digest: (latest.contactPrefix.digest ^ 1) >>> 0 }
    },
    { ...latest, chase: { ...latest.chase!, position: [42, 0, 0] as [number, number, number] } }
  ]
  for (const conflict of conflicting) {
    for (const checkpoints of [
      [earlier, conflict, latest],
      [latest, conflict, earlier]
    ]) {
      assert.throws(() => bakeGameWindow(opts, { ...window, checkpoints, recoverPrefix: true }), {
        code: 'E_GAME_WINDOW_CHECKPOINT_CONFLICT',
        message: /at \/game\/window: conflicting usable checkpoints for source frame 20/
      })
    }
  }
})

test('vehicle replay ignores unrepresentable checkpoint view history, not usable alternate state', () => {
  const camera = { mode: 'chase' as const, distance: 7, height: 3, lookAhead: 5, damping: 0.5 }
  const spec = specOf(gameDoc({ camera, inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const clock = { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 40 }
  const opts = { spec, entities: ENTITIES, clock }
  const { checkpoint } = bakeGameWindow(opts, { from: 0, to: 20 })
  const overflow = {
    ...checkpoint,
    viewTrace: encodeViewTrace(
      0,
      Array.from({ length: 20 }, (_, i) => [i % 2 ? -Number.MAX_VALUE : Number.MAX_VALUE, 0, 0, 0])
    )
  }
  const changed = { ...opts, spec: { ...spec, camera: { ...camera, damping: 0.8 } } }
  const window = { from: 20, to: 40 }
  const exact = bakeGameWindow(changed, { ...window, checkpoints: [checkpoint] })
  for (const checkpoints of [
    [overflow, checkpoint],
    [checkpoint, overflow]
  ]) {
    const result = bakeGameWindow(changed, { ...window, checkpoints })
    assert.equal(result.steps, exact.steps)
    assert.deepEqual(result.adopted, exact.adopted)
    assert.deepEqual(result.checkpoint, exact.checkpoint)
    assert.equal(result.table.digest, exact.table.digest)
  }
  assert.throws(() => bakeGameWindow(changed, { ...window, checkpoints: [overflow] }), { code: 'E_GAME_VIEW_HISTORY' })
  const fallback = bakeGameWindow(changed, { ...window, checkpoints: [overflow], recoverPrefix: true })
  assert.equal(fallback.adopted, null)
  assert.equal(fallback.table.digest, exact.table.digest)
})

test('vehicle replay owns the adopted cursor and contact prefix during terrain callbacks', () => {
  const spec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const clock = { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 40 }
  const window = { from: 20, to: 40, terrainVersion: 'flat-height' }
  const opts = { spec, entities: ENTITIES, clock, heightAt: () => 0 }
  const { checkpoint } = bakeGameWindow(opts, { ...window, from: 0, to: 20 })
  const expected = bakeGameWindow(opts, { ...window, checkpoints: [checkpoint] })
  const supplied = structuredClone(checkpoint)
  const resumed = bakeGameWindow(
    {
      ...opts,
      heightAt() {
        supplied.nextFrame = 1
        supplied.inputPrefix = 'changed'
        supplied.motion.x += 500
        Object.assign(supplied.contactPrefix, { count: 50, digest: 99 })
        return 0
      }
    },
    { ...window, checkpoints: [supplied] }
  )
  assert.equal(supplied.nextFrame, 1)
  assert.deepEqual(resumed.adopted, expected.adopted)
  assert.deepEqual(resumed.checkpoint, expected.checkpoint)
  assert.equal(resumed.table.digest, expected.table.digest)
})

test('scene-rig vehicle replay has no chase pose table or switch-array allocation', async () => {
  const validFrames = 17
  const clock = { fps: 24, localFrame: 0, projectSeconds: 0, instanceStartFrame: 0, validFrames }
  const opts = {
    entities: ENTITIES,
    clock,
    spec: specOf(
      gameDoc({
        camera: { mode: 'scene', distance: 7, height: 3, lookAhead: 5, damping: 0.5 },
        inputs: [
          { frame: 0, action: 'throttle', value: 1 },
          { frame: 5, action: 'camera', value: 1 }
        ]
      })
    )
  }
  const range = { from: 0, to: validFrames }
  const bakeAndCount = (spec: GameSpec) => {
    const arrays: { floats: number[]; switches: number[] } = { floats: [], switches: [] }
    const floats = globalThis.Float32Array
    const switches = globalThis.Int8Array
    try {
      globalThis.Float32Array = new Proxy(floats, {
        construct(target, args, newTarget) {
          if (typeof args[0] === 'number') arrays.floats.push(args[0])
          return Reflect.construct(target, args, newTarget)
        }
      })
      globalThis.Int8Array = new Proxy(switches, {
        construct(target, args, newTarget) {
          if (typeof args[0] === 'number') arrays.switches.push(args[0])
          return Reflect.construct(target, args, newTarget)
        }
      })
      return { ...bakeGameWindow({ ...opts, spec }, range), arrays }
    } finally {
      globalThis.Float32Array = floats
      globalThis.Int8Array = switches
    }
  }
  const sceneRig = bakeAndCount(opts.spec)
  const none = bakeAndCount({ ...opts.spec, camera: null })
  const chase = bakeAndCount({ ...opts.spec, camera: { ...opts.spec.camera!, mode: 'chase' } })
  assert.deepEqual(sceneRig.arrays.floats, none.arrays.floats)
  assert.deepEqual(sceneRig.arrays.switches, [])
  assert.deepEqual(none.arrays.switches, [])
  assert.deepEqual(chase.arrays.switches, [validFrames])
  assert.equal(chase.arrays.floats.length, sceneRig.arrays.floats.length + 1)
  const { bytes, floats } = estimateTable(validFrames, ENTITIES.length)
  assert.equal(sceneRig.table.bytesStored, bytes)
  assert.equal(sceneRig.checkpoint.chase, null)
  assert.equal(chase.table.cameraAt(10).kind, 'chase')
  for (const frame of [16, 0, 10, 5, 16]) {
    assert.deepEqual(sceneRig.table.cameraAt(frame), { kind: 'scene' })
    assert.deepEqual(sceneRig.table.poseAt(frame), chase.table.poseAt(frame))
  }

  // Verify that the formal L2 prepare entry uses the same channel layout.
  const mount = createDomainMount([])
  const spec = { ...opts.spec, budget: { maxTableFloats: floats } }
  const drawn: string[] = []
  bindVehicleMotion(THREE)(
    { instancePath: 'race', clock, domain: mount.forInstance('race') },
    mountedFixture(spec),
    (state) => drawn.push(state.camera.kind)
  )
  await mount.prepare()
  mount.sample(10 / clock.fps)
  assert.deepEqual(drawn, ['scene'])
  await mount.dispose()
})

test('late vehicle capture commits unpublished history while preserving sealed contact and camera results', () => {
  const from = 9001
  const to = from + 19
  const clock = { fps: 120, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: to }
  const sourceClock = { authoredFps: 120, physicsFps: 12, maxStepsPerOutputFrame: 1 }
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  const obstacle: BakeEntityInput = {
    ...ENTITIES[1]!,
    position: [0, 0.45, 2],
    collider: { shape: 'sphere', radius: 0.5 }
  }

  for (const damping of [null, 0, 0.7]) {
    const spec = specOf(
      gameDoc({
        vehicle: vehicle({ engineForce: 960 }),
        inputs: [
          { frame: 0, action: 'throttle', value: 1 },
          { frame: 0, action: 'camera', value: 1 },
          { frame: 120, action: 'throttle', value: 0 }
        ],
        ...(damping === null ? {} : { camera: { mode: 'chase', damping, distance: 7, height: 3, lookAhead: 5 } })
      })
    )
    const opts = { spec, entities: [kart, obstacle], sourceClock, clock }
    const full = bakeGameWindow(opts, { from: 0, to })
    const prefix = bakeGameWindow(opts, { from: 0, to: from })
    const cold = bakeGameWindow(opts, { from, to, recoverPrefix: true })
    const resumed = bakeGameWindow(opts, { from, to, checkpoints: [prefix.checkpoint] })

    assert.ok(prefix.checkpoint.contactPrefix.count > 0, 'earlier collisions are not replaced by an empty history')
    assert.equal(cold.checkpoint.viewTrace, null, 'oversize ancestry cannot be created by the shortcut')
    assert.equal(resumed.checkpoint.viewTrace?.from, from, 'short continuation still seals a new ancestry delta')
    assert.equal(cold.steps, full.steps)
    assert.ok(resumed.steps < cold.steps)
    for (const capture of [cold, resumed]) {
      assert.deepEqual(capture.checkpoint.motion, full.checkpoint.motion)
      assert.deepEqual(capture.checkpoint.chase, full.checkpoint.chase)
      assert.deepEqual(capture.checkpoint.contactPrefix, full.checkpoint.contactPrefix)
      assert.deepEqual(
        capture.contacts,
        full.contacts.filter(({ step }) => step >= 900)
      )
      for (const frame of [to - 1, from, from + 3, from]) {
        assert.deepEqual(capture.table.poseAt(frame), full.table.poseAt(frame))
        assert.deepEqual(capture.table.worldVelocityAt(frame), full.table.worldVelocityAt(frame))
        assert.deepEqual(capture.table.cameraAt(frame), full.table.cameraAt(frame))
      }
    }
  }
})

test('cold late windows preserve the boundary step contact and validate neutral chase history', () => {
  const from = 9001
  const to = 9020
  const clock = { fps: 120, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: to }
  const sourceClock = { authoredFps: 120, physicsFps: 12, maxStepsPerOutputFrame: 1 }
  const kart: BakeEntityInput = { ...ENTITIES[0]!, collider: { shape: 'sphere', radius: 0.5 } }
  const obstacle: BakeEntityInput = {
    ...ENTITIES[1]!,
    position: [0, 0.45, 1.005],
    collider: { shape: 'sphere', radius: 0.5 }
  }
  const boundarySpec = validateGameSpec(
    gameDoc({
      vehicle: vehicle({ engineForce: 960 }),
      inputs: [{ frame: from - 1, action: 'throttle', value: 1 }]
    }),
    { ...CTX, durationFrames: to }
  )
  const opts = { spec: boundarySpec, entities: [kart, obstacle], sourceClock, clock }
  const full = bakeGameWindow(opts, { from: 0, to })
  const prefix = bakeGameWindow(opts, { from: 0, to: from })
  const cold = bakeGameWindow(opts, { from, to, recoverPrefix: true })
  const resumed = bakeGameWindow(opts, { from, to, checkpoints: [prefix.checkpoint] })
  assert.deepEqual(prefix.contacts, [])
  assert.equal(prefix.checkpoint.contactPrefix.count, 0)
  assert.ok(full.contacts.some(({ step, contact }) => step === 900 && contact.kind === 'enter'))
  for (const capture of [cold, resumed]) {
    assert.deepEqual(capture.contacts, full.contacts)
    assert.deepEqual(capture.checkpoint.contactPrefix, full.checkpoint.contactPrefix)
    assert.deepEqual(capture.checkpoint.motion, full.checkpoint.motion)
  }

  const chaseSpec = specOf(
    gameDoc({
      vehicle: vehicle({ engineForce: 960 }),
      inputs: [{ frame: 0, action: 'throttle', value: 1 }],
      camera: { mode: 'chase', damping: 0, distance: 7, height: 3, lookAhead: 5 }
    })
  )
  assert.throws(
    () =>
      bakeGameWindow(
        {
          ...opts,
          spec: chaseSpec,
          entities: [kart],
          heightAt: (_x, z) => (Math.abs(z - 1.2027777777777777) < 1e-12 ? NaN : 0)
        },
        { from, to, recoverPrefix: true, terrainVersion: 'invalid-interior-ground' }
      ),
    { code: 'E_GAME_SOURCE_CLOCK' }
  )
})

test('mounted cold recovery admits exactly the widest table that fits and rejects the extra row before staging', async () => {
  const total = 9006
  const from = 9000
  const count = 5
  const fps = 120
  const sourceClock = { authoredFps: 120, physicsFps: 12, maxStepsPerOutputFrame: 1 }
  const layout = estimateTable(count, ENTITIES.length)
  const baseSpec = specOf(gameDoc({ inputs: [{ frame: 0, action: 'throttle', value: 1 }] }))
  const spec = { ...baseSpec, budget: { maxTableFloats: layout.floats } }
  const clock = { fps, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: total }
  const baseline = bakeGameWindow({ spec: baseSpec, clock, sourceClock, entities: ENTITIES }, { from: 0, to: total })
  type Sample = Parameters<Parameters<ReturnType<typeof bindVehicleMotion>>[2]>[0]
  function capture(to: number) {
    const mount = createDomainMount([])
    const samples: Sample[] = []
    const staged: number[] = []
    bindVehicleMotion(THREE, () => ({
      from,
      to,
      sourceClock,
      stage: (_checkpoint, steps) => staged.push(steps)
    }))({ instancePath: 'far-race', clock, domain: mount.forInstance('far-race') }, mountedFixture(spec), (sample) =>
      samples.push(sample)
    )
    return { mount, staged, samples }
  }
  const allowed = capture(from + count)
  const refused = capture(from + count + 1)
  try {
    const receipt = (await allowed.mount.prepare()).records[0]!
    assert.equal(receipt.tableBytes, layout.bytes)
    assert.deepEqual(allowed.staged, [901])
    assert.equal(receipt.checkpoint?.replaySteps, 901)
    assert.equal(receipt.checkpoint?.checkpointBytes, 0)
    for (const frame of [9004, 9000, 9003, 9000]) {
      allowed.mount.sample(frame / fps)
      assert.deepEqual(
        allowed.samples.at(-1)!.root.position,
        baseline.table.poseAt(frame).find((pose) => pose.id === 'kart')!.position
      )
      assert.deepEqual(allowed.samples.at(-1)!.root.worldVelocity, baseline.table.worldVelocityAt(frame))
    }
    const previous = allowed.samples.length
    allowed.mount.sample((from - 1) / fps)
    allowed.mount.sample((from + count) / fps)
    assert.equal(allowed.samples.length, previous)
    await assert.rejects(refused.mount.prepare(), { code: 'E_DOMAIN_L2_CAPACITY' })
    assert.deepEqual(refused.staged, [])
  } finally {
    await allowed.mount.dispose()
    await refused.mount.dispose()
  }
})
