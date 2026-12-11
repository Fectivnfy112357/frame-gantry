import { formPath, type PathCmd } from '../../../../packages/engine/authoring/src/geometry/path.ts'
import { hslToRgb, toHex } from '../../../../packages/engine/authoring/src/shading/color.ts'
import { parseHex } from '../../../../packages/engine/raster/src/color.ts'
import { paintPixels, type ContourAdjustment, type Layer, type MaterialDetail, type MaterialPose, type Surface } from './paint.ts'
import { buildOutline, type ConstructedShape } from './shapes.ts'

type Shape = 'oval' | 'lock' | 'bangs' | 'cap' | 'skirt' | 'apron' | 'tail' | 'tuft' | 'bow'
type Color = 'blue' | 'cyan' | 'ink' | 'linen' | 'skin' | 'rose' | 'iris' | 'lash' | 'pleat' | 'pearl'
  | 'ear' | 'coral' | 'cuff' | 'turquoise'
type Horizontal = 'left' | 'center' | 'right'
type Vertical = 'top' | 'upper' | 'middle' | 'lower' | 'bottom'
export type WidthProfile = readonly [number, number, number] | readonly [number, number, number, number, number]

export interface Part {
  id: string
  parent?: string
  clipTo?: string
  joinsOutlineWith?: string
  shape: Shape | ConstructedShape
  resolvedPath?: PathCmd[]
  resolvedCutout?: PathCmd[]
  widthProfile?: WidthProfile
  materialCoordinates?: Layer['materialCoordinates']
  tintField?: Layer['tintField']
  toneEdge?: Layer['toneEdge']
  toneAlong?: Layer['toneAlong']
  materialSampling?: Layer['materialSampling']
  contactShadow?: { from: string; width: number; strength: number }
  folds?: Layer['folds']
  color: Color
  size: [number, number]
  at?: [Horizontal, Vertical]
  offset?: [number, number]
  mirror?: boolean
  rotation?: number
  outline?: boolean
  outlineStrength?: number
  feather?: number
  opacity?: Layer['opacity']
  edgeSampling?: Layer['edgeSampling']
  coveragePhase?: Layer['coveragePhase']
  tint?: [number, number, number]
  contrast?: number | { shadow: number; highlight: number }
  shadeHue?: { shadow?: number; highlight?: number }
  surface?: Surface
  materialDetails?: MaterialDetail[]
  materialPose?: MaterialPose
  coverageSamples?: Layer['coverageSamples']
  contour?: ContourAdjustment
  shine?: { at: number; slope: number; width: number; strength: number }
  lighting?: LightingPreset | NonNullable<Layer['finish']>
}

export type ColorAdjustment = Partial<Record<Color, [number, number, number]>>
type LightingPreset = 'satin' | 'skin' | 'folds' | 'enamel' | 'lacquer'

const outlines: Record<Shape, string> = {
  oval: 'M .5 0 C .78 0 1 .22 1 .5 C 1 .78 .78 1 .5 1 C .22 1 0 .78 0 .5 C 0 .22 .22 0 .5 0 Z',
  lock: 'M .64 0 C 1 .1 .86 .37 .69 .54 C .52 .69 .8 .89 .37 1 C .39 .91 .16 .98 .03 .81 C .32 .83 .02 .69 .04 .58 C .32 .57 .16 .37 .34 .19 Q .48 .05 .64 0 Z',
  bangs: 'M 0 .57 C 0 .11 .25 0 .49 0 C .81 0 1 .26 1 .64 Q 1 .92 .70 1 L .65 .80 L .55 .47 Q .50 .95 .32 .88 L .22 .55 Q .18 .91 0 .93 Z',
  cap: 'M 0 1 Q .03 .44 .23 .19 L .3 .2 L .34 .07 L .42 .14 L .49 0 L .59 .05 L .65 .15 L .73 .10 L .79 .23 Q .94 .43 1 1 Q .76 .38 .52 .39 Q .22 .35 0 1 Z',
  skirt: 'M .37 0 L .64 0 Q .7 .33 1 .80 Q .96 .96 .51 1 Q .16 .99 0 .83 Q .29 .39 .37 0 Z',
  apron: 'M .18 0 L .82 0 Q 1 .45 .96 .75 Q .79 .95 .50 1 Q .18 .95 .04 .75 Q 0 .45 .18 0 Z',
  tail: 'M 0 .92 C .29 .86 .19 .27 1 0 Q 1 .41 .64 .73 Q .39 .94 0 1 Z',
  tuft: 'M .8 1 C .93 .38 .68 .03 .46 .16 Q .21 .16 0 .55 Q .16 .08 .44 0 C .84 -.05 1 .37 .91 .96 Z',
  bow: 'M .50 .41 L 0 0 L .10 1 L .5 .61 L .9 1 L 1 0 Z'
}

