// hud.dot-grid：点阵场。五种模式共用一套确定性哈希：位置只由 (i, j, 帧号) 决定。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

// 画布按矩形裁剪并平移到原点：1080p 下一层全帧画布就是 8.3MB，逐拍叠层会把内存吃光。
// 矩形由槽位给，组件只画自己那格；点在矩形外的东西一律不落像素。
function begin(el, ctx, d) {
  const s = (ctx && ctx.slots) || {}
  const x = Math.round(Number(s.x ?? d[0]))
  const y = Math.round(Number(s.y ?? d[1]))
  const w = Math.max(1, Math.round(Number(s.w ?? d[2])))
  const h = Math.max(1, Math.round(Number(s.h ?? d[3])))
  const st = el.__cv || (el.__cv = {})
  if (!st.cv) {
    const cv = document.createElement('canvas')
    cv.style.display = 'block'
    cv.style.position = 'absolute'
    el.appendChild(cv)
    st.cv = cv
    st.g = cv.getContext('2d')
    st.fam = getComputedStyle(el).getPropertyValue('--type-family-body').trim() || 'sans-serif'
  }
  if (st.cv.width !== w || st.cv.height !== h) {
    st.cv.width = w
    st.cv.height = h
    st.cv.style.width = w + 'px'
    st.cv.style.height = h + 'px'
  }
  st.cv.style.left = x + 'px'
  st.cv.style.top = y + 'px'
  st.g.setTransform(1, 0, 0, 1, -x, -y)
  st.g.clearRect(x, y, w, h)
  st.c = {
    surface: ink(el, ctx, 'color.surface'),
    text: ink(el, ctx, 'color.text'),
    accent: ink(el, ctx, 'color.accent'),
    muted: ink(el, ctx, 'color.muted')
  }
  return { g: st.g, x: x, y: y, w: w, h: h, c: st.c, fam: st.fam }
}

function frame(el) {
  return { w: el.clientWidth || 1920, h: el.clientHeight || 1080 }
}

function h2(i, j, k) {
  const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
  return v - Math.floor(v)
}

export default {
  mount(el, c) {
    const F = frame(el)
    begin(el, c, [0, 0, F.w, F.h])
  },
  drawAt(ctx) {
    const OFS = Number((ctx.slots || {}).offset || 0)
    const F = frame(ctx.el)
    const q = begin(ctx.el, ctx, [0, 0, F.w, F.h])
    const g = q.g
    const s = ctx.slots || {}
    const x = q.x
    const y = q.y
    const w = q.w
    const h = q.h
    const cols = Math.max(2, Math.round(Number(s.cols ?? 64)))
    const rows = Math.max(2, Math.round(Number(s.rows ?? 36)))
    const tone = s.tone === 'accent' ? q.c.accent : s.tone === 'muted' ? q.c.muted : q.c.text
    const mode = s.mode || 'starfield'
    const f = ctx.frameIndex + OFS
    const cw = w / cols
    const ch = h / rows
    g.save()
    g.beginPath()
    g.rect(x, y, w, h)
    g.clip()
    if (mode === 'glyph' || mode === 'noise') {
      const arr = Array.from(String(s.glyphs || '#%*+=-:. '))
      g.font = Math.max(8, Math.round(ch * 0.95)) + 'px ' + q.fam
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const n = h2(i, j, mode === 'noise' ? f * 0.11 : 3.7)
          const dx = (i + 0.5) / cols - 0.5
          const dy = (j + 0.5) / rows - 0.5
          const r = Math.sqrt(dx * dx + dy * dy) * 2
          const field = mode === 'glyph' ? Math.max(0, 1 - r) * (0.55 + 0.45 * Math.sin(f * 0.12 + r * 9)) : n
          if (mode === 'glyph' && field < 0.12) continue
          const idx = Math.min(arr.length - 1, Math.floor(Math.abs(field) * arr.length))
          g.globalAlpha = mode === 'noise' ? 0.35 + 0.5 * n : 0.25 + 0.75 * Math.min(1, field)
          g.fillStyle = mode === 'noise' && n > 0.86 ? q.c.accent : tone
          g.fillText(arr[idx], x + (i + 0.5) * cw, y + (j + 0.5) * ch)
        }
      }
    } else if (mode === 'wave') {
      const ph = f * 0.16
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const dx = (i + 0.5) / cols
          const amp = Math.sin(dx * Math.PI * 3 + ph + j * 0.18) * 0.5 + 0.5
          const target = Math.round(rows / 2 + Math.sin(dx * Math.PI * 4 + ph) * rows * 0.28)
          const d = Math.abs(j - target)
          if (d > 1.6) continue
          g.globalAlpha = d < 0.6 ? 0.95 : 0.45
          g.fillStyle = d < 0.6 ? tone : q.c.muted
          const rr = Math.max(1, Math.min(cw, ch) * 0.22 * (0.5 + amp))
          g.beginPath()
          g.arc(x + (i + 0.5) * cw, y + (j + 0.5) * ch, rr, 0, Math.PI * 2)
          g.fill()
        }
      }
    } else if (mode === 'radial') {
      const cx = x + w / 2
      const cy = y + h / 2
      const rings = Math.max(6, Math.round(rows / 3))
      for (let r = 1; r <= rings; r++) {
        const rad = (r / rings) * Math.min(w, h) * 0.48
        const count = Math.max(8, Math.round((2 * Math.PI * rad) / Math.max(6, cw * 1.6)))
        const spin = f * 0.02 + r * 0.12
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + spin
          const pulse = 0.4 + 0.6 * Math.abs(Math.sin(f * 0.09 + r * 0.5))
          g.globalAlpha = pulse * (1 - r / (rings + 2))
          g.fillStyle = r % 3 === 0 ? q.c.accent : tone
          g.beginPath()
          g.arc(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, Math.max(1, cw * 0.16), 0, Math.PI * 2)
          g.fill()
        }
      }
    } else {
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const n = h2(i, j, 1.7)
          if (n < 0.72) continue
          const tw = 0.35 + 0.65 * Math.abs(Math.sin(f * 0.08 + n * 21))
          g.globalAlpha = tw * 0.8
          g.fillStyle = n > 0.96 ? q.c.accent : tone
          g.beginPath()
          g.arc(
            x + (i + 0.5) * cw,
            y + (j + 0.5) * ch,
            Math.max(0.8, Math.min(cw, ch) * 0.18 * (0.4 + n)),
            0,
            Math.PI * 2
          )
          g.fill()
        }
      }
    }
    g.restore()
  }
}
