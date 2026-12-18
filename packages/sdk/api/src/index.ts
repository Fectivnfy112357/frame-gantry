export { compileAssembly } from '@framegantry/compiler'
export { illustrate, prepareIllustration, type IllustrationDesign } from './illustrate.ts'
export type { AssemblyCompileOptions, AssemblyCompileResult, VehicleCaptureClock } from '@framegantry/compiler'
export { renderArtifact } from './assembly-render.ts'
export { buildHyperframesArgv } from '@framegantry/runtime'
export { inspectFilm } from './inspect.ts'
export type { DiagnosticReport, InspectFilmOptions } from './inspect.ts'
export { describe } from './describe.ts'
export { checkDoc } from './check-doc.ts'
export { loadTheme } from './theme-load.ts'
export { SdkError, RefuseError, InternalError } from '@framegantry/schema'

export { runAssembly, auditPublication, QualityError } from './quality.ts'

export { selectCameraSequence } from './camera-selection.ts'
export type {
  CameraCandidate,
  CameraFact,
  CameraFactObservation,
  CameraSelection,
  CameraSelectionWindow
} from './camera-selection.ts'
