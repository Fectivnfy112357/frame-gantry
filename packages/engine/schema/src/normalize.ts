import { SdkError } from './internal/errors.ts'
import { DEFAULT_THRESHOLDS, defaultTotalTimeoutMs } from './threshold-defaults.ts'
import type { Project, NormalizedProject, Thresholds, RoundingLogEntry } from './project.ts'

export interface NormalizeOptions {
  strict?: boolean
}
export interface NormalizeResult {
  project: NormalizedProject
  roundingLog: RoundingLogEntry[]
  warnings: string[]
}

/** S1：秒 → 整数帧，阈值补全，renderMode 默认 standard（D1 建议默认：显式模式）。 */
export function normalizeProject(p: Project, opts: NormalizeOptions = {}): NormalizeResult {
  if (opts.strict !== false && Object.prototype.hasOwnProperty.call(p, 'unknown')) {
    throw new SdkError('E_SCHEMA_UNKNOWN_FIELD', 'unknown field in project')
  }
  const fps = p.fps
  if (!Number.isFinite(fps) || fps <= 0) throw new SdkError('E_PROJECT_SHAPE', 'fps must be a positive finite number')

  const roundingLog: RoundingLogEntry[] = []
  const warnings: string[] = []

  const ts: Thresholds = { ...DEFAULT_THRESHOLDS, ...(p.thresholds ?? {}) }
  if (ts.totalTimeoutMs === null) ts.totalTimeoutMs = defaultTotalTimeoutMs(p.durationFrames, fps)

  const timeline = p.timeline.map((n) => {
    const out = { ...n }
    if (n.startSeconds !== undefined) {
      const exact = n.startSeconds * fps
      out.startFrame = Math.round(exact)
      roundingLog.push({
        field: n.id + '.startSeconds',
        seconds: n.startSeconds,
        frame: out.startFrame,
        residualFrames: exact - out.startFrame
      })
      delete out.startSeconds
    }
    if (n.durationSeconds !== undefined) {
      const exact = n.durationSeconds * fps
      out.durationFrames = Math.round(exact)
      roundingLog.push({
        field: n.id + '.durationSeconds',
        seconds: n.durationSeconds,
        frame: out.durationFrames,
        residualFrames: exact - out.durationFrames
      })
      delete out.durationSeconds
    }
    for (const r of roundingLog) {
      if (Math.abs(r.residualFrames) > 0.5) warnings.push('rounding residual > half frame at ' + r.field)
    }
    return out
  })

  return {
    project: { ...p, renderMode: p.renderMode ?? 'standard', timeline, thresholds: ts },
    roundingLog,
    warnings
  }
}

export function mapTimeToFrames(seconds: number, fps: number): number {
  return Math.round(seconds * fps)
}

export function roundingLogOf(entries: RoundingLogEntry[]): RoundingLogEntry[] {
  return [...entries]
}
