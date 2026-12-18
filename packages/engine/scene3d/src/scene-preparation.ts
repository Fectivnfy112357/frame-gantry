import { encodeCheckpointJson } from '@framegantry/authoring/internal'
import type { PreparedTerrain, SceneWorld } from './scene-doc.ts'
import type { PathCoefficients } from './camera/path-coefficients.ts'
import type { PreparedModel } from './model-doc.ts'

export type ScenePureResult =
  | { kind: 'world-layout'; value: SceneWorld }
  | { kind: 'terrain'; value: PreparedTerrain }
  | { kind: 'model'; value: PreparedModel }
  | { kind: 'model-geometry'; value: object }
  | { kind: 'camera-path'; value: PathCoefficients }

export interface ScenePreparedEntry {
  input: string
  result: ScenePureResult
}
export type ScenePreparedSource = (kind: ScenePureResult['kind'], input: string) => ScenePureResult | undefined

export const sceneInputSignature = (data: unknown) => encodeCheckpointJson(data)
