import { SUPERSAMPLE_N } from '../supersample.ts'

interface DrawContext {
  el?: HTMLElement
}

/**
 * DOM 模态的适配器。
 *
 * 它是 **D2（2D 图形与文字）矢量路径所在的通道**（设计 §3.2：7 个 `draw.*` + DOM 文本），
 * 所以统一渲染段的超采样只在这里开（计划 §9-7）：4×4、采样点位置固定。
 * three / pixi 各自保持 `antialias:false` 且采样格 1，不进重定范围。
 */
export const domAdapter = {
  modality: 'dom' as const,
  /** 采样格 n：> 1 的模态在宿主里拿到 `ctx.supersample`（固定 4×4 采样点） */
  supersample: SUPERSAMPLE_N,
  draw(ctx: DrawContext): void {
    const el = ctx.el
    if (!el) return
    el.style.opacity = '1'
  }
}
