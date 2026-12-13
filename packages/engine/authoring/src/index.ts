/** 通过 authoring 命名空间公开基础成员、文档求解与预算信息。组合求解器复用相同成员，文档校验由 SDK 的 checkDoc 负责。 */
import { GEOMETRY_MEMBERS } from './geometry/index.ts'
import { SHADING_MEMBERS } from './shading/index.ts'
import { FIGURE_MEMBERS, FIGURE_DOC_MEMBERS } from './figure/index.ts'
import { TYPOGRAPHY_MEMBERS } from './typography/index.ts'
import { MOTION_MEMBERS, MOTION_DOC_MEMBERS } from './motion/index.ts'
import { AUTHORING_BUDGETS, AUTHORING_SOLVER_VERSION } from './levels.ts'

export const authoring = {
  ...GEOMETRY_MEMBERS,
  ...SHADING_MEMBERS,
  ...FIGURE_MEMBERS,
  ...TYPOGRAPHY_MEMBERS,
  ...MOTION_MEMBERS,
  ...FIGURE_DOC_MEMBERS,
  ...MOTION_DOC_MEMBERS,
  /** 求解器版本（T 集合）与三级预算；数值可调、降级语义不可调 */
  meta: { solverVersion: AUTHORING_SOLVER_VERSION, budgets: AUTHORING_BUDGETS }
}

export { shapeSolve, cameraSolve, motionSolve } from './solve.ts'
export { stageAssemble } from './assemble.ts'
export type {
  SolveQuery,
  SolveShapeDoc,
  SolveShapePart,
  ShapeSolveResult,
  ResolvedLayer,
  UnitReport,
  CameraPlan,
  CameraShot,
  MotionDocLike,
  MotionTrackLike
} from './solve.ts'
// 只导出类型：常量表（MEMBER_NAMES / AUTHORING_CATALOG）不进包根，包根运行期导出维持 5 个。
// describe读的是 `catalog.json`（由 npm run authoring:catalog 生成），不是深导入。
export type { StageDocLike } from './assemble.ts'
export type { MemberName } from './catalog.ts'
export type { MemberSpec, JsonSchema } from './spec.ts'
export type { AuthoringDegrade, SolveLevel, BakedTable, BakeInput, LevelBudget, L1Budget, L2Budget } from './levels.ts'
export type { CharacterQuery, BoneState, SlotState, RigState } from './figure/character.ts'
export type { TimelineQuery, TimelineTable } from './motion/timeline.ts'
export type { CameraDocQuery, CameraDocState } from './motion/camera-doc.ts'

export type { RibbonScene } from './figure/ribbon.ts'
