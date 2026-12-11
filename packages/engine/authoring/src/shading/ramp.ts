/**
 * 色阶与色带：`cel.ramp`（档号阶梯）、`palette.ramp`（语义色 → 有序色带 + 多色标展开 + 按区域分色相）、
 * `palette.lock`（限色闭包）。
 *
 * 三个成员共用一件隐藏决定「档位是离散的、颜色是插值的」：
 *   - 档号是整数（`round(t·(levels−1))`），渲染与判据都按整数档对账；
 *   - 颜色在相邻色标之间线性插值，所以 `samples` 取大时颜色数会超过档数（§3.13「相邻档插值」）。
 * 把这两件事分开，是为了让「档位对得上」与「颜色够不够」成为两条独立的读数。
 *
 * N3 的落点：`bands[].axis = 'region'` 让每个区域**各自**有一条色带，
 * 于是区域间的色相跨度能超过 25°，而不是被一条轴或一条径向色带摊平。
 */
import { fail } from '../errors.ts'
import { at, clamp } from '../types.ts'
import { arr, num, obj, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import { hueSpan, mixRgb, parseHex, rgbToHsl, toHex, type Rgb } from './color.ts'

export const RAMP_ROLES = ['base', 'shadow', 'mid', 'highlight', 'skin', 'hair', 'cloth', 'metal'] as const
export const RAMP_CURVES = ['linear', 'ease-in', 'ease-out', 'monotone'] as const

export interface CelRampInput {
  baseRole: (typeof RAMP_ROLES)[number]
  levels: number
  curve?: (typeof RAMP_CURVES)[number]
}

export interface CelRampResult {
  baseRole: string
  levels: number
  /** 每一档的相对明度 0..1（升序）；颜色由主题在消费端派生，这里只给档号。 */
  steps: number[]
}

function curveAt(curve: string, t: number): number {
  if (curve === 'ease-in') return t * t
  if (curve === 'ease-out') return 1 - (1 - t) * (1 - t)
  if (curve === 'monotone') return t <= 0 ? 0 : t >= 1 ? 1 : 0.5 - Math.cos(Math.PI * t) / 2
  return t
}

export function celRamp(input: CelRampInput): CelRampResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_RAMP_INPUT', '/', 'expected an object')
  if (!(RAMP_ROLES as readonly string[]).includes(input.baseRole)) {
    fail(
      'E_AUTHORING_RAMP_ROLE',
      '/baseRole',
      'unknown role "' + String(input.baseRole) + '"; known: ' + RAMP_ROLES.join(', ')
    )
  }
  const levels = input.levels
  if (!Number.isInteger(levels) || levels < 2 || levels > 16) {
    fail('E_AUTHORING_RAMP_LEVELS', '/levels', 'levels must be an integer within [2,16], got ' + String(levels))
  }
  const curve = input.curve ?? 'linear'
  if (!(RAMP_CURVES as readonly string[]).includes(curve)) {
    fail('E_AUTHORING_RAMP_CURVE', '/curve', 'unknown curve "' + curve + '"; known: ' + RAMP_CURVES.join(', '))
  }
  const steps: number[] = []
  for (let i = 0; i < levels; i++) steps.push(Number(curveAt(curve, i / (levels - 1)).toFixed(6)))
  return { baseRole: input.baseRole, levels, steps }
}

export interface BandStop {
  at: number
  color: string
}

export interface BandSpec {
  axis: 'x' | 'y' | 'r' | 'region'
  stops: BandStop[]
  region?: Array<{ x: number; y: number }>
  samples?: number
}

export interface PaletteRampInput {
  from: string
  to: string
  steps: number
  derivesFrom: string
  space?: 'rgb' | 'hsl'
  samples?: number
  bands?: BandSpec[]
}

export interface PaletteBandResult {
  axis: string
  colors: string[]
  hueSpan: number
  region?: Array<{ x: number; y: number }>
}

export interface PaletteRampResult {
  stops: BandStop[]
  levels: string[]
  hueSpan: number
  bands: PaletteBandResult[]
}

