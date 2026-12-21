import { bindSceneObjectLifetime } from '../bindings.ts'
import { bindTerrainBandTile, hasTerrainBandRender, TERRAIN_BAND_COORDINATE } from '../materials/terrain-band-render.ts'

type TerrainBlockIdentity = Readonly<{
  rule: 'regular-terrain-cell'
  candidate: string
  generation: number
}>

/** Visual regions of one regular terrain grid. Source owns material and support geometry. */
export function createTerrainBlocks(THREE: any, source: any, cells: number, blockCells: number) {
  if (!Number.isSafeInteger(blockCells) || blockCells < 1 || blockCells > cells)
    throw new Error('E_TERRAIN_BLOCK: invalid block width')
  const spans = new Map<string, { x: number; z: number; w: number; h: number }>()
  for (let z = 0; z < cells; z += blockCells) {
    for (let x = 0; x < cells; x += blockCells) {
      spans.set(x + ':' + z, { x, z, w: Math.min(blockCells, cells - x), h: Math.min(blockCells, cells - z) })
    }
  }
  const root = new THREE.Group()
  root.name = 'terrain-blocks'
  if (source.matrixAutoUpdate) source.updateMatrix()
  root.matrix.copy(source.matrix)
  root.matrixAutoUpdate = false
  const band = hasTerrainBandRender(source)
  const attributes: [string, number][] = [
    ['position', 3],
    ['normal', 3],
    ['color', 3]
  ]
  if (band) attributes.push([TERRAIN_BAND_COORDINATE, 2])
  type Block = { mesh: any; sourceIds: number[]; identity: TerrainBlockIdentity; readMesh?: () => any }
  const active = new Map<string, Block>()
  const levels = new Map<string, number>()
  // Generations belong to the mathematical cell, never to a slot in the
  // active list. Retiring a visual resource does not retire physical terrain.
  const generations = new Map<string, number>()
  function readRevision() {
    const { geometry, material } = source
    const index = geometry.index
    const data = attributes.map(([name]) => geometry.getAttribute(name))
    if (
      (band && hasTerrainBandRender(source) !== band) ||
      !index ||
      index.count !== cells * cells * 6 ||
      geometry.drawRange.start !== 0 ||
      geometry.drawRange.count < index.count ||
      Array.isArray(material) ||
      data.some(
        (attr, i) =>
          !attr ||
          attr.isInterleavedBufferAttribute ||
          attr.itemSize !== attributes[i]![1] ||
          attr.count !== (cells + 1) ** 2
      )
    )
      throw new Error('E_TERRAIN_BLOCK: source no longer describes the complete regular grid')
    return [index, ...data].flatMap((attribute) => [attribute, attribute.version])
  }
  let revision = readRevision()
  const sameRevision = (next: readonly unknown[]) => next.every((value, i) => value === revision[i])
  const topologyModified = (next: readonly unknown[]) => next[0] !== revision[0] || next[1] !== revision[1]
  let allowCoarse = band?.allowCoarse ?? true

  function prepare(id: string, step: number) {
    const { x, z, w, h } = spans.get(id)!
    const geo = new THREE.BufferGeometry()
    const draw: number[] = []
    const sourceIds: number[] = []
    const compact = new Map<number, number>()
    const vertex = (gx: number, gz: number) => adopted(gz * (cells + 1) + gx)
    function adopted(sourceId: number) {
      const previous = compact.get(sourceId)
      if (previous !== undefined) return previous
      const next = sourceIds.length
      sourceIds.push(sourceId)
      compact.set(sourceId, next)
      return next
    }
    if (step === 1) {
      for (let j = z; j <= z + h; j++) for (let i = x; i <= x + w; i++) vertex(i, j)
      for (let j = z; j < z + h; j++)
        for (let k = 0; k < w * 6; k++) {
          const sourceId = source.geometry.index.getX((j * cells + x) * 6 + k)
          const gx = sourceId % (cells + 1)
          const gz = Math.floor(sourceId / (cells + 1))
          if (!Number.isSafeInteger(sourceId) || gx < x || gx > x + w || gz < z || gz > z + h)
            throw new Error('E_TERRAIN_BLOCK: source triangle crosses a declared tile')
          draw.push(adopted(sourceId))
        }
    } else {
      for (let j = z; j < z + h; j += step) {
        for (let i = x; i < x + w; i += step) {
          const right = i + step
          const bottom = j + step
          if (i !== x && j !== z && right !== x + w && bottom !== z + h) {
            const [a, b, c, d] = [vertex(i, j), vertex(right, j), vertex(i, bottom), vertex(right, bottom)]
            draw.push(a!, c!, b!, b!, c!, d!)
            continue
          }
          // Keep every perimeter vertex of the block, regardless of the neighbor's detail level.
          const ring = [vertex(i, j)]
          for (let k = i === x ? 1 : step; k <= step; k += i === x ? 1 : step) ring.push(vertex(i, j + k))
          for (let k = bottom === z + h ? 1 : step; k <= step; k += bottom === z + h ? 1 : step)
            ring.push(vertex(i + k, bottom))
          for (let k = right === x + w ? 1 : step; k <= step; k += right === x + w ? 1 : step)
            ring.push(vertex(right, bottom - k))
          if (j === z) for (let k = 1; k < step; k++) ring.push(vertex(right - k, j))
          const center = vertex(i + step / 2, j + step / 2)
          for (let k = 0; k < ring.length; k++) draw.push(center, ring[k]!, ring[(k + 1) % ring.length]!)
        }
      }
    }
    for (const [name, size] of attributes) {
      const original = source.geometry.getAttribute(name)
      const copy = new Float32Array(sourceIds.length * size)
      sourceIds.forEach((sourceId, i) =>
        copy.set(original.array.subarray(sourceId * size, (sourceId + 1) * size), i * size)
      )
      geo.setAttribute(name, new THREE.BufferAttribute(copy, size))
    }
    geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(draw), 1))
    if (band) bindTerrainBandTile(source, geo)
    const mesh = new THREE.Mesh(geo, source.material)
    mesh.name = 'terrain:' + id
    mesh.receiveShadow = source.receiveShadow
    mesh.castShadow = source.castShadow
    const generation = (generations.get(id) ?? 0) + 1
    if (!Number.isSafeInteger(generation)) throw Error('E_TERRAIN_BLOCK: exhausted resource generation')
    const identity: TerrainBlockIdentity = Object.freeze({ rule: 'regular-terrain-cell', candidate: id, generation })
    return { mesh, sourceIds, identity }
  }

  function equalAttributes(block: Block) {
    return attributes.every(([name, size]) => {
      const current = source.geometry.getAttribute(name).array
      const prior = block.mesh.geometry.getAttribute(name).array
      return block.sourceIds.every((sourceId, i) => {
        for (let c = 0; c < size; c++) if (current[sourceId * size + c] !== prior[i * size + c]) return false
        return true
      })
    })
  }

  function apply(ids: readonly string[], desired: (id: string) => number, next = readRevision()) {
    const requested = new Set(ids)
    if (requested.size !== ids.length || ids.some((id) => !spans.has(id)))
      throw new Error('E_TERRAIN_BLOCK: unknown or duplicate block')
    const steps = new Map(ids.map((id) => [id, desired(id)]))
    const incoming = new Map<string, Block>()
    const changed = !sameRevision(next)
    const newTopology = topologyModified(next)
    try {
      for (const id of ids) {
        const step = steps.get(id)!
        const present = active.get(id)
        if (!present || levels.get(id) !== step || newTopology || (changed && !equalAttributes(present)))
          incoming.set(id, prepare(id, step))
      }
    } catch (error) {
      for (const { mesh } of incoming.values()) mesh.geometry.dispose()
      throw error
    }
    for (const [id, { mesh }] of active) {
      if (requested.has(id) && !incoming.has(id)) continue
      root.remove(mesh)
      active.delete(id)
      levels.delete(id)
      mesh.geometry.dispose()
    }
    for (const [id, block] of incoming) {
      root.add(block.mesh)
      block.readMesh = bindSceneObjectLifetime(block.mesh, root, 'terrain/' + id)
      active.set(id, block)
      generations.set(id, block.identity.generation)
      levels.set(id, steps.get(id)!)
    }
    for (const { identity } of active.values()) {
      const mesh = readAllocation(identity)
      mesh.material = source.material
      mesh.castShadow = source.castShadow
      mesh.receiveShadow = source.receiveShadow
    }
    revision = next
    if (newTopology) allowCoarse = false
  }
  const readCenters = () =>
    new Map(
      [...spans].map(([id, { x, z, w, h }]) => {
        const p = source.geometry.getAttribute('position')
        const a = z * (cells + 1) + x
        const b = (z + h) * (cells + 1) + x + w
        return [id, new THREE.Vector3((p.getX(a) + p.getX(b)) / 2, 0, (p.getZ(a) + p.getZ(b)) / 2)]
      })
    )
  const readBounds = () =>
    new Map(
      [...spans].map(([id, { x, z, w, h }]) => {
        const p = source.geometry.getAttribute('position')
        const box = new THREE.Box3()
        const point = new THREE.Vector3()
        for (let j = z; j <= z + h; j++)
          for (let i = x; i <= x + w; i++) box.expandByPoint(point.fromBufferAttribute(p, j * (cells + 1) + i))
        return [id, box]
      })
    )
  let centers = readCenters()
  let bounds = readBounds()
  let boundsPosition = revision.slice(2, 4)
  let requested: readonly string[] = []
  function refreshBounds(next: readonly unknown[]) {
    if (next[2] === boundsPosition[0] && next[3] === boundsPosition[1]) return
    centers = readCenters()
    bounds = readBounds()
    boundsPosition = next.slice(2, 4)
  }
  function copyTransform() {
    if (source.matrixAutoUpdate) source.updateMatrix()
    if (!root.matrix.equals(source.matrix)) {
      root.matrix.copy(source.matrix)
      root.matrixWorldNeedsUpdate = true
    }
  }

  function setVisible(ids: readonly string[]) {
    const next = readRevision()
    const nearOnly = !allowCoarse || topologyModified(next)
    apply(ids, (id) => (nearOnly ? 1 : (levels.get(id) ?? 1)), next)
    refreshBounds(next)
    copyTransform()
    requested = [...ids]
  }
  function updateDetail(
    camera: { x: number; y: number; z: number },
    near: number,
    clip?: { projection: readonly number[]; inverseWorld: readonly number[] }
  ) {
    if (![camera.x, camera.y, camera.z, near].every(Number.isFinite) || near <= 0)
      throw new Error('E_TERRAIN_BLOCK: invalid view distance')
    const next = readRevision()
    const nearOnly = !allowCoarse || topologyModified(next)
    refreshBounds(next)
    copyTransform()
    root.updateWorldMatrix(true, false)
    const world = new THREE.Vector3()
    let visible = requested
    // Never drop an offscreen shadow caster. Missing or invalid clip data keeps all requested blocks.
    if (
      clip &&
      !source.castShadow &&
      [clip.projection, clip.inverseWorld].every((matrix) => matrix.length === 16 && matrix.every(Number.isFinite))
    ) {
      const view = new THREE.Matrix4().fromArray(clip.inverseWorld)
      const projection = new THREE.Matrix4().fromArray(clip.projection).multiply(view)
      const frustum = new THREE.Frustum().setFromProjectionMatrix(projection)
      if (
        frustum.planes.every(
          (plane: any) =>
            Number.isFinite(plane.constant) && Number.isFinite(plane.normal.lengthSq()) && plane.normal.lengthSq() > 0
        )
      ) {
        const box = new THREE.Box3()
        visible = requested.filter((id) => {
          box.copy(bounds.get(id)).applyMatrix4(root.matrixWorld)
          // Keep boxes on a clip plane despite Float32 projection rounding in the renderer.
          const scale = Math.max(
            1,
            ...box.min.toArray().map(Math.abs),
            ...box.max.toArray().map(Math.abs),
            Math.abs(camera.x),
            Math.abs(camera.y),
            Math.abs(camera.z)
          )
          return !Number.isFinite(scale) || frustum.intersectsBox(box.expandByScalar(scale * 2 ** -18))
        })
      }
    }
    apply(
      visible,
      (id) => {
        const { w, h } = spans.get(id)!
        if (nearOnly || w % 2 || h % 2) return 1
        world.copy(centers.get(id)).applyMatrix4(root.matrixWorld)
        return Math.hypot(world.x - camera.x, world.y - camera.y, world.z - camera.z) < near ? 1 : 2
      },
      next
    )
    return [...levels].sort(([a], [b]) => a.localeCompare(b))
  }
  function readAllocation(lease: TerrainBlockIdentity) {
    const block = active.get(lease?.candidate)
    // The lease belongs to the live producer, not a serialized guess.
    if (!block || block.identity !== lease) throw Error('E_TERRAIN_BLOCK_STALE: missing or retired visual resource')
    return block.readMesh!()
  }
  return {
    root,
    ids: [...spans.keys()],
    setVisible,
    updateDetail,
    allocation(id: string): TerrainBlockIdentity | null {
      return active.get(id)?.identity ?? null
    },
    readAllocation
  }
}
