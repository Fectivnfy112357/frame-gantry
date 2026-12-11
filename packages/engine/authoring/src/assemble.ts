/**
 * `stageAssemble`：三维侧的装配 solver（从 solve.ts 拆出，单文件保持 ≤400 行）。
 *
 * 它只做一件事：把 StageDoc 里的构件、阵列、材质档与灯光骨架**按固定顺序**展开成盒体与变换。
 * 装配在 `scene3d`，这里只产出显式几何与变换列表——不在 authoring 里再造一份场景图。
 */
import { fail } from './errors.ts'
import { geoModule, geoArray, type ModuleKind } from './geometry/module.ts'
import { lightRig } from './shading/material.ts'

export interface StageDocLike {
  units?: string
  modules?: Array<{
    kind: ModuleKind
    params: Record<string, number>
    grid?: { cols: number; rows: number; spacing: [number, number] }
    openings?: Array<{ x: number; y: number; w: number; h: number }>
  }>
  instances?: Array<{
    count: number
    step: [number, number, number]
    kind?: 'linear' | 'ring'
    radius?: number
    origin?: [number, number, number]
  }>
  material?: { grade: string; base: string }
  lights?: { kind: string }
}

export function stageAssemble(stage: StageDocLike): {
  boxes: Array<{ kind: string; min: [number, number, number]; max: [number, number, number] }>
  instances: Array<{ translate: [number, number, number]; rotationY: number }>
  material: { grade: string; base: string } | null
  lights: unknown
} {
  if (typeof stage !== 'object' || stage === null) fail('E_AUTHORING_SOLVE_STAGE', '/', 'expected a stage doc')
  const boxes: Array<{ kind: string; min: [number, number, number]; max: [number, number, number] }> = []
  for (const module of stage.modules ?? []) {
    const built = geoModule(module)
    boxes.push(...built.boxes.map((b) => ({ kind: b.kind, min: b.min, max: b.max })))
  }
  const instances: Array<{ translate: [number, number, number]; rotationY: number }> = []
  for (const inst of stage.instances ?? []) instances.push(...geoArray(inst).transforms)
  const material = stage.material ? { grade: stage.material.grade, base: stage.material.base } : null
  let lights: unknown = null
  if (stage.lights) lights = lightRig({ kind: stage.lights.kind as never }).lights
  return { boxes, instances, material, lights }
}
