export default {
  mount(el, ctx) {
    ctx.results.bind('anchor', 'screenProjection', 'screen', true)
    ctx.world.bind('readout')
    el.label = ctx.dom.box({ x: 0, y: 0, w: 10, h: 4, background: 'color.marker' })
    const text = { color: 'color.text', font: 'type.family.body', whiteSpace: 'nowrap' }
    ctx.dom.box({ ...text, x: 12, y: 10, text: ctx.slots.title })
    ctx.dom.box({ x: 0, y: 0, w: 1, h: ctx.rect.h, background: 'color.surface' })
    el.tank = ctx.dom.box({ ...text, x: 12, y: ctx.rect.h - 29 })
    el.value = ctx.dom.box({ ...text, x: 0, y: 0, transform: 'translateX(-50%)' })
  },
  drawAt({ el, results, slots, world }) {
    const { point, clip } = results.read('anchor')
    el.label.set({ visible: clip === 'inside', x: (point?.[0] ?? 0) - 5, y: (point?.[1] ?? 0) + slots.offset })
    const [state] = world.read('readout')
    const { min, max } = state.surfaces[0]
    el.tank.set({ text: 'TANK   ' + Math.round(min[0] * 1000) + ' .. ' + Math.round(max[0] * 1000) + ' mm' })
    el.value.set({
      visible: clip === 'inside',
      x: point?.[0] ?? 0,
      y: (point?.[1] ?? 0) + slots.offset - 20,
      text: Math.round(state.position[0] * 1000) + ' mm'
    })
  }
}
