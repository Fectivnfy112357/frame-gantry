// 游戏组件②：粒子场 + 确定性模拟（ctx.primitives）。
// 粒子位置 = 初速*帧号 + 重力项，彗星在挂载期准备有限的模拟快照 —— 不保留绘制次序游标（DET-008）。
//
// 像素面走引擎的受控纹理源（能力名 pixi.texture-source）：画布/纹理/精灵都由适配器持有，
// 组件只把一帧 rgba 缓冲交给 ctx.pixi.texture().commit()。本文件不建任何画布、
// 不取 2D 上下文、不写宿主元素——「像素算子组件」与 6 枚栅格原子走同一条受控入口。
// 面板来自 ctx.raster.panel（rect > slots.panel > 整帧），与其它栅格件同一口径。
// 声明输入 label：用 dom.tree 的文字叶画在左上（DOM 层在 pixi 层之上，label 不被粒子盖住）。
function colorOf(R, hex, token) {
  if (typeof hex !== 'string' || hex.length === 0) throw new Error('E_PIXI_TOKEN_MISSING: ' + token)
  const c = R.parseColor(hex)
  return [c.r, c.g, c.b, 255]
}
function mix(a, b, t) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, 255]
}
// 半径 <= 3 的实心圆：直接写像素，不引入第二套绘制实现
function disc(img, R, cx, cy, r, rgba) {
  const x0 = Math.max(0, Math.floor(cx - r))
  const x1 = Math.min(img.width - 1, Math.ceil(cx + r))
  const y0 = Math.max(0, Math.floor(cy - r))
  const y1 = Math.min(img.height - 1, Math.ceil(cy + r))
  const rr = r * r
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      if (dx * dx + dy * dy <= rr) R.setPixel(img, x, y, rgba)
    }
  }
}

// This recurrence moves strictly right and never upwards. Once its rounded
// origin reaches either far edge, later frames cannot contribute a pixel.
function prepareComet(width, height, frames) {
  let state = { x: width / 2, y: height / 2, vx: 3, vy: 0 }
  const snapshots = []
  for (let frame = 0; frame < frames && Math.round(state.x) < width && Math.round(state.y) < height; frame++) {
    snapshots.push(Object.freeze(state))
    state = { x: state.x + state.vx, y: state.y + state.vy, vx: state.vx, vy: state.vy + 0.2 }
  }
  return Object.freeze(snapshots)
}

export default {
  mount(el, opts) {
    const px = opts && opts.pixi
    const R = opts && opts.raster
    const dom = opts && opts.dom
    if (!px) throw new Error('shot.particle-storm requires ctx.pixi (modality mixed)')
    if (!R) throw new Error('E_RASTER_API_MISSING: shot.particle-storm needs vendor/raster.min.js')
    if (!dom) throw new Error('shot.particle-storm requires the dom channel')
    if (typeof px.texture !== 'function')
      throw new Error('E_PIXI_TEXTURE_SOURCE_MISSING: shot.particle-storm needs ctx.pixi.texture')
    const panel = R.panel(opts.rect, opts.composition)
    const w = Math.max(1, Math.round(panel.w))
    const h = Math.max(1, Math.round(panel.h))
    const slots = (opts && opts.slots) || {}
    const label =
      typeof slots.label === 'string' && slots.label.length > 0 ? slots.label.slice(0, 24) : 'particle storm'
    const st = {
      R: R,
      w: w,
      h: h,
      tex: px.texture({ width: w, height: h, x: panel.x, y: panel.y }),
      // 色值只从受控入口取（px.color 是适配器的 token 表）；mount 期拿不到 ctx.theme，
      // 也不在这里读宿主或写默认色——缺 token 直接抛错。
      surface: colorOf(R, px.color('color.surface'), 'color.surface'),
      accent: colorOf(R, px.color('color.accent'), 'color.accent'),
      text: colorOf(R, px.color('color.text'), 'color.text'),
      field: {
        count: 48,
        originX: w / 2,
        originY: h / 2,
        velocityX: 0,
        velocityY: -3,
        gravity: 0.25,
        lifeFrames: 48,
        jitter: 6,
        seed: opts.instanceSeed
      },
      cometFrames: prepareComet(w, h, opts.clock.validFrames)
    }
    dom.tree({
      children: [
        {
          id: 'label',
          style: { x: 16, y: 14, color: 'color.text', font: 'type.family.body' },
          text: label
        }
      ]
    })
    el.__storm = st
    st.tex.commit(paint(st, opts.primitives, opts.clock))
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__storm
    if (!st) return
    st.tex.commit(paint(st, ctx.primitives, ctx.clock))
  }
}

function paint(st, p, clock) {
  const R = st.R
  const img = R.create(st.w, st.h, st.surface)
  const frame = clock.localFrame
  // No live particles means neither allocating a sample table nor leaving an
  // expired mark in the raster. The background and comet still own this image.
  if (frame < st.field.lifeFrames) {
    const parts = p.particlesAtPhase(
      st.field,
      { fps: clock.fps, frames: clock.validFrames, holdSeconds: 0 },
      frame,
      p.PARTICLE_BUDGET
    )
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i]
      if (!(s.life > 0)) continue
      const life = s.life < 0.05 ? 0.05 : s.life > 1 ? 1 : s.life
      // 透明度在调色板内合成：往底色混，不引入 alpha 通道之外的第二套颜色
      disc(img, R, s.x, s.y, 1 + s.life * 2, mix(st.surface, st.accent, life))
    }
  }
  const comet = st.cometFrames[Math.max(0, Math.floor(frame))]
  if (comet) {
    const cx = Math.round(comet.x)
    const cy = Math.round(comet.y)
    for (let y = cy; y < cy + 6; y++) {
      for (let x = cx; x < cx + 6; x++) {
        if (x >= 0 && x < st.w && y >= 0 && y < st.h) R.setPixel(img, x, y, st.text)
      }
    }
  }
  return img
}
