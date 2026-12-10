/**
 * 确定性基础 · 随机种子（转发）。
 *
 * 实现在 @framegantry/det（§4.3 C1 迁出）：下游（烘焙、后处理、authoring）不该为了
 * 一个纯函数 import 整个 compiler。这里只留转发，因此既有 import 路径与导出名一字不变。
 */
export { hashString, DeterminismError, rngStream, jitter } from '@framegantry/det'
export type { RngStream } from '@framegantry/det'
