import { SdkError, figureDocSchema, rasterChainDocSchema, shapeDocSchema, typeDocSchema } from '@framegantry/schema'
import type { ErrorCode, FigureDoc, RasterChainDoc, ShapeDoc, TypeDoc } from '@framegantry/schema'
import type { z } from 'zod'

/**
 * 装配文档的四个 `define*Doc`（§4.3 C6；P5 补齐其余五个）。
 *
 * 形态与 defineProject 同构：只做结构校验（必填、类型、枚举），语义闭包交给 checkDoc。
 * 错误码固定为 E_<KIND>_DOC_SHAPE，消息以 JSON 指针开头——作者据此知道改哪个字段。
 */

function pointer(path: ReadonlyArray<string | number>): string {
  return path.length === 0 ? '/' : '/' + path.join('/')
}

function parse<T>(schema: z.ZodTypeAny, input: unknown, code: ErrorCode): T {
  const r = schema.safeParse(input)
  if (!r.success) {
    const first = r.error.issues[0]
    throw new SdkError(
      code,
      pointer((first?.path ?? []) as Array<string | number>) + ': ' + (first?.message ?? 'unknown')
    )
  }
  return r.data as T
}

export function defineShapeDoc(input: unknown): ShapeDoc {
  return parse<ShapeDoc>(shapeDocSchema, input, 'E_SHAPE_DOC_SHAPE')
}

export function defineFigureDoc(input: unknown): FigureDoc {
  return parse<FigureDoc>(figureDocSchema, input, 'E_FIGURE_DOC_SHAPE')
}

export function defineTypeDoc(input: unknown): TypeDoc {
  return parse<TypeDoc>(typeDocSchema, input, 'E_TYPE_DOC_SHAPE')
}

export function defineRasterChainDoc(input: unknown): RasterChainDoc {
  return parse<RasterChainDoc>(rasterChainDocSchema, input, 'E_RASTER_CHAIN_DOC_SHAPE')
}
