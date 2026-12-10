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

/**
 * 文档消费者：不在 §7.2 的 31 个候选名里（它们是「求解函数」，本键是「文档 → 中间表示」的入口），
 * 因此**不进** `MEMBER_NAMES`/`catalog.json`，但仍在包根的 `authoring` 命名空间上可达。
 */
export const FIGURE_DOC_MEMBERS = {
  'doc.character': solveCharacter
}

export const FIGURE_SPECS: MemberSpec[] = [RIG_SPEC, FK_SPEC, IK_SPEC, ATTACH_SPEC]
