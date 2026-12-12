// EXT-04 的受控调色夹具组件：整帧铺一层主题色块，作用层调色在画面上可测。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error("shot.lutscene requires the dom channel")
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        { id: 'panel', style: { inset: true, background: 'color.accent' } }
      ]
    })
  }
}
