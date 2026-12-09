// effect.halftone-figure：半调主体层（人像 / 单体剪影 / 眼部微距 / 放射爆发 / 触手 / 五联条 / 圆章）。
// 引擎里没有任何「人形主体」能力：shot.character 是盒体骨架，atom.halftone 是固定面板的点阵。
// 这一枚用离屏掩膜 + 网点图案合成半调主体，画布保持透明，因此能叠在 shot.duotone-wash 之上。
const TAU = Math.PI * 2

/** 人形剪影：由身高 unit 缩放，stride/lean 决定跑动相位与持械角度（纯函数）。 */
function silhouette(g, cx, cy, hh, stride, lean, spear) {
  const u = hh / 100
  g.beginPath()
  g.ellipse(cx + lean * 3 * u, cy - 44 * u, 8.5 * u, 10.5 * u, lean * 0.15, 0, TAU)
  g.fill()
  g.beginPath()
  g.moveTo(cx - 13 * u, cy - 31 * u)
  g.lineTo(cx + 12 * u, cy - 32 * u)
  g.lineTo(cx + 8 * u, cy + 4 * u)
  g.lineTo(cx - 9 * u, cy + 3 * u)
  g.closePath()
  g.fill()
  // 双臂：前后摆动
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? 1 : -1
    const ax = cx + s * 12 * u
    const ay = cy - 26 * u
    const ex = ax + s * (4 + stride * 7) * u
    const ey = ay + (16 - Math.abs(stride) * 4) * u
    g.beginPath()
    g.moveTo(ax, ay)
    g.lineTo(ax + s * 3 * u, ay + 2 * u)
    g.lineTo(ex + s * 2 * u, ey)
    g.lineTo(ex, ey - 3 * u)
    g.closePath()
    g.fill()
  }
  // 双腿：跨步
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? 1 : -1
    const hx = cx + s * 5 * u
    const hy = cy + 2 * u
    const fx = hx + s * 2 * u + stride * s * 13 * u
    const fy = cy + 46 * u
    g.beginPath()
    g.moveTo(hx - 4.5 * u, hy)
    g.lineTo(hx + 4.5 * u, hy)
    g.lineTo(fx + 3.2 * u, fy)
    g.lineTo(fx - 3.2 * u, fy)
    g.closePath()
    g.fill()
  }
  if (!spear) return
  const angle = -0.62 + lean * 0.12
  g.save()
  g.translate(cx, cy - 22 * u)
  g.rotate(angle)
  g.fillRect(-52 * u, -1.1 * u, 96 * u, 2.2 * u)
  g.beginPath()
  g.moveTo(44 * u, -3.4 * u)
  g.lineTo(56 * u, 0)
  g.lineTo(44 * u, 3.4 * u)
  g.closePath()
  g.fill()
  g.restore()
}

function figureFor(mode, index) {
  return function draw(g, W, H, cx, cy, hh, phase) {
    if (mode === 'portrait' || mode === 'silhouette' || mode === 'emblem') {
      silhouette(g, cx, cy, hh, Math.sin(phase), 0, mode !== 'portrait')
      return
    }
    if (mode === 'burst' || mode === 'bands') {
      silhouette(g, cx, cy, hh, Math.sin(phase + index), 0, true)
      return
    }
    if (mode === 'eye') {
      // 杏仁形眼眶 + 虹膜环
      g.beginPath()
      g.moveTo(cx - hh * 0.9, cy)
      g.quadraticCurveTo(cx, cy - hh * 0.62, cx + hh * 0.9, cy)
      g.quadraticCurveTo(cx, cy + hh * 0.44, cx - hh * 0.9, cy)
      g.closePath()
      g.fill()
      return
    }
    // tentacle：阿基米德螺线，越往外越粗
    g.beginPath()
    for (let t = 0; t < 210; t++) {
      const a = t * 0.075
      const r = (hh * 0.46 * a) / 4
      const x = cx + Math.cos(a + phase * 0.2) * r
      const y = cy + Math.sin(a + phase * 0.2) * r
      const w = 0.6 + a * 0.42
      if (t === 0) g.moveTo(x, y)
      else g.lineTo(x + w, y + w)
    }
    for (let t = 209; t >= 0; t--) {
      const a = t * 0.075
      const r = (hh * 0.46 * a) / 4
      const x = cx + Math.cos(a + phase * 0.2) * r
      const y = cy + Math.sin(a + phase * 0.2) * r
      const w = 0.6 + a * 0.42
      g.lineTo(x - w, y - w)
    }
    g.closePath()
    g.fill()
  }
}

