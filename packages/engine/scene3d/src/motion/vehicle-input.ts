import type { GameAction, GameInput } from '../game-doc.ts'

type Change = readonly [step: number, value: number]

/** Only authored changes occupy storage. An absolute step can be looked up without replaying earlier input. */
export function prepareVehicleInput(inputs: readonly GameInput[], frames: number, steps = frames) {
  const changes = new Map<GameAction, Map<number, number>>()
  const overrides: Array<{ frame: number; action: GameAction; from: number; to: number }> = []
  for (const { frame, action, value } of inputs) {
    if (frame < 0 || frame >= (action === 'camera' ? frames : steps)) continue
    let channel = changes.get(action)
    if (!channel) {
      channel = new Map()
      changes.set(action, channel)
    }
    const from = channel.get(frame)
    // Preserve last-write precedence and the original order of override receipts.
    if (from !== undefined && from !== value) overrides.push({ frame, action, from, to: value })
    channel.set(frame, value)
  }
  const tracks = new Map<GameAction, readonly Change[]>()
  for (const [action, channel] of changes)
    tracks.set(
      action,
      [...channel].sort((a, b) => a[0] - b[0])
    )

  return {
    overrides,
    at(action: Exclude<GameAction, 'camera'>, step: number): number | undefined {
      const track = tracks.get(action)
      if (!track) return undefined
      let lo = 0
      let hi = track.length
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (track[mid]![0] <= step) lo = mid + 1
        else hi = mid
      }
      // Undefined leaves the channel to AI; explicit zero still owns it.
      return track[lo - 1]?.[1]
    },
    cameraTrack(from = 0, to = frames): Int8Array {
      // This remains part of the published output table and its existing digest.
      const camera = new Int8Array(to - from)
      const track = tracks.get('camera')
      if (track) {
        for (let i = 0; i < track.length; i++) {
          const [frame, value] = track[i]!
          const start = Math.max(frame, from)
          const end = Math.min(track[i + 1]?.[0] ?? frames, to)
          if (start < end) camera.fill(value, start - from, end - from)
        }
      }
      return camera
    }
  }
}
