/**
 * 页面侧栅格 API（vendor/raster.min.js 的入口）。
 *
 * 只做两件事：把 @framegantry/raster/browser 的函数摊成一张表；把面板定序接上来。
 * 不实现任何像素算法——那会让「页面上的栅格」和「Node 侧的栅格」变成两份实现。
 */
import {
  imageBytes,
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
import { planLayerEffects, type ReadableOutput } from './layer-effects.ts'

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

// A CPU raster has one pixel per local unit. Component placement happens
// later, at its actual texture/sprite, not when a buffer is cropped.
const imageToOutput = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
const noSources = new Set<never>()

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
      check()
      if (!isRasterImage(image))
        throw new RasterError('E_RASTER_NOT_IMAGE', 'object is not an engine-issued raster image')
      const serial = images.get(image)
      if (serial === undefined)
        throw Object.assign(new Error(owner + '/raster/crop: source has no readable output owned by this mount'), {
          code: 'E_DOMAIN_LAYER_EFFECT'
        })
      const { width, height } = image
      const output: ReadableOutput = {
        id: owner + '/raster/' + serial,
        owner,
        kind: 'raster',
        size: { width, height, pixelRatio: 1 },
        localToOutput: imageToOutput,
        colorSpace: 'srgb',
        alpha: 'straight',
        bounds: { x: 0, y: 0, width, height }
      }
      if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isSafeInteger) || rect.w <= 0 || rect.h <= 0)
        throw new RasterError('E_RASTER_RECT', 'crop needs a nonempty integer pixel rectangle inside the image')
      const requested = { x: rect.x, y: rect.y, width: rect.w, height: rect.h }
      const { outputBounds } = planLayerEffects(
        output,
        [{ kind: 'crop', order: 0, clip: requested }],
        noSources,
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
// 由挂载求解器调用。使用本页签发的缓冲，避免多个 bundle 各自持有图像。
export { renderIllustration } from '@framegantry/raster/browser'
