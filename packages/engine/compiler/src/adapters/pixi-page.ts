import { assertGraphicsContext, reportGraphics, cleanup } from './graphics.ts'
import { PIXI_CORE_VERSION, PIXI_FILTERS, type PixiInstanceConfig } from './pixi.ts'
import type { bindRasterPage } from './raster-page.ts'
import type { SpatialLayerEffect } from './layer-effects.ts'
import { pixiLayerEffects } from './pixi-layer-effects.ts'

type RasterScope = ReturnType<typeof bindRasterPage>

/**
 * 页面侧 pixi 运行时。
 *
 * 这个文件被 esbuild 打成 vendor/pixi-adapter.min.js 注入宿主页面，**不 import pixi**：
 * PIXI 由 vendor/pixi.min.js 提供为全局对象，选中的滤镜由 vendor/pixi-filters.min.js 提供为 PIXI_FILTERS。
 * 组件只能通过 ctx.pixi 拿到「应用 / 舞台 / 受控滤镜 / 色值」四样东西，不能自建画布、不能自己 new 应用。
 *
 * 确定性：关闭自动推进（app.ticker.stop + autoStart:false），每帧由宿主显式调用一次 render(frameIndex)，
 * 所有随帧变化的参数只来自 frameIndex；因此「独立 seek 同一帧」与「顺序渲染该帧」得到同一画面。
 */

interface PixiLike {
  VERSION?: string
  Application: new (o: Record<string, unknown>) => {
    stage: any
    renderer: {
      gl?: WebGLRenderingContext
      render(target: unknown): void
      resize(w: number, h: number): void
      destroy(): void
    }
    ticker: { stop(): void }
    screen: { width: number; height: number }
    destroy(removeView?: boolean): void
  }
  Filter: new (
    vertex: unknown,
    fragment: string,
    uniforms?: Record<string, { value: unknown }>
  ) => {
    uniforms: Record<string, { value: unknown }>
  }
  Point: new (x: number, y: number) => unknown
  Graphics: new () => any
  Container: new () => any
  Texture: {
    from(source: unknown): { baseTexture: { scaleMode: number; update(): void }; destroy?(all?: boolean): void }
  }
  Sprite: new (texture: any) => {
    position: { set(x: number, y: number): void }
    width: number
    height: number
    destroy?(o?: unknown): void
  }
  SCALE_MODES: { NEAREST: number }
}

export interface PixiHostWindow {
  PIXI: PixiLike
  PIXI_FILTERS?: Record<string, new () => any>
  document: { createElement(tag: string): any }
  console: { info(m: string): void; warn(m: string): void; error(...a: unknown[]): void }
  __renderSdk?: { renderCounts?: Record<string, number> }
  /** 页面全局的 ImageData：只有受控纹理源用它上传像素，组件不碰 */
  ImageData?: new (data: Uint8ClampedArray, width: number, height: number) => ImageData
}

/** 组件可写的像素面：与 @framegantry/raster 的 RasterImage 同形（rgba，长度 = w*h*4）。 */
export interface PixiTextureFrame {
  data: Uint8ClampedArray | ArrayLike<number>
  width: number
  height: number
}

/**
 * 受控纹理源（能力名 **pixi.texture-source**，补的第二个原子）。
 *
 * 组件只能拿到这块像素缓冲与一个 commit()：画布、纹理、精灵、采样模式、舞台挂载都由引擎持有。
 * 这样「像素算子组件」不必再 createElement('canvas') + getContext('2d') + new PIXI.Sprite，
 * 也不会拿到可以继续手画的 2D 上下文——受控入口给的是数据，不是画布。
 *
 * 尺寸与缓冲长度不符一律显式失败（不静默裁切/补零）：静默近似会把「图错了」变成「图糊了」。
 */
type PixiTextureSpec = {
  width: number
  height: number
  x?: number
  y?: number
  effects?: readonly SpatialLayerEffect[]
}

