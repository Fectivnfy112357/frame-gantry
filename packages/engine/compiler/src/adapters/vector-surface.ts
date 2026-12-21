import { buildVectorLayer, type ResolveToken, type VectorLayerSpec } from './vector-layer.ts'
import {
  createCanvasMaskScope,
  nativeLayer,
  prepareVectorEffects,
  spatialPasses,
  type ReadableOutput,
  type SpatialLayerEffect
} from './layer-effects.ts'
import { effectPixels } from './layer-effect-pixels.ts'
import { drawVectorAtoms, renderVectorAtoms, type Rect, type VectorAtom } from './vector-atom.ts'

type LayerInput = Readonly<{
  width: number
  height: number
  atoms: readonly VectorAtom[]
  clip?: Rect
  mask?: readonly VectorAtom[]
  effects?: readonly SpatialLayerEffect[]
  emissive?: readonly VectorAtom[]
  at?: (frame: number) => LayerInput
}>
export type VectorClock = { fps: number; frames: number }
export function prepareVector(spec: VectorLayerSpec, resolve: ResolveToken, clock?: VectorClock): LayerInput {
  if (!clock || !timedVector(spec)) return buildVectorLayer(spec, resolve)
  const snapshot = structuredClone(spec)
  const timing = { ...clock, holdSeconds: spec.holdSeconds ?? 0 }
  const at = (frame: number) => buildVectorLayer(snapshot, resolve, { clock: timing, frame })
  return { ...at(0), at }
}

export function timedVector(spec: VectorLayerSpec) {
  return [...spec.atoms, ...(spec.mask ?? []), ...(spec.emissive ?? [])].some(
    (atom) => atom.kind === 'marker' || atom.kind === 'particles'
  )
}

function checkDimensions(input: LayerInput) {
  const { width, height } = input
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0) || width * height > 4194304)
    throw new Error('E_VECTOR_SURFACE_SIZE: invalid local surface size')
}

function outputOf(owner: string, id: string, input: LayerInput): ReadableOutput {
  // Downstream Three/Pixi applies the object transform after its local texture.
  return nativeLayer(owner, id, 'vector', input.width, input.height, 'srgb', 'straight')
}

function newSurface(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.width = canvas.height = 0
    throw new Error('E_VECTOR_SURFACE_CONTEXT: 2D raster unavailable')
  }
  return ctx
}

/** Only fresh pixels from this engine-painted vector layer enter the spatial chain. */
export function nativeVectorPainter(input: LayerInput, owner: string, maxSize?: number) {
  const { width, height } = input
  const output = outputOf(owner, 'vector color', input)
  const fits = (size: ReadableOutput['size']) =>
    size.width <= width &&
    size.height <= height &&
    (maxSize === undefined || (size.width <= maxSize && size.height <= maxSize))
  if (input.effects === undefined || (Array.isArray(input.effects) && input.effects.length === 0)) return undefined
  const chain = structuredClone(input.effects)
  const plan = spatialPasses(output, chain, fits, output.bounds, input.emissive !== undefined)
  if (!plan.passes.length) return undefined
  checkDimensions(input)
  const glow = plan.passes.some(({ effect }) => effect.kind === 'glow')
  const target = newSurface(width, height)
  let mask: CanvasRenderingContext2D | undefined
  let emissive: CanvasRenderingContext2D | undefined
  const masking = createCanvasMaskScope(output.owner)
  let closed = false
  const release = (ctx: CanvasRenderingContext2D | undefined) => {
    if (!ctx) return
    masking.release(ctx.canvas)
    ctx.canvas.width = ctx.canvas.height = 0
  }
  const dispose = () => {
    if (closed) return
    closed = true
    release(target)
    release(mask)
    release(emissive)
  }
  try {
    if (input.mask) {
      mask = newSurface(width, height)
      masking.register(target.canvas, output)
      masking.register(mask.canvas, outputOf(owner, 'vector mask', input))
    }
    if (glow) {
      emissive = newSurface(width, height)
      if (mask) masking.register(emissive.canvas, outputOf(owner, 'vector emissive', input))
    }
  } catch (error) {
    dispose()
    throw error
  }

  const paint = (ctx: CanvasRenderingContext2D, atoms: readonly VectorAtom[], clip?: Rect) => {
    ctx.clearRect(0, 0, width, height)
    ctx.save()
    try {
      if (clip) {
        ctx.beginPath()
        ctx.rect(...clip)
        ctx.clip()
      }
      drawVectorAtoms(ctx, atoms)
    } finally {
      ctx.restore()
    }
  }
  return {
    canvas: target.canvas,
    draw(layer: LayerInput) {
      if (closed || width !== layer.width || height !== layer.height)
        throw new Error(output.id + ': retired or resized readable view')
      const clip = prepareVectorEffects(output, layer.clip, Boolean(layer.mask))
      if (clip === null) {
        target.clearRect(0, 0, width, height)
        return
      }
      paint(target, layer.atoms, clip)
      if (mask && layer.mask) {
        paint(mask, layer.mask)
        masking.apply(target, mask.canvas)
      }
      if (emissive) {
        paint(emissive, layer.emissive!, clip)
        if (mask) masking.apply(emissive, mask.canvas)
      }
      const result = effectPixels(
        output,
        target.getImageData(0, 0, width, height).data,
        chain,
        fits,
        output.bounds,
        emissive?.getImageData(0, 0, width, height).data
      )
      target.clearRect(0, 0, width, height)
      const { x, y, width: w, height: h } = result.bounds
      if (!w || !h) return
      target.putImageData(new ImageData(new Uint8ClampedArray(result.rgba), w, h), x, y)
      // An existing vector clip remains a layer constraint even with an
      // added effect, not a source-only alpha cut that may leak outward.
      if (clip) {
        target.save()
        try {
          target.beginPath()
          target.rect(0, 0, width, height)
          target.rect(...clip)
          target.globalCompositeOperation = 'destination-out'
          target.fillStyle = '#ffffff'
          target.fill('evenodd')
        } finally {
          target.restore()
        }
      }
    },
    dispose
  }
}

