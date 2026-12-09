// layout.display-type：全幅展示字（solid / halftone / vertical / glitch / veil）。
// 既有 layout.title-card / layout.kinetic-type 的版式是按 320×240 写死的（内容带 220×160），
// 在 720p/1080p 下只剩角落一小块；这一枚按画面比例排版，画布透明，可叠在网点底上。
const TAU = Math.PI * 2
const STAGGER = 3

export default {
  mount(el, o) {
    const s = (o && o.slots) || {}
    el.__type = {
      text: String(s.text || ''),
      mode: typeof s.mode === 'string' ? s.mode : 'solid',
      size: s.size === 'm' || s.size === 'xl' ? s.size : 'l',
      align: s.align === 'center' || s.align === 'right' ? s.align : 'left',
      kicker: String(s.kicker || ''),
      // tone：墨底上要写纸色字，否则同色叠同色等于看不见（首批样帧 560 就撞上了这个）
      tone: s.tone === 'paper' || s.tone === 'accent' ? s.tone : 'ink',
      anchor: s.anchor === 'top' || s.anchor === 'bottom' ? s.anchor : 'middle',
      frames: typeof s.frames === 'number' ? s.frames : 0,
      offset: typeof s.offset === 'number' ? s.offset : 0,
      ready: false
    }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__type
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
      // 离屏掩膜半分辨率（半调大字用不到逐像素精度），整帧内存省一半以上
      st.ss = 0.5
      st.mask = mk(Math.ceil(canvas.width * 0.5), Math.ceil(canvas.height * 0.5))
      st.tile = mk(16, 16)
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
    const family = ctx.theme['type.family.body'] || 'serif'
    const dotBase = Number(ctx.theme['raster.dot.size']) || 6
    const glyph = st.tone === 'paper' ? paper : st.tone === 'accent' ? accent : ink
    const px = Math.round(H * (st.size === 'xl' ? 0.36 : st.size === 'm' ? 0.16 : 0.26))
    const chars = Array.from(st.text)
    const shown = Math.min(chars.length, Math.floor(f / STAGGER) + 1)

    g.clearRect(0, 0, W, H)

    if (st.mode === 'veil') {
      // 半透明纸色覆盖：用于「场景渐隐到字卡」的收尾（alpha 由帧号推）
      g.save()
      g.globalAlpha = Math.min(0.92, 0.15 + (f / Math.max(1, st.frames)) * 0.85)
      g.fillStyle = paper
      g.fillRect(0, 0, W, H)
      g.restore()
    }

    g.font = px + 'px ' + family
    g.textBaseline = 'alphabetic'
    const advance = []
    for (const ch of chars) advance.push(g.measureText(ch).width)
    const total = advance.reduce(function (a, b) {
      return a + b
    }, 0)
    const margin = W * 0.09
    let cursor = st.align === 'center' ? (W - total) / 2 : st.align === 'right' ? W - margin - total : margin
    const baseY = H * (st.anchor === 'top' ? 0.3 : st.anchor === 'bottom' ? 0.82 : 0.5) + px * 0.36
    const drift = Math.sin(f * 0.05) * px * 0.012

    if (st.mode === 'vertical') {
      const colX = st.align === 'left' ? margin + px * 0.5 : W - margin - px * 0.5
      for (let i = 0; i < shown; i++) {
        const ch = chars[i]
        const y = H * 0.3 + i * px * 1.06 + drift
        g.save()
        g.globalAlpha = Math.min(1, (f - i * STAGGER + 1) / 6)
        g.fillStyle = glyph
        g.fillText(ch, colX - px * 0.5, y)
        g.restore()
      }
      // 竖排引导线：随帧伸长
      g.save()
      g.globalAlpha = 0.85
      g.fillStyle = accent
      g.fillRect(colX - px * 0.92, H * 0.28, Math.max(1, W / 900), Math.min(H * 0.5, (f + 1) * H * 0.008))
      g.restore()
      return
    }

    // 逐字位置表（glitch 用同一份，保证三层错位一致）
    const place = []
    for (let i = 0; i < chars.length; i++) {
      place.push({ x: cursor, ch: chars[i] })
      cursor += advance[i]
    }

    if (st.mode === 'glitch') {
      const off = Math.max(2, Math.round(W / 240))
      const layers = [
        { dx: -off, dy: 0, color: accent, alpha: 0.85 },
        { dx: off, dy: 0, color: muted, alpha: 0.7 },
        { dx: 0, dy: 0, color: glyph, alpha: 1 }
      ]
      for (let li = 0; li < layers.length; li++) {
        const L = layers[li]
        g.save()
        g.fillStyle = L.color
        g.globalAlpha = L.alpha
        for (let i = 0; i < shown; i++) {
          const p = place[i]
          const jit = Math.sin(f * 0.7 + i * 2.1) * off * (li === 2 ? 0.25 : 1.6)
          g.fillText(p.ch, p.x + L.dx + jit, baseY + L.dy)
        }
        g.restore()
      }
      // 扫描条：一条强调色横带随帧下移
      g.save()
      g.globalAlpha = 0.5
      g.fillStyle = accent
      g.fillRect(0, ((f * 7) % H) + 0, W, Math.max(2, H * 0.006))
      g.restore()
    } else if (st.mode === 'halftone') {
      const ss = st.ss
      const mg = st.mask.getContext('2d')
      mg.setTransform(1, 0, 0, 1, 0, 0)
      mg.clearRect(0, 0, st.mask.width, st.mask.height)
      mg.setTransform(ss, 0, 0, ss, 0, 0)
      mg.font = px + 'px ' + family
      mg.textBaseline = 'alphabetic'
      mg.fillStyle = glyph
      for (let i = 0; i < shown; i++) mg.fillText(place[i].ch, place[i].x + drift, baseY)
      const step = Math.max(5, Math.round(dotBase * 1.2 * (W / 1280)))
      st.tile.width = step
      st.tile.height = step
      const tg = st.tile.getContext('2d')
      tg.clearRect(0, 0, step, step)
      tg.fillStyle = glyph
      tg.beginPath()
      tg.arc(step / 2, step / 2, step * 0.36, 0, TAU)
      tg.fill()
      const pat = mg.createPattern(st.tile, 'repeat')
      mg.globalCompositeOperation = 'destination-in'
      mg.save()
      mg.setTransform(1, 0, 0, 1, 0, 0)
      mg.translate((f * 0.9) % (step * ss), (f * 0.5) % (step * ss))
      mg.fillStyle = pat
      mg.fillRect(-step, -step, st.mask.width + step * 2, st.mask.height + step * 2)
      mg.restore()
      mg.globalCompositeOperation = 'source-over'
      g.drawImage(st.mask, 0, 0, W, H)
      // 描边层：半调纯色块的外轮廓，保证大字在网点里有形
      g.save()
      g.lineWidth = Math.max(1, Math.round(W / 1280))
      g.globalAlpha = 0.55
      g.strokeStyle = accent
      for (let i = 0; i < shown; i++) g.strokeText(place[i].ch, place[i].x + drift, baseY)
      g.restore()
    } else {
      g.save()
      g.fillStyle = glyph
      for (let i = 0; i < shown; i++) {
        const p = place[i]
        const rise = (1 - Math.min(1, (f - i * STAGGER + 1) / 8)) * px * 0.18
        g.globalAlpha = Math.min(1, (f - i * STAGGER + 1) / 6)
        g.fillText(p.ch, p.x + drift, baseY + rise)
      }
      g.restore()
      // 强调下划：宽度按帧推进
      g.save()
      g.globalAlpha = 0.92
      g.fillStyle = accent
      const grow = Math.min(1, (f + 1) / 26)
      g.fillRect(margin, baseY + px * 0.16, total * grow, Math.max(2, px * 0.035))
      g.restore()
    }

    // 引导行：小型拉丁副题 + 强调刻度
    if (st.kicker) {
      const kp = Math.max(11, Math.round(H * 0.024))
      g.save()
      g.font = kp + 'px ' + family
      g.fillStyle = muted
      const spaced = Array.from(st.kicker).join(String.fromCharCode(8202))
      g.fillText(spaced, margin, baseY + px * 0.16 + kp * 2.0)
      g.globalAlpha = 0.8
      g.fillStyle = accent
      g.fillRect(
        margin,
        baseY + px * 0.16 + kp * 0.4,
        kp * (1.2 + Math.abs(Math.sin(f * 0.06)) * 2.4),
        Math.max(1, kp * 0.12)
      )
      g.restore()
    }

    if (st.frames > 0) {
      if (f >= st.frames - 2) {
        st.canvas.width = 1
        st.canvas.height = 1
        st.mask.width = 1
        st.ready = false
        return
      }
      const fadeLen = Math.max(1, Math.min(6, Math.round(st.frames * 0.06)))
      const fadeIn = Math.min(1, (f + 1) / fadeLen)
      const fadeOut = Math.min(1, Math.max(0, (st.frames - f - 1) / fadeLen))
      el.style.opacity = String(Math.min(fadeIn, fadeOut))
    } else {
      el.style.opacity = '1'
    }
  }
}
