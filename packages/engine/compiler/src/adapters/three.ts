import type { ResolvedTheme } from '@framegantry/schema'

/**
 * three 通道的实例配置（架构 6.3 层一：受控入口）。
 * 全部参数来自主题 token；缺 token 时**显式失败**——静默退回默认值等于把配色写死在代码里。
 */
export interface ThreeInstanceConfig {
  instancePath: string
  width: number
  height: number
  /** 解析后的主题 token 值表：material(role) 只从这张表取色，不回落字面量 */
  tokens: Record<string, string>
  clearColor: string
  camera: {
    fov: number
    near: number
    far: number
    position: [number, number, number]
    lookAt: [number, number, number]
  }
  /** 材质默认值来自 material.* token：组件调用 material(role) 时不再传数字（LINT-THEME-006） */
  material: { roughness: number; metalness: number }
  /** 灯光强度/颜色来自 light.* token */
  light: {
    key: { intensity: number; color: string }
    fill: { intensity: number; color: string }
    ambient: { intensity: number; color: string }
  }
  shadows: { enabled: boolean; mapSize: number; softness: number }
  post: {
    enabled: boolean
    bloom: { threshold: number; strength: number }
    grain: number
    vignette: number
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
 * vendor 单包入口（§2.2 第 2 条硬约束）：three 核心 + 选中 addons 打成一个文件。
 * 两份 three 会让 instanceof 判定失效、材质与几何混用报错，所以 addons 必须与核心同包。
 * v1 不接 Draco / KTX2（要额外解码器与 wasm 资源，会把「资产能否加载」变成「解码器版本对不对」）。
 */
export const THREE_VENDOR_ENTRY = [
  "export * from 'three'",
  "export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'",
  "export { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'",
  // §4.2 box 的圆角：addon 与核心同一份 three（单包约束），模型描述只认这一个入口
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

export interface ThreeConfigInput {
  instancePath: string
  width: number
  height: number
  /** 相机机位可按实例覆盖（推拉镜头在组件里逐帧改，不在这里写死） */
  cameraPosition?: [number, number, number]
  cameraLookAt?: [number, number, number]
}

/**
 * 主题 → three 实例配置。判据：同一份 theme 与同一实例尺寸必然得到同一份配置（纯函数）。
 * 相机初始机位取 (0,0,6) 看向原点：这是「单位立方体在 fov 38–55 下可完整入画」的保守机位，
 * 组件应在 drawAt 里按帧号自行推拉，不得依赖这里的位置表达业务含义。
 */
export function threeConfigFor(theme: Pick<ResolvedTheme, 'tokens'>, input: ThreeConfigInput): ThreeInstanceConfig {
  const t = theme.tokens
  return {
    instancePath: input.instancePath,
    width: input.width,
    height: input.height,
    tokens: { ...t },
    clearColor: str(t, 'color.surface'),
    camera: {
      fov: num(t, 'camera.fov'),
      near: num(t, 'camera.near'),
      far: num(t, 'camera.far'),
      position: input.cameraPosition ?? [0, 0, 6],
      lookAt: input.cameraLookAt ?? [0, 0, 0]
    },
    material: {
      roughness: num(t, 'material.roughness'),
      metalness: num(t, 'material.metalness')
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
    post: {
      enabled: true,
      bloom: { threshold: num(t, 'post.bloom.threshold'), strength: num(t, 'post.bloom.strength') },
      grain: num(t, 'post.grain.amount'),
      vignette: num(t, 'post.vignette')
    }
  }
}
