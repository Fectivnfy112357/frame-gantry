/**
 * StageDoc：三维舞台的装配文档（authoring 的 `stageAssemble` 的输入形态）。
 *
 * 与 SceneDoc 的分工：SceneDoc 是 `scene3d` 的可执行场景（地形/水面/灯/实体），
 * StageDoc 是**装配前的声明**——模块 + 阵列 + 材质档 + 灯光骨架，求解成显式盒体与变换后
 * 才交给 scene3d。两者不合并：合并会把「求解」和「构造」塞进同一个文档。
 */
import { z } from 'zod'
import { schemaVersionSchema, variantsSchema } from './common.ts'
import type { DocVariantSet } from './common.ts'

export type StageModuleKind = 'wall' | 'floor' | 'column' | 'beam' | 'arch' | 'block'

export interface StageModule {
  kind: StageModuleKind
  params: Record<string, number>
  grid?: { cols: number; rows: number; spacing: [number, number] }
  openings?: Array<{ x: number; y: number; w: number; h: number }>
}

export interface StageDoc {
  kind: 'stage'
  id: string
  schemaVersion: string
  /** 变体集：**必填**（允许 `{}`）；与 zod 的 `variantsSchema` 同一条铁律，缺字段编译期就不过 */
  variants: Record<string, DocVariantSet>
  units: 'm' | 'cm' | 'mm'
  modules: StageModule[]
  instances?: StageArray[]
  material?: { grade: string; base: string }
  lights?: { kind: string }
}

const vec3Schema = z.tuple([z.number(), z.number(), z.number()])
const vec2Schema = z.tuple([z.number(), z.number()])

const arrayBase = { count: z.number().int().positive(), origin: vec3Schema.optional() }
const stageArraySchema = z.union([
  z.strictObject({
    ...arrayBase,
    kind: z.literal('linear').optional(),
    step: vec3Schema,
    radius: z.number().positive().optional()
  }),
  z.strictObject({ ...arrayBase, kind: z.literal('ring'), radius: z.number().positive(), step: vec3Schema.optional() })
])
export type StageArray = z.infer<typeof stageArraySchema>

export const stageDocSchema = z.strictObject({
  kind: z.literal('stage'),
  id: z.string().min(1),
  schemaVersion: schemaVersionSchema,
  // 铁律 3：资产文档**必带** variants —— 允许空对象 {}，但不许省字段。
  // 省字段会让「这份文档没有变体」与「作者忘了写」不可区分，V 集合也就无从取数。
  variants: variantsSchema,
  units: z.enum(['m', 'cm', 'mm']),
  modules: z
    .array(
      z.strictObject({
        kind: z.enum(['wall', 'floor', 'column', 'beam', 'arch', 'block']),
        params: z.record(z.string().min(1), z.number()),
        grid: z
          .strictObject({ cols: z.number().int().positive(), rows: z.number().int().positive(), spacing: vec2Schema })
          .optional(),
        openings: z
          .array(z.strictObject({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }))
          .optional()
      })
    )
    .min(1),
  instances: z.array(stageArraySchema).optional(),
  material: z.strictObject({ grade: z.string().min(1), base: z.string().min(1) }).optional(),
  lights: z.strictObject({ kind: z.string().min(1) }).optional()
})
