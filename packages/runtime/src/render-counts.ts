export interface RenderCountRecord {
  instance: string
  /** 宿主进入该实例 drawAt 的次数 */
  draws: number
  /** three 通道真正调用 renderer.render 的次数（后处理开启时一帧仍只记一次） */
  renders: number
}

export const RENDER_COUNT_PREFIX = '__renderSdk:render-count '

/**
 * DET-007 的唯一观测通道：宿主每帧输出一行 `__renderSdk:render-count {json}`。
 * 判据取法：
 *  - 日志里没有该前缀 = **没有观测通道** → null（不得当成 0 次，否则「门没装上」会被读成「完美通过」）
 *  - 同一实例出现多行 → 取最后一条（计数是累计值）
 *  - 截断/坏行跳过，不影响其他实例
 */
export function parseRenderCounts(logText: string): Record<string, RenderCountRecord> | null {
  if (!logText || !logText.includes(RENDER_COUNT_PREFIX)) return null
  const out: Record<string, RenderCountRecord> = {}
  for (const line of logText.split('\n')) {
    const at = line.indexOf(RENDER_COUNT_PREFIX)
    if (at < 0) continue
    try {
      const parsed = JSON.parse(line.slice(at + RENDER_COUNT_PREFIX.length).trim()) as Partial<RenderCountRecord>
      if (typeof parsed.instance !== 'string' || parsed.instance.length === 0) continue
      if (typeof parsed.draws !== 'number' || typeof parsed.renders !== 'number') continue
      out[parsed.instance] = { instance: parsed.instance, draws: parsed.draws, renders: parsed.renders }
    } catch {
      /* 截断行：跳过 */
    }
  }
  return out
}
