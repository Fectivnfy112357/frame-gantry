export interface EntityGroup {
  id: string
  entities: readonly { id: string; object: unknown }[]
}

/** 每个 Three 实例独有的世界坐标快照。只为有消费者的组创建纹理。 */
export function entityData(T: any, scene: any, instance: string, gl?: WebGL2RenderingContext) {
  function fail(detail: string): never {
    throw Object.assign(new Error(instance + ' ' + detail), { code: 'E_ENTITY_DATA' })
  }
  const groups = new Map<string, ReturnType<typeof create>>()
  function create({ id, entities }: EntityGroup) {
    if (!Array.isArray(entities)) fail(id + ' expected entity list')
    const seen = new Set<string>()
    const members = entities
      .map((e) => {
        if (typeof e?.id !== 'string' || !e.id.trim() || seen.has(e.id) || !(e.object as any)?.isObject3D)
          fail(id + ' invalid or duplicate entity ' + e?.id)
        seen.add(e.id)
        return { id: e.id, object: e.object as any }
      })
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    let texture: any
    const readers = new Set<unknown>()
    function acquire(reader: unknown) {
      if (!texture) {
        const width = Math.max(1, members.length)
        if (gl && width > gl.getParameter(gl.MAX_TEXTURE_SIZE)) fail(id + ' exceeds MAX_TEXTURE_SIZE')
        texture = new T.DataTexture(new Float32Array(width * 4), width, 1, T.RGBAFormat, T.FloatType)
        texture.needsUpdate = true
      }
      readers.add(reader)
      return texture
    }
    function release(reader: unknown) {
      if (readers.delete(reader) && !readers.size) {
        texture.dispose()
        texture = undefined
      }
    }
    function update(frame: number) {
      if (!texture || !members.length) return
      const data = texture.image.data
      for (let i = 0; i < members.length; i++) {
        const { id: name, object } = members[i]!
        let parent = object,
          visible = true
        while (parent && parent !== scene) {
          visible = visible && parent.visible
          parent = parent.parent
        }
        if (!parent) fail(id + ' ' + name + ' outside instance scene at frame ' + frame)
        object.updateWorldMatrix(true, false)
        const m = object.matrixWorld.elements
        for (let j = 0; j < 3; j++) {
          data[i * 4 + j] = m[12 + j]
          if (!Number.isFinite(data[i * 4 + j])) fail(id + ' ' + name + ' invalid world position at frame ' + frame)
        }
        data[i * 4 + 3] = visible ? 1 : 0
      }
      texture.needsUpdate = true
    }
    return { acquire, release, update, dispose: () => texture?.dispose() }
  }
  return {
    register(group: EntityGroup) {
      if (typeof group?.id !== 'string' || !group.id.trim() || groups.has(group.id))
        fail('invalid or duplicate group ' + group?.id)
      groups.set(group.id, create(group))
    },
    acquire: (id: string, reader: unknown) => groups.get(id)?.acquire(reader),
    release(reader: unknown) {
      for (const group of groups.values()) group.release(reader)
    },
    update(frame: number) {
      for (const group of groups.values()) group.update(frame)
    },
    dispose() {
      for (const group of groups.values()) group.dispose()
      groups.clear()
    }
  }
}
