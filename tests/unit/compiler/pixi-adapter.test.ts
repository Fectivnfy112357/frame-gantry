import test from 'node:test'
import assert from 'node:assert/strict'
import { installPixiRuntime } from '../../../packages/engine/compiler/src/adapters/pixi-page.ts'
import { pixiConfigFor } from '../../../packages/engine/compiler/src/adapters/pixi.ts'
import { bindRasterPage } from '../../../packages/engine/compiler/src/adapters/raster-page.ts'
import { imageBytes } from '@framegantry/raster'

/**
 * pixi 通道的接缝是「组件拿到的受控入口 + 每帧一次 render」。这里用假的 PIXI 命名空间驱动
 * 真实运行时源码（同一份代码会被 esbuild 打进 vendor/pixi-adapter.min.js），
 * 断言的是运行时行为，不是字符串里有没有某段文字。
 */

const TOKENS: Record<string, string> = {
  'color.surface': '#0b0d10',
  'raster.palette.ink': '#101820',
  'raster.palette.paper': '#38bdf8',
  'raster.dot.size': '6',
  'raster.dot.angle': '15',
  'raster.threshold': '0.5',
  'raster.dither.matrix': '4',
  'raster.pixel.scale': '8',
  'raster.channel.offset': '6',
  'raster.crt.curvature': '1.2',
  'raster.crt.line.width': '1.5',
  'raster.crt.line.contrast': '0.25'
}

function cfg(overrides: Record<string, string> = {}) {
  return pixiConfigFor(
    { tokens: { ...TOKENS, ...overrides } },
    { instancePath: '/seg/atom/halftone', width: 640, height: 360, fps: 24 }
  )
}

function fakeRuntime() {
  const calls = { render: 0, tickerStop: 0, crtDestroy: 0 }

  class Point {
    x: number
    y: number
    constructor(x: number, y: number) {
      this.x = x
      this.y = y
    }
  }
  class Filter {
    vertex: unknown
    fragment: string
    uniforms: Record<string, unknown>
    constructor(vertex: unknown, fragment: string, uniforms?: Record<string, unknown>) {
      this.vertex = vertex
      this.fragment = fragment
      this.uniforms = uniforms ?? {}
    }
  }
  class Container {
    children: unknown[] = []
    filters: unknown[] = []
    x = 0
    y = 0
    addChild(...c: unknown[]) {
      this.children.push(...c)
    }
    removeChild(child: unknown) {
      const index = this.children.indexOf(child)
      if (index >= 0) this.children.splice(index, 1)
    }
  }
  class Graphics {
    beginFill() {}
    drawRect() {}
    endFill() {}
  }
  class Application {
    stage = new Container()
    screen: { width: number; height: number }
    renderer = {
      render: () => {
        calls.render++
      },
      resize() {},
      destroy() {}
    }
    ticker = {
      stop: () => {
        calls.tickerStop++
      }
    }
    opts: Record<string, unknown>
    constructor(opts: Record<string, unknown>) {
      this.opts = opts
      this.screen = { width: opts.width as number, height: opts.height as number }
    }
    destroy() {}
  }
  class DotFilter {
    scale = 0
    angle = 0
    grayscale = true
  }
  class PixelateFilter {
    size: unknown = null
  }
  class RGBSplitFilter {
    red: unknown = null
    green: unknown = null
    blue: unknown = null
  }
  class CRTFilter {
    curvature = 0
    lineWidth = 0
    lineContrast = 0
    noise = 1
    noiseSize = 1
    vignetting = 0
    // 真实 pixi-filters 的 CRT 把 time 放在 uniforms 上（setter 在 apply 时同步）
    uniforms = { time: -1 }
    destroy() {
      calls.crtDestroy++
    }
  }
  const PIXI = { Application, Filter, Point, Graphics, Container }
  const PIXI_FILTERS = { DotFilter, PixelateFilter, RGBSplitFilter, CRTFilter }
  return { PIXI, PIXI_FILTERS, calls, classes: { DotFilter, PixelateFilter, RGBSplitFilter, CRTFilter } }
}

