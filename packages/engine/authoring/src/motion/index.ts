/** motion/ 的成员表：7 个（camera 4 + anim 3）+ 3 个文档消费者（doc.timeline / doc.camera / doc.subject）。 */
import {
  cameraRig,
  cameraPath,
  cameraMatch,
  cameraDof,
  CAMERA_RIG_SPEC,
  CAMERA_PATH_SPEC,
  CAMERA_MATCH_SPEC,
  CAMERA_DOF_SPEC
} from './camera.ts'
import { animKey, animCurve, animStagger, ANIM_KEY_SPEC, ANIM_CURVE_SPEC, ANIM_STAGGER_SPEC } from './anim.ts'
import { solveTimeline } from './timeline.ts'
import { solveCameraDoc } from './camera-doc.ts'
import { checkSubject } from './subject-check.ts'
import type { MemberSpec } from '../spec.ts'

export const MOTION_MEMBERS = {
  'camera.rig': cameraRig,
  'camera.path': cameraPath,
  'camera.match': cameraMatch,
  'camera.dof': cameraDof,
  'anim.key': animKey,
  'anim.curve': animCurve,
  'anim.stagger': animStagger
}

/** 文档消费者（同 figure/index.ts 的口径：不进 31 的清单，但在命名空间上可达）。 */
export const MOTION_DOC_MEMBERS = {
  'doc.timeline': solveTimeline,
  'doc.camera': solveCameraDoc,
  'doc.subject': checkSubject
}

export const MOTION_SPECS: MemberSpec[] = [
  CAMERA_RIG_SPEC,
  CAMERA_PATH_SPEC,
  CAMERA_MATCH_SPEC,
  CAMERA_DOF_SPEC,
  ANIM_KEY_SPEC,
  ANIM_CURVE_SPEC,
  ANIM_STAGGER_SPEC
]
