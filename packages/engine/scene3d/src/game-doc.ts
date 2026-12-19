import {
  appendSourceEvents,
  createDomainClock,
  EMPTY_SOURCE_EVENTS,
  prepareSourceSteps,
  sourceEventSecond,
  timeOf,
  type DomainClock
} from '@framegantry/det'
import type { PlayDoc } from '@framegantry/schema'
import type { Vec3 } from './model-doc.ts'
import { fail, int, isObject, num, onlyKeys, vec } from './validate.ts'
import { prepareVehicleInput } from './motion/vehicle-input.ts'
import { vehicleSourceClock, type VehicleSourceClock } from './motion/vehicle-clock.ts'
import {
  VEHICLE_SOLVER_VERSION,
  solveVehicleMotion,
  initialVehicleMotion,
  type VehicleMotionState
} from './motion/vehicle-step.ts'
import { restoreVehiclePrefix, type VehicleWindowCheckpoint } from './motion/replay.ts'
import { commitVehicleFrame } from './motion/vehicle-frame-table.ts'
import { prepareHorizontalRegions } from './motion/horizontal-regions.ts'
import {
  encodeViewTrace,
  vehicleChaseView,
  VIEW_TRACE_FRAMES,
  type ChaseRootRow
} from './motion/vehicle-view-history.ts'

/**
 * 3D 游戏系统：烘焙表、固定步长物理、街机载具层、AI 控制、HUD 读数。
 *
 * 三条判据决定这里的所有形状：
 *  - 产物是可重放的成片：帧是唯一时间单位，输入是「帧号 → 动作」的时间线；
 *    没有实时输入、没有墙钟、没有可变步长。
 *  - 烘焙而不是逐帧积分：mount 期一次算完全片，drawAt 只查表。
 *    顺序渲染与任意帧 seek 因此同帧同画面；在 drawAt 里推进一步会让独立取帧分叉。
 *  - 地形与物理同源：高度只经调用方给的 heightAt 读取，而它必须来自渲染网格
 *    用的那一份 heights 数组（built.terrain.heightAt）。本模块不重新对噪声采样。
 *
 * 物理模拟使用固定步长求解器。通过烘焙摘要和乱序抽样核对结果的可复现性。
 * 形状：刚体（质量 + 惯性用位置/朝向表示）、四角高度采样 + 车身弹簧阻尼、
 * 声明式碰撞体（box/sphere/capsule）的水平分离。单线程、按 id 排序后构造。
 *
 * 本模块不 import three：烘焙表是纯数值，单测不需要浏览器。
 * 粒子绘制采样可复用 det.motionPhase 的帧时钟；粒子数仍受 game budget.particles 约束，
 * 烘焙表内存仍受 maxTableFloats 约束，两者不另设时钟或隐式扩大预算。
 */

export type GameAction = 'throttle' | 'brake' | 'steer' | 'nitro' | 'camera'

/** 动作名是封闭枚举：新增动作要同时改这里与值域表。 */
export const GAME_ACTIONS: readonly GameAction[] = ['throttle', 'brake', 'steer', 'nitro', 'camera']

/** 每个动作的值域（「值域声明」）。camera 只有 0 / 1 两档。 */
const ACTION_RANGE: Record<GameAction, [number, number]> = {
  throttle: [0, 1],
  brake: [0, 1],
  steer: [-1, 1],
  nitro: [0, 1],
  camera: [0, 1]
}

export interface GameInput {
  /** 整数帧号，范围 [0, durationFrames-1] */
  frame: number
  action: GameAction
  value: number
}

export interface VehicleSpec {
  /** 底盘实体 id：必须是场景里的 dynamic 实体（引用完整性在校验期判） */
  entity: string
  mass: number
  wheelbase: number
  track: number
  wheelRadius: number
  /** 底盘中心离地高度（悬挂静止长度） */
  rideHeight: number
  /** 驱动（N）/ 制动（N） */
  engineForce: number
  brakeForce: number
  /** 空气/滚阻系数（1/s），作用在速度上：accel -= drag * speed */
  drag: number
  maxSpeed: number
  /** 前轮最大转角（度），正值向右 */
  steerMax: number
  /** 侧向抓地 0..1：越小越容易漂；1 = 不产生侧滑 */
  grip: number
  suspension: { stiffness: number; damping: number }
  nitro: { boost: number; durationSec: number; rechargeSec: number }
  /** 需要按烘焙表转动的模型节点（轮子）；只记录角度，绑定由组件做 */
  wheelNodes: string[]
  start: { position: Vec3; heading: number }
}

export interface AiSpec {
  /** 赛道中心线；闭环，按顺序连线，末点接回首点 */
  waypoints: Vec3[]
  /** 基础目标速度（m/s） */
  targetSpeed: number
  /** 每个航点的速度上限（与 waypoints 等长）；缺省用 targetSpeed */
  speeds?: number[]
  /** 前瞻距离（米）：取中心线上这一点做转向目标 */
  lookahead: number
  /** 橡皮筋属可选档；当前没有对照目标 → 非 0 值直接拒绝，不静默忽略 */
  rubberBand?: number
}

export interface GameCameraSpec {
  /** scene = 用场景文档里的相机；chase = 在烘焙里跟着车算一路 */
  mode: 'scene' | 'chase'
  distance: number
  height: number
  lookAhead: number
  /** 0 = 立即贴到目标位姿；1 = 最懒（每帧只走 5%） */
  damping: number
}

export interface GameHudSpec {
  speedUnit: 'kmh' | 'ms'
  showNitro: boolean
  showProgress: boolean
}

export interface GameSpec {
  vehicle: VehicleSpec
  inputs: GameInput[]
  ai: AiSpec | null
  camera: GameCameraSpec | null
  hud: GameHudSpec
  budget: { maxTableFloats?: number }
}

