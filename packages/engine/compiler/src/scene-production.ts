import type { SceneInputBinding, SceneProducer } from './scene-input-binding.ts'

/** Bind the executed component export to the compiler-signed declaration and
 * run that owner’s production reader. No component code is run to discover
 * paths, and the camera/world materializer is the same as ordinary mounts. */
export async function prepareSceneProducer<T>(
  { declaration, adopted, sources }: SceneProducer,
  emitted: unknown,
  asset: (path: string) => string,
  mount: (scene: unknown, models: Record<string, unknown>) => T
): Promise<Awaited<T>> {
  const actual =
    emitted && typeof emitted === 'object' && !Array.isArray(emitted)
      ? (emitted as Partial<SceneInputBinding>)
      : undefined
  const declaredModels = actual?.models
  if (
    !actual ||
    !Object.hasOwn(actual, 'scene') ||
    !Object.hasOwn(actual, 'models') ||
    Object.keys(actual).length !== 2 ||
    actual.scene !== declaration.scene ||
    !declaredModels ||
    typeof declaredModels !== 'object' ||
    Array.isArray(declaredModels) ||
    Object.keys(declaredModels).length !== Object.keys(declaration.models).length ||
    Object.entries(declaration.models).some(
      ([name, file]) => !Object.hasOwn(declaredModels, name) || declaredModels[name] !== file
    )
  )
    throw new Error('E_SCENE_PREPARATION: executed producer registration differs from the compiled declaration')

  async function read(file: string): Promise<unknown> {
    const response = await fetch(asset(file))
    if (!response.ok) throw new Error('E_SCENE_PREPARATION: cannot read registered input: ' + file)
    const bytes = await response.arrayBuffer()
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
      n.toString(16).padStart(2, '0')
    ).join('')
    if (!Object.hasOwn(sources, file) || hash !== sources[file])
      throw new Error('E_SCENE_PREPARATION: registered input changed: ' + file)
    return JSON.parse(new TextDecoder().decode(bytes))
  }
  const scene = await read(declaration.scene)
  const files = new Map<string, Promise<unknown>>()
  const models = await Promise.all(
    Object.entries(adopted).map(async ([name, file]) => {
      if (!files.has(file)) files.set(file, read(file))
      return [name, await files.get(file)] as const
    })
  )
  return await mount(scene, Object.fromEntries(models))
}
