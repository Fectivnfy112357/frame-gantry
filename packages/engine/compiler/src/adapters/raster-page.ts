/**
 * 页面侧栅格 API（vendor/raster.min.js 的入口）。
 *
 * 只做两件事：把 @framegantry/raster/browser 的函数摊成一张表；把面板定序接上来。
 * 不实现任何像素算法——那会让「页面上的栅格」和「Node 侧的栅格」变成两份实现。
 */
import {
  imageBytes,
  bytesOf,
  isRasterImage,
  channelOffset,
  compositeMaterials,
  compositeTiled,
  createImage,
  crop,
  crtCurvature,
  dither,
  fieldFlow,
  fieldValue,
  grain,
  gridCells,
  halftone,
  inspectMaterials,
  parseHex,
  RasterError,
  renderIllustration,
  type RasterImage,
  pixelAt,
  pixelate,
  quantize,
  sampleGrid,
  scanlines,
  setPixel,
  threshold,
  upscaleNearest
} from '@framegantry/raster/browser'
import { resolvePanel } from './raster.ts'
import type { RasterPageApi } from './raster.ts'
import { nativeLayer, spatialPasses, type SpatialLayerEffect } from './layer-effects.ts'
import { effectPixels } from './layer-effect-pixels.ts'

const operators: Omit<RasterPageApi, 'crop'> = {
  version: 1,
  panel: resolvePanel,
  grid: gridCells,
  sample: sampleGrid,
  quantize,
  threshold,
  compositeMaterials,
  compositeTiled,
  fieldValue,
  fieldFlow,
  pixelate,
  dither,
  halftone,
  inspectMaterials,
  channelOffset,
  scanlines,
  crtCurvature,
  isImage: isRasterImage,
  bytes: imageBytes,
  grain,
  create: createImage,
  setPixel,
  pixelAt,
  upscale: upscaleNearest,
  parseColor: parseHex
}

export function bindRasterPage(owner: string) {
  let active = true
  // Weak ownership: neither the layer planner nor the mount retains source
  // pixels. Each crop issues its own buffer, with no intermediate texture.
  let images = new WeakMap<RasterImage, number>()
  let sequence = 0
  function check() {
    if (!active)
      throw Object.assign(new Error(owner + '/raster: readable layer owner has been disposed'), {
        code: 'E_DOMAIN_LAYER_EFFECT'
      })
  }
  function issue(image: RasterImage) {
    if (!images.has(image)) images.set(image, ++sequence)
    return image
  }
  function issuing<Args extends unknown[]>(fn: (...args: Args) => RasterImage) {
    return (...args: Args): RasterImage => {
      check()
      return issue(fn(...args))
    }
  }
  function issuingImage<Args extends unknown[], Result extends { image: RasterImage }>(fn: (...args: Args) => Result) {
    return (...args: Args): Result => {
      check()
      const result = fn(...args)
      issue(result.image)
      return result
    }
  }
  function outputOf(image: RasterImage, operation: string) {
    check()
    if (!isRasterImage(image))
      throw new RasterError('E_RASTER_NOT_IMAGE', 'object is not an engine-issued raster image')
    const serial = images.get(image)
    if (serial === undefined)
      throw Object.assign(
        new Error(owner + '/raster/' + operation + ': source has no readable output owned by this mount'),
        {
          code: 'E_DOMAIN_LAYER_EFFECT'
        }
      )
    return nativeLayer(owner, 'raster/' + serial, 'raster', image.width, image.height, 'srgb', 'straight')
  }
  function applyEffects(image: RasterImage, effects: readonly SpatialLayerEffect[], emissive?: RasterImage) {
    const output = outputOf(image, 'effects')
    if (emissive !== undefined) {
      outputOf(emissive, 'emissive')
      if (emissive.width !== image.width || emissive.height !== image.height)
        throw Object.assign(new Error(output.id + ': emissive source must use the same pixel coordinates'), {
          code: 'E_DOMAIN_LAYER_EFFECT'
        })
    }
    // The issued image defines the native raster surface, including transparent
    // headroom for halos. Results never escape its allocated pixel extent.
    const source = bytesOf(image)
    const result = effectPixels(
      output,
      source,
      effects,
      (size) => size.width <= image.width && size.height <= image.height,
      output.bounds,
      emissive === undefined ? undefined : bytesOf(emissive)
    )
    const { x, y, width, height } = result.bounds
    if (!width || !height) return { x, y, image: null }
    if (result.rgba === source) return { x, y, image }
    const filtered = createImage(width, height)
    bytesOf(filtered).set(result.rgba)
    return { x, y, image: issue(filtered) }
  }
  const api: RasterPageApi = {
    ...operators,
    create: issuing(createImage),
    compositeMaterials: issuing(compositeMaterials),
    compositeTiled: issuingImage(compositeTiled),
    inspectMaterials: issuingImage(inspectMaterials),
    quantize: issuing(quantize),
    threshold: issuing(threshold),
    pixelate: issuingImage(pixelate),
    dither: issuing(dither),
    halftone: issuingImage(halftone),
    channelOffset: issuing(channelOffset),
    scanlines: issuing(scanlines),
    crtCurvature: issuing(crtCurvature),
    grain: issuing(grain),
    upscale: issuing(upscaleNearest),
    crop(image, rect) {
      const output = outputOf(image, 'crop')
      if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isSafeInteger) || rect.w <= 0 || rect.h <= 0)
        throw new RasterError('E_RASTER_RECT', 'crop needs a nonempty integer pixel rectangle inside the image')
      const requested = { x: rect.x, y: rect.y, width: rect.w, height: rect.h }
      const { outputBounds } = spatialPasses(
        output,
        [{ kind: 'crop', rect: [rect.x, rect.y, rect.w, rect.h] }],
        () => false
      )
      if (
        outputBounds.x !== requested.x ||
        outputBounds.y !== requested.y ||
        outputBounds.width !== requested.width ||
        outputBounds.height !== requested.height
      )
        throw new RasterError('E_RASTER_RECT', 'crop needs a nonempty integer pixel rectangle inside the image')
      return issue(crop(image, { x: outputBounds.x, y: outputBounds.y, w: outputBounds.width, h: outputBounds.height }))
    }
  }
  return {
    api: Object.freeze(api),
    applyEffects,
    renderIllustration: issuing(renderIllustration),
    owns(image: unknown) {
      return active && isRasterImage(image) && images.has(image)
    },
    dispose() {
      active = false
      images = new WeakMap()
    }
  }
}

// Vendor consumers such as the Pixi upload only read signed buffers with this
// API. Components receive their own separate owner-bound table from the host.
export const api = bindRasterPage('raster-page').api
