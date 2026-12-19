export { prepareTerrainMesh, normalizeSceneWorld, scenePreparationInputs, terrainMeshInput } from './scene-doc.ts'
export { preparePathCoefficients } from './camera/path-coefficients.ts'
export { fitObservedDistance, readShotFraming, type ObservedShotFraming } from './camera/framing.ts'
export { modelPrimitiveInput, prepareModelDocument, prepareModelPrimitive } from './model-doc.ts'
export { sceneInputSignature, type ScenePreparedEntry, type ScenePureResult } from './scene-preparation.ts'

export const scenePreparationModule = import.meta.url
export {
  readViewTrace,
  vehicleChaseView,
  VEHICLE_VIEW_VERSION,
  VIEW_TRACE_MAX_BASE64,
  hasViewTraceShape,
  type ViewBasis,
  type ViewTrace
} from './motion/vehicle-view-history.ts'

export { snapshotDrawnBounds } from './geometry/bounds.ts'
