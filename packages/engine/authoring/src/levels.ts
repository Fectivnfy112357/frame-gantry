/**
 * 造型求解的时间与内存预算。
 *  - L0 在 mount 时执行。绘制时不得重复构建几何，宿主不记录调用次数。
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
import { RefuseError } from '@framegantry/schema/internal/errors'
import { fail } from './errors.ts'
import { bakedFrameWindow } from './baked-frame-window.ts'
import { createDomainRetirement, isDomainResource } from './domain-retirement.ts'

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
  indexBytes: number
  degraded: AuthoringDegrade[]
}

/** 在任何逐帧分配前判定容量。预算按数值载荷计，帧索引单列。 */
export function bakeCapacity(input: Omit<BakeInput, 'values'>, length: number, width: number, entityWidth = width) {
  const path = '/' + input.id
  const frameLimit = input.maxBytesPerFrame ?? AUTHORING_BUDGETS.L2.maxBytesPerFramePerEntity
  const totalLimit = input.maxTableBytes ?? AUTHORING_BUDGETS.L2.maxTableBytes
  const maxError = input.maxError ?? 0.02
  const perFrame = width * BYTES_PER_VALUE
  if (
    ![length, width, perFrame * length, frameLimit, totalLimit].every((n) => Number.isSafeInteger(n) && n > 0) ||
    !Number.isFinite(maxError) ||
    maxError < 0 ||
    entityWidth * BYTES_PER_VALUE > frameLimit ||
    !Number.isSafeInteger(entityWidth) ||
    entityWidth <= 0 ||
    entityWidth > width
  )
    fail('E_AUTHORING_BUDGET_REFUSED', path, 'invalid or excessive row width, duration, byte limit or error bound')
  const count = Math.min(length, Math.floor(totalLimit / perFrame))
  if (count < Math.min(length, 2) || (count < length && input.onOverBudget !== 'degrade'))
    fail('E_AUTHORING_BUDGET_REFUSED', path, 'table exceeds ' + totalLimit + ' B or required endpoints do not fit')
  return { count, bytes: count * perFrame, maxError }
}

export function interpolateFrames(a: number, b: number, t: number) {
  // 命中关键帧时直接取原值。两端量级悬殊时 a + (b - a) 可能丢掉 b。
  if (t === 0) return a
  if (t === 1) return b
  const delta = b - a
  return Number.isFinite(delta) ? a + delta * t : a * (1 - t) + b * t
}

/** 只保留目标行和相邻两个端点。对被省略的每一帧比较同一条读取公式。 */
export function bakeRows(
  input: Omit<BakeInput, 'values'>,
  length: number,
  width: number,
  read: (frame: number) => number[],
  store: (row: number[]) => void
): Omit<BakedTable, 'values'> {
  const { count, bytes, maxError } = bakeCapacity(input, length, width)
  const frames: number[] = []
  const rowAt = (f: number) => {
    const row = read(f)
    if (!Array.isArray(row) || row.length !== width)
      fail('E_AUTHORING_BAKE_SHAPE', '/' + input.id + '/' + f, 'invalid row width')
    for (let c = 0; c < width; c++)
      if (!Number.isFinite(row[c]))
        fail('E_AUTHORING_BAKE_SHAPE', '/' + input.id + '/' + f + '/' + c, 'expected finite value')
    return row
  }
  let errorBound = 0
  let lo = 0
  let left = rowAt(lo)
  frames.push(lo)
  store(left)
  for (let i = 1; i < count; i++) {
    // 先预留首尾两端，再把可用行均匀分布到闭区间，避免追加尾帧突破容量。
    const hi = count === length ? i : Math.round((i / (count - 1)) * (length - 1))
    const right = rowAt(hi)
    for (let f = lo + 1; f < hi; f++) {
      const exact = rowAt(f)
      for (let c = 0; c < width; c++) {
        const approx = interpolateFrames(left[c]!, right[c]!, (f - lo) / (hi - lo))
        const delta = Math.abs(exact[c]! - approx)
        if (!Number.isFinite(delta) || delta > maxError)
          fail(
            'E_AUTHORING_BUDGET_REFUSED',
            '/' + input.id + '/' + f + '/' + c,
            'keyframe error ' + delta + ' exceeds ' + maxError
          )
        errorBound = Math.max(errorBound, delta)
      }
    }
    frames.push(hi)
    store(right)
    left = right
    lo = hi
  }
  const sparse = count < length
  return {
    id: input.id,
    storageMode: sparse ? 'keyframes' : 'baked',
    frames,
    bytes,
    indexBytes: frames.length * BYTES_PER_VALUE,
    degraded: sparse
      ? [
          {
            node: input.id,
            level: 'L2',
            reason: 'table-over-budget: retained ' + count + ' of ' + length + ' frames',
            errorBound,
            storageMode: 'keyframes'
          }
        ]
      : []
  }
}