function fakeWindow(rt: ReturnType<typeof fakeRuntime>) {
  const canvases: any[] = []
  const win = {
    PIXI: rt.PIXI,
    PIXI_FILTERS: rt.PIXI_FILTERS as Record<string, new () => unknown>,
    __renderSdk: { renderCounts: {} as Record<string, number> },
    console: { info() {}, warn() {}, error() {} },
    document: {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          style: {} as Record<string, string>,
          attrs: {} as Record<string, string>,
          setAttribute(k: string, v: string) {
            this.attrs[k] = v
          }
        }
        canvases.push(canvas)
        return canvas
      }
    }
  }
  return { win, canvases }
}

// 主题 token → 实例配置（不是写死常量）
test('UT-PIXI-01 pixiConfigFor 从 raster.* token 取网点/阈值/像素/通道/CRT/色板', () => {
  const c = cfg()
  assert.equal(c.background, '#0b0d10')
  assert.equal(c.fps, 24)
  assert.deepEqual(c.raster.dot, { size: 6, angle: 15 })
  assert.equal(c.raster.threshold, 0.5)
  assert.deepEqual(c.raster.dither, { matrix: 4 })
  assert.deepEqual(c.raster.pixel, { scale: 8 })
  assert.deepEqual(c.raster.channel, { offset: 6 })
  assert.deepEqual(c.raster.crt, { curvature: 1.2, lineWidth: 1.5, lineContrast: 0.25 })
  assert.equal(c.tokens['raster.palette.paper'], '#38bdf8')
})

// 缺 token / 不可解析必须显式失败，不得静默用默认值（否则就是写死外观）
test('UT-PIXI-02 pixiConfigFor 缺 token 抛 E_PIXI_TOKEN_MISSING，矩阵只认 4/8', () => {
  const missing = { ...TOKENS }
  delete missing['raster.dot.size']
  assert.throws(
    () => pixiConfigFor({ tokens: missing }, { instancePath: '/a', width: 64, height: 64, fps: 24 }),
    /E_PIXI_TOKEN_MISSING/
  )
  assert.throws(() => cfg({ 'raster.dither.matrix': '6' }), /E_PIXI_TOKEN_MISSING/)
  assert.throws(() => cfg({ 'raster.threshold': 'not-a-number' }), /E_PIXI_TOKEN_MISSING/)
})

// 受控入口——画布、自动推进关闭、色值只认已声明 token
test('UT-PIXI-03 运行时建独立画布并关闭自动推进；色值只接受已声明 token', () => {
  const rt = fakeRuntime()
  const { win, canvases } = fakeWindow(rt)
  const api = installPixiRuntime(win as never).create({ appendChild() {} } as never, cfg())
  const canvas = canvases[0]
  assert.equal(canvas.attrs['data-modality'], 'pixi')
  assert.equal(canvas.attrs['data-instance'], '/seg/atom/halftone')
  assert.equal(canvas.style.pointerEvents, 'none', 'pixi 画布必须让指针事件穿透')
  assert.equal(rt.calls.tickerStop, 1, 'ticker 必须停掉（不依赖经过了多少帧）')
  assert.equal(api.color('raster.palette.paper'), '#38bdf8')
  assert.equal(api.color('color.not-declared'), null)
})

// 四个选中滤镜的参数全部来自 token；未知滤镜名与缺失滤镜类都必须抛错
test('UT-PIXI-04 滤镜参数取自 token，未知名/缺 vendor 不静默', () => {
  const rt = fakeRuntime()
  const { win } = fakeWindow(rt)
  const api = installPixiRuntime(win as never).create({ appendChild() {} } as never, cfg())
  const dot = api.filter('halftone') as InstanceType<typeof rt.classes.DotFilter>
  assert.equal(dot.scale, 6)
  assert.equal(dot.angle, (15 * Math.PI) / 180)
  assert.equal(dot.grayscale, false)
  const px = api.filter('pixelate') as InstanceType<typeof rt.classes.PixelateFilter>
  assert.deepEqual(px.size, new rt.PIXI.Point(8, 8))
  const split = api.filter('rgbSplit') as InstanceType<typeof rt.classes.RGBSplitFilter>
  assert.deepEqual(split.red, new rt.PIXI.Point(-6, 0))
  assert.deepEqual(split.blue, new rt.PIXI.Point(6, 0))
  const crt = api.filter('crt') as InstanceType<typeof rt.classes.CRTFilter>
  assert.equal(crt.curvature, 1.2)
  assert.equal(crt.lineWidth, 1.5)
  assert.equal(crt.lineContrast, 0.25)
  assert.equal(crt.noise, 0, 'noise 默认 0：同一帧两次渲染不能被随机噪声分叉')
  assert.throws(() => api.filter('not-a-filter'), /E_PIXI_FILTER_UNKNOWN/)

  const noFilters = fakeWindow(rt).win as Record<string, unknown>
  delete noFilters.PIXI_FILTERS
  const api2 = installPixiRuntime(noFilters as never).create({ appendChild() {} } as never, cfg())
  assert.throws(() => api2.filter('halftone'), /E_PIXI_FILTER_MISSING/)
})

