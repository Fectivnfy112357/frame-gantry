/**
 * `@framegantry/authoring` 的包根：**恰好 6 个导出符号**（设计 §2.7.2 的导出面口径）。
 *
 *   1 个命名空间 `authoring`（31 个可调用成员，只给 describe 用，不展开成 31 个导出）
 *   4 个 solver：`shapeSolve` / `cameraSolve` / `stageAssemble` / `motionSolve`
 *   1 个 `checkDoc`：编译前闭包预检（复用 schema 的唯一实现，不在本包重写一份）
 *
 * 为什么成员挂在命名空间上而不是逐个导出：工件形态上限按「包根 export 条数」算，
 * 31 个成员逐个导出会让包根瞬间越过 25 的门槛；而 describe 需要的是「成员表」，
 * 命名空间正好是那张表。`catalog.json` 由 `npm run authoring:catalog` 从 `src/catalog.ts` 生成。
 */
import { checkDocResult } from '@framegantry/schema'
import { GEOMETRY_MEMBERS } from './geometry/index.ts'
import { SHADING_MEMBERS } from './shading/index.ts'
import { FIGURE_MEMBERS } from './figure/index.ts'
import { TYPOGRAPHY_MEMBERS } from './typography/index.ts'
import { MOTION_MEMBERS } from './motion/index.ts'

export const authoring = {
  ...GEOMETRY_MEMBERS,
  ...SHADING_MEMBERS,
  ...FIGURE_MEMBERS,
  ...TYPOGRAPHY_MEMBERS,
  ...MOTION_MEMBERS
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
  MotionDoc,
  MotionTrack
} from './solve.ts'
// 只导出类型：常量表（MEMBER_NAMES / AUTHORING_CATALOG）不进包根，否则运行期导出会变成 9 个。
// describe（P5）读的是 `catalog.json`（由 npm run authoring:catalog 生成），不是深导入。
export type { StageDocLike } from './assemble.ts'
export type { MemberName } from './catalog.ts'
export type { MemberSpec, JsonSchema } from './spec.ts'

/** checkDoc：与 sdk 的 `checkDoc` 是同一个实现（schema 的 `checkDocResult`），只在这里复出一份入口。 */
export const checkDoc = checkDocResult
