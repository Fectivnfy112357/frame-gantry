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
