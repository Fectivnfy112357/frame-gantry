import type { DomainContact, Vec3 } from '@framegantry/schema'

/** 按身份而不是宿主地区设置给同刻事件稳定排序。 */
export function compareDomainContacts(a: DomainContact, b: DomainContact): number {
  const text = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)
  return (
    a.seconds - b.seconds ||
    text(a.subjectId, b.subjectId) ||
    text(a.partId, b.partId) ||
    text(a.surfaceId, b.surfaceId) ||
    text(a.kind, b.kind) ||
    a.crossingIndex - b.crossingIndex
  )
}

export interface WaterContactSource {
  readonly version: string
  isInitialOverlap(event: DomainContact): boolean
}

const waterSourceScopes = new WeakMap<WaterContactSource, { scope: string; version: string }>()

const eventKey = (event: DomainContact) =>
  JSON.stringify([event.subjectId, event.partId, event.surfaceId, event.kind, event.crossingIndex])
const eventValue = (event: DomainContact) =>
  JSON.stringify([event.seconds, event.worldPoint, event.worldNormal, event.relativeVelocity])

/** Same owning instance and crossing is one fact, not another splash or wave on retry. */
export function waterEventLedger() {
  const versions = new Map<string, string>()
  const accepted = new Map<string, string>()
  return {
    admit(
      source: WaterContactSource,
      contact: DomainContact,
      wake?: { emissionIndex: number; seconds: number; worldPoint: Vec3; relativeVelocity: Vec3 }
    ) {
      const origin = waterSourceScopes.get(source)
      if (!origin) throw new Error('E_WATER_EVENT_ORIGIN: missing bound source')
      const initial = source.isInitialOverlap(contact)
      // One prepared track version owns each scoped subject/part/surface.
      // Even non-overlapping event IDs may mix a superseded prefix with a
      // new tail. Check the track before consumer time/footprint filtering.
      const track = JSON.stringify([origin.scope, contact.subjectId, contact.partId, contact.surfaceId])
      const version = versions.get(track)
      if (version !== undefined && version !== origin.version)
        throw new Error('E_WATER_EVENT_CONFLICT: incompatible versions of the same contact track')
      const key = JSON.stringify([track, contact.kind, contact.crossingIndex, wake?.emissionIndex ?? 0])
      const value = JSON.stringify([
        eventValue(contact),
        wake ? [wake.seconds, wake.worldPoint, wake.relativeVelocity] : null
      ])
      const previous = accepted.get(key)
      if (previous !== undefined && previous !== value)
        throw new Error('E_WATER_EVENT_CONFLICT: incompatible candidates for the same event identity')
      if (version === undefined) versions.set(track, origin.version)
      if (previous === undefined) accepted.set(key, value)
      return { scope: origin.scope, initial, duplicate: previous !== undefined }
    }
  }
}

export function compareWaterEmissions(
  a: { seconds: number; contact: DomainContact; scope: string; emissionIndex: number },
  b: { seconds: number; contact: DomainContact; scope: string; emissionIndex: number }
): number {
  return (
    a.seconds - b.seconds ||
    compareDomainContacts(a.contact, b.contact) ||
    (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0) ||
    a.emissionIndex - b.emissionIndex
  )
}

/** Internal source validation shared by analytic and piecewise horizontal-plane producers. */
export function waterContactProvenance(
  trackInput: string,
  contacts: readonly DomainContact[],
  initial?: DomainContact
) {
  const byKey = new Map(contacts.map((event) => [eventKey(event), event]))
  function contactSource(scope: string) {
    if (typeof scope !== 'string' || !scope) throw new Error('E_WATER_EVENT_ORIGIN: missing source scope')
    return bindContactSource(scope, JSON.stringify([scope, trackInput]))
  }
  function bindContactSource(scope: string, version: string) {
    if (typeof scope !== 'string' || !scope || version !== JSON.stringify([scope, trackInput]))
      throw new Error('E_WATER_EVENT_ORIGIN: missing or stale source version')
    const source = Object.freeze({
      version,
      isInitialOverlap(event: DomainContact): boolean {
        if (!event || typeof event !== 'object') throw new Error('E_WATER_EVENT_ORIGIN: missing event')
        const found = byKey.get(eventKey(event))
        if (!found || eventValue(found) !== eventValue(event))
          throw new Error('E_WATER_EVENT_ORIGIN: event not found in source version')
        return initial !== undefined && eventKey(found) === eventKey(initial)
      }
    })
    waterSourceScopes.set(source, { scope, version })
    return source
  }
  return { contactSource, bindContactSource }
}
