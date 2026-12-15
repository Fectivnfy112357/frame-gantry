import type { ResultRef } from '@framegantry/schema'
import type { WetCoverage } from '../environment/wet-coverage.ts'

type Point = readonly [number, number, number]
type Frame = {
  space: 'world-xz'
  origin: [number, number, number]
  axis: 'y-up'
  units: 'm'
  transformOwner: 'surface'
}
type StaticMask = { owner: ResultRef; surfaceId: string; key: string; frame: Frame }
type Sample = (world: Point, seconds: number) => number | null

/** 每个实例拥有独立登记表；只做材质侧读取，不产生环境覆盖。 */
export function createMaskRegistry(instancePath: string) {
  if (!instancePath) throw new Error('E_MASK_SCOPE')
  const masks = new Map<string, { producer: 'static' | 'environment'; sample: Sample }>()
  const keyOf = (objectId: string, surfaceId: string, key: string) => JSON.stringify([objectId, surfaceId, key])
  function register(ref: StaticMask, producer: 'static' | 'environment', coverage: Sample): void {
    if (!ref?.owner || ref.owner.instancePath !== instancePath) throw new Error('E_MASK_SCOPE')
    if (
      !ref.owner.objectId ||
      !ref.surfaceId ||
      !ref.key ||
      typeof coverage !== 'function' ||
      ref.frame?.space !== 'world-xz' ||
      ref.frame.axis !== 'y-up' ||
      ref.frame.units !== 'm' ||
      ref.frame.transformOwner !== 'surface' ||
      !Array.isArray(ref.frame.origin) ||
      ref.frame.origin.length !== 3 ||
      !ref.frame.origin.every(Number.isFinite)
    )
      throw new Error('E_MASK_FRAME')
    const id = keyOf(ref.owner.objectId, ref.surfaceId, ref.key)
    if (masks.has(id)) throw new Error('E_MASK_DUPLICATE: ' + id)
    masks.set(id, { producer, sample: coverage })
  }
  function registerStatic(ref: StaticMask, coverage: Sample): void {
    register(ref, 'static', coverage)
  }
  function registerEnvironment(key: string, coverage: WetCoverage): void {
    const descriptor = coverage?.descriptor
    if (!descriptor?.owner || descriptor.owner.instancePath !== instancePath) throw new Error('E_MASK_SCOPE')
    if (descriptor.space !== 'world-xz' || typeof coverage.coverageAt !== 'function') throw new Error('E_MASK_FRAME')
    const frame: Frame = {
      space: 'world-xz',
      origin: [...descriptor.rect.origin],
      axis: 'y-up',
      units: 'm',
      transformOwner: 'surface'
    }
    register(
      { owner: descriptor.owner, surfaceId: descriptor.surfaceId, key, frame },
      'environment',
      (point, seconds) => {
        if (seconds < descriptor.validWindow.fromSeconds || seconds >= descriptor.validWindow.toSeconds) return null
        return coverage.coverageAt([point[0], point[2]], seconds)
      }
    )
  }
  function apply(
    objectId: string,
    surfaceId: string,
    key: string,
    world: Point,
    seconds: number,
    dry: number,
    wet: number
  ): number | null {
    const id = keyOf(objectId, surfaceId, key)
    const entry = masks.get(id)
    if (!entry) throw new Error('E_MASK_MISSING: ' + instancePath + ' ' + id)
    if (
      !Array.isArray(world) ||
      world.length !== 3 ||
      !world.every(Number.isFinite) ||
      !Number.isFinite(seconds) ||
      !Number.isFinite(dry) ||
      !Number.isFinite(wet)
    )
      throw new Error('E_MASK_INPUT')
    const amount = entry.sample(world, seconds)
    if (amount === null) return null
    if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw new Error('E_MASK_COVERAGE')
    if (amount === 0) return dry
    if (amount === 1) return wet
    return dry + (wet - dry) * amount
  }
  return { registerStatic, registerEnvironment, apply }
}
