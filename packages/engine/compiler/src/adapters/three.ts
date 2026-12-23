import type { ResolvedTheme } from '@framegantry/schema'

/**
 * three 通道的实例配置（架构 6.3 层一：受控入口）。
 * 全部参数来自主题 token；缺 token 时**显式失败**——静默退回默认值等于把配色写死在代码里。
 */
export interface ThreeInstanceConfig {
  effects?: import('../shot-effects.ts').InstanceEffects
  instancePath: string
  width: number
  height: number
  /** 解析后的主题 token 值表：material(role) 只从这张表取色，不回落字面量 */
  tokens: Record<string, string>
  clearColor: string
  camera: {
    orthographicHeight?: number
    fov: number
    near: number
    far: number
    position: [number, number, number]
    lookAt: [number, number, number]
  }
  /**
   * 标准材质档：粗糙度与金属度是必需项；清漆 / 透射 / IOR 是**可选档**——
   * 主题登记了才生效（登记后用 MeshPhysicalMaterial），没登记就是 null。
   * 「主题没启用这一档」与「用默认值冒充主题参数」是两件事，这里只做前者。
   */
  material: {
    roughness: number
    metalness: number
    clearcoat: number | null
    transmission: number | null
    ior: number | null
  }
  /** 灯光强度/颜色来自 light.* token */
  light: {
    key: { intensity: number; color: string }
    fill: { intensity: number; color: string }
    ambient: { intensity: number; color: string }
  }
  shadows: { enabled: boolean; mapSize: number; softness: number }
  /**
   * 分层捕获用（候选层组路径）：true = 这一块带透明底输出，让背景与 3D 能被独立调色。
   * 缺省（undefined）＝不透明捕获，逐位不变；整片页永远不传这个字段。
   */
  captureAlpha?: boolean
  /**
   * 场景作用域调色：只有声明了才生效，缺省 null = 不改色。
   * 它作用在**这一层的输出**（编码后的 sRGB 值），不碰 DOM/字幕/视频层。
   */
  grade: { dim: number; entries: Uint8Array } | null
  post: {
    occlusionRadius?: number
    sampling?: { count: number; pixel: number; sun: number; occlusion: number }
    glass?: {
      x: number
      y: number
      width: number
      height: number
      dx: number
      dy: number
      radius: number
      downsample: number
    }
    enabled: boolean
    bloom: { threshold: number; strength: number }
    occlusion?: number
    grain: number
    vignette: number
    /**
     * 景深档（可选）：只有主题自带 post.dof.* 三个 token 时才存在。
     * 缺省为 null = 该档关闭；这不是「用默认值冒充主题参数」，而是「主题没启用这一档」。
     * 三个 token 只出现一部分时按缺 token 失败（部分登记一定是写错了）。
     */
    dof: { aperture: number; focus: number; range: number } | null
  }
}

/**
 * three 与 three-adapter 两个 vendor 文件名（编译期落盘、宿主按顺序注入）。
 * 命名必须是 *.min.js：宿主 lint 对「已压缩的第三方库」按这个约定不打确定性规则
 * （gsap.min.js 同一条路径），否则 minified three 里的 Math.random 会被当成组件源码。）
 */
export const THREE_VENDOR_FILE = 'vendor/three.min.js'
export const THREE_ADAPTER_FILE = 'vendor/three-adapter.min.js'

/**
 * vendor 单包入口（第 2 条硬约束）：three 核心 + 选中 addons 打成一个文件。
 * 两份 three 会让 instanceof 判定失效、材质与几何混用报错，所以 addons 必须与核心同包。
 * v1 不接 Draco / KTX2（要额外解码器与 wasm 资源，会把「资产能否加载」变成「解码器版本对不对」）。
 */
export const THREE_VENDOR_ENTRY = [
  "export * from 'three'",
  "export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'",
  "export { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'",
  //box 的圆角：addon 与核心同一份 three（单包约束），模型描述只认这一个入口
  "export { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'"
].join('\n')

