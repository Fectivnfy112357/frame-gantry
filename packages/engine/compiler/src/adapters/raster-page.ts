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

const api: RasterPageApi = {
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
  crop,
  parseColor: parseHex
}

// 宿主用 window.__renderSdkRaster.api 取表；安装失败时宿主拿到 null 并在 mount 期显式失败
export { api }
// 由挂载求解器调用。使用本页签发的缓冲，避免多个 bundle 各自持有图像。
export { renderIllustration } from '@framegantry/raster/browser'
