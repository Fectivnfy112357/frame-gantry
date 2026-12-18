import type { closestSurface, raySurface } from './geometry/intersections.ts'
import { bindSurfaceQueries } from './geometry/surface-selection.ts'
import { bindSceneObjectLifetime } from './bindings.ts'
import { createTerrainBlocks } from './environment/terrain-blocks.ts'
import { WATER_WAVE_LIFE_SECONDS, firstLiveWaterWave } from './environment/wave-window.ts'
import { centeredWaterFootprint } from './environment/water-footprint.ts'
import { createDomainClock, localSecondsOf, progressOf, type DomainClock } from '@framegantry/det'
import { WATER_VERT, WATER_FRAG } from './water.ts'
import type { DomainContact } from '@framegantry/schema'
import { compareWaterEmissions, waterEventLedger, type WakeSample, type WaterContactSource } from './motion.ts'
import { geometryDigest } from './digest.ts'
import type { DigestableObject } from './digest.ts'
import type { BuiltModel, Vec3 } from './model-doc.ts'
import { ID, SceneDocError, fail, int, isObject, onlyKeys, num, token, vec } from './validate.ts'
import type { GameSpec } from './game-doc.ts'
import { validateGameSpec } from './game-doc.ts'
import { preparePathCoefficients, pathSampler, type PathCoefficients } from './camera/path-coefficients.ts'
import { sceneInputSignature, type ScenePreparedSource } from './scene-preparation.ts'

// 错误类型与校验原语只有一份（validate.ts）；这里再导出是为了既有调用方按包根导入不改。
export { SceneDocError } from './validate.ts'

/**
 * 场景描述文档（SceneDoc，）：{ terrain, water, sky, lights[], entities[], camera, timeline }。
 *
 * 为什么是「组件资产」而不是项目字段：项目契约只承载一次交付的公共输入，
 * 场景是某个镜头的内部结构；进项目契约等于让所有调用方为一个可选能力付契约成本。
 *
 * 三条硬边界：
 *  - 时间只取帧号：水面相位、相机位姿都是 f(帧号) 的纯函数，
 *    不读墙钟、不累加「自上次绘制以来过了多少毫秒」；顺序渲染与任意帧 seek 必须同帧同画面。
 *  - 地形与物理同源：高度数组只算一次，渲染网格与物理采样读同一份数组，
 *    物理侧不重新对噪声函数采样。本文把这件事做成可观测的：build 结果同时给出
 *    heights（网格用的那份）、heightAt(x,z)（物理侧该用的那个）与 mesh 顶点。
 *  - 实体按 id 排序后构造：物理求解对构造顺序敏感，排序把「书写顺序」这一自由度消掉。
 *
 * 本包不 import three：THREE 由 vendor 单包提供为全局对象，运行时注入（第 4 条）。
 */

export interface TerrainSpec {
  /** 世界尺寸 [x, z]（米） */
  size: [number, number]
  /** 每轴分段数：网格边长 segments+1 个顶点 */
  segments: number
  /** 高度尺度（米）：噪声归一化后乘它 */
  heightScale: number
  /** 整数种子：同种子同参数 → 同高度数组 */
  seed: number
  /** 色带：只允许 token 名，按高度与坡度混合（换主题地形配色跟着变） */
  colorBand: { low: string; mid: string; high: string }
}

export interface WaterSpec {
  /** 水面世界高度（米） */
  level: number
  reflection?: { kind: 'planar'; id: string; scale?: number }
  /** 水面平面尺寸 [x, z] */
  size: [number, number]
  color: string
  /** 波高与波长（世界单位）；默认值只影响观感，不影响确定性 */
  amplitude?: number
  wavelength?: number
  /** 角速度（弧度/秒）；相位 = 局部秒 × 它，不按视频帧数放大，不做跨帧累加 */
  speed?: number
  segments?: number
}

export interface SkySpec {
  kind: 'gradient'
  zenith: string
  horizon: string
  /** 太阳方向：仰角/方位角（度）。仰角 0 在地平线，90 在头顶 */
  sun: { elevation: number; azimuth: number; disc?: number }
  /** 雾：颜色取 token，距离取文档参数（设计只写「密度来自 token」，主题目前没有雾 token，见登记） */
  fog?: { kind: 'linear' | 'exp'; color: string; near?: number; far?: number; density?: number }
}

export interface LightSpec {
  id: string
  type: 'sun' | 'point'
  /** sun：指向太阳的单位方向；point：世界坐标 */
  direction?: Vec3
  position?: Vec3
  /** 只有 sun 的 key 光投影；贴图尺寸与阴影相机范围固定 */
  shadow?: boolean
  /** point 光的最大距离（米），缺省不限 */
  distance?: number
}

export interface PhysicsSpec {
  motion: 'static' | 'dynamic' | 'kinematic'
  collider:
    | { shape: 'box'; size: Vec3 }
    | { shape: 'sphere'; radius: number }
    | { shape: 'capsule'; radius: number; height: number }
}

export interface EntitySpec {
  id: string
  /** 模型描述名：由调用方在 build 选项的 models 里提供同名文档（「来源」） */
  model: string
  transform?: { position?: Vec3; rotation?: Vec3; scale?: number | Vec3 }
  /** 物理形状在文档里声明，运行期不从网格推（第 2 条） */
  physics: PhysicsSpec
  group?: string
  tags?: string[]
}

export type CameraSpec =
  | { type: 'fixed'; position: Vec3; lookAt: Vec3; fov?: number }
  | {
      type: 'path'
      points: Vec3[]
      lookAt: Vec3 | Vec3[]
      ease?: 'linear' | 'inOut'
      loop?: boolean
      fov?: number
    }
  | {
      type: 'follow'
      target: string
      distance: number
      height: number
      azimuth?: number
      damping?: number
      fov?: number
    }
  | { type: 'handheld'; position: Vec3; lookAt: Vec3; seed: number; amplitude?: number; fov?: number }

export interface SceneDoc {
  units?: 'm'
  terrain: TerrainSpec | null
  water?: WaterSpec | null
  sky: SkySpec
  lights: LightSpec[]
  entities: EntitySpec[]
  camera: CameraSpec
  timeline: { durationFrames: number }
  /**
   * 3D 游戏系统配置：车辆、输入时间线、AI、相机轨、HUD。
   * 与场景同文件承载：输入时间线必须与场景实体/地形一起校验引用完整性，
   * 拆成两份资产反而要在编译期维护一个「谁配谁」的映射。清单契约的新资产类型属 。
   */
  game?: unknown
}

/** 校验后的场景：只做结构归一（排序、补默认），不构造 three 对象。 */
export interface SceneWorld {
  units: 'm'
  terrain: TerrainSpec | null
  water: WaterSpec | null
  sky: SkySpec
  lights: LightSpec[]
  /** 已按 id 排序 */
  entities: EntitySpec[]
  durationFrames: number
  /** 已校验的游戏配置；null = 这份场景不带游戏层 */
  game: GameSpec | null
}

export interface NormalizedScene extends SceneWorld {
  camera: CameraSpec
}

const TERRAIN_KEYS = ['size', 'segments', 'heightScale', 'seed', 'colorBand']
const WATER_KEYS = ['reflection', 'level', 'size', 'color', 'amplitude', 'wavelength', 'speed', 'segments']
const SKY_KEYS = ['kind', 'zenith', 'horizon', 'sun', 'fog']
const LIGHT_KEYS = ['id', 'type', 'direction', 'position', 'shadow', 'distance']
const ENTITY_KEYS = ['id', 'model', 'transform', 'physics', 'group', 'tags']

