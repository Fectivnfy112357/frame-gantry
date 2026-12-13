export interface RenderCountRecord {
  instance: string
  /** 新日志的唯一绘制帧数。旧日志沿用页面累计值。 */
  draws: number
  /** 首次见到该帧时绘制与渲染一致的帧数。重复定位的异常另记在 mismatchFrame。 */
  renders: number
  /** 新宿主页按绝对帧合并，旧日志只有累计值。 */
  frames?: number[]
  mismatchFrame?: number
}

export const RENDER_COUNT_PREFIX = '__renderSdk:render-count '

/**
 * DET-007 的唯一观测通道：宿主每帧输出一行 `__renderSdk:render-count {json}`。
 * 判据取法：
 *  - 日志里没有该前缀 = **没有观测通道** → null（不得当成 0 次，否则「门没装上」会被读成「完美通过」）
 *  - 新日志按实例和全局帧去重，保留第一次不匹配。旧日志仅取最后的页内累计值。
 *  - 截断/坏行跳过，不影响其他实例
 */
export function parseRenderCounts(logText: string): Record<string, RenderCountRecord> | null {
  if (!logText || !logText.includes(RENDER_COUNT_PREFIX)) return null
  const out: Record<string, RenderCountRecord> = {}
  const covered = new Map<string, Set<number>>()
  for (const line of logText.split('\n')) {
    const at = line.indexOf(RENDER_COUNT_PREFIX)
    if (at < 0) continue
    try {
      const parsed = JSON.parse(line.slice(at + RENDER_COUNT_PREFIX.length).trim()) as Partial<RenderCountRecord> & {
        frame?: number
      }
      if (typeof parsed.instance !== 'string' || parsed.instance.length === 0) continue
      if (typeof parsed.draws !== 'number' || typeof parsed.renders !== 'number') continue
      const { instance, frame, draws, renders } = parsed
      if (frame === undefined) {
        if (!covered.has(instance)) out[instance] = { instance, draws, renders }
        continue
      }
      if (
        !Number.isSafeInteger(frame) ||
        frame < 0 ||
        !Number.isSafeInteger(draws) ||
        draws < 1 ||
        !Number.isSafeInteger(renders)
      )
        continue
      if (!covered.has(instance)) {
        covered.set(instance, new Set())
        out[instance] = { instance, draws: 0, renders: 0, frames: [] }
      }
      const seen = covered.get(instance)!
      const rec = out[instance]!
      if (draws !== renders) rec.mismatchFrame ??= frame
      if (!seen.has(frame)) {
        seen.add(frame)
        rec.frames!.push(frame)
        rec.draws++
        if (draws === renders) rec.renders++
      }
    } catch {
      /* 截断行：跳过 */
    }
  }
  return out
}
