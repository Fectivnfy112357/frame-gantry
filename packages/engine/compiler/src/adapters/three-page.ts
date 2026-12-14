import type { ThreeInstanceConfig } from './three.ts'
import { COLOR_V1, SCENE_OUTPUT_GLSL, patchCustomToneMapping } from '../color/v1.ts'
import { attachBoxEffects as attachBoxEffectsImpl, assertBoxEffectsCameraPoses } from './box-effects.ts'
import type { BoxEffectSpec, CameraPose } from './box-effects.ts'
import type { VectorLayerSpec } from './vector-layer.ts'
import { prepareVector, type VectorClock, threeVectorLayer } from './vector-surface.ts'

/**
 * 页面侧 three 运行时（架构 4.2 的 three 通道）。
 *
 * 这个文件被 esbuild 打成 vendor/three-adapter.js 注入宿主页面，**不 import three**：
 * THREE 由 vendor/three.js 提供为全局对象。组件只能通过 ctx.three / ctx.material /
 * ctx.light / ctx.post 拿到受控入口，因此「每帧显式 render」不会被组件绕过。
 *
 * 之所以写成可 import 的 TS 而不是模板字符串：同一份代码在 Node 侧可以被测试直接驱动，
 * 不必靠「字符串里有没有某个关键字」来证明行为。
 */

interface Vec3 {
  set(x: number, y: number, z: number): unknown
}
interface ThreeLike {
  WebGLRenderer: new (o: Record<string, unknown>) => {
    getContext?(): WebGL2RenderingContext
    shadowMap: Record<string, unknown>
    setPixelRatio(v: number): void
    setSize(w: number, h: number, updateStyle: boolean): void
    setClearColor(c: string, a?: number): void
    setRenderTarget(t: unknown): void
    render(scene: unknown, camera: unknown): void
    dispose(): void
    /** 直渲趟用：缺省 NoToneMapping；有 CustomToneMapping 时由 v1 接替 */
    toneMapping?: number
  }
  Scene: new () => { children: unknown[]; background: unknown; add(o: unknown): void; remove?(o: unknown): void }
  /** 直渲趟可插的唯一位置（three 的 tonemapping chunk）；缺这些能力时如实降级并留痕 */
  ShaderChunk?: Record<string, string>
  CustomToneMapping?: number
  NoToneMapping?: number
  /** 场景/泛光中间目标用半浮点：8 位 target 会在映射前把 >1 的线性值夹断 */
  HalfFloatType?: number
  /** 场景调色的 LUT 贴图（数据纹理，不参与色彩空间转换） */
  DataTexture?: new (
    data: Uint8Array,
    w: number,
    h: number,
    format?: number
  ) => {
    needsUpdate: boolean
    magFilter?: number
    minFilter?: number
    colorSpace?: string
    flipY?: boolean
  }
  RGBAFormat?: number
  UnsignedByteType?: number
  NearestFilter?: number
  Color: new (hex: string) => unknown
  PerspectiveCamera: new (
    fov: number,
    aspect: number,
    near: number,
    far: number
  ) => {
    position: Vec3
    lookAt(x: number, y: number, z: number): void
  }
  OrthographicCamera: new (l: number, r: number, t: number, b: number, n: number, f: number) => unknown
  DirectionalLight: new (
    color: string,
    intensity: number
  ) => Record<string, unknown> & {
    position: Vec3
    castShadow: boolean
    shadow: Record<string, unknown>
    intensity: number
  }
  AmbientLight: new (color: string, intensity: number) => unknown
  MeshStandardMaterial: new (p: Record<string, unknown>) => { params: Record<string, unknown> }
  MeshPhysicalMaterial: new (p: Record<string, unknown>) => { params: Record<string, unknown> }
  PlaneGeometry: new (w: number, h: number) => unknown
  BoxGeometry: new (w: number, h: number, d: number) => unknown
  Mesh: new (
    geo: unknown,
    mat: unknown
  ) => {
    castShadow: boolean
    receiveShadow: boolean
    position?: Vec3
  }
  WebGLRenderTarget: new (
    w: number,
    h: number,
    o?: Record<string, unknown>
  ) => {
    texture: unknown
    setSize(w: number, h: number): void
    dispose(): void
  }
  ShaderMaterial: new (p: Record<string, unknown>) => unknown
  Vector2: new (x: number, y: number) => unknown
  /** 景深档要读场景深度：深度纹理只在 post.dof.* 登记后才创建（默认档不依赖它） */
  DepthTexture: new (w: number, h: number) => unknown
  PCFShadowMap: unknown
  // 加载器与色彩空间：由 vendor 单包提供（addons 与核心同一份 three）
  GLTFLoader: new () => {
    load(url: string, onLoad: (gltf: any) => void, onProgress?: unknown, onError?: (e: unknown) => void): void
  }
  TextureLoader: new () => {
    load(url: string, onLoad: (t: any) => void, onProgress?: unknown, onError?: (e: unknown) => void): void
  }
  HDRLoader: new () => {
    load(url: string, onLoad: (t: any) => void, onProgress?: unknown, onError?: (e: unknown) => void): void
  }
  PMREMGenerator: new (renderer: unknown) => { fromEquirectangular(t: any): { texture: unknown }; dispose(): void }
  SRGBColorSpace: string
  NoColorSpace: string
  EquirectangularReflectionMapping: number
}

export interface ThreeHostWindow {
  THREE: ThreeLike
  devicePixelRatio?: number
  document: { createElement(tag: string): any }
  console: { info(m: string): void; warn(m: string): void; error(...a: unknown[]): void }
  __renderSdk?: { renderCounts?: Record<string, number> }
  __renderSdkThree?: unknown
  /** 资产加载的观测通道：宿主把这里所有 Promise 并进 __ready（「所有资产加载」） */
  __renderSdkAssetLoads?: Array<Promise<unknown>>
}

