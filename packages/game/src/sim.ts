/**
 * 确定性模拟：只提供「从初始状态重放到第 N 帧」这一个入口。
 * 刻意不导出「推进一步」的累加用法作为主路径——跨帧累加会让顺序渲染正确、乱序渲染分叉（DET-008）。
 */
export function simulateToFrame<S>(
  initial: S,
  frameIndex: number,
  dtSeconds: number,
  step: (state: S, dt: number) => S
): S {
  const n = Math.max(0, Math.trunc(frameIndex))
  let state = initial
  for (let i = 0; i < n; i++) state = step(state, dtSeconds)
  return state
}
