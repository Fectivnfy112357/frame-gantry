/**
 * authoring 的页面侧入口（D5）：宿主以 `<script src="./vendor/authoring.min.js">` 注入，
 * 再由 bootstrap 调 `install(window)`。**两条通道分得很清楚**：
 *
 *  - `solve`（L0 / L2）：mount 期一次。几何装配、角色烘焙、时间线值表都在这里算完；
 *  - `query`（L1）：drawAt 期可用的纯查询（相机位姿、轨道取值），O(1)、无表、受 4 ms 预算约束。
 *
 * 这里**故意不带 checkDoc**：`checkDoc` 的实现来自 `@framegantry/schema`，把它打进页面
 * 等于把 zod 塞进每个工程的 vendor。文档闭包预检在编译期做（node 侧），页面只需要求解。
 */
import { AUTHORING_BUDGETS, AUTHORING_SOLVER_VERSION, type AuthoringDegrade } from './levels.ts'
import { shapeSolve, cameraSolve, motionSolve } from './solve.ts'
import { stageAssemble } from './assemble.ts'
import { solveCharacter } from './figure/character.ts'
import { solveTimeline } from './motion/timeline.ts'
import { solveCameraDoc } from './motion/camera-doc.ts'
import { MEMBER_NAMES } from './catalog.ts'
import { paintPixels } from '../../../../src/tooling/demo/pixel-paint/paint.ts'
import { drawPixelScene } from '../../../../src/tooling/demo/pixel-paint/drawing.ts'
import { pixelTools } from '../../../../src/tooling/demo/pixel-paint/layout.ts'
import { renderPixelSketch } from '../../../../src/tooling/demo/pixel-paint/render-sketch.ts'
import { figureSketchTools, renderFigureSketch } from '../../../../src/tooling/demo/pixel-figure/figure-sketch.ts'

export const AUTHORING_GLOBAL = '__renderSdkAuthoring'

export function install(win: any): any {
  if (win && win[AUTHORING_GLOBAL]) return win[AUTHORING_GLOBAL]
  const api = {
    version: AUTHORING_SOLVER_VERSION,
    levels: AUTHORING_BUDGETS,
    // ModelDoc 只允许 authoring 清单中能产出几何/路径的求解成员；scene3d 不反向 import 本包。
    toolNames: MEMBER_NAMES.filter((name) => /^(geo|form|path)\./.test(name)),
    /** L0 静态预计算 + L2 有界烘焙（mount 期一次） */
    solve: {
      pixelPaint: paintPixels,
      pixelScene: drawPixelScene,
      pixelTools,
      pixelSketch: renderPixelSketch,
      pixelFigureTools: figureSketchTools,
      pixelFigure: renderFigureSketch,
      shape: shapeSolve,
      stage: stageAssemble,
      character: solveCharacter,
      timeline: solveTimeline,
      camera: solveCameraDoc
    },
    /** L1 逐帧纯查询（drawAt 期可用） */
    query: {
      camera: cameraSolve,
      motion: motionSolve
    }
  }
  if (win) win[AUTHORING_GLOBAL] = api
  return api
}

/** 降级记录的规范化出口：宿主与组件共用，保证进 fingerprint 的字段集合一致。 */
export function toDegradedRecord(input: AuthoringDegrade): AuthoringDegrade {
  return {
    node: input.node,
    level: input.level,
    reason: input.reason,
    ...(input.errorBound !== undefined ? { errorBound: input.errorBound } : {}),
    ...(input.storageMode !== undefined ? { storageMode: input.storageMode } : {})
  }
}
