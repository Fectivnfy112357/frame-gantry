import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256Hex } from '@framegantry/schema'
import type { DeliveryChecks } from '@framegantry/schema/internal'

export function verdictFile(
  dir: string,
  identity: object,
  ruleId: string,
  actual: unknown,
  error?: unknown
): DeliveryChecks['verdicts'][number] {
  const status =
    error === undefined ? 'pass' : (error as { code?: string })?.code === 'ENOENT' ? 'needs-evidence' : 'block'
  const evidence = join(dir, ruleId + '.json')
  const body = JSON.stringify({
    ...identity,
    ruleId,
    status,
    actual,
    ...(error === undefined ? {} : { error: String(error) })
  })
  writeFileSync(evidence, body, { flag: 'wx' })
  return { ruleId, status, evidence, sha256: sha256Hex(body) }
}
