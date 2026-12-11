/** shading/ 的成员表：7 个（4 个 §7.2 候选 + 3 个 material/light）。描边不在这里：K-1 的 G-2 把它并入 form.offset。 */
import { celRamp, paletteRamp, paletteLock, CEL_RAMP_SPEC, PALETTE_RAMP_SPEC, PALETTE_LOCK_SPEC } from './ramp.ts'
import { celShade, CEL_SHADE_SPEC } from './shade.ts'
import {
  materialGrade,
  materialSurface,
  lightRig,
  MATERIAL_GRADE_SPEC,
  MATERIAL_SURFACE_SPEC,
  LIGHT_RIG_SPEC
} from './material.ts'
import type { MemberSpec } from '../spec.ts'

export const SHADING_MEMBERS = {
  'cel.ramp': celRamp,
  'cel.shade': celShade,
  'palette.ramp': paletteRamp,
  'palette.lock': paletteLock,
  'material.grade': materialGrade,
  'material.surface': materialSurface,
  'light.rig': lightRig
}

export const SHADING_SPECS: MemberSpec[] = [
  CEL_RAMP_SPEC,
  CEL_SHADE_SPEC,
  PALETTE_RAMP_SPEC,
  PALETTE_LOCK_SPEC,
  MATERIAL_GRADE_SPEC,
  MATERIAL_SURFACE_SPEC,
  LIGHT_RIG_SPEC
]
