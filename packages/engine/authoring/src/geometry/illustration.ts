import { illustrationMarks, type IllustrationSampling } from './illustration-sampling.ts'
import { fitParts } from './part-framing.ts'
import { fail } from '../errors.ts'
import { solvePartPattern, type PartInstance } from './part-pattern.ts'
import { partInputFields, solvePartSurface, type SurfacePart } from './part-surface.ts'
import { materialKinds } from './part-coats.ts'

const palette = {
  primary: '#5090cb',
  secondary: '#885fb5',
  positive: '#4aa975',
  warning: '#ee9d4c',
  neutral: '#5d6371',
  highlight: '#ffffff'
}
export interface IllustrationDesign {
  width: number
  height: number
  slots: Readonly<Record<string, unknown>>
  seed?: number
  background?: string
  colors?: Partial<typeof palette>
  quality?: 'standard' | 'adaptive' | 'fine'
  finish?: 'cel' | 'print' | 'comic'
  sampling?: IllustrationSampling
  ripple?: { mask: readonly (readonly [number, number])[]; direction: readonly [number, number]; strength: number }
}

function reject(path: string, message: string): never {
  return fail('E_AUTHORING_ILLUSTRATION', '/' + path, message)
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function paletteOverrides(colors: unknown): IllustrationDesign['colors'] {
  if (!record(colors)) return reject('colors', 'expected palette')
  for (const [k, value] of Object.entries(colors))
    if (!Object.hasOwn(palette, k) || typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
      reject('colors/' + k, 'expected a palette role and #rrggbb')
  return colors
}

function planIllustration(input: IllustrationDesign) {
  if (!record(input)) return reject('', 'expected an illustration design')
  for (const k of Object.keys(input))
    if (
      !['width', 'height', 'slots', 'background', 'seed', 'colors', 'quality', 'finish', 'ripple', 'sampling'].includes(
        k
      )
    )
      reject(k, 'unknown illustration option')
  const {
    width,
    height,
    slots,
    background,
    seed = 0,
    quality = 'adaptive',
    finish = 'cel',
    colors = {},
    ripple,
    sampling
  } = input
  if (!['standard', 'adaptive', 'fine'].includes(quality)) reject('quality', 'expected standard, adaptive or fine')
  if (!['cel', 'print', 'comic'].includes(finish)) reject('finish', 'expected cel, print or comic')
  const max = quality === 'standard' ? 2048 : 4096
  for (const [k, n] of Object.entries({ width, height }))
    if (!Number.isInteger(n) || n < 1 || n > max) reject(k, 'expected pixel count in [1,' + max + ']')
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) reject('seed', 'expected uint32')
  if (background !== undefined && (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)))
    reject('background', 'expected #rrggbb')
  if (!record(slots)) return reject('slots', 'expected part pattern parameters')
  for (const k of Object.keys(slots)) if (!partInputFields.has(k)) reject('slots/' + k, 'unknown part input')
  const initialColors = { ...paletteOverrides(colors) }
  if (ripple !== undefined) {
    const pair = (a: unknown) => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite)
    if (
      !record(ripple) ||
      Object.keys(ripple).some((k) => !['mask', 'direction', 'strength'].includes(k)) ||
      !Array.isArray(ripple.mask) ||
      ripple.mask.length < 3 ||
      !ripple.mask.every(pair) ||
      !pair(ripple.direction) ||
      Math.hypot(...ripple.direction) === 0 ||
      !Number.isFinite(ripple.strength) ||
      ripple.strength < 0 ||
      ripple.strength > 1
    )
      reject('ripple', 'expected a polygon mask, nonzero direction and strength in [0,1]')
  }
  function materialRole(v: unknown, path: string) {
    if (typeof v !== 'string' || !materialKinds.has(v)) return reject('slots/' + path, 'unknown material')
    return v as keyof typeof palette
  }
  const options = { width, height, seed }
  const projected = slots.surfaceGroups !== undefined
  const geometry: (PartInstance | SurfacePart)[] = projected
    ? solvePartSurface(slots, options)
    : solvePartPattern(slots, options)
  const parts = fitParts(geometry, width, height, slots.fitPadding, slots.fitAlignment)
  const light: [number, number] = [Number(slots.lightAngle ?? -115), Number(slots.lightAltitude ?? 40)]
  const layers = parts.flatMap((part) => {
    const surface = 'projection' in part ? part : undefined
    return part.contours.map(({ id, points, role, clipTo, contactShadow }) => {
      const backing = role === 'support'
      const base = role === 'base'
      const fill = surface?.material ?? (backing ? (slots.supportMaterial ?? 'neutral') : (slots.material ?? 'primary'))
      const rim = surface ? surface.rim : backing ? slots.supportRim : undefined
      const shades =
        role === 'band' ? ['highlight' as const] : [materialRole(fill, backing ? 'supportMaterial' : 'material')]
      if (role !== 'band' && rim !== undefined) shades.push(materialRole(rim, 'supportRim'))
      const coats = base
        ? part.coats?.map(({ material, ...rest }) => ({ ...rest, color: materialRole(material, 'coats') }))
        : undefined
      return {
        id,
        contour: points,
        colors: shades,
        opacity: role === 'band' ? 0.37 : 1,
        ...(surface?.clips ? { clips: surface.clips } : {}),
        ...(clipTo ? { clipTo } : {}),
        ...(contactShadow ? { contactShadow } : {}),
        ...(shades.length > 1 ? { gradient: 'radial' as const } : {}),
        ...(base && part.relief ? { relief: part.relief } : {}),
        ...(coats ? { coats } : {}),
        ...(surface ? { projection: surface.projection, projectionLight: light } : {}),
        ...(surface?.materialEllipse ? { materialEllipse: surface.materialEllipse } : {})
      }
    })
  })
  const depthContact = slots.surfaceContact ?? 0
  if (typeof depthContact !== 'number' || !(depthContact >= 0 && depthContact <= 1))
    return reject('slots/surfaceContact', 'expected strength in [0,1]')
  const marks = sampling === undefined ? undefined : illustrationMarks(sampling, width, height)
  return {
    initialColors,
    scene: {
      width,
      height,
      layers,
      quality,
      finish,
      ripple,
      depthContact,
      ...(marks ? { marks } : {}),
      ...(background ? { background } : {})
    }
  }
}