export function bakeBounded(input: BakeInput): BakedTable {
  const width = input.values[0]?.length
  if (!width) fail('E_AUTHORING_BAKE_EMPTY', '/' + input.id, 'bake needs at least one frame and value')
  const values: number[][] = []
  const table = bakeRows(
    input,
    input.values.length,
    width,
    (f) => input.values[f]!,
    (row) => values.push(row)
  )
  return { ...table, values }
}

function isCheckpointJson(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object' || ancestors.has(value)) return false
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return false
  if (Object.getOwnPropertySymbols(value).length) return false
  ancestors.add(value)
  const valid = Array.isArray(value)
    ? Array.from(
        { length: value.length },
        (_, index) => index in value && isCheckpointJson(value[index], ancestors)
      ).every(Boolean)
    : Object.values(value).every((item) => isCheckpointJson(item, ancestors))
  ancestors.delete(value)
  return valid
}

function checkpointJson(value: unknown): string {
  if (Object.is(value, -0)) return '-0'
  if (Array.isArray(value)) return '[' + value.map(checkpointJson).join(',') + ']'
  if (value !== null && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .map(([key, item]) => JSON.stringify(key) + ':' + checkpointJson(item))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}

/** Byte-exact finite scalars in standard JSON, including the sign of zero. */
export function encodeCheckpointJson(value: unknown): string {
  if (!isCheckpointJson(value)) throw new Error('E_DOMAIN_CHECKPOINT_INPUT: state not serializable')
  return checkpointJson(value)
}

/** 状态重放仅接受可序列化状态；预算由领域调用方提供，不设全局默认。 */
export function replayDomainCheckpoint<T>(input: {
  version: string
  initial: T
  targetStep: number
  checkpoints: Array<{ version: string; step: number; state: T }>
  maxCheckpointBytes: number
  maxReplaySteps: number
  budgetMs: number
  now?: () => number
  step: (state: T, index: number) => T
}): { value: T; record: { checkpointBytes: number; replaySteps: number; elapsedMs: number } } {
  if (
    !input.version ||
    !Number.isSafeInteger(input.targetStep) ||
    input.targetStep < 0 ||
    !Number.isSafeInteger(input.maxReplaySteps) ||
    input.maxReplaySteps < 0 ||
    !Number.isSafeInteger(input.maxCheckpointBytes) ||
    input.maxCheckpointBytes < 0 ||
    !Number.isFinite(input.budgetMs) ||
    input.budgetMs <= 0
  )
    throw new Error('E_DOMAIN_CHECKPOINT_INPUT')
  const now = input.now ?? (() => performance.now())
  const started = now()
  if (
    !Array.isArray(input.checkpoints) ||
    !isCheckpointJson(input.initial) ||
    input.checkpoints.some((checkpoint) => !isCheckpointJson(checkpoint))
  )
    throw new Error('E_DOMAIN_CHECKPOINT_INPUT: state not serializable')
  const serialized = checkpointJson(input.checkpoints)
  const checkpointBytes = new TextEncoder().encode(serialized).byteLength
  if (checkpointBytes > input.maxCheckpointBytes) throw new Error('E_DOMAIN_CHECKPOINT_CAPACITY')
  const eligible = input.checkpoints.filter(
    (checkpoint) =>
      checkpoint.version === input.version &&
      Number.isSafeInteger(checkpoint.step) &&
      checkpoint.step >= 0 &&
      checkpoint.step <= input.targetStep
  )
  eligible.sort((a, b) => b.step - a.step)
  if (eligible.length > 1 && eligible[0]!.step === eligible[1]!.step) throw new Error('E_DOMAIN_CHECKPOINT_DUPLICATE')
  const checkpoint = eligible[0]
  const start = checkpoint?.step ?? 0
  const replaySteps = input.targetStep - start
  if (replaySteps > input.maxReplaySteps) throw new Error('E_DOMAIN_CHECKPOINT_STEPS')
  const state = checkpointJson(checkpoint ? checkpoint.state : input.initial)
  let value = JSON.parse(state) as T
  for (let index = start; index < input.targetStep; index++) value = input.step(value, index)
  if (!isCheckpointJson(value)) throw new Error('E_DOMAIN_CHECKPOINT_INPUT: replay state not serializable')
  const elapsedMs = now() - started
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > input.budgetMs)
    throw new Error('E_DOMAIN_CHECKPOINT_TIMEOUT')
  return { value, record: { checkpointBytes, replaySteps, elapsedMs } }
}