function normalizeTerrain(raw: unknown, where: string): TerrainSpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'terrain must be an object')
  onlyKeys(raw, TERRAIN_KEYS, where)
  const size = vec(raw.size, 2, where + '/size') as [number, number]
  if ((size[0] as number) <= 0 || (size[1] as number) <= 0)
    fail('E_SCENE_NUMBER', where + '/size', 'terrain size must be positive on both axes')
  const segments = int(raw.segments, where + '/segments', 8, 256)
  const heightScale = num(raw.heightScale, where + '/heightScale', { positive: true, max: 500 })
  const seed = int(raw.seed, where + '/seed', 0, 0x7fffffff)
  const bandRaw = raw.colorBand
  if (!isObject(bandRaw)) fail('E_SCENE_SHAPE', where + '/colorBand', 'colorBand must be an object')
  onlyKeys(bandRaw, ['low', 'mid', 'high'], where + '/colorBand')
  return {
    size,
    segments,
    heightScale,
    seed,
    colorBand: {
      low: token(bandRaw.low, where + '/colorBand/low'),
      mid: token(bandRaw.mid, where + '/colorBand/mid'),
      high: token(bandRaw.high, where + '/colorBand/high')
    }
  }
}

function normalizeWater(raw: unknown, where: string): WaterSpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'water must be an object')
  onlyKeys(raw, WATER_KEYS, where)
  const size = vec(raw.size, 2, where + '/size') as [number, number]
  const out: WaterSpec = {
    level: num(raw.level, where + '/level'),
    size,
    color: token(raw.color, where + '/color')
  }
  if (raw.reflection !== undefined) {
    const r = raw.reflection
    if (!isObject(r)) fail('E_SCENE_SHAPE', where + '/reflection', 'expected planar reflection')
    onlyKeys(r, ['kind', 'id', 'scale'], where + '/reflection')
    if (r.kind !== 'planar' || typeof r.id !== 'string' || !ID.test(r.id))
      fail('E_SCENE_SHAPE', where + '/reflection', 'expected planar reflection id')
    out.reflection = { kind: 'planar', id: r.id }
    if (r.scale !== undefined)
      out.reflection.scale = num(r.scale, where + '/reflection/scale', { positive: true, max: 1 })
  }
  if (raw.amplitude !== undefined) out.amplitude = num(raw.amplitude, where + '/amplitude', { min: 0, max: 20 })
  if (raw.wavelength !== undefined) out.wavelength = num(raw.wavelength, where + '/wavelength', { positive: true })
  if (raw.speed !== undefined) out.speed = num(raw.speed, where + '/speed', { min: 0 })
  if (raw.segments !== undefined) out.segments = int(raw.segments, where + '/segments', 8, 256)
  return out
}

function normalizeSky(raw: unknown, where: string): SkySpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'sky must be an object')
  onlyKeys(raw, SKY_KEYS, where)
  if (raw.kind !== 'gradient')
    fail('E_SCENE_SKY_KIND', where + '/kind', 'only gradient is supported; physical sky is not implemented')
  const sunRaw = raw.sun
  if (!isObject(sunRaw)) fail('E_SCENE_SHAPE', where + '/sun', 'sun must be an object')
  onlyKeys(sunRaw, ['elevation', 'azimuth', 'disc'], where + '/sun')
  const out: SkySpec = {
    kind: 'gradient',
    zenith: token(raw.zenith, where + '/zenith'),
    horizon: token(raw.horizon, where + '/horizon'),
    sun: {
      elevation: num(sunRaw.elevation, where + '/sun/elevation', { min: -10, max: 90 }),
      azimuth: num(sunRaw.azimuth, where + '/sun/azimuth', { min: -360, max: 360 })
    }
  }
  if (sunRaw.disc !== undefined) out.sun.disc = num(sunRaw.disc, where + '/sun/disc', { min: 0, max: 1 })
  if (raw.fog !== undefined) {
    const fogRaw = raw.fog
    if (!isObject(fogRaw)) fail('E_SCENE_SHAPE', where + '/fog', 'fog must be an object')
    onlyKeys(fogRaw, ['kind', 'color', 'near', 'far', 'density'], where + '/fog')
    if (fogRaw.kind !== 'linear' && fogRaw.kind !== 'exp')
      fail('E_SCENE_FOG_KIND', where + '/fog/kind', 'fog.kind must be linear or exp')
    const fog: SkySpec['fog'] = { kind: fogRaw.kind, color: token(fogRaw.color, where + '/fog/color') }
    if (fogRaw.near !== undefined) fog.near = num(fogRaw.near, where + '/fog/near', { min: 0 })
    if (fogRaw.far !== undefined) fog.far = num(fogRaw.far, where + '/fog/far', { min: 0 })
    if (fogRaw.density !== undefined) fog.density = num(fogRaw.density, where + '/fog/density', { min: 0 })
    if (fog.kind === 'linear' && (fog.near === undefined || fog.far === undefined))
      fail('E_SCENE_FOG_RANGE', where + '/fog', 'linear fog needs near and far')
    if (fog.kind === 'linear' && (fog.far as number) <= (fog.near as number))
      fail('E_SCENE_FOG_RANGE', where + '/fog/far', 'far must be greater than near')
    if (fog.kind === 'exp' && fog.density === undefined)
      fail('E_SCENE_FOG_RANGE', where + '/fog/density', 'exp fog needs density')
    out.fog = fog
  }
  return out
}

function normalizeLight(raw: unknown, where: string): LightSpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'light must be an object')
  onlyKeys(raw, LIGHT_KEYS, where)
  const id = raw.id
  if (typeof id !== 'string' || !ID.test(id)) fail('E_SCENE_LIGHT_ID', where + '/id', 'id must match ' + ID.source)
  if (raw.type !== 'sun' && raw.type !== 'point')
    fail('E_SCENE_LIGHT_TYPE', where + '/type', 'type must be sun or point')
  const out: LightSpec = { id, type: raw.type }
  if (raw.type === 'sun') {
    if (raw.direction !== undefined) out.direction = vec(raw.direction, 3, where + '/direction') as Vec3
    if (raw.position !== undefined)
      fail('E_SCENE_LIGHT_FIELD', where + '/position', 'sun lights take direction, not position')
  } else {
    out.position = vec(raw.position, 3, where + '/position') as Vec3
    if (raw.direction !== undefined)
      fail('E_SCENE_LIGHT_FIELD', where + '/direction', 'point lights take position, not direction')
  }
  if (raw.shadow !== undefined) {
    if (typeof raw.shadow !== 'boolean') fail('E_SCENE_LIGHT_FIELD', where + '/shadow', 'shadow must be a boolean')
    if (raw.shadow && raw.type !== 'sun') fail('E_SCENE_LIGHT_FIELD', where + '/shadow', 'only sun lights cast shadows')
    out.shadow = raw.shadow
  }
  if (raw.distance !== undefined) out.distance = num(raw.distance, where + '/distance', { positive: true })
  return out
}

function normalizePhysics(raw: unknown, where: string): PhysicsSpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'physics must be an object')
  onlyKeys(raw, ['motion', 'collider'], where)
  if (!['static', 'dynamic', 'kinematic'].includes(String(raw.motion)))
    fail('E_SCENE_PHYSICS', where + '/motion', 'motion must be static | dynamic | kinematic')
  const c = raw.collider
  if (!isObject(c)) fail('E_SCENE_SHAPE', where + '/collider', 'collider must be an object')
  if (c.shape === 'box') {
    onlyKeys(c, ['shape', 'size'], where + '/collider')
    const size = vec(c.size, 3, where + '/collider/size') as Vec3
    for (const [i, s] of size.entries())
      if ((s as number) <= 0)
        fail('E_SCENE_PHYSICS', where + '/collider/size[' + i + ']', 'collider box size must be positive')
    return { motion: raw.motion as PhysicsSpec['motion'], collider: { shape: 'box', size } }
  }
  if (c.shape === 'sphere') {
    onlyKeys(c, ['shape', 'radius'], where + '/collider')
    return {
      motion: raw.motion as PhysicsSpec['motion'],
      collider: { shape: 'sphere', radius: num(c.radius, where + '/collider/radius', { positive: true }) }
    }
  }
  if (c.shape === 'capsule') {
    onlyKeys(c, ['shape', 'radius', 'height'], where + '/collider')
    return {
      motion: raw.motion as PhysicsSpec['motion'],
      collider: {
        shape: 'capsule',
        radius: num(c.radius, where + '/collider/radius', { positive: true }),
        height: num(c.height, where + '/collider/height', { positive: true })
      }
    }
  }
  fail('E_SCENE_PHYSICS', where + '/collider/shape', 'shape must be box | sphere | capsule')
}

