import type { Entry, GateId } from '@framegantry/schema'
import { GATE_IDS, stageGateIds } from './registry.ts'

const RENDER_STAGES = ['A', 'B', 'C', 'M'] as const
const ALL_STAGES = ['A', 'B', 'C', 'M', 'P', 'PUB'] as const

function inRegistryOrder(ids: readonly GateId[]): GateId[] {
  const selected = new Set(ids)
  return GATE_IDS.filter((id) => selected.has(id))
}

/** 用户入口到计划 gate 集合的唯一映射；退役门不因编号存在而重新进入清单。 */
export function gatesForEntry(entry: Entry): GateId[] {
  if (entry === 'declare') return ['G1', 'G2', 'G3']
  if (entry === 'render') return inRegistryOrder(RENDER_STAGES.flatMap((stage) => stageGateIds(stage)))
  if (entry === 'full') return inRegistryOrder(ALL_STAGES.flatMap((stage) => stageGateIds(stage)))
  return inRegistryOrder([...stageGateIds('A'), 'G11'])
}