const GAME_KEYS = ['vehicle', 'inputs', 'ai', 'camera', 'hud', 'budget']
const VEHICLE_KEYS = [
  'entity',
  'mass',
  'wheelbase',
  'track',
  'wheelRadius',
  'rideHeight',
  'engineForce',
  'brakeForce',
  'drag',
  'maxSpeed',
  'steerMax',
  'grip',
  'suspension',
  'nitro',
  'wheelNodes',
  'start'
]
const AI_KEYS = ['waypoints', 'targetSpeed', 'speeds', 'lookahead', 'rubberBand']
const CAMERA_KEYS = ['mode', 'distance', 'height', 'lookAhead', 'damping']
const HUD_KEYS = ['speedUnit', 'showNitro', 'showProgress']

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function normalizeVehicle(raw: unknown, where: string, ctx: GameValidateContext): VehicleSpec {
  if (!isObject(raw)) fail('E_GAME_SHAPE', where, 'vehicle must be an object')
  onlyKeys(raw, VEHICLE_KEYS, where)
  const entity = raw.entity
  if (typeof entity !== 'string' || entity.length === 0)
    fail('E_GAME_VEHICLE', where + '/entity', 'vehicle.entity must name the chassis entity')
  if (!ctx.entityIds.has(entity))
    fail('E_GAME_REF_MISSING', where + '/entity', 'unknown vehicle entity ' + entity + '; add it to scene entities')
  if (!ctx.dynamicIds.has(entity))
    fail(
      'E_GAME_VEHICLE_MOTION',
      where + '/entity',
      'vehicle entity ' + entity + ' must declare physics.motion = dynamic (it is driven by the bake)'
    )
  const supRaw = raw.suspension
  if (!isObject(supRaw)) fail('E_GAME_SHAPE', where + '/suspension', 'suspension must be an object')
  onlyKeys(supRaw, ['stiffness', 'damping'], where + '/suspension')
  const nitroRaw = raw.nitro
  if (!isObject(nitroRaw)) fail('E_GAME_SHAPE', where + '/nitro', 'nitro must be an object')
  onlyKeys(nitroRaw, ['boost', 'durationSec', 'rechargeSec'], where + '/nitro')
  const startRaw = raw.start
  if (!isObject(startRaw)) fail('E_GAME_SHAPE', where + '/start', 'start must be an object')
  onlyKeys(startRaw, ['position', 'heading'], where + '/start')
  if (!Array.isArray(raw.wheelNodes) || raw.wheelNodes.some((n) => typeof n !== 'string'))
    fail('E_GAME_VEHICLE', where + '/wheelNodes', 'wheelNodes must be a string array of model node ids')
  return {
    entity,
    mass: num(raw.mass, where + '/mass', { positive: true, max: 5000 }),
    wheelbase: num(raw.wheelbase, where + '/wheelbase', { positive: true, max: 10 }),
    track: num(raw.track, where + '/track', { positive: true, max: 6 }),
    wheelRadius: num(raw.wheelRadius, where + '/wheelRadius', { positive: true, max: 2 }),
    rideHeight: num(raw.rideHeight, where + '/rideHeight', { positive: true, max: 5 }),
    engineForce: num(raw.engineForce, where + '/engineForce', { min: 0, max: 1000000 }),
    brakeForce: num(raw.brakeForce, where + '/brakeForce', { min: 0, max: 1000000 }),
    drag: num(raw.drag, where + '/drag', { min: 0, max: 100 }),
    maxSpeed: num(raw.maxSpeed, where + '/maxSpeed', { positive: true, max: 120 }),
    steerMax: num(raw.steerMax, where + '/steerMax', { positive: true, max: 60 }),
    grip: num(raw.grip, where + '/grip', { min: 0, max: 1 }),
    suspension: {
      stiffness: num(supRaw.stiffness, where + '/suspension/stiffness', { min: 0, max: 100000 }),
      damping: num(supRaw.damping, where + '/suspension/damping', { min: 0, max: 10000 })
    },
    nitro: {
      boost: num(nitroRaw.boost, where + '/nitro/boost', { min: 0, max: 5 }),
      durationSec: num(nitroRaw.durationSec, where + '/nitro/durationSec', { positive: true, max: 60 }),
      rechargeSec: num(nitroRaw.rechargeSec, where + '/nitro/rechargeSec', { positive: true, max: 120 })
    },
    wheelNodes: raw.wheelNodes as string[],
    start: {
      position: vec(startRaw.position, 3, where + '/start/position') as Vec3,
      heading: num(startRaw.heading, where + '/start/heading', { min: -720, max: 720 })
    }
  }
}

function normalizeInputs(raw: unknown, where: string, durationFrames: number): GameInput[] {
  if (!Array.isArray(raw)) fail('E_GAME_SHAPE', where, 'inputs must be an array of {frame, action, value}')
  return raw.map((item, i) => {
    const at = where + '/' + i
    if (!isObject(item)) fail('E_GAME_SHAPE', at, 'input must be an object')
    onlyKeys(item, ['frame', 'action', 'value'], at)
    const frame = int(item.frame, at + '/frame', 0, durationFrames - 1)
    const action = item.action
    if (typeof action !== 'string' || !(GAME_ACTIONS as readonly string[]).includes(action))
      fail('E_GAME_ACTION', at + '/action', 'action must be one of ' + GAME_ACTIONS.join(', '))
    const range = ACTION_RANGE[action as GameAction]
    const value = num(item.value, at + '/value', { min: range[0], max: range[1] })
    if (action === 'camera' && value !== Math.trunc(value))
      fail('E_GAME_ACTION', at + '/value', 'camera is a switch: value must be 0 or 1, got ' + value)
    return { frame, action: action as GameAction, value }
  })
}

function normalizeAi(raw: unknown, where: string): AiSpec {
  if (!isObject(raw)) fail('E_GAME_SHAPE', where, 'ai must be an object')
  onlyKeys(raw, AI_KEYS, where)
  if (!Array.isArray(raw.waypoints) || raw.waypoints.length < 2)
    fail('E_GAME_AI', where + '/waypoints', 'ai needs >= 2 waypoints (a closed centre line)')
  const waypoints = raw.waypoints.map((w, i) => vec(w, 3, where + '/waypoints/' + i) as Vec3)
  const targetSpeed = num(raw.targetSpeed, where + '/targetSpeed', { positive: true, max: 200 })
  const out: AiSpec = {
    waypoints,
    targetSpeed,
    lookahead: num(raw.lookahead, where + '/lookahead', { positive: true, max: 200 })
  }
  if (raw.speeds !== undefined) {
    if (!Array.isArray(raw.speeds) || raw.speeds.length !== waypoints.length)
      fail('E_GAME_AI', where + '/speeds', 'speeds must have one entry per waypoint (' + waypoints.length + ')')
    out.speeds = raw.speeds.map((s, i) => num(s, where + '/speeds/' + i, { positive: true, max: 200 }))
  }
  if (raw.rubberBand !== undefined) {
    const rb = num(raw.rubberBand, where + '/rubberBand', { min: 0, max: 0.5 })
    if (rb !== 0)
      fail(
        'E_GAME_RUBBER_BAND_NOT_IMPLEMENTED',
        where + '/rubberBand',
        'rubber band needs a reference pace to pull against; set rubberBand to 0 or omit it'
      )
    out.rubberBand = 0
  }
  return out
}

