// hud.scene-bg：铺底图层。整帧不透明，可选网格 / 暗角 / 每帧推进的扫描线。
// 组件只写 canvas，不写 CSS 色值：颜色全部经 ctx.style 声明后从主题变量取。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

function surface(el, ctx) {
  const st = el.__bg || (el.__bg = {})
  const w = el.clientWidth || 1920
  const h = el.clientHeight || 1080
  if (!st.cv) {
    const cv = document.createElement('canvas')
    cv.style.display = 'block'
    cv.style.width = '100%'
    cv.style.height = '100%'
    el.appendChild(cv)
    st.cv = cv
    st.g = cv.getContext('2d')
  }
  if (st.cv.width !== w || st.cv.height !== h) {
    st.cv.width = w
    st.cv.height = h
  }
  st.w = w
  st.h = h
  st.c = {
    surface: ink(el, ctx, 'color.surface'),
    text: ink(el, ctx, 'color.text'),
    accent: ink(el, ctx, 'color.accent'),
    muted: ink(el, ctx, 'color.muted')
  }
  return st
}

export default {
  mount(el, c) {
    surface(el, c)
  },
  drawAt(ctx) {
    const OFS = Number((ctx.slots || {}).offset || 0)
    const s = ctx.slots || {}
    const st = surface(ctx.el, ctx)
    const g = st.g
    const w = st.w
    const h = st.h
    const tone = s.tone === 'ink' ? st.c.text : s.tone === 'accent' ? st.c.accent : st.c.surface
    const fg = s.tone === 'ink' ? st.c.surface : st.c.text
    g.clearRect(0, 0, w, h)
    g.fillStyle = tone
    g.fillRect(0, 0, w, h)
    if (s.pattern === 'grid') {
      g.globalAlpha = 0.09
      g.strokeStyle = fg
      g.lineWidth = 1
      const step = Math.max(24, Math.round(w / 48))
      for (let x = 0; x < w; x += step) {
        g.beginPath()
        g.moveTo(x + 0.5, 0)
        g.lineTo(x + 0.5, h)
        g.stroke()
      }
      for (let y = 0; y < h; y += step) {
        g.beginPath()
        g.moveTo(0, y + 0.5)
        g.lineTo(w, y + 0.5)
        g.stroke()
      }
      g.globalAlpha = 1
    }
    if (s.pattern === 'vignette') {
      const grad = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.22, w / 2, h / 2, Math.max(w, h) * 0.72)
      grad.addColorStop(0, 'transparent')
      grad.addColorStop(1, st.c.surface)
      g.globalAlpha = 0.85
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
      g.globalAlpha = 1
    }
    // 每帧推进的扫描线：任意相邻两帧必然不同（G18 死帧上限为 0）。
    const y = Math.round(((ctx.frameIndex + OFS) * 7) % h)
    g.globalAlpha = 0.1
    g.fillStyle = fg
    g.fillRect(0, y, w, 2)
    g.globalAlpha = 1
  }
}
