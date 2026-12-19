import { RefuseError } from '@framegantry/schema/internal/errors'

const exposureScopes = ['scene', 'figure', 'layer'] as const
export type ExposureScope = (typeof exposureScopes)[number]
const styleScopes = [...exposureScopes, 'label', 'subtitle'] as const
export type StyleScope = (typeof styleScopes)[number]
export type ColorWritePoint = Readonly<{
  id: string
  scope: ExposureScope
  stage: 'composite-pass' | 'material-pass'
  colorSpaceAfter: 'srgb'
}>

function refuse(where: string, why: string): never {
  throw new RefuseError('E_DOMAIN_COLOR_SCOPE', {
    what: where,
    why,
    alternatives: ['declare one explicit color writer for the intended scope']
  })
}

export function validateStyleScope(
  value: { scope: StyleScope; gamut: 'srgb' | 'linear-bt709'; amount: number },
  owner: string
) {
  if (!value || !styleScopes.includes(value.scope)) refuse(owner, 'missing or unknown style scope')
  if (!['srgb', 'linear-bt709'].includes(value.gamut)) refuse(owner, 'unknown working gamut')
  if (!Number.isFinite(value.amount) || value.amount < 0 || value.amount > 1)
    refuse(owner, 'style amount must lie in [0,1]')
  return { ...value }
}

/**
 * A registry belongs to one image pipeline; per-sample receipts belong to its actual draws.
 * It performs no tone mapping, and marking a write is part of invoking its real consumer.
 */
export function createColorWrites() {
  const writers = new Map<string, ColorWritePoint>()
  const scopes = new Map<ExposureScope, string>()
  function register(point: ColorWritePoint) {
    if (!point?.id || !exposureScopes.includes(point.scope))
      refuse(point?.id || 'color write', 'missing writer or scope')
    if (point.colorSpaceAfter !== 'srgb' || !['composite-pass', 'material-pass'].includes(point.stage))
      refuse(point.id, 'writer must declare the actual supported pass and its output encoding')
    if (writers.has(point.id)) refuse(point.id, 'duplicate writer id')
    const prior = scopes.get(point.scope)
    if (prior) refuse(point.scope, 'conflicting writers ' + prior + ', ' + point.id)
    writers.set(point.id, Object.freeze({ ...point }))
    scopes.set(point.scope, point.id)
  }
  function writer(scope: ExposureScope) {
    const id = scopes.get(scope)
    return id === undefined ? undefined : writers.get(id)
  }
  function beginSample() {
    const declared = new Map(writers)
    const applied = new Set<string>()
    function apply<T>(id: string, stage: ColorWritePoint['stage'], write: () => T): T {
      const writer = declared.get(id)
      if (!writer || writer.stage !== stage) refuse(id, 'no such writer in this pass')
      if (applied.has(id)) refuse(id, 'color already written for this sample')
      applied.add(id)
      try {
        return write()
      } catch (error) {
        applied.delete(id)
        throw error
      }
    }
    return {
      apply,
      report: () => [...declared.values()].map((point) => ({ ...point, applied: applied.has(point.id) }))
    }
  }
  return { register, writer, beginSample }
}
