/** typography/ 的成员表：3 个（metrics / layout / mask）。 */
import { typeMetrics, typeLayout, typeMask, METRICS_SPEC, LAYOUT_SPEC, MASK_SPEC } from './type.ts'
import type { MemberSpec } from '../spec.ts'

export const TYPOGRAPHY_MEMBERS = {
  'type.metrics': typeMetrics,
  'type.layout': typeLayout,
  'type.mask': typeMask
}

export const TYPOGRAPHY_SPECS: MemberSpec[] = [METRICS_SPEC, LAYOUT_SPEC, MASK_SPEC]
