import type { Vec3 } from '@framegantry/schema'

export type FollowPoint = { distance: number; height: number; azimuth?: number; damping?: number }
/** 跟随已采用的目标位置。阻尼沿用 SceneDoc 的定距缩放，不借用上一帧。 */
export function followPoint(p: { x: number; y: number; z: number }, spec: FollowPoint) {
  const az = ((spec.azimuth ?? 0) * Math.PI) / 180
  const damping = spec.damping ?? 0
  if (
    ![p.x, p.y, p.z, az, damping, spec.distance, spec.height].every(Number.isFinite) ||
    spec.distance <= 0 ||
    damping < 0 ||
    damping > 1
  )
    throw Error('E_SCENE_CAMERA_FOLLOW: invalid point or offset')
  const d = spec.distance * (1 - damping * 0.25)
  return {
    position: [p.x + Math.sin(az) * d, p.y + spec.height, p.z + Math.cos(az) * d] as Vec3,
    lookAt: [p.x, p.y, p.z] as Vec3
  }
}