function expand(stops: BandStop[], samples: number): string[] {
  if (stops.length < 2) fail('E_AUTHORING_PALETTE_STOPS', '/stops', 'a band needs at least 2 stops')
  stops.forEach((s, i) => {
    if (!Number.isFinite(s.at) || s.at < 0 || s.at > 1)
      fail('E_AUTHORING_PALETTE_STOPS', '/stops/' + i + '/at', 'at must be within [0,1]')
    parseHex(s.color)
    if (i > 0 && s.at < (at(stops, i - 1).at as number)) {
      fail('E_AUTHORING_PALETTE_STOPS', '/stops/' + i + '/at', 'stops must be ordered by at')
    }
  })
  const colors: string[] = []
  for (let i = 0; i < samples; i++) {
    const t = samples === 1 ? 0 : i / (samples - 1)
    let k = 0
    while (k < stops.length - 2 && t > (at(stops, k + 1).at as number)) k += 1
    const s0 = at(stops, k)
    const s1 = at(stops, k + 1)
    const span = (s1.at as number) - (s0.at as number) || 1
    const local = clamp((t - (s0.at as number)) / span, 0, 1)
    colors.push(toHex(mixRgb(parseHex(s0.color), parseHex(s1.color), local) as Rgb))
  }
  return colors
}

function validateSamples(value: number | undefined, fallback: number, path: string): number {
  const n = value ?? fallback
  if (!Number.isInteger(n) || n < 2 || n > 4096)
    fail('E_AUTHORING_PALETTE_SAMPLES', path, 'samples must be an integer within [2,4096]')
  return n
}

export function paletteRamp(input: PaletteRampInput): PaletteRampResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_PALETTE_INPUT', '/', 'expected an object')
  if (typeof input.derivesFrom !== 'string' || input.derivesFrom.length === 0) {
    fail(
      'E_AUTHORING_PALETTE_DERIVE',
      '/derivesFrom',
      'palette.ramp must declare derivesFrom (token path it derives from)'
    )
  }
  if (!Number.isInteger(input.steps) || input.steps < 2 || input.steps > 64) {
    fail('E_AUTHORING_PALETTE_STEPS', '/steps', 'steps must be an integer within [2,64]')
  }
  const samples = validateSamples(input.samples, input.steps, '/samples')
  const space = input.space ?? 'rgb'
  if (space !== 'rgb' && space !== 'hsl') fail('E_AUTHORING_PALETTE_SPACE', '/space', 'space must be rgb | hsl')
  parseHex(input.from)
  parseHex(input.to)
  const stops: BandStop[] = [
    { at: 0, color: input.from },
    { at: 1, color: input.to }
  ]
  const levels = expand(stops, samples)
  const bands: PaletteBandResult[] = (input.bands ?? []).map((band, i) => {
    if (band.axis !== 'x' && band.axis !== 'y' && band.axis !== 'r' && band.axis !== 'region') {
      fail('E_AUTHORING_PALETTE_AXIS', '/bands/' + i + '/axis', 'axis must be x | y | r | region')
    }
    if (band.axis === 'region' && (!Array.isArray(band.region) || band.region.length < 3)) {
      fail('E_AUTHORING_PALETTE_REGION', '/bands/' + i + '/region', 'axis "region" needs a region polygon')
    }
    const n = validateSamples(band.samples, input.steps, '/bands/' + i + '/samples')
    const colors = expand(band.stops, n)
    return {
      axis: band.axis,
      colors,
      hueSpan: hueSpan(colors.map((c) => hueOfSafe(c))),
      ...(band.region ? { region: band.region } : {})
    }
  })
  return { stops, levels, hueSpan: hueSpan(levels.map((c) => hueOfSafe(c))), bands }
}

function hueOfSafe(hex: string): number {
  return rgbToHsl(parseHex(hex)).h
}

export interface PaletteLockInput {
  palette: string[]
  maxOutOfPalette: number
  colors: string[]
}

export function paletteLock(input: PaletteLockInput): { outOfPalette: number; ok: boolean; nearest: string[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_LOCK_INPUT', '/', 'expected an object')
  if (!Array.isArray(input.palette) || input.palette.length === 0) {
    fail('E_AUTHORING_PALETTE_EMPTY', '/palette', 'palette must contain at least one color')
  }
  if (!Number.isInteger(input.maxOutOfPalette) || input.maxOutOfPalette < 0) {
    fail('E_AUTHORING_PALETTE_LIMIT', '/maxOutOfPalette', 'maxOutOfPalette must be a non-negative integer')
  }
  const palette = input.palette.map((c) => parseHex(c))
  const colors = input.colors.map((c) => parseHex(c))
  const nearest: string[] = []
  let outOfPalette = 0
  colors.forEach((c) => {
    let best = Infinity
    let bestHex = toHex(palette[0] as Rgb)
    palette.forEach((p) => {
      const d = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2])
      if (d < best - 1e-9) {
        best = d
        bestHex = toHex(p)
      }
    })
    if (best > 1e-9) outOfPalette += 1
    nearest.push(bestHex)
  })
  return { outOfPalette, ok: outOfPalette <= input.maxOutOfPalette, nearest }
}

