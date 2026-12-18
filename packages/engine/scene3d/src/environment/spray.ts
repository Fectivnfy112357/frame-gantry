import { PARTICLE_BUDGET } from '@framegantry/game'
import type { Vec3 } from '../model-doc.ts'
import type { DomainContact } from '@framegantry/schema'
import { compareWaterEmissions, waterEventLedger, type WaterContactSource } from '../motion/contact-replay.ts'
import { prepareEffectWindow } from './effect-window.ts'
import { ageWithinLifetime } from './particles.ts'

const HALF_GRAVITY = 4.905
// Visual streak window from the shipped pool/support-study composition look.
const STREAK_SECONDS = 1 / 144
const launchFactor = (index: number) => 0.17 + 0.44 * ((Math.imul(index + 1, 0x6c8e9cf5) >>> 0) / 4294967296)

/** Prepared spray owns only the indices and matrix numerics, not GPU buffers. */
export function prepareSpray(
  T: any,
  sources: Array<{ contacts: DomainContact[]; source: WaterContactSource }>,
  count: number,
  radius: number
) {
  if (
    !(Array.isArray(sources) && Number.isSafeInteger(count) && count > 0 && radius > 0 && Number.isFinite(radius)) ||
    sources.some(
      (group) => !group || !Array.isArray(group.contacts) || typeof group.source?.isInitialOverlap !== 'function'
    )
  )
    throw new Error('E_SPRAY_INPUT')
  if (count > PARTICLE_BUDGET) throw new Error('E_GAME_PARTICLE_BUDGET: spray source exceeds shared particle budget')
  const ledger = waterEventLedger()
  const entries = sources
    .flatMap(({ contacts, source }) =>
      contacts.flatMap((contact) => {
        const { initial, duplicate, scope } = ledger.admit(source, contact)
        return contact.kind === 'enter' && !initial && !duplicate
          ? [{ contact, seconds: contact.seconds, scope, emissionIndex: 0 }]
          : []
      })
    )
    .sort(compareWaterEmissions)
    .map(({ contact }) => contact)
  // Every burst uses the same indexed launch distribution. Reserve its rows
  // only until the last real particle lands, not the slower event envelope.
  let largestLaunchFactor = 0
  for (let index = 0; index < count; index++) largestLaunchFactor = Math.max(largestLaunchFactor, launchFactor(index))
  const active = prepareEffectWindow(
    entries.map((value) => ({
      value,
      start: value.seconds,
      lifetime: (Math.abs(value.relativeVelocity[1]) * largestLaunchFactor) / HALF_GRAVITY
    }))
  )
  const capacity = active.peak * count
  // The reserved rows (not the number surviving at one selected frame)
  // decide whether the production InstancedMesh may be allocated.
  if (!Number.isSafeInteger(capacity) || capacity > PARTICLE_BUDGET)
    throw new Error('E_GAME_PARTICLE_BUDGET: overlapping spray exceeds shared particle budget')
  const m = new T.Matrix4()
  const up = new T.Vector3(0, 1, 0)
  const tangent = new T.Vector3()
  const stretch = new T.Vector3()
  const orientation = new T.Quaternion()
  function sampleAt(seconds: number, writeMatrix: (slot: number, matrix: any) => void) {
    let n = 0
    active.forEachAt(seconds, (entry, age) => {
      for (let i = 0; i < count; i++) {
        const drop = dropletSample(entry, i, age)
        if (!drop) continue
        tangent.set(...drop.velocity)
        const speed = tangent.length()
        orientation.setFromUnitVectors(up, speed > 0 ? tangent.normalize() : up)
        const r = 0.72 + ((i * 37) % 53) / 44
        // 运动方向的短拖尾，近顶点时回到近球形。
        stretch.set(r, r + Math.min(2.6, (speed / radius) * STREAK_SECONDS), r)
        m.makeRotationFromQuaternion(orientation)
          .scale(stretch)
          .setPosition(...drop.position)
        writeMatrix(n++, m)
      }
    })
    return n
  }
  return { capacity, sampleAt }
}

/** 弹道水滴按事件年龄直接取样，支持乱序 seek。 */
export function dropletSample(entry: DomainContact, index: number, seconds: number) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isFinite(seconds)) throw new Error('E_DROPLET_SAMPLE')
  const angle = index * 2.399963229728653
  const normalSpeed = Math.abs(entry.relativeVelocity[1])
  const launch = normalSpeed * launchFactor(index)
  // A landed particle no longer belongs to the half-open flight interval.
  if (!ageWithinLifetime(seconds, launch / HALF_GRAVITY)) return null
  const height = seconds * (launch - HALF_GRAVITY * seconds)
  const spread = normalSpeed * (0.07 + 0.32 * ((Math.imul(index + 1, 0x9e3779b9) >>> 0) / 4294967296))
  const vx = Math.cos(angle) * spread + entry.relativeVelocity[0] * 0.2
  const vz = Math.sin(angle) * spread + entry.relativeVelocity[2] * 0.2
  const position: Vec3 = [
    entry.worldPoint[0] + vx * seconds,
    entry.worldPoint[1] + height,
    entry.worldPoint[2] + vz * seconds
  ]
  const velocity: Vec3 = [vx, launch - 2 * HALF_GRAVITY * seconds, vz]
  return { position, velocity }
}
