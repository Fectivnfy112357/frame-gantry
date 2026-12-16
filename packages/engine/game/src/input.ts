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

/**
 * 输入重放：按帧号在脚本里取「最后一个 frame <= frameIndex」的键位状态。
 * 这是「鼠标/键盘重放不引入非确定性」的落点——状态只由帧号决定，与真实事件时序无关。
 */
export function replayInput(script: readonly InputKeyframe[], frameIndex: number): InputState {
  const ordered = [...script].sort((a, b) => a.frame - b.frame)
  let state: InputState = { left: false, right: false, jump: false }
  for (const k of ordered) {
    if (k.frame > frameIndex) break
    state = { left: k.left === true, right: k.right === true, jump: k.jump === true }
  }
  return state
}

/** Snapshot a replay once at preparation time; each sampling request is independent. */
export function prepareInputReplay(script: readonly InputKeyframe[]): (frameIndex: number) => InputState {
  const ordered = script
    .map((key) => ({ frame: key.frame, left: key.left === true, right: key.right === true, jump: key.jump === true }))
    .sort((a, b) => a.frame - b.frame)
  const binary = !ordered.some((key) => Number.isNaN(key.frame))
  return (frameIndex) => {
    let first = 0
    if (binary) {
      // Upper bound; stable sorting makes the last original key win on ties.
      let end = ordered.length
      while (first < end) {
        const mid = first + Math.floor((end - first) / 2)
        if (ordered[mid]!.frame > frameIndex) end = mid
        else first = mid + 1
      }
    } else {
      // The existing one-shot replay accepts NaN frame keys. Preserve their
      // historical stable-sort/first-greater semantics without sorting again.
      while (first < ordered.length && !(ordered[first]!.frame > frameIndex)) first++
    }
    const key = ordered[first - 1]
    return { left: key?.left ?? false, right: key?.right ?? false, jump: key?.jump ?? false }
  }
}
