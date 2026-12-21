import { createDomainClock, type DomainClock } from '@framegantry/det'
import { prepareAnimKey, resolveMotionInterpolation, type AnimInterp } from '@framegantry/authoring/internal'
import type { prepareMechanism } from './constraints.ts'

type Joint = Parameters<typeof prepareMechanism>[0][number]
type Unit = 'm' | 'cm' | 'mm' | 'rad' | 'deg'
type Interp = AnimInterp | 'step' | 'smooth'
type Key = Readonly<{ at: number; value: number; interp?: Interp }>
export type MechanismTrack = Readonly<{
  driver: string
  unit: Unit
  space: 'parent'
  /** The authored input bounds in the named unit. Null explicitly leaves a finite scalar unbounded. */
  range: readonly [number, number] | null
  extrapolate: 'hold' | 'extend' | 'reject'
  interp: Interp
  keys: readonly Key[]
}>

const units: Record<Unit, { quantity: 'length' | 'angle'; factor: number }> = {
  m: { quantity: 'length', factor: 1 },
  cm: { quantity: 'length', factor: 0.01 },
  mm: { quantity: 'length', factor: 0.001 },
  rad: { quantity: 'angle', factor: 1 },
  deg: { quantity: 'angle', factor: Math.PI / 180 }
}

export function prepareMechanismTracks(
  joints: readonly Joint[],
  tracks: readonly MechanismTrack[],
  hostClock?: DomainClock
) {
  const fail = (path: string, why: string): never => {
    throw Error('E_MECHANISM_TRACK: ' + path + ' / ' + why)
  }
  if (!hostClock) return fail('/clock', 'mount requires the host instance clock')
  const clock = createDomainClock(hostClock)
  const local = new Map<string, 'length' | 'angle'>()
  for (const joint of joints) {
    if (joint.driver.kind !== 'local') continue
    const kind = joint.kind === 'hinge' ? 'angle' : 'length'
    const previous = local.get(joint.driver.id)
    if (previous && previous !== kind)
      fail('/tracks', 'driver ' + joint.driver.id + ' is shared by incompatible joints')
    local.set(joint.driver.id, kind)
  }
  if (!Array.isArray(tracks) || !tracks.length) fail('/tracks', 'expected explicit driver tracks')
  const seen = new Set<string>()
  const sample = tracks.map((track, i) => {
    const path = '/tracks/' + i
    if (!track || !local.has(track.driver) || seen.has(track.driver))
      return fail(path + '/driver', 'choose one known local driver exactly once')
    const { driver, space, range, unit, extrapolate } = track
    seen.add(driver)
    if (space !== 'parent') fail(path + '/space', 'expected parent coordinates for the adopted joint axis')
    if (!Object.hasOwn(units, unit) || units[unit].quantity !== local.get(driver))
      fail(path + '/unit', 'unit must match the bound hinge or slide')
    const { factor } = units[unit]
    if (
      range !== null &&
      (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || range[0] > range[1])
    )
      fail(path + '/range', 'expected a declared finite range or null')
    const bounds = range === null ? null : [...range]
    const requireValue = (value: number, member: string) => {
      if (!Number.isFinite(value) || (bounds && (value < bounds[0]! || value > bounds[1]!)))
        return fail(member, 'sample is outside the declared driver range')
      const canonical = value * factor
      if (!Number.isFinite(canonical) || (value !== 0 && canonical === 0))
        fail(member, 'unit conversion is not representable')
      return canonical
    }
    if (!['hold', 'extend', 'reject'].includes(extrapolate)) fail(path + '/extrapolate', 'declare an endpoint rule')
    if (typeof track.interp !== 'string') fail(path + '/interp', 'declare a curve')
    if (!Array.isArray(track.keys) || !track.keys.length) fail(path + '/keys', 'expected nonempty keys')
    const interp = resolveMotionInterpolation(track.interp)!
    const keys = (track.keys as readonly Key[])
      .map((key, k) => {
        if (!key || !Number.isSafeInteger(key.at) || key.at < 0 || key.at >= clock.validFrames)
          return fail(path + '/keys/' + k + '/at', 'key must use a frame inside the bound source')
        requireValue(key.value, path + '/keys/' + k + '/value')
        return {
          at: key.at,
          value: key.value,
          ...(key.interp !== undefined && { interp: resolveMotionInterpolation(key.interp)! })
        }
      })
      .sort((a, b) => a.at - b.at)
    let read: ReturnType<typeof prepareAnimKey>
    try {
      read = prepareAnimKey({ keys, interp })
    } catch (cause) {
      throw Error('E_MECHANISM_TRACK: ' + path + ' / invalid curve or duplicate frame', { cause })
    }
    if (
      extrapolate === 'extend' &&
      (keys.length < 2 || interp !== 'linear' || keys.some((key) => key.interp && key.interp !== 'linear'))
    )
      fail(path + '/extrapolate', 'linear extension requires two or more linear keys')
    const first = keys[0]!
    const last = keys.at(-1)!
    return (frame: number): readonly [string, number] => {
      let value: number
      if (frame < first.at || frame > last.at) {
        if (extrapolate === 'reject') return fail(path + '/extrapolate', 'frame is outside the key interval')
        const end = frame < first.at ? first : last
        if (extrapolate === 'hold') value = end.value
        else {
          const neighbor = end === first ? keys[1]! : keys.at(-2)!
          value = end.value + (frame - end.at) * ((end.value - neighbor.value) / (end.at - neighbor.at))
        }
      } else value = read(frame).value
      return [driver, requireValue(value, path + '/range')]
    }
  })
  for (const driver of local.keys()) if (!seen.has(driver)) fail('/tracks', 'no track bound for ' + driver)

  return (input: DomainClock): ReadonlyMap<string, number> => {
    const frame = createDomainClock(input)
    if (
      frame.fps !== clock.fps ||
      frame.instanceStartFrame !== clock.instanceStartFrame ||
      frame.validFrames !== clock.validFrames ||
      frame.localFrame < 0 ||
      frame.localFrame >= clock.validFrames ||
      frame.projectSeconds !== (clock.instanceStartFrame + frame.localFrame) / clock.fps
    )
      return fail('/clock', 'sample must use the bound source window')
    return new Map(sample.map((read) => read(frame.localFrame)))
  }
}
