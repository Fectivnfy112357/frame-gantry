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
    '尺寸按画幅短边归一化；宽度剖面用 2–8 个正数描述。只支持平面朝向、显式层序和环形/螺旋分布；不推断照片、三维折叠、真实光照或生长。',
  resources: ['requiresPixi', 'requiresWebGL'],
  level: 'mount-only'
} as const

export interface PartInstance {
  id: string
  root: Pt
  angle: number
  contours: Array<{ id: string; points: [number, number][]; clipTo?: string; role: 'base' | 'band' }>
}

/** Only layout/shape relationships are accepted; neither final contours nor executable callbacks are inputs. */
export function solvePartPattern(
  slots: Readonly<Record<string, unknown>>,
  viewport: { width: number; height: number }
): PartInstance[] {
  const reject = (slot: string, reason: string): never => fail('E_AUTHORING_PART_PATTERN', '/slots/' + slot, reason)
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
  const stripe = get('band', 0.14, 0, 0.48)
  // Solve once in local space. The same contour and localized surface band share one axis.
  const pieces: RibbonScene['pieces'][number][] = [
    {
      id: 'profile',
      through: ['root', 'mid', 'tip'],
      widths: profile.map((x) => [x * widthScale, x * widthScale]),
      bend: 0.5
    }
  ]
  if (stripe > 0)
    pieces.push({ id: 'highlight', ribbon: 'profile', along: [0.1, 0.9], across: [0.5 - stripe / 2, 0.5 + stripe / 2] })
  const outline = solveRibbons({
    anchors: {
      root: { x: 0, y: 0 },
      mid: { x: length * 0.49, y: length * bend * 0.18 },
      tip: { x: length, y: length * bend * 0.48 }
    },
    pieces
  })
  return Array.from({ length: count }, (_, i) => {
    const id = 'part-' + i
    const positionAngle = azimuth + i * step
    // Equal area per radial band; the angle increment and density are caller-controlled, not a species rule.
    const r = distribution === 'spiral' ? radius * Math.sqrt((i + 0.5) / count) : radius
    const root = { x: origin.x + Math.cos(positionAngle) * r, y: origin.y + Math.sin(positionAngle) * r }
    const angle =
      (orientation === 'fixed' ? azimuth : positionAngle + (orientation === 'tangent' ? Math.PI / 2 : 0)) + rotation
    const c = Math.cos(angle),
      s = Math.sin(angle)
    return {
      id,
      root,
      angle,
      contours: outline.map(({ id: part, contour, clipTo }) => ({
        id: id + '/' + part,
        points: contour.map(({ x, y }): [number, number] => [root.x + x * c - y * s, root.y + x * s + y * c]),
        ...(clipTo ? { clipTo: id + '/' + clipTo } : {}),
        role: part === 'profile' ? 'base' : 'band'
      }))
    }
  })
}
