import type { WakeSample } from './wake.ts'
import type { DomainContact, Vec3 } from '@framegantry/schema'
import { compareWaterEmissions, waterEventLedger, type WaterContactSource } from '../motion/contact-replay.ts'
import { fail } from '../validate.ts'

/** Existing water-shader life; this is not a new authoring budget. */
export const WATER_WAVE_LIFE_SECONDS = 4

/**
 * Skip the expired prefix of a source-time-sorted timeline. Compare the age
 * directly so the rendering predicate and search agree at the half-open end
 * even when subtracting the cutoff from the playhead would round differently.
 */
export function firstLiveWaterWave(entries: readonly { seconds: number }[], seconds: number): number {
  let lo = 0
  let hi = entries.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (seconds - entries[mid]!.seconds >= WATER_WAVE_LIFE_SECONDS) lo = mid + 1
    else hi = mid
  }
  return lo
}

type WaveSources = readonly {
  contacts: readonly DomainContact[]
  wakes: readonly WakeSample[]
  source: WaterContactSource
}[]

// Admission is based on the final producer's event identity, not on any visible wave count.
export function prepareWaterWaves(
  waveSources: WaveSources | undefined,
  locate: (emission: { worldPoint: Vec3; seconds: number }) => readonly [number, number] | null
) {
  if (
    waveSources &&
    (!Array.isArray(waveSources) ||
      waveSources.some(
        (group: WaveSources[number]) =>
          !group ||
          !Array.isArray(group.contacts) ||
          !Array.isArray(group.wakes) ||
          typeof group.source?.isInitialOverlap !== 'function' ||
          group.contacts.some((contact: DomainContact) => !contact || typeof contact !== 'object') ||
          group.wakes.some(
            (wake: WakeSample) =>
              !wake ||
              typeof wake !== 'object' ||
              !wake.contact ||
              !Number.isSafeInteger(wake.emissionIndex) ||
              wake.emissionIndex < 1
          )
      ))
  )
    fail('E_SCENE_SHAPE', '/waveSources', 'expected version-bound contact and wake lists')
  const ledger = waterEventLedger()
  const groups: WaveSources = waveSources ?? []
  const admitted: { source: WaterContactSource; contacts: DomainContact[] }[] = []
  const waterPositions = new Map<DomainContact, readonly [number, number] | null>()
  const contactPoint = (contact: DomainContact) => {
    const mapped = waterPositions.get(contact)
    if (mapped !== undefined) return mapped
    const point = locate(contact)
    if (point && !point.every(Number.isFinite)) fail('E_SCENE_SHAPE', '/waveSources', 'unrepresentable local contact')
    waterPositions.set(contact, point)
    return point
  }
  const candidates = groups
    .flatMap(({ contacts, wakes, source }) => {
      const distinct: DomainContact[] = []
      admitted.push({ source, contacts: distinct })
      const impacts = contacts.flatMap((contact) => {
        const { initial, duplicate, scope } = ledger.admit(source, contact)
        if (!duplicate) distinct.push(contact)
        return contact.kind === 'enter' && !initial && !duplicate
          ? [
              {
                contact,
                scope,
                emissionIndex: 0,
                seconds: contact.seconds,
                worldPoint: contact.worldPoint,
                relativeVelocity: contact.relativeVelocity
              }
            ]
          : []
      })
      const emissions = wakes.flatMap((wake) => {
        const { duplicate, scope } = ledger.admit(source, wake.contact, wake)
        return duplicate ? [] : [{ ...wake, scope }]
      })
      return [...impacts, ...emissions]
    })
    .sort(compareWaterEmissions)
  for (const e of candidates) {
    if (
      !e?.contact?.surfaceId ||
      !e.contact.subjectId ||
      !Array.isArray(e.worldPoint) ||
      e.worldPoint.length !== 3 ||
      !Array.isArray(e.relativeVelocity) ||
      e.relativeVelocity.length !== 3 ||
      !Number.isFinite(e.seconds) ||
      ![...e.worldPoint, ...e.relativeVelocity].every(Number.isFinite) ||
      e.contact.surfaceId !== candidates[0]!.contact.surfaceId
    )
      fail('E_SCENE_SHAPE', '/waveSources', 'invalid wave source')
  }
  const entries = candidates.flatMap((event) => {
    const point = event.emissionIndex === 0 ? contactPoint(event.contact) : locate(event)
    if (!point) return []
    if (!point.every(Number.isFinite)) fail('E_SCENE_SHAPE', '/waveSources', 'unrepresentable local wave source')
    return [{ ...event, point }]
  })
  // Only live, in-water emissions occupy bounded shader slots.
  let first = 0,
    peak = 0
  for (const [i, e] of entries.entries()) {
    while (e.seconds - entries[first]!.seconds >= WATER_WAVE_LIFE_SECONDS) first++
    peak = Math.max(peak, i - first + 1)
  }
  const emissions = entries.map((entry) => ({
    seconds: entry.seconds,
    x: entry.point[0],
    z: entry.point[1],
    // Existing visual strength rule; not an environment or safety threshold.
    strength:
      (Math.abs(entry.relativeVelocity[1]) + 0.2 * Math.hypot(entry.relativeVelocity[0], entry.relativeVelocity[2])) *
      0.018
  }))
  // Contacts are physical receipts; neither initial overlap nor exits need to
  // draw a visible wave to be admitted. Wake positions remain render samples.
  const contacts = admitted.map(({ source, contacts }) => ({
    source,
    contacts: contacts.filter((contact) => contactPoint(contact) !== null)
  }))
  return {
    peak,
    contacts,
    forEachAt(seconds: number, visit: (slot: number, x: number, z: number, age: number, strength: number) => void) {
      if (!Number.isFinite(seconds)) throw new Error('E_WATER_WAVE_TIME: expected finite source seconds')
      let slot = 0
      for (let i = firstLiveWaterWave(emissions, seconds); i < emissions.length; i++) {
        const entry = emissions[i]!
        const age = seconds - entry.seconds
        if (age < 0) break
        visit(slot++, entry.x, entry.z, age, entry.strength)
      }
      return slot
    }
  }
}
