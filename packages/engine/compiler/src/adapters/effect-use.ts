import { effectCapacity } from '../shot-capacity.ts'
import type { ThreeInstanceConfig } from './three.ts'

type Usage = NonNullable<ThreeInstanceConfig['effects']>['limits']
const fields = ['residentBytes', 'scratchBytes', 'vertices', 'indices', 'points'] as const
const empty = (): Usage => ({ residentBytes: 0, scratchBytes: 0, points: 0, vertices: 0, indices: 0 })

/** 实例整页常驻。宿主按实例依次绘制，后处理暂存取同时在用的峰值，不能重复使用常驻字节。 */
export function effectUse(report: (entry: object) => void) {
  const active = new Map<object, Usage>()
  return (cfg: ThreeInstanceConfig) => {
    const { effects, width, height } = cfg
    if (!effects) return
    const token = {}
    let admitted = false,
      expired = false
    let usage = { ...empty(), ...effectCapacity(effects, width, height) }
    function check(extra: Partial<Usage> = {}) {
      if (expired) throw Error('E_SHOT_CAPACITY: expired owner')
      const current = { ...usage }
      const total = empty()
      for (const key of fields) {
        const add = extra[key] ?? 0
        if (!Number.isSafeInteger(add) || add < 0) throw Error('E_SHOT_CAPACITY: invalid ' + key)
        current[key] += add
        total[key] = current[key]
        for (const [other, record] of active) {
          if (other === token) continue
          total[key] = key === 'scratchBytes' ? Math.max(total[key], record[key]) : total[key] + record[key]
        }
        if (!Number.isSafeInteger(total[key]) || total[key] > effects!.limits[key])
          throw Error('E_SHOT_CAPACITY: budget exceeded ' + cfg.instancePath + '/' + key)
      }
      usage = current
      if (admitted) {
        active.set(token, current)
        report({ instance: cfg.instancePath, usage: current, total })
      }
    }
    check()
    return {
      mount() {
        admitted = true
        check()
      },
      add: check,
      screen() {
        const base = effectCapacity(effects, width, height)
        const more = effectCapacity(effects, width, height, true)
        check({ residentBytes: more.residentBytes - base.residentBytes, scratchBytes: width * height * 8 })
      },
      dispose() {
        if (expired) return
        expired = true
        active.delete(token)
        report({ instance: cfg.instancePath, released: usage, owners: active.size })
      }
    }
  }
}
