import { linkageRig, linkageAttach, RIG_SPEC, ATTACH_SPEC } from './rig.ts'
import { linkageFk, linkageIk, FK_SPEC, IK_SPEC } from './kinematics.ts'
import type { MemberSpec } from '../spec.ts'

export const LINKAGE_MEMBERS = {
  'linkage.rig': linkageRig,
  'linkage.fk': linkageFk,
  'linkage.ik': linkageIk,
  'linkage.attach': linkageAttach
}

export const LINKAGE_SPECS: MemberSpec[] = [RIG_SPEC, FK_SPEC, IK_SPEC, ATTACH_SPEC]
