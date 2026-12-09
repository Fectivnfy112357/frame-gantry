// layout.film-backdrop：宣传片的底（暖纸面 + 两枚缓慢漂移的极光晕 + 暗角）。
// 性能口径（同机 1080p 软件光栅实测）：
//  · 一次整屏 canvas 填充约 50ms/帧；一块由 3 段整屏填充组成的底直接画就是 ~440ms/帧，
//    会超出宿主的捕获预算（进程被关掉：Page.captureScreenshot: Target closed）。
//  · 因此整块底不使用 canvas：纸面交给引擎的 ctx.fill（写宿主铺底容器，零 canvas 成本），
//    光晕与暗角用 CSS 径向渐变 div，逐帧只改 transform/opacity —— 合成器承担，不触发重绘。
export default {
  mount(el: HTMLElement) {
    el.innerHTML =
      '<div class="vignette" style="position:absolute;inset:0;' +
      'background:radial-gradient(120% 100% at 50% 46%, transparent 42%, var(--color-text) 130%);opacity:0.1"></div>' +
      '<div class="glow" style="position:absolute;left:-14%;top:-22%;width:128%;height:144%;' +
      'background:radial-gradient(46% 40% at 52% 40%, var(--color-accent) 0%, transparent 72%);opacity:0.2"></div>' +
      '<div class="glow2" style="position:absolute;left:-18%;top:-10%;width:136%;height:130%;' +
      'background:radial-gradient(40% 36% at 18% 92%, var(--color-accent) 0%, transparent 74%);opacity:0.09"></div>' +
      '<div class="sheen" style="position:absolute;left:0;width:100%;height:9%;' +
      'background:linear-gradient(to bottom, transparent, var(--color-accent), transparent);opacity:0.055"></div>'
  },

  drawAt(ctx: Record<string, any>) {
    const el = ctx.el as HTMLElement
    // 纸面交给宿主铺底容器（CSS 背景），不占 canvas 成本
    if (typeof ctx.fill === 'function') ctx.fill('color.surface')
    const s = ctx.slots || {}
    const f = (ctx.frameIndex as number) + (typeof s.phase === 'number' ? s.phase : 0)

    // 入退场：宿主在节点区间之外不再调用 drawAt，画面上会残留最后一帧（引擎没有实例卸载）。
    // 因此节点在自己的末尾 10 帧把整层淡到 0，残留帧是完全透明的；开头 8 帧淡入，避免硬起。
    const _el = ctx.el as HTMLElement
    const _from = typeof s.fadeIn === 'number' ? s.fadeIn : -1e9
    const _to = typeof s.fadeOut === 'number' ? s.fadeOut : 1e9
    const _a = Math.max(0, Math.min(1, (f - _from) / 8, (_to - 1 - f) / 10))
    const _aText = _a.toFixed(3)
    if (_el.style.opacity !== _aText) _el.style.opacity = _aText
    if (_a <= 0) return

    const h = el.clientHeight || 1080
    const t = (f / 300) * Math.PI * 2
    const glow = el.querySelector('.glow') as HTMLElement | null
    if (glow) {
      glow.style.transform =
        'translate3d(' + (Math.sin(t) * 26).toFixed(2) + 'px,' + (Math.cos(t * 0.7) * 16).toFixed(2) + 'px,0)'
      glow.style.opacity = (0.17 + Math.sin(t * 0.8) * 0.03).toFixed(3)
    }
    const glow2 = el.querySelector('.glow2') as HTMLElement | null
    if (glow2) {
      const t2 = (f / 420) * Math.PI * 2 + 1.7
      glow2.style.transform =
        'translate3d(' + (Math.cos(t2) * 30).toFixed(2) + 'px,' + (Math.sin(t2) * 18).toFixed(2) + 'px,0)'
      glow2.style.opacity = (0.08 + Math.cos(t2 * 0.9) * 0.02).toFixed(3)
    }
    const sheen = el.querySelector('.sheen') as HTMLElement | null
    if (sheen) {
      const bandH = Math.round(h * 0.085)
      const y = Math.round(-bandH + ((f % 260) / 260) * (h + bandH))
      sheen.style.transform = 'translate3d(0,' + y + 'px,0)'
      sheen.style.opacity = (0.04 + Math.sin((f / 26) * Math.PI) * 0.012).toFixed(3)
    }
  }
}
