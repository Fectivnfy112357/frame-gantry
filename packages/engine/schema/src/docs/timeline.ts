/**
 * TimelineDoc（D4；设计 §2.8.2 / §5.8）：轨道 / 关键帧 / 绑定。
 *
 * **asset 与 instance 分离**（Unity Timeline 同形态）：本文件只有「轨道 + 绑定名 + 关键帧」，
 * 没有实例树——实例树在 RenderPlan 里，轨道靠 `bind` 指向槽名（`manifest.slots[]`）。
 *
 * 一槽一绑：同一份文档里一个 `bind` 只能被一条轨道占用（checkDoc 的 E_DOC_SLOT_REBOUND）。
 */
import { z } from 'zod'
import { schemaVersionSchema, variantsSchema } from './common.ts'
import type { DocVariantSet } from './common.ts'

export type TimelineTrackKind = 'value' | 'state' | 'audio'

export interface TimelineKey {
  /** 帧号（整数，≥ 0） */
  t: number
  /** 归一化值 0..1（state 轨解释成档号，audio 轨解释成增益） */
  value: number
}

export interface TimelineClip {
  /** 播放区间（帧，左闭右开） */
  from: number
  to: number
  keys: TimelineKey[]
  /** 缓动名交给 det.ease 判定（闭集；未知名字在求解期具名报错） */
  ease?: string
}

export interface TimelineTrack {
  id: string
  kind: TimelineTrackKind
  /** 绑定的槽名；一条轨道绑一个槽，一槽只被一条轨道绑 */
  bind: string
  clips: TimelineClip[]
}

export interface TimelineDoc {
  kind: 'timeline'
  id: string
  schemaVersion: string
  /** 变体集：**必填**（允许 `{}`）；与 zod 的 `variantsSchema` 同一条铁律，缺字段编译期就不过 */
  variants: Record<string, DocVariantSet>
  durationFrames: number
  beats?: { bpm: number; offsetSeconds: number; snap: 'beat' | 'bar' | 'none' }
  tracks: TimelineTrack[]
}

const keySchema = z.strictObject({ t: z.number().int().min(0), value: z.number().min(0).max(1) })

const clipSchema = z.strictObject({
  from: z.number().int().min(0),
  to: z.number().int().min(0),
  keys: z.array(keySchema).min(1),
  ease: z.string().min(1).optional()
})

const trackSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(['value', 'state', 'audio']),
  bind: z.string().min(1),
  clips: z.array(clipSchema).min(1)
})

export const timelineDocSchema = z.strictObject({
  kind: z.literal('timeline'),
  id: z.string().min(1),
  schemaVersion: schemaVersionSchema,
  // 铁律 3（设计稿 §2.8.2）：资产文档**必带** variants —— 允许空对象 {}，但不许省字段。
  // 省字段会让「这份文档没有变体」与「作者忘了写」不可区分，V 集合也就无从取数。
  variants: variantsSchema,
  durationFrames: z.number().int().positive(),
  beats: z
    .strictObject({
      bpm: z.number().positive(),
      offsetSeconds: z.number(),
      snap: z.enum(['beat', 'bar', 'none'])
    })
    .optional(),
  tracks: z.array(trackSchema).min(1)
})
