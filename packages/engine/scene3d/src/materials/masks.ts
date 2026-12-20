import type { ResultRef } from '@framegantry/schema'
import { coverageDescriptorSchema } from '@framegantry/schema/internal/results'
import { coverageTexelBounds, type WetCoverage } from '../environment/wet-coverage.ts'

type Point = readonly [number, number, number]
export type MaskFrame = {
  space: 'world-xz'
  origin: [number, number, number]
  axis: 'y-up'
  units: 'm'
  transformOwner: 'surface'
}
type Window = Readonly<{ fromSeconds: number; toSeconds: number }>
type StaticMask = { owner: ResultRef; surfaceId: string; key: string; frame: MaskFrame; validWindow?: Window }
type Producer = 'static' | 'environment'
type Sample = (world: Point, seconds: number) => number | null

/** 每个实例拥有独立登记表；只做材质侧读取，不产生环境覆盖。 */
export function createMaskRegistry(instancePath: string) {
  const { registerEnvironment, ...registry } = createRegistry(instancePath)
  return {
    ...registry,
    registerEnvironment: (key: string, coverage: WetCoverage) => registerEnvironment(key, coverage)
  }
}

function createRegistry(instancePath: string) {
  if (!instancePath) throw new Error('E_MASK_SCOPE')
  const masks = new Map<string, { producer: Producer; sample: Sample }>()
  const keyOf = (objectId: string, surfaceId: string, key: string) => JSON.stringify([objectId, surfaceId, key])
  function register(ref: StaticMask, producer: Producer, coverage: Sample, requireAdopted?: () => void): () => void {
    if (!ref?.owner || ref.owner.instancePath !== instancePath)
      throw new Error('E_MASK_SCOPE: ' + (ref?.owner?.instancePath ?? 'unbound') + ' cannot write ' + instancePath)
    if (
      !ref.owner.objectId ||
      !ref.owner.resultName ||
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
    const window = ref.validWindow && { ...ref.validWindow }
    if (
      window &&
      (!Number.isFinite(window.fromSeconds) ||
        !Number.isFinite(window.toSeconds) ||
        window.fromSeconds >= window.toSeconds)
    )
      throw new Error('E_MASK_WINDOW: ' + instancePath + ' ' + ref.key)
    const id = keyOf(ref.owner.objectId, ref.surfaceId, ref.key)
    if (masks.has(id)) throw new Error('E_MASK_DUPLICATE: ' + instancePath + '/' + id)
    const entry = {
      producer,
      sample: (point: Point, seconds: number) => {
        requireAdopted?.()
        return window && (seconds < window.fromSeconds || seconds >= window.toSeconds) ? null : coverage(point, seconds)
      }
    }
    masks.set(id, entry)
    // A stale release can never revoke a later producer at the same key.
    return () => {
      if (masks.get(id) === entry) masks.delete(id)
    }
  }
  function registerStatic(ref: StaticMask, coverage: Sample, requireAdopted?: () => void) {
    return register(ref, 'static', coverage, requireAdopted)
  }
  function registerEnvironment(key: string, coverage: WetCoverage, requireAdopted?: () => void) {
    const parsed = coverageDescriptorSchema.safeParse(coverage?.descriptor)
    if (!parsed.success || typeof coverage?.coverageAt !== 'function')
      throw new Error('E_MASK_FRAME: ' + instancePath + ' ' + key)
    const descriptor = parsed.data
    // The environment, not a structurally similar callback supplied to the
    // material, must own the coverage capability.
    try {
      coverageTexelBounds(coverage)
    } catch (cause) {
      throw new Error('E_MASK_SOURCE: ' + instancePath + '/' + descriptor.surfaceId + '/' + key, { cause })
    }
    const frame: MaskFrame = {
      space: 'world-xz',
      origin: [...descriptor.rect.origin],
      axis: 'y-up',
      units: 'm',
      transformOwner: 'surface'
    }
    return register(
      { owner: descriptor.owner, surfaceId: descriptor.surfaceId, key, frame, validWindow: descriptor.validWindow },
      'environment',
      (point, seconds) => coverage.coverageAt([point[0], point[2]], seconds),
      requireAdopted
    )
  }
  function coverageAt(
    objectId: string,
    surfaceId: string,
    key: string,
    world: Point,
    seconds: number,
    expected?: Producer
  ): number | null {
    const id = keyOf(objectId, surfaceId, key)
    const entry = masks.get(id)
    if (!entry || (expected !== undefined && expected !== entry.producer))
      throw new Error('E_MASK_MISSING: ' + instancePath + ' ' + id + (expected ? ' expected ' + expected : ''))
    if (!Array.isArray(world) || world.length !== 3 || !world.every(Number.isFinite) || !Number.isFinite(seconds))
      throw new Error('E_MASK_INPUT: ' + instancePath + ' ' + id)
    const amount = entry.sample(world, seconds)
    if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 1))
      throw new Error('E_MASK_COVERAGE: ' + instancePath + ' ' + id)
    return amount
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
    if (!Number.isFinite(dry) || !Number.isFinite(wet)) throw new Error('E_MASK_INPUT')
    const amount = coverageAt(objectId, surfaceId, key, world, seconds)
    if (amount === null) return null
    if (amount === 0) return dry
    if (amount === 1) return wet
    return dry + (wet - dry) * amount
  }
  return { registerStatic, registerEnvironment, coverageAt, apply }
}

// Scene identity distinguishes separate mount generations that reused the same
// instance path. Rebinding the kit to the same scene cannot create another registry.
const mounted = new WeakMap<object, Map<string, ReturnType<typeof createRegistry>>>()

export function coverageMasksOf(scene: object, instancePath: string) {
  let instances = mounted.get(scene)
  if (!instances) mounted.set(scene, (instances = new Map()))
  let registry = instances.get(instancePath)
  if (!registry) instances.set(instancePath, (registry = createRegistry(instancePath)))
  return registry
}