const tones: Record<Color, [number, number, number]> = {
  blue: [229, 0.32, 0.43],
  cyan: [205, 0.38, 0.55],
  turquoise: [184, 0.59, 0.69],
  ink: [238, 0.23, 0.29],
  linen: [326, 0.09, 0.90],
  skin: [11, 0.65, 0.88],
  rose: [3, 0.69, 0.75],
  iris: [215, 0.37, 0.48],
  lash: [316, 0.13, 0.24],
  pleat: [26, 0.17, 0.34],
  pearl: [35, 0.28, 0.95],
  ear: [237, .21, .41],
  coral: [6, .67, .70],
  cuff: [25, .47, .79]
}

const finishes: Record<LightingPreset, NonNullable<Layer['finish']>> = {
  lacquer: { across: .04, curve: .23, hueDrift: 3, rim: -.06 },
  satin: {
    across: .20, curve: .07, hueDrift: 15, rim: -.18,
    spots: [
      { x: .32, y: .43, rx: .26, ry: .20, light: .19, hue: -18 },
      { x: .67, y: .77, rx: .32, ry: .24, light: .28, hue: -24 }
    ]
  },
  skin: {
    across: -.06, curve: .23, hueDrift: 6, rim: -.07,
    spots: [
      { x: .22, y: .64, rx: .24, ry: .24, light: -.24, hue: -18 },
      { x: .78, y: .63, rx: .23, ry: .21, light: -.19, hue: -16 }
    ]
  },
  folds: {
    across: .10, curve: .16, hueDrift: 10, rim: -.22,
    spots: [
      { x: .27, y: .70, rx: .12, ry: .65, light: -.31, hue: 14 },
      { x: .70, y: .68, rx: .14, ry: .46, light: -.19, hue: 11 }
    ]
  },
  enamel: {
    across: .10, curve: .24, hueDrift: 16, rim: -.27,
    spots: [
      { x: .28, y: .26, rx: .24, ry: .21, light: .29, hue: -12 },
      { x: .56, y: .76, rx: .45, ry: .30, light: .40, hue: -15 }
    ]
  }
}

export function materialLight(preset: LightingPreset, falloff: number): NonNullable<Layer['finish']> {
  if (!Number.isFinite(falloff) || falloff < -1 || falloff > 1) {
    throw new Error('Material light falloff must be finite and within [-1, 1]')
  }
  return { ...finishes[preset], falloff }
}

const xAnchor = { left: 0.21, center: 0.5, right: 0.79 }
const yAnchor = { top: 0.1, upper: 0.3, middle: 0.5, lower: 0.7, bottom: 0.9 }

const gridGain = [.475, 1.048, .983, 1, 1, 1, 1, 1, 1, .988, 1.043, .692]
const gridBias = [5.75, 2.70, .35, 0, 0, 0, 0, 0, 0, .12, 2.08, 2.18]

export function gridResponse(x: number, y: number, pitch: number) {
  const gx = Math.floor(x % pitch * gridGain.length / pitch)
  const gy = Math.floor(y % pitch * gridGain.length / pitch)
  return { gain: gridGain[gx] * gridGain[gy], bias: gridBias[gx] * gridGain[gy] + gridBias[gy] }
}

export function resolvePartBoxes(cells: number, parts: Part[], rows = cells) {
  const canvas = { x: 0, y: 0, w: cells, h: rows }
  const boxes = new Map<string, typeof canvas>()
  for (const part of parts) {
    const parent = part.parent ? boxes.get(part.parent) : canvas
    if (!parent) throw new Error('Unknown parent: ' + part.parent)
    const [horizontal, vertical] = part.at ?? ['center', 'middle']
    const [dx, dy] = part.offset ?? [0, 0]
    const w = parent.w * part.size[0]
    const h = parent.h * part.size[1]
    const x = parent.x + parent.w * (xAnchor[horizontal] + dx) - w / 2
    const y = parent.y + parent.h * (yAnchor[vertical] + dy) - h / 2
    boxes.set(part.id, { x, y, w, h })
  }
  return boxes
}

export function widthScale(profile: WidthProfile, t: number): number {
  const position = t * (profile.length - 1)
  const index = Math.min(profile.length - 2, Math.floor(position))
  const from = profile[index]
  const to = profile[index + 1]
  const linear = position - index
  const blend = linear * linear * (3 - 2 * linear)
  return from + (to - from) * blend
}

