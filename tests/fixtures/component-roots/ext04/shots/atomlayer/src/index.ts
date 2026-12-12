// EXT-08 的矢量原子跨模态消费夹具（自定义根，不进生产索引）：
// 组件只写**声明**（点列 / 弧参数 / token 化的颜色），引擎建受控原子（同一套 VectorAtom 定义），
// 经受控栅格表面光栅化成可信纹理，再进 three 合成——组件不 import 任何 packages/*、
// 不自己算弧、不自己拼 d 串、不暴露画布。
// 五类原子一次全出：实心路径 / 带洞路径（evenodd）/ 矩形裁剪 / 圆环弧 / 宽虚线，
// 外加两类渐变（线性 / 径向）。裁剪另配一份同形状的未裁剪参照，用来证明裁剪真的生效。
const SQUARE_RING_OUTER = [[120, 15], [195, 15], [195, 85], [120, 85]]
const SQUARE_RING_INNER = [[140, 35], [175, 35], [175, 65], [140, 65]]
const CLIP_PANEL = [[215, 15], [305, 15], [305, 85], [215, 85]]
const CLIP_WINDOW = [225, 25, 60, 50]

function circle(center, radius, steps) {
  return Array.from({ length: steps }, (_, i) => {
    const a = (2 * Math.PI * i) / steps
    return [center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a)]
  })
}

export default {
  async mount(el, opts) {
    const vectorLayer = opts && opts.vectorLayer
    if (typeof vectorLayer !== 'function')
      throw new Error('shot.atomlayer requires ctx.vectorLayer (controlled vector surface)')
    await vectorLayer({
      width: 320,
      height: 180,
      scale: 0.02,
      position: [1.2, -0.74, 0],
      atoms: [
        // ① 实心路径
        {
          kind: 'path',
          contours: [[[20, 20], [100, 20], [60, 80]]],
          closed: true,
          fill: { kind: 'solid', token: 'color.accent' }
        },
        // ② 带洞路径（同一原子的两条闭合轮廓 → evenodd 挖洞）
        {
          kind: 'path',
          contours: [SQUARE_RING_OUTER, SQUARE_RING_INNER],
          closed: true,
          fill: { kind: 'solid', token: 'color.danger' }
        },
        // ③ 矩形裁剪（合成层口径：只作用于目标层）
        {
          kind: 'path',
          contours: [CLIP_PANEL],
          closed: true,
          fill: { kind: 'solid', token: 'color.success' }
        },
        // ③ 的未裁剪参照：同一形状，不裁剪
        {
          kind: 'path',
          contours: [CLIP_PANEL],
          closed: true,
          fill: { kind: 'solid', token: 'color.text' }
        },
        // ④ 圆环弧
        {
          kind: 'arc',
          center: [60, 135],
          radius: 32,
          inner: 20,
          start: 200,
          sweep: 110,
          fill: { kind: 'solid', token: 'color.warning' }
        },
        // ⑤ 宽虚线
        {
          kind: 'path',
          contours: [[[120, 100], [230, 100]]],
          closed: false,
          stroke: { token: 'color.muted', width: 7, dash: [16, 12], cap: 'butt' }
        },
        // ⑥ 线性渐变
        {
          kind: 'path',
          contours: [[[245, 105], [310, 105], [310, 170], [245, 170]]],
          closed: true,
          fill: {
            kind: 'linear',
            from: [245, 105],
            to: [310, 170],
            stops: [
              { at: 0, token: 'color.accent' },
              { at: 1, token: 'color.success' }
            ]
          }
        },
        // ⑦ 径向渐变
        {
          kind: 'path',
          contours: [circle([115, 140], 26, 20)],
          closed: true,
          fill: {
            kind: 'radial',
            center: [115, 140],
            radius: 26,
            stops: [
              { at: 0, token: 'color.warning' },
              { at: 1, token: 'color.danger' }
            ]
          }
        }
      ]
    })
  }
}
