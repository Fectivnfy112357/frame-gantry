import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  authoringPreparationModule,
  encodeCheckpointJson,
  modelAuthoringMembers
} from '@framegantry/authoring/internal'
import * as ThreeCore from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { sha256Hex } from '@framegantry/schema'
import {
  prepareTerrainMesh,
  normalizeSceneWorld,
  preparePathCoefficients,
  sceneInputSignature,
  scenePreparationInputs,
  terrainMeshInput,
  scenePreparationModule,
  modelPrimitiveInput,
  prepareModelDocument,
  prepareModelPrimitive,
  type ScenePreparedEntry,
  type ScenePureResult
} from '@framegantry/scene3d/internal'
import { parseSceneInputBinding, type SceneProducer } from './scene-input-binding.ts'
import type { PlannedAsset } from './assets.ts'

const THREE = { ...ThreeCore, RoundedBoxGeometry }

type Kind = ScenePureResult['kind']
type CompiledSceneProducer = SceneProducer & { values: readonly ScenePreparedEntry[] }
export type CompiledScenePreparations = Readonly<Record<string, CompiledSceneProducer>>
type PreparedRecord = {
  asset: string
  component: string
  kind: Kind
  key: string
  reads: readonly string[]
  object?: string
  calculations: 0 | 1
}

const NODE_SCENE_PREPARATION_PROTOCOL = 'framegantry-scene-preparation/1'

let nodeImplementation: Promise<string> | undefined
function nodeImplementationDigest() {
  return (nodeImplementation ??= (async () => {
    const thisModule = fileURLToPath(import.meta.url)
    const pureProviders = [...new Set([scenePreparationModule, authoringPreparationModule])]
      .map((url) => fileURLToPath(url))
      .filter((path) => path !== thisModule)
    // The installed SDK bundles internal Node modules into the executable
    // containing this function. Source execution instead resolves the actual
    // provider modules here. Neither case requires .ts beside a packed file.
    const references = [
      ...pureProviders,
      fileURLToPath(import.meta.resolve('three')),
      fileURLToPath(import.meta.resolve('three/examples/jsm/geometries/RoundedBoxGeometry.js'))
    ]
    const resolved = await build({
      stdin: {
        contents: references.map((path, i) => 'export * as provider' + i + ' from ' + JSON.stringify(path)).join('\n'),
        resolveDir: dirname(thisModule)
      },
      platform: 'node',
      format: 'esm',
      bundle: true,
      write: false,
      legalComments: 'none',
      logLevel: 'silent'
    })
    return sha256Hex(
      encodeCheckpointJson([
        NODE_SCENE_PREPARATION_PROTOCOL,
        process.versions.node,
        process.versions.v8,
        sha256Hex(readFileSync(thisModule)),
        sha256Hex(resolved.outputFiles[0]!.contents)
      ])
    )
  })())
}

/** Only deterministic CPU inputs/pure outputs cross builds. The actual scene,
 * materialization, view state and renderer-owned resources remain in the page. */
