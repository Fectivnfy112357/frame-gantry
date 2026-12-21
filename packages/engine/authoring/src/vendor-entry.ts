import { cameraDof } from './motion/camera.ts'
/**
 * authoring 的页面侧入口：宿主以 `<script src="./vendor/authoring.min.js">` 注入，
 * 再由 bootstrap 调 `install(window)`。**两条通道分得很清楚**：
 *
 *  - `solve`（L0 / L2）：mount 期一次。几何装配、角色烘焙、时间线值表都在这里算完；
 *  - `query`（L1）：drawAt 期可用的纯查询（相机位姿、轨道取值），O(1)、无表、受 4 ms 预算约束。
 *
 * 这里**故意不带 checkDoc**：`checkDoc` 的实现来自 `@framegantry/schema`，把它打进页面
 * 等于把 zod 塞进每个工程的 vendor。文档闭包预检在编译期做（node 侧），页面只需要求解。
 */
import { AUTHORING_BUDGETS, AUTHORING_SOLVER_VERSION, type AuthoringDegrade } from './levels.ts'
import { shapeSolve, bindCameraPlan, cameraSolve, motionSolve } from './solve.ts'
import { stageAssemble } from './assemble.ts'
import { solveRibbons } from './geometry/ribbon.ts'
import { composeIllustration, type IllustrationDesign } from './geometry/illustration.ts'
import { fail } from './errors.ts'
import { shapeTools } from './geometry/shape-tools.ts'
import { preparePcmEnvelope } from './motion/pcm-envelope.ts'
import { prepareSourceTime, prepareSpringResponse } from '@framegantry/det'
import { solveCharacter, prepareCharacter } from './motion/rig-track.ts'
import { solveTimeline } from './motion/timeline.ts'
import { solveCameraDoc, prepareCameraTrack } from './motion/camera-doc.ts'
import { pathAtPhase } from './geometry/spline.ts'
import { anchorRoute } from './geometry/anchor-route.ts'
import { placeScreenLabel } from './geometry/labels.ts'
import { solvePartPattern } from './geometry/part-pattern.ts'
import { solvePartSurface } from './geometry/part-surface.ts'
import { prepareParts } from './figure/parts.ts'
import { solveLayout } from './geometry/layout.ts'
import { scaleSeries } from './geometry/scale.ts'
import type { ShapeGlyphInput } from './typography/glyphs.ts'
import { prepareTypography } from './typography/prepare.ts'

export const AUTHORING_GLOBAL = '__renderSdkAuthoring'

export function install(win: any): any {
  if (win && win[AUTHORING_GLOBAL]) return win[AUTHORING_GLOBAL]
  const api = {
    version: AUTHORING_SOLVER_VERSION,
    levels: AUTHORING_BUDGETS,
    bindCameraPlan,
    cameraDof,
    /** L0 静态预计算 + L2 有界烘焙（mount 期一次） */
    solve: {
      ...shapeTools,
      sourceTime: prepareSourceTime,
      pcmEnvelope: preparePcmEnvelope,
      springResponse: prepareSpringResponse,
      cameraTrack: prepareCameraTrack,
      characterTrack: prepareCharacter,
      shape: shapeSolve,
      layout: solveLayout,
      partPattern: solvePartPattern,
      partSurface: solvePartSurface,
      parts: prepareParts,
      scaleSeries,
      stage: stageAssemble,
      character: solveCharacter,
      ribbon: solveRibbons,
      typography(input: ShapeGlyphInput & { contourTolerance: number }) {
        if (!input.font) fail('E_AUTHORING_FONT_MISSING', '/font', 'expected a loaded font asset')
        return prepareTypography(input)
      },
      illustrate(
        pixi: { texture(spec: { width: number; height: number }): { commit(image: unknown): void } },
        design: IllustrationDesign,
        position: { x: number; y: number } | undefined,
        render: ((scene: ReturnType<typeof composeIllustration>) => unknown) | undefined
      ) {
        if (typeof render !== 'function' || typeof pixi?.texture !== 'function')
          fail('E_AUTHORING_ILLUSTRATION', '/pixi', 'needs a Pixi mount')
        const scene = composeIllustration(design)
        const image = render(scene)
        pixi
          .texture({ width: scene.width, height: scene.height, ...(position ? { x: position.x, y: position.y } : {}) })
          .commit(image)
      },
      timeline: solveTimeline,
      camera: solveCameraDoc,
      // 容器锚点路由：纯函数，挂载期取一次就能建几何；
      // 同一个成员在 query 侧逐帧可查（见下），组件按需要选通道。
      anchor: anchorRoute
    },
    /** L1 逐帧纯查询（drawAt 期可用） */
    query: {
      screenLabel: placeScreenLabel,
      camera: cameraSolve,
      motion: motionSolve,
      // 路径的**归一化弧长**采样：相位取唯一时钟 motionPhase，
      // 逐帧纯查询、无跨帧状态；组件不自己算弧长，也不另起一套时钟。
      path: pathAtPhase,
      // 容器锚点路由：按声明的容器 rect 解正交直角折线，
      // 随容器变化而变化（不退化成固定位置）；纯函数，逐帧可查。
      anchor: anchorRoute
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
