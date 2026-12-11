/** geometry/ 的成员表：10 个求解成员（7 个 §7.2 候选 + 3 个 D4 侧 geo.*）。 */
import { formPath, PATH_SPEC } from './path.ts'
import { pathSpline, pathAt, SPLINE_SPEC, PATH_AT_SPEC } from './spline.ts'
import { formOffset, formMeasure, OFFSET_SPEC, MEASURE_SPEC } from './offset.ts'
import { formBoolean, formMirror, BOOLEAN_SPEC, MIRROR_SPEC } from './boolean.ts'
import { geoModule, geoArray, geoScatter, MODULE_SPEC, ARRAY_SPEC, SCATTER_SPEC } from './module.ts'
import type { MemberSpec } from '../spec.ts'

export const GEOMETRY_MEMBERS = {
  'form.path': formPath,
  'form.offset': formOffset,
  'form.boolean': formBoolean,
  'form.mirror': formMirror,
  'form.measure': formMeasure,
  'path.spline': pathSpline,
  'path.at': pathAt,
  'geo.module': geoModule,
  'geo.array': geoArray,
  'geo.scatter': geoScatter
}

export const GEOMETRY_SPECS: MemberSpec[] = [
  PATH_SPEC,
  OFFSET_SPEC,
  BOOLEAN_SPEC,
  MIRROR_SPEC,
  MEASURE_SPEC,
  SPLINE_SPEC,
  PATH_AT_SPEC,
  MODULE_SPEC,
  ARRAY_SPEC,
  SCATTER_SPEC
]
