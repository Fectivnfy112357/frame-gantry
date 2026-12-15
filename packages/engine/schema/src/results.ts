import { z } from 'zod'

// 只描述可序列化结果；查询、变换和资源句柄留在生产领域。
const finite = z.number().finite()
const id = z.string().min(1)
export const resultVec3Schema = z.tuple([finite, finite, finite])
export const quaternionSchema = z.tuple([finite, finite, finite, finite])
const vec2 = z.tuple([finite, finite])
export type Quat = z.infer<typeof quaternionSchema>

export const resultRefSchema = z.strictObject({ instancePath: id, objectId: id, resultName: id })
export type ResultRef = z.infer<typeof resultRefSchema>
// 锚点由几何或已求解人物写；其世界变换由几何侧按同一采样时刻提供。
export const attachPointSchema = z.strictObject({
  objectId: id,
  pointId: id,
  localPosition: resultVec3Schema,
  localNormal: resultVec3Schema,
  localForward: resultVec3Schema
})
export type AttachPoint = z.infer<typeof attachPointSchema>
// 命中只由几何／地形查询写；运动、人物和摄影只读取并各自选择。
export const surfaceHitSchema = z.strictObject({
  surfaceId: id,
  faceId: z.number().int().nonnegative(),
  worldPoint: resultVec3Schema,
  worldNormal: resultVec3Schema,
  worldNormalSmooth: resultVec3Schema,
  distance: finite.nonnegative()
})
export type SurfaceHit = z.infer<typeof surfaceHitSchema>
export const worldBoundsSchema = z.strictObject({
  objectId: id,
  seconds: finite,
  min: resultVec3Schema,
  max: resultVec3Schema
})
export type WorldBounds = z.infer<typeof worldBoundsSchema>
export const routeSampleSchema = z.strictObject({
  seconds: finite,
  arcLength: finite,
  position: resultVec3Schema,
  tangent: resultVec3Schema,
  arrivalSeconds: finite
})
export type RouteSample = z.infer<typeof routeSampleSchema>
export const visibilitySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('visible') }),
  z.strictObject({ kind: z.literal('occluded'), by: z.array(id), evidence: z.enum(['ray', 'depth']) }),
  z.strictObject({ kind: z.literal('unknown'), reason: z.enum(['no-occluder-set', 'frustum-only']) })
])
export type Visibility = z.infer<typeof visibilitySchema>
// 摄影解机位、宿主提交最终视图后，投影方单独写屏幕结果。
export const screenProjectionSchema = z.strictObject({
  objectId: id,
  resultName: id,
  viewId: id,
  seconds: finite,
  point: vec2.nullable(),
  edgeDirection: vec2.nullable(),
  viewport: z.strictObject({ width: finite, height: finite }),
  depth: finite,
  clip: z.enum(['inside', 'lateral', 'behind', 'near', 'far']),
  visibility: visibilitySchema
})
export type ScreenProjection = z.infer<typeof screenProjectionSchema>
export const releaseStateSchema = z.strictObject({
  objectId: id,
  seconds: finite,
  position: resultVec3Schema,
  quaternion: quaternionSchema,
  linearVelocity: resultVec3Schema,
  angularVelocity: resultVec3Schema
})
export type ReleaseState = z.infer<typeof releaseStateSchema>
// 根变换由运动域写；人物只消费根变换并写局部关节与派生末端。
export const rootSampleSchema = z.strictObject({
  objectId: id,
  seconds: finite,
  position: resultVec3Schema,
  quaternion: quaternionSchema,
  worldVelocity: resultVec3Schema
})
export type RootSample = z.infer<typeof rootSampleSchema>
export const poseSampleSchema = z.strictObject({
  objectId: id,
  seconds: finite,
  joints: z.array(z.strictObject({ jointId: id, localPosition: resultVec3Schema, localRotation: quaternionSchema })),
  endpoints: z.array(z.strictObject({ pointId: id, worldPoint: resultVec3Schema, worldVelocity: resultVec3Schema }))
})
export type PoseSample = z.infer<typeof poseSampleSchema>
// 覆盖由环境域写，材质域只消费覆盖并写自己的视觉参数。
export const coverageDescriptorSchema = z.strictObject({
  owner: resultRefSchema,
  surfaceId: id,
  space: z.literal('world-xz'),
  rect: z.strictObject({ origin: resultVec3Schema, size: vec2 }),
  resolution: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  validWindow: z.strictObject({ fromSeconds: finite, toSeconds: finite })
})
export type CoverageDescriptor = z.infer<typeof coverageDescriptorSchema>
// 接触由运动域求交写入；环境、材质与音频只读取事件。
export const domainContactSchema = z.strictObject({
  subjectId: id,
  partId: id,
  surfaceId: id,
  kind: z.enum(['enter', 'exit', 'persist']),
  seconds: finite,
  worldPoint: resultVec3Schema,
  worldNormal: resultVec3Schema,
  relativeVelocity: resultVec3Schema,
  crossingIndex: z.number().int().nonnegative()
})
export type DomainContact = z.infer<typeof domainContactSchema>

/** 契约登记是类型集合，不是要求调用方构造的聚合结果。 */
export const resultSchemas = {
  resultRef: resultRefSchema,
  attachPoint: attachPointSchema,
  surfaceHit: surfaceHitSchema,
  worldBounds: worldBoundsSchema,
  routeSample: routeSampleSchema,
  screenProjection: screenProjectionSchema,
  releaseState: releaseStateSchema,
  rootSample: rootSampleSchema,
  poseSample: poseSampleSchema,
  coverageDescriptor: coverageDescriptorSchema,
  domainContact: domainContactSchema
} as const
