import { digestOf, type BuildArtifact, type RenderPlan } from '@framegantry/schema'
import { logRecords } from './log-records.ts'

type Cue = Readonly<{ time: number; subject: string; part: string; surface: string; crossing: number }>
type Track = Readonly<{ asset: string; gain: number; count: number; worldOwner: string | null }>
export type ContactMixTrack = { src: string; startSeconds: number; durationSeconds: number; gain: number }

function invalid(reason: string): never {
  throw Error('E_DOMAIN_CONTACT_AUDIO: ' + reason)
}

/** Accept only compiled audio assets and complete adopted-event sets. Each
 * repeated page/segment observes the same prepared events, not new sounds.
 */
export function readContactAudioEvidence(text: string, plan: RenderPlan, artifact: BuildArtifact) {
  const tracks = new Map<string, Track>()
  const events = new Map<string, Map<number, Cue>>()
  const label = (v: unknown): v is string => typeof v === 'string' && v.length > 0
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const instances = new Map(plan.components.map((entry) => [entry.instancePath, entry]))
  const invalidTracks = logRecords(text, '__renderSdk:contact-audio-track ', '', (row) => {
    const { instance, asset, gain, count, worldOwner } = row
    if (
      !label(instance) ||
      !instances.has(instance) ||
      !label(asset) ||
      typeof gain !== 'number' ||
      !Number.isFinite(gain) ||
      gain < 0 ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !(worldOwner === null || label(worldOwner))
    )
      return false
    const track = { asset, gain, count, worldOwner }
    const prior = tracks.get(instance)
    if (prior && !same(prior, track)) return false
    tracks.set(instance, track)
    return true
  })
  const invalidEvents = logRecords(text, '__renderSdk:contact-audio-event ', '', (row) => {
    const { instance, index, event } = row
    if (
      !label(instance) ||
      !tracks.has(instance) ||
      typeof index !== 'number' ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= tracks.get(instance)!.count ||
      !event ||
      typeof event !== 'object'
    )
      return false
    const cue = event as Cue
    const node = instances.get(instance)!
    if (
      typeof cue.time !== 'number' ||
      !Number.isFinite(cue.time) ||
      cue.time < node.startFrame / plan.fps ||
      cue.time >= node.endFrame / plan.fps ||
      ![cue.subject, cue.part, cue.surface].every(label) ||
      !Number.isSafeInteger(cue.crossing) ||
      cue.crossing < 0
    )
      return false
    const confirmed = events.get(instance) ?? new Map<number, Cue>()
    const prior = confirmed.get(index)
    if (prior && !same(prior, cue)) return false
    confirmed.set(index, cue)
    events.set(instance, confirmed)
    return true
  })
  if (invalidTracks || invalidEvents) invalid('inconsistent or malformed preparation')
  const counts = new Set<number>()
  const malformed = logRecords(text, '__renderSdk:contact-audio-complete ', '', ({ tracks: count }) => {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return false
    counts.add(count)
    return true
  })
  if (malformed || counts.size !== 1 || !counts.has(tracks.size))
    invalid('missing or inconsistent complete contact-audio preparation receipt')
  const lifetime = plan.durationFrames / plan.fps
  const heard = new Map<string, ContactMixTrack>()
  for (const [instance, { asset, gain, count, worldOwner }] of tracks) {
    const declared = plan.assets.find(
      ({ componentId, logicalPath, kind }) =>
        componentId === instances.get(instance)!.id && logicalPath === asset && kind === 'audio'
    )
    const local = declared && artifact.assetFiles.find(({ sha256 }) => sha256 === declared.sha256)
    if (!local) invalid('sound does not name a compiled audio asset for ' + instance)
    const accepted = events.get(instance)
    if ((accepted?.size ?? 0) !== count) invalid('incomplete adopted contact set for ' + instance)
    for (const cue of accepted?.values() ?? []) {
      if (!(cue.time < lifetime)) invalid('cue lies outside the project')
      const key = JSON.stringify([
        worldOwner === null ? ['instance', instance] : ['world', worldOwner],
        cue.subject,
        cue.part,
        cue.surface,
        cue.crossing
      ])
      const sound = { src: local.diskPath, startSeconds: cue.time, durationSeconds: lifetime - cue.time, gain }
      const prior = heard.get(key)
      if (prior && !same(prior, sound)) invalid('conflicting sound for one authored contact: ' + key)
      heard.set(key, sound)
    }
  }
  const compareKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  const admitted = [...tracks]
    .sort(([a], [b]) => compareKey(a, b))
    .map(([instance, track]) => ({
      instance,
      track,
      events: [...(events.get(instance) ?? [])].sort(([a], [b]) => a - b)
    }))
  return {
    // Record actual identities rather than conflating unrelated events that
    // happen to map to an identical source, sample position and gain.
    digest: digestOf(admitted),
    tracks: [...heard]
      .sort(([a, x], [b, y]) => x.startSeconds - y.startSeconds || compareKey(a, b))
      .map(([, sound]) => sound)
  }
}

/** Every admitted capture segment must independently account for its complete
 * event set. A repeated concatenated list is not proof every page prepared it. */
export function readContactCaptureBatch(logs: readonly string[], plan: RenderPlan, artifact: BuildArtifact) {
  const accepted = logs.map((log) => readContactAudioEvidence(log, plan, artifact))
  const first = accepted[0]
  if (!first || accepted.some(({ digest }) => digest !== first.digest))
    invalid('capture segments disagree about the prepared contact events')
  return first
}
