import type { Vec3 } from '@framegantry/schema'
import type { BuiltScene } from '../scene-doc.ts'

type SceneObject = BuiltScene['root']
/** Bounds and revision belong to an authored collider, not its render mesh. */
export type DiveConstraint = Readonly<{
  id: string
  bounds: Readonly<{ min: Vec3; max: Vec3 }> | null
  supported: boolean
}>

const tuple = (values: number[]) => values as Vec3
function sameOrder(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** One registry per SDK component binding. Only authored SceneDoc entities
 * explicitly attached to that component's shot are possible constraint owners.
 */
export function createDiveConstraintSources(T: typeof import('three')) {
  const sources: Array<{
    root: BuiltScene['root']
    entries: Array<Pick<BuiltScene['entities'][number], 'id' | 'object' | 'physics'>>
  }> = []
  function add(built: BuiltScene) {
    if (!built.entities.length) return
    sources.push({
      root: built.root,
      entries: built.entities.map(({ id, object, physics }) => ({ id, object, physics: structuredClone(physics) }))
    })
  }
  function read(shot: SceneObject) {
    const members: DiveConstraint[] = []
    const transforms: Array<{ object: SceneObject; owner: SceneObject; matrix: number[] }> = []
    for (const { root, entries } of sources) {
      // Walk the actual ancestor chain; host objects and SetPieces are never
      // registered by name or inferred from geometry/material.
      let ancestor = root.parent
      while (ancestor && ancestor !== shot) ancestor = ancestor.parent
      if (!ancestor) continue
      shot.updateWorldMatrix(true, false)
      if (!shot.matrixWorld.equals(new T.Matrix4()))
        throw Error('E_DIVE_CONSTRAINT: the mounted shot must keep its certified world basis')
      root.updateWorldMatrix(true, false)
      const basis: number[] = root.matrixWorld.toArray()
      const translated = root.matrixWorld.clone().setPosition(0, 0, 0).equals(new T.Matrix4())
      const scaleBound = Math.hypot(
        basis[0]!,
        basis[1]!,
        basis[2]!,
        basis[4]!,
        basis[5]!,
        basis[6]!,
        basis[8]!,
        basis[9]!,
        basis[10]!
      )
      for (const { id, object, physics } of entries) {
        if (object.parent !== root) throw Error('E_DIVE_CONSTRAINT: collider detached from its declared owner: ' + id)
        object.updateWorldMatrix(false, false)
        const elements: number[] = object.matrixWorld.toArray()
        transforms.push({ object, owner: root, matrix: elements })
        if (physics.motion !== 'static') {
          // A mounted, moving member has no source trajectory or finite
          // motion envelope here. Its current visible pose cannot exclude it.
          members.push({ id, bounds: null, supported: false })
          continue
        }
        const { collider } = physics
        const axisAligned =
          elements[0]! > 0 &&
          elements[5]! > 0 &&
          elements[10]! > 0 &&
          [1, 2, 4, 6, 8, 9].every((index) => elements[index] === 0)
        const supported = collider.shape === 'box' && translated && axisAligned
        let extent: Vec3
        if (collider.shape === 'box' && supported) {
          // SceneDoc validates collider size in scene metres against the
          // transformed model; authored model scale is already accounted for.
          extent = tuple(collider.size.map((value) => value / 2))
        } else {
          const radius =
            scaleBound *
            (collider.shape === 'box'
              ? Math.hypot(...collider.size) / 2
              : collider.shape === 'sphere'
                ? collider.radius
                : collider.height / 2 + collider.radius)
          extent = [radius, radius, radius]
        }
        const center = elements.slice(12, 15)
        const min = tuple(center.map((value, i) => value - extent[i]!))
        const max = tuple(center.map((value, i) => value + extent[i]!))
        if (![...min, ...max].every(Number.isFinite) || min.some((value, i) => value >= max[i]!))
          throw Error('E_DIVE_CONSTRAINT: unrepresentable collider: ' + id)
        members.push({ id, bounds: { min, max }, supported })
      }
    }
    members.sort((a, b) => sameOrder(a.id, b.id))
    if (members.some(({ id }, i) => i > 0 && id === members[i - 1]!.id))
      throw Error('E_DIVE_CONSTRAINT: ambiguous collider identity')
    return { members, transforms }
  }
  function capture(shot: SceneObject) {
    const result = read(shot)
    return {
      members: result.members,
      verify() {
        const current = read(shot)
        if (
          current.transforms.length !== result.transforms.length ||
          current.transforms.some(({ object, owner, matrix }, i) => {
            const expected = result.transforms[i]!
            return (
              object !== expected.object ||
              owner !== expected.owner ||
              matrix.some((value, j) => value !== expected.matrix[j])
            )
          })
        )
          throw Error('E_DIVE_CONSTRAINT: declared collider version changed after shot registration')
      }
    }
  }
  return { add, capture }
}
