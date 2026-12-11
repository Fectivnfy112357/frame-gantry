/**
 * 三级求解契约与预算（计划 §5.3 D5；设计 §2.8.3 的收口）。
 *
 * 三级各有一个**可执行的**形态，不只是一句说明：
 *  - **L0 静态预计算**：mount 期一次，随几何量变化。这里只有**声明**：`AUTHORING_BUDGETS.L0`
 *    写明时机是 `mount-once`，`L0_ONCE` 是它的常量形态。**没有任何可执行校验能观测到
 *    「某个求解器只在 mount 期被调用过一次」**（宿主不记录调用次数，也没有对应的门禁）——
 *    这条差距登记在 development.md §5.2 的 E35，本批不假装它已经被判。
 *    纪律仍在：drawAt 期不得重建几何（重复算 = 每帧重建）。
 *  - **L1 逐帧纯查询**：O(1)、无表、常数内存。预算是 **4 ms〔建议值·可调〕**，
 *    超时即失败（`checkL1Budget` 抛 `E_AUTHORING_L1_BUDGET`）——**不降级**：
 *    一帧的查询慢下来，降级只会把慢变成错。
 *  - **L2 有界烘焙**：mount 期一次成表，drawAt 只查表。预算是
 *    **单实体 256 B/帧、整表 64 MB〔建议值·可调〕**。
 *
 * 超预算的语义**不可调**（只有数字可调）：
 *  - 记录本身太宽（`width*8 > maxBytesPerFrame`）→ **明确拒绝**（改列宽不是降级能解决的）；
 *  - 整表超预算 → 缺省也**明确拒绝**；只有调用方显式要 `onOverBudget: 'degrade'` 且
 *    抽样后的误差上限 ≤ `maxError` 时，才降成关键帧，并把
 *    `{ storageMode: 'keyframes', errorBound }` 写进 `degraded[]`。
 *  - **禁止静默线性插值**：降级一定带 `errorBound`，没人能说「我不知道它插了什么」。
 */
import { fail } from './errors.ts'

/** 求解器版本（T 集合）：进 fingerprint，换一版求解器就不再是同一份输入。 */
export const AUTHORING_SOLVER_VERSION = '0.2.0'

export interface LevelBudget {
  /** L0 的时机：mount 期一次（不可调） */
  timing: 'mount-once'
  note: string
}

export interface L1Budget {
  /** 单帧查询预算（毫秒）〔建议值·可调〕；超时即失败，不降级 */
  maxMsPerFrame: number
}

export interface L2Budget {
  /** 单实体单帧记录预算（字节）〔建议值·可调〕 */
  maxBytesPerFramePerEntity: number
  /** 整表预算（字节）〔建议值·可调〕 */
  maxTableBytes: number
}

export const AUTHORING_BUDGETS: { L0: LevelBudget; L1: L1Budget; L2: L2Budget } = {
  L0: {
    timing: 'mount-once',
    note: 'geometry / stage / model construction happens once at mount; drawAt must not rebuild'
  },
  L1: { maxMsPerFrame: 4 },
  L2: { maxBytesPerFramePerEntity: 256, maxTableBytes: 64 * 1024 * 1024 }
}

/** 一个数值占 8 字节（f64）。预算按这个口径算，不按「看起来差不多」。 */
export const BYTES_PER_VALUE = 8

export type SolveLevel = 'L0' | 'L1' | 'L2'

/** 降级记录：与 `schema` 的 `AuthoringDegradedRecord` 同形（那是 fingerprint 的字段类型）。 */
export interface AuthoringDegrade {
  node: string
  level: SolveLevel
  reason: string
  errorBound?: number
  storageMode?: 'baked' | 'keyframes'
}

/** L0 的登记口：一个「这次是 mount 期、只算一次」的显式标记，供宿主与测试判别。 */
export const L0_ONCE = { timing: 'mount-once' as const, level: 'L0' as const }

/**
 * L1 预算执行器：跑一次查询，超过 `maxMs` 就具名报错。
 * 计量本身读墙钟——但**只用于判超时，不参与输出**（输出仍是纯函数的结果）。
 */
export function checkL1Budget<T>(label: string, fn: () => T, maxMs: number = AUTHORING_BUDGETS.L1.maxMsPerFrame): T {
  const started = Date.now()
  const out = fn()
  const spent = Date.now() - started
  if (spent > maxMs) {
    fail(
      'E_AUTHORING_L1_BUDGET',
      '/' + label,
      'L1 query took ' + spent + 'ms > ' + maxMs + 'ms; L1 over budget fails, it does not degrade'
    )
  }
  return out
}

export interface BakeInput {
  /** 实体 / 轨道 / 角色 id（降级记录的 `node`） */
  id: string
  /** 逐帧值表：`values[frame][i]`；帧必须连续从 0 开始 */
  values: number[][]
  maxBytesPerFrame?: number
  maxTableBytes?: number
  /** 缺省 'refuse'：超预算明确拒绝，不偷偷插值 */
  onOverBudget?: 'refuse' | 'degrade'
  /** degrade 时允许的最大误差（归一化）；缺省 0.02。超过仍拒绝 */
  maxError?: number
}

