import { SdkError, validateProject } from '@framegantry/schema'
import type { Project } from '@framegantry/schema'

/** S0：浅校验（必填存在、类型正确、枚举合法）。深度校验在 G1–G4。 */
export function defineProject(input: unknown): Project {
  const r = validateProject(input)
  if (!r.ok) {
    const first = r.errors[0]
    throw new SdkError(
      'E_PROJECT_SHAPE',
      'project shape invalid at ' + (first?.instancePath ?? '/') + ': ' + (first?.message ?? 'unknown')
    )
  }
  return input as Project
}