export async function compileScenePreparations(
  workDir: string,
  browserImplementation: string,
  assets: readonly PlannedAsset[],
  bindings: ReadonlyMap<string, string>
): Promise<CompiledScenePreparations> {
  if (!bindings.size) return {}
  const solver = sha256Hex(encodeCheckpointJson([browserImplementation, await nodeImplementationDigest()]))
  const records: PreparedRecord[] = []
  const producers = new Map<string, SceneProducer>()
  const prepared = new Map<string, Map<string, ScenePreparedEntry>>()
  const cache = join(workDir, '.scene-preparations', solver)
  const tools = new Set(modelAuthoringMembers.filter((name) => /^(geo|form|path)\./.test(name)))
  function use<K extends Kind>(
    asset: PlannedAsset,
    kind: K,
    input: unknown,
    reads: readonly string[],
    solve: () => Extract<ScenePureResult, { kind: NoInfer<K> }>,
    object?: string
  ): Extract<ScenePureResult, { kind: K }> {
    type R = Extract<ScenePureResult, { kind: K }>
    const signature = sceneInputSignature(input)
    const identity = encodeCheckpointJson([asset.componentId, kind, signature])
    const key = sha256Hex(identity)
    const path = join(cache, key + '.json')
    let result: R | undefined
    try {
      if (statSync(path).size <= 32_000_000) {
        const sealed = JSON.parse(readFileSync(path, 'utf8')) as { payload?: string; digest?: string }
        if (typeof sealed.payload === 'string' && sha256Hex(sealed.payload) === sealed.digest) {
          const row = JSON.parse(sealed.payload) as { identity?: string; result?: R }
          if (row.identity === identity && row.result?.kind === kind) result = row.result
        }
      }
    } catch {
      // Absent or damaged derived data authorizes no reuse.
    }
    const calculations = result === undefined ? 1 : 0
    if (!result) {
      result = solve()
      const payload = encodeCheckpointJson({ identity, result })
      mkdirSync(cache, { recursive: true })
      const pending = path + '.' + randomBytes(12).toString('hex')
      try {
        writeFileSync(pending, encodeCheckpointJson({ payload, digest: sha256Hex(payload) }), { flag: 'wx' })
        // Every same-key writer has the same bytes; readers open either a full
        // previous value or this full value, never a work file.
        renameSync(pending, path)
      } finally {
        rmSync(pending, { force: true })
      }
    }
    records.push({
      asset: asset.logicalPath,
      component: asset.componentId,
      kind,
      key,
      reads,
      ...(object ? { object } : {}),
      calculations
    })
    const lookup = prepared.get(asset.componentId) ?? new Map<string, ScenePreparedEntry>()
    lookup.set(encodeCheckpointJson([kind, signature]), { input: signature, result })
    prepared.set(asset.componentId, lookup)
    return result
  }

  function admitted(component: string, file: string, kind: PlannedAsset['kind']) {
    const asset = assets.find((row) => row.componentId === component && row.logicalPath === file && row.kind === kind)
    if (!asset)
      throw new Error('E_SCENE_PREPARATION: bound asset is not in the compiled closure: ' + component + '#' + file)
    const bytes = readFileSync(join(workDir, asset.diskPath))
    if (sha256Hex(bytes) !== asset.sha256) throw new Error('E_SCENE_PREPARATION: asset differs after admission')
    return { asset, raw: JSON.parse(bytes.toString('utf8')) as unknown }
  }
  for (const [component, source] of bindings) {
    const available = assets.filter(({ componentId }) => componentId === component)
    const binding = parseSceneInputBinding(
      source,
      available.map(({ logicalPath: path, kind }) => ({ path, kind }))
    )
    const { asset, raw } = admitted(component, binding.scene, 'scene')
    const scene = scenePreparationInputs(raw)
    const world = use(asset, 'world-layout', scene.world, [binding.scene + '#world'], () => ({
      kind: 'world-layout',
      value: normalizeSceneWorld(scene.world)
    })).value
    if (world.terrain) {
      const input = terrainMeshInput(world.terrain)
      use(asset, 'terrain', input, [binding.scene + '#terrain/{size,segments,seed,heightScale}'], () => ({
        kind: 'terrain',
        value: prepareTerrainMesh(THREE, input)
      }))
    }
    if (scene.camera.type === 'path') {
      const input = { points: scene.camera.points, lookAt: scene.camera.lookAt }
      use(asset, 'camera-path', input, [binding.scene + '#camera/{points,lookAt}'], () => ({
        kind: 'camera-path',
        value: preparePathCoefficients(input)
      }))
    }
    const adopted = Object.fromEntries(
      world.entities.map(({ model }) => {
        const file = Object.hasOwn(binding.models, model) && binding.models[model]
        if (!file) throw new Error('E_SCENE_PREPARATION: missing bound model ' + component + '/' + model)
        return [model, file]
      })
    )
    const modelFiles = new Set(Object.values(adopted))
    for (const path of Object.values(binding.models)) {
      if (!modelFiles.has(path) && available.some((asset) => asset.logicalPath === path && asset.required))
        throw new Error('E_SCENE_PREPARATION: required bound model is not adopted: ' + component + '#' + path)
    }
    const sources = new Map([[binding.scene, asset.sha256]])
    for (const file of modelFiles) {
      const model = admitted(component, file, 'model-doc')
      sources.set(file, model.asset.sha256)
      const doc = use(model.asset, 'model', model.raw, [file], () => ({
        kind: 'model',
        value: prepareModelDocument(model.raw, tools)
      })).value
      for (const node of doc.nodes) {
        const input = modelPrimitiveInput(node, doc.unitScale)
        if (!input) continue
        use(
          model.asset,
          'model-geometry',
          input,
          [file + '#nodes/' + node.id + '/shape'],
          () => ({
            kind: 'model-geometry',
            value: prepareModelPrimitive(THREE, input, node.id)
          }),
          node.id
        )
      }
    }
    producers.set(component, { declaration: binding, adopted, sources: Object.fromEntries(sources) })
  }
  if (records.length) writeFileSync(join(workDir, 'scene-preparation.json'), JSON.stringify(records, null, 2) + '\n')
  return Object.fromEntries(
    [...producers].map(([owner, producer]) => [
      owner,
      { ...producer, values: [...(prepared.get(owner)?.values() ?? [])] }
    ])
  )
}
