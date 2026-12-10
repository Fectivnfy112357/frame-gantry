import type { PixiInstanceConfig } from './pixi.ts'

/**
 * 页面侧 pixi 运行时（设计 §8.2 / §8.5）。
 *
 * 这个文件被 esbuild 打成 vendor/pixi-adapter.min.js 注入宿主页面，**不 import pixi**：
 * PIXI 由 vendor/pixi.min.js 提供为全局对象，选中的滤镜由 vendor/pixi-filters.min.js 提供为 PIXI_FILTERS。
 * 组件只能通过 ctx.pixi 拿到「应用 / 舞台 / 受控滤镜 / 色值」四样东西，不能自建画布、不能自己 new 应用。
 *
 * 确定性：关闭自动推进（app.ticker.stop + autoStart:false），每帧由宿主显式调用一次 render(frameIndex)，
 * 所有随帧变化的参数只来自 frameIndex；因此「独立 seek 同一帧」与「顺序渲染该帧」得到同一画面。
 */

interface PixiLike {
  Application: new (o: Record<string, unknown>) => {
    stage: unknown
    renderer: { render(target: unknown): void; resize(w: number, h: number): void; destroy(): void }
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
}

export interface PixiHostWindow {
  PIXI: PixiLike
  PIXI_FILTERS?: Record<string, new () => any>
  document: { createElement(tag: string): any }
  console: { info(m: string): void; warn(m: string): void; error(...a: unknown[]): void }
  __renderSdk?: { renderCounts?: Record<string, number> }
}

export interface PixiAdapterApi {
  app: unknown
  stage: any
  PIXI: unknown
  /** 受控滤镜：参数来自 raster.* token；未知名字抛错（不静默返回 null 渲染成无滤镜） */
  filter(name: string): any
  /** 受控色值：只接受已声明的 token；未知 token 返回 null（不回落默认色） */
  color(token: string): string | null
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
 * 统一渲染段的采样格（§9-7）：pixi 保持 1。
 * 这里的 `antialias:false` 是渲染器参数，不是引擎段；开它属于改渲染器口径，不在本 phase 范围。
 */
export const PIXI_SUPERSAMPLE_N = 1

export function installPixiRuntime(win: PixiHostWindow): {
  create(el: any, cfg: PixiInstanceConfig): PixiAdapterApi
} {
  const PIXI = win.PIXI
  const sdk = (win.__renderSdk = win.__renderSdk ?? {})
  sdk.renderCounts = sdk.renderCounts ?? {}

  function create(el: any, cfg: PixiInstanceConfig): PixiAdapterApi {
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
      // 设计 §8.2「宿主」一行：独立画布叠放，指针事件穿透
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

    const F = win.PIXI_FILTERS
    function needFilterClass(name: string): new () => any {
      const C = F ? F[name] : undefined
      if (typeof C !== 'function')
        throw new Error('E_PIXI_FILTER_MISSING: ' + name + ' (vendor/pixi-filters.min.js must load before mount)')
      return C
    }

    const ink = hexToRgb(cfg.tokens['raster.palette.ink'] ?? '#000000')
    const paper = hexToRgb(cfg.tokens['raster.palette.paper'] ?? '#ffffff')

    const filters: Record<string, any> = {}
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

    const api: PixiAdapterApi = {
      app,
      stage: app.stage,
      PIXI,
      filter(name: string) {
        if (typeof name !== 'string' || name.length === 0) throw new Error('E_PIXI_FILTER_UNKNOWN: <empty>')
        if (!filters[name]) filters[name] = buildFilter(name)
        return filters[name]
      },
      color(token: string) {
        if (typeof token !== 'string' || token.length === 0) return null
        return cfg.tokens[token] ?? null
      },
      render(frameIndex?: number) {
        const f = filters['crt']
        // CRT 的扫描相位只由帧号给：不累加、不读墙钟
        if (f && typeof frameIndex === 'number') f.uniforms.time = frameIndex
        app.renderer.render(app.stage)
        sdk.renderCounts![cfg.instancePath] = (sdk.renderCounts![cfg.instancePath] ?? 0) + 1
      },
      dispose() {
        try {
          // app.destroy 会连带销毁 renderer；先前先调 renderer.destroy() 是重复销毁
          app.destroy(false)
        } catch {
          /* 释放失败不影响裁决；泄漏检测仍是架构 12.2 的盲区 */
        }
      }
    }
    return api
  }

  return { create }
}
