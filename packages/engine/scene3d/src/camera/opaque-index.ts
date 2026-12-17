import { buildTriangleIndex, type TriangleIndex } from '../geometry/bvh.ts'

export const MAX_OPAQUE_TRIANGLES = 10000

type Attribute = {
  array: Float32Array | Uint8Array | Uint16Array | Uint32Array
  version: number
  count: number
  itemSize: number
  normalized: boolean
  updateRanges: unknown[]
  onUploadCallback: () => void
  clearUpdateRanges: () => void
}

function observeSnapshot(attribute: Attribute) {
  const array = attribute.array
  const snapshot = array.slice()
  // Compare exact uploaded bytes without invoking a callback per element.
  // Float32 word views preserve signed zero and make non-finite CPU edits differ.
  const words = (value: Attribute['array']) =>
    value instanceof Float32Array ? new Uint32Array(value.buffer, value.byteOffset, value.length) : value
  const liveWords = words(array)
  const savedWords = words(snapshot)
  const { version, count, itemSize, normalized } = attribute
  let uploaded = false
  let partial = false
  const refersTo = () =>
    attribute.array === array &&
    attribute.version === version &&
    attribute.count === count &&
    attribute.itemSize === itemSize &&
    attribute.normalized === normalized
  const same = () => {
    if (!refersTo() || attribute.updateRanges.length !== 0) return false
    for (let i = 0; i < savedWords.length; i++) if (liveWords[i] !== savedWords[i]) return false
    return true
  }
  return {
    snapshot,
    refersTo,
    markPartial() {
      partial = true
    },
    acknowledge() {
      if (!partial && same()) uploaded = true
    },
    current: () => uploaded && !partial && same()
  }
}

function watch(attribute: Attribute, ownsUpload: () => boolean) {
  const callback = attribute.onUploadCallback
  const clear = attribute.clearUpdateRanges
  let pending: ReturnType<typeof observeSnapshot> | undefined
  const attached = function (this: Attribute) {
    if (ownsUpload()) pending?.acknowledge()
    callback.call(this)
  }
  // WebGLAttributes clears the ranges before invoking onUploadCallback.
  // Remember a ranged submission before that evidence disappears.
  const clearAttached = function (this: Attribute) {
    if (ownsUpload() && this.updateRanges.length > 0) pending?.markPartial()
    clear.call(this)
  }
  const stillAttached = () => attribute.onUploadCallback === attached && attribute.clearUpdateRanges === clearAttached
  attribute.clearUpdateRanges = clearAttached
  attribute.onUploadCallback = attached
  return {
    enroll() {
      if (!stillAttached()) return undefined
      if (!pending?.refersTo()) pending = observeSnapshot(attribute)
      return pending
    },
    attached: stillAttached
  }
}

/** Ownership is per host scene. Each revision is enlisted before its full upload. */
export function createOpaqueGeometryIndex(THREE: any, ownsUpload: () => boolean) {
  const records = new WeakMap<object, { matches: () => boolean; current: () => boolean; get: () => TriangleIndex }>()
  const attributes = new WeakMap<object, ReturnType<typeof watch>>()
  const enlisted = new WeakSet<object>()
  const track = (attribute: Attribute) => {
    let observer = attributes.get(attribute)
    if (!observer) {
      observer = watch(attribute, ownsUpload)
      attributes.set(attribute, observer)
    }
    const revision = observer.enroll()
    if (!revision) return undefined
    return { ...revision, current: () => observer!.attached() && revision.current() }
  }
  return {
    observe(mesh: any) {
      if (!mesh?.isMesh) return
      enlisted.add(mesh)
      const geometry = mesh.geometry
      if (!geometry?.isBufferGeometry || records.get(geometry)?.matches()) return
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
      const i = index ? track(index) : undefined
      if (!p || (index && !i)) return
      const matches = () =>
        geometry.attributes.position === position && geometry.index === index && p.refersTo() && (!i || i.refersTo())
      let tree: TriangleIndex | undefined
      records.set(geometry, {
        matches,
        current: () => matches() && p.current() && (!i || i.current()),
        get: () => {
          if (!tree) {
            const source = new THREE.BufferGeometry()
            source.setAttribute('position', new THREE.BufferAttribute(p.snapshot, 3))
            if (i) source.setIndex(new THREE.BufferAttribute(i.snapshot, 1))
            tree = buildTriangleIndex(source)
          }
          return tree
        }
      })
    },
    get(mesh: any): TriangleIndex | null | undefined {
      if (!enlisted.has(mesh)) return undefined
      const geometry = mesh.geometry as object
      const record = records.get(geometry)
      if (!record) return null
      // CPU edits without needsUpdate are not guaranteed to be reflected in the upload.
      if (!record.current()) return null
      return record.get()
    }
  }
}
