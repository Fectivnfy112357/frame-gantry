import { logRecords } from './log-records.ts'
import { readFileSync, existsSync } from 'node:fs'
import type { RenderMetaEvent } from '@framegantry/schema'

/**
 * 解析宿主的 [INFO] [Render:trace] {json} 行（需要 --debug）。
 * 元数据缺失就返回空数组，由 G12/渲染进展 判 needs-evidence——不得回退猜测。
 */
export function parseRenderMeta(logPath: string): RenderMetaEvent[] {
  if (!existsSync(logPath)) return []
  return parseRenderMetaText(readFileSync(logPath, 'utf8'), logPath)
}

export function parseRenderMetaText(text: string, path = '<trace>'): RenderMetaEvent[] {
  const out: RenderMetaEvent[] = []
  logRecords(text, '[Render:trace] ', path, (raw) => {
    const status = raw.status
    if (typeof status !== 'string' || !status) return false
    out.push({
      status: status as RenderMetaEvent['status'],
      phase: typeof raw.phase === 'string' ? raw.phase : undefined,
      captureMode: typeof raw.captureMode === 'string' ? raw.captureMode : undefined,
      forceScreenshot: typeof raw.forceScreenshot === 'boolean' ? raw.forceScreenshot : undefined,
      framesCompleted: typeof raw.framesCompleted === 'number' ? raw.framesCompleted : undefined,
      totalFrames: typeof raw.totalFrames === 'number' ? raw.totalFrames : undefined,
      heartbeatIndex: typeof raw.heartbeatIndex === 'number' ? raw.heartbeatIndex : undefined,
      workerCount: typeof raw.workerCount === 'number' ? raw.workerCount : undefined,
      browserGpuMode: typeof raw.browserGpuMode === 'string' ? raw.browserGpuMode : undefined,
      renderJobId: typeof raw.renderJobId === 'string' ? raw.renderJobId : undefined,
      compositionHash: typeof raw.compositionHash === 'string' ? raw.compositionHash : undefined,
      elapsedMs: typeof raw.elapsedMs === 'number' ? raw.elapsedMs : undefined,
      message: typeof raw.message === 'string' ? raw.message : undefined
    })
    return true
  })
  return out
}

export function latestByStatus(
  events: RenderMetaEvent[],
  status: RenderMetaEvent['status']
): RenderMetaEvent | undefined {
  for (let i = events.length - 1; i >= 0; i--) if (events[i]?.status === status) return events[i]
  return undefined
}
