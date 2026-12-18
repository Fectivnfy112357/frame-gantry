export { prepareTerrainMesh, normalizeSceneWorld, scenePreparationInputs, terrainMeshInput } from './scene-doc.ts'
export { preparePathCoefficients } from './camera/path-coefficients.ts'
export { modelPrimitiveInput, prepareModelDocument, prepareModelPrimitive } from './model-doc.ts'
export { sceneInputSignature, type ScenePreparedEntry, type ScenePureResult } from './scene-preparation.ts'

export const scenePreparationModule = import.meta.url
