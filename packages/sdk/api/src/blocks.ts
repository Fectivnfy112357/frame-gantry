import type { GateVerdict, GateId } from '@framegantry/schema'

/**
 * 两类 block（B3）。
 *
 * - **hard**：输入构造不出来（缺资产、Project 非法、组件解析不到、门自己崩了）。
 *   这类的不出帧、非 0 退出——出帧只会产出一份「看起来能发」的假产物。
 * - **constructible**：A/B 段的静态检查不通过，但画面仍然构造得出来（lint、槽位名、
 *   主题纪律、规模预算…）。这类照常出片，并把 `status` 记 `unverified`：
 *   「这种片子可以拿去评，但不能拿去发」。
 *
 * 默认是 **hard（fail-closed）**：没登记过的规则一律不放行。反过来（未知即放行）会让
 * 新增一条阻断判据的那天，出片路径悄悄绕开它。
 */
export type BlockClass = 'hard' | 'constructible'

/** 硬错误的门：这些门 block 时，画面根本构造不出来。 */
const HARD_GATES = new Set<string>(['G1', 'G4', 'G5'])

/** 硬错误的规则特征（跨门出现的资源/编译类错误）。 */
const HARD_RULE_MARKERS = ['ASSET-', 'GATE-CRASH', 'COMP-NOTFOUND', 'COMP-SCHEMA', 'PROJECT-', 'COMPILE-']

/** 明确登记为「可构造候选」的 A/B 静态检查（其余一律 hard）。 */
const CONSTRUCTIBLE_RULES = [
  'G2/', // 槽位名/长度
  'G3/', // 主题纪律（仍能画，只是越权读 token）
  'G6/', // 宿主结构标记缺失（宿主会自己补 best-effort）
  'G7/', // lint
  'G9/', // 引用与声明一致性
  'G10/', // 规模与预算
  'G11/' // 环境开关
]

export function classifyBlock(v: GateVerdict): BlockClass {
  if (v.status !== 'block') return 'constructible'
  if (HARD_GATES.has(v.gateId)) return 'hard'
  for (const marker of HARD_RULE_MARKERS) if (v.ruleId.includes(marker)) return 'hard'
  for (const prefix of CONSTRUCTIBLE_RULES) if (v.ruleId.startsWith(prefix)) return 'constructible'
  return 'hard'
}

export function partitionBlocks(
  verdicts: readonly GateVerdict[],
  forcedIds: ReadonlySet<GateId>
): { hard: GateVerdict[]; constructible: GateVerdict[] } {
  const hard: GateVerdict[] = []
  const constructible: GateVerdict[] = []
  for (const v of verdicts) {
    if (v.status !== 'block' || forcedIds.has(v.gateId)) continue
    if (classifyBlock(v) === 'hard') hard.push(v)
    else constructible.push(v)
  }
  return { hard, constructible }
}
