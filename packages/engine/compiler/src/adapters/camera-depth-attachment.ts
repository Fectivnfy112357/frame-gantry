export type CameraDepthAttachment = {
  framebuffer: WebGLFramebuffer | null
  storage: WebGLTexture | WebGLRenderbuffer | null
  bits: number
}

/** Inspect the draw attachment without reading depths or switching render targets. */
export function cameraDepthAttachment(gl: WebGL2RenderingContext, offscreen: boolean): CameraDepthAttachment | null {
  if (
    typeof gl.getParameter !== 'function' ||
    typeof gl.getFramebufferAttachmentParameter !== 'function' ||
    ![
      gl.DRAW_FRAMEBUFFER_BINDING,
      gl.DEPTH_RANGE,
      gl.SAMPLES,
      gl.SAMPLE_BUFFERS,
      gl.DRAW_FRAMEBUFFER,
      gl.DEPTH_ATTACHMENT,
      gl.DEPTH,
      gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE,
      gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME,
      gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE,
      gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE,
      gl.RENDERBUFFER,
      gl.TEXTURE,
      gl.FRAMEBUFFER_DEFAULT,
      gl.UNSIGNED_NORMALIZED
    ].every((value) => Number.isSafeInteger(value) && value > 0)
  )
    return null
  const framebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
  if (Boolean(framebuffer) !== offscreen) return null
  // The ray is the pixel center. It cannot attest subpixel coverage or
  // which colors a multisampled resolve contributes.
  if (gl.getParameter(gl.SAMPLE_BUFFERS) !== 0 || gl.getParameter(gl.SAMPLES) !== 0) return null
  const range = gl.getParameter(gl.DEPTH_RANGE) as Float32Array | null
  if (!range || range[0] !== 0 || range[1] !== 1) return null
  const target = gl.DRAW_FRAMEBUFFER
  const attachment = framebuffer ? gl.DEPTH_ATTACHMENT : gl.DEPTH
  const read = (parameter: number) => gl.getFramebufferAttachmentParameter(target, attachment, parameter)
  const type = read(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)
  let storage: CameraDepthAttachment['storage'] = null
  if (framebuffer) {
    if (type !== gl.RENDERBUFFER && type !== gl.TEXTURE) return null
    storage = read(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) as CameraDepthAttachment['storage']
    if (!storage) return null
  } else if (type !== gl.FRAMEBUFFER_DEFAULT) return null

  // A float attachment's bit width is storage size, not a fixed quantum.
  // Only certify formats whose normalized integer quantization is known.
  if (read(gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE) !== gl.UNSIGNED_NORMALIZED) return null
  const bits = read(gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE)
  if (typeof bits !== 'number' || !Number.isSafeInteger(bits) || bits < 1 || bits > 32) return null
  return { framebuffer, storage, bits }
}

export function sameCameraDepthAttachment(a: CameraDepthAttachment, b: CameraDepthAttachment) {
  return a.framebuffer === b.framebuffer && a.storage === b.storage && a.bits === b.bits
}

type DrawStorage = {
  framebuffer: WebGLFramebuffer | null
  color: WebGLTexture | WebGLRenderbuffer | null
  depth: WebGLTexture | WebGLRenderbuffer | null
}

/** Record actual GL storage, independently of the Three render-target wrapper. */
export function cameraDrawStorage(gl: WebGL2RenderingContext): DrawStorage | undefined {
  if (
    ![
      gl.DRAW_FRAMEBUFFER_BINDING,
      gl.DRAW_FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.DEPTH_ATTACHMENT,
      gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME,
      gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE,
      gl.TEXTURE,
      gl.RENDERBUFFER
    ].every((value) => Number.isSafeInteger(value) && value > 0) ||
    typeof gl.NONE !== 'number' ||
    typeof gl.getParameter !== 'function' ||
    typeof gl.getFramebufferAttachmentParameter !== 'function'
  )
    return undefined
  const framebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null | undefined
  if (framebuffer === undefined) return undefined
  if (framebuffer === null) return { framebuffer, color: null, depth: null }
  function read(attachment: number) {
    const type = gl.getFramebufferAttachmentParameter(
      gl.DRAW_FRAMEBUFFER,
      attachment,
      gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE
    )
    if (type === gl.NONE) return null
    if (type !== gl.TEXTURE && type !== gl.RENDERBUFFER) return undefined
    const storage = gl.getFramebufferAttachmentParameter(
      gl.DRAW_FRAMEBUFFER,
      attachment,
      gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME
    ) as WebGLTexture | WebGLRenderbuffer | null
    return storage ?? undefined
  }
  const color = read(gl.COLOR_ATTACHMENT0)
  const depth = read(gl.DEPTH_ATTACHMENT)
  return color === undefined || depth === undefined ? undefined : { framebuffer, color, depth }
}

export function sameCameraDrawStorage(a: DrawStorage, b: DrawStorage) {
  return a.framebuffer === b.framebuffer && a.color === b.color && a.depth === b.depth
}

/** Foreign views may draw, but only into provably separate color and depth storage. */
export function separateCameraDrawStorage(a: DrawStorage, b: DrawStorage) {
  return (
    a.framebuffer !== b.framebuffer &&
    [a.color, a.depth].every((value) => value === null || (value !== b.color && value !== b.depth))
  )
}

/** Geometry and texture witnesses both address pixels of the complete primary viewport. */
export function cameraUsesFullRaster(
  gl: Pick<WebGL2RenderingContext, 'getParameter' | 'isEnabled' | 'SCISSOR_TEST' | 'VIEWPORT'>,
  width: number,
  height: number
): boolean {
  const viewport = gl.getParameter(gl.VIEWPORT)
  return (
    !gl.isEnabled(gl.SCISSOR_TEST) &&
    viewport?.length === 4 &&
    viewport[0] === 0 &&
    viewport[1] === 0 &&
    viewport[2] === width &&
    viewport[3] === height
  )
}