function pathFor(shape: Part['shape'], left: number, top: number, w: number, h: number, mirror: boolean,
  rotation = 0, profile?: WidthProfile): PathCmd[] {
  const tokens = (typeof shape === 'string' ? outlines[shape] : buildOutline(shape).flat().join(' ')).split(' ')
  const path: PathCmd[] = []
  const theta = rotation * Math.PI / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  const place = (x: number, y: number): [number, number] => {
    if (!rotation) return [left + (mirror ? 1 - x : x) * w, top + y * h]
    const dx = ((mirror ? 1 - x : x) - .5) * w
    const dy = (y - .5) * h
    return [left + w / 2 + dx * cos - dy * sin, top + h / 2 + dx * sin + dy * cos]
  }
  while (tokens.length) {
    const command = tokens.shift()
    const pairs = command === 'C' ? 3 : command === 'Q' ? 2 : command === 'Z' ? 0 : 1
    const values = Array.from({ length: pairs }, () => {
      const x = Number(tokens.shift())
      const y = Number(tokens.shift())
      return profile ? [x, y] : place(x, y)
    }).flat()
    path.push([command, ...values] as PathCmd)
  }
  if (!profile) return path
  const { points } = formPath({ cmds: path, closed: true, tolerance: .002 })
  const deformed: PathCmd[] = []
  for (const [index, point] of points.entries()) {
    const next = points[(index + 1) % points.length]
    const steps = Math.max(1, Math.ceil(Math.abs(next.y - point.y) * 24))
    for (let step = 0; step < steps; step++) {
      const t = step / steps
      const x = point.x + (next.x - point.x) * t
      const y = point.y + (next.y - point.y) * t
      const scale = widthScale(profile, Math.min(1, Math.max(0, y)))
      deformed.push([deformed.length === 0 ? 'M' : 'L', ...place(.5 + (x - .5) * scale, y)])
    }
  }
  return [...deformed, ['Z']]
}

