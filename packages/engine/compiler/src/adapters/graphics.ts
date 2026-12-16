export function reportGraphics(
  gl: WebGLRenderingContext | WebGL2RenderingContext | undefined,
  instance: string,
  log: Pick<Console, 'info'>
) {
  if (!gl) return
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  log?.info(
    '__renderSdk:graphics ' +
      JSON.stringify({
        instance,
        renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '',
        vendor: info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : '',
        version: gl.getParameter(gl.VERSION)
      })
  )
}

export function cleanup(log: { error(...a: unknown[]): void }, instance: string, callbacks: Iterable<() => void>) {
  for (const callback of callbacks) {
    try {
      callback()
    } catch (error) {
      log?.error('__renderSdk:dispose-error ' + JSON.stringify({ instance, message: String(error) }))
    }
  }
}

export function assertGraphicsContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | undefined,
  disposed: boolean,
  instance: string
) {
  if (disposed || gl?.isContextLost()) {
    const code = 'E_GRAPHICS_CONTEXT_LOST'
    throw Object.assign(new Error(code + ': ' + instance), { code })
  }
}
