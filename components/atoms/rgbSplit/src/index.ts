// atom.rgbSplit：通道错位：亮底 + 竖条，偏移量取 raster.channel.offset（可由 slots.offset 覆盖）
// 本版把「红/蓝通道平移」交给 raster 包（原来靠 pixi-filters 的 RGBSplitFilter）。
// 面板不再自持（旧实现是 PANEL={0,180,320,180}）：rect > slots.panel > 整帧。
// 面板由实例给（rect > slots.panel > 整帧）；像素算子全部来自注入的 raster 表（§4.3 C4）。
function tokenNum(px, name) {
  const raw = px.color(name)
  const v = raw === null || raw === undefined ? NaN : Number.parseFloat(raw)
  if (!Number.isFinite(v)) throw new Error('E_PIXI_TOKEN_MISSING: ' + name)
  return v
}
function numSlot(slots, name, fallback) {
  const v = slots ? slots[name] : undefined
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}
function rgbaOf(R, hex, token) {
  if (typeof hex !== 'string') throw new Error('E_PIXI_TOKEN_MISSING: ' + token)
  const c = R.parseColor(hex)
  return [c.r, c.g, c.b, 255]
}
function setup(el, opts, name) {
  const px = opts && opts.pixi
  const R = opts && opts.raster
  if (!px) throw new Error(name + ' requires ctx.pixi (modality pixi)')
  if (!R) throw new Error('E_RASTER_API_MISSING: ' + name + ' needs vendor/raster.min.js (raster channel)')
  // 受控纹理源（能力名 pixi.texture-source）：画布、纹理、精灵与整数倍采样都由引擎持有；
  // 组件只给一整帧 rgba 缓冲并 commit：本文件没有任何自建画布，也不取 2D 上下文。
  if (typeof px.texture !== 'function')
    throw new Error('E_PIXI_TEXTURE_SOURCE_MISSING: ' + name + ' needs ctx.pixi.texture (pixi.texture-source)')
  const panel = R.panel(opts.rect, opts.slots, opts.composition)
  const w = Math.max(1, Math.round(panel.w))
  const h = Math.max(1, Math.round(panel.h))
  const tex = px.texture({ width: w, height: h, x: panel.x, y: panel.y })
  return {
    px: px,
    R: R,
    panel: panel,
    tex: tex,
    w: w,
    h: h,
    inkHex: px.color('raster.palette.ink'),
    paperHex: px.color('raster.palette.paper')
  }
}
function commit(st, image) {
  st.tex.commit(image)
}

const STRIPES = 4

export default {
  mount(el, opts) {
    const st = setup(el, opts, 'atom.rgbSplit')
    st.offset = Math.round(numSlot(opts.slots, 'offset', tokenNum(st.px, 'raster.channel.offset')))
    st.ink = rgbaOf(st.R, st.inkHex, 'raster.palette.ink')
    st.paper = rgbaOf(st.R, st.paperHex, 'raster.palette.paper')
    el.__rasterAtom = st
    commit(st, paint(st, 0))
  },
  drawAt(ctx) {
    const st = ctx.el && ctx.el.__rasterAtom
    if (!st) return
    commit(st, paint(st, ctx.frameIndex))
  }
}

function paint(st, frame) {
  const R = st.R
  const base = R.create(st.w, st.h, st.paper)
  // 竖条：等宽 ink 条，位置按帧平移 1px（相邻帧不同，G18）
  const stripeW = Math.max(1, Math.round(st.w / (STRIPES * 4))) * 2
  for (let s = 0; s < STRIPES; s++) {
    const x0 = Math.round((s * st.w) / STRIPES) + (frame % 4)
    for (let x = x0; x < Math.min(st.w, x0 + stripeW); x++) {
      for (let y = 0; y < st.h; y++) R.setPixel(base, x, y, st.ink)
    }
  }
  return R.channelOffset(base, {
    red: [-st.offset, 0],
    green: [0, 0],
    blue: [st.offset, 0],
    rect: { x: 0, y: 0, w: st.w, h: st.h }
  })
}