export function drawPixelScene({ cells, rows = cells, pitch, parts, colorAdjustment, background = '#0b0f14', grid = true,
  edgeSampling, coveragePhase, continuousColor, colorLighting }: {
  cells: number
  rows?: number
  pitch: number
  parts: Part[]
  colorAdjustment?: ColorAdjustment
  background?: string
  grid?: boolean
  edgeSampling?: 'hard' | 'area'
  continuousColor?: boolean
  colorLighting?: Parameters<typeof paintPixels>[0]['colorLighting']
  coveragePhase?: 'grid' | 'center'
}, trace?: Parameters<typeof paintPixels>[1]) {
  const bg = parseHex(background)
  const boxes = resolvePartBoxes(cells, parts, rows)
  const paths = new Map<string, PathCmd[]>()
  const cutouts = new Map<string, PathCmd[][]>()
  const contours = new Map<string, ContourAdjustment>()
  const clipChains = new Map<string, NonNullable<Layer['ancestorClips']>>()
  const layers: Layer[] = parts.map((part) => {
    const { x, y, w, h } = boxes.get(part.id)
    const [hue, saturation, light] = tones[part.color]
    const [hueShift, saturationShift, lightShift] = colorAdjustment?.[part.color] ?? [0, 0, 0]
    const [localHue, localSaturation, localLight] = part.tint ?? [0, 0, 0]
    const contrast = part.contrast ?? (part.color === 'skin' || part.color === 'linen' ? 0.58 : 1)
    const { shadow, highlight } = typeof contrast === 'number' ? { shadow: contrast, highlight: contrast } : contrast
    if (![shadow, highlight].every((value) => Number.isFinite(value) && value >= 0 && value <= 2)) {
      throw new Error('Material contrast must be finite and within [0, 2]: ' + part.id)
    }
    const { shadow: shadowHue = 8, highlight: highlightHue = -12 } = part.shadeHue ?? {}
    if (![shadowHue, highlightHue].every((value) => Number.isFinite(value) && Math.abs(value) <= 180)) {
      throw new Error('Shade hue shifts must be finite and within [-180, 180]: ' + part.id)
    }
    const shade = (delta: number, shift: number) =>
      toHex(hslToRgb(hue + hueShift + localHue + shift,
        Math.max(0, Math.min(1, saturation + saturationShift + localSaturation)),
        Math.max(0, Math.min(1, light + lightShift + localLight + delta * (delta < 0 ? shadow : highlight)))))
    const path = part.resolvedPath ?? pathFor(part.shape, x, y, w, h, part.mirror ?? false, part.rotation, part.widthProfile)
    const clip = part.clipTo ? paths.get(part.clipTo) : undefined
    if (part.clipTo && !clip) throw new Error('Unknown clipping shape: ' + part.clipTo)
    const parentChain = part.clipTo ? clipChains.get(part.clipTo) : undefined
    if (clip && part.clipTo) {
      clipChains.set(part.id, [{ path: clip, contour: contours.get(part.clipTo) }, ...(parentChain ?? [])])
    }
    paths.set(part.id, path)
    const knockouts = part.clipTo ? [...(cutouts.get(part.clipTo) ?? [])] : []
    if (part.resolvedCutout) knockouts.push(part.resolvedCutout)
    if (knockouts.length) cutouts.set(part.id, knockouts)
    if (part.contour) contours.set(part.id, part.contour)
    return {
      path,
      ...(knockouts.length ? { knockouts } : {}),
      ...(part.materialCoordinates ? { materialCoordinates: part.materialCoordinates } : {}),
      ...(part.tintField ? { tintField: part.tintField } : {}),
      ...(part.toneEdge ? { toneEdge: part.toneEdge } : {}),
      ...(part.toneAlong ? { toneAlong: part.toneAlong } : {}),
      ...(part.materialSampling ? { materialSampling: part.materialSampling } : {}),
      ...(part.folds ? { folds: part.folds } : {}),
      ...(clip ? { clip } : {}),
      ...(parentChain?.length ? { ancestorClips: parentChain } : {}),
      ...(part.contour ? { contour: part.contour } : {}),
      ...(part.clipTo && contours.has(part.clipTo) ? { clipContour: contours.get(part.clipTo) } : {}),
      color: [shade(-0.18, shadowHue), shade(0, 0), shade(0.22, highlightHue)],
      samples: 80,
      ...(part.outline === false ? {} : { outline: shade(-0.24, 4) }),
      ...(part.outlineStrength !== undefined ? { outlineStrength: part.outlineStrength } : {}),
      ...(part.feather ? { feather: part.feather } : {}),
      ...(part.opacity !== undefined ? { opacity: part.opacity } : {}),
      ...(part.edgeSampling !== undefined ? { edgeSampling: part.edgeSampling } : {}),
      ...(part.coveragePhase !== undefined ? { coveragePhase: part.coveragePhase } : {}),
      ...(part.surface ? { surface: part.surface } : {}),
      ...(part.materialDetails ? { materialDetails: part.materialDetails } : {}),
      ...(part.materialPose ? { materialPose: part.materialPose } : {}),
      ...(part.coverageSamples ? { coverageSamples: part.coverageSamples } : {}),
      ...(part.lighting ? { finish: typeof part.lighting === 'string' ? finishes[part.lighting] : part.lighting } : {}),
      ...(part.shine ? { shine: part.shine } : {})
    }
  })
  const layerById = new Map(parts.map((part, index) => [part.id, layers[index]]))
  for (const [index, part] of parts.entries()) {
    const shadow = part.contactShadow
    if (shadow) {
      const sourceIndex = parts.findIndex(({ id }) => id === shadow.from)
      const source = layers[sourceIndex]
      if (sourceIndex <= index || !source || source.clip || (source.knockouts?.length ?? 0) > 1 ||
        (source.opacity ?? 1) !== 1 || source.feather) {
        throw new Error('Contact shadow requires a later opaque, unclipped layer with at most one opening: ' + shadow.from)
      }
      layers[index].contactShadow = { path: source.path, contour: source.contour, opening: source.knockouts?.[0],
        width: shadow.width, strength: shadow.strength }
    }
    if (!part.joinsOutlineWith) continue
    const child = layerById.get(part.id)!
    const parent = layerById.get(part.joinsOutlineWith)
    if (!parent) throw new Error('Unknown outline join: ' + part.joinsOutlineWith)
    child.outlineJoins = [...(child.outlineJoins ?? []), { path: parent.path, contour: parent.contour }]
    parent.outlineJoins = [...(parent.outlineJoins ?? []), { path: child.path, contour: child.contour }]
  }
  const logical = paintPixels({ width: cells, height: rows, background, layers, edgeSampling, coveragePhase,
    continuousColor, colorLighting }, trace)
  if (pitch === 1) return logical
  const width = cells * pitch
  const height = rows * pitch
  const pixels = new Uint8ClampedArray(width * height * 4)
  // 网格线跨两侧像素。使用一套共享滤波响应，保持每格内部颜色和边缘过渡。
  const response = Array.from({ length: pitch * pitch }, (_, i) =>
    gridResponse(i % pitch, Math.floor(i / pitch), pitch))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (Math.floor(y / pitch) * cells + Math.floor(x / pitch)) * 4
      const dst = (y * width + x) * 4
      const foreground = logical.pixels[src] !== bg.r || logical.pixels[src + 1] !== bg.g || logical.pixels[src + 2] !== bg.b
      const { gain, bias } = response[(y % pitch) * pitch + x % pitch]
      for (let c = 0; c < 3; c++) {
        const color = logical.pixels[src + c]
        pixels[dst + c] = grid && foreground ? color * gain + bias : color
      }
      pixels[dst + 3] = 255
    }
  }
  return { width, height, pixels }
}
