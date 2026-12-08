/** 注意：本仓测试用 node --experimental-strip-types 直跑 TS（strip-only），
 *  因此全程禁用 TS 参数属性（constructor(readonly x)）、enum 与 namespace。 */
export type ErrorCode =
  | 'E_PROJECT_SHAPE'
  | 'E_SCHEMA_UNKNOWN_FIELD'
  | 'E_SPAWN'
  | 'E_DISK'
  | 'E_CAPTURE_MODE_UNSPECIFIED'
  | 'E_ESTIMATE_AS_RESULT'
  | 'E_RESCAN'

export class SdkError extends Error {
  code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'SdkError'
    this.code = code
  }
}

/** F3：不支持的模式/环境。必须携带「不支持什么 + 为什么 + 可选替代」三段。 */
export class RefuseError extends Error {
  reason: string
  detail: { what: string; why: string; alternatives: string[] }
  constructor(reason: string, detail: { what: string; why: string; alternatives: string[] }) {
    super(
      reason + ': ' + detail.what + ' | because: ' + detail.why + ' | alternatives: ' + detail.alternatives.join(' / ')
    )
    this.name = 'RefuseError'
    this.reason = reason
    this.detail = detail
  }
}

export class InternalError extends Error {
  reason: string
  constructor(reason: string, message: string) {
    super(message)
    this.name = 'InternalError'
    this.reason = reason
  }
}
