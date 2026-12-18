export const SCENE_INPUT_BINDING = 'scene-inputs.json'

export type SceneInputBinding = { scene: string; models: Record<string, string> }
export type SceneProducer = {
  declaration: SceneInputBinding
  adopted: Readonly<Record<string, string>>
  sources: Readonly<Record<string, string>>
}

export const SCENE_PRODUCER_EXPORT = 'sceneInputBinding'
type AssetDeclaration = { path: string; kind: string }

/** One bound logical scene plus its exact named models. Membership in the
 * already validated component manifest is mandatory for every used name. */
export function parseSceneInputBinding(text: string, assets: readonly AssetDeclaration[]): SceneInputBinding {
  const value: unknown = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('E_SCENE_PREPARATION: invalid binding')
  const binding = value as Partial<SceneInputBinding>
  if (
    Object.keys(binding).some((key) => !['scene', 'models'].includes(key)) ||
    typeof binding.scene !== 'string' ||
    !binding.models ||
    typeof binding.models !== 'object' ||
    Array.isArray(binding.models)
  )
    throw new Error('E_SCENE_PREPARATION: invalid scene/model binding')
  function isDeclared(path: unknown, kind: string): path is string {
    return (
      typeof path === 'string' &&
      path.endsWith('.json') &&
      !path.split('/').some((part) => !part || part === '.' || part === '..') &&
      !path.includes('\\') &&
      assets.some((asset) => asset.path === path && asset.kind === kind)
    )
  }
  if (!isDeclared(binding.scene, 'scene'))
    throw new Error('E_SCENE_PREPARATION: bound scene is not a declared SceneDoc')
  for (const [name, path] of Object.entries(binding.models))
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) || !isDeclared(path, 'model-doc'))
      throw new Error('E_SCENE_PREPARATION: bound model is not a declared ModelDoc: ' + name)
  return { scene: binding.scene, models: binding.models }
}
