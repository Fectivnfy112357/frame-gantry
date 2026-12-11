import { gameFail } from './errors.ts'

export interface TrailPoint {
  x: number
  y: number
}

export interface TrailRibbon {
  width: number
  pointCount: number
  /** 左边界按历史顺序，右边界逆序，拼成闭合带状多边形。 */
  polygon: TrailPoint[]
}

function unit(x: number, y: number, pointer: string): TrailPoint {
  const length = Math.hypot(x, y)
  if (length <= 1e-12) gameFail('E_GAME_TRAIL_SEGMENT', pointer, 'adjacent history points must be distinct')
  return { x: x / length, y: y / length }
}

/**
 * trail.ribbon：历史轨迹 → 带宽多边形。只依赖显式点列与宽度，不读时钟、不累积状态。
 * width 缺省 1；点列少于 2 项或含非有限坐标时具名拒绝。
 */
export function trailRibbon(points: readonly TrailPoint[], width = 1): TrailRibbon {
  if (!Array.isArray(points) || points.length < 2) {
    gameFail('E_GAME_TRAIL_POINTS', '/points', 'history must contain at least two points')
  }
  if (!Number.isFinite(width) || width <= 0) {
    gameFail('E_GAME_TRAIL_WIDTH', '/width', 'width must be a finite positive number')
  }
  points.forEach((point, i) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      gameFail('E_GAME_TRAIL_POINT', '/points/' + i, 'point coordinates must be finite')
    }
  })

  const half = width / 2
  const left: TrailPoint[] = []
  const right: TrailPoint[] = []
  for (let i = 0; i < points.length; i++) {
    const current = points[i] as TrailPoint
    const prev = points[Math.max(0, i - 1)] as TrailPoint
    const next = points[Math.min(points.length - 1, i + 1)] as TrailPoint
    const incoming = i > 0 ? unit(current.x - prev.x, current.y - prev.y, '/points/' + i) : null
    const outgoing = i + 1 < points.length ? unit(next.x - current.x, next.y - current.y, '/points/' + (i + 1)) : null

    let tangent: TrailPoint
    if (incoming && outgoing) {
      const combinedX = incoming.x + outgoing.x
      const combinedY = incoming.y + outgoing.y
      tangent = Math.hypot(combinedX, combinedY) <= 1e-12 ? outgoing : unit(combinedX, combinedY, '/points/' + i)
    } else {
      tangent = (incoming ?? outgoing) as TrailPoint
    }
    const normal = { x: -tangent.y, y: tangent.x }
    const neighbor = (outgoing ?? incoming) as TrailPoint
    const neighborNormal = { x: -neighbor.y, y: neighbor.x }
    const projection = Math.max(0.25, Math.abs(normal.x * neighborNormal.x + normal.y * neighborNormal.y))
    const offset = Math.min(half / projection, half * 4)
    left.push({ x: current.x + normal.x * offset, y: current.y + normal.y * offset })
    right.push({ x: current.x - normal.x * offset, y: current.y - normal.y * offset })
  }
  return { width, pointCount: points.length, polygon: [...left, ...right.reverse()] }
}

/** 命名空间形态与设计名 trail.ribbon 一致，和具名函数共用同一实现。 */
export const trail = { ribbon: trailRibbon }