/** 调度只接收已解析依赖；身份、活动窗、写入通道和执行方式均为领域内部信息。 */
export interface DomainResultIdentity {
  instancePath: string
  objectId: string
  resultName: string
}
type PreparedTable = ({ values: number[][] } | { frames: number; bytes: number; read: (frame: number) => unknown }) & {
  checkpoint?: { checkpointBytes: number; replaySteps: number; elapsedMs: number }
}

export interface ResolvedDomainNode {
  identity: DomainResultIdentity
  /** A prerequisite with no independent author-facing solve selection. */
  internal?: true
  /** 输入快照及其依赖的完整上下文；不相关的种子、步长或资产显式填 null／空数组。 */
  inputVersion: string
  cache: {
    seed: number | null
    units: string
    stepSeconds: number | null
    assets: Array<{ id: string; digest: string }>
    solverVersion: string
  }
  dependencies: DomainResultIdentity[]
  control: Array<{ objectId: string; channel: string; mode: 'hard' | 'soft'; fromSeconds: number; toSeconds: number }>
  window: { fromSeconds: number; toSeconds: number }
  execution:
    | {
        level: 'L0'
        prepare: (dependencies: readonly unknown[]) => unknown | Promise<unknown>
        release?: (value: unknown) => void | Promise<void>
      }
    | {
        level: 'L1'
        error: {
          bound: number
          unit: string
          reference: string
          metric: string
          fromSeconds: number
          toSeconds: number
        }
        maxError: number
        query: (seconds: number, dependencies: readonly unknown[]) => unknown
      }
    | {
        level: 'L2'
        fps: number
        budgetMs: number | null
        maxTableBytes: number
        maxBytesPerFrame: number
        abortable?: boolean
        bake: (dependencies: readonly unknown[], signal: AbortSignal) => PreparedTable | Promise<PreparedTable>
      }
}

const domainIdentityKey = (identity: DomainResultIdentity) =>
  JSON.stringify([identity.instancePath, identity.objectId, identity.resultName])

