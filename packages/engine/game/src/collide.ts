export interface Aabb {
  x: number
  y: number
  width: number
  height: number
}

/** 严格相交：贴边（差值为 0）不算碰到，避免「站在地面即算撞墙」的常见误判。 */
export function aabbOverlaps(a: Aabb, b: Aabb): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * 扫掠：按每帧位移 (vx, vy) 从 a 出发，求第一次与 target 重叠的帧号（0 = 起点已重叠）。
 * 只检查整数帧。两帧之间穿过目标但未在采样帧重叠，仍返回 null；连续求交不属于此入口。
 */
export function sweepAabb(a: Aabb, velocity: { x: number; y: number }, target: Aabb, maxFrames = 240): number | null {
  if (aabbOverlaps(a, target)) return 0
  for (let f = 1; f <= maxFrames; f++) {
    const moved: Aabb = { ...a, x: a.x + velocity.x * f, y: a.y + velocity.y * f }
    if (aabbOverlaps(moved, target)) return f
  }
  return null
}