function normalizeCamera(raw: unknown, where: string): GameCameraSpec {
  if (!isObject(raw)) fail('E_GAME_SHAPE', where, 'camera must be an object')
  onlyKeys(raw, CAMERA_KEYS, where)
  if (raw.mode !== 'scene' && raw.mode !== 'chase')
    fail('E_GAME_CAMERA', where + '/mode', 'mode must be scene (scene doc rig) or chase (baked with the vehicle)')
  return {
    mode: raw.mode,
    distance: num(raw.distance, where + '/distance', { positive: true, max: 100 }),
    height: num(raw.height, where + '/height', { min: 0, max: 100 }),
    lookAhead: num(raw.lookAhead, where + '/lookAhead', { min: 0, max: 100 }),
    damping: num(raw.damping, where + '/damping', { min: 0, max: 1 })
  }
}

function normalizeHud(raw: unknown, where: string): GameHudSpec {
  if (!isObject(raw)) fail('E_GAME_SHAPE', where, 'hud must be an object')
  onlyKeys(raw, HUD_KEYS, where)
  const unit = raw.speedUnit ?? 'kmh'
  if (unit !== 'kmh' && unit !== 'ms') fail('E_GAME_HUD', where + '/speedUnit', 'speedUnit must be kmh or ms')
  const bool = (v: unknown, at: string, dflt: boolean): boolean => {
    if (v === undefined) return dflt
    if (typeof v !== 'boolean') fail('E_GAME_HUD', at, 'expected a boolean')
    return v
  }
  return {
    speedUnit: unit,
    showNitro: bool(raw.showNitro, where + '/showNitro', true),
    showProgress: bool(raw.showProgress, where + '/showProgress', true)
  }
}

export interface GameValidateContext {
  entityIds: Set<string>
  /** 声明为 dynamic 的实体：车辆必须是其中之一（静态实体被烘焙驱动等于改场景语义） */
  dynamicIds: Set<string>
  durationFrames: number
}

/** 结构校验：未知字段拒绝、动作封闭、值域声明、引用完整性。 */
export function validateGameSpec(raw: unknown, ctx: GameValidateContext): GameSpec {
  if (!isObject(raw)) fail('E_GAME_SHAPE', '', 'game must be an object')
  onlyKeys(raw, GAME_KEYS, '')
  const spec: GameSpec = {
    vehicle: normalizeVehicle(raw.vehicle, '/game/vehicle', ctx),
    inputs: normalizeInputs(raw.inputs ?? [], '/game/inputs', ctx.durationFrames),
    ai: raw.ai === undefined || raw.ai === null ? null : normalizeAi(raw.ai, '/game/ai'),
    camera: raw.camera === undefined || raw.camera === null ? null : normalizeCamera(raw.camera, '/game/camera'),
    hud:
      raw.hud === undefined
        ? { speedUnit: 'kmh', showNitro: true, showProgress: true }
        : normalizeHud(raw.hud, '/game/hud'),
    budget: {}
  }
  if (raw.budget !== undefined) {
    if (!isObject(raw.budget)) fail('E_GAME_SHAPE', '/game/budget', 'budget must be an object')
    onlyKeys(raw.budget, ['maxTableFloats'], '/game/budget')
    if (raw.budget.maxTableFloats !== undefined) {
      spec.budget.maxTableFloats = int(raw.budget.maxTableFloats, '/game/budget/maxTableFloats', 7, 1e9)
    }
  }
  return spec
}

// ---------------------------------------------------------------------------
// 烘焙表
// ---------------------------------------------------------------------------

export interface BakeEntityInput {
  id: string
  position: Vec3
  rotation: Vec3
  motion: 'static' | 'dynamic' | 'kinematic'
  collider?:
    | { shape: 'box'; size: Vec3 }
    | { shape: 'sphere'; radius: number }
    | { shape: 'capsule'; radius: number; height: number }
}

export interface BakeOptions {
  spec: GameSpec
  /** 场景里的实体（构造后的初始位姿）；内部按 id 排序，构造顺序不影响结果 */
  entities: BakeEntityInput[]
  /** 与渲染网格同一份高度数组的采样函数；缺省 = 平地 0 */
  heightAt?: (x: number, z: number) => number
  /** Host-owned static constraint generation; absence is not empty space. */
  constraintRevision?: (id: string) => boolean | number
  clock: DomainClock
  /** Separate authoring and physics rates for privately configured preparation. */
  sourceClock?: VehicleSourceClock
  /** 表规模上限（float 个数）。只约束内存，不判质量；缺省不设限（阈值属 ） */
  maxTableFloats?: number
}

interface VehicleWindow {
  from: number
  to: number
  terrainVersion?: string
  worldSourceKey?: readonly [worldKey: string, ownerKey: string, objectKey: string]
  checkpoints?: readonly VehicleWindowCheckpoint[]
  /** Host may replay from an earlier compatible checkpoint or from the initial state. */
  recoverPrefix?: boolean
}

export interface BakedEntityPose {
  id: string
  position: Vec3
  rotation: Vec3
}

export interface HudValues {
  frame: number
  speedMs: number
  speedKmh: number
  /** 氮气存量 0..1 */
  nitro: number
  /** 赛道进度 0..1（无 AI 时退化为帧进度） */
  progress: number
  /** 转向输入 -1..1（车轮转向视觉用） */
  steering: number
}

export type BakedCamera = { kind: 'scene' } | { kind: 'chase'; position: Vec3; lookAt: Vec3 }