export interface PixiTextureSource {
  readonly width: number
  readonly height: number
  /** 把一整帧 rgba 上传为纹理；尺寸或缓冲长度不符抛 E_PIXI_TEXTURE_SHAPE */
  commit(frame: PixiTextureFrame, options?: { emissive: PixiTextureFrame }): void
  dispose(): void
}

import type { VectorLayerSpec } from './vector-layer.ts'
import { prepareVector, type VectorClock, pixiVectorLayer } from './vector-surface.ts'
export interface PixiAdapterApi {
  vectorLayer(spec: VectorLayerSpec, clock?: VectorClock): Promise<{ dispose(): void }>
  app: unknown
  stage: any
  PIXI: unknown
  /** 受控滤镜：参数来自 raster.* token；未知名字抛错（不静默返回 null 渲染成无滤镜） */
  filter(name: string): any
  /** 受控色值：只接受已声明的 token；未知 token 返回 null（不回落默认色） */
  color(token: string): string | null
  /** 受控纹理源（pixi.texture-source）：引擎持画布/纹理/精灵，组件只写像素缓冲 */
  texture(spec: PixiTextureSpec): PixiTextureSource
  /** 每帧一次显式渲染：帧号只影响随帧参数（CRT time），不影响「调用了几次」 */
  render(frameIndex?: number): void
  dispose(): void
}

const f6 = (n: number): string => n.toFixed(6)

/**
 * 有序抖动（Bayer 4x4 / 8x8）。用递推算术而不是查表：
 * B_{2n}(a) = B_n(a/2) / 4 + B_2(a)，B_2 有闭式 fract(a.x/2 + a.y*a.y*0.75)。
 * 只用 vTextureCoord 派生的像素坐标与 token 参数，没有随机数与时间依赖。
 *
 * 参数以字面量内联进着色器，而不是走自定义 uniform：实测 pixi 7.4 在
 * 「自建 Filter + 自定义 vec3/float uniform」下这些 uniform 不生效（画面全黑），
 * 而 pixi-filters 自带的滤镜（Dot/Pixelate/RGBSplit/CRT）正常——把参数在编译期
 * 固化成 GLSL 常量后只剩 uSampler（pixi 内建、实测有效），既不依赖那条未验证的路径，
 * 也保持了「同一份主题 + 同一帧号 → 同一画面」的确定性。
 */
function ditherFragment(
  cfg: PixiInstanceConfig,
  ink: [number, number, number],
  paper: [number, number, number]
): string {
  return [
    'precision highp float;',
    'varying vec2 vTextureCoord;',
    'uniform sampler2D uSampler;',
    'float bayer2(vec2 a) {',
    '  a = floor(a);',
    '  return fract(a.x / 2.0 + a.y * a.y * 0.75);',
    '}',
    'float bayer4(vec2 a) {',
    '  return bayer2(0.5 * a) * 0.25 + bayer2(a);',
    '}',
    'float bayer8(vec2 a) {',
    '  return bayer4(0.5 * a) * 0.25 + bayer2(a);',
    '}',
    'void main(void) {',
    '  vec4 src = texture2D(uSampler, vTextureCoord);',
    '  vec2 pixel = floor(vTextureCoord * vec2(' +
      f6(cfg.width) +
      ', ' +
      f6(cfg.height) +
      ') / ' +
      f6(Math.max(cfg.raster.pixel.scale, 1)) +
      ');',
    '  float t = ' + (cfg.raster.dither.matrix > 6 ? 'bayer8(pixel)' : 'bayer4(pixel)') + ';',
    '  float l = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));',
    '  float on = step(clamp(' + f6(cfg.raster.threshold * 0.5) + ' + t * 0.5, 0.0, 1.0), l);',
    '  vec3 ink = vec3(' + ink.map(f6).join(', ') + ');',
    '  vec3 paper = vec3(' + paper.map(f6).join(', ') + ');',
    '  vec3 outCol = mix(ink, paper, on);',
    '  gl_FragColor = vec4(mix(src.rgb, outCol, src.a), src.a);',
    '}'
  ].join('\n')
}

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.trim().match(/^#([0-9a-fA-F]{6})$/)
  if (!m) return [0, 0, 0]
  const n = m[1] as string
  return [
    Number.parseInt(n.slice(0, 2), 16) / 255,
    Number.parseInt(n.slice(2, 4), 16) / 255,
    Number.parseInt(n.slice(4, 6), 16) / 255
  ]
}

