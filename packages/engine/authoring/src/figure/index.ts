/** figure/ 的成员表：4 个（rig / fk / ik / attach）。 */
import { figureRig, figureAttach, RIG_SPEC, ATTACH_SPEC } from './rig.ts'
import { figureFk, figureIk, FK_SPEC, IK_SPEC } from './kinematics.ts'
import type { MemberSpec } from '../spec.ts'

export const FIGURE_MEMBERS = {
  'figure.rig': figureRig,
  'figure.fk': figureFk,
  'figure.ik': figureIk,
  'figure.attach': figureAttach
}

export const FIGURE_SPECS: MemberSpec[] = [RIG_SPEC, FK_SPEC, IK_SPEC, ATTACH_SPEC]
