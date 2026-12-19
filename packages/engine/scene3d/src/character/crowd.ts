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
  appearanceKey: string
  garment: number
  pose: 'sit' | 'walk' | 'stand'
  position: Vec3
  facing: number
  path?: Vec3[]
  speed?: number
}
const validPoint = (p: Vec3) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)

/** Placement consumes the row layout stream; member identity never uses the index within a walking pair. */
function layoutCrowdRow(T: typeof import('three'), seed: number, row: CrowdRow, rowId: string, layoutKey: string) {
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
  const layoutStream = rngStream(seed, layoutKey + '.layout')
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
        memberId: JSON.stringify([rowId, memberIndex]),
        appearanceKey: layoutKey + '[' + memberIndex++ + ']',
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

/** Distinguish existing authored rows without mixing palette, count or order into member identity. */
export function layoutCrowdRows(T: typeof import('three'), seed: number, rows: readonly CrowdRow[]) {
  const descriptors = rows.map((row, at) => {
    if (!row || !validPoint(row.from) || !validPoint(row.to)) throw Error('E_CAST_ROW')
    const position = 'spectators[' + row.from.join(',') + '>' + row.to.join(',') + ']'
    const intent = JSON.stringify([row.facing, row.walk ?? 0, row.sit ?? false, row.spread ?? 0])
    return { row, position, intent, at }
  })
  // Exact anonymous twins have no input evidence that can distinguish them.
  // Sort by capacity before assigning ordinals; identical rows remain interchangeable.
  descriptors.sort((a, b) => {
    const left = a.position + a.intent,
      right = b.position + b.intent
    return left < right ? -1 : left > right ? 1 : a.row.count - b.row.count
  })
  const duplicates = new Map<string, number>()
  return descriptors
    .map(({ row, position, intent, at }) => {
      const key = JSON.stringify([position, intent])
      const ordinal = duplicates.get(key) ?? 0
      duplicates.set(key, ordinal + 1)
      const rowId = JSON.stringify([key, ordinal])
      // Keep the established visual seed even when a distinct row is added on the same axis.
      return { at, members: layoutCrowdRow(T, seed, row, rowId, position) }
    })
    .sort((a, b) => a.at - b.at)
    .flatMap(({ members }) => members)
}