/** 贴图色彩空间由材质通道声明，不由组件自己设。 */
export type TextureChannel = 'albedo' | 'emissive' | 'normal' | 'roughness' | 'metalness'

/**
 * 自定义着色的 uniform 来源：**只有两种**（「uniform 只接受 token 名或帧号派生值」）。
 *
 * - `{ token }`：取主题 token 的当前值。十六进制色 → Color 对象；数值 token → number；
 *   其余按字符串原样给出（供 `#define` 之外的字符串 uniform 用，采样器不支持）。
 * - `{ frame }`：帧号派生值 `frameIndex * scale`。scale 必须是有限数；它乘在帧号上，
 *   因此「独立 seek 第 N 帧」与「顺序渲染第 N 帧」得到同一个值。
 *
 * 直接写裸数字（例如 `{ uK: 3 }`）会被拒绝：那等于把外观参数写进组件，与主题纪律冲突。
 */
export type ShaderUniformSource = { token: string } | { frame: number }

/** 受控着色入口的规格。片段着色器必须有；顶点着色器缺省用内置的一版。 */
export interface CustomShaderSpec {
  fragment: string
  vertex?: string
  uniforms?: Record<string, ShaderUniformSource>
}

/**
 * 标准材质档的可选参数。
 *
 * 两者都只接受**受控来源**：贴图必须是 `loadTexture` 返回的对象，自发光必须是主题 token 名。
 * 组件传色值或裸数字仍会被 LINT-THEME-006 拦；这里再把「未知 token」显式拒掉。
 */
export interface MaterialOptions {
  map?: unknown
  emissive?: string
}

export interface ThreeAdapterApi {
  scene: unknown
  camera: unknown
  renderer: unknown
  /** 受控材质：只接受已声明 token；未知 token 返回 null（不回落默认色） */
  /** 受控材质：颜色取 token，粗糙度/金属度取 material.*（组件不传数字） */
  material(token: string, options?: MaterialOptions): { params: Record<string, unknown> } | null
  /**
   * 受控着色：组件只提供 GLSL 源码与 uniform 来源声明，引擎负责建 ShaderMaterial、
   * 绑定 token、按帧号刷新帧号派生的 uniform。规格不合约束（未知 token / 裸数字 /
   * 非 u 前缀的 uniform 名 / 空源码）时返回 null，不回落任何默认外观。
   */
  shader(spec: CustomShaderSpec): unknown | null
  /** 受控灯光：kind ∈ key/fill/ambient；强度与颜色取 light.*；只有 key 投影 */
  light(kind: string): any
  /** 受控后处理参数：取值来自 post.*，返回实际生效值 */
  post(kind: string): Record<string, number>
  /**
   * 模型加载（GLTFLoader）：优先单文件 .glb（贴图内嵌）；返回 glTF 结果（.scene + .animations）。
   * 失败必须 reject：宿主把它并进 __ready，缺模型时明确报错而不是静默出空帧。
   */
  loadModel(url: string): Promise<{ scene: unknown; animations?: unknown[] }>
  /** 贴图加载（TextureLoader）：色彩空间按通道声明（albedo/emissive 走 sRGB）。 */
  loadTexture(url: string, channel?: TextureChannel): Promise<unknown>
  /** 环境光照（HDRLoader + PMREM）：设置 scene.environment，提供金属反射与柔和环境光。 */
  setEnvironment(url: string): Promise<unknown>
  /**
   * 每帧渲染入口：后处理开启时先渲离屏再合成，屏幕永远是最后一次目标。
   * frameIndex 必须传相对帧号（不是「第几次调用」）：颗粒/任何随帧变化的参数只能由帧号算，
   * 用调用计数会让「独立 seek 同一帧」与顺序渲染分叉（实测 seek frame120 与顺序帧不一致）。
   */
  render(frameIndex?: number): void
  /**
   * 三维盒体附件：组件给出**显式世界盒**（体积 / 遮挡 / 线网），
   * 运行时按实例的声明相机算出切片投影并挂进场景。
   * 显式世界盒是唯一介质/遮挡模型——不解读未声明物体。
   */
  attachBoxEffects(spec: BoxEffectSpec): { object: unknown; dispose(): void }
  /**
   * 受控矢量原子层：组件声明原子 → 引擎建受控原子 → **受控栅格表面**光栅化
   * → 可信纹理进 three 合成。组件不 import 任何包、不自己算弧、不暴露画布。
   */
  vectorLayer(spec: VectorLayerSpec, clock?: VectorClock): Promise<{ object: unknown; dispose(): void }>
  dispose(): void
}

const POST_SHADER_VERT = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}'

/** 受控着色的默认顶点着色器：标准模型变换 + 法线/视向量，自定义片段着色器可直接用。 */
const SHADER_DEFAULT_VERT = [
  'varying vec3 vNormal;',
  'varying vec3 vViewDir;',
  'void main(){',
  '  vNormal = normalize(normalMatrix * normal);',
  '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
  '  vViewDir = -mv.xyz;',
  '  gl_Position = projectionMatrix * mv;',
  '}'
].join('\n')

/**
 * 多趟后处理（composer 链替代单趟手写后处理）。
 *
 * 固定顺序：场景 → 亮度提取（半分辨率）→ 横向模糊 → 纵向模糊 → 合成
 * （泛光叠加 + 可选景深 + 暗角 + 颗粒 + 输出色彩空间）。
 * 每一趟只由「上一趟的 target + 主题参数 + 帧号」决定：没有噪声序列、没有时间累积，
 * 所以独立 seek 第 N 帧与顺序渲染第 N 帧仍然是同一个值（DET 口径不变）。
 */
