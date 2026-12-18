import { ModelDocError } from '../model-doc.ts'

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
  }
  const object = new T.InstancedMesh(source.geometry, source.material, placements.length)
  object.castShadow = source.castShadow ?? false
  object.receiveShadow = source.receiveShadow ?? false
  placements.forEach(({ matrix }, index) => object.setMatrixAt(index, matrix))
  object.instanceMatrix.needsUpdate = true
  return { object, ids: [...ids] }
}
