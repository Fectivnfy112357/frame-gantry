// layout.device-shell（候选面）：设备外壳（机身 + 屏幕内容区 + 状态灯）。
// 机位/倾角/扫描线全部是帧号纯函数，内容全部由 DOM 原子声明；不写宿主元素。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.device-shell requires the dom channel')
    const label = String((opts && opts.slots && opts.slots.label) || 'device')
    dom.box({ id: 'bg', inset: true, background: 'color.surface' })
    dom.box({ id: 'stage', x: 96, y: 8, w: 128, h: 224, perspective: 520 })
    dom.box({ id: 'shell', parent: 'stage', inset: true, background: 'color.muted', opacity: 0.85 })
    dom.box({ id: 'screen', parent: 'shell', x: 5, y: 16, w: 118, h: 196, background: 'color.surface' })
    dom.box({ id: 'notch', parent: 'screen', x: 44, y: 5, w: 30, h: 5, background: 'color.muted' })
    dom.box({ id: 'lamp', parent: 'screen', x: 78, y: 3, w: 5, h: 5, background: 'color.accent' })
    dom.text({
      id: 'label',
      parent: 'screen',
      x: 8,
      y: 22,
      text: label,
      color: 'color.text',
      font: 'type.family.body'
    })
    dom.box({ id: 'scan', parent: 'screen', x: 0, y: 18, w: 118, h: 2, background: 'color.accent', opacity: 0.45 })
    dom.box({ id: 'home', parent: 'shell', x: 44, y: 214, w: 40, h: 4, background: 'color.surface' })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const shell = dom.get('shell')
    if (shell) shell.set({ transform: 'rotateY(' + (-7 + (f % 14)) + 'deg)' })
    const scan = dom.get('scan')
    if (scan) scan.set({ y: 18 + (f % 40) * 4 })
    const lamp = dom.get('lamp')
    if (lamp) lamp.set({ opacity: f % 2 === 0 ? 1 : 0.25 })
  }
}
