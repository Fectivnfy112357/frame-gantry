export interface InputKeyframe {
  frame: number
  left?: boolean
  right?: boolean
  jump?: boolean
}

export interface InputState {
  left: boolean
  right: boolean
  jump: boolean
}

/** Seal a replay once; arbitrary requests read the last adopted integer frame. */
export function prepareInputReplay(script: readonly InputKeyframe[]): (frameIndex: number) => InputState {
  const ordered = script
    .map(({ frame, left, right, jump }) => {
      if (
        !Number.isSafeInteger(frame) ||
        frame < 0 ||
        [left, right, jump].some((value) => value !== undefined && typeof value !== 'boolean')
      )
        throw new Error('E_GAME_INPUT_REPLAY: invalid authored frame or control state')
      return { frame, left: left === true, right: right === true, jump: jump === true }
    })
    .sort((a, b) => a.frame - b.frame)
  return (frameIndex) => {
    if (!Number.isFinite(frameIndex) || frameIndex < 0) throw new Error('E_GAME_INPUT_REPLAY: invalid sampling frame')
    // Upper bound; stable sorting makes the last original key win on ties.
    let first = 0
    let end = ordered.length
    while (first < end) {
      const mid = first + Math.floor((end - first) / 2)
      if (ordered[mid]!.frame > frameIndex) end = mid
      else first = mid + 1
    }
    const key = ordered[first - 1]
    return { left: key?.left ?? false, right: key?.right ?? false, jump: key?.jump ?? false }
  }
}
