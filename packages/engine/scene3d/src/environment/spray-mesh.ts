import { prepareSpray } from './spray.ts'

/** The renderer adopter owns buffers and never allocates one for an empty event window. */
export function mountSpray(
  T: any,
  sources: Parameters<typeof prepareSpray>[1],
  fps: number,
  count: number,
  radius: number,
  material: () => any
) {
  const prepared = prepareSpray(T, sources, fps, count, radius)
  if (!prepared.capacity) return null
  const root = new T.InstancedMesh(new T.SphereGeometry(radius, 7, 5), material(), prepared.capacity)
  root.frustumCulled = false
  root.count = 0
  let live = true
  root.addEventListener('removed', () => {
    live = false
  })
  return {
    root,
    setFrame(frame: number) {
      if (!live) throw new Error('E_SPRAY_STALE: spray was removed')
      const count = prepared.sampleAt(frame / fps, (index, matrix) => root.setMatrixAt(index, matrix))
      root.count = count
      root.instanceMatrix.clearUpdateRanges()
      if (count) {
        root.instanceMatrix.addUpdateRange(0, count * 16)
        root.instanceMatrix.needsUpdate = true
      }
    }
  }
}
