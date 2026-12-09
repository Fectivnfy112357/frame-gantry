// hud.telemetry-strip：四角遥测条（标题 / 频道 / 说明 / 时间码 / 进度细线）。
// 既有 hud.* 组件都自带整帧不透明底（`inset:0` 的 surface 块），叠不到画面上；
// 这一枚画布保持透明，只画细线与小字，因此可以盖在三维修真镜头之上。
const PAD = 0.03

function pad(n, w) {
  let s = String(n)
  while (s.length < w) s = '0' + s
  return s
}

export default {
  mount(el, o) {
    const s = (o && o.slots) || {}
    el.__tel = {
      title: String(s.title || ''),
      channel: String(s.channel || ''),
      caption: String(s.caption || ''),
      scheme: s.scheme === 'ink' ? 'ink' : 'paper',
      progress: typeof s.progress === 'number' ? s.progress : 0.4,
      offset: typeof s.offset === 'number' ? s.offset : 0,
      ready: false
    }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__tel
    if (!st) return
    const el = ctx.el
    if (!st.ready) {
      const canvas = document.createElement('canvas')
      canvas.width = el.clientWidth || 1280
      canvas.height = el.clientHeight || 720
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      canvas.style.display = 'block'
      el.appendChild(canvas)
      st.canvas = canvas
      st.g = canvas.getContext('2d')
      st.ready = true
    }
    const g = st.g
    const W = st.canvas.width
    const H = st.canvas.height
    // offset：分块渲染时把「块内相对帧」换回「节点内相对帧」，保证分块产物与整片逐帧一致
    const f = ctx.frameIndex + st.offset
    const fps = ctx.fps || 30
    const paper = ctx.theme['color.surface']
    const ink = ctx.theme['color.text']
    const accent = ctx.theme['color.accent']
    const muted = ctx.theme['color.muted']
    const family = ctx.theme['type.family.body'] || 'serif'
    const dark = st.scheme === 'ink'
    const line = dark ? paper : ink
    const sub = dark ? muted : muted
    const px = Math.max(10, Math.round(H * 0.018))
    const mx = W * PAD
    const my = H * 0.045

    // 遥测层是细线 + 小字，用不着整帧画布常驻；段末由时间线切换后自然不再绘制。
    g.clearRect(0, 0, W, H)
    g.font = px + 'px ' + family
    g.textBaseline = 'top'

    // 左上：标题 + 强调点
    if (st.title) {
      g.fillStyle = line
      g.globalAlpha = 0.95
      g.fillText(st.title, mx + px * 0.9, my)
      g.fillStyle = accent
      g.globalAlpha = 1
      g.fillRect(mx, my + px * 0.28, px * 0.42, px * 0.42)
    }

    // 右上：频道
    if (st.channel) {
      g.fillStyle = sub
      g.globalAlpha = 0.9
      const w = g.measureText(st.channel).width
      g.fillText(st.channel, W - mx - w, my)
    }

    // 右上角时间码：由帧号推出（时:分:秒:帧）
    const totalSec = Math.floor(f / fps)
    const tc = 'T+00:' + pad(Math.floor(totalSec / 60), 2) + ':' + pad(totalSec % 60, 2) + ':' + pad(f % fps, 2)
    g.fillStyle = sub
    g.globalAlpha = 0.6
    const tcw = g.measureText(tc).width
    g.fillText(tc, W - mx - tcw, my + px * 1.5)

    // 底部：进度细线 + 游标
    const y = H * (1 - PAD)
    g.globalAlpha = 0.35
    g.fillStyle = line
    g.fillRect(mx, y, W - mx * 2, Math.max(1, H * 0.0016))
    g.globalAlpha = 0.95
    g.fillStyle = accent
    const pw = (W - mx * 2) * Math.max(0, Math.min(1, st.progress))
    g.fillRect(mx, y, pw, Math.max(1, H * 0.0016))
    g.fillRect(mx + pw - Math.max(2, W * 0.0015) / 2, y - H * 0.007, Math.max(2, W * 0.0015), H * 0.0156)

    // 左下：说明文字（逐帧微移的刻度块）
    if (st.caption) {
      g.globalAlpha = 0.85
      g.fillStyle = line
      g.fillText(st.caption, mx, y - px * 1.6)
      g.globalAlpha = 0.7
      g.fillStyle = accent
      for (let i = 0; i < 4; i++) {
        const h = px * (0.2 + 0.5 * Math.abs(Math.sin(f * 0.12 + i * 0.9)))
        g.fillRect(W - mx - px * (4 - i) * 0.7, y - px * 1.8 - h, px * 0.16, h)
      }
    }

    // 四角细刻线
    g.globalAlpha = 0.5
    g.strokeStyle = line
    g.lineWidth = Math.max(1, Math.round(W / 1100))
    const arm = W * 0.014
    const corners = [
      [mx * 0.5, my * 0.5, 1, 1],
      [W - mx * 0.5, my * 0.5, -1, 1],
      [mx * 0.5, H - my * 0.5, 1, -1],
      [W - mx * 0.5, H - my * 0.5, -1, -1]
    ]
    for (const c of corners) {
      g.beginPath()
      g.moveTo(c[0] + c[2] * arm, c[1])
      g.lineTo(c[0], c[1])
      g.lineTo(c[0], c[1] + c[3] * arm)
      g.stroke()
    }
  }
}
