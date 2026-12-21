type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
type PixelSize = Readonly<{ width: number; height: number; pixelRatio: number }>
export type ReadableOutput = Readonly<{
  id: string
  kind: 'vector' | 'raster' | 'pixi' | 'three-target' | 'dom'
  size: PixelSize
  localToOutput: readonly number[]
  colorSpace: 'linear-bt709' | 'srgb'
  alpha: 'straight' | 'premultiplied'
  bounds: Rect
  owner: string
  depth?: 'none' | 'sampler2d'
  velocity?: 'none' | 'sampler2d'
}>

type Source = 'mask' | 'emissive' | 'trajectory'
export type LayerEffect =
  | Readonly<{ kind: 'crop'; order: number; clip: Rect }>
  | Readonly<{ kind: 'mask'; order: number }>
  | Readonly<{
      kind: 'blur' | 'glow' | 'shadow' | 'trail'
      order: number
      footprintPx: number
      source?: Source
      needsDepth?: boolean
      needsVelocity?: boolean
      gain?: number
    }>

type Pass = Readonly<{
  effect: LayerEffect
  inputBounds: Rect
  outputBounds: Rect
  readFootprintPx: number
  textureSize: PixelSize | null
  sourceClip?: Rect
}>

function refuse(id: string, detail: string): never {
  throw Object.assign(new Error(id + ': ' + detail), { code: 'E_DOMAIN_LAYER_EFFECT' })
}

const finite = Number.isFinite
function validRect(rect: Rect) {
  return (
    rect &&
    [rect.x, rect.y, rect.width, rect.height, rect.x + rect.width, rect.y + rect.height].every(finite) &&
    rect.width >= 0 &&
    rect.height >= 0
  )
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y)
  }
}
function expand(a: Rect, margin: number): Rect {
  if (!a.width || !a.height) return a
  return { x: a.x - margin, y: a.y - margin, width: a.width + margin * 2, height: a.height + margin * 2 }
}

export function planLayerEffects(
  input: ReadableOutput,
  effects: readonly LayerEffect[],
  sources: ReadonlySet<Source>,
  fits: (size: PixelSize) => boolean,
  nativeExtent?: Rect
) {
  const { id, size, localToOutput } = input
  if (
    !id ||
    !input.owner ||
    !size ||
    ![size.width, size.height, size.pixelRatio].every((n) => finite(n) && n > 0) ||
    !Number.isSafeInteger(size.width) ||
    !Number.isSafeInteger(size.height) ||
    !validRect(input.bounds) ||
    localToOutput?.length !== 16 ||
    !localToOutput.every(finite) ||
    !['vector', 'raster', 'pixi', 'three-target', 'dom'].includes(input.kind) ||
    !['linear-bt709', 'srgb'].includes(input.colorSpace) ||
    !['straight', 'premultiplied'].includes(input.alpha)
  )
    refuse(id, 'invalid readable output descriptor')
  const declared = new Set<number>()
  for (const effect of effects) {
    if (!Number.isSafeInteger(effect.order) || effect.order < 0 || declared.has(effect.order))
      refuse(id, 'missing or duplicate order ' + effect.order + ' for ' + effect.kind)
    declared.add(effect.order)
  }
  let bounds = { ...input.bounds }
  // Once authored, a crop persists: filtering a cropped source cannot leak past its output region.
  let clip: Rect | undefined
  const passes: Pass[] = []
  for (const effect of [...effects].sort((a, b) => a.order - b.order)) {
    const inputBounds = bounds
    if (effect.kind === 'crop') {
      if (!validRect(effect.clip)) refuse(id, 'invalid crop rectangle')
      clip = clip ? intersect(clip, effect.clip) : { ...effect.clip }
      bounds = intersect(bounds, clip)
      passes.push({ effect, inputBounds, outputBounds: bounds, textureSize: null, readFootprintPx: 0 })
      continue
    }
    if (effect.kind === 'mask') {
      if (input.kind === 'dom' || !sources.has('mask')) refuse(id, 'mask requires declared readable layer coverage')
      passes.push({ effect, inputBounds, outputBounds: bounds, textureSize: null, readFootprintPx: 0 })
      continue
    }
    if (!['blur', 'glow', 'shadow', 'trail'].includes(effect.kind)) refuse(id, 'unknown effect ' + effect.kind)
    if (input.kind === 'dom') refuse(id, effect.kind + ' requires a readable texture from the declared source')
    if (effect.needsDepth && input.depth !== 'sampler2d') refuse(id, effect.kind + ' requires depth')
    if (effect.needsVelocity && input.velocity !== 'sampler2d') refuse(id, effect.kind + ' requires velocity')
    const needed = effect.kind === 'glow' ? 'emissive' : effect.kind === 'trail' ? 'trajectory' : effect.source
    if ((needed && !sources.has(needed)) || (effect.source !== undefined && effect.source !== needed))
      refuse(id, effect.kind + ' requires source ' + needed)
    const footprint = effect.footprintPx
    if (!finite(footprint) || footprint < 0) refuse(id, 'invalid footprint for ' + effect.kind)
    const expanded = expand(bounds, footprint / size.pixelRatio)
    bounds = clip ? intersect(expanded, clip) : expanded
    if (nativeExtent) bounds = intersect(bounds, nativeExtent)
    if (!validRect(bounds)) refuse(id, 'effective bounds exceed the finite output range')
    let textureSize: PixelSize | null = null
    if (bounds.width && bounds.height) {
      const width = Math.ceil((bounds.x + bounds.width) * size.pixelRatio) - Math.floor(bounds.x * size.pixelRatio)
      const height = Math.ceil((bounds.y + bounds.height) * size.pixelRatio) - Math.floor(bounds.y * size.pixelRatio)
      textureSize = { width, height, pixelRatio: size.pixelRatio }
      if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0) || !fits(textureSize))
        refuse(id, effect.kind + ' footprint ' + footprint + ' does not fit ' + width + 'x' + height)
    }
    passes.push({
      effect,
      inputBounds,
      outputBounds: bounds,
      textureSize,
      readFootprintPx: footprint,
      ...(clip ? { sourceClip: clip } : {})
    })
  }
  return { id, owner: input.owner, outputBounds: bounds, passes }
}

