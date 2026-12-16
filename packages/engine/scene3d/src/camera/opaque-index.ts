import { MeshBVH } from 'three-mesh-bvh'

export const MAX_OPAQUE_TRIANGLES = 10000

type Attribute = {
  array: Float32Array | Uint8Array | Uint16Array | Uint32Array
  version: number
  count: number
  itemSize: number
  normalized: boolean
  updateRanges: unknown[]
  onUploadCallback: () => void
}

function watch(attribute: Attribute) {
  const array = attribute.array
  const snapshot = array.slice()
  const { version, count, itemSize, normalized } = attribute
  let uploaded = false
  const same = () =>
    attribute.array === array &&
    attribute.version === version &&
    attribute.count === count &&
    attribute.itemSize === itemSize &&
    attribute.normalized === normalized &&
    attribute.updateRanges.length === 0 &&
    snapshot.every((value, i) => Object.is(array[i], value))

  const callback = attribute.onUploadCallback
  attribute.onUploadCallback = function () {
    if (same()) uploaded = true
    callback.call(this)
  }
  return { snapshot, current: () => uploaded && same() }
}

/** Ownership is per host scene. A revised mesh must enlist new buffer objects before first upload. */
export function createOpaqueGeometryIndex(THREE: any) {
  const records = new WeakMap<object, { current: () => boolean; build: () => MeshBVH }>()
  const attributes = new WeakMap<object, ReturnType<typeof watch>>()
  const enlisted = new WeakSet<object>()
  const trees = new WeakMap<object, MeshBVH>()
  const track = (attribute: Attribute) => {
    const existing = attributes.get(attribute)
    if (existing) return existing
    const observed = watch(attribute)
    attributes.set(attribute, observed)
    return observed
  }
  return {
    observe(mesh: any) {
      if (!mesh?.isMesh) return
      enlisted.add(mesh)
      const geometry = mesh.geometry
      if (!geometry?.isBufferGeometry || records.has(geometry)) return
      const position: Attribute | undefined = geometry.attributes.position
      const index: Attribute | null = geometry.index
      if (
        !position ||
        !(position.array instanceof Float32Array) ||
        position.itemSize !== 3 ||
        position.normalized ||
        position.count * 3 !== position.array.length ||
        position.count > 3 * MAX_OPAQUE_TRIANGLES ||
        (index?.count ?? position.count) > 3 * MAX_OPAQUE_TRIANGLES ||
        (index?.count ?? position.count) % 3 !== 0 ||
        position.updateRanges?.length !== 0 ||
        (index &&
          (!(
            index.array instanceof Uint8Array ||
            index.array instanceof Uint16Array ||
            index.array instanceof Uint32Array
          ) ||
            index.itemSize !== 1 ||
            index.normalized ||
            index.count !== index.array.length ||
            index.updateRanges?.length !== 0 ||
            index.array.some((value) => value >= position.count))) ||
        !position.array.every(Number.isFinite)
      )
        return
      const p = track(position)
      const i = index ? track(index) : null
      records.set(geometry, {
        current: () =>
          geometry.attributes.position === position && geometry.index === index && p.current() && (!i || i.current()),
        build: () => {
          const source = new THREE.BufferGeometry()
          source.setAttribute('position', new THREE.BufferAttribute(p.snapshot, 3))
          if (i) source.setIndex(new THREE.BufferAttribute(i.snapshot, 1))
          return new MeshBVH(source, { indirect: true })
        }
      })
    },
    get(mesh: any): MeshBVH | null | undefined {
      if (!enlisted.has(mesh)) return undefined
      const geometry = mesh.geometry as object
      const record = records.get(geometry)
      if (!record) return null
      // CPU edits without needsUpdate are not guaranteed to be reflected in the upload.
      if (!record.current()) return null
      let tree = trees.get(geometry)
      if (!tree) {
        tree = record.build()
        trees.set(geometry, tree)
      }
      return tree
    }
  }
}
