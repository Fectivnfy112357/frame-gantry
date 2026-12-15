import { PLAN_VERSION } from './version.ts'
import { resultRefSchema, type ResultRef } from './results.ts'
import { RefuseError } from './internal/errors.ts'
import { z } from 'zod'
import { ASSET_KINDS } from './manifest.ts'
import type { Granularity, Modality, AcceptanceSpec, DrawContract, Capabilities, AssetKind } from './manifest.ts'
import type { Thresholds, RoundingLogEntry, RenderMode } from './project.ts'
import type { GateId } from './verdict.ts'

export type EncodeSpec = {
  codec: 'h264' | 'hevc'
  pix_fmt: 'yuv420p' | 'yuv422p' | 'yuv444p'
  colorPrimaries: 'bt709' | 'bt2020'
  colorTransfer: 'bt709' | 'smpte2084'
  colorMatrix: 'bt709' | 'bt2020nc'
  streamLayout: 'video+audio' | 'video'
}

export interface Cut {
  frame: number
  kind: 'hard' | 'dissolve'
  endFrame?: number // dissolve 的第二点
}

export interface ExpectedBlack {
  startFrame: number
  endFrame: number
  reason: string
}

/**区间表 + 二分查找，不存 durationFrames 长度的数组。 */
export type FrameAttribution = {
  kind: 'ranges'
  ranges: Array<{ start: number; end: number; active: Array<{ id: string; version: string; depth: number }> }>
}

export interface PlanAsset {
  logicalPath: string
  sha256: string
  bytes: number
  componentId: string
  required: boolean
  /** 资产类型（编译器按它选加载器与落盘子目录，门禁按它判扩展名自洽） */
  kind: AssetKind
}

export interface EnvRequirement {
  requiresWebGL: boolean
  requiresThree: boolean
  requiresPixi: boolean
  browserPathVar: string
}

/**
 * 组件实例在合成画幅内的矩形（planVersion 0.3.0 新增，缺省 = 整帧）。
 * 坐标是**合成尺寸**下的像素，不是 design-space、也不是输出分辨率——
 * design-space 的换算由 `manifest.layout` 承担，两者不混。
 */
export interface PlanRect {
  x: number
  y: number
  w: number
  h: number
}

export interface PlanComponent {
  id: string
  version: string
  granularity: Granularity
  modality: Modality
  startFrame: number
  endFrame: number
  parent: string | null
  instancePath: string
  instanceSeed: number
  resultRefs?: Record<string, ResultRef>
  themeTokensUsed: string[]
  manifestDigest: string
  moduleDigest: string
  acceptance: AcceptanceSpec
  capabilities: Capabilities
  drawContract: DrawContract
  /** 0.3.0 新增，可选：缺省整帧（与今天的行为逐位一致）。w/h 必须为正。 */
  rect?: PlanRect
  /**
   * 0.3.0 新增，可选：稳定寻址键，供 `CameraDoc.target` 与 `slots` 绑定。
   * 稳定性口径 = 由调用方显式给出并在同一次运行内唯一；不从 instancePath 派生
   * （后者含 children 下标，插入一个子节点就会整体位移）。
   */
  nodeId?: string
}

export type ReproStrategy = 'self-compare' | 'registered-baseline' | 'none'

export interface RenderPlan {
  planVersion: string
  sdkVersion: string
  fps: number
  compositionId: string
  compositionWidth: number
  compositionHeight: number
  outputWidth: number
  outputHeight: number
  reproStrategy: ReproStrategy
  durationFrames: number
  seed: number
  components: PlanComponent[]
  cuts: Cut[]
  expectedBlack: ExpectedBlack[]
  frameAttribution: FrameAttribution
  thresholds: Thresholds
  assets: PlanAsset[]
  envRequirement: EnvRequirement
  renderMode: RenderMode
  gates: GateId[]
  encodeSpec: EncodeSpec
  envDrift: boolean
  roundingLog: RoundingLogEntry[]
}

export const cutSchema = z.strictObject({
  frame: z.number().int().nonnegative(),
  kind: z.enum(['hard', 'dissolve']),
  endFrame: z.number().int().nonnegative().optional()
})

export const frameAttributionSchema = z.strictObject({
  kind: z.literal('ranges'),
  ranges: z.array(
    z.strictObject({
      start: z.number().int().nonnegative(),
      end: z.number().int().nonnegative(),
      active: z.array(z.strictObject({ id: z.string(), version: z.string(), depth: z.number().int() }))
    })
  )
})

/** plan 的机器可校验形态（G30④ 的字段集合比对依据）。 */
export const planSchema = z.strictObject({
  planVersion: z.literal(PLAN_VERSION),
  sdkVersion: z.string(),
  fps: z.number(),
  compositionId: z.string(),
  compositionWidth: z.number(),
  compositionHeight: z.number(),
  outputWidth: z.number(),
  outputHeight: z.number(),
  reproStrategy: z.enum(['self-compare', 'registered-baseline', 'none']),
  durationFrames: z.number().int().positive(),
  seed: z.number().int(),
  components: z.array(
    z.strictObject({
      id: z.string(),
      version: z.string(),
      granularity: z.string(),
      modality: z.string(),
      startFrame: z.number(),
      endFrame: z.number(),
      parent: z.string().nullable(),
      instancePath: z.string(),
      instanceSeed: z.number(),
      resultRefs: z.record(z.string().min(1), resultRefSchema).optional(),
      themeTokensUsed: z.array(z.string()),
      manifestDigest: z.string(),
      moduleDigest: z.string(),
      acceptance: z.any(),
      capabilities: z.any(),
      drawContract: z.any(),
      rect: z
        .strictObject({
          x: z.number(),
          y: z.number(),
          w: z.number().positive(),
          h: z.number().positive()
        })
        .optional(),
      nodeId: z.string().min(1).optional()
    })
  ),
  cuts: z.array(cutSchema),
  expectedBlack: z.array(z.strictObject({ startFrame: z.number(), endFrame: z.number(), reason: z.string() })),
  frameAttribution: frameAttributionSchema,
  thresholds: z.record(z.string(), z.any()),
  assets: z.array(
    z.strictObject({
      logicalPath: z.string(),
      sha256: z.string(),
      bytes: z.number(),
      componentId: z.string(),
      required: z.boolean(),
      kind: z.enum(ASSET_KINDS as unknown as [AssetKind, ...AssetKind[]])
    })
  ),
  envRequirement: z.strictObject({
    requiresWebGL: z.boolean(),
    requiresThree: z.boolean(),
    requiresPixi: z.boolean(),
    browserPathVar: z.string()
  }),
  renderMode: z.enum(['standard', 'no-3d']),
  gates: z.array(z.string()),
  encodeSpec: z.record(z.string(), z.string()),
  envDrift: z.boolean(),
  roundingLog: z.array(
    z.strictObject({ field: z.string(), seconds: z.number(), frame: z.number(), residualFrames: z.number() })
  )
})
export function readPlanStrict(text: string) {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new RefuseError('E_PLAN_MALFORMED', {
      what: 'plan.json',
      why: String(error),
      alternatives: ['regenerate the plan with the current compiler']
    })
  }
  const version = (raw as { planVersion?: unknown } | null)?.planVersion
  if (version !== PLAN_VERSION)
    throw new RefuseError(version === undefined ? 'E_PLAN_VERSION_MISSING' : 'E_PLAN_VERSION_UNSUPPORTED', {
      what: 'plan.planVersion ' + String(version),
      why: 'expected ' + PLAN_VERSION,
      alternatives: ['regenerate the plan with the current compiler']
    })
  return planSchema.parse(raw)
}
