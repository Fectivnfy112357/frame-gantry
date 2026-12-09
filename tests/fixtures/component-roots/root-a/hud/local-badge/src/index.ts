// 项目级自定义组件的样例（夹具）：只走宿主注入的 ctx，不 import 任何 @framegantry 包。
// 它同时是「ctx.prim 在自定义组件里可用」的接缝：变换由 draw.transform 给出，色值全来自 token。
// 注意 mount 期只有 el / slots / prim，token 落值入口 ctx.style/fill/stroke/text 在 drawAt 的 ctx 上。
// 面板占画面一半以上：黑场判据按整帧平均亮度算，太小的色块会让「画面其实有内容」被判成黑场
const PANEL = { x: 80, y: 45, w: 480, h: 270 }

export default {
  mount(el) {
    const box = document.createElement('div')
    box.style.position = 'absolute'
    box.style.left = PANEL.x + 'px'
    box.style.top = PANEL.y + 'px'
    box.style.width = PANEL.w + 'px'
    box.style.height = PANEL.h + 'px'
    box.style.borderStyle = 'solid'
    el.appendChild(box)
    el.__badge = box
  },
  drawAt(ctx) {
    const box = ctx.el && ctx.el.__badge
    if (!box) return
    box.textContent = String((ctx.slots && ctx.slots.label) || 'LOCAL')
    box.style.color = ctx.style('color.text')
    box.style.borderColor = ctx.style('color.text')
    // 面板底色用强调色（色板里有明确定义的亮色）：效果区判据要「区域内存在非黑像素」
    box.style.backgroundColor = ctx.style('color.accent')
    const t = ctx.prim.draw.transform({ x: ctx.frameIndex % 4, y: 0 })
    box.style.transform = t.css
  }
}
