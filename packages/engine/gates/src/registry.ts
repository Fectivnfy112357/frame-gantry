import type { GateId, GateStage } from '@framegantry/schema'
import type { Gate } from './index.ts'

/** 29 道门：G1–G12、G14、G15、G17–G31。G13/G16 编号保留不复用。 */
export const GATE_IDS: GateId[] = [
  'G1',
  'G2',
  'G3',
  'G4',
  'G5',
  'G6',
  'G7',
  'G8',
  'G9',
  'G10',
  'G11',
  'G12',
  'G14',
  'G15',
  'G17',
  'G18',
  'G19',
  'G20',
  'G21',
  'G22',
  'G23',
  'G24',
  'G25',
  'G26',
  'G27',
  'G28',
  'G29',
  'G30',
  'G31'
]

/**
 * §4.2 的「段」列：每个 stage 归属哪些 gateId。G11 拆三段（a/c 在 B、b 在 C），
 * 所以同一 gateId 可以出现在多个 stage —— 合成 not-implemented 时必须按段算，
 * 否则 G11a 缺实现会被误报成 G11b 也缺。
 */
export const STAGE_GATE_IDS: Record<GateStage, GateId[]> = {
  A: ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G9', 'G10'],
  B: ['G11'],
  C: ['G8', 'G11'],
  M: ['G12', 'G14', 'G15'],
  // 2026-12-08 裁决：G22（复现比对）与 G24（请求白名单）退出交付链路，不再进入任何段
  P: ['G17', 'G18', 'G19', 'G20', 'G21', 'G23'],
  // 2026-12-08 裁决：G26（许可准入）退役——资产不需要许可信息。编号保留，不进入任何段。
  PUB: ['G25', 'G27', 'G28', 'G29', 'G30', 'G31']
}

/** 顺序：段内按 GATE_IDS 声明顺序（§4.1）。 */
export function stageGateIds(stage: GateStage): GateId[] {
  const allowed = STAGE_GATE_IDS[stage]
  return GATE_IDS.filter((id) => allowed.includes(id))
}

/** D5〔建议默认〕：--force 允许但强制留痕（forcedGates 进 fingerprint、status 降 unverified）。
 *  裁「CI 禁止」时把这里改成 false，并在 cli 层拒绝 --force（单点）。 */
export const allowForce = true

const registered: Gate[] = []

export function registerGate(g: Gate): void {
  registered.push(g)
}

export function gatesForStage(stage: GateStage): Gate[] {
  return registered.filter((g) => g.stage === stage).sort((a, b) => GATE_IDS.indexOf(a.id) - GATE_IDS.indexOf(b.id))
}

export function allRegistered(): Gate[] {
  return [...registered]
}

/** 某段里已实现的 gateId 集合（用于合成 not-implemented）。 */
export function implementedGateIds(stage: GateStage): Set<GateId> {
  return new Set(gatesForStage(stage).map((g) => g.id))
}