export interface BakedTable {
  /** per-frame = 每帧都存；keyframe = 只存关键帧 + 插值 */
  mode: 'per-frame' | 'keyframe'
  stride: number
  durationFrames: number
  /** 已按 id 排序 */
  entityIds: string[]
  framesStored: number
  floatsStored: number
  bytesStored: number
  worldVelocityAt(frame: number): Vec3
  /**
   * 内容摘要：覆盖存储模式、时长、实体 id 与全部数值通道。
   * 它不是门禁判据（门禁仍看画面），是用来把「同一输入两次烘焙是否一致」变成一次哈希比较。
   */
  digest: string
  /** 同帧同动作的后写覆盖先写：覆盖不静默，逐条留下记录 */
  overrides: Array<{ frame: number; action: GameAction; from: number; to: number }>
  poseAt(frame: number): BakedEntityPose[]
  cameraAt(frame: number): BakedCamera
  hudAt(frame: number): HudValues
  speedAt(frame: number): number
  wheelSpinAt(frame: number): number
}

function fnv(seed: number, bytes: Uint8Array): number {
  let h = seed >>> 0
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i] as number
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** 每实体位置和旋转；车辆另存世界速度、轮转及四项 HUD。相机切换按原帧保留一字节。 */
export function estimateTable(
  durationFrames: number,
  entityCount: number,
  camera = false
): { floats: number; bytes: number } {
  const frames = Math.max(0, durationFrames)
  const floats = frames * (Math.max(0, entityCount) * 6 + 3 + 5 + (camera ? 6 : 0))
  return { floats, bytes: floats * Float32Array.BYTES_PER_ELEMENT + (camera ? frames : 0) }
}

export interface PlayParticleRequest {
  id?: string
  count: number
}

export interface PlayBakeOptions {
  /** 编译期统计到的粒子请求；缺省空集（0 粒子）。 */
  particles?: readonly PlayParticleRequest[]
}

export interface PlayBakeResult {
  kind: 'play-bake'
  id: string
  durationFrames: number
  fps: number
  rules: PlayDoc['rules']
  spawn: PlayDoc['spawn']
  spawns: Array<{ id: string; anchor: PlayDoc['spawn']['anchor']; position: Vec3 }>
  budget: PlayDoc['budget']
  particleCount: number
}

/**
 * PlayDoc 的编译期装配宿主：纯数据进、纯 spawn 表出，不做 drawAt 物理推进。
 * 粒子实际请求数由编译调用方提供；超出文档预算时在进入渲染前以 E_GAME_BUDGET 拒绝。
 */
export function playBake(doc: PlayDoc, opts: PlayBakeOptions = {}): PlayBakeResult {
  if (typeof doc !== 'object' || doc === null || doc.kind !== 'play') {
    fail('E_GAME_PLAY_DOC', '/', 'expected a PlayDoc (kind: play)')
  }
  if (!Number.isInteger(doc.durationFrames) || doc.durationFrames <= 0) {
    fail('E_GAME_PLAY_DOC', '/durationFrames', 'durationFrames must be a positive integer')
  }
  if (!Number.isFinite(doc.fps) || doc.fps <= 0) {
    fail('E_GAME_PLAY_DOC', '/fps', 'fps must be a positive finite number')
  }
  if (!Number.isInteger(doc.spawn.count) || doc.spawn.count < 1) {
    fail('E_GAME_PLAY_DOC', '/spawn/count', 'spawn.count must be a positive integer')
  }
  if (!Number.isInteger(doc.budget.entities) || doc.budget.entities < 0) {
    fail('E_GAME_PLAY_DOC', '/budget/entities', 'budget.entities must be a non-negative integer')
  }
  if (!Number.isInteger(doc.budget.particles) || doc.budget.particles < 0) {
    fail('E_GAME_PLAY_DOC', '/budget/particles', 'budget.particles must be a non-negative integer')
  }
  if (doc.spawn.count > doc.budget.entities) {
    fail(
      'E_GAME_BUDGET',
      '/budget/entities',
      'spawn requests ' + doc.spawn.count + ' entities; budget.entities is ' + doc.budget.entities
    )
  }
  const requests = opts.particles ?? []
  let particleCount = 0
  for (const [i, request] of requests.entries()) {
    if (!Number.isInteger(request.count) || request.count < 0) {
      fail('E_GAME_PARTICLE_COUNT', '/particles/' + i + '/count', 'particle count must be a non-negative integer')
    }
    particleCount += request.count
  }
  if (particleCount > doc.budget.particles) {
    fail(
      'E_GAME_BUDGET',
      '/budget/particles',
      'compile requests ' + particleCount + ' particles; budget.particles is ' + doc.budget.particles
    )
  }
  const at = [...doc.spawn.at] as Vec3
  return {
    kind: 'play-bake',
    id: doc.id,
    durationFrames: doc.durationFrames,
    fps: doc.fps,
    rules: { ...doc.rules },
    spawn: { ...doc.spawn, at },
    spawns: Array.from({ length: doc.spawn.count }, (_, i) => ({
      id: 'spawn-' + String(i).padStart(4, '0'),
      anchor: doc.spawn.anchor,
      position: [...at] as Vec3
    })),
    budget: { ...doc.budget },
    particleCount
  }
}

interface TrackIndex {
  total: number
  cum: number[]
  segLen: number[]
}

function trackIndex(waypoints: Vec3[]): TrackIndex {
  const n = waypoints.length
  const segLen: number[] = []
  const cum: number[] = [0]
  let total = 0
  for (let i = 0; i < n; i++) {
    const a = waypoints[i] as Vec3
    const b = waypoints[(i + 1) % n] as Vec3
    const d = Math.hypot(b[0] - a[0], b[2] - a[2])
    segLen.push(d)
    total += d
    cum.push(total)
  }
  return { total, cum, segLen }
}

function pointAtArc(waypoints: Vec3[], track: TrackIndex, arc: number): Vec3 {
  const n = waypoints.length
  if (track.total <= 0) return [...(waypoints[0] as Vec3)] as Vec3
  let a = ((arc % track.total) + track.total) % track.total
  for (let i = 0; i < n; i++) {
    const len = track.segLen[i] as number
    if (a <= len || i === n - 1) {
      const t = len > 0 ? Math.min(1, a / len) : 0
      const p = waypoints[i] as Vec3
      const q = waypoints[(i + 1) % n] as Vec3
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]
    }
    a -= len
  }
  return [...(waypoints[0] as Vec3)] as Vec3
}

