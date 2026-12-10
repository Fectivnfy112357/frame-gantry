/**
 * raster.* 的装配：RasterChainDoc → 一张图。
 *
 * 三条装配规则（设计文档 §3.1.2）在这一个文件里全部可执行：
 * ① 顺序固定 —— threshold/quantize 必须先于 dither，dither 先于 channel/crt/grain，逆序报 E_RASTER_OP_ORDER；
 * ② 作用域显式 —— 每次应用必须给 rect，没有「自己的面板」；
 * ③ 单帧一次算完 —— 不保存跨帧中间行（本版只有 ordered 抖动，天然满足）。
 */
import type { RasterChainDoc, RasterOpDoc } from '../../schema/src/authoring-docs.ts'
import { uniqueColors, type RasterImage, type Rect, RasterError } from './image.ts'
import { quantize } from './quantize.ts'
import { dither } from './dither.ts'
import { threshold } from './threshold.ts'

type RasterOp = RasterOpDoc
export type { RasterChainDoc, RasterOp }

const RANK: Record<RasterOp['op'], number> = {
  threshold: 10,
  quantize: 20,
  dither: 30,
  halftone: 30,
  'channel-offset': 40,
  crt: 40,
  grain: 40
}

export interface ChainValidation {
  ok: boolean
  errors: Array<{ code: string; detail: string }>
}

export function checkChainOrder(ops: readonly RasterOp[]): ChainValidation {
  const errors: ChainValidation['errors'] = []
  let last = 0
  let lastOp = '(none)'
  ops.forEach((op, i) => {
    const rank = RANK[op.op]
    if (rank === undefined) {
      errors.push({ code: 'E_RASTER_OP_UNKNOWN', detail: 'ops[' + i + ']: unknown op "' + String((op as { op: string }).op) + '"' })
      return
    }
    if (rank < last) {
      errors.push({
        code: 'E_RASTER_OP_ORDER',
        detail: 'ops[' + i + ']: "' + op.op + '" must not come after "' + lastOp + '" (fixed order: threshold → quantize → dither → channel/crt/grain)'
      })
    }
    last = rank
    lastOp = op.op
  })
  return { ok: errors.length === 0, errors }
}

export interface ApplyResult {
  image: RasterImage
  observations: {
    ops: string[]
    uniqueColors: number
    /** 本次应用实际作用的 rect */
    rect: Rect
    warnings: string[]
  }
}

/**
 * @param resolvePalette 调色板 id → 色值数组。缺席时遇到 quantize 必须报错，不得静默跳过。
 */
export function rasterApply(
  chain: RasterChainDoc,
  image: RasterImage,
  rect: Rect,
  resolvePalette: (id: string) => readonly string[] | undefined
): ApplyResult {
  if (!rect || rect.w <= 0 || rect.h <= 0) {
    throw new RasterError('E_RASTER_RECT', 'rasterApply requires an explicit rect (no implicit panel)')
  }
  const order = checkChainOrder(chain.ops)
  if (!order.ok) {
    const first = order.errors[0] as { code: string; detail: string }
    throw new RasterError(first.code, first.detail)
  }
  const warnings: string[] = []
  let current = image
  let palette: readonly string[] | undefined = chain.palette ? resolvePalette(chain.palette) : undefined
  if (chain.palette && !palette) {
    throw new RasterError('E_RASTER_PALETTE', 'chain palettes "' + chain.palette + '" is not registered')
  }
  for (const op of chain.ops) {
    switch (op.op) {
      case 'threshold':
        current = threshold(current, op.levels, rect)
        break
      case 'quantize': {
        const pal = resolvePalette(op.palette)
        if (!pal) throw new RasterError('E_RASTER_PALETTE', 'quantize references unknown palette "' + op.palette + '"')
        palette = pal
        current = quantize(current, pal, op.metric ?? 'rgb', rect)
        break
      }
      case 'dither': {
        if (!palette) throw new RasterError('E_RASTER_OP_ORDER', 'dither needs a palette; put a quantize op before it')
        if (op.mode === 'diffusion') {
          throw new RasterError('E_RASTER_NOT_IMPLEMENTED', 'dither mode "diffusion" is not implemented in this build')
        }
        current = dither(current, palette, { matrix: op.matrix, strength: op.strength, mode: op.mode }, rect)
        break
      }
      case 'halftone':
      case 'channel-offset':
      case 'crt':
      case 'grain':
        warnings.push('op "' + op.op + '" accepted by schema but not implemented in this build (skipped, reported)')
        break
    }
  }
  return {
    image: current,
    observations: { ops: chain.ops.map((o) => o.op), uniqueColors: uniqueColors(current, rect).count, rect, warnings }
  }
}
