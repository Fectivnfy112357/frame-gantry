// 游戏组件②：粒子场 + 确定性模拟（ctx.primitives）。
// 粒子位置 = 初速*帧号 + 重力项，模拟结果由 simulateToFrame 从初态重放 —— 不保留跨帧累加器（DET-008）。
export default {
  mount(el) {
    el.__storm = { ready: false }
  },

  drawAt(ctx) {
    const p = ctx.primitives || {}
    const st = ctx.el && ctx.el.__storm
    if (!st) return
    const w = ctx.el.clientWidth || 640
    const h = ctx.el.clientHeight || 360

    if (!st.ready) {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      canvas.style.display = 'block'
      ctx.el.appendChild(canvas)
      st.canvas = canvas
      st.g = canvas.getContext('2d')
      st.field = {
        count: 48,
        originX: w / 2,
        originY: h / 2,
        velocityX: 0,
        velocityY: -3,
        gravity: 0.25,
        lifeFrames: 48,
        jitter: 6,
        seed: ctx.instanceSeed || 1
      }
      // 确定性模拟：一个绕行的"彗星"，用 simulateToFrame 从初态重放
      st.simInitial = { x: w / 2, y: h / 2, vx: 3, vy: 0 }
      st.simStep = function (s) {
        return { x: s.x + s.vx, y: s.y + s.vy, vx: s.vx, vy: s.vy + 0.2 }
      }
      st.ready = true
    }

    const g = st.g
    g.fillStyle = ctx.theme['color.surface']
    g.fillRect(0, 0, w, h)

    const parts = p.particlesAt ? p.particlesAt(st.field, ctx.frameIndex) : []
    g.fillStyle = ctx.theme['color.accent']
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i]
      const r = 1 + s.life * 2
      g.globalAlpha = Math.max(0.05, s.life)
      g.beginPath()
      g.arc(s.x, s.y, r, 0, Math.PI * 2)
      g.fill()
    }
    g.globalAlpha = 1

    if (p.simulateToFrame) {
      const comet = p.simulateToFrame(st.simInitial, ctx.frameIndex % 48, 1, st.simStep)
      g.fillStyle = ctx.theme['color.text']
      g.fillRect(comet.x, comet.y, 6, 6)
    }
  }
}