function normalizeEntity(raw: unknown, where: string): EntitySpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'entity must be an object')
  onlyKeys(raw, ENTITY_KEYS, where)
  const id = raw.id
  if (typeof id !== 'string' || !ID.test(id)) fail('E_SCENE_ENTITY_ID', where + '/id', 'id must match ' + ID.source)
  if (typeof raw.model !== 'string' || raw.model.length === 0)
    fail('E_SCENE_ENTITY_MODEL', where + '/model', 'model must name a model doc supplied to build (models map)')
  const out: EntitySpec = { id, model: raw.model, physics: normalizePhysics(raw.physics, where + '/physics') }
  if (raw.transform !== undefined) {
    const t = raw.transform
    if (!isObject(t)) fail('E_SCENE_SHAPE', where + '/transform', 'transform must be an object')
    onlyKeys(t, ['position', 'rotation', 'scale'], where + '/transform')
    const tr: NonNullable<EntitySpec['transform']> = {}
    if (t.position !== undefined) tr.position = vec(t.position, 3, where + '/transform/position') as Vec3
    if (t.rotation !== undefined) tr.rotation = vec(t.rotation, 3, where + '/transform/rotation') as Vec3
    if (t.scale !== undefined) {
      if (typeof t.scale === 'number') tr.scale = num(t.scale, where + '/transform/scale', { positive: true })
      else tr.scale = vec(t.scale, 3, where + '/transform/scale') as Vec3
    }
    out.transform = tr
  }
  if (raw.group !== undefined) {
    if (typeof raw.group !== 'string') fail('E_SCENE_ENTITY_GROUP', where + '/group', 'group must be a string')
    out.group = raw.group
  }
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags) || raw.tags.some((t) => typeof t !== 'string'))
      fail('E_SCENE_ENTITY_TAGS', where + '/tags', 'tags must be a string array')
    out.tags = raw.tags as string[]
  }
  return out
}

function normalizeCamera(raw: unknown, where: string): CameraSpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'camera must be an object')
  const type = raw.type
  if (type === 'fixed') {
    onlyKeys(raw, ['type', 'position', 'lookAt', 'fov'], where)
    const out: CameraSpec = {
      type: 'fixed',
      position: vec(raw.position, 3, where + '/position') as Vec3,
      lookAt: vec(raw.lookAt, 3, where + '/lookAt') as Vec3
    }
    if (raw.fov !== undefined) out.fov = num(raw.fov, where + '/fov', { min: 5, max: 120 })
    return out
  }
  if (type === 'path') {
    onlyKeys(raw, ['type', 'points', 'lookAt', 'ease', 'loop', 'fov'], where)
    if (!Array.isArray(raw.points) || raw.points.length < 2)
      fail('E_SCENE_CAMERA_PATH', where + '/points', 'path camera needs >= 2 key points')
    const points = raw.points.map((p, i) => vec(p, 3, where + '/points/' + i) as Vec3)
    const lookRaw = raw.lookAt
    let lookAt: Vec3 | Vec3[]
    if (Array.isArray(lookRaw) && Array.isArray(lookRaw[0])) {
      if ((lookRaw as unknown[]).length < 2)
        fail('E_SCENE_CAMERA_PATH', where + '/lookAt', 'lookAt path needs >= 2 key points')
      lookAt = (lookRaw as unknown[]).map((p, i) => vec(p, 3, where + '/lookAt/' + i) as Vec3)
    } else {
      lookAt = vec(lookRaw, 3, where + '/lookAt') as Vec3
    }
    const out: CameraSpec = { type: 'path', points, lookAt }
    if (raw.ease !== undefined) {
      if (raw.ease !== 'linear' && raw.ease !== 'inOut')
        fail('E_SCENE_CAMERA_PATH', where + '/ease', 'ease must be linear or inOut')
      out.ease = raw.ease
    }
    if (raw.loop !== undefined) {
      if (typeof raw.loop !== 'boolean') fail('E_SCENE_CAMERA_PATH', where + '/loop', 'loop must be a boolean')
      out.loop = raw.loop
    }
    if (raw.fov !== undefined) out.fov = num(raw.fov, where + '/fov', { min: 5, max: 120 })
    return out
  }
  if (type === 'follow') {
    onlyKeys(raw, ['type', 'target', 'distance', 'height', 'azimuth', 'damping', 'fov'], where)
    if (typeof raw.target !== 'string')
      fail('E_SCENE_CAMERA_FOLLOW', where + '/target', 'follow camera needs a target entity id')
    const out: CameraSpec = {
      type: 'follow',
      target: raw.target,
      distance: num(raw.distance, where + '/distance', { positive: true, max: 200 }),
      height: num(raw.height, where + '/height', { min: 0, max: 200 })
    }
    if (raw.azimuth !== undefined) out.azimuth = num(raw.azimuth, where + '/azimuth', { min: -360, max: 360 })
    if (raw.damping !== undefined) out.damping = num(raw.damping, where + '/damping', { min: 0, max: 1 })
    if (raw.fov !== undefined) out.fov = num(raw.fov, where + '/fov', { min: 5, max: 120 })
    return out
  }
  if (type === 'handheld') {
    onlyKeys(raw, ['type', 'position', 'lookAt', 'seed', 'amplitude', 'fov'], where)
    const out: CameraSpec = {
      type: 'handheld',
      position: vec(raw.position, 3, where + '/position') as Vec3,
      lookAt: vec(raw.lookAt, 3, where + '/lookAt') as Vec3,
      seed: int(raw.seed, where + '/seed', 0, 0x7fffffff)
    }
    if (raw.amplitude !== undefined) out.amplitude = num(raw.amplitude, where + '/amplitude', { min: 0, max: 5 })
    if (raw.fov !== undefined) out.fov = num(raw.fov, where + '/fov', { min: 5, max: 120 })
    return out
  }
  fail('E_SCENE_CAMERA_TYPE', where + '/type', 'camera.type must be fixed | path | follow | handheld')
}

function sceneParts(raw: unknown) {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', '', 'scene doc must be an object')
  onlyKeys(raw, ['units', 'terrain', 'water', 'sky', 'lights', 'entities', 'camera', 'timeline', 'game'], '')
  const { camera, ...world } = raw
  return { camera, world }
}

