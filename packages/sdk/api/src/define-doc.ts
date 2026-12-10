import {
  SdkError,
  figureDocSchema,
  rasterChainDocSchema,
  shapeDocSchema,
  typeDocSchema,
  audioScoreDocSchema,
  cameraDocSchema,
  characterDocSchema,
  motionDocSchema,
  playDocSchema,
  stageDocSchema,
  timelineDocSchema
} from '@framegantry/schema'
import type {
  AudioScoreDoc,
  CameraDoc,
  CharacterDoc,
  ErrorCode,
  FigureDoc,
  MotionDoc,
  PlayDoc,
  RasterChainDoc,
  ShapeDoc,
  StageDoc,
  TimelineDoc,
  TypeDoc
} from '@framegantry/schema'
import type { z } from 'zod'

/**
 * 装配文档的九个 `define*Doc`（§4.3 C6；P4 批三补齐后五个）。
 *
 * 形态与 defineProject 同构：只做结构校验（必填、类型、枚举），语义闭包交给 checkDoc。
 * 错误码固定为 E_<KIND>_DOC_SHAPE，消息以 JSON 指针开头——作者据此知道改哪个字段。
 *
 * 「只做结构」的边界要写清：`define*Doc` 通过**不代表文档能用**（轮廓可能没闭合、
 * 绑定可能悬空），那由 `checkDoc` 判。两者分开是为了让「字段写错」与「文档内部不一致」
 * 各自有独立、可判的错误码。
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

// ── P4 批三（D4）的五个：Stage / CameraPlan / Motion / AudioScore / Play ──────────────
// 另三份（Character / Timeline / 以及 stage 之外的资产文档）与上面四个同属「资产文档族」，
// 本批一并给出定义入口——九个 define*Doc 的清单在 §5.8 出口条件里是 9 条。

export function defineCharacterDoc(input: unknown): CharacterDoc {
  return parse<CharacterDoc>(characterDocSchema, input, 'E_CHARACTER_DOC_SHAPE')
}

export function defineTimelineDoc(input: unknown): TimelineDoc {
  return parse<TimelineDoc>(timelineDocSchema, input, 'E_TIMELINE_DOC_SHAPE')
}

export function defineStageDoc(input: unknown): StageDoc {
  return parse<StageDoc>(stageDocSchema, input, 'E_STAGE_DOC_SHAPE')
}

/** CameraDoc 的对外名是 `defineCameraPlanDoc`：文档的 kind 就是 `camera-plan`。 */
export function defineCameraPlanDoc(input: unknown): CameraDoc {
  return parse<CameraDoc>(cameraDocSchema, input, 'E_CAMERA_PLAN_DOC_SHAPE')
}

export function defineMotionDoc(input: unknown): MotionDoc {
  return parse<MotionDoc>(motionDocSchema, input, 'E_MOTION_DOC_SHAPE')
}

export function defineAudioScoreDoc(input: unknown): AudioScoreDoc {
  return parse<AudioScoreDoc>(audioScoreDocSchema, input, 'E_AUDIO_SCORE_DOC_SHAPE')
}

export function definePlayDoc(input: unknown): PlayDoc {
  return parse<PlayDoc>(playDocSchema, input, 'E_PLAY_DOC_SHAPE')
}
