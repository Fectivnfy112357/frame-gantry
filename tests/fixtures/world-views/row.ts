export default {
  mount(el, ctx) {
    ctx.world.motion('path', {
      partId: 'head',
      keys: ctx.slots.keys,
      spray: { windowSeconds: 1 / 16, ratePerSecond: 1, lifeSeconds: 1 / 8, acceleration: [0, -9.81, 0] }
    })
    ctx.world.bind('read')
    el.subject = ctx.dom.box({ x: 0, y: ctx.slots.row, w: 4, h: 5, background: 'color.text' })
    el.seed = ctx.dom.box({ x: 0, y: ctx.slots.row + 10, w: 3, h: 4, background: 'color.text' })
  },
  drawAt({ world, el, random }) {
    const [value] = world.read('read')
    el.subject.set({ x: Math.round(64 + value.position[0] * 24) })
    el.seed.set({ x: Math.floor(random() * 120) })
  }
}
