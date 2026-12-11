/**
 * TimelineDoc 的求解器（D4；设计 §2.8.2 / §5.8 的 `solveTimeline`）。
 *
 * 一份时间线可以绑到不同实例：文档里只有 `bind`（槽名），实例树在 RenderPlan。
 * 所以求解的产物是**值表**（轨道 id → 每帧值）与**绑定表**（轨道 id → 槽名），
 * 不含任何实例引用——这条分工对应 Unity 的 Timeline asset / instance 分离。
 *
 * 分级（D5）：整片值表是 **L2 有界烘焙**，过 `bakeBounded`。
 * 超预算缺省明确拒绝；显式要降级时降成关键帧并写清 `errorBound`（禁止静默插值）。
 */
import { ease } from '@framegantry/det'
import type { TimelineDoc } from '@framegantry/schema'
import { fail } from '../errors.ts'
import { bakeBounded, type AuthoringDegrade } from '../levels.ts'

export interface TimelineQuery {
  /** 覆盖文档声明的时长；缺省用 `doc.durationFrames` */
  durationFrames?: number
  /** 超整表预算时的策略：缺省 'refuse' */
  onOverBudget?: 'refuse' | 'degrade'
  /** degrade 时允许的最大误差 */
  maxError?: number
  maxTableBytes?: number
}

export interface TimelineTable {
  id: string
  durationFrames: number
  /** 轨道 id → 每帧值（长度 = durationFrames） */
  values: Record<string, number[]>
  /** 轨道 id → 槽名（绑定表；一槽一绑由 checkDoc 保证） */
  bindings: Record<string, string>
  /** 轨道 id → 轨道类型 */
  kinds: Record<string, string>
  storageMode: 'baked' | 'keyframes'
  degraded: AuthoringDegrade[]
}

interface KeyFrame {
  t: number
  value: number
}

/** 一条轨道在某一帧的取值：找覆盖该帧的片段；片段内按关键帧线性插值，两端保持。 */
function clipValueAt(keys: readonly KeyFrame[], frame: number, easeName: string | undefined): number {
  if (keys.length === 0) return 0
  const sorted = [...keys].sort((a, b) => a.t - b.t)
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
    return a.value + (b.value - a.value) * t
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
  const columns: number[][] = []
  const ids: string[] = []

  for (const [i, track] of doc.tracks.entries()) {
    if (typeof track.id !== 'string' || track.id.length === 0) {
      fail('E_AUTHORING_TIMELINE_TRACK', '/tracks/' + i + '/id', 'track needs a non-empty id')
    }
    if (bindings[track.id] !== undefined) {
      fail('E_AUTHORING_TIMELINE_TRACK', '/tracks/' + i + '/id', 'duplicate track id "' + track.id + '"')
    }
    bindings[track.id] = track.bind
    kinds[track.id] = track.kind
    ids.push(track.id)

    const column: number[] = []
    for (let f = 0; f < duration; f++) {
      // 覆盖该帧的最后一个片段生效（片段按声明顺序，后写覆盖先写——与成像同一次判定）
      let value = 0
      let found = false
      for (const clip of track.clips) {
        if (f < clip.from || f >= clip.to) continue
        value = clipValueAt(clip.keys as KeyFrame[], f, clip.ease)
        found = true
      }
      column.push(found ? value : 0)
    }
    columns.push(column)
  }

  // L2 烘焙：一行 = 一帧、一列 = 一条轨道；先转置成「帧 × 轨道」
  const valuesByFrame: number[][] = []
  for (let f = 0; f < duration; f++) valuesByFrame.push(columns.map((col) => col[f] as number))
  const baked = bakeBounded({
    id: doc.id,
    values: valuesByFrame,
    ...(q.maxTableBytes !== undefined ? { maxTableBytes: q.maxTableBytes } : {}),
    ...(q.onOverBudget !== undefined ? { onOverBudget: q.onOverBudget } : {}),
    ...(q.maxError !== undefined ? { maxError: q.maxError } : {})
  })

  const values: Record<string, number[]> = {}
  ids.forEach((id, i) => {
    values[id] = baked.values.map((row) => row[i] as number)
  })
  return {
    id: doc.id,
    durationFrames: duration,
    values,
    bindings,
    kinds,
    storageMode: baked.storageMode,
    degraded: baked.degraded
  }
}
