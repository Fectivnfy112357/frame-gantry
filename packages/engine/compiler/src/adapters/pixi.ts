import type { ResolvedTheme } from '@framegantry/schema'

/**
 * pixi 通道的实例配置（「上下文」一行：ctx.pixi 暴露应用、舞台、受控滤镜入口）。
 * 全部外观参数来自主题 token；缺 token 时显式失败——静默退回默认值等于把配色与网点写死在代码里。
 *
 * 版本口径：pixi.js 7（WebGL-only，Application 构造同步）而不是 8（WebGPU 优先、init 异步）。
 * 保持 WebGL、不给每帧契约加一层 Promise 边界，是既有确定性口径的直接要求。
 */
export interface PixiInstanceConfig {
  instancePath: string
  width: number
  height: number
  /** 帧率唯一来源是计划；受控滤镜的逐帧相位由帧号 / fps 算出，组件不猜 */
  fps: number
  /** 画布清晰色（来自 color.surface）；画布本身透明，页面底色由宿主 CSS 提供 */
  background: string
  /** 解析后的主题 token 值表：组件通过 ctx.pixi.color(token) 取值，不写色值字面量 */
  tokens: Record<string, string>
  raster: {
    dot: { size: number; angle: number }
    threshold: number
    dither: { matrix: 4 | 8 }
    pixel: { scale: number }
    channel: { offset: number }
    crt: { curvature: number; lineWidth: number; lineContrast: number }
  }
}

export const PIXI_CORE_VENDOR_FILE = 'vendor/pixi.min.js'
export const PIXI_FILTERS_VENDOR_FILE = 'vendor/pixi-filters.min.js'
export const PIXI_ADAPTER_FILE = 'vendor/pixi-adapter.min.js'

/** pixi 核心的来源：官方 UMD 单文件（全局 window.PIXI）。编译期原样复制，不用第二个压缩器改写字节。 */
export const PIXI_CORE_DIST = 'node_modules/pixi.js/dist/pixi.min.js'

/**
 * 选中滤镜的打包入口（「打包」一行：选中滤镜单独打包）。
 * 只引这 4 个，其余 pixi-filters 子包不进 vendor；'@pixi/core' 由 pixi-core-shim 别名到全局那一份 PIXI，
 * 因此 vendor 里不会出现第二份 pixi。
 */
export const PIXI_FILTERS = {
  DotFilter: '@pixi/filter-dot',
  PixelateFilter: '@pixi/filter-pixelate',
  RGBSplitFilter: '@pixi/filter-rgb-split',
  CRTFilter: '@pixi/filter-crt'
} as const
export const PIXI_CORE_VERSION = '7.4.3'
export const PIXI_FILTERS_ENTRY = Object.entries(PIXI_FILTERS)
  .map(([name, source]) => 'export { ' + name + " } from '" + source + "'")
  .join('\n')

export function assertPixiPackages(
  read: (id: string) => { name: string; version: string } | null,
  identicalCopy: boolean
) {
  const expected = new Map([
    ['pixi.js', PIXI_CORE_VERSION],
    ['pixi-filters', '5.3.0'],
    ...Object.values(PIXI_FILTERS).map((id) => [id, '5.1.1'] as const)
  ])
  for (const [id, version] of expected) {
    const installed = read(id)
    if (installed?.name !== id || installed.version !== version)
      throw Error('E_PIXI_VERSION: expected ' + id + '@' + version + ', got ' + (installed?.version ?? 'missing'))
  }
  if (!identicalCopy) throw Error('E_PIXI_VENDOR_COPY: copied core differs from ' + PIXI_CORE_DIST)
}

export const PIXI_CORE_SHIM = 'packages/engine/compiler/src/adapters/pixi-core-shim.ts'
export const PIXI_ADAPTER_ENTRY = 'packages/engine/compiler/src/adapters/pixi-page.ts'

/** 缺 token / token 不可解析：编译期失败，不回落默认值。 */
export class PixiTokenError extends Error {
  code = 'E_PIXI_TOKEN_MISSING'
  token: string
  constructor(token: string, why = 'missing') {
    super(
      'E_PIXI_TOKEN_MISSING: theme must provide ' +
        token +
        ' for pixi components (' +
        why +
        '; no silent default: a default would be a hardcoded look)'
    )
    this.token = token
  }
}

function num(tokens: Record<string, string>, token: string): number {
  const raw = tokens[token]
  if (raw === undefined) throw new PixiTokenError(token)
  const v = Number.parseFloat(raw)
  if (!Number.isFinite(v)) throw new PixiTokenError(token, 'not a finite number: ' + raw)
  return v
}

function str(tokens: Record<string, string>, token: string): string {
  const raw = tokens[token]
  if (raw === undefined) throw new PixiTokenError(token)
  return raw
}

function matrixSize(tokens: Record<string, string>): 4 | 8 {
  const raw = str(tokens, 'raster.dither.matrix')
  const n = Number.parseInt(raw, 10)
  if (n !== 4 && n !== 8) throw new PixiTokenError('raster.dither.matrix', 'only 4 or 8 is allowed: ' + raw)
  return n
}

export interface PixiConfigInput {
  instancePath: string
  width: number
  height: number
  fps: number
}

/**
 * 主题 → pixi 实例配置。判据：同一份 theme 与同一实例尺寸必然得到同一份配置（纯函数）。
 * 相机与 3D 参数不在这里：pixi 只负责二维栅格，镜头由上层编排决定。
 */
export function pixiConfigFor(theme: Pick<ResolvedTheme, 'tokens'>, input: PixiConfigInput): PixiInstanceConfig {
  const t = theme.tokens
  return {
    instancePath: input.instancePath,
    width: input.width,
    height: input.height,
    fps: input.fps,
    background: str(t, 'color.surface'),
    tokens: { ...t },
    raster: {
      dot: { size: num(t, 'raster.dot.size'), angle: num(t, 'raster.dot.angle') },
      threshold: num(t, 'raster.threshold'),
      dither: { matrix: matrixSize(t) },
      pixel: { scale: num(t, 'raster.pixel.scale') },
      channel: { offset: num(t, 'raster.channel.offset') },
      crt: {
        curvature: num(t, 'raster.crt.curvature'),
        lineWidth: num(t, 'raster.crt.line.width'),
        lineContrast: num(t, 'raster.crt.line.contrast')
      }
    }
  }
}
