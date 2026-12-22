/**
 * 确定性基础（原语域的实现宿主）。
 *
 * 依赖方向：schema → det → authoring → {scene3d, game} → compiler。
 * 本包**不 import 任何其它 @framegantry 包**，也不 import node: 与浏览器全局：
 * 同一份实现同时供页面侧（vendor/primitives.min.js）与 Node 侧（后处理、SDK）使用。
 *
 * 迁出理由：det.* 是「帧号 + 帧率 + 参数 → 值」的纯函数，被 compiler 之外的三处消费
 * （烘焙、后处理、authoring 求解）；留在 compiler 里会让下游为了一个缓动函数 import 整个编译器。
 */
export * from './rng.ts'
export * from './ease.ts'
export * from './spring.ts'
export * from './time.ts'
export * from './retime.ts'
export * from './binary64.ts'
export * from './discrete-time.ts'
export * from './contour-spans.ts'
export { proximalHingeCos } from './hinge.ts'
export {
  prepareSourceSteps,
  sourceEventSecond,
  appendSourceEvents,
  validSourceEventPrefix,
  EMPTY_SOURCE_EVENTS,
  type SourceEventPrefix
} from './source-steps.ts'
export { prepareSourceTime, sampleIndexAt } from './source-time.ts'
export { preparePlayback, type PlaybackSegment } from './playback.ts'
export { prepareSpringResponse } from './spring-response.ts'
