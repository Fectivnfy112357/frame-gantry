import { PARTICLE_BUDGET } from '@framegantry/game'

type Window = { from: number; to: number; count: number; version: string }
export function createPointBudget(limit = PARTICLE_BUDGET) {
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > PARTICLE_BUDGET)
    throw Error('E_GAME_PARTICLE_BUDGET: limit')
  const leases = new Map<object, Window & { id: string; owner: string }>()
  function measure() {
    // 同一世界点表可有多份视图缓冲。只在该表第一份启用和最后一份退出时改活动点数。
    const rows = [...leases.values()].flatMap(({ id, from, to, count }) => [
      { id, time: from, count },
      { id, time: to, count: -count }
    ])
    rows.sort((a, b) => a.time - b.time || a.count - b.count)
    const views = new Map<string, number>()
    let peak = 0,
      current = 0
    for (const { id, time, count } of rows) {
      const active = views.get(id) ?? 0
      if ((count > 0 && active === 0) || (count < 0 && active === 1)) current += count
      views.set(id, active + Math.sign(count))
      if (current > limit) throw Error('E_GAME_PARTICLE_BUDGET: overlap at ' + time)
      peak = Math.max(current, peak)
    }
    return {
      peak,
      buffers: leases.size,
      positionsBytes: [...leases.values()].reduce((sum, l) => sum + 12 * l.count, 0)
    }
  }
  function reserve(owner: string, id: string, window: Window) {
    const { from, to, count, version } = window
    if (
      !owner ||
      !id ||
      !version ||
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      from >= to ||
      !Number.isSafeInteger(count) ||
      count <= 0
    )
      throw Error('E_GAME_PARTICLE_BUDGET: invalid point window')
    for (const prior of leases.values())
      if (prior.id === id && (prior.owner === owner || prior.version !== version || prior.count !== count))
        throw Error('E_GAME_PARTICLE_BUDGET: duplicate or incompatible point source ' + id)
    const entry = {}
    leases.set(entry, { ...window, id, owner })
    function release() {
      leases.delete(entry)
    }
    try {
      measure()
    } catch (error) {
      release()
      throw error
    }
    return release
  }
  function checkAt(frame: number, emitted: number) {
    if (!Number.isFinite(frame) || !Number.isSafeInteger(emitted) || emitted < 0)
      throw Error('E_GAME_PARTICLE_BUDGET: invalid sample')
    const active = new Map<string, number>()
    for (const { id, from, to, count } of leases.values()) if (frame >= from && frame < to) active.set(id, count)
    if ([...active.values()].reduce((sum, n) => sum + n, emitted) > limit)
      throw Error('E_GAME_PARTICLE_BUDGET: active emissions and points at ' + frame)
  }
  return { reserve, measure, checkAt }
}
