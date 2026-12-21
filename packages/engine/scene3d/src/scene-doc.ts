import { daylightProof, daylightShadowLayer, planDaylightOpening, type DaylightOpening } from './lighting/daylight.ts'
import type { LightBounds } from './lighting/exposure.ts'
import { hash2 } from './noise-hash.ts'
import {
  bindTerrainMaterialBoundary,
  shadeTerrainGeometry,
  type TerrainMaterial,
  type TerrainColorBand,
  type TerrainEdge
} from './materials/terrain.ts'
import { bindTerrainQueries } from './terrain/query.ts'
import { heightFieldOf, type HeightField } from './terrain/field.ts'
import { prepareTerrainMesh, terrainMeshInput } from './terrain/mesh.ts'
import { bindSceneObjectLifetime } from './bindings.ts'
import { createTerrainBlocks } from './environment/terrain-blocks.ts'
import { createAtmosphere, SKY_VERT, SKY_FRAG } from './environment/atmosphere.ts'
import { prepareWaterWaves } from './environment/wave-window.ts'
import { centeredWaterFootprint } from './environment/water-footprint.ts'
import { prepareWaterTranslation } from './environment/water-translation.ts'
import { prepareWaterRotation } from './environment/water-rotation.ts'
import type { AffineContact } from './motion/contact.ts'
import { createDomainClock, localSecondsOf, type DomainClock } from '@framegantry/det'
import {
  WATER_VERT,
  WATER_FRAG,
  createWaterSurface,
  parseWaterAsset,
  type WaterBodySpec,
  type WaterChannelDemands
} from './environment/water.ts'
import type { DomainContact } from '@framegantry/schema'
import type { WakeSample } from './environment/wake.ts'
import type { WaterContactSource } from './motion/contact-replay.ts'
import { geometryDigest } from './digest.ts'
import type { DigestableObject } from './digest.ts'
import type { BuiltModel, Vec3 } from './model-doc.ts'
import { ID, SceneDocError, fail, int, isObject, onlyKeys, num, token, vec } from './validate.ts'
import type { GameSpec } from './game-doc.ts'
import { validateGameSpec } from './game-doc.ts'
import { preparePathCoefficients } from './camera/path-coefficients.ts'
import { bindSceneCameraPath, bindTerrainCameraRail, type CameraRail } from './camera/path.ts'
import { createAuthoredCurveQuery, type SpatialCurve } from './geometry/route.ts'
import { sceneInputSignature, type ScenePreparedSource } from './scene-preparation.ts'

// 错误类型与校验原语只有一份（validate.ts）；这里再导出是为了既有调用方按包根导入不改。
export { SceneDocError } from './validate.ts'
export { buildHeightField, heightFieldOf, terrainPreparationInput, type HeightField } from './terrain/field.ts'
export { prepareTerrainMesh, terrainMeshInput, type PreparedTerrain } from './terrain/mesh.ts'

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
 *    heights（网格用的那份）、heightAt(x,z)（仅非接触标量）与 mesh 顶点。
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
  colorBand?: { low: string; mid: string; high: string }
  material?: TerrainMaterial
}

export type WaterSpec = WaterBodySpec & WaterChannelDemands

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
  /** 只有定向日光可投影；实际范围由渲染侧按投影物与受光面求解。 */
  shadow?: boolean
  /** The primary atmospheric sun can be limited by a declared opening. */
  daylight?: DaylightOpening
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
  | { type: 'path'; rail: CameraRail; ease?: 'linear' | 'inOut'; fov?: number }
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

type NamedCurve = SpatialCurve & { id: string }

export interface SceneDoc {
  units?: 'm'
  terrain: TerrainSpec | null
  water?: WaterSpec | null
  sky: SkySpec
  lights: LightSpec[]
  entities: EntitySpec[]
  camera: CameraSpec
  curves?: NamedCurve[]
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
  curves?: NamedCurve[]
}

const TERRAIN_KEYS = ['size', 'segments', 'heightScale', 'seed', 'colorBand', 'material']
const SKY_KEYS = ['kind', 'zenith', 'horizon', 'sun', 'fog']
const LIGHT_KEYS = ['id', 'type', 'direction', 'position', 'shadow', 'distance', 'daylight']
const ENTITY_KEYS = ['id', 'model', 'transform', 'physics', 'group', 'tags']

