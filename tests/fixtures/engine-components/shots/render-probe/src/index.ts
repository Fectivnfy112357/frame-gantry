export default {
  mount(el: any, ctx: any) {
    const mesh = new ctx.three.Mesh(new ctx.three.BoxGeometry(1.5, 1.5, 1.5), ctx.material('color.text'))
    ctx.scene.add(mesh)
    ctx.light('ambient')
    ctx.light('key').position.set(2, 3, 4)
    el.mesh = mesh
  },
  drawAt({ el, clock }: any) {
    el.mesh.rotation.y = clock.localFrame / clock.fps
  }
}
