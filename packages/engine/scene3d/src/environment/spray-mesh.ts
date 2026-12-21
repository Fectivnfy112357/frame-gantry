import { prepareSpray } from './spray.ts'

/** The renderer adopter owns buffers and never allocates one for an empty event window. */
export function mountSpray(
  T: any,
  sources: Parameters<typeof prepareSpray>[1],
  count: number,
  radius: number,
  material: () => any
) {
  const prepared = prepareSpray(T, sources, count, radius)
  if (!prepared.capacity) return null
  // A missing required theme value must fail before geometry is allocated.
  const paint = material()
  let geometry: InstanceType<typeof T.SphereGeometry> | undefined
  let root: InstanceType<typeof T.InstancedMesh>
  try {
    geometry = new T.SphereGeometry(radius, 7, 5)
    root = new T.InstancedMesh(geometry, paint, prepared.capacity)
  } catch (error) {
    geometry?.dispose()
    paint.dispose()
    throw error
  }
  root.frustumCulled = false
  root.count = 0
  let live = true
  root.addEventListener('removed', () => {
    live = false
  })
  return {
    root,
    atSeconds(seconds: number) {
      if (!live) throw new Error('E_SPRAY_STALE: spray was removed')
      const count = prepared.sampleAt(seconds, (index, matrix) => root.setMatrixAt(index, matrix))
      root.count = count
      root.instanceMatrix.clearUpdateRanges()
      if (count) {
        root.instanceMatrix.addUpdateRange(0, count * 16)
        root.instanceMatrix.needsUpdate = true
      }
    }
  }
}