function paintIllustration({ initialColors, scene }: ReturnType<typeof planIllustration>, overrides = {}) {
  const colors = { ...palette, ...initialColors, ...paletteOverrides(overrides) }
  const layers = scene.layers.map(({ colors: roles, coats, ...layer }) => ({
    ...layer,
    colors: roles.map((role) => colors[role]),
    ...(coats ? { coats: coats.map(({ color, ...coat }) => ({ ...coat, color: colors[color] })) } : {})
  }))
  return { ...scene, layers, ...(scene.marks ? { markColor: colors.highlight } : {}) }
}

export function composeIllustration(input: IllustrationDesign) {
  return paintIllustration(planIllustration(input))
}

/** Capture the geometry and all raster options independently of caller-owned input. */
export function prepareIllustrationPaint(input: IllustrationDesign) {
  const {
    initialColors,
    scene: { layers, ...settings }
  } = planIllustration(input)
  // Fitted inverse projections are pure closures over the solver's own data.
  const data = structuredClone({
    ...settings,
    layers: layers.map(({ projection: _projection, ...layer }) => layer)
  })
  const scene = {
    ...data,
    layers: data.layers.map((layer, index) => {
      const projection = layers[index]?.projection
      return projection ? { ...layer, projection } : layer
    })
  }
  return (overrides?: IllustrationDesign['colors']) => paintIllustration({ initialColors, scene }, overrides)
}
