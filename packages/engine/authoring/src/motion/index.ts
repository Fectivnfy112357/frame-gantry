/** motion/ 的成员表：7 个（camera 4 + anim 3）。 */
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

export const MOTION_SPECS: MemberSpec[] = [
  CAMERA_RIG_SPEC,
  CAMERA_PATH_SPEC,
  CAMERA_MATCH_SPEC,
  CAMERA_DOF_SPEC,
  ANIM_KEY_SPEC,
  ANIM_CURVE_SPEC,
  ANIM_STAGGER_SPEC
]
