import { digestOf } from '../digest.ts'

export type DeliveryChecks = {
  runId: string
  deliveryId: string
  receiptDigest: string
  verdicts: { ruleId: string; status: 'pass' | 'block' | 'needs-evidence'; evidence: string; sha256: string }[]
}

export type RevisionChecks = {
  protectedFiles: { path: string; sha256: string }[]
  revisionDigest: string
  beforeDigest: string
  afterDigest: string
  beforeRunId: string
  afterRunId: string
  protectionDigest: string
  verdicts: DeliveryChecks['verdicts']
}

// 同一进程交接时认领原件。跨进程复核走运行端的持久化证据，不把反序列化对象当作本次签发。
function issuance<T extends object>() {
  const issued = new WeakMap<T, string>()
  return {
    issue(value: T) {
      issued.set(value, digestOf(value))
      return value
    },
    has(value: T) {
      return issued.has(value) && issued.get(value) === digestOf(value)
    }
  }
}
export const { issue: issueDeliveryChecks, has: hasIssuedDeliveryChecks } = issuance<DeliveryChecks>()
export const { issue: issueRevisionChecks, has: hasIssuedRevisionChecks } = issuance<RevisionChecks>()