/** undefined keeps the full vector source; null represents an empty visible intersection. */
export function prepareVectorEffects(
  output: ReadableOutput,
  clip: readonly [number, number, number, number] | undefined,
  hasMask: boolean
): readonly [number, number, number, number] | null | undefined {
  const effects: LayerEffect[] = []
  if (clip) {
    const [x, y, width, height] = clip
    effects.push({ kind: 'crop', order: 0, clip: { x, y, width, height } })
  }
  if (hasMask) effects.push({ kind: 'mask', order: 1 })
  const result = planLayerEffects(output, effects, new Set(hasMask ? ['mask'] : []), () => false)
  if (!clip) return undefined
  const { x, y, width, height } = result.outputBounds
  return width && height ? [x, y, width, height] : null
}

/** Only the mount that declares both canvases may combine them. No canvas is sampled implicitly. */
export function createCanvasMaskScope(owner: string) {
  const scopes = new WeakMap<HTMLCanvasElement, ReadableOutput>()
  function register(canvas: HTMLCanvasElement, output: ReadableOutput) {
    planLayerEffects(output, [], new Set(), () => false)
    if (output.owner !== owner) refuse(output.id, 'readable output belongs to another owner')
    if (output.kind !== 'vector' || output.colorSpace !== 'srgb' || output.alpha !== 'straight')
      refuse(output.id, 'local vector canvas requires declared straight alpha and sRGB')
    if (canvas.width !== output.size.width || canvas.height !== output.size.height)
      refuse(output.id, 'canvas does not match the declared pixel dimensions')
    if (scopes.has(canvas)) refuse(output.id, 'canvas already declared')
    scopes.set(
      canvas,
      Object.freeze({
        ...output,
        size: Object.freeze({ ...output.size }),
        localToOutput: Object.freeze([...output.localToOutput]),
        bounds: Object.freeze({ ...output.bounds })
      })
    )
  }
  function apply(target: CanvasRenderingContext2D, mask: HTMLCanvasElement) {
    const output = scopes.get(target.canvas)
    const coverage = scopes.get(mask)
    if (!output || !coverage) refuse(owner, 'missing readable output in this owner')
    if (
      target.canvas === mask ||
      target.canvas.width !== output.size.width ||
      target.canvas.height !== output.size.height ||
      mask.width !== coverage.size.width ||
      mask.height !== coverage.size.height ||
      mask.width !== target.canvas.width ||
      mask.height !== target.canvas.height ||
      output.size.pixelRatio !== coverage.size.pixelRatio ||
      output.localToOutput.some((value, i) => value !== coverage.localToOutput[i])
    )
      refuse(output.id, 'coverage needs a separate canvas in the same declared coordinates')
    // For an alpha-only mask, premultiplied (C*alpha, alpha) scales by the same mask
    // factor. C is unchanged in linear light after unpremultiplication, so the
    // native destination-in can preserve encoded RGB without decoding it or mixing colors.
    target.save()
    try {
      target.resetTransform()
      target.globalAlpha = 1
      target.shadowColor = 'transparent'
      target.filter = 'none'
      target.globalCompositeOperation = 'destination-in'
      target.drawImage(mask, 0, 0)
    } finally {
      target.restore()
    }
  }
  return { register, apply, release: (canvas: HTMLCanvasElement) => scopes.delete(canvas) }
}

