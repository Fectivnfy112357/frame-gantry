import { balancePhases, balanceFootprints } from './part-spacing.ts'
import { ribbonStations, roundRibbonEnd } from './part-cross-sections.ts'
import { rngStream } from '@framegantry/det'
import { contactSources } from './part-occlusion.ts'
import { fail } from '../errors.ts'
import { solveRibbons, type RibbonScene } from '../figure/ribbon.ts'
import type { Pt } from '../types.ts'

const TAU = Math.PI * 2
const GOLDEN_ANGLE = 137.50776405003785
const MAX_INSTANCES = 384

export const partPatternCapability = {
  name: 'drawing.part-pattern',
  component: 'atom.part-pattern',
  field: 'slots',
  result: '同一局部部件按指定规律生成有方向的实例；随每个实例计算闭合轮廓、表面带和稳定身份。',
  phase: 'mount',
  constraints:
    '尺寸按画幅短边归一化；宽度剖面用 2–8 个正数描述。支持平面部件或共用承托面的命名部件组；共享模式统一正交投影和样本深度，支持局部浮雕与软透射，不推断照片、真实光照或生长。',
  resources: ['requiresPixi', 'requiresWebGL'],
  level: 'mount-only'
} as const

export interface PartInstance {
  id: string
  root: Pt
  angle: number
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
  const reject = (slot: string, reason: string): never => fail('E_AUTHORING_PART_PATTERN', '/slots/' + slot, reason)
  for (const field of ['surfaceTilt', 'surfaceCrown', 'surfaceRings', 'surfaceContact'])
    if (slots[field] !== undefined) reject(field, 'named surfaceGroups are required')
  const get = (name: string, fallback: number, min: number, max: number) => {
    const value = slots[name] ?? fallback
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      return reject(name, 'expected a finite number between ' + min + ' and ' + max)
    return value
  }
  const count = get('count', 12, 1, MAX_INSTANCES)
  if (!Number.isInteger(count)) reject('count', 'expected an integer')
  const distribution = slots.distribution ?? 'ring'
  if (distribution !== 'ring' && distribution !== 'spiral') reject('distribution', 'expected ring or spiral')
  const orientation = slots.orientation ?? 'radial'
  if (orientation !== 'radial' && orientation !== 'tangent' && orientation !== 'fixed')
    reject('orientation', 'expected radial, tangent or fixed')
  const profileRaw = slots.profile ?? [0.12, 0.35, 0.1]
  if (
    !Array.isArray(profileRaw) ||
    profileRaw.length < 2 ||
    profileRaw.length > 8 ||
    profileRaw.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1)
  )
    reject('profile', 'expected 2–8 positive finite relative half-width samples, at most 1')
  const profile = profileRaw as number[]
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
  const azimuth = (get('startAngle', 0, -360, 360) * TAU) / 360
  const rotation = (get('partTurn', 0, -180, 180) * TAU) / 360
  if (distribution === 'ring' && slots.stepAngle !== undefined)
    reject('stepAngle', 'stepAngle is only supported for spiral distribution')
  const step = distribution === 'ring' ? TAU / count : (get('stepAngle', GOLDEN_ANGLE, 0.001, 360) * TAU) / 360
  const finish = slots.finish ?? 'flat'
  if (finish !== 'flat' && finish !== 'relief') reject('finish', 'expected flat or relief')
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
      widths: (finish === 'flat' && !profileBias
        ? profile
        : Array.from({ length: 25 }, (_, j) => {
            const at = (j / 24) * (profile.length - 1)
            const i = Math.min(Math.floor(at), profile.length - 2)
            const t = at - i
            const smooth = t * t * (3 - 2 * t)
            return profile[i]! + (profile[i + 1]! - profile[i]!) * smooth
          })
      ).map((x, i, all) => {
        const bias = profileBias * Math.sin((Math.PI * i) / (all.length - 1)) ** 2
        return [x * widthScale * (1 + bias), x * widthScale * (1 - bias)]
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
    const sx = (1 + 0.23 * d(0)) * scale,
      sy = (1 + 0.25 * d(1)) * scale
    const positionAngle = azimuth + i * step + d(2) * Math.min(step, 1) * 0.51
    // Equal area per radial band; the angle increment and density are caller-controlled, not a species rule.
    const r = inner
      ? Math.max(inner, Math.min(radius, fromCenter + (fromCenter - inner) * 0.12 * d(3)))
      : fromCenter * (1 + 0.12 * d(3))
    return { id, d, r, sx, sy, phase: positionAngle }
  })
  const heading = (p: (typeof positions)[number], phase: number) =>
    (orientation === 'fixed' ? azimuth : phase + (orientation === 'tangent' ? Math.PI / 2 : 0)) +
    rotation +
    0.28 * p.d(4)
  if (spacing === 'balance') balancePhases(positions, aspect)
  if (spacing === 'footprint') balanceFootprints(positions, aspect, sections, heading)
  const parts = positions.map((point): PartInstance => {
    const { id, d, r, sx, sy, phase: positionAngle } = point
    const root = { x: origin.x + Math.cos(positionAngle) * r, y: origin.y + Math.sin(positionAngle) * r * aspect }
    const angle = heading(point, positionAngle)
    const c = Math.cos(angle),
      s = Math.sin(angle)
    return {
      id,
      root,
      angle,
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
