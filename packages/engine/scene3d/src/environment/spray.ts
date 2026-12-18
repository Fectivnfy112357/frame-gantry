import type { DomainContact } from '@framegantry/schema'
import { compareWaterEmissions, dropletSample, waterEventLedger, type WaterContactSource } from '../motion.ts'
import { prepareEffectWindow } from './effect-window.ts'

/** Prepared spray owns only the indices and matrix numerics, not GPU buffers. */
export function prepareSpray(
  T: any,
  sources: Array<{ contacts: DomainContact[]; source: WaterContactSource }>,
  fps: number,
  count: number,
  radius: number
) {
  if (
    !(
      Array.isArray(sources) &&
      Number.isSafeInteger(count) &&
      count > 0 &&
      fps > 0 &&
      radius > 0 &&
      Number.isFinite(fps + radius)
    ) ||
    sources.some(
      (group) => !group || !Array.isArray(group.contacts) || typeof group.source?.isInitialOverlap !== 'function'
    )
  )
    throw new Error('E_SPRAY_INPUT')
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
  const active = prepareEffectWindow(
    entries.map((value) => ({
      value,
      start: value.seconds,
      lifetime: (2 * Math.abs(value.relativeVelocity[1])) / 9.81
    }))
  )
  const capacity = active.peak * count
  if (!Number.isSafeInteger(capacity * 16)) throw new Error('E_SPRAY_INPUT: instance capacity is not representable')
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
        stretch.set(r, r + Math.min(2.6, speed / (radius * fps * 6)), r)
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
