import { SdkError } from '../internal/errors.ts'
import type { ErrorCode } from '../internal/errors.ts'
import {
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
} from './schemas.ts'
import type {
  AudioScoreDoc,
  CameraDoc,
  CharacterDoc,
  FigureDoc,
  MotionDoc,
  PlayDoc,
  RasterChainDoc,
  ShapeDoc,
  StageDoc,
  TimelineDoc,
  TypeDoc
} from './types.ts'
import type { z } from 'zod'

/**
 * 作者文档的结构解析入口。schema 持有类型、Zod parser 与错误指针格式；语义闭包交给 checkDoc。
 * define*Doc 通过不代表文档语义自洽。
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