export function normalizeSceneWorld(raw: Record<string, unknown>): SceneWorld {
  if (raw.units !== undefined && raw.units !== 'm')
    fail('E_SCENE_UNITS', '/units', 'only metres are supported; convert elsewhere instead of mixing units')
  const terrain = raw.terrain === null ? null : normalizeTerrain(raw.terrain, '/terrain')
  const water = raw.water === undefined || raw.water === null ? null : normalizeWater(raw.water, '/water')
  const sky = normalizeSky(raw.sky, '/sky')
  if (!Array.isArray(raw.lights)) fail('E_SCENE_SHAPE', '/lights', 'lights must be an array')
  const lights = raw.lights.map((l, i) => normalizeLight(l, '/lights/' + i))
  const lightIds = new Set<string>()
  for (const l of lights) {
    if (lightIds.has(l.id)) fail('E_SCENE_LIGHT_ID', '/lights', 'duplicate light id ' + l.id)
    lightIds.add(l.id)
  }
  if (!Array.isArray(raw.entities)) fail('E_SCENE_SHAPE', '/entities', 'entities must be an array')
  const entities = raw.entities.map((e, i) => normalizeEntity(e, '/entities/' + i))
  const entityIds = new Set<string>()
  for (const e of entities) {
    if (entityIds.has(e.id)) fail('E_SCENE_ENTITY_ID', '/entities', 'duplicate entity id ' + e.id)
    entityIds.add(e.id)
  }
  // 排序把书写顺序这一自由度消掉（第 1 条）：物理求解对构造顺序敏感
  entities.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const tl = raw.timeline
  if (!isObject(tl)) fail('E_SCENE_SHAPE', '/timeline', 'timeline must be an object')
  onlyKeys(tl, ['durationFrames'], '/timeline')
  const durationFrames = int(tl.durationFrames, '/timeline/durationFrames', 1, 100000)
  // 游戏层引用车辆实体与场景实体，因此必须排在实体校验之后（引用完整性在校验期可判）
  const game =
    raw.game === undefined || raw.game === null
      ? null
      : validateGameSpec(raw.game, {
          entityIds: new Set(entities.map((e) => e.id)),
          dynamicIds: new Set(entities.filter((e) => e.physics.motion === 'dynamic').map((e) => e.id)),
          durationFrames
        })
  return { units: 'm', terrain, water, sky, lights, entities, durationFrames, game }
}

function readSceneCamera(raw: unknown, world: SceneWorld): CameraSpec {
  const camera = normalizeCamera(raw, '/camera')
  if (camera.type === 'follow' && !world.entities.some(({ id }) => id === camera.target))
    fail(
      'E_SCENE_REF_MISSING',
      '/camera/target',
      'unknown follow target ' + camera.target + '; add that entity or point the camera at an existing id'
    )
  return camera
}

export function validateSceneDoc(raw: unknown): NormalizedScene {
  const input = sceneParts(raw)
  const world = normalizeSceneWorld(input.world)
  return { ...world, camera: readSceneCamera(input.camera, world) }
}

export function scenePreparationInputs(raw: unknown) {
  const source = sceneParts(raw)
  const camera = normalizeCamera(source.camera, '/camera')
  return { world: source.world, camera }
}

export function terrainPreparationInput({ segments, seed, heightScale }: TerrainSpec) {
  return { segments, seed, heightScale }
}

// ---------------------------------------------------------------------------
// 确定性噪声：整数哈希 + 双线性平滑插值。纯 JS、无 Math.random、无墙钟。
// ---------------------------------------------------------------------------

function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967295
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = smooth(x - x0)
  const fy = smooth(y - y0)
  const a = hash2(x0, y0, seed)
  const b = hash2(x0 + 1, y0, seed)
  const c = hash2(x0, y0 + 1, seed)
  const d = hash2(x0 + 1, y0 + 1, seed)
  const top = a + (b - a) * fx
  const bottom = c + (d - c) * fx
  return top + (bottom - top) * fy
}

/**
 * 高度数组：**物理与渲染共用的那一份**。返回值归一化到 [0,1] 后乘 heightScale。
 * 采样口径：网格顶点 (ix,iy) ↔ heights[iy*(segments+1)+ix]，世界坐标
 * x = ix/segments*size[0] - size[0]/2、z = iy/segments*size[1] - size[1]/2。
 */
export function buildHeightField(t: ReturnType<typeof terrainPreparationInput>): Float32Array {
  const n = t.segments
  const out = new Float32Array((n + 1) * (n + 1))
  let min = Infinity
  let max = -Infinity
  for (let iy = 0; iy <= n; iy++) {
    for (let ix = 0; ix <= n; ix++) {
      // 三倍频：基频 2.5 个周期 + 2 个倍频，gain 0.5（归一化后仍在 [0,1]）
      let v = 0
      let amp = 1
      let freq = 2.5
      let norm = 0
      for (let o = 0; o < 3; o++) {
        v += valueNoise((ix / n) * freq, (iy / n) * freq, t.seed + o * 1013) * amp
        norm += amp
        amp *= 0.5
        freq *= 2
      }
      // Normalize the same stored field that the mesh and interpolator read.
      // Comparing unrounded extrema to rounded samples can produce negative heights.
      v = Math.fround(v / norm)
      const idx = iy * (n + 1) + ix
      out[idx] = v
      if (v < min) min = v
      if (v > max) max = v
    }
  }
  // 归一到 [0,1]：不同种子下高度尺度含义一致
  const span = max - min || 1
  for (let i = 0; i < out.length; i++) out[i] = (((out[i] as number) - min) / span) * t.heightScale
  return out
}

export interface HeightField {
  /** 网格用的那份数组（渲染与物理共用；不做第二份拷贝） */
  heights: Float32Array
  size: [number, number]
  segments: number
  /** 物理侧应调用的采样：对同一份数组做双线性插值，不重新对噪声采样 */
  heightAt(x: number, z: number): number
  digest: string
}

export function heightFieldOf(t: TerrainSpec, heights = buildHeightField(t)): HeightField {
  const n = t.segments
  const w = t.size[0]
  const h = t.size[1]
  const heightAt = (x: number, z: number): number => {
    const u = Math.min(Math.max((x + w / 2) / w, 0), 1) * n
    const v = Math.min(Math.max((z + h / 2) / h, 0), 1) * n
    const ix = Math.min(Math.floor(u), n - 1)
    const iy = Math.min(Math.floor(v), n - 1)
    const fx = u - ix
    const fy = v - iy
    const h00 = heights[iy * (n + 1) + ix] as number
    const h10 = heights[iy * (n + 1) + ix + 1] as number
    const h01 = heights[(iy + 1) * (n + 1) + ix] as number
    const h11 = heights[(iy + 1) * (n + 1) + ix + 1] as number
    const top = h00 + (h10 - h00) * fx
    const bottom = h01 + (h11 - h01) * fx
    return top + (bottom - top) * fy
  }
  // 摘要取数组字节（Float32 位模式）：同种子同参数必须同摘要
  const bytes = new Uint8Array(new Float32Array(heights).buffer)
  let a = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {
    a ^= bytes[i] as number
    a = Math.imul(a, 0x01000193) >>> 0
  }
  return { heights, size: t.size, segments: n, heightAt, digest: (a >>> 0).toString(16).padStart(8, '0') }
}

export interface PreparedTerrain {
  heights: number[]
  data: object
  // Pure material weights; the actual theme still owns color values.
  bands: number[]
}

export function terrainMeshInput(t: TerrainSpec) {
  return { ...terrainPreparationInput(t), size: t.size }
}

