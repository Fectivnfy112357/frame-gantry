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
  shapeFields,
  setPixel,
  threshold,
  upscaleNearest
} from '@framegantry/raster/browser'
import { resolvePanel } from './raster.ts'
import type { RasterPageApi } from './raster.ts'
import { nativeLayer, spatialPasses, type SpatialLayerEffect } from './layer-effects.ts'
import { effectPixels } from './layer-effect-pixels.ts'
import { renderRasterPasses } from './raster-passes.ts'

export function bindRasterPage(owner: string) {
  let active = true
  // Weak ownership: neither the layer planner nor the mount retains source
  // pixels. Each crop issues its own buffer, with no intermediate texture.
  let images = new WeakMap<RasterImage, { serial: number; sample: number }>()
  let sample = 0
  let sequence = 0
  function check() {
    if (!active)
      throw Object.assign(new Error(owner + '/raster: readable layer owner has been disposed'), {
        code: 'E_DOMAIN_LAYER_EFFECT'
      })
  }
  function issue(image: RasterImage) {
    if (!images.has(image)) images.set(image, { serial: ++sequence, sample })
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
  // 挂载阶段的底图可跨帧读取。其他图在下一次求值前失效，不能借旧滤镜或裁切重新签发。
  function current(entry: { sample: number }) {
    return entry.sample === 0 || entry.sample === sample
  }
  function readable(image: RasterImage, operation: string) {
    check()
    const entry = images.get(image)
    if (!entry) {
      if (!isRasterImage(image))
        throw new RasterError('E_RASTER_NOT_IMAGE', 'object is not an engine-issued raster image')
      throw Object.assign(
        new Error(owner + '/raster/' + operation + ': source has no readable output owned by this mount'),
        {
          code: 'E_DOMAIN_LAYER_EFFECT'
        }
      )
    }
    if (!current(entry)) throw new RasterError('E_RASTER_PASS', 'source belongs to an expired sample')
    return entry.serial
  }
  function consuming<Args extends unknown[], Result>(
    operation: string,
    fn: (image: RasterImage, ...args: Args) => Result
  ) {
    return (image: RasterImage, ...args: Args): Result => {
      readable(image, operation)
      return fn(image, ...args)
    }
  }
  function outputOf(image: RasterImage, operation: string) {
    const serial = readable(image, operation)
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
    version: 1,
    panel: resolvePanel,
    grid: gridCells,
    fieldValue,
    fieldFlow,
    isImage: isRasterImage,
    parseColor: parseHex,
    sample: consuming('sample', sampleGrid),
    bytes: consuming('bytes', imageBytes),
    pixelAt: consuming('pixelAt', pixelAt),
    setPixel: consuming('setPixel', setPixel),
    shapeFields: Object.freeze({
      ...shapeFields,
      paint: issuing(shapeFields.paint),
      palette: issuing(shapeFields.palette)
    }),
    passes: consuming('passes', issuingImage(renderRasterPasses)),
    create: issuing(createImage),
    compositeMaterials: issuing(compositeMaterials),
    compositeTiled: issuingImage(compositeTiled),
    inspectMaterials: issuingImage(inspectMaterials),
    quantize: consuming('quantize', issuing(quantize)),
    threshold: consuming('threshold', issuing(threshold)),
    pixelate: consuming('pixelate', issuingImage(pixelate)),
    dither: consuming('dither', issuing(dither)),
    halftone: consuming('halftone', issuingImage(halftone)),
    channelOffset: consuming('channelOffset', issuing(channelOffset)),
    scanlines: consuming('scanlines', issuing(scanlines)),
    crtCurvature: consuming('crtCurvature', issuing(crtCurvature)),
    grain: consuming('grain', issuing(grain)),
    upscale: consuming('upscale', issuing(upscaleNearest)),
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
    beginSample() {
      check()
      sample++
    },
    applyEffects,
    renderIllustration: issuing(renderIllustration),
    owns(image: unknown) {
      const entry = active && isRasterImage(image) ? images.get(image) : undefined
      return entry !== undefined && current(entry)
    },
    dispose() {
      active = false
      images = new WeakMap()
    }
  }
}

// Components receive their own separate owner-bound table from the host.
export const api = bindRasterPage('raster-page').api