/** An author-ordered local color operation; it cannot import a DOM or another mount's image. */
export type SpatialLayerEffect =
  | Readonly<{ kind: 'crop'; rect: readonly [number, number, number, number] }>
  | Readonly<{ kind: 'blur'; footprintPx: number }>
  | Readonly<{ kind: 'glow'; footprintPx: number; gain: number }>

export function spatialPasses(
  output: ReadableOutput,
  chain: readonly SpatialLayerEffect[],
  fits: (size: PixelSize) => boolean,
  nativeExtent?: Rect,
  hasEmissive = false
) {
  if (!Array.isArray(chain)) refuse(output.id, 'expected an ordered local effect list')
  return planLayerEffects(
    output,
    chain
      .map((effect, order): LayerEffect => {
        if (!effect || typeof effect !== 'object') refuse(output.id, 'invalid local effect at ' + order)
        const allowed =
          effect.kind === 'crop'
            ? ['kind', 'rect']
            : effect.kind === 'glow'
              ? ['kind', 'footprintPx', 'gain']
              : ['kind', 'footprintPx']
        if (Object.keys(effect).some((key) => !allowed.includes(key)))
          refuse(output.id, 'unsupported local effect field at ' + order)
        if (effect.kind === 'crop') {
          const rect = effect.rect
          if (
            !Array.isArray(rect) ||
            rect.length !== 4 ||
            !rect.every(Number.isSafeInteger) ||
            rect[2] <= 0 ||
            rect[3] <= 0
          )
            refuse(output.id, 'crop needs a nonempty integer pixel rectangle')
          const [x, y, width, height] = rect
          return { kind: 'crop', order, clip: { x, y, width, height } }
        }
        if (
          (effect.kind !== 'blur' && effect.kind !== 'glow') ||
          !Number.isSafeInteger(effect.footprintPx) ||
          effect.footprintPx < 0
        )
          refuse(output.id, 'local filter needs an explicit nonnegative integer footprint')
        if (effect.kind === 'glow') {
          if (!Number.isFinite(effect.gain) || effect.gain < 0 || !Number.isFinite(Math.fround(effect.gain)))
            refuse(output.id, 'glow needs a finite nonnegative gain representable by its native shader')
          return { kind: 'glow', order, footprintPx: effect.footprintPx, gain: Math.fround(effect.gain) }
        }
        return { kind: 'blur', order, footprintPx: effect.footprintPx }
      })
      .filter(
        (effect) => !((effect.kind === 'blur' && !effect.footprintPx) || (effect.kind === 'glow' && !effect.gain))
      ),
    new Set(hasEmissive ? ['emissive'] : []),
    fits,
    nativeExtent
  )
}

export function translationToOutput(x = 0, y = 0): readonly number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1]
}

export function nativeLayer(
  owner: string,
  id: string,
  kind: ReadableOutput['kind'],
  width: number,
  height: number,
  colorSpace: ReadableOutput['colorSpace'],
  alpha: ReadableOutput['alpha'],
  x = 0,
  y = 0
): ReadableOutput {
  return {
    id: owner + '/' + id,
    owner,
    kind,
    size: { width, height, pixelRatio: 1 },
    localToOutput: translationToOutput(x, y),
    colorSpace,
    alpha,
    bounds: { x: 0, y: 0, width, height }
  }
}

export const blurKernel = Object.freeze([1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16])

export function blurOffsets(radius: number): readonly number[] {
  const inner = Math.floor(radius / 2)
  return [-radius, -inner, 0, inner, radius]
}

export function intersectLayerBounds(a: Rect, b: Rect): Rect {
  return intersect(a, b)
}
