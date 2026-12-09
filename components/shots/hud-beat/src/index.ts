// shot.hud-beat：一拍一支片的全幅 HUD 镜头。整拍（含底色、点阵、歌词）由这一枚组件画完。
//
// 为什么一拍压成一枚组件：编译器把每个实例展开成宿主 HTML 里的固定块，实例数一多，
// 合成文件就超过 hyperframes lint 的行数上限（G7 会把它当阻断）。所以这一档的承载单位是「镜头」，
// 不是「图层」；层内复用只能靠组件内部的函数拆分。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

function setup(el, ctx) {
  const st = el.__hb || (el.__hb = {})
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
    st.fam = getComputedStyle(el).getPropertyValue('--type-family-body').trim() || 'sans-serif'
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

function hash2(i, j, k) {
  const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
  return v - Math.floor(v)
}

function heartPath(g, cx, cy, s) {
  g.beginPath()
  for (let i = 0; i <= 120; i++) {
    const t = (i / 120) * Math.PI * 2
    const px = 16 * Math.pow(Math.sin(t), 3)
    const py = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
    const X = cx + (px / 16) * s
    const Y = cy - (py / 16) * s
    if (i === 0) g.moveTo(X, Y)
    else g.lineTo(X, Y)
  }
  g.closePath()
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
    const mode = s.mode || 'title'
    const C = st.c
    const lyric = String(s.title || '')
    const sub = String(s.sub || '')
    // 底色：整帧不透明，上一拍的画面不会透过
    g.clearRect(0, 0, w, h)
    g.fillStyle = C.surface
    g.fillRect(0, 0, w, h)
    // 网格 + 逐帧扫描线
    g.globalAlpha = 0.07
    g.strokeStyle = C.text
    g.lineWidth = 1
    for (let x = 0; x < w; x += 64) {
      g.beginPath()
      g.moveTo(x + 0.5, 0)
      g.lineTo(x + 0.5, h)
      g.stroke()
    }
    for (let y = 0; y < h; y += 64) {
      g.beginPath()
      g.moveTo(0, y + 0.5)
      g.lineTo(w, y + 0.5)
      g.stroke()
    }
    g.globalAlpha = 0.1
    g.fillStyle = C.text
    g.fillRect(0, (f * 7) % h, w, 2)
    g.globalAlpha = 1
    // 星点
    for (let j = 0; j < 40; j++) {
      for (let i = 0; i < 90; i++) {
        const n = hash2(i, j, 1.7)
        if (n < 0.975) continue
        g.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(f * 0.08 + n * 21))
        g.fillStyle = n > 0.995 ? C.accent : C.text
        g.fillRect(i * (w / 90) + 4, j * (h / 40) + 4, 2, 2)
      }
    }
    g.globalAlpha = 1
    g.textBaseline = 'middle'
    const lyricAt = (yy) => {
      g.textAlign = 'left'
      g.font = Math.round(h * 0.052) + 'px ' + st.fam
      g.fillStyle = C.text
      g.fillText(lyric, Math.round(w * 0.07), yy)
      if (sub) {
        g.font = Math.round(h * 0.03) + 'px ' + st.fam
        g.fillStyle = C.muted
        g.fillText(sub, Math.round(w * 0.07), yy + h * 0.062)
      }
    }
    const bigTitle = (size, glitch, tone) => {
      const gx = Math.round(Math.sin(f * 0.9) * glitch)
      g.textAlign = 'center'
      g.font = Math.round(size) + 'px ' + st.fam
      if (glitch > 0) {
        g.globalAlpha = 0.5
        g.fillStyle = C.accent
        g.fillText(lyric, w / 2 + gx, h * 0.44)
        g.globalAlpha = 0.28
        g.fillStyle = C.muted
        g.fillText(lyric, w / 2 - gx, h * 0.44)
        g.globalAlpha = 1
      }
      g.fillStyle = tone
      g.fillText(lyric, w / 2, h * 0.44)
    }
    if (mode === 'beam') {
      g.fillStyle = C.accent
      g.globalAlpha = 0.85
      g.fillRect(w * 0.06, h * 0.5 - 3, w * 0.88, 6)
      g.globalAlpha = 0.25
      for (let i = 0; i < 5; i++) {
        g.fillRect(w * 0.06, h * 0.5 - 14 - i * 10, w * 0.88 * (0.4 + 0.12 * i), 2)
      }
      g.globalAlpha = 1
      g.textAlign = 'left'
      g.font = Math.round(h * 0.026) + 'px ' + st.fam
      g.fillStyle = C.muted
      g.fillText('RESUME', w * 0.06, h * 0.58)
      lyricAt(h * 0.66)
    } else if (mode === 'glyph') {
      const cols = Math.round(Number(s.cols ?? 90))
      const rows = 26
      const arr = Array.from(String(s.glyphs || '#%*+=:-. '))
      const bx = w * 0.12
      const by = h * 0.16
      const bw = w * 0.76
      const bh = h * 0.54
      g.font = Math.round((bh / rows) * 0.95) + 'px ' + st.fam
      g.textAlign = 'center'
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const dx = (i + 0.5) / cols - 0.5
          const dy = (j + 0.5) / rows - 0.5
          const r = Math.sqrt(dx * dx + dy * dy) * 2
          const field = Math.max(0, 1 - r) * (0.55 + 0.45 * Math.sin(f * 0.12 + r * 9))
          if (field < 0.12) continue
          const idx = Math.min(arr.length - 1, Math.floor(field * arr.length))
          g.globalAlpha = 0.25 + 0.75 * Math.min(1, field)
          g.fillStyle = field > 0.72 ? C.accent : C.text
          g.fillText(arr[idx], bx + ((i + 0.5) / cols) * bw, by + ((j + 0.5) / rows) * bh)
        }
      }
      g.globalAlpha = 1
      lyricAt(h * 0.78)
    } else if (mode === 'wave') {
      const cols = 110
      const rows = 26
      const bx = w * 0.1
      const by = h * 0.2
      const bw = w * 0.8
      const bh = h * 0.4
      const ph = f * 0.16
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const dx = (i + 0.5) / cols
          const target = Math.round(rows / 2 + Math.sin(dx * Math.PI * 4 + ph) * rows * 0.28)
          const d = Math.abs(j - target)
          if (d > 1.6) continue
          g.globalAlpha = d < 0.6 ? 0.95 : 0.4
          g.fillStyle = d < 0.6 ? C.accent : C.muted
          g.beginPath()
          g.arc(bx + dx * bw, by + ((j + 0.5) / rows) * bh, d < 0.6 ? 2.6 : 1.8, 0, Math.PI * 2)
          g.fill()
        }
      }
      g.globalAlpha = 1
      lyricAt(h * 0.72)
    } else if (mode === 'radial') {
      const cx = w / 2
      const cy = h * 0.42
      const rings = 14
      for (let r = 1; r <= rings; r++) {
        const rad = (r / rings) * Math.min(w, h) * 0.3
        const count = Math.max(10, Math.round((2 * Math.PI * rad) / 22))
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
      lyricAt(h * 0.78)
    } else if (mode === 'bars') {
      const vals = Array.isArray(s.series) ? s.series.map(Number) : [0.9, 0.7, 0.5, 0.4, 0.3]
      const max = Math.max.apply(null, vals.concat([0.01]))
      const bx = w * 0.12
      const by = h * 0.18
      const barMax = w * 0.62
      const rowH = (h * 0.42) / vals.length
      for (let i = 0; i < vals.length; i++) {
        const yy = by + i * rowH
        const hot = i === f % vals.length
        g.globalAlpha = hot ? 1 : 0.5
        g.fillStyle = hot ? C.accent : C.text
        g.fillRect(bx, yy, (vals[i] / max) * barMax, rowH * 0.5)
        g.globalAlpha = 1
        g.fillStyle = hot ? C.accent : C.muted
        g.font = Math.round(h * 0.024) + 'px ' + st.fam
        g.textAlign = 'left'
        g.fillText(String(Math.round(vals[i] * 100)), bx + (vals[i] / max) * barMax + 10, yy + rowH * 0.25)
      }
      lyricAt(h * 0.72)
    } else if (mode === 'panel') {
      // 画框 + 一个几何体（球 / 圆角块），rich 有体积、flat 只有线
      const px = w * 0.16
      const py = h * 0.14
      const pw = w * 0.68
      const ph = h * 0.52
      g.strokeStyle = C.muted
      g.globalAlpha = 0.5
      g.lineWidth = 1
      g.strokeRect(px + 0.5, py + 0.5, pw, ph)
      g.globalAlpha = 1
      const cx = px + pw / 2
      const cy = py + ph * 0.52
      const rr = Math.min(pw, ph) * 0.26
      const grad = g.createRadialGradient(cx - rr * 0.4, cy - rr * 0.45, rr * 0.1, cx, cy, rr)
      grad.addColorStop(0, C.text)
      grad.addColorStop(0.45, C.accent)
      grad.addColorStop(1, C.surface)
      g.fillStyle = grad
      g.beginPath()
      g.arc(cx, cy, rr, 0, Math.PI * 2)
      g.fill()
      g.strokeStyle = C.accent
      g.globalAlpha = 0.7
      g.beginPath()
      g.ellipse(cx, cy + rr * 1.15, rr * 1.3, rr * 0.22, 0, 0, Math.PI * 2)
      g.stroke()
      g.globalAlpha = 1
      g.fillStyle = C.muted
      g.font = Math.round(h * 0.022) + 'px ' + st.fam
      g.textAlign = 'left'
      g.fillText(String(s.index || 'asset'), px + 16, py + ph - 14)
      lyricAt(h * 0.78)
    } else if (mode === 'error') {
      const cols = 80
      const rows = 34
      const arr = Array.from(String(s.glyphs || '#%*+= '))
      g.font = Math.round(((h * 0.62) / rows) * 0.95) + 'px ' + st.fam
      g.textAlign = 'center'
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const n = hash2(i, j, f * 0.11)
          if (n < 0.55) continue
          g.globalAlpha = 0.15 + 0.35 * n
          g.fillStyle = n > 0.93 ? C.accent : C.muted
          g.fillText(
            arr[Math.floor(n * arr.length) % arr.length],
            ((i + 0.5) / cols) * w,
            ((j + 0.5) / rows) * h * 0.72 + h * 0.1
          )
        }
      }
      g.globalAlpha = 1
      bigTitle(h * 0.1, 6, C.accent)
      lyricAt(h * 0.68)
    } else if (mode === 'exec') {
      bigTitle(h * 0.15, 10, C.accent)
      const ph = f * 0.16
      for (let i = 0; i < 120; i++) {
        const dx = (i + 0.5) / 120
        const yy = h * 0.78 + Math.sin(dx * Math.PI * 6 + ph) * h * 0.05
        g.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(dx * 9 + ph))
        g.fillStyle = C.accent
        g.fillRect(dx * w, yy, 3, 3)
      }
      g.globalAlpha = 1
      lyricAt(h * 0.88)
    } else if (mode === 'poem') {
      const rows = Array.isArray(s.rows) ? s.rows : []
      g.font = Math.round(h * 0.032) + 'px ' + st.fam
      g.textBaseline = 'top'
      const hot = Math.floor(f / 6) % Math.max(1, rows.length)
      for (let i = 0; i < rows.length; i++) {
        const yy = h * 0.26 + i * h * 0.066
        if (i === hot) {
          g.globalAlpha = 0.12
          g.fillStyle = C.accent
          g.fillRect(w * 0.12, yy - 6, w * 0.5, h * 0.05)
          g.globalAlpha = 1
        }
        const parts = String(rows[i]).split('|')
        g.textAlign = 'left'
        g.fillStyle = i === hot ? C.text : C.muted
        g.fillText(parts[0] || '', w * 0.13, yy)
        if (parts[1]) {
          g.fillStyle = i === hot ? C.accent : C.muted
          g.fillText(parts[1], w * 0.62, yy)
        }
      }
      lyricAt(h * 0.78)
    } else if (mode === 'formula') {
      g.textAlign = 'center'
      g.font = Math.round(h * 0.045) + 'px ' + st.fam
      g.fillStyle = C.text
      g.fillText(lyric, w / 2, h * 0.36)
      g.font = Math.round(h * 0.028) + 'px ' + st.fam
      g.fillStyle = C.muted
      g.fillText(sub, w / 2, h * 0.44)
      for (let i = 0; i < 100; i++) {
        const dx = (i + 0.5) / 100
        const yy = h * 0.62 + Math.sin(dx * Math.PI * 8 + f * 0.2) * h * 0.05
        g.globalAlpha = 0.8
        g.fillStyle = C.accent
        g.fillRect(dx * w, yy, 3, 3)
      }
      g.globalAlpha = 1
    } else if (mode === 'heart') {
      heartPath(g, w / 2, h * 0.38, h * 0.2)
      g.strokeStyle = C.accent
      g.lineWidth = 4
      g.stroke()
      g.globalAlpha = 0.18
      g.fillStyle = C.accent
      g.fill()
      g.globalAlpha = 1
      lyricAt(h * 0.72)
    } else if (mode === 'end') {
      g.textAlign = 'center'
      g.font = Math.round(h * 0.07) + 'px ' + st.fam
      g.fillStyle = C.text
      g.fillText(lyric, w / 2, h * 0.42)
      g.font = Math.round(h * 0.024) + 'px ' + st.fam
      g.fillStyle = C.muted
      g.fillText(sub, w / 2, h * 0.5)
      g.textAlign = 'left'
      g.font = Math.round(h * 0.018) + 'px ' + st.fam
      g.fillText('designed in the world / produced with code', w * 0.07, h * 0.9)
    } else {
      bigTitle(h * (lyric.length > 14 ? 0.075 : 0.12), 0, C.text)
      if (sub) {
        g.textAlign = 'center'
        g.font = Math.round(h * 0.03) + 'px ' + st.fam
        g.fillStyle = C.muted
        g.fillText(sub, w / 2, h * 0.55)
      }
    }
    if (s.index) {
      g.textAlign = 'right'
      g.font = Math.round(h * 0.02) + 'px ' + st.fam
      g.fillStyle = C.muted
      g.fillText(String(s.index), w - h * 0.03, h * 0.05)
    }
  }
}
