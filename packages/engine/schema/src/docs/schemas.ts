/**
 * 四个文档骨架的 zod 形态（结构校验；语义判据在 check.ts）。
 *
 * 为什么结构用 zod、语义用手写：结构错误来自「字段写错」，zod 的 issue 自带指针；
 * 语义错误来自「文档内部不一致」（轮廓没闭合、部件悬空），它需要跨字段读，zod 表达不了。
 */
import { z } from 'zod'
import { characterDocSchema } from './character.ts'
import { timelineDocSchema } from './timeline.ts'
import { cameraDocSchema } from './camera.ts'
import { stageDocSchema } from './stage.ts'
import { motionDocSchema } from './motion.ts'
import { audioScoreDocSchema } from './audio.ts'
import { playDocSchema } from './play.ts'

/**
 * 资产文档族（D4）的 zod 形态在各自模块里声明，这里只做两件事：汇总给 `docs/index.ts`，
 * 以及进 `authoringDocSchema` 的闭集。**不复制**字段定义——复制就必然与各文档模块漂移。
 */
export {
  characterDocSchema,
  timelineDocSchema,
  cameraDocSchema,
  stageDocSchema,
  motionDocSchema,
  audioScoreDocSchema,
  playDocSchema
}

const pointSchema = z.strictObject({ x: z.number(), y: z.number() })

const layerSchema = z.strictObject({
  order: z.number().int().nonnegative(),
  parts: z.array(z.string().min(1)).min(1)
})

const rectSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive()
})

const levelCountSchema = z.number().int().min(2).max(16)

export const shapeDocSchema = z.strictObject({
  kind: z.literal('shape'),
  id: z.string().min(1),
  levels: levelCountSchema.optional(),
  tolerance: z.number().positive().max(0.5).optional(),
  parts: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        contour: z.array(pointSchema).min(3),
        tone: z.array(z.number().min(0).max(1)).optional(),
        arcLength: z.number().positive().optional()
      })
    )
    .min(1),
  layers: z.array(layerSchema).min(1)
})

export const figureDocSchema = z.strictObject({
  kind: z.literal('figure'),
  id: z.string().min(1),
  shapes: z.array(z.string().min(1)),
  parts: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        shape: z.string().min(1),
        layer: z.number().int().nonnegative(),
        transform: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]).optional()
      })
    )
    .min(1),
  layers: z.array(layerSchema).min(1)
})

export const typeDocSchema = z.strictObject({
  kind: z.literal('type'),
  id: z.string().min(1),
  text: z.string(),
  font: z.strictObject({ family: z.string().min(1), weight: z.number().int().min(1).max(1000) }),
  size: z.number().positive(),
  tracking: z.number().optional(),
  levels: levelCountSchema.optional(),
  ramp: z.array(z.number().min(0).max(1)).optional()
})

export const rasterOpSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('threshold'), levels: levelCountSchema }),
  z.strictObject({
    op: z.literal('quantize'),
    palette: z.string().min(1),
    metric: z.enum(['rgb', 'weighted']).optional()
  }),
  z.strictObject({
    op: z.literal('dither'),
    matrix: z.union([z.literal(2), z.literal(4), z.literal(8)]),
    strength: z.number().min(0).max(1)
  }),
  z.strictObject({ op: z.literal('halftone'), pitch: z.number().positive(), angle: z.number().optional() }),
  z.strictObject({ op: z.literal('channel-offset'), dx: z.number().int(), dy: z.number().int() }),
  z.strictObject({ op: z.literal('crt'), lineWidth: z.number().positive(), contrast: z.number().min(0).max(1) }),
  z.strictObject({ op: z.literal('grain'), amount: z.number().min(0).max(1) })
])

export const rasterChainDocSchema = z.strictObject({
  kind: z.literal('raster-chain'),
  id: z.string().min(1),
  palette: z.string().min(1).optional(),
  rect: rectSchema.optional(),
  ops: z.array(rasterOpSchema).min(1)
})

export const authoringDocSchema = z.discriminatedUnion('kind', [
  shapeDocSchema,
  figureDocSchema,
  typeDocSchema,
  rasterChainDocSchema,
  characterDocSchema,
  timelineDocSchema,
  cameraDocSchema,
  stageDocSchema,
  motionDocSchema,
  audioScoreDocSchema,
  playDocSchema
])
