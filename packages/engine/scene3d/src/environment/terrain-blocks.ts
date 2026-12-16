/** Visual regions of one regular terrain grid. Source owns material and support geometry. */
export function createTerrainBlocks(THREE: any, source: any, cells: number, blockCells: number) {
  if (!Number.isSafeInteger(blockCells) || blockCells < 1 || blockCells > cells)
    throw new Error('E_TERRAIN_BLOCK: invalid block width')
  const sourceGeo = source.geometry
  const spans = new Map<string, { x: number; z: number; w: number; h: number }>()
  for (let z = 0; z < cells; z += blockCells) {
    for (let x = 0; x < cells; x += blockCells) {
      spans.set(x + ':' + z, { x, z, w: Math.min(blockCells, cells - x), h: Math.min(blockCells, cells - z) })
    }
  }
  const root = new THREE.Group()
  root.name = 'terrain-blocks'
  source.updateMatrix()
  root.matrix.copy(source.matrix)
  root.matrixAutoUpdate = false
  const active = new Map<string, any>()

  function prepare(id: string) {
    const { x, z, w, h } = spans.get(id)!
    const row = w + 1
    const geo = new THREE.BufferGeometry()
    for (const name of ['position', 'normal', 'color']) {
      const original = sourceGeo.getAttribute(name)
      const copy = new Float32Array(row * (h + 1) * 3)
      for (let j = 0; j <= h; j++) {
        const offset = ((j + z) * (cells + 1) + x) * 3
        copy.set(original.array.subarray(offset, offset + row * 3), j * row * 3)
      }
      geo.setAttribute(name, new THREE.BufferAttribute(copy, 3))
    }
    const local = (i: number) => (Math.floor(i / (cells + 1)) - z) * row + (i % (cells + 1)) - x
    const indices = new Uint32Array(w * h * 6)
    for (let j = 0; j < h; j++) {
      const offset = ((j + z) * cells + x) * 6
      for (let k = 0; k < w * 6; k++) indices[j * w * 6 + k] = local(sourceGeo.index.getX(offset + k))
    }
    geo.setIndex(new THREE.BufferAttribute(indices, 1))
    const mesh = new THREE.Mesh(geo, source.material)
    mesh.name = 'terrain:' + id
    mesh.receiveShadow = source.receiveShadow
    mesh.castShadow = source.castShadow
    return mesh
  }

  function setVisible(ids: readonly string[]) {
    const requested = new Set(ids)
    if (requested.size !== ids.length || ids.some((id) => !spans.has(id)))
      throw new Error('E_TERRAIN_BLOCK: unknown or duplicate block')
    const incoming = new Map<string, any>()
    try {
      for (const id of ids) if (!active.has(id)) incoming.set(id, prepare(id))
    } catch (error) {
      for (const mesh of incoming.values()) mesh.geometry.dispose()
      throw error
    }
    for (const [id, mesh] of active) {
      if (requested.has(id)) continue
      root.remove(mesh)
      active.delete(id)
      mesh.geometry.dispose()
    }
    for (const [id, mesh] of incoming) {
      active.set(id, mesh)
      root.add(mesh)
    }
  }
  return { root, ids: [...spans.keys()], setVisible }
}
