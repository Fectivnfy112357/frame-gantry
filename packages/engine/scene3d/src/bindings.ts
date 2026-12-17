export function createSceneBindings<T>(instancePath: string) {
  if (!instancePath) throw new Error('E_SCENE_BINDING_INPUT: empty instance')
  const objects = new Map<string, T>()
  const required = new Set<string>()
  let sealed = false
  const open = () => {
    if (sealed) throw new Error('E_SCENE_BINDING_CLOSED: ' + instancePath)
  }
  const valid = (id: string) => {
    if (typeof id !== 'string' || !id) throw new Error('E_SCENE_BINDING_INPUT: ' + instancePath)
  }
  return {
    require(id: string) {
      open()
      valid(id)
      required.add(id)
    },
    declare(id: string, object: T) {
      open()
      valid(id)
      if (objects.has(id)) throw new Error('E_SCENE_BINDING_DUPLICATE: ' + instancePath + '/' + id)
      if (object === null || object === undefined)
        throw new Error('E_SCENE_BINDING_MISSING: ' + instancePath + '/' + id)
      objects.set(id, object)
    },
    seal() {
      open()
      for (const id of required)
        if (!objects.has(id)) throw new Error('E_SCENE_BINDING_MISSING: ' + instancePath + '/' + id)
      sealed = true
    },
    read(id: string): T {
      if (!sealed) throw new Error('E_SCENE_BINDING_NOT_READY: ' + instancePath)
      const object = objects.get(id)
      if (object === undefined) throw new Error('E_SCENE_BINDING_MISSING: ' + instancePath + '/' + id)
      return object
    }
  }
}

/** 骨骼名称来自资产映射；只查传入骨架，不在场景树推断对象。 */
export function bindSkeletonBone<T extends { name: string; isBone: boolean }>(
  instancePath: string,
  anchor: string,
  skeleton: { bones: readonly T[] },
  boneName: string,
  asset: string
): T {
  if (!instancePath || !anchor || !boneName || !asset || !Array.isArray(skeleton?.bones))
    throw new Error('E_SCENE_BONE_INPUT: ' + instancePath + '/' + anchor)
  const matches = skeleton.bones.filter((bone) => bone.isBone && bone.name === boneName)
  if (!matches.length)
    throw new Error('E_SCENE_BONE_MISSING: ' + instancePath + '/' + anchor + '/' + boneName + ' asset=' + asset)
  if (matches.length !== 1)
    throw new Error('E_SCENE_BONE_DUPLICATE: ' + instancePath + '/' + anchor + '/' + boneName + ' asset=' + asset)
  return matches[0]!
}

interface SceneBindingNode {
  parent: SceneBindingNode | null
  addEventListener(type: 'removed', listener: () => void): void
  removeEventListener(type: 'removed', listener: () => void): void
}

/**
 * An existing result binding belongs to this object's presence in its owner.
 * Even reusing the same ID and object cannot make a retired generation live.
 */
export function bindSceneObjectLifetime<T extends SceneBindingNode>(
  object: T,
  owner: SceneBindingNode,
  id: string
): () => T {
  let live = true
  if (object.parent !== owner) throw new Error('E_SCENE_BINDING_OWNER: ' + id)
  const retire = () => {
    live = false
    object.removeEventListener('removed', retire)
    owner.removeEventListener('removed', retire)
  }
  object.addEventListener('removed', retire)
  owner.addEventListener('removed', retire)
  return () => {
    if (!live || object.parent !== owner) {
      if (live) retire()
      throw new Error('E_SCENE_BINDING_STALE: ' + id)
    }
    return object
  }
}
