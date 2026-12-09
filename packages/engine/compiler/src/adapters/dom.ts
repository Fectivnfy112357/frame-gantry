interface DrawContext {
  el?: HTMLElement
}

export const domAdapter = {
  modality: 'dom' as const,
  draw(ctx: DrawContext): void {
    const el = ctx.el
    if (!el) return
    el.style.opacity = '1'
  }
}