/** 投影到中心线：返回弧长位置与最近航点下标。 */
function projectOnTrack(waypoints: Vec3[], track: TrackIndex, x: number, z: number): { arc: number; index: number } {
  const n = waypoints.length
  let best = { d2: Infinity, arc: 0, index: 0 }
  for (let i = 0; i < n; i++) {
    const a = waypoints[i] as Vec3
    const b = waypoints[(i + 1) % n] as Vec3
    const dx = b[0] - a[0]
    const dz = b[2] - a[2]
    const len2 = dx * dx + dz * dz
    const t = len2 > 0 ? clamp(((x - a[0]) * dx + (z - a[2]) * dz) / len2, 0, 1) : 0
    const px = a[0] + dx * t
    const pz = a[2] + dz * t
    const d2 = (x - px) * (x - px) + (z - pz) * (z - pz)
    if (d2 < best.d2) best = { d2, arc: (track.cum[i] as number) + (track.segLen[i] as number) * t, index: i }
  }
  return { arc: best.arc, index: best.index }
}

function horizontalRadius(c: BakeEntityInput['collider']): number {
  if (!c) return 0
  if (c.shape === 'box') return Math.hypot(c.size[0] / 2, c.size[2] / 2)
  return c.radius
}

/**
 * 一次烘焙：输入 = 场景实体 + 游戏配置 + 帧率，输出 = 逐帧查表。
 * 固定步长 dt = 1/fps，单线程；不做任何跨调用状态。同一输入两次烘焙 digest 相同。
 */
export function bakeGame(opts: BakeOptions): BakedTable {
  return prepareGame(opts).table
}

export interface VehicleCommittedContact {
  /** Source-step index, independent of the output sampling rate. */
  readonly step: number
  readonly order: number
  readonly seconds: number
  readonly contact: ReturnType<typeof solveVehicleMotion>['horizontalContacts'][number]
}

interface PreparedVehicleWindow {
  table: BakedTable
  checkpoint: VehicleWindowCheckpoint
  steps: number
  adopted: Pick<VehicleWindowCheckpoint, 'source' | 'inputPrefix' | 'nextFrame' | 'sourceStep' | 'contactPrefix'> | null
  contacts: readonly VehicleCommittedContact[]
}

/** Internal window data; never emits effects during prepare or seek. */
export function bakeGameWindow(opts: BakeOptions, window: VehicleWindow): PreparedVehicleWindow {
  const prepared = prepareGame(opts, window)
  return {
    table: prepared.table,
    checkpoint: prepared.checkpoint!,
    steps: prepared.steps,
    adopted: prepared.adopted,
    contacts: prepared.contacts
  }
}

function checkpointIdentity(data: unknown): string {
  return JSON.stringify(data, (_field, value: unknown) => (Object.is(value, -0) ? { negativeZero: true } : value))
}

/** Shared preparation for the actual live race and offline source. */
export function prepareVehicleWorld(
  opts: Pick<BakeOptions, 'spec' | 'entities' | 'heightAt' | 'constraintRevision'>,
  dt: number
) {
  const v = opts.spec.vehicle
  const ground = opts.heightAt ?? (() => 0)

  // 构造顺序不影响结果：实体按 id 排序
  const entities = [...opts.entities].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const entityIds = entities.map((e) => e.id)
  const entityCount = entities.length
  if (entityCount === 0) fail('E_GAME_SHAPE', '/entities', 'bake needs at least one entity')
  if (!entityIds.includes(v.entity))
    fail('E_GAME_REF_MISSING', '/game/vehicle/entity', 'vehicle entity is not in the bake entity list')

  const vehicleEntity = entities.find((e) => e.id === v.entity) as BakeEntityInput
  const vehicleRadius = horizontalRadius(vehicleEntity.collider)
  const collisionCircles = entities
    .filter((e) => e.id !== v.entity && e.motion !== 'dynamic' && e.collider)
    .map((e) => {
      const stationaryRadius = horizontalRadius(e.collider)
      return {
        id: e.id,
        stationaryRadius,
        circle: { x: e.position[0], z: e.position[2], radius: vehicleRadius + stationaryRadius }
      }
    })

  function currentRotation(visible: VehicleMotionState): Vec3 {
    const { x, z, heading } = visible
    const wb2 = v.wheelbase / 2
    const tr2 = v.track / 2
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    const rx = Math.cos(heading)
    const rz = -Math.sin(heading)
    const sample = (ox: number, oz: number): number => ground(x + rx * ox + fx * oz, z + rz * ox + fz * oz)
    const front = (sample(-tr2, wb2) + sample(tr2, wb2)) / 2
    const rear = (sample(-tr2, -wb2) + sample(tr2, -wb2)) / 2
    const right = (sample(tr2, wb2) + sample(tr2, -wb2)) / 2
    const left = (sample(-tr2, wb2) + sample(-tr2, -wb2)) / 2
    // 姿态只做视觉夹紧（±0.35 rad），不影响轨迹；顺序是 YXZ（组件按此设 Euler order）
    const pitch = clamp(-(front - rear) / v.wheelbase, -0.35, 0.35)
    const roll = clamp((right - left) / v.track, -0.35, 0.35)
    return [pitch, heading, roll]
  }
  const model = {
    vehicle: v,
    dt,
    ground,
    collisionCircles: prepareHorizontalRegions(collisionCircles, opts.constraintRevision)
  }
  return { entities, entityIds, entityCount, vehicleRadius, collisionCircles, model, currentRotation }
}

type PreparedVehicleGame = Omit<PreparedVehicleWindow, 'checkpoint'> & {
  checkpoint?: VehicleWindowCheckpoint
  readVehicleFrame(frame: number): {
    pose: BakedEntityPose
    velocity: Vec3
    camera: BakedCamera
    hud: HudValues
    spin: number
  }
}