test('mounted filters reject prototype keys and only their owning mount releases them', () => {
  const rt = fakeRuntime()
  const { win } = fakeWindow(rt)
  const runtime = installPixiRuntime(win as never)
  const first = runtime.create({ appendChild() {} } as never, cfg())
  const second = runtime.create({ appendChild() {} } as never, cfg())
  for (const name of ['constructor', '__proto__', 'toString']) {
    assert.throws(() => first.filter(name), /E_PIXI_FILTER_UNKNOWN/)
  }
  const a = first.filter('crt')
  const b = second.filter('crt')
  assert.strictEqual(first.filter('crt'), a)
  assert.notStrictEqual(a, b)
  first.dispose()
  first.dispose()
  assert.equal(rt.calls.crtDestroy, 1)
  assert.throws(() => first.filter('crt'), /E_GRAPHICS_CONTEXT_LOST/)
  second.render(7)
  assert.equal(b.uniforms.time, 7)
  second.dispose()
  assert.equal(rt.calls.crtDestroy, 2)
})

// 有序抖动把 token 固化成 GLSL 常量（不依赖 pixi 自定义 uniform 那条未验证路径）
test('UT-PIXI-05 dither 着色器内联 token 常量且不注册自定义 uniform', () => {
  const rt = fakeRuntime()
  const { win } = fakeWindow(rt)
  const api = installPixiRuntime(win as never).create({ appendChild() {} } as never, cfg())
  const f = api.filter('dither') as InstanceType<typeof rt.PIXI.Filter>
  assert.deepEqual(f.uniforms, {}, 'dither 不注册自定义 uniform')
  assert.ok(f.fragment.includes('vec2(640.000000, 360.000000)'), f.fragment)
  assert.ok(f.fragment.includes('8.000000'), 'pixel scale must be inlined')
  assert.ok(f.fragment.includes('bayer4(pixel)'), 'matrix 4 → bayer4')
  assert.ok(f.fragment.includes('vec3(0.062745, 0.094118, 0.125490)'), 'ink colour inlined from token')
  assert.ok(f.fragment.includes('vec3(0.219608, 0.741176, 0.972549)'), 'paper colour inlined from token')

  const rt8 = fakeRuntime()
  const { win: win8 } = fakeWindow(rt8)
  const api8 = installPixiRuntime(win8 as never).create(
    { appendChild() {} } as never,
    cfg({ 'raster.dither.matrix': '8' })
  )
  const f8 = api8.filter('dither') as InstanceType<typeof rt8.PIXI.Filter>
  assert.ok(f8.fragment.includes('bayer8(pixel)'), 'matrix 8 → bayer8')
})

// 每帧恰好一次显式 render，计数按实例累加；CRT 相位只由帧号给
test('UT-PIXI-06 render(frameIndex) 每帧一次 renderer.render，CRT time 直接取帧号', () => {
  const rt = fakeRuntime()
  const { win } = fakeWindow(rt)
  const api = installPixiRuntime(win as never).create({ appendChild() {} } as never, cfg())
  const crt = api.filter('crt') as InstanceType<typeof rt.classes.CRTFilter>
  for (const frame of [0, 7, 3]) api.render(frame)
  assert.equal(rt.calls.render, 3, 'one explicit render per frame')
  assert.equal(win.__renderSdk.renderCounts['/seg/atom/halftone'], 3)
  assert.equal(crt.uniforms.time, 3, 'CRT 相位 = 最后一次传入的帧号（不是累加计数）')
})