const BRIGHT_FRAG = [
  'precision highp float;',
  'varying vec2 vUv;',
  'uniform sampler2D uScene;',
  'uniform float uThreshold;',
  'void main(){',
  '  vec3 c = texture2D(uScene, vUv).rgb;',
  '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  float w = smoothstep(uThreshold, uThreshold + 0.25, l);',
  '  gl_FragColor = vec4(c * w, 1.0);',
  '}'
].join('\n')

/** 可分离高斯（5 抽）：uDir 决定横向还是纵向，模糊半径由半分辨率 texel 决定。 */
const BLUR_FRAG = [
  'precision highp float;',
  'varying vec2 vUv;',
  'uniform sampler2D uScene;',
  'uniform vec2 uDir;',
  'void main(){',
  '  vec3 acc = texture2D(uScene, vUv).rgb * 0.2270270270;',
  '  acc += (texture2D(uScene, vUv + uDir * 1.3846153846).rgb + texture2D(uScene, vUv - uDir * 1.3846153846).rgb) * 0.3162162162;',
  '  acc += (texture2D(uScene, vUv + uDir * 3.2307692308).rgb + texture2D(uScene, vUv - uDir * 3.2307692308).rgb) * 0.0702702703;',
  '  gl_FragColor = vec4(acc, 1.0);',
  '}'
].join('\n')

/**
 * 合成趟：泛光叠加 → 景深（按场景深度算弥散圆，8 方向固定采样）→ 暗角 → 颗粒 → 输出色彩空间。
 * 景深只在主题登记了 post.dof.* 时启用（uDofAperture 为 0 = 关闭，采样同样走固定序列）。
 */
const COMPOSITE_FRAG = [
  'precision highp float;',
  SCENE_OUTPUT_GLSL,
  'varying vec2 vUv;',
  'uniform sampler2D uScene;',
  'uniform sampler2D uBloom;',
  'uniform sampler2D uDepth;',
  'uniform vec2 uTexel;',
  'uniform float uStrength;',
  'uniform float uGrain;',
  'uniform float uVignette;',
  'uniform float uFrame;',
  'uniform float uNear;',
  'uniform float uFar;',
  'uniform float uDofAperture;',
  'uniform float uDofFocus;',
  'uniform float uDofRange;',
  'uniform sampler2D uLut;',
  'uniform float uLutDim;',
  'uniform float uLutOn;',
  // 片内双线性 + 两片混合 = 三线性。用 NearestFilter + 手算四角，避免 LinearFilter 跨片渗色。
  'vec3 lutBilinear(float s, float r, float g) {',
  '  float d = uLutDim;',
  '  float r0 = floor(r); float r1 = min(r0 + 1.0, d - 1.0); float fr = r - r0;',
  '  float g0 = floor(g); float g1 = min(g0 + 1.0, d - 1.0); float fg = g - g0;',
  '  vec2 size = vec2(d * d, d);',
  '  vec3 c00 = texture2D(uLut, vec2((s * d + r0 + 0.5) / size.x, (g0 + 0.5) / size.y)).rgb;',
  '  vec3 c10 = texture2D(uLut, vec2((s * d + r1 + 0.5) / size.x, (g0 + 0.5) / size.y)).rgb;',
  '  vec3 c01 = texture2D(uLut, vec2((s * d + r0 + 0.5) / size.x, (g1 + 0.5) / size.y)).rgb;',
  '  vec3 c11 = texture2D(uLut, vec2((s * d + r1 + 0.5) / size.x, (g1 + 0.5) / size.y)).rgb;',
  '  return mix(mix(c00, c10, fr), mix(c01, c11, fr), fg);',
  '}',
  'vec3 lutSampleV1(vec3 c) {',
  '  float d = uLutDim;',
  '  float r = clamp(c.r, 0.0, 1.0) * (d - 1.0);',
  '  float g = clamp(c.g, 0.0, 1.0) * (d - 1.0);',
  '  float b = clamp(c.b, 0.0, 1.0) * (d - 1.0);',
  '  float s0 = floor(b);',
  '  float s1 = min(s0 + 1.0, d - 1.0);',
  '  return mix(lutBilinear(s0, r, g), lutBilinear(s1, r, g), b - s0);',
  '}',
  'float linearDepth(float d){',
  '  float z = d * 2.0 - 1.0;',
  '  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));',
  '}',
  'void main(){',
  '  vec3 col = texture2D(uScene, vUv).rgb + texture2D(uBloom, vUv).rgb * uStrength;',
  '  if (uDofAperture > 0.0) {',
  '    float dist = linearDepth(texture2D(uDepth, vUv).x);',
  '    float coc = clamp(abs(dist - uDofFocus) / max(uDofRange, 0.0001) - 1.0, 0.0, 1.0) * uDofAperture;',
  '    if (coc > 0.0) {',
  '      vec3 acc = vec3(0.0);',
  '      for (int i = 0; i < 8; i++) {',
  '        float a = float(i) * 0.7853981634;',
  '        vec2 off = vec2(cos(a), sin(a)) * coc * 4.0 * uTexel;',
  '        acc += texture2D(uScene, vUv + off).rgb;',
  '      }',
  '      col = mix(col, acc / 8.0, clamp(coc, 0.0, 1.0));',
  '    }',
  '  }',
  '  float d = distance(vUv, vec2(0.5));',
  '  col *= 1.0 - uVignette * smoothstep(0.25, 0.75, d);',
  '  float n = fract(sin(dot(vUv + uFrame * 0.6180339887, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
  '  col += n * uGrain;',
  // 场景整合 → 场景色调映射 v1 → sRGB 编码（只编码一次）。
  // 离屏 target 里是线性值；ShaderMaterial 不会自动套 outputColorSpace，
  // 少这一步会把线性值直接写屏 → 整帧明显偏暗（实测首版均值 6/255，被 画面连续性 判成黑场）。
  '  col = toneMapV1(col);',
  '  col = linearToSrgbV1(col);',
  // 场景作用域调色：只作用在这一层编码后的值上（显示参考层在页面里，不经过这里）
  '  if (uLutOn > 0.5) col = lutSampleV1(col);',
  '  gl_FragColor = vec4(col, 1.0);',
  '}'
].join('\n')