function normalizeTerrainMaterial(raw: unknown, path: string): TerrainMaterial {
  if (!isObject(raw)) fail('E_SCENE_TERRAIN_MATERIAL', path, 'expected a material declaration')
  onlyKeys(raw, ['surfaceId', 'frame', 'scale', 'boundaries', 'bands'], path)
  if (raw.surfaceId !== 'terrain')
    fail('E_SCENE_TERRAIN_MATERIAL', path + '/surfaceId', 'expected owned terrain surface, got ' + raw.surfaceId)
  const frame = raw.frame
  if (!isObject(frame)) fail('E_SCENE_TERRAIN_MATERIAL', path + '/frame', 'declare the surface coordinate frame')
  onlyKeys(frame, ['origin', 'axis', 'units', 'transformOwner'], path + '/frame')
  if (frame.axis !== 'y-up' || frame.units !== 'm' || frame.transformOwner !== 'surface')
    fail('E_SCENE_TERRAIN_MATERIAL', path + '/frame', 'expected Y-up metres owned by the surface')
  const boundaries: TerrainMaterial['boundaries'] = {}
  if (raw.boundaries !== undefined) {
    const value = raw.boundaries
    if (!isObject(value)) fail('E_SCENE_TERRAIN_MATERIAL', path + '/boundaries', 'expected named terrain edges')
    const edges = ['west', 'east', 'north', 'south'] as const
    onlyKeys(value, [...edges], path + '/boundaries')
    const used = new Set<string>()
    for (const edge of edges) {
      if (!(edge in value)) continue
      const key = value[edge]
      if (typeof key !== 'string' || !ID.test(key) || used.has(key))
        fail('E_SCENE_TERRAIN_MATERIAL', path + '/boundaries/' + edge, 'expected a unique boundary key')
      used.add(key)
      boundaries[edge] = key
    }
  }
  let bands: TerrainColorBand[] | undefined
  if (raw.bands !== undefined) {
    if (!Array.isArray(raw.bands) || !raw.bands.length)
      fail('E_SCENE_TERRAIN_MATERIAL', path + '/bands', 'expected a nonempty list of authored color bands')
    const ids = new Set<string>()
    bands = raw.bands.map((band: unknown, i: number) => {
      const where = path + '/bands/' + i
      if (!isObject(band)) fail('E_SCENE_TERRAIN_MATERIAL', where, 'expected a band declaration')
      onlyKeys(band, ['id', 'fromHeight', 'toHeight', 'color', 'maxSlope'], where)
      if (typeof band.id !== 'string' || !ID.test(band.id) || ids.has(band.id))
        fail('E_SCENE_TERRAIN_MATERIAL', where + '/id', 'expected a unique band id')
      ids.add(band.id)
      const fromHeight = num(band.fromHeight, where + '/fromHeight')
      const toHeight = num(band.toHeight, where + '/toHeight')
      if (!(toHeight > fromHeight) || !Number.isFinite(toHeight - fromHeight))
        fail('E_SCENE_TERRAIN_MATERIAL', where + '/toHeight', 'the band must span a finite positive interval')
      const maxSlope =
        band.maxSlope === undefined ? undefined : num(band.maxSlope, where + '/maxSlope', { min: 0, max: 1 })
      return {
        id: band.id,
        fromHeight,
        toHeight,
        color: token(band.color, where + '/color'),
        ...(maxSlope === undefined ? {} : { maxSlope })
      }
    })
  }
  return {
    surfaceId: 'terrain',
    frame: {
      origin: vec(frame.origin, 3, path + '/frame/origin') as Vec3,
      axis: 'y-up',
      units: 'm',
      transformOwner: 'surface'
    },
    scale: num(raw.scale, path + '/scale', { positive: true }),
    boundaries,
    ...(bands === undefined ? {} : { bands })
  }
}

