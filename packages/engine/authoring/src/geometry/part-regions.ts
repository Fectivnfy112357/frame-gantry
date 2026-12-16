type Reject = (field: string, reason: string) => never
type Shape = { length: number; width: number; turn: number }
export type Region = Shape & { center: number; halfSpan: number }

export function partRegions(
  raw: unknown,
  groups: readonly { id?: unknown; attach?: unknown; link?: unknown }[],
  reject: Reject
) {
  const targets = new Map<string, Region[]>()
  if (raw === undefined) return targets
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) return reject('regions', 'expected 1–8 angular regions')
  for (const [index, item] of raw.entries()) {
    const path = 'regions/' + index
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).some((k) => !['groups', 'center', 'halfSpan', 'length', 'width', 'turn'].includes(k))
    )
      return reject(path, 'expected angular region')
    const ids: unknown = item.groups
    if (!Array.isArray(ids) || !ids.length || ids.length > groups.length || new Set(ids).size !== ids.length)
      return reject(path + '/groups', 'expected unique names of independent groups')
    function number(key: string, min: number, max: number, fallback?: number): number {
      const value = item[key] === undefined ? fallback : item[key]
      if (!Number.isFinite(value) || value < min || value > max)
        return reject(path + '/' + key, 'region value out of range')
      return value
    }
    const region = {
      center: number('center', -360, 360),
      halfSpan: number('halfSpan', 0.001, 180),
      length: number('length', 0.2, 2, 1),
      width: number('width', 0.2, 2, 1),
      turn: number('turn', -90, 90, 0)
    }
    for (const id of ids) {
      if (typeof id !== 'string' || !groups.some((g) => g?.id === id && g.attach === undefined && g.link === undefined))
        return reject(path + '/groups', 'expected existing independent groups')
      const list = targets.get(id) ?? []
      list.push(region)
      targets.set(id, list)
    }
  }
  return targets
}

// 在间距校正前采样，避免轮廓大小和排布互相反馈。重叠权重超过 1 后取加权平均。
export function applyRegions(shape: Shape, phase: number, regions: readonly Region[]) {
  let weight = 0,
    length = 0,
    width = 0,
    turn = 0
  for (const r of regions) {
    const delta = phase - (r.center * Math.PI) / 180
    const t = (Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) * 180) / (Math.PI * r.halfSpan)
    if (t >= 1) continue
    const w = (1 - t) * (1 - t) * (1 + 2 * t)
    weight += w
    length += (r.length - 1) * w
    width += (r.width - 1) * w
    turn += r.turn * w
  }
  const scale = Math.max(1, weight)
  shape.length *= 1 + length / scale
  shape.width *= 1 + width / scale
  shape.turn += turn / scale
}
