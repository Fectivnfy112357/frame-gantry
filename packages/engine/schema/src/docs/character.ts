/**
 * CharacterDoc（D4；设计 §2.8.2）：Spine JSON 子集的 2D 骨骼文档 + atlas。
 *
 * 本批只做 **2D 骨骼解释**。3D 蒙皮（glTF skins）与 clip 裁剪留 v1.1（用户 2026-12-10 定，
 * 见 design-3d-and-game §15 的未验证登记）——所以这里没有 joints / inverseBindMatrices 这类字段，
 * 也没有「先按 3D 写、以后再裁剪」的空壳字段。
 *
 * 三条铁律（§2.8.2）：纯数据可哈希 / 不进 Project / 必带 schemaVersion + variants。
 */
import { z } from 'zod'
import { schemaVersionSchema, variantsSchema } from './common.ts'
import type { DocVariantSet } from './common.ts'

export type CharacterRigKind = '2d-bone'

export interface CharacterBone {
  id: string
  /** 父骨 id；根骨不写。骨图必须无环（checkDoc 的 E_DOC_CYCLE） */
  parent?: string
  length: number
  /** 静止角（度） */
  rotation?: number
  /** 静止位移（相对父骨末端） */
  x?: number
  y?: number
}

export interface CharacterSlot {
  id: string
  /** 绑定的骨 id（必须存在于 bones） */
  bone: string
  /** 绘制序（唯一） */
  order: number
  /** 静态附件名（animations 里的 slot 轨会覆盖它） */
  attachment?: string
}

export interface CharacterAttachment {
  /** atlas 里的区域名（必须存在于 atlas.regions） */
  region: string
  x?: number
  y?: number
  /** 度 */
  rotation?: number
}

export interface CharacterBoneKey {
  /** 帧号（整数，≥ 0） */
  t: number
  rotation?: number
  x?: number
  y?: number
}

export interface CharacterSlotKey {
  t: number
  attachment: string
}

export interface CharacterAnimation {
  durationFrames: number
  bones?: Record<string, CharacterBoneKey[]>
  slots?: Record<string, CharacterSlotKey[]>
}

export interface CharacterAtlas {
  /** 资产逻辑路径（走 manifest.assets[] 声明；文档里不写绝对路径） */
  image: string
  regions: Array<{ name: string; x: number; y: number; w: number; h: number }>
}

export interface CharacterDoc {
  kind: 'character'
  id: string
  schemaVersion: string
  /** 变体集：**必填**（允许 `{}`）；与 zod 的 `variantsSchema` 同一条铁律，缺字段编译期就不过 */
  variants: Record<string, DocVariantSet>
  rig?: CharacterRigKind
  atlas: CharacterAtlas
  bones: CharacterBone[]
  slots: CharacterSlot[]
  /** 皮肤：槽位 → 附件（Spine 的 skins；选择结果进 fingerprint 的 V 集合） */
  skins?: Record<string, Record<string, string>>
  attachments?: Record<string, CharacterAttachment>
  animations?: Record<string, CharacterAnimation>
  /** Rive 式参数（skin/palette/expression/facing）；只能选，不能改骨骼矩阵 */
  params?: Record<string, string>
}

const regionSchema = z.strictObject({
  name: z.string().min(1),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive()
})

const boneSchema = z.strictObject({
  id: z.string().min(1),
  parent: z.string().min(1).optional(),
  length: z.number().min(0),
  rotation: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional()
})

const slotSchema = z.strictObject({
  id: z.string().min(1),
  bone: z.string().min(1),
  order: z.number().int().min(0),
  attachment: z.string().min(1).optional()
})

const boneKeySchema = z.strictObject({
  t: z.number().int().min(0),
  rotation: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional()
})

const slotKeySchema = z.strictObject({ t: z.number().int().min(0), attachment: z.string().min(1) })

const animationSchema = z.strictObject({
  durationFrames: z.number().int().positive(),
  bones: z.record(z.string().min(1), z.array(boneKeySchema).min(1)).optional(),
  slots: z.record(z.string().min(1), z.array(slotKeySchema).min(1)).optional()
})

export const characterDocSchema = z.strictObject({
  kind: z.literal('character'),
  id: z.string().min(1),
  schemaVersion: schemaVersionSchema,
  // 铁律 3（设计稿 §2.8.2）：资产文档**必带** variants —— 允许空对象 {}，但不许省字段。
  // 省字段会让「这份文档没有变体」与「作者忘了写」不可区分，V 集合也就无从取数。
  variants: variantsSchema,
  rig: z.literal('2d-bone').optional(),
  atlas: z.strictObject({ image: z.string().min(1), regions: z.array(regionSchema).min(1) }),
  bones: z.array(boneSchema).min(1),
  slots: z.array(slotSchema).min(1),
  skins: z.record(z.string().min(1), z.record(z.string().min(1), z.string().min(1))).optional(),
  attachments: z
    .record(
      z.string().min(1),
      z.strictObject({
        region: z.string().min(1),
        x: z.number().optional(),
        y: z.number().optional(),
        rotation: z.number().optional()
      })
    )
    .optional(),
  animations: z.record(z.string().min(1), animationSchema).optional(),
  params: z.record(z.string().min(1), z.string()).optional()
})
