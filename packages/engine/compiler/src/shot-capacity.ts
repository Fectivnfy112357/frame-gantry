import type { InstanceEffects } from './shot-effects.ts'

/** 统计新增的受管载荷。主深度只有一个附件，与现有色图的预算分开。 */
export function effectCapacity(group: InstanceEffects, width: number, height: number, screen = false) {
  const { lamps, cuts, views } = group
  const area = width * height
  const shadows = lamps.filter((l) => l.kind === 'rim' || (l.kind === 'studio' && l.keyShadow)).length
  const shaft = lamps.some((l) => l.kind === 'shaft')
  const portal = cuts.some((c) => c.kind === 'portal')
  const dual = cuts.some((c) => 'inputs' in c)
  const mask = cuts.some(
    (c) => c.kind === 'portal' || (c.kind === 'leak' ? c.mask !== undefined : c.mode === 'contour')
  )
  const depth = portal || shaft || screen || views.some((v) => v.focus)
  // 遮罩在 CPU 与 GPU 各保留一个 Float32 平面。未使用遮罩的光带也会绑定全覆盖平面。
  const upload = dual || cuts.some((c) => c.kind === 'leak')
  const pixelBytes = (depth ? 4 : 0) + (shaft ? 8 : 0) + (screen ? 20 : 0) + (dual ? 12 : 0) + (upload ? 8 : 0)
  const residentBytes = pixelBytes * area + shadows * 512 * 512 * 8
  const registration = cuts.some((c) => c.kind === 'match' && c.mode === 'alignCut')
  const scratchBytes = Math.max(mask ? 8 * width : 0, registration ? 12 * area : 0)
  let points = 0
  for (const cue of cuts) {
    const grid = cue.kind === 'match' && cue.mode === 'contour' ? cue.grid : 1
    if ('inputs' in cue || cue.kind === 'leak') points = Math.max(points, grid * grid * area)
  }
  if (![area, residentBytes, scratchBytes, points].every((n) => Number.isSafeInteger(n) && n >= 0) || area === 0)
    throw Error('E_SHOT_CAPACITY: invalid dimensions or overflow')
  return { residentBytes, scratchBytes, points }
}

/** 宿主整页挂载，并在 pagehide 时统一释放。不同实例即使播放窗错开也不能重复领取常驻预算。 */
export function checkEffectCapacity(
  hosts: readonly { three?: { effects?: InstanceEffects; width: number; height: number } }[]
) {
  let total = 0,
    points = 0
  for (const { three } of hosts) {
    if (!three?.effects) continue
    const { effects, width, height } = three
    const capacity = effectCapacity(effects, width, height)
    total += capacity.residentBytes
    points += capacity.points
    if (
      !Number.isSafeInteger(total) ||
      total > effects.limits.residentBytes ||
      capacity.scratchBytes > effects.limits.scratchBytes ||
      !Number.isSafeInteger(points) ||
      points > effects.limits.points
    )
      throw Error('E_SHOT_CAPACITY: composition exceeds declared limit')
  }
}
