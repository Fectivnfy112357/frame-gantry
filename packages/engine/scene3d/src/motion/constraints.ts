import type { Quat, Vec3 } from '@framegantry/schema'

type Driver =
  Readonly<{ kind: 'local'; id: string }> | Readonly<{ kind: 'linked'; jointId: string; ratio: number; offset: number }>
type Joint = Readonly<{
  id: string
  kind: 'slide' | 'hinge'
  /** Parent-local axis; authored limits are metres or radians according to kind. */
  axis: Vec3
  /** Parent-local pivot, used only for a hinge. */
  pivot?: Vec3
  range: readonly [number, number]
  driver: Driver
}>
type Solution = Readonly<{
  id: string
  travel: number
  /** Signed difference from the requested travel; it is never hidden by clamping. */
  residual: number
  translation: Vec3
  quaternion: Quat
}>

const finiteVector = (p: Vec3) => p.length === 3 && p.every(Number.isFinite)

/** Prepare an immutable acyclic driver graph. World/root transforms remain the owner's responsibility. */
export function prepareMechanism(joints: readonly Joint[]) {
  const graph = new Map<string, Joint>()
  for (const joint of joints) {
    if (
      !joint ||
      (joint.kind !== 'slide' && joint.kind !== 'hinge') ||
      !Array.isArray(joint.axis) ||
      !Array.isArray(joint.range) ||
      joint.range.length !== 2
    )
      throw Error('E_MECHANISM_AXIS: expected joint kind, axis and range')
    if (!joint.driver || (joint.driver.kind !== 'local' && joint.driver.kind !== 'linked'))
      throw Error('E_MECHANISM_DRIVE: invalid driver ' + joint.id)
    const [lo, hi] = joint.range
    const norm = Math.hypot(...joint.axis)
    if (typeof joint.id !== 'string' || !joint.id || graph.has(joint.id))
      throw Error('E_MECHANISM_ID: expected unique joints')
    if (
      !finiteVector(joint.axis) ||
      !Number.isFinite(norm) ||
      norm === 0 ||
      !Number.isFinite(lo) ||
      !Number.isFinite(hi) ||
      lo > hi ||
      lo > 0 ||
      hi < 0 ||
      (joint.pivot !== undefined &&
        (joint.kind !== 'hinge' || !Array.isArray(joint.pivot) || !finiteVector(joint.pivot)))
    )
      throw Error('E_MECHANISM_AXIS: invalid axis, pivot or travel ' + joint.id)
    const [x, y, z] = joint.axis
    graph.set(joint.id, {
      ...joint,
      axis: [x / norm, y / norm, z / norm],
      pivot: joint.pivot && [...joint.pivot],
      range: [lo, hi],
      driver: { ...joint.driver }
    })
  }
  const ready = new Set<string>()
  const active = new Set<string>()
  const ordered: Joint[] = []
  const localDrivers = new Set<string>()
  const visit = (id: string): void => {
    if (ready.has(id)) return
    if (active.has(id)) throw Error('E_MECHANISM_CYCLE: recursive drive ' + id)
    const joint = graph.get(id)
    if (!joint) throw Error('E_MECHANISM_DRIVE: missing joint ' + id)
    active.add(id)
    if (joint.driver.kind === 'linked') {
      if (!Number.isFinite(joint.driver.ratio) || !Number.isFinite(joint.driver.offset))
        throw Error('E_MECHANISM_DRIVE: invalid transmission ' + id)
      visit(joint.driver.jointId)
    } else {
      if (!joint.driver.id) throw Error('E_MECHANISM_DRIVE: missing name ' + id)
      localDrivers.add(joint.driver.id)
    }
    active.delete(id)
    ready.add(id)
    ordered.push(joint)
  }
  for (const id of [...graph.keys()].sort()) visit(id)

  return (drivers: ReadonlyMap<string, number>): readonly Solution[] => {
    for (const id of localDrivers)
      if (!Number.isFinite(drivers.get(id))) throw Error('E_MECHANISM_DRIVE: missing or invalid value ' + id)
    const values = new Map<string, Solution>()
    for (const joint of ordered) {
      const {
        driver,
        axis: [x, y, z],
        range: [lo, hi]
      } = joint
      const wanted =
        driver.kind === 'local'
          ? drivers.get(driver.id)!
          : values.get(driver.jointId)!.travel * driver.ratio + driver.offset
      const travel = Math.min(hi, Math.max(lo, wanted))
      const residual = wanted - travel
      if (!Number.isFinite(residual)) throw Error('E_MECHANISM_DRIVE: unrepresentable residual ' + joint.id)
      let translation: Vec3 = [0, 0, 0]
      let quaternion: Quat = [0, 0, 0, 1]
      if (travel !== 0 && joint.kind === 'slide') translation = [x * travel, y * travel, z * travel]
      if (travel !== 0 && joint.kind === 'hinge') {
        const sin = Math.sin(travel / 2)
        quaternion = [x * sin, y * sin, z * sin, Math.cos(travel / 2)]
        if (joint.pivot) {
          const [px, py, pz] = joint.pivot
          const ux = y * pz - z * py,
            uy = z * px - x * pz,
            uz = x * py - y * px
          const cosineGap = 1 - Math.cos(travel),
            sine = Math.sin(travel)
          // For a rigid rotation R about the authored local pivot p, translation = p - R*p.
          translation = [
            cosineGap * (z * uy - y * uz) - sine * ux,
            cosineGap * (x * uz - z * ux) - sine * uy,
            cosineGap * (y * ux - x * uy) - sine * uz
          ]
        }
      }
      if (!finiteVector(translation)) throw Error('E_MECHANISM_AXIS: unrepresentable transform ' + joint.id)
      values.set(joint.id, { id: joint.id, travel, residual, translation, quaternion })
    }
    return [...values.values()]
  }
}
