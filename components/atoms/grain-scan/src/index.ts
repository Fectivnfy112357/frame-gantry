// atom.grain-scan：颗粒与扫描（胶片颗粒 + 扫描线）。
// 本版把「扫描线相位」与「颗粒」都交给 raster 包：颗粒用整数哈希 (x,y,seed,frame)，不用 rng。
// 面板不再自持（旧实现是 PANEL={0,0,256,180}）：rect > slots.panel > 整帧。
// 面板由实例给（rect > slots.panel > 整帧）；像素算子全部来自注入的 raster 表（§4.3 C4）。
function numSlot(slots, name, fallback) {
  const v = slots ? slots[name] : undefined
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}
function rgbaOf(R, hex, token) {
  if (typeof hex !== 'string') throw new Error('E_PIXI_TOKEN_MISSING: ' + token)
  const c = R.parseColor(hex)
  return [c.r, c.g, c.b, 255]
}
function mix(a, b, t) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, 255]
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

const LINES = 18

export default {
  mount(el, opts) {
    const st = setup(el, opts, 'atom.grain-scan')
    st.amount = numSlot(opts.slots, 'amount', 0.35)
    st.seed = opts.instanceSeed | 0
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
  // 扫描线：等距横条，整体按帧下移 1px（相邻帧不同，G18）
  const gap = st.h / LINES
  const shift = frame % 4
  for (let i = 0; i < LINES; i++) {
    const y0 = Math.round(i * gap) + shift
    if (y0 >= st.h) continue
    for (let x = 0; x < st.w; x++) R.setPixel(base, x, y0, mix(st.paper, st.ink, 0.35))
  }
  return R.grain(base, { amount: st.amount, seed: st.seed, frame: frame, rect: { x: 0, y: 0, w: st.w, h: st.h } })
}
