import { MANIFEST_FIELDS, MANIFEST_OPTIONAL_FIELDS, GRANULARITIES } from '@framegantry/schema'
import type { ComponentManifest, InputSpec, Granularity } from '@framegantry/schema'

export interface ManifestViolation {
  ruleId: string
  field: string
  message: string
}

/**
 * G4① / G25①：18 字段齐全 + 枚举合法（纯函数，无 I/O）。
 * 「齐全」只对必填集合成立：layout/slots 是 1.2.0 的可选字段，缺省由迁移补，
 * 一并按必填核会把 1.1.0 的存量清单全判红（判据未变，变的是字段集合的可选性）。
 */
export function checkManifestFields(m: Record<string, unknown>): ManifestViolation[] {
  const out: ManifestViolation[] = []
  const optional = new Set<string>(MANIFEST_OPTIONAL_FIELDS)
  for (const f of MANIFEST_FIELDS) {
    if (optional.has(f)) continue
    if (!(f in m)) out.push({ ruleId: 'G4/COMP-SCHEMA', field: f, message: 'missing required field ' + f })
  }
  const g = m.granularity
  if (typeof g === 'string' && !(GRANULARITIES as ReadonlyArray<string>).includes(g)) {
    out.push({ ruleId: 'G4/COMP-SCHEMA', field: 'granularity', message: 'not one of the 8 granularities: ' + g })
  }
  return out
}

/** 码点数，不是 String.length（§4.3 G2 的设计决定）。 */
export function codePointLength(s: string): number {
  return [...s].length
}

/** G2：槽位与 inputs 的逐项裁决。溢出不得截断后继续。 */
export function checkInputs(
  inputs: InputSpec[],
  slots: Record<string, unknown> | undefined,
  instancePath: string
): ManifestViolation[] {
  const out: ManifestViolation[] = []
  const vals = slots ?? {}
  for (const spec of inputs) {
    const v = vals[spec.name]
    const field = 'inputs[' + spec.name + ']'
    if (v === undefined || v === null) {
      if (spec.required) out.push({ ruleId: 'G2/SLOT-REQUIRED', field, message: 'missing required slot ' + spec.name })
      continue
    }
    switch (spec.type) {
      case 'text': {
        if (typeof v !== 'string') {
          out.push({ ruleId: 'G2/SLOT-TYPE', field, message: 'expected string' })
          break
        }
        if (spec.maxLength !== undefined && codePointLength(v) > spec.maxLength) {
          out.push({
            ruleId: 'G2/SLOT-MAXLEN',
            field,
            message: 'length ' + codePointLength(v) + ' (code points) > ' + spec.maxLength
          })
        }
        break
      }
      case 'number': {
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          out.push({ ruleId: 'G2/SLOT-TYPE', field, message: 'expected finite number' })
          break
        }
        if (spec.range && (v < spec.range[0] || v > spec.range[1])) {
          out.push({
            ruleId: 'G2/SLOT-RANGE',
            field,
            message: v + ' outside [' + spec.range[0] + ',' + spec.range[1] + ']'
          })
        }
        break
      }
      case 'series': {
        if (!Array.isArray(v)) {
          out.push({ ruleId: 'G2/SLOT-TYPE', field, message: 'expected array' })
          break
        }
        if (spec.maxItems !== undefined && v.length > spec.maxItems) {
          out.push({ ruleId: 'G2/SLOT-MAXITEMS', field, message: v.length + ' items > ' + spec.maxItems })
        }
        break
      }
      case 'enum': {
        if (typeof v !== 'string' || !(spec.enum ?? []).includes(v)) {
          out.push({ ruleId: 'G2/SLOT-ENUM', field, message: String(v) + ' not in enum' })
        }
        break
      }
      case 'color-role': {
        if (typeof v !== 'string') out.push({ ruleId: 'G2/SLOT-TYPE', field, message: 'expected token string' })
        break
      }
      default: {
        if (v === undefined) out.push({ ruleId: 'G2/SLOT-TYPE', field, message: 'unsupported input type ' + spec.type })
      }
    }
  }
  void instancePath
  return out
}

/** G4③：父的 children.allowedGranularity 必须含子的 granularity；atom 只能当叶子。 */
export function checkNesting(parent: ComponentManifest, childGranularity: Granularity): ManifestViolation[] {
  const out: ManifestViolation[] = []
  const allowed = parent.children?.allowedGranularity ?? []
  if (!allowed.includes(childGranularity)) {
    out.push({
      ruleId: 'G4/COMP-NESTING',
      field: 'children.allowedGranularity',
      message: parent.id + ' does not allow ' + childGranularity
    })
  }
  return out
}

/** G20⑤ / G25③：acceptance 的采样区必须有 expect；notJudged 必须有 reason。 */
export function checkAcceptance(m: ComponentManifest): ManifestViolation[] {
  const out: ManifestViolation[] = []
  for (const [i, r] of (m.acceptance.colorDeviation?.sampleRegions ?? []).entries()) {
    if (!r.expect)
      out.push({
        ruleId: 'G20/COL-NOTJUDGED-MISSING',
        field: 'sampleRegions[' + i + ']',
        message: 'region has no expect'
      })
    else if (r.expect.kind === 'notJudged' && !r.expect.reason) {
      out.push({
        ruleId: 'G20/COL-NOTJUDGED-REASON',
        field: 'sampleRegions[' + i + '].expect',
        message: 'notJudged requires reason'
      })
    }
  }
  return out
}
