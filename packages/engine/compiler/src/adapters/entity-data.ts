import type { createChannelLedger } from './channel-ledger.ts'

export interface EntityGroup {
  id: string
  entities: readonly { id: string; object: unknown }[]
}

/** 每个 Three 实例独有的世界坐标快照。只为有消费者的组创建纹理。 */
export function entityData(
  T: any,
  scene: any,
  instance: string,
  ledger: ReturnType<typeof createChannelLedger>,
  gl?: WebGL2RenderingContext
) {
  function fail(detail: string): never {
    throw Object.assign(new Error(instance + ' ' + detail), { code: 'E_ENTITY_DATA' })
  }
  const groups = new Map<string, number>()
  const key = (id: string) => JSON.stringify([instance, 'entity', id])
  let sourceFrame: number | undefined
  function register({ id, entities }: EntityGroup) {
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
    const width = Math.max(1, members.length)
    groups.set(id, width)
    ledger.register(key(id), {
      channels: ['entity.data'],
      order: 'entity',
      create() {
        const texels = new Float32Array(width * 4)
        const texture = new T.DataTexture(new Float32Array(texels.length), width, 1, T.RGBAFormat, T.FloatType)
        texture.needsUpdate = true
        return {
          draw() {
            if (sourceFrame === undefined) fail(id + ' has no adopted frame')
            if (!members.length) return
            for (let i = 0; i < members.length; i++) {
              const { id: name, object } = members[i]!
              let parent = object,
                visible = true
              while (parent && parent !== scene) {
                visible = visible && parent.visible
                parent = parent.parent
              }
              if (!parent) fail(id + ' ' + name + ' outside instance scene at frame ' + sourceFrame)
              object.updateWorldMatrix(true, false)
              const m = object.matrixWorld.elements
              for (let j = 0; j < 3; j++) {
                texels[i * 4 + j] = m[12 + j]
                if (!Number.isFinite(texels[i * 4 + j]))
                  fail(id + ' ' + name + ' invalid world position at frame ' + sourceFrame)
              }
              texels[i * 4 + 3] = visible ? 1 : 0
            }
            // A rejected entity cannot leave a partially updated texture alive for the next attempt.
            texture.image.data.set(texels)
            texture.needsUpdate = true
          },
          value: () => texture,
          dispose: () => texture.dispose()
        }
      }
    })
  }
  return {
    register(group: EntityGroup) {
      if (typeof group?.id !== 'string' || !group.id.trim() || groups.has(group.id))
        fail('invalid or duplicate group ' + group?.id)
      register(group)
    },
    resource(id: string, reader: string) {
      const width = groups.get(id)
      if (width === undefined) return undefined
      if (gl && width > gl.getParameter(gl.MAX_TEXTURE_SIZE)) fail(id + ' exceeds MAX_TEXTURE_SIZE')
      return ledger.request({
        channel: 'entity.data',
        id: key(id),
        reader,
        size: { width, height: 1, pixelRatio: 1 },
        order: 'entity',
        lifetime: 'instance'
      }).read
    },
    update(frame: number) {
      sourceFrame = frame
      try {
        ledger.draw('entity')
      } finally {
        sourceFrame = undefined
      }
    }
  }
}
