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
