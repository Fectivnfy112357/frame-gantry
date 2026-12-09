// atom.grain-scan：颗粒与扫描（胶片颗粒 + 扫描线）——批三「颗粒与扫描」那一档的落点。
// 设计 §8.2：组件不自建画布、不 new 应用；只从 ctx.pixi 拿舞台、受控滤镜与色值。
// 扫描线整体按帧平移，颗粒点是 (序号, 帧号) 的纯函数：乱序 seek 与顺序渲染同帧同画面（DET-008）。
const PANEL = { x: 0, y: 0, w: 256, h: 180 }
const LINES = 18
const DOTS = 96

export default {
  mount(el, opts) {
    const px = opts && opts.pixi
    if (!px) throw new Error('atom.grain-scan requires ctx.pixi (modality pixi)')
    const PIXI = px.PIXI
    const ink = px.color('raster.palette.ink')
    const paper = px.color('raster.palette.paper')

    const layer = new PIXI.Container()
    layer.x = PANEL.x
    layer.y = PANEL.y

    const base = new PIXI.Graphics()
    base.beginFill(paper)
    base.drawRect(0, 0, PANEL.w, PANEL.h)
    base.endFill()

    // 扫描线：一组等距横条，整体平移的偏移量由 drawAt 给出
    const scan = new PIXI.Graphics()
    scan.beginFill(ink, 0.35)
    for (let i = 0; i < LINES; i++) scan.drawRect(0, i * (PANEL.h / LINES), PANEL.w, 1.5)
    scan.endFill()

    const grain = new PIXI.Graphics()

    layer.addChild(base, scan, grain)
    px.stage.addChild(layer)
    el.__grainScan = { scan, grain, ink }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__grainScan
    if (!st) return
    const f = ctx.frameIndex
    // 扫描线按帧整体下移 1px：相邻帧像素必然不同（G18），幅度远低于切点阈值（G19）
    st.scan.y = f % 4
    // 颗粒：位置是「序号 × 帧号」的纯函数，没有随机数也没有跨帧状态
    const g = st.grain
    g.clear()
    g.beginFill(st.ink, 0.28)
    for (let i = 0; i < DOTS; i++) {
      const x = ((i * 73 + f * 37) % 251) / 251
      const y = ((i * 151 + f * 89) % 179) / 179
      g.drawRect(x * PANEL.w, y * PANEL.h, 1.5, 1.5)
    }
    g.endFill()
  }
}
