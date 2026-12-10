// atom.dither：有序抖动：亮底 + 横条，阈值与矩阵取 raster.threshold / raster.dither.matrix
// 本版把「抖动本身」交给 raster 包：先在格图上做音调，再由 Bayer 矩阵贴回调色板（§4.3 C4）。
// 面板不再自持（旧实现是 PANEL={448,0,192,180}）：rect > slots.panel > 整帧。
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

const BANDS = 5

export default {
  mount(el, opts) {
    const st = setup(el, opts, 'atom.dither')
    st.matrix = pickMatrix(tokenNum(st.px, 'raster.dither.matrix'))
    st.strength = clamp01(numSlot(opts.slots, 'strength', tokenNum(st.px, 'raster.threshold')))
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

function pickMatrix(n) {
  const m = Math.round(n)
  if (m === 2 || m === 4 || m === 8) return m
  throw new Error('E_RASTER_DITHER: raster.dither.matrix must be 2|4|8, got ' + String(n))
}
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function paint(st, frame) {
  const R = st.R
  const cols = Math.max(1, Math.ceil(st.w / 4))
  const rows = Math.max(1, Math.ceil(st.h / 4))
  const tone = R.create(cols, rows)
  for (let j = 0; j < rows; j++) {
    // 横条：每 BANDS 行一个亮暗循环；相位按帧推移，所以相邻帧的抖动图案不同
    // 每帧下移 1 行（不是每 2 帧跳一次）：跳变会让 G19 把动效读成切点
    const band = (j + frame) % (BANDS * 2) < BANDS ? 1 : 0
    for (let i = 0; i < cols; i++) {
      const stripe = (i + frame) % Math.max(2, Math.round(cols / 4)) === 0 ? 0.85 : 0.15
      const t = band === 1 ? 0.15 + stripe : 0.55 + stripe * 0.4
      const c = mix(st.paper, st.ink, t)
      R.setPixel(tone, i, j, [c[0], c[1], c[2], 255])
    }
  }
  const dithered = R.dither(tone, [st.inkHex, st.paperHex], { matrix: st.matrix, strength: st.strength })
  return R.crop(R.upscale(dithered, 4), { x: 0, y: 0, w: st.w, h: st.h })
}
