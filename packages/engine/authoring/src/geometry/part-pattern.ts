import { balancePhases, balanceFootprints } from './part-spacing.ts'
import { partProgression, partMarks } from './part-progression.ts'
import { ribbonStations, roundRibbonEnd, smoothProfile, partSpine } from './part-cross-sections.ts'
import { partCoats } from './part-coats.ts'
import { applyRegions, type Region } from './part-regions.ts'
import { rngStream } from '@framegantry/det'
import { contactSources } from './part-occlusion.ts'
import { fail } from '../errors.ts'
import { solveRibbons, type RibbonScene } from './ribbon.ts'
import type { Pt } from '../types.ts'

const TAU = Math.PI * 2
const GOLDEN_ANGLE = 137.50776405003785
export const MAX_INSTANCES = 384

export const partPatternCapability = {
  name: 'drawing.part-pattern',
  component: 'atom.part-pattern',
  field: 'slots',
  result: '同一局部部件按指定规律生成有方向的实例；随每个实例计算闭合轮廓、表面带和稳定身份。',
  phase: 'mount',
  constraints:
    '尺寸按画幅短边归一化。fitPadding 按投影轮廓统一取景，fitAlignment 在剩余横向空间内对齐。profile 接收 2–8 个半宽或半宽对，spine 从零开始控制横向偏移，与 bend 互斥。ring 可用 sweepAngle 留出开口，progression 插值相对长度、宽度和偏转。relief 支持 reliefStrength、marks 和按局部纵横权重混色的 coats。linkages 支持父子段相对角或共享目标的两段逆解，根点与目标均可引用前序链的段内位置。surfaceGroups[].link 绑定定长段，join:round 依据根部实际截面补齐弯折外侧。共享曲面用 regions 协调多组角区变化，surfaceGroups 内用 attach {group, at, across, repeat, until, spacing, clip} 沿前组逐件附着并继承根部深度，可按弧长排布、逐级裁剪。surfaceWaves 叠加共享高度与法向，coats[].waves 按局部截面合成多尺度纹理。共享曲面统一投影与样本深度，不推断照片或生长。',
  resources: ['requiresPixi', 'requiresWebGL'],
  level: 'mount-only'
} as const

export interface PartInstance {
  id: string
  root: Pt
  angle: number
  coats?: ReturnType<typeof partCoats>
  relief?: {
    root: [number, number]
    direction: [number, number]
    length: number
    width: number
    sections: [number, number, number][]
    curl: number
    ridge: number
    transmission: number
    ribs: number
    reliefStrength?: number
    marks?: ReturnType<typeof partMarks>
    light: [number, number]
  }
  contours: Array<{
    id: string
    points: [number, number][]
    clipTo?: string
    role: 'base' | 'band' | 'support'
    contactShadow?: { from: string; radius: number; strength: number }
  }>
}

/** Only layout/shape relationships are accepted; neither final contours nor executable callbacks are inputs. */
export function solvePartPattern(
  slots: Readonly<Record<string, unknown>>,
  viewport: { width: number; height: number; seed?: number }
): PartInstance[] {
  return solvePatternAt(slots, viewport, '/slots')
}