export default {
  mount(el, o) {
    const s = (o && o.slots) || {}
    el.__fig = {
      mode: typeof s.mode === 'string' ? s.mode : 'portrait',
      index: typeof s.index === 'number' ? s.index : 0,
      tone: s.tone === 'accent' || s.tone === 'paper' ? s.tone : 'ink',
      frames: typeof s.frames === 'number' ? s.frames : 0,
      offset: typeof s.offset === 'number' ? s.offset : 0,
      ready: false
    }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__fig
    if (!st) return
    const el = ctx.el
    if (!st.ready) {
      const mk = function (w, h) {
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        return c
      }
      const canvas = mk(el.clientWidth || 1280, el.clientHeight || 720)
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      canvas.style.display = 'block'
      el.appendChild(canvas)
      st.canvas = canvas
      st.g = canvas.getContext('2d')
      // 离屏掩膜与网点缓冲取半分辨率：网点本就是粗颗粒，二倍上采样看不出来，内存省 4 倍
      st.ss = 0.5
      st.mask = mk(Math.ceil(canvas.width * 0.5), Math.ceil(canvas.height * 0.5))
      st.pat = mk(Math.ceil(canvas.width * 0.5), Math.ceil(canvas.height * 0.5))
      st.tile = mk(16, 16)
      st.ready = true
    }
    const g = st.g
    const W = st.canvas.width
    const H = st.canvas.height
    // offset：分块渲染时把「块内相对帧」换回「节点内相对帧」，保证分块产物与整片逐帧一致
    const f = ctx.frameIndex + st.offset
    const phase = f * 0.06
    const paper = ctx.theme['color.surface']
    const ink = ctx.theme['color.text']
    const accent = ctx.theme['color.accent']
    const muted = ctx.theme['color.muted']
    const dotBase = Number(ctx.theme['raster.dot.size']) || 6
    const step = Math.max(5, Math.round(dotBase * 1.4 * (W / 1280)))
    const color = st.tone === 'accent' ? accent : st.tone === 'paper' ? paper : ink
    const counter = st.tone === 'ink' ? paper : ink

    g.clearRect(0, 0, W, H)

    // 半调合成：网点图案 → destination-in 掩膜 → 贴回主画布
    const ss = st.ss
    const mw = st.mask.width
    const mh = st.mask.height
    const maskG = st.mask.getContext('2d')
    maskG.setTransform(1, 0, 0, 1, 0, 0)
    maskG.clearRect(0, 0, mw, mh)
    maskG.setTransform(ss, 0, 0, ss, 0, 0)
    maskG.fillStyle = color
    const drawMask = figureFor(st.mode, st.index)
    const hh = H * (st.mode === 'eye' ? 0.42 : 0.56)
    const cx = st.mode === 'portrait' ? W * 0.36 : W * 0.5
    const cy = st.mode === 'portrait' ? H * 0.46 : H * 0.47
    drawMask(maskG, W, H, cx, cy, hh, phase)

    const tileG = st.tile.getContext('2d')
    const ts = step
    st.tile.width = ts
    st.tile.height = ts
    tileG.clearRect(0, 0, ts, ts)
    tileG.fillStyle = color
    tileG.beginPath()
    tileG.arc(ts / 2, ts / 2, ts * 0.32, 0, TAU)
    tileG.fill()

    const patG = st.pat.getContext('2d')
    patG.setTransform(1, 0, 0, 1, 0, 0)
    patG.clearRect(0, 0, mw, mh)
    const pattern = patG.createPattern(st.tile, 'repeat')
    patG.save()
    patG.setTransform(ss, 0, 0, ss, 0, 0)
    patG.translate((f * 0.7) % ts, (f * 0.4) % ts)
    patG.fillStyle = pattern
    patG.fillRect(-ts, -ts, W + ts * 2, H + ts * 2)
    patG.restore()
    patG.globalCompositeOperation = 'destination-in'
    patG.drawImage(st.mask, 0, 0)
    patG.globalCompositeOperation = 'source-over'
    g.drawImage(st.pat, 0, 0, W, H)

    if (st.mode === 'portrait') {
      // 第二个人形：反向色调（纸色点阵）压在右侧，形成双人分屏
      maskG.setTransform(1, 0, 0, 1, 0, 0)
      maskG.clearRect(0, 0, mw, mh)
      maskG.setTransform(ss, 0, 0, ss, 0, 0)
      maskG.fillStyle = ink
      silhouette(maskG, W * 0.7, H * 0.44, H * 0.66, Math.sin(phase + 1.4) * 0.6, 0, false)
      tileG.fillStyle = counter
      tileG.clearRect(0, 0, ts, ts)
      tileG.beginPath()
      tileG.arc(ts / 2, ts / 2, ts * 0.32, 0, TAU)
      tileG.fill()
      patG.setTransform(1, 0, 0, 1, 0, 0)
      patG.clearRect(0, 0, mw, mh)
      patG.save()
      patG.setTransform(ss, 0, 0, ss, 0, 0)
      patG.translate((f * 0.5) % ts, 0)
      patG.fillStyle = patG.createPattern(st.tile, 'repeat')
      patG.fillRect(-ts, 0, W + ts * 2, H)
      patG.restore()
      patG.globalCompositeOperation = 'destination-in'
      patG.drawImage(st.mask, 0, 0)
      patG.globalCompositeOperation = 'source-over'
      g.drawImage(st.pat, 0, 0, W, H)
      // 斜切分隔线
      g.save()
      g.globalAlpha = 0.85
      g.strokeStyle = muted
      g.lineWidth = Math.max(2, Math.round(W / 640))
      g.beginPath()
      g.moveTo(W * 0.55 + Math.sin(phase) * W * 0.005, 0)
      g.lineTo(W * 0.42 + Math.sin(phase) * W * 0.005, H)
      g.stroke()
      g.restore()
    }

    if (st.mode === 'eye') {
      g.save()
      g.strokeStyle = color
      g.lineWidth = Math.max(2, Math.round(W / 520))
      // 虹膜：同心环 + 放射纤维
      const ix = W * 0.56
      const iy = H * 0.47
      for (let k = 0; k < 5; k++) {
        g.globalAlpha = 0.85 - k * 0.12
        g.beginPath()
        g.arc(ix, iy, H * (0.1 + k * 0.028), 0, TAU)
        g.stroke()
      }
      g.globalAlpha = 0.7
      for (let k = 0; k < 26; k++) {
        const a = (k / 26) * TAU + phase * 0.05
        g.beginPath()
        g.moveTo(ix + Math.cos(a) * H * 0.09, iy + Math.sin(a) * H * 0.09)
        g.lineTo(ix + Math.cos(a) * H * 0.23, iy + Math.sin(a) * H * 0.23)
        g.stroke()
      }
      // 睫毛
      g.globalAlpha = 0.95
      g.lineCap = 'round'
      for (let k = 0; k < 7; k++) {
        const x = W * (0.3 + k * 0.055)
        g.beginPath()
        g.moveTo(x, H * 0.41)
        g.lineTo(x - W * 0.012, H * 0.32)
        g.stroke()
      }
      g.restore()
    }

    if (st.mode === 'burst') {
      g.save()
      g.strokeStyle = accent
      g.lineWidth = Math.max(2, Math.round(W / 700))
      const n = 40
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU + phase * 0.12
        const r0 = H * (0.24 + 0.03 * Math.sin(k * 1.7 + phase))
        const r1 = H * (0.52 + 0.12 * Math.abs(Math.sin(k * 2.3 + phase * 0.6)))
        g.globalAlpha = 0.28 + 0.55 * Math.abs(Math.cos(k * 1.1 + phase))
        g.beginPath()
        g.moveTo(W * 0.5 + Math.cos(a) * r0, H * 0.47 + Math.sin(a) * r0)
        g.lineTo(W * 0.5 + Math.cos(a) * r1, H * 0.47 + Math.sin(a) * r1)
        g.stroke()
      }
      g.restore()
    }

    if (st.mode === 'bands') {
      g.save()
      g.strokeStyle = counter
      g.lineWidth = Math.max(2, Math.round(W / 700))
      for (let k = 0; k < 5; k++) {
        const x = W * (0.1 + k * 0.2)
        g.globalAlpha = 0.5
        g.strokeRect(x, H * 0.44, W * 0.16, H * 0.12)
        g.globalAlpha = 0.9
        g.fillStyle = k === f % 5 ? accent : counter
        g.fillRect(x, H * 0.44 + H * 0.12 + H * 0.02, W * 0.16 * (0.3 + 0.7 * Math.abs(Math.sin(phase + k))), H * 0.008)
        silhouette(g, x + W * 0.08, H * 0.34, H * 0.2, Math.sin(phase + k) * 0.8, 0, false)
      }
      g.restore()
    }

    if (st.mode === 'emblem') {
      g.save()
      g.strokeStyle = accent
      g.lineWidth = Math.max(2, Math.round(W / 500))
      const r = H * 0.3
      for (let k = 0; k < 3; k++) {
        g.globalAlpha = 0.9 - k * 0.25
        g.beginPath()
        g.arc(W * 0.5, H * 0.47, r + k * H * 0.014, 0, TAU)
        g.stroke()
      }
      g.globalAlpha = 0.75
      g.fillStyle = accent
      g.beginPath()
      g.arc(W * 0.5, H * 0.47, r * 0.94, 0, TAU * 0.62 + Math.sin(phase * 0.3))
      g.fill()
      g.restore()
    }

    // 共享的逐帧细节：四角细十字（位置随帧号微移，保证无死帧）
    g.save()
    g.strokeStyle = color
    g.globalAlpha = 0.5
    g.lineWidth = Math.max(1, Math.round(W / 1100))
    const jitter = Math.sin(f * 0.09) * W * 0.004
    for (const p of [
      [W * 0.12, H * 0.18],
      [W * 0.88, H * 0.18],
      [W * 0.12, H * 0.8],
      [W * 0.88, H * 0.8]
    ]) {
      g.beginPath()
      g.moveTo(p[0] - W * 0.01 + jitter, p[1])
      g.lineTo(p[0] + W * 0.01 + jitter, p[1])
      g.moveTo(p[0], p[1] - W * 0.01)
      g.lineTo(p[0], p[1] + W * 0.01)
      g.stroke()
    }
    g.restore()

    const frames = st.frames
    if (frames > 0) {
      // 段末释放：最后两帧透明度已归零，释放整帧画布把峰值显存压到「相邻两段」的量级
      if (f >= frames - 2) {
        st.canvas.width = 1
        st.canvas.height = 1
        st.mask.width = 1
        st.pat.width = 1
        st.ready = false
        return
      }
      // 淡入淡出窗按实例时长的 6% 取（上限 6 帧）：短插片不会被整段淡没
      const fadeLen = Math.max(1, Math.min(6, Math.round(frames * 0.06)))
      const fadeIn = Math.min(1, (f + 1) / fadeLen)
      const fadeOut = Math.min(1, Math.max(0, (frames - f - 1) / fadeLen))
      g.globalAlpha = 1
      el.style.opacity = String(Math.min(fadeIn, fadeOut))
    } else {
      el.style.opacity = '1'
    }
  }
}
