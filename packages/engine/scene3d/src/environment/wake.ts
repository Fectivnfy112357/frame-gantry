import type { DomainContact } from '@framegantry/schema'
import type { Vec3 } from '../model-doc.ts'

export interface WakeSample {
  contact: DomainContact
  emissionIndex: number
  seconds: number
  worldPoint: Vec3
  relativeVelocity: Vec3
}

/** Read-only adopted trajectory and its same-plane contact timeline. */
export interface WakeTrack {
  readonly fps: number
  readonly lastFrame: number
  readonly contacts: readonly DomainContact[]
  readonly initial?: { readonly contact: DomainContact; readonly position: Readonly<Vec3> }
  at(frame: number): Vec3
  planeHeightAt(frame: number): number
  relativeVelocity(point: Vec3, velocity: Vec3): Vec3
}

/** Each contact resets the seconds clock; wake samples are not contacts. */
export function sampleWake(
  { fps, lastFrame, contacts, initial, at, planeHeightAt, relativeVelocity }: WakeTrack,
  intervalSeconds: number,
  depth: number,
  contains: (point: Vec3) => boolean
): WakeSample[] {
  const intervalFrames = fps * intervalSeconds
  if (!Number.isFinite(intervalFrames) || intervalFrames <= 0 || !Number.isFinite(depth) || depth < 0)
    throw new Error('E_WAKE_SAMPLE')
  const events: WakeSample[] = []
  for (let i = 0; i < contacts.length; i++) {
    const start = contacts[i]!
    if (start.kind === 'exit') continue
    const end = contacts[i + 1]
    const startFrame = start.seconds * fps
    const endFrame = end ? end.seconds * fps : lastFrame
    // 每次接触都有自己的发射时钟；离开边界属于下一段。
    let previousFrame = startFrame
    for (let index = 1; ; index++) {
      if (!Number.isSafeInteger(index)) throw new Error('E_WAKE_SAMPLE: emission index exceeds numeric precision')
      const frame = startFrame + index * intervalFrames
      if (end ? frame >= endFrame : frame > endFrame) break
      if (frame <= previousFrame) throw new Error('E_WAKE_SAMPLE: interval is below numeric precision')
      previousFrame = frame
      const p = at(frame),
        // 起点使用求交时保存的位置，不从秒反推帧再作一次边界判定。
        prev =
          index === 1 ? (start === initial?.contact ? initial.position : start.worldPoint) : at(frame - intervalFrames)
      const previousHeight = index === 1 ? start.worldPoint[1] : planeHeightAt(frame - intervalFrames)
      const height = planeHeightAt(frame)
      if (
        ![height, previousHeight].every(Number.isFinite) ||
        p[1] > height ||
        height - p[1] > depth ||
        prev[1] > previousHeight ||
        previousHeight - prev[1] > depth
      )
        continue
      const velocity = p.map((v, j) => ((v - prev[j]!) * fps) / intervalFrames) as Vec3
      if (Math.hypot(velocity[0], velocity[2]) === 0) continue
      const worldPoint: Vec3 = [p[0], height, p[2]]
      if (!contains(worldPoint)) continue
      events.push({
        contact: start,
        emissionIndex: index,
        seconds: frame / fps,
        worldPoint,
        relativeVelocity: relativeVelocity(worldPoint, velocity)
      })
    }
  }
  return events
}
