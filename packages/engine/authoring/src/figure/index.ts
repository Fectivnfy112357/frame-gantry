/** figure/ 的成员表：4 个（rig / fk / ik / attach）+ 1 个文档消费者（doc.character）。 */
import { figureRig, figureAttach, RIG_SPEC, ATTACH_SPEC } from './rig.ts'
import { figureFk, figureIk, FK_SPEC, IK_SPEC } from './kinematics.ts'
import { solveCharacter } from './character.ts'
import type { MemberSpec } from '../spec.ts'

export const FIGURE_MEMBERS = {
  'figure.rig': figureRig,
  'figure.fk': figureFk,
  'figure.ik': figureIk,
  'figure.attach': figureAttach
}

/** 角色文档先转为中间表示，绘制时通过命名空间读取。 */
export const FIGURE_DOC_MEMBERS = {
  'doc.character': solveCharacter
}

export const FIGURE_SPECS: MemberSpec[] = [RIG_SPEC, FK_SPEC, IK_SPEC, ATTACH_SPEC]
