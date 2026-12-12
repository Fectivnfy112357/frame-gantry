// EXT-09 的三维附件生产消费夹具（自定义根，不进生产索引）：
// 组件给出**显式世界盒**（体积 / 遮挡 / 线网），经宿主的受控入口 ctx.boxEffects 交给 three 运行时；
// 组件不自己建几何、不自己算视锥、不用泛光冒充体积。颜色走主题 token（G29）。
// 槽位 occluder：none = 只有体积与线网；left = 额外声明一块前置遮挡盒（切断遮挡足迹内的介质尾长）。
let attached = null

export default {
  mount(el, opts) {
    if (!opts || !opts.scene) throw new Error('shot.boxvol requires the three channel')
  },
  drawAt(ctx) {
    if (attached) return
    const be = ctx.boxEffects
    if (!be) throw new Error('shot.boxvol requires ctx.boxEffects (three channel)')
    const theme = ctx.theme || {}
    const accent = theme['color.accent']
    const ink = theme['color.text']
    const muted = theme['color.muted']
    const surface = theme['color.surface']
    if (typeof accent !== 'string' || typeof ink !== 'string')
      throw new Error('E_THEME_TOKEN_MISSING: shot.boxvol needs color.accent and color.text')
    const spec = {
      volume: { min: [-1.2, -0.8, 0.5], max: [1.2, 0.8, 2], color: accent, density: 0.4 },
      wire: { min: [-1.2, -0.8, 0.5], max: [1.2, 0.8, 2], color: ink }
    }
    const mode = (ctx.slots || {}).occluder
    if (mode === 'left' || mode === 'front' || mode === 'behind') {
      // 遮挡盒用 surface 色：与线网墨色（color.text，亮蓝灰）明确分开，正反例才数得清
      if (typeof surface !== 'string') throw new Error('E_THEME_TOKEN_MISSING: shot.boxvol needs color.surface')
      const occluderColor = mode === 'left' ? muted : surface
      // front = 遮挡盒在盒体之前（更靠近相机，z 更大）：按深度遮住线网；
      // behind = 遮挡盒在盒体之后（z 更小）：线网不受影响。
      if (mode === 'left') spec.occluder = { min: [-1.2, -0.8, 1.2], max: [-0.1, 0.8, 1.9], color: occluderColor }
      if (mode === 'front') spec.occluder = { min: [-1.2, -0.8, 2.2], max: [0.2, 0.8, 2.8], color: occluderColor }
      if (mode === 'behind') spec.occluder = { min: [-1.2, -0.8, 0.1], max: [0.2, 0.8, 0.4], color: occluderColor }
    }
    attached = be(spec)
  }
}
