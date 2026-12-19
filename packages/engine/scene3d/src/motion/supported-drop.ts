import type { DomainContact, Quat, ResultRef, Vec3 } from '@framegantry/schema'
import { preparePropPlayback } from '../character/prop-playback.ts'
import { attachedRigidFrame, type RigidFrame } from '../character/rigid-attachment.ts'
import { centeredWaterFootprint } from '../environment/water-footprint.ts'
import { waterContactProvenance } from './contact-replay.ts'
import { prepareFloorRebound } from './floor-rebound.ts'
import { firstSurfaceEntry } from './surface-contact.ts'
import { prepareConstantAcceleration } from './trajectory.ts'

interface DropSpec {
  id: string
  model: unknown
  /** Metres from the declared anchor to the asset origin in the anchor's frame. */
  offset: Vec3
  orientation?: Quat
  /** Explicit response at the first hit on the shot's finite contactFloor. */
  restitution?: number
  fromSeconds: number
  releaseSeconds: number
  toSeconds: number
}

export type HandOwner = { actorId: string; hand: 'left' | 'right' }
export type SupportedDrop = DropSpec &
  (
    | { support: ResultRef; hold?: never }
    | { support?: never; hold: HandOwner & { transfers?: readonly (HandOwner & { seconds: number })[] } }
  )

const gravity: Vec3 = [0, -9.81, 0]
const zero: Vec3 = [0, 0, 0]

/** Use one released trajectory for visible state and the declared origin's bounded contact. */
export function prepareSupportedDrop(
  T: typeof import('three'),
  drop: SupportedDrop,
  object: Parameters<typeof preparePropPlayback>[1]['object'] & { visible: boolean },
  worldRoot: Parameters<typeof preparePropPlayback>[1]['worldRoot'],
  anchor: (seconds: number, side: 'left' | 'right') => RigidFrame,
  source: { scope: string; surfaceId: string; level: number; size: [number, number] }
) {
  const { id, offset, orientation = [0, 0, 0, 1], fromSeconds, releaseSeconds, toSeconds } = drop
  const motion = preparePropPlayback(T, {
    objectId: id,
    object,
    worldRoot,
    from: fromSeconds,
    release: releaseSeconds,
    to: toSeconds,
    acceleration: gravity,
    attachedAt: (seconds, side) =>
      attachedRigidFrame(T, anchor(seconds, side), {
        position: offset,
        quaternion: orientation,
        velocity: zero,
        angularVelocity: zero
      })
  })
  try {
    const { position, linearVelocity } = motion.release
    if (position[1] < source.level) throw Error('E_PROP_CONTACT: release origin already below the declared surface')
    const footprint = centeredWaterFootprint(source.size)
    const translation = prepareConstantAcceleration({ position, velocity: linearVelocity }, gravity)
    const from = translation.turningSeconds(1) ?? 0
    const to = toSeconds - releaseSeconds
    const gap = (local: number) => translation.at(local).position[1] - source.level
    const impact =
      to > from
        ? firstSurfaceEntry({
            identity: { subjectId: id, partId: 'origin', surfaceId: source.surfaceId, crossingIndex: 0 },
            span: { from, to, gap },
            sourceOrigin: releaseSeconds,
            visibility: { from: releaseSeconds, to: toSeconds },
            endpointAt(elapsed) {
              const frame = motion.flightAtElapsed(elapsed)
              return { point: frame.position, velocity: frame.worldVelocity }
            },
            surfaceAt(_, [x, , z]) {
              return footprint.contains(x, z)
                ? { point: [x, source.level, z], normal: [0, 1, 0], velocity: zero }
                : null
            }
          })
        : null
    const event = impact?.event
    const rebound =
      event && drop.restitution !== undefined
        ? {
            seconds: event.seconds,
            read: prepareFloorRebound(
              T,
              event,
              motion.flightAtElapsed(impact.elapsed),
              gravity,
              drop.restitution,
              toSeconds,
              footprint
            )
          }
        : null
    const contacts: DomainContact[] = event ? [event] : []
    const ownership = waterContactProvenance(
      JSON.stringify(['supported-origin-v1', motion.release, source.surfaceId, source.level, source.size, toSeconds]),
      contacts
    ).contactSource(source.scope)
    return {
      object,
      waveSource: { contacts, wakes: [], source: ownership },
      prepareSeconds(seconds: number) {
        motion.verify()
        if (!Number.isFinite(seconds)) throw Error('E_PROP_WINDOW: expected finite source time')
        const visible = seconds >= fromSeconds && seconds < toSeconds
        if (!visible)
          return () => {
            motion.verify()
            object.visible = false
          }
        const frame = rebound && seconds >= rebound.seconds ? rebound.read(seconds) : motion.sample(seconds)
        const adopt = motion.prepareFrame(frame)
        return () => {
          adopt()
          object.visible = true
        }
      },
      retire: motion.retire
    }
  } catch (error) {
    motion.retire()
    throw error
  }
}