/** 缺 token 的错误码：与 RefuseError 区分，属于编译期构造缺陷。 */
export class ThreeTokenError extends Error {
  code = 'E_THREE_TOKEN_MISSING'
  token: string
  constructor(token: string) {
    super(
      'E_THREE_TOKEN_MISSING: theme must provide ' +
        token +
        ' for three components (no silent default: a default would be a hardcoded look)'
    )
    this.token = token
  }
}

function num(tokens: Record<string, string>, token: string): number {
  const raw = tokens[token]
  if (raw === undefined) throw new ThreeTokenError(token)
  const v = Number.parseFloat(raw)
  if (!Number.isFinite(v)) throw new ThreeTokenError(token)
  return v
}

function str(tokens: Record<string, string>, token: string): string {
  const raw = tokens[token]
  if (raw === undefined) throw new ThreeTokenError(token)
  return raw
}

const DOF_TOKENS = ['post.dof.aperture', 'post.dof.focus', 'post.dof.range'] as const

/**
 * 景深档：整体可选、部分登记即失败。
 * 「三个都没写」= 主题不启用景深；「写了两个」= 登记残缺，必须显式报错而不是静默丢弃一个参数。
 */
/** 可选数值 token：没登记返回 null（不是 0）；登记了但不是数就按缺 token 失败。 */
function optionalNum(tokens: Record<string, string>, token: string): number | null {
  if (tokens[token] === undefined) return null
  return num(tokens, token)
}

function dofOrNull(tokens: Record<string, string>): { aperture: number; focus: number; range: number } | null {
  const present = DOF_TOKENS.filter((t) => tokens[t] !== undefined)
  if (present.length === 0) return null
  if (present.length < DOF_TOKENS.length) {
    const missing = DOF_TOKENS.find((t) => tokens[t] === undefined) as string
    throw new ThreeTokenError(missing)
  }
  return {
    aperture: num(tokens, 'post.dof.aperture'),
    focus: num(tokens, 'post.dof.focus'),
    range: num(tokens, 'post.dof.range')
  }
}

export interface ThreeConfigInput {
  instancePath: string
  width: number
  height: number
  /** 相机机位可按实例覆盖（推拉镜头在组件里逐帧改，不在这里写死） */
  cameraPosition?: [number, number, number]
  cameraLookAt?: [number, number, number]
  /**
   * 场景作用域调色：只有计划声明了才给，缺省 null = 不改色。
   * 它作用在**场景表面**（显示参考层之前），不碰 DOM/字幕/视频层。
   */
  grade?: { dim: number; entries: Uint8Array } | null
}

/**
 * 主题 → three 实例配置。判据：同一份 theme 与同一实例尺寸必然得到同一份配置（纯函数）。
 * 相机初始机位取 (0,0,6) 看向原点：这是「单位立方体在 fov 38–55 下可完整入画」的保守机位，
 * 组件应在 drawAt 里按帧号自行推拉，不得依赖这里的位置表达业务含义。
 */
