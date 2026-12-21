import type { DomainClock } from '@framegantry/det'
import { prepareMechanism } from './constraints.ts'
import { prepareMechanismTracks, type MechanismTrack } from './mechanism-tracks.ts'

type Joint = Parameters<typeof prepareMechanism>[0][number]
// Three is injected by the host; avoid importing a second renderer instance.
interface Vector extends Iterable<number> {
  clone(): Vector
  applyQuaternion(rotation: Rotation): Vector
  add(value: Vector): Vector
  copy(value: Vector): Vector
  equals(value: Vector): boolean
}
interface Rotation extends Iterable<number> {
  clone(): Rotation
  lengthSq(): number
  multiply(value: Rotation): Rotation
  copy(value: Rotation): Rotation
  equals(value: Rotation): boolean
}
interface Three {
  Vector3: new (x: number, y: number, z: number) => Vector
  Quaternion: new (x: number, y: number, z: number, w: number) => Rotation
}
interface Object3D {
  isObject3D: true
  parent: Object3D | null
  matrixAutoUpdate: boolean
  matrixWorldAutoUpdate: boolean
  position: Vector
  quaternion: Rotation
  scale: Vector
  addEventListener(type: 'removed', listener: () => void): void
  removeEventListener(type: 'removed', listener: () => void): void
  updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void
}

const claimed = new WeakSet<Object3D>()

/** The motion domain is the sole writer of the explicitly bound local joint poses. */
export function bindMechanism(
  T: Three,
  readScene: (() => unknown) | undefined,
  instancePath: string | undefined,
  clock?: DomainClock
) {
  return (bindings: readonly (Joint & { object: Object3D })[], tracks?: readonly MechanismTrack[]) => {
    const scene = readScene?.()
    if (!instancePath || !scene) throw Error('E_MECHANISM_OWNER: no adopted instance')
    if (!Array.isArray(bindings) || !bindings.length) throw Error('E_MECHANISM_OWNER: no bound joints')
    const solve = prepareMechanism(bindings)
    const readTracks = tracks === undefined ? undefined : prepareMechanismTracks(bindings, tracks, clock)
    const seen = new Set<Object3D>()
    const observed = new Set<Object3D>()
    const joints = new Map(
      bindings.map(({ id, object }) => {
        const path = instancePath + '/' + id
        if (!object?.isObject3D || object === scene || seen.has(object) || claimed.has(object))
          throw Error('E_MECHANISM_OWNER: invalid or already bound joint ' + path)
        seen.add(object)
        let cursor: Object3D | null = object
        const local = new Set<Object3D>()
        while (cursor && cursor !== scene) {
          if (local.has(cursor)) throw Error('E_MECHANISM_OWNER: invalid parent chain ' + path)
          local.add(cursor)
          observed.add(cursor)
          cursor = cursor.parent
        }
        if (cursor !== scene) throw Error('E_MECHANISM_OWNER: joint is outside the adopted scene ' + path)
        if (
          !object.matrixAutoUpdate ||
          !object.matrixWorldAutoUpdate ||
          ![...object.position, ...object.quaternion, ...object.scale].every(Number.isFinite) ||
          Math.abs(object.quaternion.lengthSq() - 1) > 1e-12
        )
          throw Error('E_MECHANISM_POSE: invalid authored base pose ' + path)
        const position = object.position.clone()
        const rotation = object.quaternion.clone()
        return [
          id,
          {
            object,
            lineage: [...local],
            path,
            position,
            rotation,
            scale: object.scale.clone(),
            publishedPosition: position.clone(),
            publishedRotation: rotation.clone()
          }
        ] as const
      })
    )

    // Update each affected subtree only once, even when the graph binds nested joints.
    const updateRoots = [...joints.values()].filter(({ lineage }) => !lineage.slice(1).some((node) => seen.has(node)))
    let live = true
    const release = () => {
      if (!live) return
      live = false
      for (const object of observed) object.removeEventListener('removed', release)
      for (const object of seen) claimed.delete(object)
    }
    for (const object of seen) claimed.add(object)
    for (const object of observed) object.addEventListener('removed', release)

    /** Each sample composes with the mount pose, never the previous sample. */
    function apply(drivers: ReadonlyMap<string, number>) {
      if (!live || readScene?.() !== scene) {
        release()
        throw Error('E_MECHANISM_STALE: ' + instancePath)
      }
      for (const joint of joints.values()) {
        const { object, lineage, path, scale, publishedPosition, publishedRotation } = joint
        if (
          lineage.some((node, i) => node.parent !== (lineage[i + 1] ?? scene)) ||
          !object.matrixAutoUpdate ||
          !object.matrixWorldAutoUpdate ||
          !object.position.equals(publishedPosition) ||
          !object.quaternion.equals(publishedRotation) ||
          !object.scale.equals(scale)
        ) {
          release()
          throw Error('E_MECHANISM_STALE: joint ownership or pose changed ' + path)
        }
      }
      // Compute the full graph and compose all local poses before committing any write.
      const rows = solve(drivers)
      const staged = rows.map((row) => {
        const joint = joints.get(row.id)!
        const delta = new T.Quaternion(...row.quaternion)
        const position = new T.Vector3(...row.translation).add(joint.position.clone().applyQuaternion(delta))
        const rotation = delta.multiply(joint.rotation)
        if (![...position, ...rotation].every(Number.isFinite))
          throw Error('E_MECHANISM_POSE: unrepresentable joint pose ' + joint.path)
        return { joint, position, rotation }
      })
      for (const { joint, position, rotation } of staged) {
        joint.object.position.copy(position)
        joint.object.quaternion.copy(rotation)
        joint.publishedPosition.copy(position)
        joint.publishedRotation.copy(rotation)
      }
      for (const { object } of updateRoots) object.updateWorldMatrix(true, true)
      return rows.map(({ id, travel, residual }) => ({ id, travel, residual }))
    }
    return readTracks ? { applyAt: (clock: DomainClock) => apply(readTracks(clock)), release } : { apply, release }
  }
}
