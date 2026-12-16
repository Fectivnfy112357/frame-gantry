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
import { solveCharacter } from './rig-track.ts'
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

export const MOTION_DOC_MEMBERS = {
  'doc.character': solveCharacter,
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