// 受控纹理源（pixi.texture-source）——引擎持画布/纹理/精灵，组件只 commit 像素；
// 尺寸与缓冲长度不符必须显式失败（静默裁切会把「图错了」变成「图糊了」）。
test('UT pixi.texture：引擎建面并挂精灵，commit 上传整帧，形状不符抛错', async () => {
  const rt = fakeRuntime()
  const puts: Array<{ w: number; h: number; len: number; leading: number[] }> = []
  const released: string[] = []
  const { win, canvases } = fakeWindow(rt)
  ;(win as Record<string, unknown>).ImageData = class {
    data: unknown
    width: number
    height: number
    constructor(data: unknown, width: number, height: number) {
      this.data = data
      this.width = width
      this.height = height
    }
  }
  // 画布补 2d 上下文（真实页面里由浏览器提供；这里只记 putImageData 的次数与尺寸）
  const originalCreate = win.document.createElement
  win.document.createElement = (...a: unknown[]) => {
    const cv = originalCreate(...(a as [])) as any
    cv.getContext = () => ({
      putImageData(img: { width: number; height: number; data: Uint8ClampedArray }) {
        puts.push({ w: img.width, h: img.height, len: img.data.length, leading: [...img.data.slice(0, 4)] })
      }
    })
    return cv
  }
  class Texture {
    static from(src: unknown) {
      return {
        source: src,
        destroy(all: boolean) {
          assert.equal(all, true)
          released.push('texture')
        },
        baseTexture: {
          scaleMode: -1,
          updates: 0,
          update() {
            this.updates++
          }
        }
      }
    }
  }
  class FakeSprite {
    texture: unknown
    position: { x: number; y: number; set(x: number, y: number): void }
    width: number
    height: number
    constructor(texture: unknown) {
      this.texture = texture
      this.position = {
        x: 0,
        y: 0,
        set(x: number, y: number) {
          this.x = x
          this.y = y
        }
      }
      this.width = 0
      this.height = 0
    }
    destroy() {
      released.push('sprite')
    }
  }
  ;(rt.PIXI as Record<string, unknown>).Texture = Texture
  ;(rt.PIXI as Record<string, unknown>).Sprite = FakeSprite
  ;(rt.PIXI as Record<string, unknown>).SCALE_MODES = { NEAREST: 1 }
  const scope = bindRasterPage('first')
  const raster = scope.api
  const api = installPixiRuntime(win as never).create({ appendChild() {} } as never, cfg(), scope)
  const gl = {
    MAX_TEXTURE_SIZE: 0x0d33,
    isContextLost: () => false,
    getParameter: (key: number) => {
      assert.equal(key, 0x0d33)
      return 8
    }
  }
  ;(api.app as { renderer: { gl?: typeof gl } }).renderer.gl = gl
  const surfaceCount = canvases.length
  await assert.rejects(
    api.vectorLayer({ width: 9, height: 4, atoms: [] }),
    /E_VECTOR_SURFACE_SIZE.*\/seg\/atom\/halftone.*9x4/
  )

  assert.throws(() => api.texture({ width: 9, height: 4 }), /E_PIXI_TEXTURE_SIZE.*9x4/)
  assert.throws(() => api.texture({ width: 1, height: 2 ** 32 }), /E_PIXI_TEXTURE_SIZE/)
  assert.equal(canvases.length, surfaceCount, 'impossible uploads must fail before allocating a canvas')
  assert.equal(api.stage.children.length, 0)
  const tex = api.texture({ width: 8, height: 4, x: 12, y: 6 })
  assert.equal(tex.width, 8)
  assert.equal(tex.height, 4)
  // 权限边界：交出去的是「只上传」，不是「能继续手画」的东西。
  // 句柄上只有这四个键——没有 canvas、没有 2D/WebGL 上下文、没有采样模式开关。
  // 形状/长度检查只是失败快，**不是**权限证据。
  assert.deepEqual(Object.keys(tex).sort(), ['commit', 'dispose', 'height', 'width'])
  const sprite = api.stage.children[0]
  assert.ok(sprite, '纹理源必须把精灵挂到舞台')
  assert.deepEqual([sprite.position.x, sprite.position.y], [12, 6], '精灵落在面板原点')
  assert.equal(sprite.texture.baseTexture.scaleMode, 1, '最近邻采样：像素算子不能被插值糊掉')

  const source = raster.create(10, 6, [2, 4, 8, 64])
  raster.setPixel(source, 1, 1, [10, 20, 30, 128])
  raster.setPixel(source, 2, 1, [99, 71, 39, 0])
  assert.throws(() => raster.crop(source, { x: 0.25, y: 1, w: 8, h: 4 }), /E_RASTER_RECT/)
  assert.equal(puts.length, 0, 'an invalid subpixel declaration cannot publish a texture')
  const img = raster.crop(source, { x: 1, y: 1, w: 8, h: 4 })
  assert.deepEqual(raster.pixelAt(img, 1, 0), [99, 71, 39, 0], 'no premultiply during crop')
  tex.commit(img as never)
  assert.equal(puts.length, 1)
  assert.deepEqual(puts[0], { w: 8, h: 4, len: 128, leading: [10, 20, 30, 128] })
  assert.equal(sprite.texture.baseTexture.updates, 1, 'commit 后必须让纹理重新上传')

  // 结构相同但不是引擎签发的对象：直接拒（长度对也不行）——这是权限边界，不是形状检查
  const forged = { width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4) }
  assert.throws(() => tex.commit(forged as never), /E_PIXI_TEXTURE_NOT_ENGINE_IMAGE/)
  // 引擎签发但尺寸不符：形状检查仍然显式失败
  assert.throws(() => tex.commit(raster.create(4, 8) as never), /E_PIXI_TEXTURE_SHAPE/)
  // 拿到图对象也改不到字节：data 是快照，写它不影响上传
  const snap = img.data
  snap[0] = 0
  tex.commit(img as never)
  assert.equal(puts.at(-1)!.w, 8)
  assert.equal(imageBytes(img)[0], 10, '快照写入不能回写引擎缓冲')
  assert.throws(() => api.texture({ width: 0, height: 4 }), /E_PIXI_TEXTURE_SIZE/)

  const secondScope = bindRasterPage('second')
  const second = installPixiRuntime(win as never).create({ appendChild() {} } as never, cfg(), secondScope)
  const active = second.texture({ width: 8, height: 4 })
  assert.throws(() => {
    const invalid = installPixiRuntime(win as never).create({ appendChild() {} } as never, cfg())
    const count = canvases.length
    try {
      invalid.texture({ width: 8, height: 4 })
    } finally {
      assert.equal(canvases.length, count, 'must reject missing producer before allocating a source surface')
      assert.equal(invalid.stage.children.length, 0)
    }
  }, /E_PIXI_TEXTURE_NO_RASTER/)
  tex.dispose()
  tex.dispose()
  assert.deepEqual(released, ['sprite', 'texture'])
  assert.equal(api.stage.children.length, 0)
  assert.equal(sprite.texture.source.width, 0)
  assert.throws(() => tex.commit(img as never), /E_PIXI_TEXTURE_DISPOSED/)
  const stage = api.stage
  const add = stage.addChild.bind(stage)
  stage.addChild = (sprite: unknown) => {
    add(sprite)
    throw new Error('publish failure')
  }
  assert.throws(() => api.texture({ width: 8, height: 4 }), /publish failure/)
  assert.equal(stage.children.length, 0)
  assert.deepEqual(released, ['sprite', 'texture', 'sprite', 'texture'])
  stage.addChild = add
  const hosted = api.texture({ width: 8, height: 4 })
  api.dispose()
  hosted.dispose()
  assert.deepEqual(released, ['sprite', 'texture', 'sprite', 'texture', 'sprite', 'texture'])
  assert.equal(stage.children.length, 0)
  assert.throws(() => hosted.commit(img as never), /E_GRAPHICS_CONTEXT_LOST/)
  const countBeforeForeignUpload = puts.length
  assert.throws(() => active.commit(img as never), /E_PIXI_TEXTURE_SOURCE_OWNER/)
  assert.equal(puts.length, countBeforeForeignUpload)
  const replacement = secondScope.api.create(8, 4)
  active.commit(replacement as never)
  assert.equal(second.stage.children.length, 1)

  // 没有 ImageData 的宿主必须显式失败，不能悄悄不更新纹理（这里给的是合法引擎图）
  delete (win as Record<string, unknown>).ImageData
  assert.throws(
    () => second.texture({ width: 2, height: 2 }).commit(secondScope.api.create(2, 2) as never),
    /E_PIXI_TEXTURE_IMAGEDATA/
  )
  secondScope.dispose()
  assert.throws(() => active.commit(replacement as never), /E_PIXI_TEXTURE_SOURCE_OWNER/)
  second.dispose()
  assert.ok(canvases.length >= 2, '纹理源自建面必须由适配器持有，而不是组件')
})
