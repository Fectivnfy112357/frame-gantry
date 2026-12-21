import { ModelDocError } from '../model-doc.ts'
import { buildInstanceBatch } from './instance-batch.ts'

interface ArraySource {
  geometry: any
  material: any
  castShadow?: boolean
  receiveShadow?: boolean
}
interface Placement {
  id: string
  matrix: any
}

/** Explicit static, opaque instance array. Caller owns the source; array owns only its instance buffer. */
export function arrayOf(T: any, source: ArraySource, placements: readonly Placement[]) {
  if (!source.geometry?.isBufferGeometry || !source.geometry.attributes.position || !source.material?.isMaterial)
    throw new ModelDocError('E_ARRAY_SOURCE', '/source', 'expected drawable geometry and a single material')
  if (source.material.transparent || source.material.transmission > 0)
    throw new ModelDocError(
      'E_ARRAY_MATERIAL',
      '/source/material',
      'transparent instances need independent render ordering'
    )
  if (!placements.length) throw new ModelDocError('E_ARRAY_EMPTY', '/placements', 'expected at least one placement')
  const ids = new Set<string>()
  const adopted = new Map<string, string>()
  const slots = new Map<string, string>()
  const nativeMatrix = new T.Matrix4()
  const precise = (i: number, why: string): never => {
    throw new ModelDocError('E_ARRAY_PRECISION', '/placements/' + i + '/matrix', why)
  }
  for (const [i, { id, matrix }] of placements.entries()) {
    if (!id || ids.has(id))
      throw new ModelDocError(
        'E_ARRAY_ID',
        '/placements/' + i + '/id',
        'placement identities must be unique and nonempty'
      )
    ids.add(id)
    const determinant = matrix?.isMatrix4 && matrix.determinant()
    const e = matrix?.elements
    if (
      !determinant ||
      !Number.isFinite(determinant) ||
      determinant <= 0 ||
      !e.every(Number.isFinite) ||
      e[3] !== 0 ||
      e[7] !== 0 ||
      e[11] !== 0 ||
      e[15] !== 1
    )
      throw new ModelDocError(
        'E_ARRAY_MATRIX',
        '/placements/' + i + '/matrix',
        'expected a finite non-mirrored affine transform'
      )
    // Three stores an InstancedMesh matrix in Float32. The authored BV/slot
    // identity cannot claim a different transform than the buffer can hold.
    const stored = e.map(Math.fround)
    nativeMatrix.fromArray(stored)
    const realizedDeterminant = nativeMatrix.determinant()
    if (!stored.every(Number.isFinite) || !Number.isFinite(realizedDeterminant) || realizedDeterminant <= 0)
      precise(i, 'transform becomes nonfinite, singular or mirrored in the native instance buffer')
    const key = JSON.stringify(stored)
    const authored = JSON.stringify(e)
    const previous = adopted.get(key)
    if (previous !== undefined && previous !== authored)
      precise(i, 'distinct placement transforms collapse to the same native instance matrix')
    adopted.set(key, authored)
    const position = JSON.stringify(stored.slice(12, 15))
    const requested = JSON.stringify(e.slice(12, 15))
    const priorSlot = slots.get(position)
    if (priorSlot !== undefined && priorSlot !== requested)
      precise(i, 'distinct placement positions collapse to the same native instance slot')
    slots.set(position, requested)
  }
  const object = buildInstanceBatch(T, source, placements.length, (index) => placements[index]!.matrix)
  object.castShadow = source.castShadow ?? false
  object.receiveShadow = source.receiveShadow ?? false
  return { object, ids: [...ids] }
}
