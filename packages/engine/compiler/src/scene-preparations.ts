import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodeCheckpointJson, modelAuthoringMembers } from '@framegantry/authoring/internal'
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
  prepareModelPrimitives,
  type ScenePreparedEntry,
  type ScenePureResult
} from '@framegantry/scene3d/internal'
import type { PlannedAsset } from './assets.ts'

const THREE = { ...ThreeCore, RoundedBoxGeometry }

type Kind = ScenePureResult['kind']
export type CompiledScenePreparations = Readonly<Record<string, readonly ScenePreparedEntry[]>>
type PreparedRecord = {
  asset: string
  component: string
  kind: Kind
  key: string
  reads: readonly string[]
  calculations: 0 | 1
}

/** Only deterministic CPU inputs/pure outputs cross builds. The actual scene,
 * materialization, view state and renderer-owned resources remain in the page. */
export function compileScenePreparations(
  workDir: string,
  solver: string,
  assets: readonly PlannedAsset[]
): CompiledScenePreparations {
  const records: PreparedRecord[] = []
  const prepared = new Map<string, Map<string, ScenePreparedEntry>>()
  const sceneOwners = new Set(assets.filter(({ kind }) => kind === 'scene').map(({ componentId }) => componentId))
  const cache = join(workDir, '.scene-preparations', solver)
  const tools = new Set(modelAuthoringMembers.filter((name) => /^(geo|form|path)\./.test(name)))
  function use<K extends Kind>(
    asset: PlannedAsset,
    kind: K,
    input: unknown,
    reads: readonly string[],
    solve: () => Extract<ScenePureResult, { kind: NoInfer<K> }>
  ): Extract<ScenePureResult, { kind: K }> {
    type R = Extract<ScenePureResult, { kind: K }>
    const signature = sceneInputSignature(input)
    const identity = encodeCheckpointJson([asset.componentId, kind, signature, reads])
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
    records.push({ asset: asset.logicalPath, component: asset.componentId, kind, key, reads, calculations })
    const lookup = prepared.get(asset.componentId) ?? new Map<string, ScenePreparedEntry>()
    lookup.set(encodeCheckpointJson([kind, signature]), { input: signature, result })
    prepared.set(asset.componentId, lookup)
    return result
  }

  for (const asset of assets) {
    if (!sceneOwners.has(asset.componentId) || !['scene', 'model-doc'].includes(asset.kind)) continue
    const bytes = readFileSync(join(workDir, asset.diskPath))
    if (sha256Hex(bytes) !== asset.sha256) throw new Error('E_SCENE_PREPARATION: asset differs after admission')
    const raw = JSON.parse(bytes.toString('utf8')) as unknown
    if (asset.kind === 'model-doc') {
      use(asset, 'model', raw, [asset.logicalPath], () => ({
        kind: 'model',
        value: prepareModelPrimitives(THREE, raw, tools)
      }))
      continue
    }
    const scene = scenePreparationInputs(raw)
    const world = use(asset, 'world-layout', scene.world, [asset.logicalPath + '#world'], () => ({
      kind: 'world-layout',
      value: normalizeSceneWorld(scene.world)
    })).value
    if (world.terrain) {
      const input = terrainMeshInput(world.terrain)
      use(asset, 'terrain', input, [asset.logicalPath + '#terrain/{size,segments,seed,heightScale}'], () => ({
        kind: 'terrain',
        value: prepareTerrainMesh(THREE, input)
      }))
    }
    if (scene.camera.type === 'path') {
      const input = { points: scene.camera.points, lookAt: scene.camera.lookAt }
      use(asset, 'camera-path', input, [asset.logicalPath + '#camera/{points,lookAt}'], () => ({
        kind: 'camera-path',
        value: preparePathCoefficients(input)
      }))
    }
  }
  if (records.length) writeFileSync(join(workDir, 'scene-preparation.json'), JSON.stringify(records, null, 2) + '\n')
  return Object.fromEntries([...prepared].map(([owner, entries]) => [owner, [...entries.values()]]))
}
