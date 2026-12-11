/**
 * CameraDoc（D4；设计 §2.8.2 / §5.8）：虚拟相机 + 目标 + 阻尼 + 焦距 + 抖动。
 *
 * 它只描述镜头，不描述场景：`target.nodeId` 指向 RenderPlan 里的稳定节点标识
 * （P1 已加的 `PlanComponent.nodeId`），实例树不在本文件里。
 *
 * **抖动的确定性**（第二批留下的登记项）：`shake` 必带 `seed`。抖动量由
 * (frame, seed) 决定的正弦叠加算出，不用 Math.random——同一文档两次出片必须逐位一致。
 * 没有 seed 的抖动会被 zod 直接拒（`E_CAMERA_DOC_SHAPE`），不会被悄悄当成「无抖动」。
 *
 * 结构用 zod、语义用 checkDoc：fov 顺序、entity 必须有 nodeId、span 左闭右开这三条是
 * **跨字段**判据，zod 表达不了（也表达不好），放 `check.ts` 的 checkCameraPlan。
 * 这里只保证「字段在、类型对」——用 plain strictObject 也是为了能进 discriminatedUnion。
 */
import { z } from 'zod'
import { schemaVersionSchema, variantsSchema } from './common.ts'
import type { DocVariantSet } from './common.ts'

export type CameraRigKind = 'static' | 'dolly' | 'orbit' | 'crane' | 'handheld'

export interface CameraDoc {
  kind: 'camera-plan'
  id: string
  schemaVersion: string
  /** 变体集：**必填**（允许 `{}`）；与 zod 的 `variantsSchema` 同一条铁律，缺字段编译期就不过 */
  variants: Record<string, DocVariantSet>
  rig: {
    kind: CameraRigKind
    /** 机位（世界坐标，米） */
    position?: [number, number, number]
    /** 环绕中心 */
    center?: [number, number, number]
    /** 半径（orbit / dolly） */
    distance?: number
    /** 机位高度（crane） */
    height?: number
  }
  target: {
    kind: 'point' | 'entity' | 'layer'
    at?: [number, number, number]
    /** kind=entity 时必填：稳定节点标识（plan 的 nodeId） */
    nodeId?: string
  }
  /** 阻尼 0..1（0 = 硬切、1 = 完全跟随上一帧）；缺省 0 */
  damping?: { position: number; rotation: number }
  /** 焦距区间（度）：[from, to]，from ≤ to */
  fov: [number, number]
  /** 抖动：必带 seed（确定性）；amplitude 度、frequency 赫兹 */
  shake?: { amplitude: number; frequency: number; seed: number }
  /** 本镜头生效的帧区间（左闭右开）；缺省整片 */
  span?: [number, number]
}

const vec3Schema = z.tuple([z.number(), z.number(), z.number()])

export const cameraDocSchema = z.strictObject({
  kind: z.literal('camera-plan'),
  id: z.string().min(1),
  schemaVersion: schemaVersionSchema,
  // 铁律 3（设计稿 §2.8.2）：资产文档**必带** variants —— 允许空对象 {}，但不许省字段。
  // 省字段会让「这份文档没有变体」与「作者忘了写」不可区分，V 集合也就无从取数。
  variants: variantsSchema,
  rig: z.strictObject({
    kind: z.enum(['static', 'dolly', 'orbit', 'crane', 'handheld']),
    position: vec3Schema.optional(),
    center: vec3Schema.optional(),
    distance: z.number().positive().optional(),
    height: z.number().optional()
  }),
  target: z.strictObject({
    kind: z.enum(['point', 'entity', 'layer']),
    at: vec3Schema.optional(),
    nodeId: z.string().min(1).optional()
  }),
  damping: z.strictObject({ position: z.number().min(0).max(1), rotation: z.number().min(0).max(1) }).optional(),
  fov: z.tuple([z.number().positive(), z.number().positive()]),
  shake: z
    .strictObject({
      amplitude: z.number().min(0),
      frequency: z.number().positive(),
      seed: z.number().int()
    })
    .optional(),
  span: z.tuple([z.number().int().min(0), z.number().int().min(0)]).optional()
})