export function threeConfigFor(theme: Pick<ResolvedTheme, 'tokens'>, input: ThreeConfigInput): ThreeInstanceConfig {
  const t = theme.tokens
  function value(key: string, valid: (v: number) => boolean, fallback?: number) {
    if (t[key] === undefined && fallback !== undefined) return fallback
    const v = Number(t[key])
    if (!t[key]?.trim() || !Number.isFinite(Math.fround(v)) || !valid(v)) throw new ThreeTokenError(key)
    return v
  }
  const positive = (n: number) => Math.fround(n) > 0
  const height = t['camera.orthographic.height'] === undefined ? null : value('camera.orthographic.height', positive)
  const radius = t['post.occlusion.radius'] === undefined ? null : value('post.occlusion.radius', positive)
  const occlusion = Number(t['post.occlusion.strength'] ?? '0')
  if (!Number.isFinite(occlusion) || occlusion < 0 || occlusion > 1)
    throw new ThreeTokenError('post.occlusion.strength')
  if (radius && !occlusion) throw new ThreeTokenError('post.occlusion.strength')
  const sampling = ['count', 'sun', 'pixel', 'occlusion'].some((k) => t['sampling.' + k] !== undefined)
    ? {
        // 累积目标为 binary16，超过 2^11 时无法逐整数分辨计数，不接纳无限精度的采样请求。
        count: value('sampling.count', (n) => Number.isSafeInteger(n) && n >= 2 && n <= 2 ** 11),
        pixel: value('sampling.pixel', (n) => n >= 0 && n <= 1, 0),
        sun: value('sampling.sun', (n) => n >= 0 && n < 90, 0),
        occlusion: value('sampling.occlusion', (n) => n >= 0 && n <= 360, 0)
      }
    : undefined
  if (sampling && !sampling.sun && !sampling.pixel && !sampling.occlusion) throw new ThreeTokenError('sampling.count')
  if (sampling?.occlusion && !radius) throw new ThreeTokenError('post.occlusion.radius')
  const natural = (n: number) => Number.isSafeInteger(n) && n >= 0
  const glass = Object.keys(t).some((k) => k.startsWith('post.glass.'))
    ? {
        x: value('post.glass.x', natural),
        y: value('post.glass.y', natural),
        width: value('post.glass.width', (n) => natural(n) && n > 0),
        height: value('post.glass.height', (n) => natural(n) && n > 0),
        dx: value('post.glass.dx', (n) => Math.abs(n) <= input.width),
        dy: value('post.glass.dy', (n) => Math.abs(n) <= input.height),
        radius: value('post.glass.radius', natural),
        downsample: value('post.glass.downsample', (n) => [1, 2, 4].includes(n))
      }
    : undefined
  if (
    glass &&
    (glass.x + glass.width > input.width ||
      glass.y + glass.height > input.height ||
      glass.radius > Math.max(input.width, input.height))
  )
    throw new ThreeTokenError('post.glass.width')
  // 只统计此配置新增的半浮点暂存图，不把设备资源上限猜成项目预算。
  const dof = dofOrNull(t)
  const extraBytes =
    8 *
    (((sampling ? 2 : radius ? 1 : 0) + (radius && dof?.aperture ? 1 : 0)) * input.width * input.height +
      (glass
        ? (glass.radius ? 2 : 1) *
          Math.ceil(input.width / glass.downsample) *
          Math.ceil(input.height / glass.downsample)
        : 0))
  if (
    !Number.isSafeInteger(extraBytes) ||
    extraBytes > value('sampling.maxScratchBytes', natural, Number.MAX_SAFE_INTEGER)
  )
    throw new ThreeTokenError('sampling.maxScratchBytes')
  return {
    instancePath: input.instancePath,
    width: input.width,
    height: input.height,
    tokens: { ...t },
    clearColor: str(t, 'color.surface'),
    camera: {
      ...(height === null ? {} : { orthographicHeight: height }),
      fov: num(t, 'camera.fov'),
      near: num(t, 'camera.near'),
      far: num(t, 'camera.far'),
      position: input.cameraPosition ?? [0, 0, 6],
      lookAt: input.cameraLookAt ?? [0, 0, 0]
    },
    material: {
      roughness: num(t, 'material.roughness'),
      metalness: num(t, 'material.metalness'),
      clearcoat: optionalNum(t, 'material.clearcoat'),
      transmission: optionalNum(t, 'material.transmission'),
      ior: optionalNum(t, 'material.ior')
    },
    light: {
      key: { intensity: num(t, 'light.key.intensity'), color: str(t, 'light.key.color') },
      fill: { intensity: num(t, 'light.fill.intensity'), color: str(t, 'light.fill.color') },
      ambient: { intensity: num(t, 'light.ambient.intensity'), color: str(t, 'light.ambient.color') }
    },
    shadows: {
      enabled: true,
      mapSize: 512,
      softness: num(t, 'light.shadow.softness')
    },
    // 主题不声明调色：缺省不映射（不是「用默认 LUT 冒充主题参数」）
    grade: input.grade ?? null,
    post: {
      ...(radius === null ? {} : { occlusionRadius: radius }),
      ...(sampling ? { sampling } : {}),
      ...(glass ? { glass } : {}),
      enabled: true,
      bloom: { threshold: num(t, 'post.bloom.threshold'), strength: num(t, 'post.bloom.strength') },
      occlusion,
      grain: num(t, 'post.grain.amount'),
      vignette: num(t, 'post.vignette'),
      dof
    }
  }
}
