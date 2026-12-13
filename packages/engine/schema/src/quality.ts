import { z } from 'zod'
import { RefuseError } from './internal/errors.ts'

const count = z.number().int().positive()
const tolerance = z.strictObject({
  maxDelta: z.number().min(0).max(255),
  maxOutlierRatio: z.number().min(0).max(1),
  axis: z.enum(['x', 'y']).optional()
})
export const qualitySchema = z.strictObject({
  maxInstances: count.optional(),
  maxPerComponent: z.record(z.string().min(1), count).optional(),
  maxPixelFrames: count.optional(),
  isolatePath: z.string().min(1).optional(),
  screenStep: z
    .union([
      z.literal('free'),
      z
        .number()
        .positive()
        .refine((n) => Number.isSafeInteger(180 / n), 'step must divide 180')
    ])
    .optional(),
  audio: z
    .strictObject({
      src: z.string().min(1),
      lufs: z.number().min(-70).max(-5),
      truePeakDbtp: z.number().min(-9).max(0),
      toleranceLu: z.number().nonnegative()
    })
    .optional(),
  colors: z.record(z.string().min(1), tolerance).optional()
})
export type ProjectQuality = z.infer<typeof qualitySchema>

export function refuseQuality(why: string): never {
  throw new RefuseError('E_QUALITY', { what: 'quality', why, alternatives: ['check the project quality settings'] })
}
export function parseQuality(input: unknown): ProjectQuality {
  const result = qualitySchema.safeParse(input)
  if (!result.success) refuseQuality(result.error.message)
  return result.data
}
export function checkBudget(
  q: ProjectQuality,
  instances: ReadonlyArray<{ id: string; instancePath: string }>,
  pixels: number
) {
  if (q.maxInstances !== undefined && instances.length > q.maxInstances)
    refuseQuality('maxInstances exceeded: ' + instances.length)
  if (q.maxPixelFrames !== undefined && pixels > q.maxPixelFrames) refuseQuality('maxPixelFrames exceeded: ' + pixels)
  const counts = new Map<string, number>()
  for (const { id } of instances) counts.set(id, (counts.get(id) ?? 0) + 1)
  for (const [id, limit] of Object.entries(q.maxPerComponent ?? {}))
    if ((counts.get(id) ?? 0) > limit) refuseQuality('maxPerComponent exceeded: ' + id)
  if (q.isolatePath !== undefined && instances.filter((i) => i.instancePath === q.isolatePath).length !== 1)
    refuseQuality('unknown or ambiguous instance: ' + q.isolatePath)
}