function normalizeTerrain(raw: unknown, where: string): TerrainSpec {
  if (!isObject(raw)) fail('E_SCENE_SHAPE', where, 'terrain must be an object')
  onlyKeys(raw, TERRAIN_KEYS, where)
  const size = vec(raw.size, 2, where + '/size') as [number, number]
  if ((size[0] as number) <= 0 || (size[1] as number) <= 0)
    fail('E_SCENE_NUMBER', where + '/size', 'terrain size must be positive on both axes')
  const segments = int(raw.segments, where + '/segments', 8, 256)
  const heightScale = num(raw.heightScale, where + '/heightScale', { positive: true, max: 500 })
  const seed = int(raw.seed, where + '/seed', 0, 0x7fffffff)
  const material = raw.material === undefined ? undefined : normalizeTerrainMaterial(raw.material, where + '/material')
  const base = { size, segments, heightScale, seed, ...(material === undefined ? {} : { material }) }
  const bandRaw = raw.colorBand
  if (material?.bands) {
    if (bandRaw !== undefined)
      fail('E_SCENE_TERRAIN_MATERIAL', where + '/colorBand', 'choose colorBand or material.bands, never both')
    return base
  }
  if (!isObject(bandRaw)) fail('E_SCENE_SHAPE', where + '/colorBand', 'colorBand must be an object')
  onlyKeys(bandRaw, ['low', 'mid', 'high'], where + '/colorBand')
  return {
    ...base,
    colorBand: {
      low: token(bandRaw.low, where + '/colorBand/low'),
      mid: token(bandRaw.mid, where + '/colorBand/mid'),
      high: token(bandRaw.high, where + '/colorBand/high')
    }
  }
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

function normalizeDaylight(raw: unknown, where: string): DaylightOpening {
  if (!isObject(raw)) fail('E_DOMAIN_DAYLIGHT_APERTURE', where, 'expected opening and receiver rectangles')
  onlyKeys(raw, ['opening', 'receiver'], where)
  function readBounds(input: unknown, at: string, receiver: boolean): LightBounds & { normal?: Vec3 } {
    const code = receiver ? 'E_DOMAIN_DAYLIGHT_RECEIVER' : 'E_DOMAIN_DAYLIGHT_APERTURE'
    if (!isObject(input)) fail(code, at, 'expected a finite planar rectangle')
    onlyKeys(input, receiver ? ['min', 'max', 'normal'] : ['min', 'max'], at)
    const tuple = (value: unknown, name: string) => {
      if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite))
        fail(code, at + '/' + name, 'expected three finite coordinates')
      return [...value] as Vec3
    }
    const min = tuple(input.min, 'min')
    const max = tuple(input.max, 'max')
    if (max.some((n, axis) => n < min[axis]!) || max.filter((n, axis) => n === min[axis]).length !== 1)
      fail(code, at, 'expected exactly two positive rectangle spans')
    if (!receiver) return { min, max }
    const normal = tuple(input.normal, 'normal')
    if (normal.some((n, axis) => (min[axis] === max[axis] ? n === 0 : n !== 0)))
      fail(code, at + '/normal', 'expected a normal perpendicular to the receiver')
    return { min, max, normal }
  }
  const opening = readBounds(raw.opening, where + '/opening', false)
  const receiver = readBounds(raw.receiver, where + '/receiver', true)
  return { opening, receiver: { min: receiver.min, max: receiver.max, normal: receiver.normal! } }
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
  if (raw.daylight !== undefined) {
    if (raw.type !== 'sun' || raw.direction !== undefined || raw.shadow === false)
      fail('E_DOMAIN_DAYLIGHT_SOURCE', where + '/daylight', 'only the atmospheric sun can request aperture shadows')
    out.daylight = normalizeDaylight(raw.daylight, where + '/daylight')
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

function readSpatialCurve(raw: Record<string, unknown>, pointKey: 'points' | 'curve', where: string) {
  const value = raw[pointKey]
  const pointPath = where + '/' + pointKey
  if (!Array.isArray(value) || value.length < 2)
    fail('E_SCENE_CAMERA_PATH', pointPath, 'curve needs at least two points')
  if (raw.closed !== undefined && typeof raw.closed !== 'boolean')
    fail('E_SCENE_CAMERA_PATH', where + '/closed', 'closed must be boolean')
  return {
    points: value.map((p, i) => vec(p, 3, pointPath + '/' + i) as Vec3),
    ...(raw.tension === undefined ? {} : { tension: num(raw.tension, where + '/tension', { min: 0, max: 1 }) }),
    ...(raw.closed === undefined ? {} : { closed: raw.closed })
  }
}

function normalizeCurves(raw: unknown): NamedCurve[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) fail('E_SCENE_CAMERA_PATH', '/curves', 'expected a list of locally named curves')
  const ids = new Set<string>()
  return raw.map((row: unknown, index) => {
    const path = '/curves/' + index
    if (!isObject(row)) fail('E_SCENE_CAMERA_PATH', path, 'expected a curve declaration')
    onlyKeys(row, ['id', 'points', 'tension', 'closed'], path)
    const id = row.id
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id))
      fail('E_SCENE_CAMERA_CURVE_ID', path + '/id', 'expected a unique local curve id matching ' + ID.source)
    ids.add(id)
    return { id, ...readSpatialCurve(row, 'points', path) }
  })
}

