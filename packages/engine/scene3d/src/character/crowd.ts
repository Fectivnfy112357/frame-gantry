import { rngStream } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'

export type CrowdRow = Readonly<{
  from: Vec3
  to: Vec3
  count: number
  facing: number
  walk?: number
  sit?: boolean
  spread?: number
}>

type CrowdMember = {
  memberId: string
  garment: number
  pose: 'sit' | 'walk' | 'stand'
  position: Vec3
  facing: number
  path?: Vec3[]
  speed?: number
}
const validPoint = (p: Vec3) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)

/** Placement consumes the row layout stream; member identity never uses the index within a walking pair. */
export function layoutCrowdRow(T: typeof import('three'), seed: number, row: CrowdRow) {
  const { from, to, count, facing, walk = 0, sit = false, spread = 0 } = row
  if (
    !validPoint(from) ||
    !validPoint(to) ||
    !Number.isFinite(spread) ||
    spread < 0 ||
    !Number.isFinite(facing) ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    !Number.isFinite(walk) ||
    walk < 0 ||
    walk > 1
  )
    throw new Error('E_CAST_ROW')
  // 群体没有逐人 ID：用稳定组标识 + 组内索引；组间布局互不推进游标
  const rowLabel = 'spectators[' + from.join(',') + '>' + to.join(',') + ']'
  const layoutStream = rngStream(seed, rowLabel + '.layout')
  const layout = () => layoutStream.next()
  const delta = new T.Vector3(...to).sub(new T.Vector3(...from))
  const length = delta.length()
  const axis = delta.normalize()
  const across = new T.Vector3(-axis.z, 0, axis.x).normalize()
  if ((count > 1 || spread > 0) && across.lengthSq() === 0) throw new Error('E_CAST_ROW')
  // 每人先保留一个肩宽。剩余空间分给行人轨迹和组间空隙，伙伴相向而站。
  const margin = Math.min(0.64, length / count)
  const free = Math.max(0, length - margin * count)
  const blocks = []
  let weight = 0
  for (let i = 0; i < count;) {
    const moving = !sit && free / count > 0.15 && layout() < walk
    const pair = !sit && !moving && i + 1 < count && layout() < 0.67
    const space = moving ? 1.7 + layout() : 0.18 + layout() ** 2 * 1.9
    blocks.push({ moving, pair, space })
    weight += space
    i += pair ? 2 : 1
  }
  let start = margin * 0.5
  let memberIndex = 0
  const ground: CrowdMember[] = []
  for (const { moving, pair, space } of blocks) {
    const extra = (free * space) / weight
    const extent = extra * (moving ? 0.9 : pair ? 0.21 : 0)
    start += (extra - extent) * 0.5
    const reverse = moving && layout() < 0.5
    const travel = reverse ? -extent : extent
    const offset = (layout() * 2 - 1) * spread
    for (let j = 0; j < (pair ? 2 : 1); j++) {
      const position = new T.Vector3(...from)
        .addScaledVector(axis, start + j * (margin + extent) + (reverse ? extent : 0))
        .addScaledVector(across, j ? offset * 0.43 + (layout() * 2 - 1) * spread * 0.57 : offset)
      const partner = Math.atan2(axis.x, axis.z) + j * Math.PI - facing
      const angle = pair ? Math.atan2(Math.sin(partner), Math.cos(partner)) * 0.72 : 0
      ground.push({
        memberId: rowLabel + '[' + memberIndex++ + ']',
        garment: layout(),
        pose: sit ? 'sit' : moving ? 'walk' : 'stand',
        position: position.toArray(),
        facing: facing + angle + (layout() - 0.5) * (sit ? 0.52 : pair ? 0.55 : 1.74),
        ...(moving
          ? {
              path: [[0, 0, 0], axis.clone().multiplyScalar(travel).toArray()] as Vec3[],
              speed: 0.5 + 0.55 * layout()
            }
          : {})
      })
    }
    start += (pair ? 2 : 1) * margin + (extra + extent) * 0.5
  }
  return ground
}
