// shot.duotone-wash：全幅双色网点底（paper / ink 两套方案）。
// 现有 atom.halftone 只覆盖固定 256×180 面板，做不了整帧半调底；这一枚补的就是「整帧」那一档：
// 底场 + 半调点阵 + 暗角 + 配准刻度 + 底部扫描带。全部由 frameIndex 与槽位推出，无跨帧状态。
// 槽位 frames 是「本实例时长」：组件拿不到自己的区间长度（ctx 无 duration），只能由时间线写一次。
const TICKS = 7

export default {
  mount(el, o) {
    const s = (o && o.slots) || {}
    el.__wash = {
      scheme: s.scheme === 'ink' ? 'ink' : 'paper',
      coarse: s.density === 'coarse',
      frames: typeof s.frames === 'number' ? s.frames : 0,
      offset: typeof s.offset === 'number' ? s.offset : 0,
      ready: false
    }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__wash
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
    const paper = ctx.theme['color.surface']
    const ink = ctx.theme['color.text']
    const accent = ctx.theme['color.accent']
    const muted = ctx.theme['color.muted']
    const dotBase = Number(ctx.theme['raster.dot.size']) || 6
    const angle = ((Number(ctx.theme['raster.dot.angle']) || 15) * Math.PI) / 180
    const step = Math.max(6, Math.round((st.coarse ? dotBase * 2.4 : dotBase * 1.5) * (W / 1280)))
    const dark = st.scheme === 'ink'
    const field = dark ? ink : paper
    const body = dark ? paper : ink

    g.globalAlpha = 1
    g.fillStyle = field
    g.fillRect(0, 0, W, H)

    // 半调点阵：点半径按位置的正弦场取值，相位随帧号推进（相邻帧点阵错位，画面恒动）
    const phase = f * 0.035
    g.save()
    g.rotate(0)
    g.fillStyle = body
    g.globalAlpha = dark ? 0.16 : 0.09
    const cols = Math.ceil(W / step) + 2
    const rows = Math.ceil(H / step) + 1
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = i * step + (j % 2) * (step / 2)
        const y = j * step
        const ramp = 0.5 + 0.5 * Math.sin(i * 0.55 + j * 0.4 + phase)
        const r = (step / 2) * (0.15 + 0.75 * ramp) * (0.35 + 0.65 * (y / H))
        if (r < 0.4) continue
        g.beginPath()
        g.arc(x, y, r, 0, Math.PI * 2)
        g.fill()
      }
    }
    g.restore()

    // 主块：纸方案给右侧一道斜切的深色网点墙，墨方案给中心一圈信号环场
    if (!dark) {
      g.save()
      g.globalAlpha = 0.9
      g.fillStyle = ink
      g.beginPath()
      g.moveTo(W * 0.62 + Math.sin(phase * 2) * W * 0.01, 0)
      g.lineTo(W, 0)
      g.lineTo(W, H)
      g.lineTo(W * 0.5, H)
      g.closePath()
      g.globalAlpha = 0.07
      g.fill()
      g.restore()

      // 底部墨洗：横向渐变（用 token 色 + alpha，不写色值）
      const wash = g.createLinearGradient(0, H * 0.55, 0, H)
      wash.addColorStop(0, paper)
      wash.addColorStop(1, ink)
      g.save()
      g.globalAlpha = 0.16
      g.fillStyle = wash
      g.fillRect(0, H * 0.55, W, H * 0.45)
      g.restore()
    } else {
      const glow = g.createRadialGradient(W * 0.5, H * 0.46, 0, W * 0.5, H * 0.46, H * 0.8)
      glow.addColorStop(0, muted)
      glow.addColorStop(1, ink)
      g.save()
      g.globalAlpha = 0.22 + 0.05 * Math.sin(f * 0.08)
      g.fillStyle = glow
      g.fillRect(0, 0, W, H)
      g.restore()
    }

    // 暗角
    const vig = g.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.25, W * 0.5, H * 0.5, Math.max(W, H) * 0.72)
    vig.addColorStop(0, dark ? ink : paper)
    vig.addColorStop(1, dark ? paper : ink)
    g.save()
    g.globalAlpha = dark ? 0.18 : 0.1
    g.fillStyle = vig
    g.fillRect(0, 0, W, H)
    g.restore()

    // 配准刻度：四角 L 形 + 右侧竖向刻度带（刻度亮位随帧号推进）
    g.save()
    g.strokeStyle = dark ? paper : ink
    g.globalAlpha = 0.55
    g.lineWidth = Math.max(1, Math.round(W / 900))
    const m = Math.round(W * 0.018)
    const arm = Math.round(W * 0.02)
    const corners = [
      [m, m, 1, 1],
      [W - m, m, -1, 1],
      [m, H - m, 1, -1],
      [W - m, H - m, -1, -1]
    ]
    for (const c of corners) {
      g.beginPath()
      g.moveTo(c[0] + c[2] * arm, c[1])
      g.lineTo(c[0], c[1])
      g.lineTo(c[0], c[1] + c[3] * arm)
      g.stroke()
    }
    for (let i = 0; i < TICKS; i++) {
      const y = H * 0.18 + i * (H * 0.09)
      const long = i === f % TICKS
      g.globalAlpha = long ? 0.95 : 0.4
      g.beginPath()
      g.moveTo(W - m - (long ? arm * 1.6 : arm), y)
      g.lineTo(W - m, y)
      g.stroke()
    }
    g.restore()

    // 底部扫描带：强调色细线按帧推进
    const prog = st.frames > 0 ? Math.min(1, (f + 1) / st.frames) : 0.5
    g.save()
    g.globalAlpha = 0.9
    g.fillStyle = accent
    g.fillRect(W * 0.03, H * 0.955, W * 0.94 * prog, Math.max(1, Math.round(H / 480)))
    g.globalAlpha = 0.35
    g.fillRect(W * 0.03, H * 0.955, W * 0.94, Math.max(1, Math.round(H / 960)))
    g.restore()

    // 斜向网点角标（角度令牌驱动）：一小块旋转 45° 的点阵，位置随帧漂移
    // 段末释放画布：整帧 canvas 每枚 ~3.7MB，21 段题序列同时驻留会把渲染进程的内存吃穿
    // （实测 65 节点工程在 112 帧处 "Target closed"）。最后两帧透明度已归零，释放无副作用。
    if (st.frames > 0 && f >= st.frames - 2) {
      st.canvas.width = 1
      st.canvas.height = 1
      st.ready = false
      return
    }

    g.save()
    g.translate(W * 0.86, H * 0.82 + Math.sin(f * 0.04) * H * 0.01)
    g.rotate(angle)
    g.fillStyle = accent
    g.globalAlpha = 0.5
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const r = (step / 2) * (0.25 + 0.6 * Math.abs(Math.sin((i + j) * 0.7 + phase)))
        g.beginPath()
        g.arc(i * step, j * step, r, 0, Math.PI * 2)
        g.fill()
      }
    }
    g.restore()
  }
}