function requireCurveReference(camera: CameraSpec, curves: readonly NamedCurve[]) {
  if (camera.type !== 'path' || !('rail' in camera) || camera.rail.curveId === undefined) return
  const id = camera.rail.curveId
  if (!curves.some((curve) => curve.id === id))
    fail('E_SCENE_REF_MISSING', '/camera/rail/curveId', 'unknown local curve ' + id)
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
  if (type === 'path' && raw.rail !== undefined) {
    onlyKeys(raw, ['type', 'rail', 'ease', 'fov'], where)
    const path = where + '/rail'
    const value = raw.rail
    if (!isObject(value)) fail('E_SCENE_CAMERA_PATH', path, 'rail must be an object')
    onlyKeys(
      value,
      ['curve', 'curveId', 'closed', 'tension', 'from', 'to', 'metric', 'ground', 'clearance', 'roll'],
      path
    )
    if (value.curveId !== undefined) {
      if (typeof value.curveId !== 'string' || !ID.test(value.curveId))
        fail('E_SCENE_CAMERA_CURVE_ID', path + '/curveId', 'expected a local curve id matching ' + ID.source)
      if (value.curve !== undefined || value.closed !== undefined || value.tension !== undefined)
        fail('E_SCENE_CAMERA_PATH', path + '/curveId', 'a referenced curve owns its points, closure and tension')
    }
    const from = value.from === undefined ? undefined : num(value.from, path + '/from', { min: 0, max: 1 })
    const to = value.to === undefined ? undefined : num(value.to, path + '/to', { min: 0, max: 1 })
    if ((from ?? 0) > (to ?? 1)) fail('E_SCENE_CAMERA_PATH', path + '/to', 'rail interval must be ordered')
    const source = (() => {
      if (typeof value.curveId === 'string') return { curveId: value.curveId }
      const { points: curve, ...shape } = readSpatialCurve(value, 'curve', path)
      return { curve, ...shape }
    })()
    if (value.metric !== 'local' && value.metric !== 'world')
      fail('E_SCENE_CAMERA_PATH', path + '/metric', 'rail metric must be local or world')
    if (value.ground !== 'terrain') fail('E_SCENE_CAMERA_PATH', path + '/ground', 'rail must bind the declared terrain')
    const out: CameraSpec = {
      type: 'path',
      rail: {
        ...source,
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        metric: value.metric,
        ground: value.ground,
        clearance: num(value.clearance, path + '/clearance', { min: 0 }),
        roll: num(value.roll, path + '/roll')
      }
    }
    if (raw.ease !== undefined) {
      if (raw.ease !== 'linear' && raw.ease !== 'inOut')
        fail('E_SCENE_CAMERA_PATH', where + '/ease', 'ease must be linear or inOut')
      out.ease = raw.ease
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
  onlyKeys(raw, ['units', 'terrain', 'water', 'sky', 'lights', 'entities', 'camera', 'curves', 'timeline', 'game'], '')
  // Camera-only declarations must not alter the separately prepared world.
  const { camera, curves, ...world } = raw
  return { camera, world, curves: normalizeCurves(curves) }
}

export function normalizeSceneWorld(raw: Record<string, unknown>): SceneWorld {
  if (raw.units !== undefined && raw.units !== 'm')
    fail('E_SCENE_UNITS', '/units', 'only metres are supported; convert elsewhere instead of mixing units')
  const terrain = raw.terrain === null ? null : normalizeTerrain(raw.terrain, '/terrain')
  const parsedWater = raw.water === undefined || raw.water === null ? null : parseWaterAsset(raw.water, '/water')
  // Keep the normalized SceneDoc wire shape; channel demands are adopted separately at mount.
  const water = parsedWater ? { ...parsedWater.body, ...parsedWater.channelDemands } : null
  const sky = normalizeSky(raw.sky, '/sky')
  if (!Array.isArray(raw.lights)) fail('E_SCENE_SHAPE', '/lights', 'lights must be an array')
  const lights = raw.lights.map((l, i) => normalizeLight(l, '/lights/' + i))
  const lightIds = new Set<string>()
  const primarySun = lights.find(({ type }) => type === 'sun')
  for (const l of lights) {
    if (l.daylight && l !== primarySun)
      fail(
        'E_DOMAIN_DAYLIGHT_SOURCE',
        '/lights/' + l.id + '/daylight',
        'only the primary atmospheric sun can declare an opening'
      )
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
  if (camera.type === 'path' && 'rail' in camera && !world.terrain)
    fail('E_DOMAIN_CAMERA_PATH_GROUND', '/camera/rail/ground', 'declared terrain is absent')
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
  const camera = readSceneCamera(input.camera, world)
  requireCurveReference(camera, input.curves)
  return { ...world, camera, ...(input.curves.length ? { curves: input.curves } : {}) }
}

export function scenePreparationInputs(raw: unknown) {
  const source = sceneParts(raw)
  const camera = normalizeCamera(source.camera, '/camera')
  requireCurveReference(camera, source.curves)
  return { world: source.world, camera }
}

// ---------------------------------------------------------------------------
// 着色器（水与天空）：时间只由帧号给的 uniform 决定，不用累加相位。
// 颜色 uniform 传线性值（three 的 Color 已按工作色彩空间线性化），
// 与后处理「离屏线性 → 屏幕 sRGB」的口径一致。
// ---------------------------------------------------------------------------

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
  poseAt(frameIndex: number): { position: Vec3; lookAt: Vec3; roll?: number }
}

export interface BuiltScene {
  root: any
  terrain:
    | (HeightField &
        ReturnType<typeof bindTerrainQueries> & {
          mesh: any
          verifyMaterialBoundary?: (
            edge: TerrainEdge,
            neighbor: NonNullable<BuiltScene['terrain']>,
            neighborEdge: TerrainEdge
          ) => void
          splitForDisplay: (blockCells: number) => ReturnType<typeof createTerrainBlocks>
        })
    | null
  water: {
    mesh: any
    surface: ReturnType<typeof createWaterSurface>
    /** Whole-source receipts, including initial overlap and exit; never shader-derived. */
    rotationContacts?: readonly AffineContact[]
    translationContacts?: readonly AffineContact[]
    setFrame(clock: DomainClock): void
    phaseAt(clock: DomainClock): number
  } | null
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

export function createSceneDoc(opts: SceneBuildOptions): {
  validate: (doc: unknown) => NormalizedScene
  build: (doc: unknown, input?: SceneBuildInput) => BuiltScene
  prepare: (doc: unknown) => { water: SceneWorld['water']; build: (input?: SceneBuildInput) => BuiltScene }
  heightAt: (doc: unknown, x: number, z: number) => number
} {
  const THREE = opts.THREE
  if (!THREE) throw new Error('createSceneDoc requires THREE (vendor single bundle)')

  function buildTerrain(t: TerrainSpec, owner: any): NonNullable<BuiltScene['terrain']> {
    const input = terrainMeshInput(t)
    const sealed = opts.prepared?.('terrain', sceneInputSignature(input))
    const value = sealed?.kind === 'terrain' ? sealed.value : prepareTerrainMesh(THREE, input)
    const heights = Float32Array.from(value.heights)
    if (heights.length !== (t.segments + 1) ** 2)
      fail('E_SCENE_PREPARATION', '/terrain', 'sealed samples disagree with terrain dimensions')
    const field = heightFieldOf(t, heights)
    const n = t.segments
    const geo = new THREE.BufferGeometryLoader().parse({ data: value.data })
    try {
      const bands = t.material?.bands
      const palette = t.colorBand
      const profile = bands
        ? {
            bands: bands.map((band, i) => ({
              ...band,
              color: tokenColor(opts, band.color, '/terrain/material/bands/' + i + '/color')
            }))
          }
        : palette
          ? {
              palette: [
                tokenColor(opts, palette.low, '/terrain/colorBand/low'),
                tokenColor(opts, palette.mid, '/terrain/colorBand/mid'),
                tokenColor(opts, palette.high, '/terrain/colorBand/high')
              ] as const,
              scratch: new THREE.Color()
            }
          : fail('E_SCENE_TERRAIN_MATERIAL', '/terrain', 'expected exactly one shading profile')
      const colors = shadeTerrainGeometry(geo, heights, t.heightScale, profile, t.material)
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    } catch (error) {
      geo.dispose()
      throw error
    }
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
    let split = false
    const terrain: NonNullable<BuiltScene['terrain']> = {
      ...field,
      mesh,
      ...bindTerrainQueries(THREE, mesh, readSurface),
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
    if (t.material)
      terrain.verifyMaterialBoundary = bindTerrainMaterialBoundary(terrain, {
        segments: n,
        boundaries: t.material.boundaries,
        read() {
          const adopted = readSurface()
          adopted.updateWorldMatrix(true, false)
          return adopted
        }
      })
    return terrain
  }

  function buildWater(
    w: WaterBodySpec,
    { reflection }: WaterChannelDemands,
    { waveSources, interactionGroup, clock }: SceneBuildInput,
    terrain: BuiltScene['terrain'],
    owner: any,
    sunDirection: Vec3,
    primarySun?: { color: any; intensity: number },
    fog?: { color: any }
  ): BuiltScene['water'] {
    if (!clock) fail('E_SCENE_FPS', '/clock', 'water phase needs the project clock')
    const initialClock = createDomainClock(clock)
    const { fps } = initialClock
    const footprint = centeredWaterFootprint(w.size)
    if ((w.rotation || w.translation) && (waveSources !== undefined || interactionGroup !== undefined))
      fail(
        'E_DOMAIN_WATER_MOTION',
        w.rotation ? '/water/rotation' : '/water/translation',
        'moving water cannot consume static-plane interaction tracks'
      )
    // One mounted triangle query owns the lower boundary for both contact
    // preparation and depth reads. No hit means no known solid encroachment.
    function groundAt([x, z]: readonly [number, number], _seconds: number, referenceY: number) {
      if (!terrain) return null
      const down = terrain.raySurface([x, referenceY, z], [0, -1, 0], Number.MAX_VALUE)[0]
      const up = down ? undefined : terrain.raySurface([x, referenceY, z], [0, 1, 0], Number.MAX_VALUE)[0]
      return (down ?? up)?.worldPoint[1] ?? null
    }
    function notInGround([x, y, z]: Vec3, seconds: number) {
      const ground = groundAt([x, z], seconds, y)
      return ground === null || ground < y
    }
    // Fixed witnesses in the solid never enter the water column. Exclude
    // the entire witness before solving, rather than truncating event pairs.
    function aboveTerrain<P extends { point: Vec3 }>(points: P[]) {
      return terrain ? points.filter(({ point }) => notInGround(point, 0)) : points
    }
    const rotation =
      w.rotation &&
      prepareWaterRotation(
        { ...w.rotation, stationaryPoints: aboveTerrain(w.rotation.stationaryPoints) },
        w.size,
        w.level,
        initialClock.validFrames / fps
      )
    const translation =
      w.translation &&
      prepareWaterTranslation(
        { ...w.translation, stationaryPoints: aboveTerrain(w.translation.stationaryPoints) },
        w.size,
        w.level,
        initialClock.validFrames / fps
      )
    const moving = rotation ?? translation
    const effects = prepareWaterWaves(
      moving ? moving.waveSources : waveSources,
      moving
        ? moving.localImpact
        : ({ worldPoint: point, seconds }) => {
            const [x, y, z] = point
            if (y !== w.level) fail('E_SCENE_SHAPE', '/waveSources', 'invalid wave source')
            return footprint.contains(x, z) && notInGround(point, seconds) ? [x, z] : null
          }
    )
    const seg = w.segments ?? 32
    const geo = new THREE.PlaneGeometry(w.size[0], w.size[1], seg, seg)
    geo.rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geo, null)
    mesh.name = 'water'
    const positionAt = (seconds: number): Vec3 => (translation ? translation.positionAt(seconds) : [0, w.level, 0])
    let mountedPosition = positionAt(localSecondsOf(initialClock))
    mesh.position.set(...mountedPosition)
    let mountedYaw = rotation?.yawAt(localSecondsOf(initialClock)) ?? 0
    mesh.rotation.y = mountedYaw
    const worldBasis = moving && new THREE.Matrix4()
    const sourcePose = moving && {
      matrix: new THREE.Matrix4(),
      euler: new THREE.Euler(),
      quaternion: new THREE.Quaternion()
    }
    const groundSeal = (() => {
      if (!terrain || !(w.rotation ?? w.translation)?.stationaryPoints.length) return undefined
      const ground = terrain.mesh
      ground.updateWorldMatrix(true, false)
      const geometry = ground.geometry
      const position = geometry.getAttribute('position')
      const index = geometry.getIndex()
      return {
        ground,
        geometry,
        position,
        index,
        positionVersion: position.version,
        indexVersion: index?.version,
        world: ground.matrixWorld.clone()
      }
    })()
    function checkMovingMount() {
      if (!worldBasis) return
      if (groundSeal) {
        const { ground, geometry, position, index, positionVersion, indexVersion, world } = groundSeal
        ground.updateWorldMatrix(true, false)
        if (
          ground.parent !== owner ||
          ground.geometry !== geometry ||
          geometry.getAttribute('position') !== position ||
          geometry.getIndex() !== index ||
          position.version !== positionVersion ||
          index?.version !== indexVersion ||
          !world.equals(ground.matrixWorld)
        )
          fail('E_DOMAIN_WATER_MOTION', '/water', 'terrain changed; prepare the moving water contacts again')
      }
      const adopted = readWater()
      owner.updateWorldMatrix(true, false)
      if (
        !worldBasis.equals(owner.matrixWorld) ||
        !adopted.matrixAutoUpdate ||
        !adopted.matrixWorldAutoUpdate ||
        adopted.position.x !== mountedPosition[0] ||
        adopted.position.y !== mountedPosition[1] ||
        adopted.position.z !== mountedPosition[2] ||
        adopted.rotation.x !== 0 ||
        adopted.rotation.y !== mountedYaw ||
        adopted.rotation.z !== 0 ||
        adopted.scale.x !== 1 ||
        adopted.scale.y !== 1 ||
        adopted.scale.z !== 1
      )
        fail(
          'E_DOMAIN_WATER_MOTION',
          rotation ? '/water/rotation' : '/water/translation',
          'water pose is owned by its source clock, not a render transform'
        )
    }
    mesh.receiveShadow = true
    const surface = createWaterSurface({
      size: w.size,
      angularSpeed: w.angularSpeed,
      poseAt(seconds) {
        if (moving && sourcePose) {
          checkMovingMount()
          const q = sourcePose.quaternion.setFromEuler(sourcePose.euler.set(0, rotation?.yawAt(seconds) ?? 0, 0))
          return sourcePose.matrix.makeRotationFromQuaternion(q).setPosition(...positionAt(seconds))
        }
        const adopted = readWater()
        adopted.updateWorldMatrix(true, false)
        return adopted.matrixWorld
      },
      ...(terrain ? { groundAt } : {})
    })
    const r = reflection
    const mat = (() => {
      if (!r && interactionGroup === undefined)
        return new THREE.ShaderMaterial({ vertexShader: WATER_VERT, fragmentShader: WATER_FRAG })
      const graphics = opts.graphics
      if (!graphics) fail('E_SCENE_SHAPE', '/water', 'missing shader producer')
      if (r) graphics.planarReflection({ id: r.id, scale: r.scale, surface: mesh, normal: [0, 1, 0] })
      return graphics.shader({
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
    })()
    if (fog) {
      mat.fog = true
      Object.assign(mat.uniforms, THREE.UniformsUtils.clone(THREE.UniformsLib.fog), {
        // Native fog color is encoded for its output target. Water composes
        // the direct and mirror contributions in working linear space.
        uDirectFogColor: { value: fog.color }
      })
    }
    const waves = Array.from({ length: effects.peak }, () => new THREE.Vector4(0, 0, -1, 0))
    if (rotation) mat.defines.FG_WATER_ROTATION = 1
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
      uSun: { value: new THREE.Vector3(...sunDirection) },
      uSunColor: {
        value: primarySun ? primarySun.color.clone().multiplyScalar(primarySun.intensity) : new THREE.Color('#ffffff')
      }
    })
    const sourceSecondsAt = (input: DomainClock): number => {
      const clock = createDomainClock(input)
      if (clock.fps !== fps) fail('E_SCENE_FPS', '/fps', 'sample fps must match the project fps')
      if (
        moving &&
        (clock.instanceStartFrame !== initialClock.instanceStartFrame ||
          clock.validFrames !== initialClock.validFrames ||
          clock.localFrame < 0 ||
          clock.localFrame >= initialClock.validFrames)
      )
        fail('E_DOMAIN_WATER_MOTION', '/clock', 'sample must belong to the prepared water source')
      return localSecondsOf(clock)
    }
    owner.add(mesh)
    const readWater = bindSceneObjectLifetime(mesh, owner, 'water')
    function setFrame(clock: DomainClock) {
      readWater()
      const seconds = sourceSecondsAt(clock)
      if (moving) {
        checkMovingMount()
        mountedYaw = rotation?.yawAt(seconds) ?? 0
        mountedPosition = positionAt(seconds)
        mesh.position.set(...mountedPosition)
        mesh.rotation.y = mountedYaw
      }
      mat.uniforms.uPhase.value = surface.phaseAt(seconds)
      let slot = effects.forEachAt(seconds, (index, x, z, age, strength) => waves[index]!.set(x, z, age, strength))
      while (slot < waves.length) waves[slot++]!.z = -1
    }
    if (moving) setFrame(initialClock)
    const result: NonNullable<BuiltScene['water']> = {
      mesh,
      surface,
      phaseAt: (clock: DomainClock) => surface.phaseAt(sourceSecondsAt(clock)),
      setFrame
    }
    if (moving)
      Object.defineProperty(result, rotation ? 'rotationContacts' : 'translationContacts', {
        enumerable: true,
        get() {
          checkMovingMount()
          return moving.contacts
        }
      })
    return result
  }

  /**
   * 天空球半径固定、且跟随相机（组件每帧把它的位置设成相机位置）。
   * 为什么不能按地形尺寸放大：球心在原点时，半径一旦超过「相机到远裁剪面的距离」，
   * 球面就会被 far 裁掉，露出的 clearColor 是一整块深色——实测看起来像「远处有一团黑山」。
   */
  function buildSky(sky: SkySpec, radius: number, sun: Vec3): { mesh: any } {
    const geo = new THREE.SphereGeometry(radius, 32, 16)
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: tokenColor(opts, sky.zenith, '/sky/zenith') },
        uHorizon: { value: tokenColor(opts, sky.horizon, '/sky/horizon') },
        uSunColor: { value: tokenColor(opts, 'color.accent', '/sky/sun') },
        uSunDir: { value: new THREE.Vector3(...sun) },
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
    sun: Vec3,
    sceneRoot: any,
    daylight: ReturnType<typeof planDaylightOpening> | undefined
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
    let primary = true
    for (const spec of specs) {
      if (spec.type === 'sun') {
        const dir =
          !primary && spec.direction ? new THREE.Vector3(...spec.direction).normalize() : new THREE.Vector3(...sun)
        primary = false
        const l = new THREE.DirectionalLight(
          tokenColor(opts, 'light.key.color', '/lights/' + spec.id + '/color'),
          tokenNumber(opts, 'light.key.intensity', '/lights/' + spec.id + '/intensity')
        )
        const dist = 60
        l.position.set(dir.x * dist, dir.y * dist, dir.z * dist)
        l.target.position.set(0, 0, 0)
        sceneRoot.add(l.target)
        if (spec.daylight && daylight) {
          let blocker
          if (daylight.vertices.length) {
            const geometry = new THREE.BufferGeometry()
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(daylight.vertices, 3))
            const material = new THREE.MeshBasicMaterial({
              side: THREE.DoubleSide,
              colorWrite: false,
              depthWrite: false
            })
            blocker = new THREE.Mesh(geometry, material)
            blocker.name = 'daylight-aperture:' + spec.id
            blocker.castShadow = true
            blocker.layers.set(daylightShadowLayer)
            sceneRoot.add(blocker)
          }
          l[daylightProof] = {
            blocker,
            receiver: spec.daylight.receiver,
            direction: sun,
            lit: daylight.lit,
            id: spec.id
          }
        }
        if (spec.daylight || spec.shadow === true) {
          l.castShadow = true
          l.shadow.mapSize.set(1024, 1024)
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

  function prepareCameraRail(
    spec: CameraSpec,
    source: SceneBuildInput,
    curves: readonly NamedCurve[],
    readOwner: () => BuiltScene['root'] | undefined
  ) {
    if (spec.type !== 'path' || !('rail' in spec)) return
    if (!source.clock) fail('E_SCENE_FPS', '/clock', 'camera rail needs the project clock')
    const clock = createDomainClock(source.clock)
    const { rail } = spec
    const index = rail.curveId === undefined ? -1 : curves.findIndex(({ id }) => id === rail.curveId)
    const shape =
      rail.curveId === undefined ? { points: rail.curve, tension: rail.tension, closed: rail.closed } : curves[index]!
    try {
      // Local geometry and clock must be valid before world factories can allocate
      // reflection resources. The transform belongs to the adopted world at read time.
      const curve = createAuthoredCurveQuery(THREE, shape, () => {
        const owner = readOwner()
        if (!owner) throw new Error('E_DOMAIN_CAMERA_PATH: curve owner has not been adopted')
        owner.updateWorldMatrix(true, false)
        return owner.matrixWorld
      })
      return { curve, clock }
    } catch (cause) {
      const path = rail.curveId === undefined ? '/camera/rail/curve' : '/curves/' + index
      throw new Error('E_DOMAIN_CAMERA_PATH_DEGENERATE: no positive finite arc at ' + path, { cause })
    }
  }

  function buildCameraRig(
    spec: CameraSpec,
    world: Omit<BuiltScene, 'camera'>,
    preparedRail: ReturnType<typeof prepareCameraRail>
  ): CameraRig {
    const { entities, root: owner, durationFrames, terrain } = world
    const fov = spec.fov ?? tokenNumber(opts, 'camera.fov', '/camera/fov')
    if (spec.type === 'fixed') {
      return { spec, fov, poseAt: () => ({ position: [...spec.position] as Vec3, lookAt: [...spec.lookAt] as Vec3 }) }
    }
    if (spec.type === 'path' && 'rail' in spec) {
      if (!terrain) fail('E_DOMAIN_CAMERA_PATH_GROUND', '/camera/rail/ground', 'declared terrain is absent')
      if (!preparedRail) fail('E_DOMAIN_CAMERA_PATH', '/camera/rail', 'rail was not prepared')
      const { curve, clock } = preparedRail
      return {
        spec,
        fov,
        poseAt: bindTerrainCameraRail(THREE, spec.rail, spec.ease, clock, curve, terrain.raySurface)
      }
    }
    if (spec.type === 'path') {
      const shape = { points: spec.points, lookAt: spec.lookAt, loop: spec.loop === true }
      const cached = opts.prepared?.('camera-path', sceneInputSignature(shape))
      const coefficients = cached?.kind === 'camera-path' ? cached.value : preparePathCoefficients(shape)
      return {
        spec,
        fov,
        poseAt: bindSceneCameraPath(
          THREE,
          {
            durationFrames,
            ease: spec.ease,
            ...(Array.isArray(spec.lookAt[0]) ? {} : { target: spec.lookAt as Vec3 })
          },
          coefficients
        )
      }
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

    const atmosphere = createAtmosphere({
      sun: doc.sky.sun,
      direction: doc.lights.find((spec) => spec.type === 'sun')?.direction,
      fog: doc.sky.fog
    })
    const sunVector = [...atmosphere.sunDirection] as Vec3
    const inputDaylight = doc.lights.find((spec) => spec.type === 'sun')?.daylight
    const daylight = inputDaylight ? planDaylightOpening(THREE, sunVector, inputDaylight) : undefined
    const terrain = doc.terrain ? buildTerrain(doc.terrain, root) : null
    const sky = buildSky(doc.sky, 55, sunVector)
    root.add(sky.mesh)

    if (doc.sky.fog) {
      const fogColor = tokenColor(opts, doc.sky.fog.color, '/sky/fog/color')
      root.userData.fog =
        doc.sky.fog.kind === 'linear'
          ? new THREE.Fog(fogColor, doc.sky.fog.near, doc.sky.fog.far)
          : new THREE.FogExp2(fogColor, doc.sky.fog.density)
    }

    const lights = buildLights(doc.lights, sunVector, root, daylight)
    const sun = lights.find((l) => l.light.isDirectionalLight)

    if (!doc.water && (input.waveSources || input.interactionGroup !== undefined))
      fail('E_SCENE_SHAPE', '/water', 'water interactions require a surface')
    let water: BuiltScene['water'] = null
    if (doc.water) {
      const { reflection, ...body } = doc.water
      water = buildWater(body, { reflection }, input, terrain, root, sunVector, sun?.light, root.userData.fog)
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

  function prepare(docRaw: unknown) {
    const raw = sceneParts(docRaw)
    const cached = opts.prepared?.('world-layout', sceneInputSignature(raw.world))
    const definition = cached?.kind === 'world-layout' ? cached.value : normalizeSceneWorld(raw.world)
    const camera = readSceneCamera(raw.camera, definition)
    requireCurveReference(camera, raw.curves)
    return {
      water: definition.water,
      build(input: SceneBuildInput = {}): BuiltScene {
        if (input === null || typeof input !== 'object' || Array.isArray(input))
          fail('E_SCENE_SHAPE', '/input', 'expected object')
        onlyKeys(
          input as unknown as Record<string, unknown>,
          ['clock', 'interactionGroup', 'waveSources', 'models', 'tokens'],
          '/input'
        )
        const adopted: { root?: BuiltScene['root'] } = {}
        const preparedRail = prepareCameraRail(camera, input, raw.curves, () => adopted.root)
        const world = buildWorld(definition, input)
        adopted.root = world.root
        return { ...world, camera: buildCameraRig(camera, world, preparedRail) }
      }
    }
  }

  return {
    validate: validateSceneDoc,
    build: (doc, input) => prepare(doc).build(input),
    prepare,
    /** 非接触标量：支撑、碰撞与落点必须对已挂载的实际三角面查询。 */
    heightAt(docRaw: unknown, x: number, z: number): number {
      const doc = validateSceneDoc(docRaw)
      if (!doc.terrain) throw new SceneDocError('E_SCENE_NO_TERRAIN', '/terrain', 'scene has no terrain to sample')
      return heightFieldOf(doc.terrain).heightAt(x, z)
    }
  }
}
