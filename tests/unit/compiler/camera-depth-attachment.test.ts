import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cameraDepthAttachment,
  sameCameraDepthAttachment,
  cameraDrawStorage,
  cameraUsesFullRaster,
  sameCameraDrawStorage,
  separateCameraDrawStorage
} from '../../../packages/engine/compiler/src/adapters/camera-depth-attachment.ts'

test('camera proof reads the expected draw framebuffer depth attachment and rejects missing or replaced storage', () => {
  const framebuffer = {}
  const initial = {}
  const gl = {
    DRAW_FRAMEBUFFER_BINDING: 1,
    DEPTH_RANGE: 2,
    DRAW_FRAMEBUFFER: 3,
    DEPTH_ATTACHMENT: 4,
    DEPTH: 5,
    FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE: 6,
    FRAMEBUFFER_ATTACHMENT_OBJECT_NAME: 7,
    FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE: 8,
    TEXTURE: 9,
    RENDERBUFFER: 10,
    FRAMEBUFFER_DEFAULT: 11,
    FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE: 12,
    UNSIGNED_NORMALIZED: 13,
    FLOAT: 14,
    SAMPLE_BUFFERS: 15,
    SAMPLES: 16,
    bound: framebuffer as object | null,
    range: [0, 1],
    storage: initial as object | null,
    bitCount: 24,
    componentType: 13 as number | null,
    sampleBuffers: 0 as number | null,
    samples: 0 as number | null,
    getParameter(p: number) {
      if (p === this.SAMPLE_BUFFERS) return this.sampleBuffers
      if (p === this.SAMPLES) return this.samples
      return p === this.DRAW_FRAMEBUFFER_BINDING ? this.bound : this.range
    },
    getFramebufferAttachmentParameter(target: number, attachment: number, param: number) {
      assert.equal(target, this.DRAW_FRAMEBUFFER)
      assert.equal(attachment, this.bound ? this.DEPTH_ATTACHMENT : this.DEPTH)
      if (param === this.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)
        return !this.bound ? this.FRAMEBUFFER_DEFAULT : this.storage ? this.RENDERBUFFER : 0
      if (param === this.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) return this.storage
      if (param === this.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE) return this.componentType
      assert.equal(param, this.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE)
      return this.bitCount
    }
  }
  const read = (offscreen: boolean) => cameraDepthAttachment(gl as unknown as WebGL2RenderingContext, offscreen)
  const original = read(true)!
  assert.deepEqual(original, { framebuffer, storage: initial, bits: 24 })
  assert.equal(read(false), null, 'offscreen draw cannot be certified as the default pass')
  gl.storage = {}
  assert.equal(sameCameraDepthAttachment(original, read(true)!), false)
  gl.storage = null
  assert.equal(read(true), null)
  gl.bound = null
  assert.equal(read(true), null, 'default framebuffer is not a substitute for an offscreen draw')
  assert.deepEqual(read(false), { framebuffer: null, storage: null, bits: 24 })
  gl.range = [0.1, 1]
  assert.equal(read(false), null)
  gl.range = [0, 1]
  gl.bitCount = 32
  gl.componentType = gl.FLOAT
  assert.equal(read(false), null, 'float storage is not normalized fixed precision')
  gl.bound = framebuffer
  gl.storage = initial
  assert.equal(read(true), null)
  gl.componentType = null
  assert.equal(read(true), null)
  gl.componentType = gl.UNSIGNED_NORMALIZED
  assert.ok(read(true))
  assert.equal(
    cameraDepthAttachment(
      { ...gl, getFramebufferAttachmentParameter: undefined } as unknown as WebGL2RenderingContext,
      true
    ),
    null
  )
  assert.equal(
    cameraDepthAttachment(
      { ...gl, FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE: undefined } as unknown as WebGL2RenderingContext,
      true
    ),
    null
  )
  gl.samples = 4
  gl.sampleBuffers = 1
  assert.equal(read(true), null, 'the offscreen main pass has unresolved sample coverage')
  gl.bound = null
  assert.equal(read(false), null, 'the default main pass can be multisampled too')
  gl.sampleBuffers = 0
  assert.equal(read(false), null, 'inconsistent sample metadata is not proof')
  gl.samples = null
  assert.equal(read(false), null)
  gl.samples = 0
  assert.ok(read(false))
  gl.bitCount = 0
  assert.equal(read(false), null)
})

test('main draw proof rejects a foreign draw on the same framebuffer or aliasing either attachment', () => {
  const framebuffer = {},
    color = {},
    depth = {}
  const gl = {
    DRAW_FRAMEBUFFER_BINDING: 1,
    DRAW_FRAMEBUFFER: 2,
    COLOR_ATTACHMENT0: 3,
    DEPTH_ATTACHMENT: 4,
    FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE: 5,
    FRAMEBUFFER_ATTACHMENT_OBJECT_NAME: 6,
    TEXTURE: 7,
    RENDERBUFFER: 8,
    NONE: 0,
    bound: framebuffer as object | null,
    color: color as object | null,
    depth: depth as object | null,
    getParameter() {
      return this.bound
    },
    getFramebufferAttachmentParameter(_target: number, attachment: number, parameter: number) {
      const obj = attachment === this.COLOR_ATTACHMENT0 ? this.color : this.depth
      return parameter === this.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE ? (obj ? this.TEXTURE : this.NONE) : obj
    }
  }
  const read = () => cameraDrawStorage(gl as unknown as WebGL2RenderingContext)!
  const main = read()
  assert.ok(sameCameraDrawStorage(main, read()))
  assert.equal(separateCameraDrawStorage(main, read()), false)
  gl.bound = {}
  assert.equal(separateCameraDrawStorage(main, read()), false, 'separate handle is not disjoint storage')
  gl.depth = {}
  assert.equal(separateCameraDrawStorage(main, read()), false, 'aliased color still invalidates the proof')
  gl.color = {}
  assert.equal(separateCameraDrawStorage(main, read()), true)
  gl.depth = depth
  assert.equal(separateCameraDrawStorage(main, read()), false, 'aliased depth alone is enough')
  gl.bound = null
  assert.equal(separateCameraDrawStorage(main, read()), true)
  assert.equal(separateCameraDrawStorage(read(), read()), false, 'default framebuffer is a single writer target')
  gl.bound = framebuffer
  gl.color = color
  gl.depth = {}
  assert.equal(sameCameraDrawStorage(main, read()), false, 'replacing depth midway is not the same witness')
})

test('primary viewport witnesses refuse real scissor, offsets and rescaled raster geometry', () => {
  let viewport: Int32Array | null = new Int32Array([0, 0, 1280, 720])
  let scissor = false
  const gl = {
    VIEWPORT: 2978 as const,
    SCISSOR_TEST: 3089 as const,
    getParameter: () => viewport,
    isEnabled: () => scissor
  }
  assert.equal(cameraUsesFullRaster(gl, 1280, 720), true)
  scissor = true
  assert.equal(cameraUsesFullRaster(gl, 1280, 720), false)
  scissor = false
  for (const changed of [
    [1, 0, 1280, 720],
    [0, 0, 640, 360],
    [0, 0, 1280, 721]
  ]) {
    viewport = new Int32Array(changed)
    assert.equal(cameraUsesFullRaster(gl, 1280, 720), false)
  }
  viewport = null
  assert.equal(cameraUsesFullRaster(gl, 1280, 720), false)
})