/** Internal mounted result, using the same table as direct tool and offline reads. */
export function prepareGame(
  opts: BakeOptions,
  window: VehicleWindow
): PreparedVehicleGame & { checkpoint: VehicleWindowCheckpoint }
export function prepareGame(opts: BakeOptions): PreparedVehicleGame
export function prepareGame(opts: BakeOptions, window?: VehicleWindow): PreparedVehicleGame {
  const spec = opts.spec
  const v = spec.vehicle
  const chaseCamera = spec.camera?.mode === 'chase' ? spec.camera : null
  const clock = createDomainClock(opts.clock)
  const { fps, validFrames: durationFrames } = clock
  const sourceTime = vehicleSourceClock(fps, durationFrames, spec.inputs, opts.sourceClock)
  const dt = timeOf(1, sourceTime.physicsFps)
  const inputPrefixAt = (nextFrame: number) => checkpointIdentity(sourceTime.motionPrefixAt(nextFrame))
  const {
    entities,
    entityIds,
    entityCount,
    vehicleRadius,
    collisionCircles,
    model: motionModel,
    currentRotation
  } = prepareVehicleWorld(opts, dt)

  const from = window?.from ?? 0
  const to = window?.to ?? durationFrames
  let source: string | undefined
  if (window) {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > durationFrames)
      fail('E_GAME_WINDOW', '/game/window', 'expected an in-range, nonempty integer [from,to) window')
    if (
      window.worldSourceKey &&
      (window.worldSourceKey.length !== 3 || !window.worldSourceKey.every((key) => key.trim()))
    )
      fail('E_GAME_WINDOW_SOURCE', '/game/window', 'explicit world checkpoint owner is not representable')
    if (opts.heightAt && !window.terrainVersion)
      fail('E_GAME_WINDOW_SOURCE', '/game/window', 'height samples require a versioned terrain')
    // Only values actually read before the next committed step are relevant.
    // The camera's recurrence has a separate receipt below: position/height,
    // cut mode and look target never enter the world/checkpoint source key.
    const { wheelNodes: _wheelNodes, ...dynamics } = v
    source = checkpointIdentity([
      'vehicle-window-v9',
      window.worldSourceKey ?? null,
      VEHICLE_SOLVER_VERSION,
      fps,
      clock.instanceStartFrame,
      durationFrames,
      dynamics,
      spec.ai,
      vehicleRadius,
      collisionCircles,
      opts.heightAt ? window.terrainVersion : null,
      ...(opts.sourceClock ? [opts.sourceClock.authoredFps, opts.sourceClock.physicsFps] : [])
    ])
  }

  // 表规模：先定存储模式（内存降级是的义务，阈值由调用方给）
  const perFrameFloats = estimateTable(1, entityCount, chaseCamera !== null).floats
  const rawFloats = (to - from) * perFrameFloats
  const limit = opts.maxTableFloats ?? spec.budget.maxTableFloats
  let mode: BakedTable['mode'] = 'per-frame'
  let stride = 1
  let framesStored = to - from
  if (limit !== undefined && rawFloats > limit) {
    if (window)
      fail(
        'E_GAME_BAKE_BUDGET',
        '/game/budget',
        `window [${from},${to}) requires ${rawFloats} floats, exceeds ${limit}, and cannot degrade to keyframes`
      )
    // Reserve both endpoints. Thinning by the ratio of original to
    // allowed floats can accidentally demand one extra row for the last frame.
    const availableRows = Math.floor(limit / perFrameFloats)
    const endpointRows = Math.min(durationFrames, 2)
    if (availableRows < endpointRows)
      fail(
        'E_GAME_BAKE_BUDGET',
        '/game/budget',
        `required keyframe endpoints need ${endpointRows * perFrameFloats} floats, exceed ${limit}` +
          '; shorten the clip, drop entities, or raise maxTableFloats'
      )
    mode = 'keyframe'
    stride = Math.ceil((durationFrames - 1) / (availableRows - 1))
    framesStored = Math.ceil((durationFrames - 1) / stride) + 1
  }
  // Reject an over-capacity delivery window before reconstructing a saved
  // camera recurrence or visiting checkpoint candidates.
  const restored =
    window && source !== undefined
      ? restoreVehiclePrefix({
          checkpoints: window.checkpoints ?? [],
          from,
          recoverPrefix: window.recoverPrefix === true,
          source,
          motionFields: Object.keys(initialVehicleMotion(v)) as Array<keyof VehicleMotionState>,
          stepAt: (frame) => sourceTime.atFrame(frame).step,
          inputPrefixAt,
          camera: chaseCamera
        })
      : undefined
  // Dense and thinned tables are both arithmetic grids. A clipped terminal
  // row is the only exception; no growing frame-index array is needed during
  // preparation or retained by the table's read closure.
  const frameAtSlot = (slot: number) => Math.min(from + slot * stride, to - 1)

  const inputTimeline = prepareVehicleInput(sourceTime.inputs, durationFrames, sourceTime.sourceSteps)
  const { overrides } = inputTimeline
  const cameraTrack = chaseCamera ? inputTimeline.cameraTrack(from, to) : null

  const waypoints = spec.ai ? spec.ai.waypoints : null
  const track = waypoints ? trackIndex(waypoints) : null

  const restart = restored?.checkpoint
  const initialState = restart ? { ...restart.motion } : initialVehicleMotion(v)
  const chase = vehicleChaseView(chaseCamera, restored?.view)
  const traceFrom = restart?.nextFrame ?? 0
  let traceRows: ChaseRootRow[] | null = window && to - traceFrom <= VIEW_TRACE_FRAMES ? [] : null

  const poses = new Float32Array(framesStored * entityCount * 6)
  const velocities = new Float32Array(framesStored * 3)
  const cam = chaseCamera ? new Float32Array(framesStored * 6) : null
  const speeds = new Float32Array(framesStored)
  const spins = new Float32Array(framesStored)
  const nitros = new Float32Array(framesStored)
  const progress = new Float32Array(framesStored)
  const steers = new Float32Array(framesStored)

  function aiControl(state: Readonly<VehicleMotionState>): {
    throttle: number
    brake: number
    steer: number
    nitro: number
  } {
    const { x, z, heading, speed, nitro } = state
    const ai = spec.ai as AiSpec
    const t = track as TrackIndex
    if (!waypoints || !t) return { throttle: 0, brake: 0, steer: 0, nitro: 0 }
    const proj = projectOnTrack(waypoints, t, x, z)
    const target = pointAtArc(waypoints, t, proj.arc + ai.lookahead)
    const dx = target[0] - x
    const dz = target[2] - z
    const len = Math.hypot(dx, dz) || 1
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    // 有符号转向：cross > 0 表示目标在左，取负号让 steer > 0 = 右转（与 yawRate 同号）
    const cross = fx * (dz / len) - fz * (dx / len)
    const dot = fx * (dx / len) + fz * (dz / len)
    const steer = clamp(-cross * (dot < 0 ? 3 : 1.6), -1, 1)
    const nextIdx = (proj.index + 1) % ai.waypoints.length
    const cap = ai.speeds ? Math.min(ai.speeds[proj.index] as number, ai.speeds[nextIdx] as number) : ai.targetSpeed
    const targetSpeed = Math.min(cap, ai.targetSpeed)
    const throttle = speed < targetSpeed ? 1 : speed < targetSpeed * 1.05 ? 0.35 : 0
    const brake = speed > targetSpeed * 1.08 ? 1 : 0
    const boost = Math.abs(steer) < 0.15 && speed < targetSpeed && nitro > 0.2 ? 1 : 0
    return { throttle, brake, steer, nitro: boost }
  }

  function calculateStep(state: Readonly<VehicleMotionState>, f: number) {
    const ai = spec.ai ? aiControl(state) : { throttle: 0, brake: 0, steer: 0, nitro: 0 }
    // 显式时间线覆盖 AI：时间线是作者意图，AI 只是填充。
    const throttle = inputTimeline.at('throttle', f) ?? ai.throttle
    const brake = inputTimeline.at('brake', f) ?? ai.brake
    const steer = inputTimeline.at('steer', f) ?? ai.steer
    const nitroInput = inputTimeline.at('nitro', f) ?? ai.nitro
    const solved = solveVehicleMotion(state, { throttle, brake, steer, nitro: nitroInput }, motionModel)
    if (mode === 'keyframe' && solved.horizontalContacts.length) {
      // A sparse table does not store the adopted contact legs: interpolating
      // across missing rows can move contact earlier or through an obstacle.
      fail('E_GAME_BAKE_BUDGET', '/game/budget', 'horizontal contact requires per-frame storage')
    }
    return solved
  }

  const poseRow = new Float32Array(entityCount * 6)
  const frameTable = { poses, velocity: velocities, scalars: [speeds, spins, nitros, progress, steers], camera: cam }
  function record(f: number, slotIdx: number, visible: VehicleMotionState): void {
    const { x, y, z, heading, speed, lateral, vy, nitro, wheelSpin, steerNow } = visible
    const rot = currentRotation(visible)
    for (let e = 0; e < entityCount; e++) {
      const entity = entities[e] as BakeEntityInput
      const base = e * 6
      if (entity.id === v.entity) {
        poseRow[base] = x
        poseRow[base + 1] = y
        poseRow[base + 2] = z
        poseRow[base + 3] = rot[0]
        poseRow[base + 4] = rot[1]
        poseRow[base + 5] = rot[2]
      } else {
        poseRow[base] = entity.position[0]
        poseRow[base + 1] = entity.position[1]
        poseRow[base + 2] = entity.position[2]
        poseRow[base + 3] = entity.rotation[0]
        poseRow[base + 4] = entity.rotation[1]
        poseRow[base + 5] = entity.rotation[2]
      }
    }
    if (!rot.every(Number.isFinite)) fail('E_GAME_STEP_STATE', '/game/vehicle', 'render pose is not finite')
    const progressNow =
      waypoints && track
        ? projectOnTrack(waypoints, track, x, z).arc / (track.total || 1)
        : f / Math.max(1, durationFrames - 1)
    const camera = cam ? chase.sample(visible) : null

    commitVehicleFrame(slotIdx, frameTable, {
      poses: poseRow,
      // Collisions may change the final velocity; do not derive it from the pre-collision position delta.
      velocity: [
        Math.sin(heading) * speed + Math.cos(heading) * lateral,
        vy,
        Math.cos(heading) * speed - Math.sin(heading) * lateral
      ],
      scalars: [Math.abs(speed), wheelSpin, nitro, progressNow, steerNow],
      camera: camera ? [...camera.position, ...camera.lookAt] : null
    })
  }

  let storePtr = 0
  let contactPrefix = restart?.contactPrefix ?? EMPTY_SOURCE_EVENTS
  const contactEncoder = source !== undefined ? new TextEncoder() : undefined
  const contacts: VehicleCommittedContact[] = []
  // The partition is at committed step boundaries, not at output timestamp
  // boundaries. If a previous window read a lookahead, this window owns the
  // contact only when it commits that source step.
  const firstOwnedStep = window ? sourceTime.atFrame(Math.max(0, from - 1)).step : 0
  const sourceSteps = prepareSourceSteps({
    startTick: restart?.sourceStep ?? 0,
    state: initialState,
    dt,
    propose: calculateStep,
    record(solved, step) {
      if (!contactEncoder || solved.horizontalContacts.length === 0) {
        solved.adoptConstraints()
        return
      }
      // Build the whole event row before changing the journal. Warm-up steps
      // update the prefix only; lookahead steps never reach this hook.
      const next = appendSourceEvents(contactPrefix, step, solved.horizontalContacts, contactEncoder)
      if (!next) return fail('E_GAME_STEP_STATE', '/game/vehicle', 'contact count is not representable')
      if (step >= firstOwnedStep) {
        const events = solved.horizontalContacts.map((contact, order) => {
          const seconds = sourceEventSecond(step, contact.seconds, sourceTime.physicsFps)
          if (seconds === undefined)
            return fail('E_GAME_STEP_STATE', '/game/vehicle', 'committed contact time is not representable')
          return { step, order, seconds, contact }
        })
        solved.adoptConstraints()
        for (const event of events) contacts.push(event)
      } else solved.adoptConstraints()
      contactPrefix = next
    }
  })
  // A cold prefix is committed by source steps regardless of delivery FPS.
  // Visit its delivery samples only when they contribute to a saved trace or
  // to validation of an adopted chase view. advanceTo below still commits every source step
  // through the shared journal, including boundary contacts owned by this window.
  const firstSampleFrame = traceRows || chaseCamera ? traceFrom : from
  for (let f = firstSampleFrame; f < to; f++) {
    const { step: target, offset } = sourceTime.atFrame(f)
    sourceSteps.advanceTo(target)
    if (f >= from && frameAtSlot(storePtr) !== f) {
      traceRows = null
      // Keyframes thin only the published table. A filtered chase view
      // must consume the same adopted samples as a dense table.
      if (chaseCamera && chaseCamera.damping > 0) chase.sample(sourceSteps.prospective(offset))
      continue
    }
    // Rendering reads the adopted right side, including a contact exactly
    // on this boundary. The proposal is not committed to the event ledger.
    const visible = f >= from || cam || traceRows ? sourceSteps.prospective(offset) : sourceSteps.committed()
    traceRows?.push([visible.x, visible.y, visible.z, visible.heading])
    if (f < from) {
      // Warm camera history without publishing skipped source rows.
      if (cam) chase.sample(visible)
      continue
    }
    record(f, storePtr, visible)
    storePtr++
  }

  function integerFrame(frame: number): number {
    if (!Number.isInteger(frame)) fail('E_GAME_SUBFRAME', '/game/frame', 'state table requires an integer frame')
    if (window && (frame < from || frame >= to)) fail('E_GAME_WINDOW_MISS', '/game/frame', 'frame was not prepared')
    return clamp(frame, 0, durationFrames - 1)
  }

  type Slots = { a: number; b: number; t: number }
  function locate(f: number): Slots {
    if (mode === 'per-frame') {
      const row = f - from
      const last = framesStored - 1
      if (row === last) return { a: last, b: last, t: 0 }
      // Adjacent dense rows are exactly one frame apart. Preserve the
      // interpolation numerator, which can be -0 when querying frame -0.
      return { a: row, b: row + 1, t: f - frameAtSlot(row) }
    }
    const n = framesStored
    if (n === 1 || f >= frameAtSlot(n - 1)) return { a: n - 1, b: n - 1, t: 0 }
    const lo = Math.floor((f - from) / stride)
    const hi = lo + 1
    const f0 = frameAtSlot(lo)
    const f1 = frameAtSlot(hi)
    return { a: lo, b: hi, t: (f - f0) / (f1 - f0) }
  }

  function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t
  }

  function readScalar(arr: Float32Array, { a, b, t }: Slots): number {
    return lerp(arr[a] as number, arr[b] as number, t)
  }

  function readPose(e: number, { a, b, t }: Slots): BakedEntityPose {
    const ba = (a * entityCount + e) * 6
    const bb = (b * entityCount + e) * 6
    const at = (i: number) => lerp(poses[ba + i]!, poses[bb + i]!, t)
    return { id: entityIds[e]!, position: [at(0), at(1), at(2)], rotation: [at(3), at(4), at(5)] }
  }

  function poseAt(frame: number): BakedEntityPose[] {
    const slots = locate(integerFrame(frame))
    const poses = new Array<BakedEntityPose>(entityCount)
    for (let e = 0; e < entityCount; e++) poses[e] = readPose(e, slots)
    return poses
  }

  function readCamera(f: number, { a, b, t }: Slots): BakedCamera {
    if (!cam || !cameraTrack) return { kind: 'scene' }
    // The cut selects the row already adopted at the requested output frame.
    if ((cameraTrack[f - from] as number) === 0) return { kind: 'scene' }
    const ca = a * 6
    const cb2 = b * 6
    return {
      kind: 'chase',
      position: [
        lerp(cam[ca] as number, cam[cb2] as number, t),
        lerp(cam[ca + 1] as number, cam[cb2 + 1] as number, t),
        lerp(cam[ca + 2] as number, cam[cb2 + 2] as number, t)
      ],
      lookAt: [
        lerp(cam[ca + 3] as number, cam[cb2 + 3] as number, t),
        lerp(cam[ca + 4] as number, cam[cb2 + 4] as number, t),
        lerp(cam[ca + 5] as number, cam[cb2 + 5] as number, t)
      ]
    }
  }

  function readHud(f: number, slots: Slots): HudValues {
    const ms = readScalar(speeds, slots)
    return {
      frame: f,
      speedMs: ms,
      speedKmh: ms * 3.6,
      nitro: readScalar(nitros, slots),
      progress: clamp(readScalar(progress, slots), 0, 1),
      steering: readScalar(steers, slots)
    }
  }

  function readVelocity({ a, b, t }: Slots): Vec3 {
    const at = (i: number) => lerp(velocities[a * 3 + i]!, velocities[b * 3 + i]!, t)
    return [at(0), at(1), at(2)]
  }

  // The installed L2 consumer owns exactly one vehicle, not every scene
  // entity in the full-row inspection API.
  const vehicleIndex = entityIds.indexOf(v.entity)
  function readVehicleFrame(frame: number) {
    const f = integerFrame(frame)
    const slots = locate(f)
    return {
      pose: readPose(vehicleIndex, slots),
      velocity: readVelocity(slots),
      camera: readCamera(f, slots),
      hud: readHud(f, slots),
      spin: readScalar(spins, slots)
    }
  }

  const channels = [poses, velocities, speeds, spins, nitros, progress, steers, ...(cam ? [cam] : [])]
  const floatsStored = channels.reduce((sum, c) => sum + c.length, 0)
  let digest = 0x811c9dc5
  const head = new TextEncoder().encode(
    JSON.stringify([
      mode,
      stride,
      durationFrames,
      fps,
      entityIds,
      v.entity,
      spec.camera?.mode,
      ...(window ? [from, to] : [])
    ])
  )
  digest = fnv(digest, head)
  for (const c of cameraTrack ? [...channels, cameraTrack] : channels)
    digest = fnv(digest, new Uint8Array(c.buffer, c.byteOffset, c.byteLength))

  const table: BakedTable = {
    mode,
    stride,
    durationFrames,
    entityIds: [...entityIds],
    framesStored: framesStored,
    floatsStored,
    bytesStored: floatsStored * 4 + (cameraTrack?.byteLength ?? 0),
    worldVelocityAt: (frame) => readVelocity(locate(integerFrame(frame))),
    digest: digest.toString(16).padStart(8, '0'),
    overrides,
    poseAt,
    cameraAt(frame) {
      const f = integerFrame(frame)
      return readCamera(f, locate(f))
    },
    hudAt(frame) {
      const f = integerFrame(frame)
      return readHud(f, locate(f))
    },
    speedAt: (frame) => readScalar(speeds, locate(integerFrame(frame))),
    wheelSpinAt: (frame) => readScalar(spins, locate(integerFrame(frame)))
  }
  return {
    table,
    readVehicleFrame,
    steps: sourceSteps.evaluations,
    adopted: restart
      ? {
          source: restart.source,
          inputPrefix: restart.inputPrefix,
          nextFrame: restart.nextFrame,
          sourceStep: restart.sourceStep,
          contactPrefix: restart.contactPrefix
        }
      : null,
    contacts,
    ...(source !== undefined
      ? {
          checkpoint: {
            source,
            inputPrefix: inputPrefixAt(to),
            nextFrame: to,
            sourceStep: sourceTime.atFrame(to - 1).step,
            motion: sourceSteps.committed(),
            contactPrefix,
            chase: chase.checkpoint(),
            viewTrace: traceRows?.length === to - traceFrom ? encodeViewTrace(traceFrom, traceRows) : null
          }
        }
      : {})
  }
}
