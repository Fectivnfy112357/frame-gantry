/**
 * PlayDoc（D4 / D6）：游戏侧的可玩文档（规则 + 生成 + 预算）。
 *
 * 三条规则在文档形态上就成立（设计 §6.3）：
 *  1 一切运动过烘焙 → 本文件没有「每帧积分」字段，只有规则与初始状态；
 *  2 粒子预算进文档 → `budget.particles` 必填，超预算在编译期报 `E_GAME_BUDGET`（D6 的判据）；
 *  3 锚点必须显式 → `spawn.anchor` 必填，缺省不给（否则每种精灵都要靠猜）。
 */
import { z } from 'zod'
import { schemaVersionSchema, variantsSchema } from './common.ts'
import type { DocVariantSet } from './common.ts'

export type PlayAnchor = 'feet' | 'center' | 'head'

export interface PlayDoc {
  kind: 'play'
  id: string
  schemaVersion: string
  /** 变体集：**必填**（允许 `{}`）；与 zod 的 `variantsSchema` 同一条铁律，缺字段编译期就不过 */
  variants: Record<string, DocVariantSet>
  durationFrames: number
  fps: number
  rules: { gravity: number; speed: number; jump?: number }
  spawn: { anchor: PlayAnchor; count: number; at: [number, number, number] }
  budget: { particles: number; entities: number }
}

const vec3Schema = z.tuple([z.number(), z.number(), z.number()])

export const playDocSchema = z.strictObject({
  kind: z.literal('play'),
  id: z.string().min(1),
  schemaVersion: schemaVersionSchema,
  // 铁律 3（设计稿 §2.8.2）：资产文档**必带** variants —— 允许空对象 {}，但不许省字段。
  // 省字段会让「这份文档没有变体」与「作者忘了写」不可区分，V 集合也就无从取数。
  variants: variantsSchema,
  durationFrames: z.number().int().positive(),
  fps: z.number().positive(),
  rules: z.strictObject({
    gravity: z.number(),
    speed: z.number().positive(),
    jump: z.number().positive().optional()
  }),
  spawn: z.strictObject({
    anchor: z.enum(['feet', 'center', 'head']),
    count: z.number().int().positive(),
    at: vec3Schema
  }),
  budget: z.strictObject({
    particles: z.number().int().min(0),
    entities: z.number().int().positive()
  })
})
