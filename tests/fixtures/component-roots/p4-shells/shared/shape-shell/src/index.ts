// Fixture-only thin shell: consumes mount-time shape solving; no drawing or package imports.
type ShellElement = Record<string, unknown>
type ShapeMountOptions = {
  authoring: { solve: { shape: (spec: Record<string, unknown>) => unknown } }
}

export default {
  mount(el: ShellElement, opts: ShapeMountOptions) {
    const result = opts.authoring.solve.shape({})
    el.__p4Shape = result
  },
  drawAt(_ctx: unknown) {}
}