export function solvePatternAt(
  slots: Readonly<Record<string, unknown>>,
  viewport: { width: number; height: number; seed?: number },
  path: string,
  anchors?: readonly { root: Pt; angle: number; progress: number }[],
  regions?: readonly Region[]
): PartInstance[] {
  const reject = (slot: string, reason: string): never => fail('E_AUTHORING_PART_PATTERN', path + '/' + slot, reason)
  for (const field of [
    'linkages',
    'surfaceWaves',
    'surfaceTilt',
    'surfaceCrown',
    'surfaceRings',
    'surfaceContact',
    'attach',
    'regions'
  ])
    if (slots[field] !== undefined) reject(field, 'named surfaceGroups are required')
  const get = (name: string, fallback: number, min: number, max: number) => {
    const value = slots[name] === undefined ? fallback : slots[name]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      return reject(name, 'expected a finite number between ' + min + ' and ' + max)
    return value
  }
  const count = anchors?.length ?? get('count', 12, 1, MAX_INSTANCES)
  if (!Number.isInteger(count)) reject('count', 'expected an integer')
  const distribution = slots.distribution ?? 'ring'
  if (distribution !== 'ring' && distribution !== 'spiral') reject('distribution', 'expected ring or spiral')
  const orientation = slots.orientation ?? 'radial'
  if (orientation !== 'radial' && orientation !== 'tangent' && orientation !== 'fixed')
    reject('orientation', 'expected radial, tangent or fixed')
  const profileRaw = slots.profile === undefined ? [0.12, 0.35, 0.1] : slots.profile
  if (!Array.isArray(profileRaw) || profileRaw.length < 2 || profileRaw.length > 8)
    return reject('profile', 'expected 2–8 half-width samples')
  const paired = Array.isArray(profileRaw[0])
  const validWidth = (n: unknown): n is number => typeof n === 'number' && n > 0 && n <= 1
  const profile = profileRaw.map((value): [number, number] => {
    if (!paired && validWidth(value)) return [value, value]
    if (paired && Array.isArray(value) && value.length === 2 && validWidth(value[0]) && validWidth(value[1]))
      return [value[0], value[1]]
    return reject('profile', 'expected uniform numbers or pairs of half-widths in (0,1]')
  })
  if (paired && slots.profileBias !== undefined) reject('profileBias', 'paired widths already specify each side')
  const profileBias = get('profileBias', 0, -0.65, 0.65)
  const { width, height } = viewport
  if (![width, height].every((n) => Number.isFinite(n) && n > 0))
    fail('E_AUTHORING_PART_PATTERN', '/viewport', 'expected positive dimensions')
  const size = Math.min(width, height)
  const origin = { x: get('centerX', 0.5, 0, 1) * width, y: get('centerY', 0.5, 0, 1) * height }
  const length = size * get('length', 0.19, 0.002, 0.46)
  const widthScale = size * get('width', 0.115, 0.002, 0.36)
  const radius = size * get('radius', 0.12, 0, 0.48)
  const bend = get('bend', 0, -1, 1)
  const spine = partSpine(slots.spine, reject)
  if (spine && slots.bend !== undefined) reject('spine', 'cannot combine spine and bend')
  const azimuth = (get('startAngle', 0, -360, 360) * TAU) / 360
  const rotation = (get('partTurn', 0, -180, 180) * TAU) / 360
  if (distribution === 'ring' && slots.stepAngle !== undefined)
    reject('stepAngle', 'stepAngle is only supported for spiral distribution')
  if (distribution === 'spiral') {
    for (const field of ['sweepAngle', 'progression'])
      if (slots[field] !== undefined) reject(field, 'only supported for ring distribution')
  }
  const sweep = get('sweepAngle', 360, 0.001, 360)
  const open = sweep < 360
  const progression = partProgression(slots.progression, !open && !anchors, reject)
  const step =
    distribution === 'ring' ? ((sweep / 360) * TAU) / count : (get('stepAngle', GOLDEN_ANGLE, 0.001, 360) * TAU) / 360
  const finish = slots.finish ?? 'flat'
  if (finish !== 'flat' && finish !== 'relief') reject('finish', 'expected flat or relief')
  if (finish !== 'relief') {
    for (const key of ['marks', 'reliefStrength', 'coats'])
      if (slots[key] !== undefined) reject(key, 'requires relief finish')
  }
  const marks = partMarks(slots.marks, reject)
  const coats = partCoats(slots.coats, reject)
  const reliefStrength = get('reliefStrength', 1, 0, 1)
  const curl = get('curl', 0, -1, 1)
  const ridge = get('ridge', 0.4, 0, 1)
  const transmission = get('transmission', 0, 0, 1)
  const ribs = get('ribs', 0, 0, 48)
  if (!Number.isInteger(ribs)) reject('ribs', 'expected an integer')
  const light: [number, number] = [get('lightAngle', -115, -360, 360), get('lightAltitude', 40, 1, 90)]
  const aspect = get('layoutAspect', 1, 0.4, 1.6)
  const variation = get('variation', 0, 0, 1)
  const occlusion = get('occlusion', 0, 0, 1)
  const order = slots.depthOrder ?? 'sequence'
  if (order !== 'sequence' && order !== 'front-bottom' && order !== 'front-top')
    reject('depthOrder', 'expected sequence, front-bottom or front-top')
  if (variation && !Number.isSafeInteger(viewport.seed))
    fail('E_AUTHORING_PART_PATTERN', '/viewport/seed', 'variation requires the host instance seed')
  const cap = slots.cap ?? 'flat'
  if (cap !== 'flat' && cap !== 'round') reject('cap', 'expected flat or round')
  if (cap === 'flat' && slots.capLength !== undefined) reject('capLength', 'round cap required')
  const capExtent = cap === 'round' ? get('capLength', 0.13, 0.025, 0.35) * length : 0
  const shoulder = length - capExtent
  const support = slots.support ?? 'none'
  if (support !== 'none' && support !== 'ellipse') reject('support', 'expected none or ellipse')
  if (support === 'none' && slots.supportRadius !== undefined) reject('supportRadius', 'ellipse support required')
  const carrierRadius = support === 'ellipse' ? size * get('supportRadius', 0.14, 0.002, 0.48) : 0
  if (distribution === 'ring' && slots.densityBias !== undefined)
    reject('densityBias', 'only spiral has a radial density law')
  const densityBias = get('densityBias', 0, -0.8, 0.8)
  for (const field of ['innerRadius', 'outerScale'])
    if (distribution === 'ring' && slots[field] !== undefined) reject(field, 'only spiral has a radial interval')
  const inner = get('innerRadius', 0, 0, 0.48) * size
  if (slots.innerRadius !== undefined && inner >= radius) reject('innerRadius', 'must be smaller than radius')
  const outerScale = get('outerScale', 1, 0.3, 2.5)
  const spacing = slots.neighborSpacing ?? 'regular'
  if (spacing !== 'regular' && spacing !== 'balance' && spacing !== 'footprint')
    reject('neighborSpacing', 'expected regular, balance or footprint')
  if (spacing !== 'regular' && distribution !== 'spiral') reject('neighborSpacing', 'balance needs spiral distribution')
  const stripe = get('band', finish === 'flat' ? 0.14 : 0, 0, 0.48)
  // Solve once in local space. The same contour and localized surface band share one axis.
  const pieces: RibbonScene['pieces'][number][] = [
    {
      id: 'profile',
      through: ['root', 'mid', 'tip'],
      widths: (finish === 'flat' && !profileBias ? profile : smoothProfile(profile)).map(([left, right], i, all) => {
        const bias = profileBias * Math.sin((Math.PI * i) / (all.length - 1)) ** 2
        return [left * widthScale * (1 + bias), right * widthScale * (1 - bias)]
      }),
      bend: 0.5
    }
  ]
  if (stripe > 0)
    pieces.push({ id: 'highlight', ribbon: 'profile', along: [0.1, 0.9], across: [0.5 - stripe / 2, 0.5 + stripe / 2] })
  const outline = solveRibbons({
    anchors: {
      root: { x: 0, y: 0 },
      mid: { x: shoulder * 0.49, y: shoulder * bend * 0.18 },
      tip: { x: shoulder, y: shoulder * bend * 0.48 }
    },
    pieces
  })
  // 横移整个截面，维持纵向单调性。轮廓、裁剪带、附着与材质共用同一变形。
  if (spine)
    for (const piece of outline)
      piece.contour = piece.contour.map(({ x, y }) => ({ x, y: y + shoulder * spine(x / shoulder) }))
  const profileContour = outline[0]!.contour
  let sections = ribbonStations(profileContour)
  if (capExtent) {
    const rounded = roundRibbonEnd(profileContour, sections, capExtent)
    sections = rounded.stations
    outline[0]!.contour = rounded.outline
  }
  const positions = Array.from({ length: count }, (_, i) => {
    const id = 'part-' + i
    const stream = variation ? rngStream(viewport.seed!, 'part-pattern:' + id) : null
    const d = (slot: number) => (stream ? (stream.at(slot) * 2 - 1) * variation : 0)
    const area = ((i + 0.5) / count) ** (1 + densityBias)
    const fromCenter =
      distribution === 'spiral'
        ? inner
          ? Math.sqrt(inner * inner + (radius * radius - inner * inner) * area)
          : radius * ((i + 0.5) / count) ** (0.5 * (1 + densityBias))
        : radius
    const progress = radius > inner ? (fromCenter - inner) / (radius - inner) : 0
    const scale = 1 + progress * (outerScale - 1)
    const shape = progression(anchors?.[i]?.progress ?? (open ? (count === 1 ? 0.5 : i / (count - 1)) : i / count))
    // 弧段按单元中心布根，最外侧根即使有扰动也不能越过开口。
    const positionAngle = azimuth + (i + (open ? 0.5 : 0)) * step + d(2) * Math.min(step, 1) * (open ? 0.49 : 0.51)
    if (regions) applyRegions(shape, positionAngle, regions)
    const sx = (1 + 0.23 * d(0)) * scale * shape.length,
      sy = (1 + 0.25 * d(1)) * scale * shape.width
    // Equal area per radial band; the angle increment and density are caller-controlled, not a species rule.
    const r = inner
      ? Math.max(inner, Math.min(radius, fromCenter + (fromCenter - inner) * 0.12 * d(3)))
      : fromCenter * (1 + 0.12 * d(3))
    return { id, d, r, sx, sy, phase: positionAngle, turn: (shape.turn * Math.PI) / 180 }
  })
  const heading = (p: (typeof positions)[number], phase: number) =>
    (orientation === 'fixed' ? azimuth : phase + (orientation === 'tangent' ? Math.PI / 2 : 0)) +
    rotation +
    p.turn +
    0.28 * p.d(4)
  if (spacing === 'balance') balancePhases(positions, aspect)
  if (spacing === 'footprint') balanceFootprints(positions, aspect, sections, heading)
  const parts = positions.map((point, i): PartInstance => {
    const { id, d, r, sx, sy, phase: positionAngle } = point
    const anchor = anchors?.[i]
    const root = anchor?.root ?? {
      x: origin.x + Math.cos(positionAngle) * r,
      y: origin.y + Math.sin(positionAngle) * r * aspect
    }
    const angle = heading(point, anchor?.angle ?? positionAngle)
    const c = Math.cos(angle),
      s = Math.sin(angle)
    return {
      id,
      root,
      angle,
      ...(coats ? { coats } : {}),
      ...(finish === 'relief'
        ? {
            relief: {
              root: [root.x, root.y],
              direction: [c, s],
              length: length * sx,
              width: widthScale * sy,
              sections: sections.map(([x, y, w]) => [x * sx, y * sy, w * sy]),
              curl: Math.max(-1, Math.min(1, curl + 0.25 * d(5))),
              ridge,
              transmission,
              ribs,
              reliefStrength,
              marks,
              light
            }
          }
        : {}),
      contours: outline.map(({ id: part, contour, clipTo }) => ({
        id: id + '/' + part,
        points: contour.map(({ x, y }): [number, number] => [
          root.x + x * sx * c - y * sy * s,
          root.y + x * sx * s + y * sy * c
        ]),
        ...(clipTo ? { clipTo: id + '/' + clipTo } : {}),
        role: part === 'profile' ? 'base' : 'band'
      }))
    }
  })
  if (order !== 'sequence')
    parts.sort(
      (a, b) =>
        (order === 'front-bottom' ? a.root.y - b.root.y : b.root.y - a.root.y) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    )
  const shadows = contactSources(
    parts.map((part) => part.contours[0]!),
    occlusion,
    Math.min(widthScale * 0.27, length * 0.15)
  )
  for (const part of parts) {
    const surface = part.contours[0]!
    const shadow = shadows.get(surface.id)
    if (shadow) surface.contactShadow = shadow
  }
  if (carrierRadius) {
    const ry = carrierRadius * aspect
    const ellipse = Array.from({ length: 84 }, (_, i): [number, number] => {
      const a = (TAU * i) / 84
      return [origin.x + carrierRadius * Math.cos(a), origin.y + ry * Math.sin(a)]
    })
    const carrier: PartInstance = {
      id: 'support',
      root: origin,
      angle: 0,
      contours: [{ id: 'support/face', points: ellipse, role: 'support' }]
    }
    parts.unshift(carrier)
  }
  return parts
}