export const CEL_RAMP_SPEC: MemberSpec = spec({
  name: 'cel.ramp',
  dir: 'shading',
  summary: '从 token 角色派生明度/彩度档号阶梯（产出档号不产出具体色）；curve 决定档间分布',
  level: 'L0',
  params: obj({ baseRole: str(RAMP_ROLES), levels: num({ minimum: 2, maximum: 16 }), curve: str(RAMP_CURVES) }, [
    'baseRole',
    'levels'
  ]),
  defaults: { curve: 'linear' },
  errors: ['E_AUTHORING_RAMP_INPUT', 'E_AUTHORING_RAMP_ROLE', 'E_AUTHORING_RAMP_LEVELS', 'E_AUTHORING_RAMP_CURVE'],
  since: '0.1.0'
})

export const PALETTE_RAMP_SPEC: MemberSpec = spec({
  name: 'palette.ramp',
  dir: 'shading',
  summary:
    '语义色 → 有序色带（必须声明 derivesFrom）；samples 插值出多于档数的颜色；bands[].axis=region 按区域分色相（N3）',
  level: 'L0',
  params: obj(
    {
      from: str(),
      to: str(),
      steps: num({ minimum: 2, maximum: 64 }),
      derivesFrom: str(),
      space: str(['rgb', 'hsl']),
      samples: num({ minimum: 2, maximum: 4096 }),
      bands: arr(
        obj(
          {
            axis: str(['x', 'y', 'r', 'region']),
            stops: arr(obj({ at: num({ minimum: 0, maximum: 1 }), color: str() }, ['at', 'color']), { minItems: 2 }),
            region: arr(obj({ x: num(), y: num() }, ['x', 'y'])),
            samples: num({ minimum: 2, maximum: 4096 })
          },
          ['axis', 'stops'],
          {
            branchGroups: [
              {
                id: 'region-polygon',
                relation: 'requires',
                when: { member: 'axis', equals: 'region' },
                members: ['region']
              },
              { id: 'band-samples-fallback', relation: 'derived-default', members: ['samples'], from: 'steps' }
            ]
          }
        )
      )
    },
    ['from', 'to', 'steps', 'derivesFrom'],
    { branchGroups: [{ id: 'samples-from-steps', relation: 'derived-default', members: ['samples'], from: 'steps' }] }
  ),
  defaults: { space: 'rgb', bands: [] },
  errors: [
    'E_AUTHORING_PALETTE_INPUT',
    'E_AUTHORING_PALETTE_DERIVE',
    'E_AUTHORING_PALETTE_STEPS',
    'E_AUTHORING_PALETTE_SAMPLES',
    'E_AUTHORING_PALETTE_SPACE',
    'E_AUTHORING_PALETTE_STOPS',
    'E_AUTHORING_PALETTE_AXIS',
    'E_AUTHORING_PALETTE_REGION',
    'E_AUTHORING_COLOR_HEX'
  ],
  since: '0.1.0'
})

export const PALETTE_LOCK_SPEC: MemberSpec = spec({
  name: 'palette.lock',
  dir: 'shading',
  summary: '限色闭包校验与越界计数：给出每色最近调色板色与越界数，不替作者改色',
  level: 'L0',
  params: obj({ palette: arr(str(), { minItems: 1 }), maxOutOfPalette: num({ minimum: 0 }), colors: arr(str()) }, [
    'palette',
    'maxOutOfPalette',
    'colors'
  ]),
  defaults: {},
  errors: ['E_AUTHORING_LOCK_INPUT', 'E_AUTHORING_PALETTE_EMPTY', 'E_AUTHORING_PALETTE_LIMIT', 'E_AUTHORING_COLOR_HEX'],
  since: '0.1.0'
})
