// shot.style-art：十一档风格画法，全部是 canvas 原语（线、弧、矩形、文字），没有贴图。
// quality = 'rich' 用实心 + 强调色，'flat' 只用细线与弱化色（同一档的两种完成度）。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

// 画布按矩形裁剪并平移到原点：这枚组件只画自己那一格（上半或下半），不碰整帧。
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
  return { w: el.clientWidth || 1080, h: el.clientHeight || 1214 }
}

function heart(g, cx, cy, s, stroke, width) {
  g.beginPath()
  for (let i = 0; i <= 96; i++) {
    const t = (i / 96) * Math.PI * 2
    const px = 16 * Math.pow(Math.sin(t), 3)
    const py = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
    const X = cx + (px / 16) * s
    const Y = cy - (py / 16) * s
    if (i === 0) g.moveTo(X, Y)
    else g.lineTo(X, Y)
  }
  g.closePath()
  g.lineWidth = width
  g.strokeStyle = stroke
  g.stroke()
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
    const rich = s.quality !== 'flat'
    const f = ctx.frameIndex + OFS
    // 这一格底下是什么色，决定线稿该用墨还是用纸（同一档在两块底上都能读）。
    const dark = s.onTone === 'ink' || s.onTone === 'accent'
    const inkMain = !rich ? q.c.muted : dark ? q.c.surface : q.c.text
    const accent = rich ? q.c.accent : q.c.muted
    const base = dark ? q.c.text : q.c.surface
    const style = s.style || 'fourier'
    const U = (t) => x + t * w
    const V = (t) => y + t * h
    const S = Math.min(w, h)
    g.save()
    g.beginPath()
    g.rect(x, y, w, h)
    g.clip()
    // 这一格的底色（不铺就是透明，叠在别的图层上）
    if (s.wash && s.wash !== 'none') {
      g.fillStyle = s.wash === 'ink' ? q.c.text : s.wash === 'accent' ? q.c.accent : q.c.surface
      g.globalAlpha = s.wash === 'accent' ? 0.92 : 1
      g.fillRect(x, y, w, h)
      g.globalAlpha = 1
    }
    const fontPx = Math.max(10, Math.round(S * 0.05))
    g.font = fontPx + 'px ' + q.fam
    g.textBaseline = 'middle'
    if (style === 'fourier') {
      const cx = U(0.26)
      const cy = V(0.42)
      g.strokeStyle = accent
      g.lineWidth = rich ? 2 : 1
      for (let i = 0; i < 3; i++) {
        g.beginPath()
        g.arc(cx, cy, S * (0.06 + i * 0.055), 0, Math.PI * 2)
        g.globalAlpha = 0.9 - i * 0.2
        g.stroke()
      }
      g.globalAlpha = 1
      const a = f * 0.07
      g.fillStyle = accent
      g.beginPath()
      g.arc(cx + Math.cos(a) * S * 0.066, cy + Math.sin(a) * S * 0.066, rich ? 3.2 : 1.8, 0, Math.PI * 2)
      g.fill()
      if (rich) {
        g.globalAlpha = 0.35
        g.fillStyle = accent
        heart(g, U(0.68), V(0.42), S * 0.16, accent, 0.001)
        g.fill()
        g.globalAlpha = 1
      }
      heart(g, U(0.68), V(0.42), S * 0.16, inkMain, rich ? 2.4 : 1.4)
      g.fillStyle = inkMain
      g.textAlign = 'left'
      g.fillText('f(t) = \u03a3 c\u2099 e^{int}', U(0.12), V(0.72))
      g.fillStyle = accent
      g.font = Math.max(9, Math.round(fontPx * 0.7)) + 'px ' + q.fam
      g.fillText('FOURIER / \u7528\u5706\u4f5c\u56fe', U(0.12), V(0.8))
    } else if (style === 'word') {
      const glyph = String(s.glyph || '想')
      g.strokeStyle = q.c.muted
      g.globalAlpha = 0.3
      g.lineWidth = 1
      for (let i = 1; i < 8; i++) {
        g.beginPath()
        g.moveTo(U(i / 8), V(0.12))
        g.lineTo(U(i / 8), V(0.88))
        g.stroke()
      }
      g.globalAlpha = 1
      g.font = Math.round(S * 0.42) + 'px ' + q.fam
      g.textAlign = 'center'
      g.lineWidth = rich ? 2.2 : 1.2
      g.strokeStyle = accent
      g.globalAlpha = 0.9
      g.strokeText(glyph + '\u5f00', U(0.5), V(0.5))
      g.globalAlpha = 1
      if (rich) {
        g.fillStyle = inkMain
        g.fillText(glyph + '\u5f00', U(0.5), V(0.5))
      }
    } else if (style === 'ring') {
      const cx = U(0.5)
      const cy = V(0.44)
      const rr = S * 0.24
      if (rich) {
        const grad = g.createLinearGradient(cx - rr, cy - rr, cx + rr, cy + rr)
        grad.addColorStop(0, accent)
        grad.addColorStop(0.5, inkMain)
        grad.addColorStop(1, accent)
        g.strokeStyle = grad
        g.lineWidth = S * 0.09
        g.beginPath()
        g.ellipse(cx, cy, rr, rr * 0.94, Math.sin(f * 0.02) * 0.05, 0, Math.PI * 2)
        g.stroke()
        g.globalAlpha = 0.22
        g.fillStyle = accent
        g.beginPath()
        g.ellipse(cx, cy + rr * 0.55, rr * 1.5, rr * 0.22, 0, 0, Math.PI * 2)
        g.fill()
        g.globalAlpha = 1
      } else {
        g.strokeStyle = q.c.muted
        g.lineWidth = 2
        g.beginPath()
        g.ellipse(cx, cy, rr, rr * 0.94, 0, 0, Math.PI * 2)
        g.stroke()
        g.beginPath()
        g.ellipse(cx, cy, rr * 0.72, rr * 0.68, 0, 0, Math.PI * 2)
        g.stroke()
      }
      g.fillStyle = inkMain
      g.textAlign = 'center'
      g.fillText('Nova Ring', cx, V(0.84))
    } else if (style === 'sketch') {
      g.strokeStyle = inkMain
      g.lineWidth = rich ? 2 : 1
      const boxes = [
        [0.1, 0.18, 0.32, 0.22],
        [0.56, 0.18, 0.32, 0.22],
        [0.33, 0.6, 0.34, 0.2]
      ]
      g.textAlign = 'center'
      const names = ['\u4ee3\u7801', '\u89c6\u9891', '\u5173\u952e\u4e00\u6b65']
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i]
        const jitter = Math.sin(f * 0.3 + i) * 1.5
        g.globalAlpha = 0.9
        g.strokeRect(U(b[0]) + jitter, V(b[1]), w * b[2], h * b[3])
        g.globalAlpha = 1
        g.fillStyle = i === 2 ? accent : inkMain
        g.fillText(names[i], U(b[0] + b[2] / 2), V(b[1] + b[3] * 0.55))
      }
      g.strokeStyle = accent
      g.beginPath()
      g.moveTo(U(0.42), V(0.29))
      g.lineTo(U(0.56), V(0.29))
      g.moveTo(U(0.5), V(0.4))
      g.lineTo(U(0.5), V(0.6))
      g.moveTo(U(0.5), V(0.6))
      g.lineTo(U(0.46), V(0.56))
      g.moveTo(U(0.5), V(0.6))
      g.lineTo(U(0.54), V(0.56))
      g.stroke()
    } else if (style === 'synth') {
      const hy = V(0.62)
      g.strokeStyle = accent
      g.globalAlpha = rich ? 0.9 : 0.5
      g.lineWidth = 1
      for (let i = 0; i < 14; i++) {
        const t = i / 13
        const yy = hy + Math.pow(t, 2.1) * (h - (hy - y)) * 0.9
        g.beginPath()
        g.moveTo(x, yy)
        g.lineTo(x + w, yy)
        g.stroke()
      }
      for (let i = -6; i <= 6; i++) {
        g.beginPath()
        g.moveTo(U(0.5) + i * w * 0.02, hy)
        g.lineTo(U(0.5) + i * w * 0.16, y + h)
        g.stroke()
      }
      g.globalAlpha = 1
      const sunY = V(0.34)
      const sunR = S * 0.16
      if (rich) {
        g.fillStyle = accent
        g.beginPath()
        g.arc(U(0.5), sunY, sunR, 0, Math.PI * 2)
        g.fill()
        g.fillStyle = base
        for (let i = 0; i < 6; i++) {
          g.globalAlpha = 0.9
          g.fillRect(U(0.5) - sunR, sunY + sunR * 0.1 + i * sunR * 0.16, sunR * 2, Math.max(1, 2 + i * 0.9))
        }
        g.globalAlpha = 1
      } else {
        g.strokeStyle = q.c.muted
        g.beginPath()
        g.arc(U(0.5), sunY, sunR, Math.PI, Math.PI * 2)
        g.stroke()
      }
      g.fillStyle = inkMain
      g.textAlign = 'center'
      g.font = Math.round(S * 0.07) + 'px ' + q.fam
      g.fillText(String(s.caption || 'STAGE'), U(0.5), V(0.14))
    } else if (style === 'ink') {
      const layers = [0.5, 0.62, 0.74]
      for (let l = 0; l < layers.length; l++) {
        const top = V(layers[l])
        g.beginPath()
        g.moveTo(x, y + h)
        g.lineTo(x, top)
        for (let i = 0; i <= 24; i++) {
          const t = i / 24
          g.lineTo(x + t * w, top - Math.sin(t * Math.PI * (1.4 + l * 0.5) + l) * h * 0.09)
        }
        g.lineTo(x + w, y + h)
        g.closePath()
        g.fillStyle = inkMain
        g.globalAlpha = rich ? 0.14 + l * 0.16 : 0.08
        g.fill()
        g.globalAlpha = 0.5
        g.strokeStyle = rich ? inkMain : q.c.muted
        g.lineWidth = 1
        g.stroke()
        g.globalAlpha = 1
      }
      g.fillStyle = accent
      g.globalAlpha = rich ? 0.95 : 0.7
      g.beginPath()
      g.arc(U(0.72), V(0.22), S * 0.07, 0, Math.PI * 2)
      g.fill()
      g.globalAlpha = 0.4
      g.strokeStyle = rich ? inkMain : q.c.muted
      for (let i = 0; i < 6; i++) {
        const yy = V(0.78 + i * 0.03)
        g.beginPath()
        g.moveTo(U(0.1 + (i % 3) * 0.03), yy)
        g.lineTo(U(0.5 + (i % 2) * 0.1), yy)
        g.stroke()
      }
      g.globalAlpha = 1
      g.fillStyle = inkMain
      g.textAlign = 'right'
      g.font = Math.round(S * 0.06) + 'px ' + q.fam
      g.fillText(String(s.caption || '\u5c71\u6c34\u4e4b\u95f4'), U(0.94), V(0.18))
    } else if (style === 'rank') {
      const vals = [0.92, 0.74, 0.61, 0.48, 0.36]
      const names = ['2025', '2024', '2023', '2022', '2021']
      for (let i = 0; i < vals.length; i++) {
        const by = V(0.2 + i * 0.15)
        const bw = (vals[i] + Math.sin(f * 0.05 + i) * 0.02) * w * 0.7
        g.fillStyle = i === 0 ? accent : inkMain
        g.globalAlpha = rich ? (i === 0 ? 1 : 0.5) : 0.25
        g.fillRect(U(0.12), by, bw, h * 0.07)
        g.globalAlpha = 1
        if (!rich) {
          g.strokeStyle = q.c.muted
          g.lineWidth = 1
          g.strokeRect(U(0.12), by, bw, h * 0.07)
        }
        g.fillStyle = inkMain
        g.textAlign = 'left'
        g.fillText(names[i], U(0.02), by + h * 0.035)
        g.fillStyle = accent
        g.fillText(String(Math.round(vals[i] * 100)), U(0.12) + bw + 8, by + h * 0.035)
      }
      g.fillStyle = q.c.muted
      g.textAlign = 'left'
      g.font = Math.round(S * 0.045) + 'px ' + q.fam
      g.fillText(String(s.caption || '\u5185\u5bb9\u70ed\u5ea6\u6307\u6570'), U(0.02), V(0.08))
    } else if (style === 'game') {
      const gy = V(0.76)
      g.fillStyle = accent
      g.globalAlpha = rich ? 0.9 : 0.3
      g.fillRect(x, gy, w, y + h - gy)
      g.globalAlpha = 1
      g.fillStyle = inkMain
      for (let i = 0; i < 5; i++) g.fillRect(U(0.08 + i * 0.09), gy - h * 0.03, w * 0.03, h * 0.03)
      const px = U(0.14) + ((f * 3) % Math.max(1, Math.round(w * 0.6)))
      g.fillRect(px, gy - h * 0.06, w * 0.022, h * 0.06)
      g.fillStyle = accent
      g.fillRect(px + w * 0.006, gy - h * 0.085, w * 0.01, h * 0.025)
      g.font = Math.round(S * 0.05) + 'px ' + q.fam
      g.textAlign = 'left'
      g.fillStyle = rich ? q.c.text : q.c.muted
      g.fillText('SCORE ' + String(1000 + ((f * 37) % 9000)).padStart(6, '0'), U(0.06), V(0.14))
      g.textAlign = 'right'
      g.fillStyle = accent
      g.fillText('STAGE', U(0.94), V(0.14))
    } else if (style === 'type') {
      const lines = ['renderFrame() {', '  cf.gpu = new GPU();', '  t = 3.85s', '  curve = param(t)', '}']
      g.font = Math.max(10, Math.round(S * 0.045)) + 'px ' + q.fam
      g.textAlign = 'left'
      for (let i = 0; i < lines.length; i++) {
        if (i > Math.floor(f / 3)) break
        g.fillStyle = i === 2 ? accent : inkMain
        g.fillText(lines[i], U(0.08), V(0.18 + i * 0.09))
      }
      g.strokeStyle = accent
      g.lineWidth = rich ? 2.4 : 1.2
      g.beginPath()
      for (let i = 0; i <= 120; i++) {
        const t = (i / 120) * Math.PI * 2
        const X = U(0.52) + Math.sin(t * 2 + f * 0.05) * w * 0.2
        const Y = V(0.72) + Math.sin(t * 3) * h * 0.12
        if (i === 0) g.moveTo(X, Y)
        else g.lineTo(X, Y)
      }
      g.stroke()
    } else if (style === 'phone') {
      const ph = h * 0.78
      const pw = ph * 0.49
      const px0 = U(0.5) - pw / 2
      const py0 = V(0.11)
      g.strokeStyle = rich ? inkMain : q.c.muted
      g.lineWidth = rich ? 3 : 1.4
      g.strokeRect(px0, py0, pw, ph)
      g.fillStyle = accent
      g.globalAlpha = rich ? 0.18 : 0.06
      g.fillRect(px0, py0, pw, ph)
      g.globalAlpha = 1
      g.fillStyle = rich ? accent : q.c.muted
      g.fillRect(px0 + pw * 0.08, py0 + ph * 0.06, pw * 0.5, ph * 0.02)
      g.font = Math.round(pw * 0.13) + 'px ' + q.fam
      g.textAlign = 'center'
      g.fillStyle = inkMain
      g.fillText('9:16', px0 + pw / 2, py0 + ph * 0.2)
      g.font = Math.round(pw * 0.11) + 'px ' + q.fam
      g.fillStyle = rich ? accent : q.c.muted
      g.fillText(String(s.caption || '\u77ed\u89c6\u9891'), px0 + pw / 2, py0 + ph * 0.32)
      g.strokeStyle = q.c.muted
      for (let i = 0; i < 5; i++) {
        g.globalAlpha = 0.4
        g.beginPath()
        g.moveTo(px0 + pw * 0.1, py0 + ph * (0.46 + i * 0.07))
        g.lineTo(px0 + pw * (0.9 - (i % 2) * 0.2), py0 + ph * (0.46 + i * 0.07))
        g.stroke()
        g.globalAlpha = 1
      }
    } else {
      const items = [
        [0.34, 0.6, 0.13],
        [0.5, 0.54, 0.1],
        [0.64, 0.6, 0.11],
        [0.44, 0.42, 0.075],
        [0.58, 0.4, 0.06]
      ]
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        const cx = U(it[0]) + Math.sin(f * 0.04 + i) * 6
        const cy = V(it[1])
        const rr = S * it[2]
        if (rich) {
          const grad = g.createRadialGradient(cx - rr * 0.35, cy - rr * 0.4, rr * 0.1, cx, cy, rr)
          grad.addColorStop(0, q.c.surface)
          grad.addColorStop(0.35, accent)
          grad.addColorStop(1, q.c.text)
          g.fillStyle = grad
          g.beginPath()
          g.arc(cx, cy, rr, 0, Math.PI * 2)
          g.fill()
        } else {
          g.strokeStyle = q.c.muted
          g.lineWidth = 1.2
          g.beginPath()
          g.arc(cx, cy, rr, 0, Math.PI * 2)
          g.stroke()
        }
      }
      g.fillStyle = q.c.muted
      g.textAlign = 'center'
      g.font = Math.round(S * 0.04) + 'px ' + q.fam
      g.fillText(String(s.caption || ''), U(0.5), V(0.88))
    }
    g.restore()
  }
}