async function rasterize(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  atoms: readonly VectorAtom[],
  clip?: Rect,
  assertMounted?: () => void
): Promise<void> {
  const source = renderVectorAtoms(width, height, atoms, clip)
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    assertMounted?.()
    ctx.drawImage(image, 0, 0)
  } finally {
    URL.revokeObjectURL(url)
  }
}

type TextureTarget = Readonly<{ owner: string; maxSize?: number; assertMounted: () => void }>

async function prepareTextureSurface(input: LayerInput, target?: TextureTarget) {
  checkDimensions(input)
  const { width, height } = input
  target?.assertMounted()
  if (target?.maxSize !== undefined && (width > target.maxSize || height > target.maxSize))
    throw new Error('E_VECTOR_SURFACE_SIZE: ' + target.owner + ' cannot allocate ' + width + 'x' + height + ' texture')
  const assertMounted = target?.assertMounted
  const owner = target?.owner ?? 'local vector surface'
  const native = nativeVectorPainter(input, owner, target?.maxSize)
  if (native) {
    let painted = Number.NaN
    const update = (frame: number) => {
      assertMounted?.()
      if (frame === painted) return false
      painted = Number.NaN
      native.draw(input.at?.(frame) ?? input)
      painted = frame
      return true
    }
    try {
      update(0)
    } catch (error) {
      native.dispose()
      throw error
    }
    return { canvas: native.canvas, update: input.at ? update : undefined, dispose: native.dispose }
  }
  const output = outputOf(owner, 'vector color', input)
  const clip = prepareVectorEffects(output, input.clip, Boolean(input.mask))
  const ctx = newSurface(width, height)
  let mask: CanvasRenderingContext2D | undefined
  const effects = input.mask && (input.at || clip !== null) ? createCanvasMaskScope(output.owner) : undefined
  const dispose = () => {
    if (effects && mask) {
      effects.release(ctx.canvas)
      effects.release(mask.canvas)
      mask.canvas.width = mask.canvas.height = 0
    }
    // Renderer handles are disposed before their backing store is released.
    ctx.canvas.width = ctx.canvas.height = 0
  }
  const at = input.at
  let paintedFrame = 0
  let closed = false

  function repaint(layer: LayerInput, frameClip: Rect | null | undefined) {
    // Timed layers have a single synchronous paint path, including mount's
    // initial sample. Decode-vs-draw differences must not change a cold seek.
    ctx.clearRect(0, 0, width, height)
    if (frameClip === null) return
    ctx.save()
    try {
      if (frameClip) {
        ctx.beginPath()
        ctx.rect(...frameClip)
        ctx.clip()
      }
      drawVectorAtoms(ctx, layer.atoms)
    } finally {
      ctx.restore()
    }
    if (effects && mask && layer.mask) {
      mask.clearRect(0, 0, width, height)
      drawVectorAtoms(mask, layer.mask)
      effects.apply(ctx, mask.canvas)
    }
  }

  try {
    if (effects) {
      mask = newSurface(width, height)
      effects.register(ctx.canvas, output)
      effects.register(mask.canvas, outputOf(owner, 'vector mask', input))
    }
    if (at) {
      assertMounted?.()
      repaint(input, clip)
    } else if (clip !== null) {
      await rasterize(ctx, width, height, input.atoms, clip, assertMounted)
      if (mask && effects && input.mask) {
        await rasterize(mask, width, height, input.mask, undefined, assertMounted)
        effects.apply(ctx, mask.canvas)
      }
    }
  } catch (error) {
    dispose()
    throw error
  }
  return {
    canvas: ctx.canvas,
    update: at
      ? (frame: number) => {
          if (closed) throw new Error('E_VECTOR_SURFACE_CONTEXT: disposed visual layer')
          assertMounted?.()
          if (paintedFrame === frame) return false
          const layer = at(frame)
          if (layer.width !== width || layer.height !== height || Boolean(layer.mask) !== Boolean(mask))
            throw new Error('E_VECTOR_SURFACE_SIZE: authoring cannot change the mounted surface or coverage layout')
          const frameClip = prepareVectorEffects(output, layer.clip, Boolean(layer.mask))
          // If drawing throws after clearing a backing store, no frame has a
          // usable result until it is rebuilt, including the last good frame.
          paintedFrame = Number.NaN
          repaint(layer, frameClip)
          paintedFrame = frame
          return true
        }
      : undefined,
    dispose() {
      if (closed) return
      closed = true
      dispose()
    }
  }
}

