/**
 * MotionDoc（D4）：单目标关键帧包，是 authoring `motionSolve` 的输入形态。
 *
 * 与 TimelineDoc 的分工（不合并的理由）：TimelineDoc 是**资产侧**（轨道 + 槽位绑定 + 片段），
 * 一份时间线要能绑到不同实例；MotionDoc 是**值侧**（目标名 → 关键帧曲线），
 * 由组件在 mount 期直接喂给 `motionSolve`。两者的轨道语义不同：一个是 `bind`（槽名），
 * 一个是 `target`（本实例内的属性名）。
 */
import { z } from 'zod'
import { schemaVersionSchema, variantsSchema } from './common.ts'
import type { DocVariantSet } from './common.ts'

export type MotionInterp = 'linear' | 'step' | 'smooth'

export interface MotionKey {
  /** 帧号（整数，≥ 0） */
  at: number
  /** 归一化值 0..1 */
  value: number
}

export interface MotionTrack {
  target: string
  keys: MotionKey[]
  interp?: MotionInterp
  spring?: { stiffness: number; damping: number; mass?: number }
}

export interface MotionDoc {
  kind: 'motion'
  id: string
  schemaVersion: string
  /** 变体集：**必填**（允许 `{}`）；与 zod 的 `variantsSchema` 同一条铁律，缺字段编译期就不过 */
  variants: Record<string, DocVariantSet>
  fps?: number
  tracks: MotionTrack[]
  beats?: { bpm: number; offsetSeconds: number; snap: 'beat' | 'bar' | 'none' }
}

const keySchema = z.strictObject({ at: z.number().int().min(0), value: z.number().min(0).max(1) })

export const motionDocSchema = z.strictObject({
  kind: z.literal('motion'),
  id: z.string().min(1),
  schemaVersion: schemaVersionSchema,
  // 铁律 3（设计稿 §2.8.2）：资产文档**必带** variants —— 允许空对象 {}，但不许省字段。
  // 省字段会让「这份文档没有变体」与「作者忘了写」不可区分，V 集合也就无从取数。
  variants: variantsSchema,
  fps: z.number().positive().optional(),
  tracks: z
    .array(
      z.strictObject({
        target: z.string().min(1),
        keys: z.array(keySchema).min(1),
        interp: z.enum(['linear', 'step', 'smooth']).optional(),
        spring: z
          .strictObject({
            stiffness: z.number().positive(),
            damping: z.number().min(0),
            mass: z.number().positive().optional()
          })
          .optional()
      })
    )
    .min(1),
  beats: z
    .strictObject({ bpm: z.number().positive(), offsetSeconds: z.number(), snap: z.enum(['beat', 'bar', 'none']) })
    .optional()
})
