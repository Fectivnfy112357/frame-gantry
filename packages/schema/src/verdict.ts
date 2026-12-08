export type GateId =
  | 'G1'
  | 'G2'
  | 'G3'
  | 'G4'
  | 'G5'
  | 'G6'
  | 'G7'
  | 'G8'
  | 'G9'
  | 'G10'
  | 'G11'
  | 'G12'
  | 'G14'
  | 'G15'
  | 'G17'
  | 'G18'
  | 'G19'
  | 'G20'
  | 'G21'
  | 'G22'
  | 'G23'
  | 'G24'
  | 'G25'
  | 'G26'
  | 'G27'
  | 'G28'
  | 'G29'
  | 'G30'
  | 'G31'
// G13/G16 不在联合里：已并入 G11c/G4，编号不复用（架构 7.2）。构造 'G13' 是类型错误。

export type GateStatus = 'pass' | 'warn' | 'block' | 'not-implemented' | 'needs-threshold' | 'needs-evidence'

export type InputTrust = 'B' | 'S' | 'X' | 'D'
export type GateStage = 'A' | 'B' | 'C' | 'M' | 'P' | 'PUB'
export type FailSemantic = 'F1' | 'F2' | 'F3' | 'F4'
export type ObjectKind =
  'project' | 'component' | 'instance' | 'asset' | 'frame-range' | 'media' | 'env' | 'gate' | 'contract'

export interface GateVerdict {
  gateId: GateId
  ruleId: string
  status: GateStatus
  inputTrust?: InputTrust[]
  objectKind: ObjectKind
  objectId: string
  field?: string
  current?: string
  limit?: string
  remediation?: string
  evidence?: string
  measuredBy?: string
  stage: GateStage
  durationMs?: number
  semantic: FailSemantic
}

export type GateError = GateVerdict & {
  status: 'block' | 'needs-threshold' | 'needs-evidence'
}

/** 不可通过的门禁状态（§2.1：status==='qualified' 时不得存在）。 */
export const NON_PASS_STATUSES: ReadonlyArray<GateStatus> = ['not-implemented', 'needs-threshold', 'needs-evidence']

/** warn 封闭白名单（UT-GATE-05）。每一项写明为什么它不影响承诺边界。 */
export const WARN_RULE_WHITELIST: Readonly<Record<string, string>> = {
  'G7/LINT-WARN-GPU-STALL': 'SwiftShader 的 ReadPixels 停顿只影响耗时，不影响像素',
  'G7/LINT-WARN-PCF': 'three@0.187.0 的 PCFSoftShadowMap 弃用告警只影响 API 未来可用性',
  'G7/LINT-WARN-FAVICON': 'favicon 404 不进入帧像素',
  'G7/LINT-CROSSWARN': '编译器自报与 L4 自跑 lint 的差异，裁决以 L4 为准',
  'G8/READY-RESOURCE-PENDING': '主判据（fonts/__ready/img）已独立成立，pending 只是辅助信号',
  'G12/LOG-GPU-STALL': '只告警，像素已由 G18/G20 判（G22 已于 2026-12-08 退役）',
  'G12/LOG-PCF': 'three@0.187.0 的弃用警告只影响未来 API 可用性，不改变本次像素',
  'G18/BLK-NEAR-LIMIT': '黑场长度到达阈值 80% 但尚未越界，先告警以便提前发现',
  'G18/DFR-NEAR-LIMIT': '死帧重复数到达声明上限 80% 但尚未越界，先告警以便提前发现',
  'G19/CUT-WITHIN-TOLERANCE': '切点错位落在调用者声明的容差内，不改变「切点已声明」这一结论',
  'G19/CUT-KIND-MISMATCH': 'dissolve 区间内声明了 hard，只是类型不一致，不判切点缺失',
  'G24/REQ-UNDECLARED': 'v1 默认只告警（严格模式升 block）',
  'G24/REQ-SOURCE-DIVERGE': '两个采集来源读到的请求集合不同；以服务器访问日志为权威，差异本身不构成内容不合格',
  'G29/OVERRIDE-NO-REASON': '主题 override 缺 reason 是留痕缺陷，架构 6.5 定为记录项而非阻断项'
}
