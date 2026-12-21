export default {
  mount(el, ctx) {
    ctx.world.motion('needle', { partId: 'tip', keys: ctx.slots.keys })
  },
  drawAt() {}
}
