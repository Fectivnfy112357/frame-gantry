/**
 * 确定性基础 · 缓动 / 时间 / 弹簧（转发）。
 *
 * 实现在 @framegantry/det（§4.3 C1 迁出）。ctx.ease 的注入在 host-template 里直接转发到
 * det.ease 的闭集，不再自写「非 linear 一律 inOut」的降级实现（§4.3 C7）。
 */
export { EaseError, EASE_NAMES, ease, spring, springConfig, SPRING_PRESETS, timeOf, frameAt } from '@framegantry/det'
export type { EaseName, SpringSpec, SpringConfig } from '@framegantry/det'
