import { z } from 'zod'
import { timelineSchema } from './timeline.ts'
import type { TimelineNode } from './timeline.ts'
import type { ThemeOverrides } from './theme.ts'

export type RenderMode = 'standard' | 'no-3d'

/** 阈值全量表（§2.6 的 13 项 + 实现期常量）。缺省值由 gates/thresholds-policy 单点给出。 */
export interface Thresholds {
  maxStillFramesDefault: number
  blackLumaThreshold: number
  blackFrameAllowed: number
  cutToleranceFrames: number
  colorMaxDelta: number | null
  colorSpace: 'srgb'
  colorMetric: 'maxChannelDelta'
  maxOutOfPalette: number
  lufs: number | null
  truePeakDbtp: number | null
  lufsTolerance: number
  audioSilenceMinSec: number
  cutThreshold: number
  dissolveMaxFrames: number
  readinessTimeoutMs: number
  stallGapMs: number
  totalTimeoutMs: number | null
  pixelBudget: number
  diskSafetyFactor: number
}

export interface AudioTrack {
  id: string
  src: string
  startSeconds: number
  durationSeconds: number
  /** 可选：声明侧采样率/声道，供 G21 与解码复测比对 */
  sampleRate?: number
  channels?: number
  gain?: number
  silentSegments?: Array<{ startSeconds: number; endSeconds: number }>
}

export interface RoundingLogEntry {
  field: string
  seconds: number
  frame: number
  residualFrames: number
}

export interface Project {
  id: string
  fps: number
  width: number
  height: number
  durationFrames: number
  seed: number
  renderMode?: RenderMode
  theme: { base: string; overrides?: ThemeOverrides; variants?: Record<string, string> }
  timeline: TimelineNode[]
  audio?: AudioTrack[]
  thresholds?: Partial<Thresholds>
  encode?: Partial<EncodeSpecInput>
}

/** normalize 之后的形态：时间全部落成整数帧，阈值补全。 */
export interface NormalizedProject extends Omit<Project, 'timeline' | 'thresholds' | 'renderMode'> {
  renderMode: RenderMode
  timeline: TimelineNode[]
  thresholds: Thresholds
}

export interface EncodeSpecInput {
  codec: 'h264' | 'hevc'
  pix_fmt: 'yuv420p' | 'yuv422p' | 'yuv444p'
  colorPrimaries: 'bt709' | 'bt2020'
  colorTransfer: 'bt709' | 'smpte2084'
  colorMatrix: 'bt709' | 'bt2020nc'
  streamLayout: 'video+audio' | 'video'
}

export const audioTrackSchema = z.strictObject({
  id: z.string().min(1),
  src: z.string().min(1),
  startSeconds: z.number().nonnegative(),
  durationSeconds: z.number().positive(),
  gain: z.number().optional(),
  sampleRate: z.number().int().positive().optional(),
  channels: z.number().int().positive().optional(),
  silentSegments: z.array(z.strictObject({ startSeconds: z.number(), endSeconds: z.number() })).optional()
})

/** 浅校验 schema（defineProject / G1 共用）。未知字段一律拒绝（strict）。 */
export const projectSchema = z.strictObject({
  id: z.string().min(1),
  fps: z.number(),
  width: z.number(),
  height: z.number(),
  durationFrames: z.number(),
  seed: z.number().int(),
  renderMode: z.enum(['standard', 'no-3d']).optional(),
  theme: z.strictObject({
    base: z.string().min(1),
    overrides: z
      .record(
        z.string(),
        z.union([
          z.string(),
          z.strictObject({ value: z.string(), reason: z.string().trim().min(1) })
        ])
      )
      .optional(),
    variants: z.record(z.string(), z.string()).optional()
  }),
  timeline: timelineSchema.optional(),
  audio: z.array(audioTrackSchema).optional(),
  thresholds: z.record(z.string(), z.any()).optional(),
  encode: z.record(z.string(), z.any()).optional()
})