/** 局部透明图层经原子 SVG 光栅化后由 Pixi 合成。 */
export async function pixiVectorLayer(
  pixi: { Texture: { from: (canvas: HTMLCanvasElement) => any }; Sprite: new (texture: any) => any },
  input: LayerInput,
  target?: TextureTarget
) {
  const source = await prepareTextureSurface(input, target)
  let texture: any
  let object: any
  try {
    target?.assertMounted()
    texture = pixi.Texture.from(source.canvas)
    object = new pixi.Sprite(texture)
  } catch (error) {
    try {
      texture?.destroy(true)
    } finally {
      source.dispose()
    }
    throw error
  }
  let disposed = false
  return {
    object,
    update: source.update
      ? (frame: number) => {
          if (source.update!(frame)) texture.baseTexture.update()
        }
      : undefined,
    dispose() {
      if (disposed) return
      disposed = true
      try {
        object.destroy()
      } finally {
        try {
          texture.destroy(true)
        } finally {
          source.dispose()
        }
      }
    }
  }
}

/** 每设计单位对应一个纹理像素，原点是平面中心。 */
export async function threeVectorLayer(
  three: {
    CanvasTexture: new (canvas: HTMLCanvasElement) => any
    PlaneGeometry: new (w: number, h: number) => any
    MeshBasicMaterial: new (options: Record<string, unknown>) => any
    Mesh: new (g: any, m: any) => any
    SRGBColorSpace: string
    NearestFilter: unknown
  },
  input: LayerInput,
  target?: TextureTarget
) {
  const source = await prepareTextureSurface(input, target)
  let texture: any
  let geometry: any
  let material: any
  let object: any
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    try {
      material?.dispose()
    } finally {
      try {
        geometry?.dispose()
      } finally {
        try {
          texture?.dispose()
        } finally {
          source.dispose()
        }
      }
    }
  }
  try {
    target?.assertMounted()
    texture = new three.CanvasTexture(source.canvas)
    texture.colorSpace = three.SRGBColorSpace
    texture.minFilter = three.NearestFilter
    texture.magFilter = three.NearestFilter
    texture.generateMipmaps = false
    geometry = new three.PlaneGeometry(input.width, input.height)
    material = new three.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false
    })
    object = new three.Mesh(geometry, material)
  } catch (error) {
    dispose()
    throw error
  }
  return {
    object,
    update: source.update
      ? (frame: number) => {
          if (source.update!(frame)) texture.needsUpdate = true
        }
      : undefined,
    dispose
  }
}