export function prepareTerrainMesh(THREE: any, t: ReturnType<typeof terrainMeshInput>): PreparedTerrain {
  const heights = buildHeightField(t)
  const n = t.segments
  // This uses one common source for the visible surface and physical samples.
  const count = (n + 1) * (n + 1)
  const positions = new Float32Array(count * 3)
  for (let iy = 0; iy <= n; iy++) {
    for (let ix = 0; ix <= n; ix++) {
      const i = iy * (n + 1) + ix
      positions[i * 3] = (ix / n) * t.size[0] - t.size[0] / 2
      positions[i * 3 + 1] = heights[i] as number
      positions[i * 3 + 2] = (iy / n) * t.size[1] - t.size[1] / 2
    }
  }
  const indices = new Uint32Array(n * n * 6)
  let k = 0
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const a = iy * (n + 1) + ix
      const b = a + 1
      const c = a + (n + 1)
      const d = c + 1
      indices[k++] = a
      indices[k++] = c
      indices[k++] = b
      indices[k++] = b
      indices[k++] = c
      indices[k++] = d
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  const bands: number[] = []
  const representedHeight = Math.fround(t.heightScale)
  for (let iy = 0; iy <= n; iy++) {
    for (let ix = 0; ix <= n; ix++) {
      const i = iy * (n + 1) + ix
      const h = heights[i]!
      const ups = iy > 0 ? heights[i - (n + 1)]! : h
      const downs = iy < n ? heights[i + (n + 1)]! : h
      const lefts = ix > 0 ? heights[i - 1]! : h
      const rights = ix < n ? heights[i + 1]! : h
      const slope = Math.min(
        1,
        (Math.abs(h - ups) + Math.abs(h - downs) + Math.abs(h - lefts) + Math.abs(h - rights)) /
          (representedHeight * 0.5 || 1)
      )
      bands.push(h / (representedHeight || 1), slope * 0.45)
    }
  }
  const data = geometry.toJSON().data
  geometry.dispose()
  return { heights: [...heights], bands, data }
}

// ---------------------------------------------------------------------------
// 着色器（水与天空）：时间只由帧号给的 uniform 决定，不用累加相位。
// 颜色 uniform 传线性值（three 的 Color 已按工作色彩空间线性化），
// 与后处理「离屏线性 → 屏幕 sRGB」的口径一致。
// ---------------------------------------------------------------------------

const SKY_VERT = [
  'varying vec3 vDir;',
  'void main(){',
  '  vDir = normalize(position);',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}'
].join('\n')

const SKY_FRAG = [
  'uniform vec3 uZenith;',
  'uniform vec3 uHorizon;',
  'uniform vec3 uSunColor;',
  'uniform vec3 uSunDir;',
  'uniform float uDisc;',
  'varying vec3 vDir;',
  'void main(){',
  '  vec3 d = normalize(vDir);',
  '  float t = pow(clamp(d.y, 0.0, 1.0), 0.65);',
  '  vec3 col = mix(uHorizon, uZenith, t);',
  '  float sun = smoothstep(1.0 - uDisc, 1.0 - uDisc * 0.35, dot(d, uSunDir));',
  '  col += uSunColor * sun * 1.4;',
  '  gl_FragColor = vec4(col, 1.0);',
  '}'
].join('\n')

// ---------------------------------------------------------------------------
// 构造
// ---------------------------------------------------------------------------

export interface ReflectionHooks {
  planarReflection: (spec: { id: string; surface: unknown; normal: Vec3; scale?: number }) => void
  shader: (spec: unknown) => any
}

export interface SceneBuildOptions {
  graphics?: ReflectionHooks
  THREE: any
  csg?: unknown
  /** 模型描述构造器（来自 model-doc 的 build）；场景实体按名取文档后由它构造 */
  buildModel: (doc: unknown) => BuiltModel
  /** token 解析：解析不到时显式报错，不回落默认色 */
  resolveToken?: (token: string) => string | number | null
  /** Compiled pure values under the admitted host's asset scope. */
  prepared?: ScenePreparedSource
}

export interface BuiltEntity {
  id: string
  model: string
  object: any
  physics: PhysicsSpec
  group?: string
  tags?: string[]
  /** 模型包围盒尺寸（物理形状一致性校验的读数） */
  bounds: { min: Vec3; max: Vec3; size: Vec3 }
}

export interface CameraRig {
  spec: CameraSpec
  fov: number
  poseAt(frameIndex: number): { position: Vec3; lookAt: Vec3 }
}

export interface BuiltScene {
  root: any
  terrain:
    | (HeightField & {
        mesh: any
        raySurface: (origin: Vec3, direction: Vec3, maxDistance: number) => ReturnType<typeof raySurface>
        closestSurface: (point: Vec3, maxDistance: number) => ReturnType<typeof closestSurface>
        splitForDisplay: (blockCells: number) => ReturnType<typeof createTerrainBlocks>
      })
    | null
  water: { mesh: any; setFrame(clock: DomainClock): void; phaseAt(clock: DomainClock): number } | null
  sky: { mesh: any }
  lights: Array<{ id: string; light: any }>
  entities: BuiltEntity[]
  camera: CameraRig
  durationFrames: number
  /** 资产就绪后由运动域在宿主准备阶段烘焙。 */
  gameSpec: GameSpec | null
  /** 同一文档 + 同一模型文档两次构造应相等（自测观测，不进交付门禁） */
  digest: string
}

export interface SceneBuildInput {
  /** 宿主项目时钟；fps 来自 plan.fps，缺失时明确拒绝 */
  clock?: DomainClock
  interactionGroup?: string
  waveSources?: Array<{
    contacts: DomainContact[]
    wakes: WakeSample[]
    source: WaterContactSource
  }>
  /** 模型描述名 → 模型描述文档（实体引用完整性在这里校验） */
  models?: Record<string, unknown>
  /** 可用 token 表；缺省时用 options.resolveToken */
  tokens?: Record<string, string>
}

function tokenColor(opts: SceneBuildOptions, name: string, where: string): any {
  const raw = opts.resolveToken ? opts.resolveToken(name) : null
  if (raw === null || raw === undefined)
    throw new SceneDocError(
      'E_SCENE_TOKEN_MISSING',
      where,
      'token ' + name + ' is not in the resolved theme; declare it in themeTokens.consumes and provide it in the theme'
    )
  // 颜色位只接受颜色字符串：数值 token（material.roughness 这类）误当颜色时，
  // three 只会打一行 "Unknown color" 警告并继续画，等于「写错了也能出图」。
  if (typeof raw !== 'string' || raw.trim() === '' || /^[0-9.+-]+$/.test(raw.trim()))
    throw new SceneDocError(
      'E_SCENE_TOKEN_TYPE',
      where,
      'token ' + name + ' resolved to ' + JSON.stringify(raw) + '; a colour string (e.g. #38bdf8) is expected'
    )
  return new opts.THREE.Color(raw)
}

function tokenNumber(opts: SceneBuildOptions, name: string, where: string): number {
  const raw = opts.resolveToken ? opts.resolveToken(name) : null
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
  if (!Number.isFinite(n))
    throw new SceneDocError('E_SCENE_TOKEN_MISSING', where, 'token ' + name + ' did not resolve to a finite number')
  return n
}

/** A path is local to its declared camera definition; it does not read world
 * meshes, terrain, or mutable component objects after preparation. */
function prepareScenePath(
  spec: Extract<CameraSpec, { type: 'path' }>,
  durationFrames: number,
  coefficients: PathCoefficients
) {
  const ease = spec.ease ?? 'inOut'
  const positionAt = pathSampler(coefficients.position)
  const targetAt = coefficients.lookAt && pathSampler(coefficients.lookAt)
  return (frameIndex: number) => {
    const tRaw = progressOf({ localFrame: frameIndex, validFrames: durationFrames })
    const t = ease === 'linear' ? tRaw : tRaw < 0.5 ? 2 * tRaw * tRaw : 1 - Math.pow(-2 * tRaw + 2, 2) / 2
    const position = positionAt(t)
    const lookAt = targetAt ? targetAt(t) : ([...(spec.lookAt as Vec3)] as Vec3)
    return { position, lookAt }
  }
}

