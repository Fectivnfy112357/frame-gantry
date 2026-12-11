// Fixture-only thin shell: consumes injected raster API; no drawing or package imports.
type ShellElement = Record<string, unknown>
type RasterMountOptions = { raster: { grid: (spec: Record<string, unknown>) => unknown } }

export default {
  mount(el: ShellElement, opts: RasterMountOptions) {
    const result = opts.raster.grid({})
    el.__p4Raster = result
  },
  drawAt(_ctx: unknown) {}
}
