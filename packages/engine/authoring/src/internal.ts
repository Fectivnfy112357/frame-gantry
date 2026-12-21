/**
 * `@framegantry/authoring/internal`：原子（尺度参照、响应式反馈）。
 *
 * 不进包根：包根的运行期导出面固定为 5 个、31 个求解成员与 3 个文档消费者有各自的口径，
 * 在这里加导出会把那些口径静默改写。与 schema 的 `./internal` 同一做法：私有子路径，
 * 只有引擎内部（compiler 的装配线）与取证脚本消费。
 */
export { anchorRoute, type AnchorRouteInput } from './geometry/anchor-route.ts'
export { catalogEntries } from './catalog.ts'
export { composeIllustration, prepareIllustrationPaint, type IllustrationDesign } from './geometry/illustration.ts'
export { arcSegmentAt, buildArcLength, locateArcLength } from './geometry/arc-length.ts'
export { bindCameraPlan } from './solve.ts'
export { sampleSpline3 } from './geometry/spatial-spline.ts'
export { pathAtPhase } from './geometry/spline.ts'
export { placeScreenLabel, type ScreenLabelRequest } from './geometry/labels.ts'
export { containPanel } from './geometry/relative-panel.ts'
export { createDomainScheduler, encodeCheckpointJson } from './levels.ts'
export type { ResolvedDomainNode, DomainResultIdentity } from './levels.ts'
export { prepareAnimKey, resolveMotionInterpolation, type AnimInterp } from './motion/anim.ts'
export { resolveScale } from './motion/scale.ts'
export type { ScaleDeclaration, ScaleSolution } from './motion/scale.ts'
export {
  resolveResponse,
  auditTrailBinding,
  auditResponseRealization,
  auditResponseBinding
} from './motion/response.ts'
export type {
  ResponseCurve,
  ResponseCurveKind,
  ResponseBindingAuditResult,
  ResponseBindingSample,
  ResponseInput,
  ResponseRealizationSample,
  ResponseRealizationResult,
  ResponseValue,
  TrailAuditSample,
  TrailAuditResult
} from './motion/response.ts'

export { createColorWrites, type ColorWritePoint } from './shading/style.ts'

export const authoringPreparationModule = import.meta.url
export { prepareCharacter } from './motion/rig-track.ts'
export { prepareCameraTrack } from './motion/camera-doc.ts'
export { preparePcmEnvelope } from './motion/pcm-envelope.ts'