/** 准备结果按实例及完整输入版本复用；每次采样先求值，再锁定视图并绘制。 */
export function createDomainScheduler(options: { now?: () => number } = {}) {
  const now = options.now ?? (() => performance.now())
  type VersionStamp = {
    key: string
    local: string
    dependencies: readonly VersionStamp[]
    content?: Promise<string>
  }
  const cache = new Map<
    string,
    { stamp: VersionStamp; value: unknown; release?: (value: unknown) => void | Promise<void> }
  >()
  const retirement = createDomainRetirement({
    collectObsolete,
    hasCurrentValue: (value) => [...cache.values()].some((entry) => entry.value === value),
    onClose: () => {
      currentStamps.clear()
      desiredStamps.clear()
    }
  })
  // Version denotes reusable input content. A stamp denotes the lifetime of this selection:
  // selecting A again after B must not revive handles or writes from the first A.
  const currentStamps = new Map<string, VersionStamp>()
  const desiredStamps = new Map<string, VersionStamp>()
  const inFlight = new Map<string, { stamp: VersionStamp; promise: Promise<unknown> }>()
  function dependencyClosure(stamp: VersionStamp) {
    const pending = [...stamp.dependencies]
    const found = new Set<VersionStamp>()
    while (pending.length) {
      const item = pending.pop()!
      if (found.has(item)) continue
      found.add(item)
      for (const dependency of item.dependencies) pending.push(dependency)
    }
    return found
  }
  function isCurrent(stamp: VersionStamp, dependencies = dependencyClosure(stamp)): boolean {
    if (retirement.closed || currentStamps.get(stamp.key) !== stamp) return false
    for (const dependency of dependencies) if (currentStamps.get(dependency.key) !== dependency) return false
    return true
  }
  function stillDesired(stamp: VersionStamp, dependencies = dependencyClosure(stamp)) {
    if (retirement.closed || desiredStamps.get(stamp.key) !== stamp) return false
    for (const dep of dependencies) if (desiredStamps.get(dep.key) !== dep) return false
    return true
  }
  async function shared(
    key: string,
    stamp: VersionStamp,
    run: (holdUntil: (work: Promise<unknown>) => void) => unknown | Promise<unknown>,
    release?: (value: unknown) => void | Promise<void>
  ): Promise<unknown> {
    const dependencies = dependencyClosure(stamp)
    const valid = () => isCurrent(stamp, dependencies) && stillDesired(stamp, dependencies)
    if (!valid()) throw new Error('E_DOMAIN_STALE: ' + key)
    const cached = cache.get(key)
    if (cached?.stamp === stamp) return cached.value
    const running = inFlight.get(key)
    if (running?.stamp === stamp) return running.promise
    const borrowed = new Set<object>()
    for (const dep of dependencies) {
      const entry = cache.get(dep.key)
      if (entry?.stamp === dep && isDomainResource(entry.value)) borrowed.add(entry.value)
    }
    const endBorrow = retirement.borrow(borrowed)
    let cleanup: Promise<unknown> | undefined
    const promise = Promise.resolve()
      .then(() => run((work) => (cleanup = work)))
      .then(async (value) => {
        if (!valid()) {
          const releasing = release && retirement.releaseUnpublished(value, release)
          if (releasing) await releasing
          throw new Error('E_DOMAIN_STALE: ' + key)
        }
        if (retirement.hasReleased(value)) throw new Error('E_DOMAIN_STALE: cannot publish a released result ' + key)
        const previous = cache.get(key)
        const sameResource = previous && isDomainResource(value) && Object.is(previous.value, value)
        if (previous && !sameResource) retirement.retire(previous.value, previous.release)
        const disposer = sameResource ? (previous.release ?? release) : release
        cache.set(key, { stamp, value, ...(disposer ? { release: disposer } : {}) })
        return value
      })
      .finally(async () => {
        if (cleanup) endBorrow(cleanup)
        else await endBorrow(undefined)
      })
    inFlight.set(key, { stamp, promise })
    try {
      return await promise
    } finally {
      if (inFlight.get(key)?.promise === promise) inFlight.delete(key)
    }
  }
  function collectObsolete() {
    // This is called after the host commits new bindings. Retire cached downstream
    // results that still name older inputs, before releasing their upstream resources.
    const obsolete = [...cache].filter(([, entry]) => !isCurrent(entry.stamp))
    const depth = new Map<VersionStamp, number>()
    for (const [, item] of obsolete) depth.set(item.stamp, dependencyClosure(item.stamp).size)
    obsolete.sort(([, a], [, b]) => depth.get(a.stamp)! - depth.get(b.stamp)!)
    for (const [key] of obsolete) cache.delete(key)
    return obsolete.map(([, item]) => item)
  }
  return {
    releaseRetired: retirement.releaseRetired,
    dispose: retirement.dispose,
    async prepare(request: readonly ResolvedDomainNode[]) {
      if (retirement.closed) throw new Error('E_DOMAIN_STALE: scheduler disposed')
      // One request owns one read set. None of the caller's mutable
      // declarations may change the dependencies across an awaited producer.
      const nodes = request.map((node): ResolvedDomainNode => ({
        ...node,
        identity: Object.freeze({ ...node.identity }),
        dependencies: node.dependencies.map((dep) => Object.freeze({ ...dep })),
        window: { ...node.window },
        control: node.control.map((claim) => ({ ...claim })),
        cache: {
          ...node.cache,
          assets: Array.isArray(node.cache?.assets)
            ? node.cache.assets.map((asset) => ({ ...asset }))
            : node.cache?.assets
        },
        execution:
          node.execution.level === 'L1'
            ? { ...node.execution, error: { ...node.execution.error } }
            : { ...node.execution }
      }))
      const claims: Array<{
        scope: string
        owner: string
        objectId: string
        channel: string
        fromSeconds: number
        toSeconds: number
      }> = []
      for (const node of nodes) {
        const owner = domainIdentityKey(node.identity)
        if (
          ![node.identity.instancePath, node.identity.objectId, node.identity.resultName, node.inputVersion].every(
            (value) => typeof value === 'string' && value.length > 0
          ) ||
          !Number.isFinite(node.window.fromSeconds) ||
          !Number.isFinite(node.window.toSeconds) ||
          node.window.toSeconds <= node.window.fromSeconds
        )
          throw new Error('E_DOMAIN_INPUT: invalid identity, version or window ' + owner)
        const context = node.cache
        if (
          !context ||
          !context.units ||
          !context.solverVersion ||
          !(context.seed === null || Number.isSafeInteger(context.seed)) ||
          !(context.stepSeconds === null || (Number.isFinite(context.stepSeconds) && context.stepSeconds > 0)) ||
          !Array.isArray(context.assets) ||
          context.assets.some(
            (asset) =>
              !asset || typeof asset.id !== 'string' || !asset.id || typeof asset.digest !== 'string' || !asset.digest
          ) ||
          new Set(context.assets.map(({ id }) => id)).size !== context.assets.length
        )
          throw new Error('E_DOMAIN_INPUT: incomplete cache context ' + owner)
        for (const claim of node.control) {
          if (
            !claim.objectId ||
            !claim.channel ||
            !['hard', 'soft'].includes(claim.mode) ||
            !Number.isFinite(claim.fromSeconds) ||
            !Number.isFinite(claim.toSeconds) ||
            claim.toSeconds <= claim.fromSeconds
          )
            throw new Error('E_DOMAIN_CONTROL: invalid claim ' + owner)
          if (claim.mode !== 'hard') continue
          const conflict = claims.find(
            (previous) =>
              previous.scope === node.identity.instancePath &&
              previous.owner !== owner &&
              previous.objectId === claim.objectId &&
              previous.channel === claim.channel &&
              previous.fromSeconds < claim.toSeconds &&
              claim.fromSeconds < previous.toSeconds
          )
          if (conflict)
            throw new Error('E_DOMAIN_CONTROL: ' + claim.channel + ' writers ' + conflict.owner + ' and ' + owner)
          claims.push({ scope: node.identity.instancePath, owner, ...claim })
        }
      }
      const ordered: Array<{ node: ResolvedDomainNode; value: unknown; stamp: VersionStamp }> = []
      const resolved = new Map<string, unknown>()
      const stamps = new Map<string, VersionStamp>()
      const pending = new Map(nodes.map((node) => [domainIdentityKey(node.identity), node]))
      if (pending.size !== nodes.length) throw new Error('E_DOMAIN_DUPLICATE: duplicate result identity')

      // Validate and resolve the entire graph before admitting any new versions.
      // Identical requests retain the same stamp, including those not yet ready to run.
      const planned: Array<{
        node: ResolvedDomainNode
        stamp: VersionStamp
        frameWindow?: NonNullable<ReturnType<typeof bakedFrameWindow>>
      }> = []
      const nodesByKey = new Map(pending)
      while (pending.size) {
        let progressed = false
        for (const [key, node] of pending) {
          const dependencyKeys = node.dependencies.map(domainIdentityKey)
          if (dependencyKeys.some((dependency) => !stamps.has(dependency))) continue
          const dependencyStamps = dependencyKeys.map((dependency) => stamps.get(dependency)!)
          if (
            node.execution.level !== 'L1' &&
            dependencyKeys.some((dependency) => nodesByKey.get(dependency)?.execution.level !== 'L0')
          )
            throw new Error(
              'E_DOMAIN_STATIC_DEPENDENCY: ' +
                (node.execution.level === 'L0' ? 'static' : 'baked') +
                ' result depends on sampled result'
            )
          let frameWindow: ReturnType<typeof bakedFrameWindow> = undefined
          if (node.execution.level === 'L2') {
            const execution = node.execution
            const label = node.identity.instancePath + '/' + node.identity.objectId + '/' + node.identity.resultName
            if (
              (execution.budgetMs === null && execution.abortable) ||
              ![
                execution.fps,
                ...(execution.budgetMs === null ? [] : [execution.budgetMs]),
                execution.maxTableBytes,
                execution.maxBytesPerFrame
              ].every((n) => Number.isFinite(n) && n > 0)
            )
              throw new Error('E_DOMAIN_L2_BUDGET: ' + label)
            frameWindow = bakedFrameWindow(node.window.fromSeconds, node.window.toSeconds, execution.fps)
            if (!frameWindow) throw new Error('E_DOMAIN_INPUT: unrepresentable L2 frame window for ' + label)
          } else if (node.execution.level === 'L1') {
            const { error, maxError } = node.execution
            if (
              !error ||
              !Number.isFinite(error.bound) ||
              error.bound < 0 ||
              !Number.isFinite(maxError) ||
              maxError < 0 ||
              error.bound > maxError ||
              !error.unit ||
              !error.reference ||
              !error.metric ||
              !Number.isFinite(error.fromSeconds) ||
              !Number.isFinite(error.toSeconds) ||
              error.fromSeconds > node.window.fromSeconds ||
              error.toSeconds < node.window.toSeconds
            )
              throw new Error(
                'E_DOMAIN_ERROR_BOUND: ' +
                  node.identity.instancePath +
                  '/' +
                  node.identity.objectId +
                  '/' +
                  node.identity.resultName +
                  ' at prepare: requested bound cannot be established'
              )
          }
          const policy =
            node.execution.level === 'L2'
              ? [
                  node.execution.level,
                  node.execution.fps,
                  node.execution.budgetMs,
                  node.execution.maxTableBytes,
                  node.execution.maxBytesPerFrame,
                  node.execution.abortable === true
                ]
              : node.execution.level === 'L1'
                ? [node.execution.level, node.execution.maxError, node.execution.error]
                : [node.execution.level]
          const { units, seed, stepSeconds, solverVersion, assets } = node.cache
          const versionsByAsset = assets
            .map(({ id, digest }) => [id, digest] as const)
            .sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1))
          const local = JSON.stringify([
            policy,
            // An unchanged source can produce different results over a different window.
            [node.window.fromSeconds, node.window.toSeconds],
            node.inputVersion,
            [units, seed, stepSeconds, solverVersion, versionsByAsset]
          ])
          const selected = desiredStamps.get(key)
          const stamp =
            selected?.local === local &&
            selected.dependencies.length === dependencyStamps.length &&
            dependencyStamps.every((dep, i) => selected.dependencies[i] === dep)
              ? selected
              : { key, local, dependencies: dependencyStamps }
          stamps.set(key, stamp)
          planned.push({ node, stamp, ...(frameWindow ? { frameWindow } : {}) })
          pending.delete(key)
          progressed = true
        }
        if (!progressed) throw new Error('E_DOMAIN_DEPENDENCY: missing or cyclic resolved dependency')
      }
      for (const { stamp } of planned) desiredStamps.set(stamp.key, stamp)

      // Activation is separate: an admitted version does not retire the host's
      // existing result while an earlier node is still preparing.
      for (const { node, stamp, frameWindow } of planned) {
        const { key } = stamp
        const dependencies = node.dependencies.map((identity) => resolved.get(domainIdentityKey(identity)))
        if (!stillDesired(stamp)) throw new Error('E_DOMAIN_STALE: superseded prepare for ' + key)
        if (stamp.dependencies.some((dep) => currentStamps.get(dep.key) !== dep))
          throw new Error('E_DOMAIN_STALE: dependency selection changed before ' + key)
        currentStamps.set(key, stamp)
        let value: unknown
        if (node.execution.level === 'L0') {
          const execution = node.execution
          value = await shared(key, stamp, () => execution.prepare(dependencies), execution.release)
        } else if (node.execution.level === 'L2' && frameWindow) {
          const execution = node.execution
          const label = node.identity.instancePath + '/' + node.identity.objectId + '/' + node.identity.resultName
          value = await shared(key, stamp, async (holdUntil) => {
            const started = now()
            const controller = new AbortController()
            let timedOut = false
            let timer: ReturnType<typeof setTimeout> | undefined
            let result: Awaited<ReturnType<typeof execution.bake>>
            try {
              const work = Promise.resolve().then(() => execution.bake(dependencies, controller.signal))
              if (execution.abortable) {
                const deadline = new Promise<never>((_, reject) => {
                  timer = setTimeout(() => {
                    timedOut = true
                    holdUntil(work)
                    controller.abort()
                    reject(new Error('E_DOMAIN_L2_TIMEOUT: ' + label + ' at prepare'))
                  }, execution.budgetMs!)
                })
                result = await Promise.race([work, deadline])
              } else result = await work
            } catch (error) {
              if (timedOut) throw new Error('E_DOMAIN_L2_TIMEOUT: ' + label + ' at prepare', { cause: error })
              throw error
            } finally {
              if (timer !== undefined) clearTimeout(timer)
            }

            if (
              result?.checkpoint &&
              ![result.checkpoint.checkpointBytes, result.checkpoint.replaySteps, result.checkpoint.elapsedMs].every(
                (n) => Number.isFinite(n) && n >= 0
              )
            )
              throw new Error('E_DOMAIN_CHECKPOINT_INPUT: invalid replay record for ' + label)
            const { frames } = frameWindow
            // 已按通道存储的定长表直接读取，避免再展开为双精度二维数组。
            let read: (frame: number) => unknown
            let tableBytes: number
            if (result && 'read' in result) {
              if (
                typeof result.read !== 'function' ||
                !Number.isSafeInteger(result.frames) ||
                result.frames < frames ||
                !Number.isSafeInteger(result.bytes) ||
                result.bytes <= 0 ||
                result.bytes % result.frames !== 0
              )
                throw new Error('E_DOMAIN_L2_NO_TABLE: ' + label + ' at prepare')
              if (result.bytes > execution.maxTableBytes || result.bytes / result.frames > execution.maxBytesPerFrame)
                throw new Error('E_DOMAIN_L2_CAPACITY: ' + label + ' at prepare')
              read = result.read
              tableBytes = result.bytes
            } else {
              const rows = result?.values
              if (
                !Array.isArray(rows) ||
                rows.length === 0 ||
                !Array.isArray(rows[0]) ||
                rows[0].length === 0 ||
                rows.length < frames
              )
                throw new Error('E_DOMAIN_L2_NO_TABLE: ' + label + ' at prepare')
              if (
                rows.some(
                  (row) => !Array.isArray(row) || row.length !== rows[0]!.length || row.some((n) => !Number.isFinite(n))
                )
              )
                throw new Error('E_DOMAIN_L2_NO_TABLE: invalid table for ' + label)
              if (
                rows[0]!.length * BYTES_PER_VALUE > execution.maxBytesPerFrame ||
                rows.length * rows[0]!.length * BYTES_PER_VALUE > execution.maxTableBytes
              )
                throw new Error('E_DOMAIN_L2_CAPACITY: ' + label + ' at prepare')
              const baked = bakeBounded({
                id: label,
                values: rows.map((row) => [...row]),
                maxBytesPerFrame: execution.maxBytesPerFrame,
                maxTableBytes: execution.maxTableBytes
              })
              read = (frame) => baked.values[frame]?.slice()
              tableBytes = baked.bytes
            }
            const elapsed = now() - started
            if (
              !Number.isFinite(elapsed) ||
              elapsed < 0 ||
              (execution.budgetMs !== null && elapsed > execution.budgetMs)
            )
              throw new Error('E_DOMAIN_L2_TIMEOUT: ' + label + ' at prepare')
            return {
              read,
              indexAt: frameWindow.indexAt,
              elapsedMs: elapsed,
              tableBytes,
              ...(result.checkpoint ? { checkpoint: { ...result.checkpoint } } : {})
            }
          })
        }
        resolved.set(key, value)
        ordered.push({ node, value, stamp })
      }
      // A stamp reserves the requested lifetime synchronously above. Hash
      // only local inputs plus ordered upstream identifiers and bounded
      // digests; hashing never admits an older async request.
      const encoder = new TextEncoder()
      for (const { stamp } of ordered) {
        stamp.content ??= Promise.all(
          stamp.dependencies.map(async (dependency) => [dependency.key, await dependency.content!])
        ).then(async (dependencies) => {
          const bytes = encoder.encode(JSON.stringify([stamp.local, dependencies]))
          const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
          return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
        })
      }
      const versions = new Map(
        await Promise.all(ordered.map(async ({ stamp }) => [stamp.key, await stamp.content!] as const))
      )
      function assertCurrent() {
        if (retirement.closed || ordered.some(({ stamp }) => !isCurrent(stamp)))
          throw new Error('E_DOMAIN_STALE: prepared result no longer matches current input')
      }
      assertCurrent()
      if (ordered.some(({ stamp }) => !stillDesired(stamp)))
        throw new Error('E_DOMAIN_STALE: newer preparation admitted before delivery')
      return {
        records: ordered
          .filter(({ node }) => node.execution.level === 'L2')
          .map(({ node, value }) => {
            const execution = node.execution as Extract<ResolvedDomainNode['execution'], { level: 'L2' }>
            const baked = value as {
              elapsedMs: number
              tableBytes: number
              checkpoint?: { checkpointBytes: number; replaySteps: number; elapsedMs: number }
            }
            const consumers = ordered
              .filter(({ node: other }) =>
                other.dependencies.some(
                  (dependency) => domainIdentityKey(dependency) === domainIdentityKey(node.identity)
                )
              )
              .map(({ node: other }) => other.identity)
            return {
              identity: node.identity,
              inputVersion: node.inputVersion,
              consumers,
              level: 'L2' as const,
              budgetMs: execution.budgetMs,
              elapsedMs: baked.elapsedMs,
              tableBytes: baked.tableBytes,
              stage: 'prepare' as const,
              ...(baked.checkpoint ? { checkpoint: { ...baked.checkpoint } } : {})
            }
          }),
        identities: ordered.map(({ node }) => node.identity),
        versionOf(identity: DomainResultIdentity) {
          return versions.get(domainIdentityKey(identity))
        },
        readPrepared(identity: DomainResultIdentity): unknown {
          const key = domainIdentityKey(identity)
          const item = ordered.find(({ node }) => domainIdentityKey(node.identity) === key)
          if (!item || item.node.execution.level !== 'L0')
            throw new Error('E_DOMAIN_PREPARED: not a static result ' + key)
          assertCurrent()
          return item.value
        },
        sample<T, U>(
          seconds: number,
          lockView: (values: readonly unknown[]) => T,
          draw: (view: T) => U,
          activeOnly = false
        ): U {
          assertCurrent()
          if (
            !Number.isFinite(seconds) ||
            (!activeOnly &&
              ordered.some(({ node }) => seconds < node.window.fromSeconds || seconds >= node.window.toSeconds))
          )
            throw new Error('E_DOMAIN_TIME: sample outside result window')
          const sampled = new Map<string, unknown>()
          const values = ordered.map(({ node, value }) => {
            if (activeOnly && (seconds < node.window.fromSeconds || seconds >= node.window.toSeconds)) return undefined
            const refuse = (code: string, why: string, alternative: string, cause?: unknown): never => {
              const { instancePath, objectId, resultName } = node.identity
              throw Object.assign(
                new RefuseError(code, {
                  what: instancePath + '/' + objectId + '/' + resultName + ' at ' + seconds + 's',
                  why,
                  alternatives: [alternative]
                }),
                { code, cause }
              )
            }
            if (node.dependencies.some((identity) => !sampled.has(domainIdentityKey(identity))))
              refuse(
                'E_DOMAIN_TIME',
                'dependency outside result window',
                'align the active windows of the consumer and producer'
              )
            let result: unknown
            if (node.execution.level === 'L1') {
              try {
                result = node.execution.query(
                  seconds,
                  node.dependencies.map((identity) => sampled.get(domainIdentityKey(identity)))
                )
              } catch (error) {
                refuse('E_DOMAIN_SAMPLE', String(error), 'check the input and active dependencies', error)
              }
            } else if (node.execution.level === 'L2') {
              const table = value as {
                read: (frame: number) => unknown
                indexAt: (seconds: number) => number | undefined
              }
              const index = table.indexAt(seconds)
              if (index === undefined)
                return refuse(
                  'E_DOMAIN_L2_SUBFRAME',
                  'the baked table only stores integer frames',
                  'seek to a whole frame'
                )
              let row: unknown
              try {
                row = table.read(index)
              } catch (error) {
                refuse('E_DOMAIN_SAMPLE', String(error), 'verify the baked table was built for this input', error)
              }
              if (!row)
                refuse('E_DOMAIN_L2_NO_TABLE', 'missing frame ' + index, 'check the table covers the active window')
              result = row
            } else result = value
            sampled.set(domainIdentityKey(node.identity), result)
            return result
          })
          return draw(lockView(values))
        }
      }
    }
  }
}
