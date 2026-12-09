// shot.desk-beat：聊天天窗中间那块的「世界」。只画中央画布，左右两栏由常驻图层负责。
// 一拍一枚，模式决定这一拍用点阵 / 波形 / 环 / 柱 / 噪声里哪一种把歌词画出来。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

function setup(el, ctx) {
  const st = el.__db || (el.__db = {})
  const s = (ctx && ctx.slots) || {}
  const W = Math.round(Number(s.w ?? (el.clientWidth || 1400)))
  const H = Math.round(Number(s.h ?? (el.clientHeight || 800)))
  const X = Math.round(Number(s.x ?? 0))
  const Y = Math.round(Number(s.y ?? 0))
  const w = W
  const h = H
  if (!st.cv) {
    const cv = document.createElement('canvas')
    cv.style.display = 'block'
    cv.style.width = '100%'
    cv.style.height = '100%'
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
  st.cv.style.position = 'absolute'
  st.cv.style.left = X + 'px'
  st.cv.style.top = Y + 'px'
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

function hash2(i, j, k) {
  const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
  return v - Math.floor(v)
}

export default {
  mount(el, c) {
    setup(el, c)
  },
  drawAt(ctx) {
    const OFS = Number((ctx.slots || {}).offset || 0)
    const st = setup(ctx.el, ctx)
    const g = st.g
    const s = ctx.slots || {}
    const w = st.w
    const h = st.h
    const f = ctx.frameIndex + OFS
    const mode = s.mode || 'glyph'
    const C = st.c
    const line = String(s.title || '')
    const sub = String(s.sub || '')
    g.clearRect(0, 0, w, h)
    // 这一格自带底色：上一拍的中间画面不会被透出来（实例在区间外不再收到 drawAt，DOM 也不会卸载）
    g.fillStyle = C.surface
    g.fillRect(0, 0, w, h)
    g.textBaseline = 'middle'
    if (mode === 'glyph' || mode === 'title' || mode === 'beam') {
      const cols = Math.round(Number(s.cols ?? 84))
      const rows = 24
      const arr = Array.from(String(s.glyphs || '#%*+=:-. '))
      const bh = h * 0.62
      g.font = Math.round((bh / rows) * 0.95) + 'px ' + st.fam
      g.textAlign = 'center'
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const dx = (i + 0.5) / cols - 0.5
          const dy = (j + 0.5) / rows - 0.5
          const r = Math.sqrt(dx * dx + dy * dy) * 2
          const field = Math.max(0, 1 - r) * (0.55 + 0.45 * Math.sin(f * 0.11 + r * 8))
          if (field < 0.14) continue
          const idx = Math.min(arr.length - 1, Math.floor(field * arr.length))
          g.globalAlpha = 0.2 + 0.75 * Math.min(1, field)
          g.fillStyle = field > 0.68 ? C.accent : C.text
          g.fillText(arr[idx], ((i + 0.5) / cols) * w, ((j + 0.5) / rows) * bh)
        }
      }
      g.globalAlpha = 1
    } else if (mode === 'wave' || mode === 'formula') {
      const cols = 100
      const rows = 22
      const ph = f * 0.16
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const dx = (i + 0.5) / cols
          const target = Math.round(rows / 2 + Math.sin(dx * Math.PI * 5 + ph) * rows * 0.3)
          const d = Math.abs(j - target)
          if (d > 1.6) continue
          g.globalAlpha = d < 0.6 ? 0.95 : 0.4
          g.fillStyle = d < 0.6 ? C.text : C.muted
          g.beginPath()
          g.arc(dx * w, ((j + 0.5) / rows) * h * 0.62, d < 0.6 ? 2.4 : 1.7, 0, Math.PI * 2)
          g.fill()
        }
      }
      g.globalAlpha = 1
    } else if (mode === 'radial' || mode === 'heart') {
      const cx = w / 2
      const cy = h * 0.3
      const rings = 12
      for (let r = 1; r <= rings; r++) {
        const rad = (r / rings) * Math.min(w, h) * 0.28
        const count = Math.max(10, Math.round((2 * Math.PI * rad) / 23))
        const spin = f * 0.02 + r * 0.12
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + spin
          g.globalAlpha = (0.4 + 0.6 * Math.abs(Math.sin(f * 0.09 + r * 0.5))) * (1 - r / (rings + 3))
          g.fillStyle = r % 3 === 0 ? C.accent : C.text
          g.beginPath()
          g.arc(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 2, 0, Math.PI * 2)
          g.fill()
        }
      }
      g.globalAlpha = 1
    } else if (mode === 'bars' || mode === 'poem') {
      const vals = Array.isArray(s.series) ? s.series.map(Number) : [0.8, 0.62, 0.5, 0.4, 0.3]
      const max = Math.max.apply(null, vals.concat([0.01]))
      const rowH = (h * 0.5) / vals.length
      for (let i = 0; i < vals.length; i++) {
        const hot = i === f % vals.length
        g.globalAlpha = hot ? 1 : 0.45
        g.fillStyle = hot ? C.accent : C.text
        g.fillRect(w * 0.06, i * rowH + h * 0.04, (vals[i] / max) * w * 0.8, rowH * 0.42)
        g.globalAlpha = 1
        g.fillStyle = C.muted
        g.font = Math.round(h * 0.026) + 'px ' + st.fam
        g.textAlign = 'left'
        g.fillText(String(Math.round(vals[i] * 100)), w * 0.06, i * rowH + h * 0.04 + rowH * 0.42 + h * 0.022)
      }
    } else {
      const cols = 76
      const rows = 30
      const arr = Array.from(String(s.glyphs || '#%*+= '))
      g.font = Math.round(((h * 0.6) / rows) * 0.95) + 'px ' + st.fam
      g.textAlign = 'center'
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const n = hash2(i, j, f * 0.12)
          if (n < 0.5) continue
          g.globalAlpha = 0.15 + 0.4 * n
          g.fillStyle = n > 0.93 ? C.accent : C.muted
          g.fillText(
            arr[Math.floor(n * arr.length) % arr.length],
            ((i + 0.5) / cols) * w,
            ((j + 0.5) / rows) * h * 0.62
          )
        }
      }
      g.globalAlpha = 1
    }
    // 标题（错误拍给红色大字）
    if (mode === 'error' || mode === 'exec') {
      const gx = Math.round(Math.sin(f * 0.9) * (mode === 'exec' ? 8 : 3))
      g.textAlign = 'center'
      g.font = Math.round(h * (mode === 'exec' ? 0.16 : 0.09)) + 'px ' + st.fam
      g.globalAlpha = 0.5
      g.fillStyle = C.accent
      g.fillText(line, w / 2 + gx, h * 0.3)
      g.globalAlpha = 1
      g.fillStyle = C.accent
      g.fillText(line, w / 2, h * 0.3)
    }
    // 歌词行
    if (line && mode !== 'error' && mode !== 'exec') {
      g.textAlign = 'left'
      g.font = Math.round(h * 0.05) + 'px ' + st.fam
      g.fillStyle = C.text
      g.fillText(line, w * 0.05, h * 0.76)
    }
    if (sub) {
      g.textAlign = 'left'
      g.font = Math.round(h * 0.03) + 'px ' + st.fam
      g.fillStyle = C.muted
      g.fillText(sub, w * 0.05, h * 0.85)
    }
  }
}
