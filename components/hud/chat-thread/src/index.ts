// hud.chat-thread：聊天串。标题栏 + 气泡（我方右、对方左）+ 输入条。
// 第 i 条气泡在 frameIndex >= i * reveal 时出现；输入条光标按帧闪。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

// 画布按矩形裁剪并平移到原点：1080p 下一层全帧画布就是 8.3MB，逐拍叠层会把内存吃光。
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

function wrap(g, text, maxW) {
  const out = []
  let line = ''
  for (const ch of Array.from(text)) {
    const next = line + ch
    if (g.measureText(next).width > maxW && line) {
      out.push(line)
      line = ch
    } else {
      line = next
    }
  }
  if (line) out.push(line)
  return out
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
    const px = Math.max(9, Math.round(w * 0.032))
    const headH = px * 3
    g.strokeStyle = q.c.muted
    g.globalAlpha = 0.5
    g.lineWidth = 1
    g.strokeRect(x + 0.5, y + 0.5, w, h)
    g.globalAlpha = 1
    g.fillStyle = q.c.accent
    g.beginPath()
    g.arc(x + px * 1.2, y + headH * 0.5, px * 0.42, 0, Math.PI * 2)
    g.fill()
    g.font = px + 'px ' + q.fam
    g.textBaseline = 'middle'
    g.textAlign = 'left'
    g.fillStyle = q.c.text
    g.fillText(String(s.title || ''), x + px * 2, y + headH * 0.5)
    g.textAlign = 'right'
    g.fillStyle = q.c.muted
    g.fillText(String(s.status || ''), x + w - px, y + headH * 0.5)
    g.globalAlpha = 0.4
    g.beginPath()
    g.moveTo(x, y + headH)
    g.lineTo(x + w, y + headH)
    g.stroke()
    g.globalAlpha = 1
    const inputH = px * 3.2
    const bodyTop = y + headH + px * 0.6
    const bodyBottom = y + h - inputH
    const msgs = Array.isArray(s.messages) ? s.messages : []
    const reveal = Number(s.reveal ?? 6) > 0 ? Number(s.reveal ?? 6) : 6
    const shown = Math.min(msgs.length, Math.floor((ctx.frameIndex + OFS) / reveal) + 1)
    let cursorY = bodyTop
    const laid = []
    g.font = px + 'px ' + q.fam
    for (let i = 0; i < shown; i++) {
      const raw = String(msgs[i])
      const cut = raw.indexOf('|')
      const who = cut >= 0 ? raw.slice(0, cut) : ''
      const body = cut >= 0 ? raw.slice(cut + 1) : raw
      const mine = who === '\u6211' || who === 'me'
      const lines = wrap(g, body, w * 0.62)
      laid.push({ mine: mine, who: who, lines: lines, y: cursorY })
      cursorY += lines.length * px * 1.35 + px * 1.2
    }
    const scroll = Math.max(0, cursorY - bodyBottom)
    for (const m of laid) {
      const bubbleW = Math.min(
        w * 0.72,
        Math.max(
          px * 4,
          Math.max.apply(
            null,
            m.lines.map((l) => g.measureText(l).width)
          ) +
            px * 2
        )
      )
      const bh = m.lines.length * px * 1.35 + px * 1.1
      const bx = m.mine ? x + w - bubbleW - px * 0.9 : x + px * 0.9
      const by = m.y - scroll
      if (by + bh < bodyTop || by > bodyBottom) continue
      g.fillStyle = m.mine ? q.c.accent : q.c.text
      g.globalAlpha = m.mine ? 0.22 : 0.1
      g.fillRect(bx, by, bubbleW, bh)
      g.globalAlpha = 0.85
      g.fillStyle = q.c.accent
      g.fillRect(m.mine ? bx + bubbleW - 2 : bx, by, 2, bh)
      g.globalAlpha = 1
      g.textAlign = 'left'
      g.textBaseline = 'top'
      if (m.who) {
        g.fillStyle = m.mine ? q.c.accent : q.c.muted
        g.fillText(m.who, bx + px * 0.6, by + px * 0.35)
      }
      g.fillStyle = q.c.text
      for (let li = 0; li < m.lines.length; li++) {
        g.fillText(m.lines[li], bx + px * 0.6, by + px * 0.35 + px * 0.95 + li * px * 1.35)
      }
    }
    const iy = y + h - inputH
    g.globalAlpha = 0.55
    g.strokeStyle = q.c.muted
    g.strokeRect(x + px * 0.8 + 0.5, iy + 0.5, w - px * 1.6, inputH)
    g.globalAlpha = 1
    g.fillStyle = q.c.muted
    g.textAlign = 'left'
    g.textBaseline = 'middle'
    g.fillText(String(s.input || ''), x + px * 1.4, iy + inputH / 2)
    if ((ctx.frameIndex + OFS) % 8 < 5) {
      g.fillStyle = q.c.accent
      g.fillRect(x + px * 1.4 + g.measureText(String(s.input || '')).width + 2, iy + inputH * 0.3, 2, inputH * 0.4)
    }
    g.globalAlpha = 0.9
    g.fillStyle = q.c.accent
    g.fillRect(x + w - px * 2.6, iy + inputH * 0.28, px * 1.6, inputH * 0.44)
    g.globalAlpha = 1
  }
}
