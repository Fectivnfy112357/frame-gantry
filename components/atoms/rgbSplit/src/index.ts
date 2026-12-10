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
  const panel = R.panel(opts.rect, opts.slots, opts.composition)
  const w = Math.max(1, Math.round(panel.w))
  const h = Math.max(1, Math.round(panel.h))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g2d = canvas.getContext('2d')
  if (!g2d) throw new Error('E_RASTER_CANVAS: 2d context unavailable for ' + name)
  const PIXI = px.PIXI
  const texture = PIXI.Texture.from(canvas)
  // 整数倍像素呈现：插值会把「块」糊成渐变，等于把像素化的判据自己抹掉
  texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST
  const sprite = new PIXI.Sprite(texture)
  sprite.position.set(panel.x, panel.y)
  sprite.width = w
  sprite.height = h
  px.stage.addChild(sprite)
  return {
    px: px,
    R: R,
    panel: panel,
    canvas: canvas,
    g2d: g2d,
    texture: texture,
    sprite: sprite,
    w: w,
    h: h,
    inkHex: px.color('raster.palette.ink'),
    paperHex: px.color('raster.palette.paper')
  }
}
function commit(st, image) {
  st.g2d.putImageData(new ImageData(image.data, image.width, image.height), 0, 0)
  st.texture.baseTexture.update()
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