/**
 * 透明捕获用的合成趟变体（候选层组路径）：与正式合成趟**逐字相同**，
 * 只有最后一行把 alpha 从 1.0 换成场景 target 的覆盖（uScene.a）。
 *
 * 为什么只能换这一趟：场景 target 是 RGBA，几何体写 alpha=1、未绘制区清成 0，
 * 覆盖信息在 target 里是完整的；中间各趟（亮度提取/模糊）只被当作 RGB 采样，
 * 它们的 alpha 不参与合成，所以不必也不该改。正式合成趟仍是原字符串——
 * 整片页与既签捕获面的着色器字节不变。
 */
const COMPOSITE_FRAG_CAPTURE_ALPHA = COMPOSITE_FRAG.replace(
  'gl_FragColor = vec4(col, 1.0);',
  'gl_FragColor = vec4(col, clamp(texture2D(uScene, vUv).a, 0.0, 1.0));'
)

const KNOWN_LIGHT_KINDS = new Set(['key', 'fill', 'ambient'])
/** post(kind) 的可读投影：后处理链的生效档位与趟数（观测用，不参与裁决）。 */
export const POST_PASS_COUNT = 5
const KNOWN_POST_KINDS = new Set(['bloom', 'grain', 'vignette', 'dof', 'pipeline'])

/**
 * 统一渲染段的采样格：three 保持 1。
 * 渲染器仍是 `antialias:false`；改它要连带重定基线，不在本 phase 的开启范围。
 */
export const THREE_SUPERSAMPLE_N = 1