const DEG_TO_RAD = Math.PI / 180

/**
 * 统一渲染段的采样格：pixi 保持 1。
 * 这里的 `antialias:false` 是渲染器参数，不是引擎段；开它属于改渲染器口径，不在本 phase 范围。
 */
export const PIXI_SUPERSAMPLE_N = 1

export function installPixiRuntime(
  win: PixiHostWindow,
  verifyVendor = false
): {
  create(el: any, cfg: PixiInstanceConfig, rasterScope?: RasterScope): PixiAdapterApi
} {
  const PIXI = win.PIXI
  if (verifyVendor) {
    if (PIXI?.VERSION !== PIXI_CORE_VERSION)
      throw Error('E_PIXI_VERSION: expected ' + PIXI_CORE_VERSION + ', loaded ' + PIXI?.VERSION)
    for (const name of Object.keys(PIXI_FILTERS)) {
      const Filter = win.PIXI_FILTERS?.[name]
      if (
        typeof PIXI.Filter !== 'function' ||
        typeof Filter !== 'function' ||
        !(Filter.prototype instanceof PIXI.Filter)
      )
        throw Error('E_PIXI_FILTER_VERSION: ' + name + ' must use the loaded Pixi core')
    }
  }
  const sdk = (win.__renderSdk = win.__renderSdk ?? {})
  sdk.renderCounts = sdk.renderCounts ?? {}

  function create(el: any, cfg: PixiInstanceConfig, rasterScope?: RasterScope): PixiAdapterApi {
    if (!PIXI || typeof PIXI.Application !== 'function')
      throw new Error('E_PIXI_MISSING: window.PIXI is absent (vendor/pixi.min.js must load before the adapter)')

    const canvas = win.document.createElement('canvas')
    canvas.width = cfg.width
    canvas.height = cfg.height
    if (typeof canvas.setAttribute === 'function') {
      canvas.setAttribute('data-instance', cfg.instancePath)
      canvas.setAttribute('data-modality', 'pixi')
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      canvas.style.display = 'block'
      // 「宿主」一行：独立画布叠放，指针事件穿透
      canvas.style.pointerEvents = 'none'
    }
    el.appendChild(canvas)

    const app = new PIXI.Application({
      view: canvas,
      width: cfg.width,
      height: cfg.height,
      backgroundAlpha: 0,
      antialias: false,
      autoDensity: false,
      resolution: 1,
      autoStart: false
    })
    // 关自动推进：没有 ticker 就没有「经过了多少帧」的隐式状态
    app.ticker.stop()
    reportGraphics(app.renderer.gl, cfg.instancePath, win.console)
    let disposed = false
    const mountedLayers = new Set<() => void>()
    const layerRenders = new Set<() => void>()
    const assertMounted = () =>
      assertGraphicsContext(disposed ? undefined : app.renderer.gl, disposed, cfg.instancePath)
    function ownLayer(releases: Iterable<() => void>) {
      const dispose = () => {
        if (!mountedLayers.delete(dispose)) return
        cleanup(win.console, cfg.instancePath, releases)
      }
      mountedLayers.add(dispose)
      return dispose
    }

    const F = win.PIXI_FILTERS
    function needFilterClass(name: string): new () => any {
      const C = F ? F[name] : undefined
      if (typeof C !== 'function')
        throw new Error('E_PIXI_FILTER_MISSING: ' + name + ' (vendor/pixi-filters.min.js must load before mount)')
      return C
    }

    const ink = hexToRgb(cfg.tokens['raster.palette.ink'] ?? '#000000')
    const paper = hexToRgb(cfg.tokens['raster.palette.paper'] ?? '#ffffff')

    const filters = new Map<string, any>()
    function buildFilter(name: string): any {
      if (name === 'halftone') {
        const f = new (needFilterClass('DotFilter'))()
        f.scale = cfg.raster.dot.size
        f.angle = cfg.raster.dot.angle * DEG_TO_RAD
        // 半调是二值网点：不让 pixi-filters 的默认灰度通道改色相
        f.grayscale = false
        return f
      }
      if (name === 'pixelate') {
        const f = new (needFilterClass('PixelateFilter'))()
        f.size = new PIXI.Point(cfg.raster.pixel.scale, cfg.raster.pixel.scale)
        return f
      }
      if (name === 'rgbSplit') {
        const f = new (needFilterClass('RGBSplitFilter'))()
        const o = cfg.raster.channel.offset
        f.red = new PIXI.Point(-o, 0)
        f.green = new PIXI.Point(0, 0)
        f.blue = new PIXI.Point(o, 0)
        return f
      }
      if (name === 'crt') {
        const f = new (needFilterClass('CRTFilter'))()
        f.curvature = cfg.raster.crt.curvature
        f.lineWidth = cfg.raster.crt.lineWidth
        f.lineContrast = cfg.raster.crt.lineContrast
        // 噪声与时间都由帧号驱动：默认 noise=0 让「同一帧两次渲染」不受随机种子影响
        f.noise = 0
        f.noiseSize = 1
        f.vignetting = cfg.raster.crt.lineContrast
        f.time = 0
        return f
      }
      if (name === 'dither') return new PIXI.Filter(undefined, ditherFragment(cfg, ink, paper), {})
      throw new Error('E_PIXI_FILTER_UNKNOWN: ' + String(name))
    }

    /**
     * 受控纹理源：引擎建 canvas → texture → sprite，组件只写像素。
     * NEAREST 不是审美选择：插值会把像素算子刚画出来的格糊成渐变，等于把被检的行为抹掉。
     */
    function texture(spec: PixiTextureSpec): PixiTextureSource {
      assertMounted()
      const rw = Number(spec && spec.width)
      const rh = Number(spec && spec.height)
      if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw < 1 || rh < 1)
        throw new Error(
          'E_PIXI_TEXTURE_SIZE: width/height must be finite and >= 1, got ' + String(rw) + 'x' + String(rh)
        )
      const w = Math.round(rw)
      const h = Math.round(rh)
      // Reject before creating a backing canvas: its size attributes coerce to
      // unsigned integers, while Pixi cannot upload past the current GL limit.
      const gl = app.renderer.gl
      const limit = gl?.getParameter(gl.MAX_TEXTURE_SIZE)
      if (
        !Number.isSafeInteger(w * h * 4) ||
        w > 0xffffffff ||
        h > 0xffffffff ||
        (typeof limit === 'number' && (w > limit || h > limit))
      )
        throw new Error('E_PIXI_TEXTURE_SIZE: ' + cfg.instancePath + ' cannot allocate ' + w + 'x' + h)
      if (!PIXI.Texture || typeof PIXI.Texture.from !== 'function' || typeof PIXI.Sprite !== 'function')
        throw new Error('E_PIXI_TEXTURE_MISSING: window.PIXI has no Texture/Sprite (vendor/pixi.min.js too old)')
      const ID = win.ImageData
      const RASTER = rasterScope?.api
      if (!RASTER || !rasterScope)
        throw new Error('E_PIXI_TEXTURE_NO_RASTER: the raster page API must be installed before pixi.texture-source')
      const surface = win.document.createElement('canvas')
      const effects = spec?.effects === undefined ? undefined : structuredClone(spec.effects)
      const glow =
        Array.isArray(effects) && effects.some((effect) => effect?.kind === 'glow' && Math.fround(effect.gain) > 0)
      const wantsEffects = effects !== undefined && (!Array.isArray(effects) || effects.length > 0)
      const [x, y] = [Number(spec.x) || 0, Number(spec.y) || 0]
      if (wantsEffects && ![x, y].every(Number.isFinite))
        throw Object.assign(new Error(cfg.instancePath + '/Pixi texture: missing finite native placement'), {
          code: 'E_DOMAIN_LAYER_EFFECT'
        })
      let controlledEffects: ReturnType<typeof pixiLayerEffects> | undefined
      let emissiveSurface: HTMLCanvasElement | undefined
      let emissive2d: CanvasRenderingContext2D | undefined
      let emissiveTexture: ReturnType<PixiLike['Texture']['from']> | undefined
      let committedEmissive = false
      let texture: ReturnType<PixiLike['Texture']['from']> | undefined
      let sprite: InstanceType<PixiLike['Sprite']> | undefined
      const dispose = ownLayer([
        () => {
          if (controlledEffects) layerRenders.delete(controlledEffects.draw)
        },
        () => controlledEffects?.dispose(),
        () => emissiveTexture?.destroy?.(true),
        () => {
          if (emissiveSurface) emissiveSurface.width = emissiveSurface.height = 0
        },
        () => {
          if (sprite) app.stage.removeChild?.(sprite)
        },
        () => sprite?.destroy?.(),
        () => texture?.destroy?.(true),
        () => {
          surface.width = surface.height = 0
        }
      ])
      let g2d: CanvasRenderingContext2D
      try {
        surface.width = w
        surface.height = h
        const ctx = typeof surface.getContext === 'function' ? surface.getContext('2d') : null
        if (!ctx) throw new Error('E_PIXI_TEXTURE_CANVAS: 2d context unavailable for a controlled texture source')
        g2d = ctx
        texture = PIXI.Texture.from(surface)
        texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST
        sprite = new PIXI.Sprite(texture)
        sprite.position.set(x, y)
        sprite.width = w
        sprite.height = h
        if (wantsEffects) {
          controlledEffects = pixiLayerEffects(
            PIXI,
            app.renderer,
            sprite,
            app.stage,
            texture,
            cfg.instancePath,
            w,
            h,
            [x, y],
            Number(limit),
            effects!,
            glow ? () => (committedEmissive ? emissiveTexture : undefined) : undefined
          )
          if (controlledEffects) layerRenders.add(controlledEffects.draw)
        }
        if (glow) {
          const canvas = win.document.createElement('canvas') as HTMLCanvasElement
          emissiveSurface = canvas
          canvas.width = w
          canvas.height = h
          emissive2d = canvas.getContext('2d') ?? undefined
          if (!emissive2d) throw new Error('E_PIXI_TEXTURE_CANVAS: emissive upload has no 2d context')
          emissiveTexture = PIXI.Texture.from(canvas)
          emissiveTexture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST
        }
        app.stage.addChild(sprite)
      } catch (error) {
        dispose()
        throw error
      }
      function ownedPixels(frame: PixiTextureFrame) {
        if (!RASTER || !rasterScope) throw new Error('E_PIXI_TEXTURE_NO_RASTER: missing owner raster scope')

        // 权限边界：只认**引擎签发的图**（raster 包用 Symbol.for 打的牌子 + 私有 WeakMap 缓冲）。
        // 结构相同、字节长度也对的伪造对象在这里被拒——长度检查只是失败快，不是权限证据。
        if (!RASTER.isImage(frame))
          throw new Error(
            'E_PIXI_TEXTURE_NOT_ENGINE_IMAGE: commit() only accepts images issued by ctx.raster (a plain ' +
              '{data,width,height} object is not an engine image)'
          )
        if (!rasterScope.owns(frame))
          throw new Error(
            'E_PIXI_TEXTURE_SOURCE_OWNER: ' +
              cfg.instancePath +
              ' cannot upload an image from another or disposed mount'
          )
        const fw = Number(frame.width)
        const fh = Number(frame.height)
        if (fw !== w || fh !== h)
          throw new Error('E_PIXI_TEXTURE_SHAPE: expected ' + w + 'x' + h + ', got ' + String(fw) + 'x' + String(fh))
        if (typeof ID !== 'function') throw new Error('E_PIXI_TEXTURE_IMAGEDATA: ImageData is unavailable in this page')
        // bytes() 返回拷贝：作者即使手里有图对象，也改不到这里的字节
        const u8 = RASTER.bytes(frame as never)
        if (!u8 || u8.length !== w * h * 4)
          throw new Error('E_PIXI_TEXTURE_SHAPE: engine image buffer must be ' + w * h * 4 + ' bytes (rgba)')
        return new ID(u8, w, h)
      }
      return {
        width: w,
        height: h,
        commit(frame, options) {
          assertMounted()
          if (!mountedLayers.has(dispose)) throw new Error('E_PIXI_TEXTURE_DISPOSED: ' + cfg.instancePath)
          const pixels = ownedPixels(frame)
          if (glow) {
            if (!options?.emissive)
              throw Object.assign(new Error(cfg.instancePath + '/Pixi texture: explicit emissive upload is required'), {
                code: 'E_DOMAIN_LAYER_EFFECT'
              })
            const light = ownedPixels(options.emissive)
            emissive2d!.putImageData(light, 0, 0)
            emissiveTexture!.baseTexture.update()
            committedEmissive = true
          } else if (options?.emissive !== undefined) {
            throw Object.assign(new Error(cfg.instancePath + '/Pixi texture: emissive upload has no glow consumer'), {
              code: 'E_DOMAIN_LAYER_EFFECT'
            })
          }
          g2d.putImageData(pixels, 0, 0)
          texture!.baseTexture.update()
          controlledEffects?.changed()
        },
        dispose
      }
    }

    const updates = new Set<(frame: number) => void>()
    const api: PixiAdapterApi = {
      app,
      stage: app.stage,
      PIXI,
      texture,
      async vectorLayer(spec, clock) {
        assertMounted()
        const [x, y] = spec.position ?? [0, 0, 0]
        const scale = spec.scale ?? 1
        const gl = app.renderer.gl
        const maxSize = gl?.getParameter(gl.MAX_TEXTURE_SIZE)
        const layer = await pixiVectorLayer(
          PIXI,
          prepareVector(spec, (token) => api.color(token), clock),
          { owner: cfg.instancePath, maxSize: typeof maxSize === 'number' ? maxSize : undefined, assertMounted }
        )
        const dispose = ownLayer([
          () => {
            if (layer.update) updates.delete(layer.update)
          },
          () => {
            if (layer.object.parent === app.stage) app.stage.removeChild(layer.object)
          },
          layer.dispose
        ])
        try {
          // Image decoding is asynchronous; a retired mount cannot adopt its pending output.
          assertMounted()
          layer.object.position.set(x, y)
          layer.object.scale.set(scale)
          app.stage.addChild(layer.object)
          if (layer.update) updates.add(layer.update)
        } catch (error) {
          dispose()
          throw error
        }
        return { dispose }
      },
      filter(name: string) {
        if (typeof name !== 'string' || name.length === 0) throw new Error('E_PIXI_FILTER_UNKNOWN: <empty>')
        assertMounted()
        if (filters.has(name)) return filters.get(name)
        const filter = buildFilter(name)
        filters.set(name, filter)
        ownLayer([() => filters.delete(name), () => filter.destroy?.()])
        return filter
      },
      color(token: string) {
        if (typeof token !== 'string' || token.length === 0) return null
        return cfg.tokens[token] ?? null
      },
      render(frameIndex?: number) {
        assertGraphicsContext(app.renderer.gl, disposed, cfg.instancePath)
        for (const update of updates) update(frameIndex ?? 0)
        for (const paint of layerRenders) paint()
        const f = filters.get('crt')
        // CRT 的扫描相位只由帧号给：不累加、不读墙钟
        if (f && typeof frameIndex === 'number') f.uniforms.time = frameIndex
        app.renderer.render(app.stage)
        assertGraphicsContext(app.renderer.gl, disposed, cfg.instancePath)
        sdk.renderCounts![cfg.instancePath] = (sdk.renderCounts![cfg.instancePath] ?? 0) + 1
      },
      dispose() {
        if (disposed) return
        disposed = true
        for (const dispose of mountedLayers) dispose()
        cleanup(win.console, cfg.instancePath, [() => app.destroy(false)])
      }
    }
    return api
  }

  return { create }
}
