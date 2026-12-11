// Fixture-only thin shell: consumes pure camera query; result remains instance-local.
type ShellElement = Record<string, unknown>
type CameraDrawContext = {
  el: ShellElement
  authoring: { query: { camera: (query: Record<string, unknown>) => unknown } }
}

export default {
  mount(el: ShellElement, _opts: Record<string, unknown>) { el.__p4Camera = null },
  drawAt(ctx: CameraDrawContext) {
    ctx.el.__p4Camera = ctx.authoring.query.camera({})
  }
}
