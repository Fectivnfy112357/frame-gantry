/**
 * `@framegantry/authoring` 的包根：**恰好 6 个运行期导出符号**（设计 §2.7.2 的导出面口径）。
 *
 *   1 个命名空间 `authoring`（31 个求解成员 + 4 个文档消费者 + 1 个 meta，只给 describe/宿主用）
 *   4 个 solver：`shapeSolve` / `cameraSolve` / `stageAssemble` / `motionSolve`
 *   1 个 `checkDoc`：编译前闭包预检（复用 schema 的唯一实现，不在本包重写一份）
 *
 * 为什么成员挂在命名空间上而不是逐个导出：工件形态上限按「包根 export 条数」算，
 * 31 个成员逐个导出会让包根瞬间越过 25 的门槛；而 describe 需要的是「成员表」，
 * 命名空间正好是那张表。`catalog.json` 由 `npm run authoring:catalog` 从 `src/catalog.ts` 生成。
 *
 * **P4 批三（D4/D5）加的三样东西都挂在命名空间上，不加包根导出**：
 *  - `doc.character` / `doc.timeline` / `doc.camera`：三份资产文档各自的求解入口。
 *    它们不在 §7.2 的 31 个候选名里（那份表是「求解函数」，这三条是「文档 → 中间表示」），
 *    所以不进 `MEMBER_NAMES` 与 `catalog.json`——否则「31 个求解」这个口径会被静默改写。
 *  - `doc.subject`：调用方提供两档采样观测与门槛，返回只读构图/可见性报告；不采帧、不改画面。
 *  - `meta`：求解器版本与三级预算。fingerprint 的 T 集合读这里，避免为常量大开一个包根导出。
 */
import { checkDocResult } from '@framegantry/schema'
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
  /** 求解器版本（T 集合）与三级预算（D5）；数值可调、降级语义不可调 */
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
// 只导出类型：常量表（MEMBER_NAMES / AUTHORING_CATALOG）不进包根，否则运行期导出会变成 9 个。
// describe（P5）读的是 `catalog.json`（由 npm run authoring:catalog 生成），不是深导入。
export type { StageDocLike } from './assemble.ts'
export type { MemberName } from './catalog.ts'
export type { MemberSpec, JsonSchema } from './spec.ts'
export type { AuthoringDegrade, SolveLevel, BakedTable, BakeInput, LevelBudget, L1Budget, L2Budget } from './levels.ts'
export type { CharacterQuery, BoneState, SlotState, RigState } from './figure/character.ts'
export type { TimelineQuery, TimelineTable } from './motion/timeline.ts'
export type { CameraDocQuery, CameraDocState } from './motion/camera-doc.ts'

/** checkDoc：与 sdk 的 `checkDoc` 是同一个实现（schema 的 `checkDocResult`），只在这里复出一份入口。 */
export const checkDoc = checkDocResult