export function installThreeRuntime(win: ThreeHostWindow): {
  /**
   * `cameraPoses` 是宿主声明的相机轨逐帧位姿。
   * 它只在「组件声明了盒体效果」时被消费：盒体的切片投影按挂载期的相机算一次，
   * 相机轨一动就对不上——与其让画面静默变成空框，不如在出帧前按既有 E_BOX_EFFECTS 路径拒绝。
   * 没有相机轨时传 null，行为与今天逐位一致。
   */
  create(el: any, cfg: ThreeInstanceConfig, cameraPoses?: readonly CameraPose[] | null): ThreeAdapterApi
} {
  const THREE = win.THREE
  const sdk = (win.__renderSdk = win.__renderSdk ?? {})
  sdk.renderCounts = sdk.renderCounts ?? {}
  // 直渲趟（post 关闭）只经过 three 的材质管线：把默认空实现换成 v1，进程内幂等。
  // 合成趟是自写 ShaderMaterial（不含 tonemapping chunk），不会被这份补丁二次映射。
  let materialToneMapping: number | undefined
  const chunk = THREE.ShaderChunk?.tonemapping_pars_fragment
  if (typeof chunk === 'string' && THREE.CustomToneMapping !== undefined) {
    if (!chunk.includes('toneMapV1')) THREE.ShaderChunk!.tonemapping_pars_fragment = patchCustomToneMapping(chunk)
    materialToneMapping = THREE.CustomToneMapping
  }

  function create(el: any, cfg: ThreeInstanceConfig, cameraPoses?: readonly CameraPose[] | null): ThreeAdapterApi {
    const canvas = win.document.createElement('canvas')
    canvas.width = cfg.width
    canvas.height = cfg.height
    if (typeof canvas.setAttribute === 'function') {
      canvas.setAttribute('data-instance', cfg.instancePath)
      canvas.style.width = cfg.width + 'px'
      canvas.style.height = cfg.height + 'px'
      canvas.style.display = 'block'
    }
    el.appendChild(canvas)

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      // 透明捕获只给分层页的 three 块开：整片页与未声明层组仍是 alpha:false（逐位不变）。
      alpha: cfg.captureAlpha === true,
      preserveDrawingBuffer: true
    })
    const gl = renderer.getContext?.()
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      win.console.info(
        '__renderSdk:graphics ' +
          JSON.stringify({
            instance: cfg.instancePath,
            renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '',
            vendor: info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : '',
            version: gl.getParameter(gl.VERSION)
          })
      )
    }
    renderer.setPixelRatio(1)
    renderer.setSize(cfg.width, cfg.height, false)
    // 合成趟自己映射（离屏 target 里的材质若再被 renderer 映射一次就成了两次）；
    // 直渲趟没有合成趟，只能由 renderer 接 v1。缺 CustomToneMapping 时留 'none'，不冒充已映射。
    if (!cfg.post.enabled && materialToneMapping !== undefined) renderer.toneMapping = materialToneMapping
    win.console.info(
      '__renderSdk:color-v1 ' +
        JSON.stringify({
          instance: cfg.instancePath,
          version: COLOR_V1.version,
          domain: 'linear-bt709-d65',
          transfer: 'srgb',
          sceneMap: cfg.post.enabled ? 'composite' : materialToneMapping !== undefined ? 'material' : 'none',
          targetType: THREE.HalfFloatType === undefined ? 'unorm8' : 'half-float',
          grade: cfg.grade ? 'scene:' + cfg.grade.dim : 'none'
        })
    )
    renderer.shadowMap.enabled = cfg.shadows.enabled
    renderer.shadowMap.type = THREE.PCFShadowMap

    const scene = new THREE.Scene()
    // 透明捕获不写 scene.background：它就是被烘进这一块的主题底色。清屏 alpha 置 0，
    // 这一块只交出几何体的覆盖，背景交给 backdrop 层——这是「独立调色」成立的前提。
    // 不透明捕获（缺省）逐位不变：底色照旧由 scene.background 烘进来。
    if (cfg.captureAlpha === true)
      (renderer as unknown as { setClearColor(c: unknown, a: number): void }).setClearColor(0x000000, 0)
    else scene.background = new THREE.Color(cfg.clearColor)

    const camera = new THREE.PerspectiveCamera(cfg.camera.fov, cfg.width / cfg.height, cfg.camera.near, cfg.camera.far)
    camera.position.set(cfg.camera.position[0], cfg.camera.position[1], cfg.camera.position[2])
    camera.lookAt(cfg.camera.lookAt[0], cfg.camera.lookAt[1], cfg.camera.lookAt[2])

    // 多趟后处理：场景 target + 半分辨率泛光两级缓冲 + 合成趟；关闭时直渲屏幕
    // 不传 minFilter/magFilter：three 的默认值就是 LinearFilter，而传字符串会让
    // glTexParameteri 收到非法枚举（实测：SwiftShader 下报 GL_INVALID_ENUM 且采样全黑）。
    const halfW = Math.max(1, Math.floor(cfg.width / 2))
    const halfH = Math.max(1, Math.floor(cfg.height / 2))
    const dof = cfg.post.dof
    // 中间目标必须是半浮点：8 位 target 会在合成趟之前把 >1 的线性值夹断，
    // 那等于「编码端夹断冒充映射」——映射函数的 HDR 分支永远走不到（实测 gray-y2 被拉到 188 而不是 213）。
    const hdrOptions = THREE.HalfFloatType === undefined ? undefined : { type: THREE.HalfFloatType }
    const rt = (w: number, h: number, extra?: Record<string, unknown>): any => {
      const o = extra ?? hdrOptions
      return o === undefined ? new THREE.WebGLRenderTarget(w, h) : new THREE.WebGLRenderTarget(w, h, o)
    }
    // 深度纹理只在景深档登记后才创建：默认档（主题没有 post.dof.*）不依赖它。
    const target = dof
      ? rt(cfg.width, cfg.height, {
          ...(hdrOptions ?? {}),
          depthTexture: new THREE.DepthTexture(cfg.width, cfg.height)
        })
      : rt(cfg.width, cfg.height)
    const bloomA = rt(halfW, halfH)
    const bloomB = rt(halfW, halfH)
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const quadGeo = new THREE.PlaneGeometry(2, 2)

    function pass(uniforms: Record<string, { value: unknown }>, fragment: string): any {
      const s = new THREE.Scene()
      s.add(
        new THREE.Mesh(
          quadGeo,
          new THREE.ShaderMaterial({
            uniforms,
            vertexShader: POST_SHADER_VERT,
            fragmentShader: fragment,
            depthTest: false,
            depthWrite: false
          })
        )
      )
      return s
    }

    // 趟 1：亮度提取（半分辨率，阈值取 post.bloom.threshold）
    const brightUniforms: Record<string, { value: unknown }> = {
      uScene: { value: target.texture },
      uThreshold: { value: cfg.post.bloom.threshold }
    }
    // 趟 2/3：横向与纵向模糊共用一份材质，只换 uDir 与输入 target
    const blurUniforms: Record<string, { value: unknown }> = {
      uScene: { value: bloomA.texture },
      uDir: { value: new THREE.Vector2(0, 0) }
    }
    // 场景作用域调色：LUT 作为数据纹理（不做色彩空间转换），缺省 1×1 占位 + uLutOn=0
    let lutTexture: unknown = null
    if (cfg.grade) {
      const d = cfg.grade.dim
      const rgba = new Uint8Array(d * d * d * 4)
      for (let b = 0; b < d; b++)
        for (let g = 0; g < d; g++)
          for (let r = 0; r < d; r++) {
            const src = ((b * d + g) * d + r) * 3
            const dst = (g * d * d + b * d + r) * 4
            rgba[dst] = cfg.grade.entries[src] as number
            rgba[dst + 1] = cfg.grade.entries[src + 1] as number
            rgba[dst + 2] = cfg.grade.entries[src + 2] as number
            rgba[dst + 3] = 255
          }
      const tex = new THREE.DataTexture!(rgba, d * d, d, THREE.RGBAFormat)
      tex.magFilter = THREE.NearestFilter
      tex.minFilter = THREE.NearestFilter
      if (THREE.NoColorSpace !== undefined) tex.colorSpace = THREE.NoColorSpace
      tex.flipY = false
      tex.needsUpdate = true
      lutTexture = tex
    } else if (THREE.DataTexture) {
      const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat)
      tex.magFilter = THREE.NearestFilter
      tex.minFilter = THREE.NearestFilter
      if (THREE.NoColorSpace !== undefined) tex.colorSpace = THREE.NoColorSpace
      tex.flipY = false
      tex.needsUpdate = true
      lutTexture = tex
    }
    // 趟 4：合成（泛光 + 可选景深 + 暗角 + 颗粒 + 映射/编码 + 可选场景调色）
    const compositeUniforms: Record<string, { value: unknown }> = {
      uScene: { value: target.texture },
      uBloom: { value: bloomA.texture },
      uDepth: { value: dof ? (target as { depthTexture?: unknown }).depthTexture : target.texture },
      uTexel: { value: new THREE.Vector2(1 / cfg.width, 1 / cfg.height) },
      uStrength: { value: cfg.post.bloom.strength },
      uGrain: { value: cfg.post.grain },
      uVignette: { value: cfg.post.vignette },
      uFrame: { value: 0 },
      uNear: { value: cfg.camera.near },
      uFar: { value: cfg.camera.far },
      uDofAperture: { value: dof ? dof.aperture : 0 },
      uDofFocus: { value: dof ? dof.focus : 0 },
      uDofRange: { value: dof ? dof.range : 1 },
      uLut: { value: lutTexture },
      uLutDim: { value: cfg.grade ? cfg.grade.dim : 2 },
      uLutOn: { value: cfg.grade ? 1 : 0 }
    }
    const brightScene = pass(brightUniforms, BRIGHT_FRAG)
    const blurScene = pass(blurUniforms, BLUR_FRAG)
    // 透明捕获换用 alpha 变体；不透明捕获仍是正式合成趟（同一份字符串，不改既有画面）。
    const compositeScene = pass(
      compositeUniforms,
      cfg.captureAlpha === true ? COMPOSITE_FRAG_CAPTURE_ALPHA : COMPOSITE_FRAG
    )
    const halfTexel = new THREE.Vector2(1 / halfW, 1 / halfH) as { x: number; y: number }
    // 帧号派生的 uniform（自定义着色）：每次 render 用「帧号 × scale」刷新，
    // 因此独立 seek 同一帧与顺序渲染同一帧取值相同。
    const frameUniforms: Array<{ uniform: { value: number }; scale: number }> = []

    // 后处理链的观测通道：只在建实例时写一行（真实渲染链路里「多趟是否生效」可被断言，
    // 不靠读源码猜）。不参与任何裁决。
    if (cfg.post.enabled)
      win.console.info(
        '__renderSdk:post-pipeline ' +
          JSON.stringify({ instance: cfg.instancePath, passes: POST_PASS_COUNT, dof: dof ? 1 : 0 })
      )

    // 标准材质档的观测通道：主题登记了可选档才有值（null = 该主题没启用这一档）。
    // 与 post-pipeline 同一口径：只在建实例时写一行，供真实渲染日志核对，不参与裁决。
    const physical = cfg.material.clearcoat !== null || cfg.material.transmission !== null || cfg.material.ior !== null
    win.console.info(
      '__renderSdk:material-tier ' +
        JSON.stringify({
          instance: cfg.instancePath,
          physical: physical ? 1 : 0,
          clearcoat: cfg.material.clearcoat,
          transmission: cfg.material.transmission,
          ior: cfg.material.ior
        })
    )

    /** token → uniform 值：十六进制色给 Color，数值给 number，其余原样（与主题值同形）。 */
    function uniformValueFromToken(raw: string): unknown {
      if (/^#[0-9a-fA-F]{3,8}$/.test(raw)) return new THREE.Color(raw)
      const n = Number.parseFloat(raw)
      return Number.isFinite(n) ? n : raw
    }

    // 受控灯光登记表：组件只能拿到这里创建出来的灯
    const lights: Record<string, any> = {}
    let frames = 0

    // 资产加载登记：一开始就进 __renderSdkAssetLoads，宿主按它把「所有资产加载」并进 __ready。
    // 组件即使不 await 也不会被漏掉；失败由 allSettled 读到（不是静默）。
    const assetLoads = (win.__renderSdkAssetLoads = win.__renderSdkAssetLoads ?? [])
    function track<T>(p: Promise<T>): Promise<T> {
      assetLoads.push(p)
      p.catch(() => undefined)
      return p
    }
    function loadError(what: string, url: string, err: unknown): Error {
      return new Error(what + ' load failed: ' + url + ': ' + String((err as Error)?.message ?? err))
    }

    const updates = new Set<(frame: number) => void>()
    const api: ThreeAdapterApi = {
      scene,
      camera,
      renderer,
      material(token, options) {
        // 未知 token 直接返回 null：不回落主题色，避免「写错 token 也能出图」
        if (typeof token !== 'string' || token.length === 0) return null
        const color = cfg.tokens?.[token]
        if (!color) return null
        const params: Record<string, unknown> = {
          color,
          roughness: cfg.material.roughness,
          metalness: cfg.material.metalness
        }
        // 可选档：主题登记了清漆/透射/IOR 才升级成物理材质（没登记就不出现在参数里）
        if (cfg.material.clearcoat !== null) params.clearcoat = cfg.material.clearcoat
        if (cfg.material.transmission !== null) params.transmission = cfg.material.transmission
        if (cfg.material.ior !== null) params.ior = cfg.material.ior
        if (options && options.emissive !== undefined) {
          if (typeof options.emissive !== 'string' || options.emissive.length === 0) return null
          const emissive = cfg.tokens?.[options.emissive]
          if (emissive === undefined || !/^#[0-9a-fA-F]{3,8}$/.test(emissive)) {
            // 自发光只接受「主题里的颜色 token」：字符串恰好不是色值时不猜
            win.console.error(
              '__renderSdk:material-token-missing ' +
                JSON.stringify({ instance: cfg.instancePath, token: options.emissive, field: 'emissive' })
            )
            return null
          }
          params.emissive = new THREE.Color(emissive)
        }
        if (options && options.map !== undefined) {
          // 贴图槽只接受受控加载器返回的对象；空值不静默当「无贴图」
          if (!options.map || typeof options.map !== 'object') return null
          params.map = options.map
        }
        const Ctor =
          params.clearcoat !== undefined || params.transmission !== undefined || params.ior !== undefined
            ? THREE.MeshPhysicalMaterial
            : THREE.MeshStandardMaterial
        // 受控可选档（自发光 / 贴图槽）的观测通道：只记录「真的从受控来源取到值」的那一次调用
        if (options && (options.emissive !== undefined || options.map !== undefined))
          win.console.info(
            '__renderSdk:material-options ' +
              JSON.stringify({
                instance: cfg.instancePath,
                token,
                emissive: options.emissive ?? null,
                map: options.map ? 1 : 0
              })
          )
        return new Ctor(params)
      },
      shader(spec) {
        // 受控着色：只接受「片段源码 + uniform 来源声明」这一种形态。
        // 任何一条不成立都返回 null——不回落默认外观，也不忽略写错的 uniform。
        if (!spec || typeof spec !== 'object') return null
        if (typeof spec.fragment !== 'string' || spec.fragment.trim().length === 0) return null
        if (spec.vertex !== undefined && (typeof spec.vertex !== 'string' || spec.vertex.trim().length === 0))
          return null
        const sources = spec.uniforms ?? {}
        const uniformsOut: Record<string, { value: unknown }> = {}
        for (const name of Object.keys(sources)) {
          // uniform 名限定 u 前缀 + 标识符：防止声明出与内置名冲突或不可寻址的键
          if (!/^u[A-Za-z0-9_]+$/.test(name)) return null
          const src = sources[name] as ShaderUniformSource
          if (!src || typeof src !== 'object') return null
          if (Object.keys(src).length !== 1) return null
          if ('token' in src) {
            const token = (src as { token: unknown }).token
            if (typeof token !== 'string' || token.length === 0) return null
            const raw = cfg.tokens?.[token]
            if (raw === undefined) {
              // 与 material() 同口径：未知 token 不回落主题色，也不静默当 0
              win.console.error(
                '__renderSdk:shader-token-missing ' + JSON.stringify({ instance: cfg.instancePath, token })
              )
              return null
            }
            uniformsOut[name] = { value: uniformValueFromToken(raw) }
          } else if ('frame' in src) {
            const scale = (src as { frame: unknown }).frame
            // 帧号派生值必须是有限数；裸数字形态（{ uK: 3 }）在这里就被拒了
            if (typeof scale !== 'number' || !Number.isFinite(scale)) return null
            uniformsOut[name] = { value: 0 }
            frameUniforms.push({ uniform: uniformsOut[name] as { value: number }, scale })
          } else {
            return null
          }
        }
        // 受控着色的观测通道：绑定了哪些 uniform（token / 帧号）可被真实渲染日志核对
        win.console.info(
          '__renderSdk:shader ' +
            JSON.stringify({ instance: cfg.instancePath, uniforms: Object.keys(uniformsOut).sort() })
        )
        return new THREE.ShaderMaterial({
          uniforms: uniformsOut,
          vertexShader: spec.vertex ?? SHADER_DEFAULT_VERT,
          fragmentShader: spec.fragment
        })
      },
      light(kind) {
        if (!KNOWN_LIGHT_KINDS.has(kind)) return null
        if (lights[kind]) return lights[kind]
        const spec = (cfg.light as Record<string, { intensity: number; color: string } | undefined>)[kind]
        const intensity = spec?.intensity ?? 1
        const color = spec?.color ?? '#ffffff'
        if (kind === 'ambient') {
          const l = new THREE.AmbientLight(color, intensity)
          lights[kind] = l
          scene.add(l)
          return l
        }
        const l = new THREE.DirectionalLight(color, intensity)
        const pos = kind === 'key' ? [3, 4, 5] : [-4, 2, -3]
        l.position.set(pos[0] as number, pos[1] as number, pos[2] as number)
        l.castShadow = kind === 'key' && cfg.shadows.enabled
        if (l.castShadow) {
          const shadow = l.shadow as Record<string, any>
          if (shadow.mapSize?.set) shadow.mapSize.set(cfg.shadows.mapSize, cfg.shadows.mapSize)
          shadow.radius = cfg.shadows.softness * 4
        }
        lights[kind] = l
        scene.add(l)
        return l
      },
      post(kind): Record<string, number> {
        if (!KNOWN_POST_KINDS.has(kind)) return {}
        if (kind === 'bloom')
          return {
            threshold: Number(brightUniforms.uThreshold!.value),
            strength: Number(compositeUniforms.uStrength!.value)
          }
        if (kind === 'grain') return { amount: Number(compositeUniforms.uGrain!.value) }
        if (kind === 'vignette') return { amount: Number(compositeUniforms.uVignette!.value) }
        if (kind === 'dof')
          return dof
            ? { aperture: dof.aperture, focus: dof.focus, range: dof.range }
            : { aperture: 0, focus: 0, range: 0 }
        // 观测：后处理链生效档位与趟数（不参与裁决）
        return { passes: cfg.post.enabled ? POST_PASS_COUNT : 1, dof: dof ? 1 : 0, enabled: cfg.post.enabled ? 1 : 0 }
      },
      /**
       * 三维盒体附件：组件给**显式世界盒**，运行时按实例的声明相机算切片投影。
       * 投影口径：透视相机沿 −Z 看原点（声明相机），切片平面取 volume.max[2]；
       * 相机轨移动时体积切片**不跟随**（挂载期算一次，边界写在这里，不静默跟随）。
       */
      attachBoxEffects(spec: BoxEffectSpec) {
        const cam = camera as unknown as { position: { z: number }; fov: number; far: number; near: number }
        const eyeZ = Number(cam.position?.z)
        const far = Number(cam.far)
        const near = Number(cam.near)
        const fov = Number(cam.fov)
        // 只有体积层消费切片投影：没有 volume 时原地画原生线网/遮挡，不算屏幕矩形。
        const sliceZ = spec.volume ? Number(spec.volume.max[2]) : null
        const halfH = sliceZ === null ? 0 : Math.tan((fov * Math.PI) / 360) * Math.max(eyeZ - sliceZ, 1e-6)
        const halfW = sliceZ === null ? 0 : halfH * (cfg.width / Math.max(cfg.height, 1))
        // 相机轨前提校验。投影矩形是按**当前这台相机**算一次的（挂载/声明期），
        // 相机轨一旦换了距离、视场角或方位角，这个矩形就对不上实际渲染的相机：
        //  - 视线方向不是 −Z（真实方向 = target − position；同轴任一点都算对齐）→ 切片与屏幕矩形
        //    不再对应（实测墨色 12727 → 22505 像素）；
        //  - 切片面落进近裁面 / 越过远裁面 → 切片求值为空、整帧 0 像素（静默失败）。
        // 前提不成立时按既有 E_BOX_EFFECTS 路径抛错，由宿主在出帧前拦下。
        // cameraPoses 由宿主按**本实例活动帧窗口**切好；没有相机轨时为 null，整段跳过。
        if (spec.volume && cameraPoses && cameraPoses.length > 0)
          assertBoxEffectsCameraPoses(spec, cameraPoses, far, { eyeZ, fov, near })
        // 没有体积层时 view 不参与绘制（box-effects 只在有 volume 时校验它）。
        const view: [number, number, number, number] = sliceZ === null ? [0, 0, 0, 0] : [-halfW, -halfH, halfW, halfH]
        const attached = attachBoxEffectsImpl(THREE as never, {
          ...spec,
          view,
          eyeZ,
          far
        })
        scene.add(attached.object)
        return attached
      },
      /**
       * 受控矢量原子层：声明 → 受控原子 → 受控栅格表面（SVG 光栅化）→ 可信纹理。
       * 走的是既有 vector surface 通道，不另写 SVG→three 几何转换器。
       */
      async vectorLayer(spec, clock) {
        const layer = await threeVectorLayer(
          THREE as never,
          prepareVector(spec, (token) => cfg.tokens?.[token] ?? null, clock)
        )
        const scale = spec.scale ?? 1
        const object = layer.object as {
          scale?: { set(x: number, y: number, z: number): void }
          position?: { set(x: number, y: number, z: number): void }
        }
        object.scale?.set(scale, scale, 1)
        if (spec.position) object.position?.set(spec.position[0], spec.position[1], spec.position[2])
        scene.add(layer.object)
        if (layer.update) updates.add(layer.update)
        return {
          object: layer.object,
          dispose() {
            if (layer.update) updates.delete(layer.update)
            scene.remove?.(layer.object)
            layer.dispose()
          }
        }
      },
      loadModel(url) {
        return track(
          new Promise((resolve, reject) => {
            new THREE.GLTFLoader().load(
              url,
              (gltf: { scene: unknown; animations?: unknown[] }) => resolve(gltf),
              undefined,
              (err: unknown) => reject(loadError('model', url, err))
            )
          })
        )
      },
      loadTexture(url, channel) {
        return track(
          new Promise((resolve, reject) => {
            new THREE.TextureLoader().load(
              url,
              (tex: any) => {
                // 通道决定色彩空间：颜色通道是 sRGB，数据通道保持线性
                tex.colorSpace =
                  channel === 'albedo' || channel === 'emissive' ? THREE.SRGBColorSpace : THREE.NoColorSpace
                tex.needsUpdate = true
                resolve(tex)
              },
              undefined,
              (err: unknown) => reject(loadError('texture', url, err))
            )
          })
        )
      },
      setEnvironment(url) {
        return track(
          new Promise((resolve, reject) => {
            new THREE.HDRLoader().load(
              url,
              (tex: any) => {
                tex.mapping = THREE.EquirectangularReflectionMapping
                const pmrem = new THREE.PMREMGenerator(renderer)
                const env = pmrem.fromEquirectangular(tex).texture
                pmrem.dispose()
                ;(scene as { environment?: unknown }).environment = env
                tex.dispose()
                resolve(env)
              },
              undefined,
              (err: unknown) => reject(loadError('environment', url, err))
            )
          })
        )
      },
      render(frameIndex?: number) {
        if (gl?.isContextLost()) throw new Error('E_GRAPHICS_CONTEXT_LOST: ' + cfg.instancePath)
        for (const update of updates) update(frameIndex ?? 0)
        frames++
        const f = typeof frameIndex === 'number' ? frameIndex : frames
        // 帧号派生的 uniform 只在 render 时刷新：组件不持有任何跨帧状态
        for (const u of frameUniforms) u.uniform.value = f * u.scale
        if (cfg.post.enabled) {
          compositeUniforms.uFrame!.value = f
          // 趟 0：场景 → 场景 target（全分辨率）
          renderer.setRenderTarget(target)
          renderer.render(scene, camera)
          // 趟 1：亮度提取（全分辨率 → 半分辨率 A）
          renderer.setRenderTarget(bloomA)
          renderer.render(brightScene, quadCamera)
          // 趟 2：横向模糊（A → B）
          blurUniforms.uScene!.value = bloomA.texture
          ;(blurUniforms.uDir!.value as { set(x: number, y: number): void }).set(halfTexel.x, 0)
          renderer.setRenderTarget(bloomB)
          renderer.render(blurScene, quadCamera)
          // 趟 3：纵向模糊（B → A）
          blurUniforms.uScene!.value = bloomB.texture
          ;(blurUniforms.uDir!.value as { set(x: number, y: number): void }).set(0, halfTexel.y)
          renderer.setRenderTarget(bloomA)
          renderer.render(blurScene, quadCamera)
          // 趟 4：合成 → 屏幕（屏幕永远是最后一次目标）
          renderer.setRenderTarget(null)
          renderer.render(compositeScene, quadCamera)
        } else {
          renderer.setRenderTarget(null)
          renderer.render(scene, camera)
        }
        sdk.renderCounts![cfg.instancePath] = (sdk.renderCounts![cfg.instancePath] ?? 0) + 1
      },
      dispose() {
        try {
          target.dispose()
          bloomA.dispose()
          bloomB.dispose()
          renderer.dispose()
        } catch {
          /* 释放失败不影响裁决；泄漏检测仍是 12.2 的盲区 */
        }
      }
    }
    return api
  }

  return { create }
}
