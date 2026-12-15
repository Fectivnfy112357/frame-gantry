import { z } from 'zod'
import { resultRefSchema, type ResultRef } from './results.ts'

/** 实例路径，形如 'segment.open/children[0]/children[1]'（架构 5.6）。 */
export type InstancePath = string

export type SlotValue = string | number | boolean | ReadonlyArray<unknown> | Record<string, unknown>

export interface ComponentRef {
  id: string
  version: string
}

/** 编排树节点。时间既可给帧也可给秒：秒值在 S1 由 roundingLog 记录舍入（架构 4.1）。 */
export interface TimelineNode {
  id: string
  component: ComponentRef
  slots?: Record<string, SlotValue>
  resultRefs?: Record<string, ResultRef>
  startFrame?: number
  startSeconds?: number
  durationFrames?: number
  durationSeconds?: number
  /** 实例在合成画幅中的摆位像素；缺省保持整帧语义。 */
  rect?: { x: number; y: number; w: number; h: number }
  children?: TimelineNode[]
}

export interface ComponentInstance {
  instancePath: InstancePath
  id: string
  version: string
  startFrame: number
  endFrame: number
  parent: InstancePath | null
  depth: number
  children: InstancePath[]
}

export const componentRefSchema = z.object({ id: z.string().min(1), version: z.string().min(1) })

export const timelineNodeSchema: z.ZodType<TimelineNode> = z.lazy(() =>
  z.strictObject({
    id: z.string().min(1),
    component: componentRefSchema,
    slots: z.record(z.string(), z.any()).optional(),
    resultRefs: z.record(z.string().min(1), resultRefSchema).optional(),
    startFrame: z.number().int().nonnegative().optional(),
    startSeconds: z.number().nonnegative().optional(),
    durationFrames: z.number().int().positive().optional(),
    durationSeconds: z.number().positive().optional(),
    rect: z
      .strictObject({
        x: z.number(),
        y: z.number(),
        w: z.number().positive(),
        h: z.number().positive()
      })
      .optional(),
    children: z.array(timelineNodeSchema).optional()
  })
)

export const timelineSchema = z.array(timelineNodeSchema)
