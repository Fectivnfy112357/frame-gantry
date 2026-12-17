import { MeshBVH } from 'three-mesh-bvh'

/** Build a query index without mutating the source triangle order. */
export function buildTriangleIndex(geometry: ConstructorParameters<typeof MeshBVH>[0]) {
  return new MeshBVH(geometry, { indirect: true })
}

export type TriangleIndex = ReturnType<typeof buildTriangleIndex>
