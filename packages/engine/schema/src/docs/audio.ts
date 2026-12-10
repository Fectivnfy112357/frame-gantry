/**
 * AudioScoreDoc（D4）：音频谱（什么时候放什么、增益与淡入淡出）。
 *
 * 它只是**谱面**：采样率、编码、混音与响度归 `postprocess`（L6）。本文件不感知
 * ffmpeg，也不写绝对路径——`asset` 是 `manifest.assets[]` 里声明的逻辑路径。
 */
import { z } from 'zod'
import { schemaVersionSchema, variantsSchema } from './common.ts'
import type { DocVariantSet } from './common.ts'

export interface AudioCue {
  /** 起始帧（整数，≥ 0） */
  at: number
  /** 资产逻辑路径（走 manifest.assets[] 的 audio kind） */
  asset: string
  /** 线性增益 0..1，缺省 1 */
  gain?: number
  /** 淡入帧数，缺省 0 */
  fadeIn?: number
  /** 淡出帧数，缺省 0 */
  fadeOut?: number
}

export interface AudioScoreDoc {
  kind: 'audio-score'
  id: string
  schemaVersion: string
  /** 变体集：**必填**（允许 `{}`）；与 zod 的 `variantsSchema` 同一条铁律，缺字段编译期就不过 */
  variants: Record<string, DocVariantSet>
  /** 允许的总时长（帧）；缺省由调用方给 */
  durationFrames?: number
  cues: AudioCue[]
  /** 母带响度目标（LUFS）；缺省交给 postprocess 的默认口径 */
  loudness?: { target: number; truePeak: number }
}

export const audioScoreDocSchema = z.strictObject({
  kind: z.literal('audio-score'),
  id: z.string().min(1),
  schemaVersion: schemaVersionSchema,
  // 铁律 3（设计稿 §2.8.2）：资产文档**必带** variants —— 允许空对象 {}，但不许省字段。
  // 省字段会让「这份文档没有变体」与「作者忘了写」不可区分，V 集合也就无从取数。
  variants: variantsSchema,
  durationFrames: z.number().int().positive().optional(),
  cues: z
    .array(
      z.strictObject({
        at: z.number().int().min(0),
        asset: z.string().min(1),
        gain: z.number().min(0).max(1).optional(),
        fadeIn: z.number().int().min(0).optional(),
        fadeOut: z.number().int().min(0).optional()
      })
    )
    .min(1),
  loudness: z.strictObject({ target: z.number(), truePeak: z.number().max(0) }).optional()
})
