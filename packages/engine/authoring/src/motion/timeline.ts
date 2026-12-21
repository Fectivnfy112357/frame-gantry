/**
 * TimelineDoc 的求解器。
 *
 * 一份时间线可以绑到不同实例：文档里只有 `bind`（槽名），实例树在 RenderPlan。
 * 所以求解的产物是**值表**（轨道 id → 每帧值）与**绑定表**（轨道 id → 槽名），
 * 不含任何实例引用——这条分工对应 Unity 的 Timeline asset / instance 分离。
 *
 * 分级：整片值表是 **L2 有界烘焙**，过 `bakeRows`。
 * 超预算缺省明确拒绝；显式要降级时降成关键帧并写清 `errorBound`（禁止静默插值）。
 */
import { ease } from '@framegantry/det'
import type { TimelineDoc } from '@framegantry/schema'
import { fail } from '../errors.ts'
import { bakeRows, interpolateFrames, type BakedTable } from '../levels.ts'

export interface TimelineQuery {
  /** 覆盖文档声明的时长；缺省用 `doc.durationFrames` */
  durationFrames?: number
  /** 超整表预算时的策略：缺省 'refuse' */
  onOverBudget?: 'refuse' | 'degrade'
  /** degrade 时允许的最大误差 */
  maxError?: number
  maxTableBytes?: number
}

export interface TimelineTable extends Omit<BakedTable, 'values'> {
  id: string
  durationFrames: number
  /** 轨道 id → 保留的帧值（与 frames 同序） */
  values: Record<string, number[]>
  /** 轨道 id → 槽名（绑定表；一槽一绑由 checkDoc 保证） */
  bindings: Record<string, string>
  /** 轨道 id → 轨道类型 */
  kinds: Record<string, string>
  at(frame: number): Record<string, number>
}

interface KeyFrame {
  t: number
  value: number
}

/** 一条轨道在某一帧的取值：找覆盖该帧的片段；片段内按关键帧线性插值，两端保持。 */
function clipValueAt(sorted: readonly KeyFrame[], frame: number, easeName: string | undefined): number {
  if (sorted.length === 0) return 0
  const first = sorted[0] as KeyFrame
  if (frame <= first.t) return first.value
  const last = sorted[sorted.length - 1] as KeyFrame
  if (frame >= last.t) return last.value
  for (let i = 1; i < sorted.length; i++) {
    const b = sorted[i] as KeyFrame
    if (frame > b.t) continue
    const a = sorted[i - 1] as KeyFrame
    const span = b.t - a.t
    const raw = span === 0 ? 0 : (frame - a.t) / span
    const t = easeName === undefined ? raw : ease(easeName, raw)
    return interpolateFrames(a.value, b.value, t)
  }
  return last.value
}

export function solveTimeline(doc: TimelineDoc, q: TimelineQuery = {}): TimelineTable {
  if (typeof doc !== 'object' || doc === null || doc.kind !== 'timeline') {
    fail('E_AUTHORING_TIMELINE_DOC', '/', 'expected a timeline doc (kind: "timeline")')
  }
  const duration = q.durationFrames ?? doc.durationFrames
  if (!Number.isInteger(duration) || duration <= 0) {
    fail('E_AUTHORING_TIMELINE_DURATION', '/durationFrames', 'durationFrames must be a positive integer')
  }
  if (!Array.isArray(doc.tracks) || doc.tracks.length === 0) {
    fail('E_AUTHORING_TIMELINE_TRACKS', '/tracks', 'tracks[] is empty')
  }

  const bindings: Record<string, string> = {}
  const kinds: Record<string, string> = {}

  const values: Record<string, number[]> = {}
  const tracks = doc.tracks.map((track, i) => {
    if (!track.id || typeof track.id !== 'string' || Object.hasOwn(bindings, track.id))
      fail('E_AUTHORING_TIMELINE_TRACK', '/tracks/' + i + '/id', 'expected a unique nonempty track id')
    const column: number[] = []
    const put = (map: object, value: unknown) => Object.defineProperty(map, track.id, { value, enumerable: true })
    put(bindings, track.bind)
    put(kinds, track.kind)
    put(values, column)
    const clips = track.clips.map((clip) => ({ ...clip, keys: [...clip.keys].sort((a, b) => a.t - b.t) }))
    return {
      id: track.id,
      column,
      read(f: number) {
        // 后声明的重叠片段优先。
        for (let j = clips.length - 1; j >= 0; j--) {
          const clip = clips[j]!
          if (f >= clip.from && f < clip.to) return clipValueAt(clip.keys, f, clip.ease)
        }
        return 0
      }
    }
  })
  const table = bakeRows(
    { id: doc.id, maxTableBytes: q.maxTableBytes, onOverBudget: q.onOverBudget, maxError: q.maxError },
    duration,
    tracks.length,
    (f) => tracks.map((track) => track.read(f)),
    (row) => tracks.forEach(({ column }, i) => column.push(row[i]!))
  )
  const frames = table.frames
  const columns = Object.entries(values)
  const result = {
    ...table,
    durationFrames: duration,
    values,
    bindings,
    kinds,
    at(frame: number) {
      if (!Number.isSafeInteger(frame) || frame < 0 || frame >= duration)
        fail('E_AUTHORING_TIMELINE_FRAME', '/frame', 'expected an original integer frame in the baked duration')
      let lo = 0,
        hi = frames.length - 1
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (frames[mid]! < frame) lo = mid + 1
        else hi = mid
      }
      const src = frames[lo]!
      const t = src === frame ? 1 : (frame - frames[lo - 1]!) / (src - frames[lo - 1]!)
      return Object.fromEntries(
        columns.map(([id, column]) => [
          id,
          src === frame ? column[lo]! : interpolateFrames(column[lo - 1]!, column[lo]!, t)
        ])
      )
    }
  }
  // 旧表可被结构化克隆。读取器只在本次挂载存在，导出时保留原始帧号和列值。
  return Object.defineProperty(result, 'at', { enumerable: false })
}