export function createSceneDoc(opts: SceneBuildOptions): {
  validate: (doc: unknown) => NormalizedScene
  build: (doc: unknown, input?: SceneBuildInput) => BuiltScene
  heightAt: (doc: unknown, x: number, z: number) => number
} {
  const THREE = opts.THREE
  if (!THREE) throw new Error('createSceneDoc requires THREE (vendor single bundle)')

  function buildTerrain(t: TerrainSpec, owner: any): NonNullable<BuiltScene['terrain']> {
    const input = terrainMeshInput(t)
    const sealed = opts.prepared?.('terrain', sceneInputSignature(input))
    const value = sealed?.kind === 'terrain' ? sealed.value : prepareTerrainMesh(THREE, input)
    const heights = Float32Array.from(value.heights)
    if (heights.length !== (t.segments + 1) ** 2 || value.bands.length !== heights.length * 2)
      fail('E_SCENE_PREPARATION', '/terrain', 'sealed samples disagree with terrain dimensions')
    const field = heightFieldOf(t, heights)
    const n = t.segments
    const geo = new THREE.BufferGeometryLoader().parse({ data: value.data })
    const low = tokenColor(opts, t.colorBand.low, '/terrain/colorBand/low')
    const mid = tokenColor(opts, t.colorBand.mid, '/terrain/colorBand/mid')
    const high = tokenColor(opts, t.colorBand.high, '/terrain/colorBand/high')
    const colors = new Float32Array(heights.length * 3)
    const c = new THREE.Color()
    for (let i = 0; i < heights.length; i++) {
      const level = value.bands[2 * i]!
      if (level < 0.5) c.copy(low).lerp(mid, level / 0.5)
      else c.copy(mid).lerp(high, (level - 0.5) / 0.5)
      c.lerp(low, value.bands[2 * i + 1]!)
      colors[i * 3] = c.r
      colors[i * 3 + 1] = c.g
      colors[i * 3 + 2] = c.b
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: tokenNumber(opts, 'material.roughness', '/terrain/material.roughness'),
      metalness: tokenNumber(opts, 'material.metalness', '/terrain/material.metalness')
    })
    const mesh = new THREE.Mesh(geo, material)
    mesh.name = 'terrain'
    mesh.receiveShadow = true
    owner.add(mesh)
    const readSurface = bindSceneObjectLifetime(mesh, owner, 'terrain')
    const queries = bindSurfaceQueries(THREE, [{ surfaceId: 'terrain', mesh }])
    const sync = () => readSurface().updateWorldMatrix(true, false)
    let split = false
    return {
      ...field,
      mesh,
      raySurface(origin, direction, maxDistance) {
        sync()
        return queries.ray({ origin, direction, maxDistance })
      },
      closestSurface(point, maxDistance) {
        sync()
        return queries.nearest(point, maxDistance)
      },
      splitForDisplay(blockCells) {
        if (split) throw new SceneDocError('E_SCENE_TERRAIN_BLOCK', '/terrain', 'terrain is already split')
        readSurface()
        const blocks = createTerrainBlocks(THREE, mesh, n, blockCells)
        blocks.setVisible(blocks.ids)
        owner.add(blocks.root)
        // Leave the original geometry owned by the scene for physical reads
        // and normal teardown; only the tile copies participate in drawing.
        mesh.visible = false
        split = true
        return {
          ...blocks,
          setVisible(ids) {
            readSurface()
            blocks.setVisible(ids)
          },
          allocation(id) {
            readSurface()
            return blocks.allocation(id)
          },
          readAllocation(lease) {
            readSurface()
            return blocks.readAllocation(lease)
          },
          updateDetail(...args) {
            readSurface()
            return blocks.updateDetail(...args)
          }
        }
      }
    }
  }

  function buildWater(w: WaterSpec, { waveSources, interactionGroup, clock }: SceneBuildInput): BuiltScene['water'] {
    if (!clock) fail('E_SCENE_FPS', '/clock', 'water phase needs the project clock')
    const fps = createDomainClock(clock).fps
    const footprint = centeredWaterFootprint(w.size)
    if (
      waveSources &&
      (!Array.isArray(waveSources) ||
        waveSources.some(
          (group) =>
            !group ||
            !Array.isArray(group.contacts) ||
            !Array.isArray(group.wakes) ||
            typeof group.source?.isInitialOverlap !== 'function' ||
            group.contacts.some((contact) => !contact || typeof contact !== 'object') ||
            group.wakes.some(
              (wake) =>
                !wake ||
                typeof wake !== 'object' ||
                !wake.contact ||
                !Number.isSafeInteger(wake.emissionIndex) ||
                wake.emissionIndex < 1
            )
        ))
    )
      fail('E_SCENE_SHAPE', '/waveSources', 'expected version-bound contact and wake lists')
    const ledger = waterEventLedger()
    const candidates = (waveSources ?? [])
      .flatMap(({ contacts, wakes, source }) => {
        const impacts = contacts.flatMap((contact) => {
          const { initial, duplicate, scope } = ledger.admit(source, contact)
          return contact.kind === 'enter' && !initial && !duplicate
            ? [
                {
                  contact,
                  scope,
                  emissionIndex: 0,
                  seconds: contact.seconds,
                  worldPoint: contact.worldPoint,
                  relativeVelocity: contact.relativeVelocity
                }
              ]
            : []
        })
        const emissions = wakes.flatMap((wake) => {
          const { duplicate, scope } = ledger.admit(source, wake.contact, wake)
          return duplicate ? [] : [{ ...wake, scope }]
        })
        return [...impacts, ...emissions]
      })
      .sort(compareWaterEmissions)
    for (const e of candidates) {
      if (
        !e?.contact?.surfaceId ||
        !e.contact.subjectId ||
        !Array.isArray(e.worldPoint) ||
        e.worldPoint.length !== 3 ||
        !Array.isArray(e.relativeVelocity) ||
        e.relativeVelocity.length !== 3 ||
        !Number.isFinite(e.seconds) ||
        ![...e.worldPoint, ...e.relativeVelocity].every(Number.isFinite) ||
        e.worldPoint[1] !== w.level ||
        e.contact.surfaceId !== candidates[0]!.contact.surfaceId
      )
        fail('E_SCENE_SHAPE', '/waveSources', 'invalid wave source')
    }
    const entries = candidates.filter(({ worldPoint }) => footprint.contains(worldPoint[0], worldPoint[2]))
    // Only live, in-water emissions occupy bounded shader slots.
    let first = 0,
      peak = 0
    for (const [i, e] of entries.entries()) {
      while (e.seconds - entries[first]!.seconds >= WATER_WAVE_LIFE_SECONDS) first++
      peak = Math.max(peak, i - first + 1)
    }
    const seg = w.segments ?? 32
    const geo = new THREE.PlaneGeometry(w.size[0], w.size[1], seg, seg)
    geo.rotateX(-Math.PI / 2)
    // 角速度按弧度/秒：默认值等于旧口径在 24 fps 下的相位推进（0.06 × 24）
    const speed = w.speed ?? 1.44
    const mesh = new THREE.Mesh(geo, null)
    mesh.name = 'water'
    mesh.position.y = w.level
    mesh.receiveShadow = true
    const r = w.reflection
    let mat
    if (r || interactionGroup !== undefined) {
      const graphics = opts.graphics
      if (!graphics) fail('E_SCENE_SHAPE', '/water', 'missing shader producer')
      if (r) graphics.planarReflection({ id: r.id, scale: r.scale, surface: mesh, normal: [0, 1, 0] })
      mat = graphics.shader({
        vertex: (interactionGroup !== undefined ? '#define FG_CONTACTS\n' : '') + WATER_VERT,
        fragment: (r ? '#define FG_PLANAR\n' : '') + WATER_FRAG,
        uniforms: {
          ...(interactionGroup !== undefined
            ? { uContacts: { source: 'entity.data', group: interactionGroup, type: 'sampler2D' } }
            : {}),
          ...(r
            ? {
                uMirror: { source: 'pass.color', pass: r.id, type: 'sampler2D' },
                uMirrorVP: { source: 'pass.viewProjection', pass: r.id, type: 'mat4' }
              }
            : {})
        }
      })
    } else mat = new THREE.ShaderMaterial({ vertexShader: WATER_VERT, fragmentShader: WATER_FRAG })
    const waves = Array.from({ length: peak }, () => new THREE.Vector4(0, 0, -1, 0))
    if (waves.length) {
      mat.defines.FG_IMPACTS = waves.length
      mat.uniforms.uImpacts = { value: waves }
    }
    mesh.material = mat
    Object.assign(mat.uniforms, {
      // 相位 = 局部秒 × 角速度：不使用 dt，不做跨帧累加
      uPhase: { value: 0 },
      uAmp: { value: w.amplitude ?? 0.25 },
      uWaveLength: { value: w.wavelength ?? 6 },
      uWaterHalfSize: { value: new THREE.Vector2(footprint.halfWidth, footprint.halfDepth) },
      uColor: { value: tokenColor(opts, w.color, '/water/color') },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color('#ffffff') }
    })
    const phaseAt = (input: DomainClock): number => {
      const clock = createDomainClock(input)
      if (clock.fps !== fps) fail('E_SCENE_FPS', '/fps', 'sample fps must match the project fps')
      return localSecondsOf(clock) * speed
    }
    return {
      mesh,
      phaseAt,
      setFrame(clock: DomainClock) {
        mat.uniforms.uPhase.value = phaseAt(clock)
        const seconds = clock.localFrame / fps
        let slot = 0
        for (let i = firstLiveWaterWave(entries, seconds); i < entries.length; i++) {
          const e = entries[i]!
          const elapsed = seconds - e.seconds
          if (elapsed < 0) break
          const speed = Math.abs(e.relativeVelocity[1]) + 0.2 * Math.hypot(e.relativeVelocity[0], e.relativeVelocity[2])
          waves[slot++]!.set(e.worldPoint[0], e.worldPoint[2], elapsed, speed * 0.018)
        }
        while (slot < waves.length) waves[slot++]!.z = -1
      }
    }
  }

  function sunDirection(sky: SkySpec): any {
    const el = (sky.sun.elevation * Math.PI) / 180
    const az = (sky.sun.azimuth * Math.PI) / 180
    return new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize()
  }

  /**
   * 天空球半径固定、且跟随相机（组件每帧把它的位置设成相机位置）。
   * 为什么不能按地形尺寸放大：球心在原点时，半径一旦超过「相机到远裁剪面的距离」，
   * 球面就会被 far 裁掉，露出的 clearColor 是一整块深色——实测看起来像「远处有一团黑山」。
   */
  function buildSky(sky: SkySpec, radius: number): { mesh: any } {
    const geo = new THREE.SphereGeometry(radius, 32, 16)
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: tokenColor(opts, sky.zenith, '/sky/zenith') },
        uHorizon: { value: tokenColor(opts, sky.horizon, '/sky/horizon') },
        uSunColor: { value: tokenColor(opts, 'color.accent', '/sky/sun') },
        uSunDir: { value: sunDirection(sky) },
        uDisc: { value: sky.sun.disc ?? 0.03 }
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = 'sky'
    // 天空永远最远：不参与深度写、排在所有物体之前
    mesh.renderOrder = -1
    return { mesh }
  }

  function buildLights(
    specs: LightSpec[],
    sky: SkySpec,
    sceneRoot: any,
    terrainSize: [number, number] | null
  ): BuiltScene['lights'] {
    const out: BuiltScene['lights'] = []
    // 环境光始终存在，强度与颜色取 token
    const ambient = new THREE.AmbientLight(
      tokenColor(opts, 'light.ambient.color', '/lights/ambient/color'),
      tokenNumber(opts, 'light.ambient.intensity', '/lights/ambient/intensity')
    )
    ambient.position.set(0, 0, 0)
    sceneRoot.add(ambient)
    out.push({ id: 'ambient', light: ambient })
    for (const spec of specs) {
      if (spec.type === 'sun') {
        const dir = spec.direction
          ? new THREE.Vector3(spec.direction[0], spec.direction[1], spec.direction[2]).normalize()
          : sunDirection(sky)
        const l = new THREE.DirectionalLight(
          tokenColor(opts, 'light.key.color', '/lights/' + spec.id + '/color'),
          tokenNumber(opts, 'light.key.intensity', '/lights/' + spec.id + '/intensity')
        )
        const dist = 60
        l.position.set(dir.x * dist, dir.y * dist, dir.z * dist)
        l.target.position.set(0, 0, 0)
        sceneRoot.add(l.target)
        if (spec.shadow === true) {
          l.castShadow = true
          // 固定贴图尺寸与固定阴影相机范围：不做级联与时域抖动
          const span = terrainSize ? Math.max(terrainSize[0], terrainSize[1]) * 0.6 : 14
          l.shadow.mapSize.set(1024, 1024)
          l.shadow.camera.left = -span
          l.shadow.camera.right = span
          l.shadow.camera.top = span
          l.shadow.camera.bottom = -span
          l.shadow.camera.near = 1
          l.shadow.camera.far = dist * 2.4
          l.shadow.radius = tokenNumber(opts, 'light.shadow.softness', '/lights/' + spec.id + '/softness') * 4
        }
        sceneRoot.add(l)
        out.push({ id: spec.id, light: l })
      } else {
        const l = new THREE.PointLight(
          tokenColor(opts, 'light.fill.color', '/lights/' + spec.id + '/color'),
          tokenNumber(opts, 'light.fill.intensity', '/lights/' + spec.id + '/intensity'),
          spec.distance ?? 0
        )
        const p = spec.position as Vec3
        l.position.set(p[0], p[1], p[2])
        sceneRoot.add(l)
        out.push({ id: spec.id, light: l })
      }
    }
    return out
  }

  function applyTransform(obj: any, t: EntitySpec['transform']): void {
    if (!t) return
    if (t.position) obj.position.set(t.position[0], t.position[1], t.position[2])
    if (t.rotation) obj.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2])
    if (t.scale !== undefined) {
      if (typeof t.scale === 'number') obj.scale.setScalar(t.scale)
      else obj.scale.set(t.scale[0], t.scale[1], t.scale[2])
    }
  }

  function boundsOf(obj: any): { min: Vec3; max: Vec3; size: Vec3 } {
    const box = new THREE.Box3().setFromObject(obj)
    const size = box.getSize(new THREE.Vector3())
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
      size: [size.x, size.y, size.z]
    }
  }

  /**
   * 物理形状与模型尺度匹配：碰撞体不能是与模型无关的另一个尺寸。
   * 判据是「每一轴差超过 tolerance 就算不匹配」，容差默认 0.35（±35%）。
   */
  function checkColliderScale(e: EntitySpec, bounds: { size: Vec3 }, pointer: string): void {
    const tol = 0.35
    const c = e.physics.collider
    const cmp = (got: number, want: number, axis: string): void => {
      const wantSafe = want > 1e-6 ? want : 1
      if (Math.abs(got - want) / wantSafe > tol)
        fail(
          'E_SCENE_COLLIDER_SCALE',
          pointer + '/collider/' + axis,
          'collider ' +
            axis +
            ' = ' +
            got.toFixed(2) +
            ' does not match model ' +
            axis +
            ' = ' +
            want.toFixed(2) +
            ' (tolerance ' +
            tol * 100 +
            '%); size the collider from the model or fix the model scale'
        )
    }
    if (c.shape === 'box') {
      cmp(c.size[0], bounds.size[0], 'x')
      cmp(c.size[1], bounds.size[1], 'y')
      cmp(c.size[2], bounds.size[2], 'z')
    } else if (c.shape === 'sphere') {
      cmp(c.radius * 2, Math.max(bounds.size[0], bounds.size[1], bounds.size[2]), 'diameter')
    } else {
      cmp(c.radius * 2, Math.max(bounds.size[0], bounds.size[2]), 'diameter')
      cmp(c.height, bounds.size[1], 'height')
    }
  }

  function buildCameraRig(spec: CameraSpec, entities: BuiltEntity[], owner: any, durationFrames: number): CameraRig {
    const fov = spec.fov ?? tokenNumber(opts, 'camera.fov', '/camera/fov')
    if (spec.type === 'fixed') {
      return { spec, fov, poseAt: () => ({ position: [...spec.position] as Vec3, lookAt: [...spec.lookAt] as Vec3 }) }
    }
    if (spec.type === 'path') {
      const shape = { points: spec.points, lookAt: spec.lookAt }
      const cached = opts.prepared?.('camera-path', sceneInputSignature(shape))
      const coefficients = cached?.kind === 'camera-path' ? cached.value : preparePathCoefficients(shape)
      return { spec, fov, poseAt: prepareScenePath(spec, durationFrames, coefficients) }
    }
    if (spec.type === 'follow') {
      const target = entities.find((e) => e.id === spec.target)
      if (!target) fail('E_SCENE_REF_MISSING', '/camera/target', 'unknown entity ' + spec.target)
      const world = new THREE.Vector3()
      const readTarget = bindSceneObjectLifetime(target.object, owner, 'camera/target/' + spec.target)
      return {
        spec,
        fov,
        poseAt() {
          // 只读本次已经应用的目标位姿，不从上一帧积分或绑定到同名的新对象。
          const p = readTarget().getWorldPosition(world)
          const az = ((spec.azimuth ?? 0) * Math.PI) / 180
          const damping = spec.damping ?? 0
          const d = spec.distance * (1 - damping * 0.25)
          return {
            position: [p.x + Math.sin(az) * d, p.y + spec.height, p.z + Math.cos(az) * d] as Vec3,
            lookAt: [p.x, p.y, p.z] as Vec3
          }
        }
      }
    }
    // handheld：种子噪声叠加在小幅位移与旋转上；噪声只读帧号
    const amp = spec.amplitude ?? 0.08
    return {
      spec,
      fov,
      poseAt(frameIndex: number) {
        const f = Math.trunc(frameIndex)
        const nx = (hash2(f, 11, spec.seed) - 0.5) * 2
        const ny = (hash2(f, 23, spec.seed) - 0.5) * 2
        const nr = (hash2(f, 37, spec.seed) - 0.5) * 2
        return {
          position: [spec.position[0] + nx * amp, spec.position[1] + ny * amp * 0.6, spec.position[2]] as Vec3,
          lookAt: [spec.lookAt[0] + nr * amp * 0.8, spec.lookAt[1] + ny * amp * 0.3, spec.lookAt[2]] as Vec3
        }
      }
    }
  }

  // Only static world inputs enter this producer. The camera rig is built
  // afterwards, and only follow cameras consume the mounted entity pose.
  function buildWorld(doc: SceneWorld, input: SceneBuildInput): Omit<BuiltScene, 'camera'> {
    if (doc.water && !input.clock) fail('E_SCENE_FPS', '/clock', 'water phase needs the project clock')
    if (doc.game && !input.clock) throw new Error('E_GAME_FPS: buildScene needs the host project clock')
    // 独立预览使用资产时间线。进入宿主后，末帧构图服从实际实例长度。
    const durationFrames = input.clock ? createDomainClock(input.clock).validFrames : doc.durationFrames
    const root = new THREE.Group()
    root.name = '__scene'

    const terrain = doc.terrain ? buildTerrain(doc.terrain, root) : null

    const sky = buildSky(doc.sky, 55)
    root.add(sky.mesh)

    if (doc.sky.fog) {
      const fogColor = tokenColor(opts, doc.sky.fog.color, '/sky/fog/color')
      root.userData.fog =
        doc.sky.fog.kind === 'linear'
          ? new THREE.Fog(fogColor, doc.sky.fog.near, doc.sky.fog.far)
          : new THREE.FogExp2(fogColor, doc.sky.fog.density)
    }

    const lights = buildLights(doc.lights, doc.sky, root, doc.terrain ? doc.terrain.size : null)
    const sun = lights.find((l) => l.light.isDirectionalLight)
    if (sun?.light?.position) {
      // 水面高光用同一份太阳方向：两处各算一次会出现「天上是这个方向、水面反的是另一个」
      const p = sun.light.position
      root.userData.sunDirection = new THREE.Vector3(p.x, p.y, p.z).normalize()
    }

    if (!doc.water && (input.waveSources || input.interactionGroup !== undefined))
      fail('E_SCENE_SHAPE', '/water', 'water interactions require a surface')
    const water = doc.water ? buildWater(doc.water, input) : null
    if (water) {
      root.add(water.mesh)
      const mat = water.mesh.material
      mat.uniforms.uSun.value.copy(root.userData.sunDirection ?? sunDirection(doc.sky))
      if (sun) mat.uniforms.uSunColor.value.copy(sun.light.color).multiplyScalar(sun.light.intensity)
    }

    const models = input.models ?? {}
    const entities: BuiltEntity[] = []
    for (const e of doc.entities) {
      const pointer = '/entities/' + e.id
      if (!(e.model in models))
        fail(
          'E_SCENE_REF_MISSING',
          pointer + '/model',
          'model ' + e.model + ' was not supplied to build (models map has: ' + Object.keys(models).join(', ') + ')'
        )
      const built = opts.buildModel(models[e.model])
      const object = built.root
      applyTransform(object, e.transform)
      const bounds = boundsOf(object)
      checkColliderScale(e, bounds, pointer)
      object.name = 'entity:' + e.id
      root.add(object)
      entities.push({ id: e.id, model: e.model, object, physics: e.physics, group: e.group, tags: e.tags, bounds })
    }

    const digestParts: string[] = []
    digestParts.push(geometryDigest(root as DigestableObject))
    if (terrain) digestParts.push(terrain.digest)
    digestParts.push(entities.map((e) => e.id + ':' + e.model).join(','))
    let h = 0x811c9dc5
    for (const ch of digestParts.join('|')) {
      h ^= ch.charCodeAt(0)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    return {
      root,
      terrain,
      water,
      sky,
      lights,
      entities,
      durationFrames,
      gameSpec: doc.game,
      digest: (h >>> 0).toString(16).padStart(8, '0')
    }
  }

  function build(docRaw: unknown, input: SceneBuildInput = {}): BuiltScene {
    if (input === null || typeof input !== 'object' || Array.isArray(input))
      fail('E_SCENE_SHAPE', '/input', 'expected object')
    onlyKeys(
      input as unknown as Record<string, unknown>,
      ['clock', 'interactionGroup', 'waveSources', 'models', 'tokens'],
      '/input'
    )
    const raw = sceneParts(docRaw)
    const cached = opts.prepared?.('world-layout', sceneInputSignature(raw.world))
    const definition = cached?.kind === 'world-layout' ? cached.value : normalizeSceneWorld(raw.world)
    const camera = readSceneCamera(raw.camera, definition)
    const world = buildWorld(definition, input)
    return {
      ...world,
      camera: buildCameraRig(camera, world.entities, world.root, world.durationFrames)
    }
  }

  return {
    validate: validateSceneDoc,
    build,
    heightAt(docRaw: unknown, x: number, z: number): number {
      const doc = validateSceneDoc(docRaw)
      if (!doc.terrain) throw new SceneDocError('E_SCENE_NO_TERRAIN', '/terrain', 'scene has no terrain to sample')
      return heightFieldOf(doc.terrain).heightAt(x, z)
    }
  }
}