export interface BakedTable {
  id: string
  storageMode: 'baked' | 'keyframes'
  /** 保留下来的帧号（升序）。baked 时等于全部帧，keyframes 时是抽样后的子集 */
  frames: number[]
  values: number[][]
  bytes: number
  degraded: AuthoringDegrade[]
}

function tableBytes(values: number[][]): number {
  let cells = 0
  for (const row of values) cells += row.length
  return cells * BYTES_PER_VALUE
}

/** 线性插值取值——只用于**算误差**与抽样后的取值，不作为「悄悄降级」的实现。 */
function sampleAt(kept: number[], frames: number, column: number, at: number, values: number[][]): number {
  let lo = 0
  while (lo + 1 < kept.length && (kept[lo + 1] as number) <= at) lo++
  const a = kept[lo] as number
  const b = kept[lo + 1] ?? a
  const va = (values[a] as number[])[column] as number
  if (b === a) return va
  const vb = (values[b] as number[])[column] as number
  void frames
  return va + ((vb - va) * (at - a)) / (b - a)
}

/**
 * 有界烘焙：给一张逐帧表，返回产量表 + 降级记录。
 *
 * 三个出口都要能判：`baked`（未降级）/ `keyframes`（显式降级 + 误差上限）/ 抛错（明确拒绝）。
 * 没有第四个「差不多能用」的出口。
 */
export function bakeBounded(input: BakeInput): BakedTable {
  const frames = input.values.length
  if (frames === 0) fail('E_AUTHORING_BAKE_EMPTY', '/' + input.id, 'bake needs at least one frame')
  const width = (input.values[0] as number[]).length
  if (width === 0) fail('E_AUTHORING_BAKE_EMPTY', '/' + input.id, 'bake needs at least one value per frame')
  for (const [i, row] of input.values.entries()) {
    if (row.length !== width) {
      fail('E_AUTHORING_BAKE_SHAPE', '/' + input.id + '/' + i, 'row has ' + row.length + ' values, expected ' + width)
    }
  }

  const maxBytesPerFrame = input.maxBytesPerFrame ?? AUTHORING_BUDGETS.L2.maxBytesPerFramePerEntity
  const maxTableBytes = input.maxTableBytes ?? AUTHORING_BUDGETS.L2.maxTableBytes
  const total = tableBytes(input.values)
  const perFrame = width * BYTES_PER_VALUE
  const allFrames = input.values.map((_, i) => i)

  // ① 记录本身太宽：改列宽不是降级能解决的事 → 明确拒绝
  if (perFrame > maxBytesPerFrame) {
    fail(
      'E_AUTHORING_BUDGET_REFUSED',
      '/' + input.id,
      'record is ' +
        perFrame +
        ' B/frame/entity > ' +
        maxBytesPerFrame +
        ' B; keyframe sampling cannot shrink a record, so this is refused (widen the budget deliberately)'
    )
  }
  // ② 在预算内：原样返回，不产生降级记录
  if (total <= maxTableBytes) {
    return { id: input.id, storageMode: 'baked', frames: allFrames, values: input.values, bytes: total, degraded: [] }
  }
  // ③ 超整表预算：缺省明确拒绝
  const mode = input.onOverBudget ?? 'refuse'
  if (mode === 'refuse') {
    fail(
      'E_AUTHORING_BUDGET_REFUSED',
      '/' + input.id,
      'table is ' +
        total +
        ' B > ' +
        maxTableBytes +
        ' B; pass onOverBudget:"degrade" with a maxError to accept a keyframe table with a recorded error bound'
    )
  }
  // ④ 显式要求降级：按需要抽样，算误差上限，超过 maxError 仍拒绝
  const maxError = input.maxError ?? 0.02
  const stride = Math.max(2, Math.ceil(total / maxTableBytes))
  const kept: number[] = []
  for (let f = 0; f < frames; f += stride) kept.push(f)
  if (kept[kept.length - 1] !== frames - 1) kept.push(frames - 1)

  let errorBound = 0
  for (let column = 0; column < width; column++) {
    for (let f = 0; f < frames; f++) {
      const exact = (input.values[f] as number[])[column] as number
      const approx = sampleAt(kept, frames, column, f, input.values)
      const delta = Math.abs(exact - approx)
      if (delta > errorBound) errorBound = delta
    }
  }
  if (errorBound > maxError) {
    fail(
      'E_AUTHORING_BUDGET_REFUSED',
      '/' + input.id,
      'keyframe fallback error bound ' +
        Number(errorBound.toFixed(4)) +
        ' > maxError ' +
        maxError +
        '; lowering the budget would change the motion, so this is refused'
    )
  }
  const keptValues = kept.map((f) => input.values[f] as number[])
  return {
    id: input.id,
    storageMode: 'keyframes',
    frames: kept,
    values: keptValues,
    bytes: tableBytes(keptValues),
    degraded: [
      {
        node: input.id,
        level: 'L2',
        reason: 'table-over-budget: ' + total + ' B > ' + maxTableBytes + ' B, baked every ' + stride + ' frames',
        errorBound,
        storageMode: 'keyframes'
      }
    ]
  }
}
