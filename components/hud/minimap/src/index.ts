// hud.minimap：小地图（赛道线 + 本车点 + 对手点）——批五「小地图」那一档。
// 本车沿赛道走一圈：位置由路径弧长遍历给出（dom.samplePath 纯数学采样，不读 DOM 布局、不暴露元素），进度只取帧号；
// 对手点落后固定相位，同样是帧号的纯函数。
const CYCLE = 60
const TRACK =
  'M24 108 L 84 108 C 110 108, 116 66, 96 52 L 52 40 C 28 34, 26 66, 44 74 L 148 96 C 176 104, 186 62, 158 48'

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('hud.minimap requires the dom channel')
    const s = (opts && opts.slots) || {}
    const label = String(s.label || 'track')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'map',
          tag: 'svg',
          attrs: { width: 200, height: 130 },
          style: { x: 14, y: 40 },
          children: [
            {
              id: 'track',
              tag: 'path',
              attrs: { d: TRACK },
              style: { fill: 'none', stroke: 'color.muted', opacity: 0.45 }
            },
            {
              id: 'drawn',
              tag: 'path',
              attrs: { d: TRACK, strokeDasharray: '600 600' },
              style: { fill: 'none', stroke: 'color.accent' }
            },
            { id: 'me', tag: 'circle', attrs: { cx: 24, cy: 108, r: 4 }, style: { fill: 'color.text' } },
            { id: 'rival', tag: 'circle', attrs: { cx: 24, cy: 108, r: 3 }, style: { fill: 'color.accent' } }
          ]
        },
        { id: 't', text: label, style: { x: 16, y: 16, color: 'color.text', font: 'type.family.body' } }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    // 线宽是外观：从主题 token 读，不在源码里写数值（G29 LINT-THEME-003/005）
    const width = ctx.theme && ctx.theme['line.width.wide']
    const track = dom.get('track')
    if (track && width) track.set({ strokeWidth: width })
    const drawn0 = dom.get('drawn')
    if (drawn0 && width) drawn0.set({ strokeWidth: width })
    // 路径几何用引擎的纯采样（不读 DOM 布局）：弧长只由 d 决定，乱序 seek 同值
    const curve = dom.samplePath(TRACK, 16)
    const len = curve.length
    const progress = (f % CYCLE) / CYCLE
    const drawn = dom.get('drawn')
    if (drawn)
      drawn.set({ strokeDasharray: String(len) + ' ' + String(len), strokeDashoffset: String(len * (1 - progress)) })
    const me = dom.get('me')
    const p = curve.at(len * progress)
    if (me) me.set({ cx: p.x, cy: p.y })
    const rival = dom.get('rival')
    const q = curve.at(len * Math.max(0, progress - 0.08))
    if (rival) rival.set({ cx: q.x, cy: q.y })
  }
}
