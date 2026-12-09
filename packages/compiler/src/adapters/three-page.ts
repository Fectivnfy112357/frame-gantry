import type { ThreeInstanceConfig } from './three.ts'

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
    shadowMap: Record<string, unknown>
    setPixelRatio(v: number): void
    setSize(w: number, h: number, updateStyle: boolean): void
    setClearColor(c: string, a?: number): void
    setRenderTarget(t: unknown): void
    render(scene: unknown, camera: unknown): void
    dispose(): void
  }
  Scene: new () => { children: unknown[]; background: unknown; add(o: unknown): void; remove?(o: unknown): void }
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
  /** 资产加载的观测通道：宿主把这里所有 Promise 并进 __ready（§3.4「所有资产加载」） */
  __renderSdkAssetLoads?: Array<Promise<unknown>>
}

/** 贴图色彩空间由材质通道声明，不由组件自己设（§3.5 / §3.6）。 */
export type TextureChannel = 'albedo' | 'emissive' | 'normal' | 'roughness' | 'metalness'

export interface ThreeAdapterApi {
  scene: unknown
  camera: unknown
  renderer: unknown
  /** 受控材质：只接受已声明 token；未知 token 返回 null（不回落默认色） */
  /** 受控材质：颜色取 token，粗糙度/金属度取 material.*（组件不传数字） */
  material(token: string): { params: Record<string, unknown> } | null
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
  dispose(): void
}

const POST_SHADER_VERT = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}'

/** 单趟近似 bloom（阈值 + 9 抽径向模糊）+ 暗角 + 颗粒；颗粒相位由帧号决定（可复现）。 */
const POST_SHADER_FRAG = [
  'precision highp float;',
  'varying vec2 vUv;',
  'uniform sampler2D uScene;',
  'uniform vec2 uTexel;',
  'uniform float uThreshold;',
  'uniform float uStrength;',
  'uniform float uGrain;',
  'uniform float uVignette;',
  'uniform float uFrame;',
  'void main(){',
  '  vec4 base = texture2D(uScene, vUv);',
  '  vec3 bloom = vec3(0.0);',
  '  for (int i = -1; i <= 1; i++) {',
  '    for (int j = -1; j <= 1; j++) {',
  '      vec2 o = uTexel * vec2(float(i) * 2.0, float(j) * 2.0);',
  '      vec3 s = texture2D(uScene, vUv + o).rgb;',
  '      float l = dot(s, vec3(0.2126, 0.7152, 0.0722));',
  '      bloom += s * smoothstep(uThreshold, uThreshold + 0.25, l);',
  '    }',
  '  }',
  '  bloom /= 9.0;',
  '  vec3 col = base.rgb + bloom * uStrength;',
  '  float d = distance(vUv, vec2(0.5));',
  '  col *= 1.0 - uVignette * smoothstep(0.25, 0.75, d);',
  '  float n = fract(sin(dot(vUv + uFrame * 0.6180339887, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
  '  col += n * uGrain;',
  '  col = clamp(col, 0.0, 1.0);',
  // 离屏 target 里是线性值；ShaderMaterial 不会自动套 outputColorSpace，
  // 不做这一步会把线性值直接写屏 → 整帧明显偏暗（实测首版均值 6/255，被 G18 判成黑场）。
  '  vec3 lo = col * 12.92;',
  '  vec3 hi = 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055;',
  '  col = mix(lo, hi, step(vec3(0.0031308), col));',
  '  gl_FragColor = vec4(col, 1.0);',
  '}'
].join('\n')

const KNOWN_LIGHT_KINDS = new Set(['key', 'fill', 'ambient'])
const KNOWN_POST_KINDS = new Set(['bloom', 'grain', 'vignette'])

export function installThreeRuntime(win: ThreeHostWindow): {
  create(el: any, cfg: ThreeInstanceConfig): ThreeAdapterApi
} {
  const THREE = win.THREE
  const sdk = (win.__renderSdk = win.__renderSdk ?? {})
  sdk.renderCounts = sdk.renderCounts ?? {}

  function create(el: any, cfg: ThreeInstanceConfig): ThreeAdapterApi {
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
      alpha: false,
      preserveDrawingBuffer: true
    })
    renderer.setPixelRatio(1)
    renderer.setSize(cfg.width, cfg.height, false)
    renderer.shadowMap.enabled = cfg.shadows.enabled
    renderer.shadowMap.type = THREE.PCFShadowMap

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(cfg.clearColor)

    const camera = new THREE.PerspectiveCamera(cfg.camera.fov, cfg.width / cfg.height, cfg.camera.near, cfg.camera.far)
    camera.position.set(cfg.camera.position[0], cfg.camera.position[1], cfg.camera.position[2])
    camera.lookAt(cfg.camera.lookAt[0], cfg.camera.lookAt[1], cfg.camera.lookAt[2])

    // 后处理：离屏 target + 全屏四边形；关闭时直渲屏幕
    // 不传 minFilter/magFilter：three 的默认值就是 LinearFilter，而传字符串会让
    // glTexParameteri 收到非法枚举（实测：SwiftShader 下报 GL_INVALID_ENUM 且采样全黑）。
    const target = new THREE.WebGLRenderTarget(cfg.width, cfg.height)
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const uniforms: Record<string, { value: unknown }> = {
      uScene: { value: target.texture },
      uTexel: { value: new THREE.Vector2(1 / cfg.width, 1 / cfg.height) },
      uThreshold: { value: cfg.post.bloom.threshold },
      uStrength: { value: cfg.post.bloom.strength },
      uGrain: { value: cfg.post.grain },
      uVignette: { value: cfg.post.vignette },
      uFrame: { value: 0 }
    }
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: POST_SHADER_VERT,
        fragmentShader: POST_SHADER_FRAG,
        depthTest: false,
        depthWrite: false
      })
    )
    const quadScene = new THREE.Scene()
    quadScene.add(quad)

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

    const api: ThreeAdapterApi = {
      scene,
      camera,
      renderer,
      material(token) {
        // 未知 token 直接返回 null：不回落主题色，避免「写错 token 也能出图」
        if (typeof token !== 'string' || token.length === 0) return null
        const color = cfg.tokens?.[token]
        if (!color) return null
        return new THREE.MeshStandardMaterial({
          color,
          roughness: cfg.material.roughness,
          metalness: cfg.material.metalness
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
          return { threshold: Number(uniforms.uThreshold!.value), strength: Number(uniforms.uStrength!.value) }
        if (kind === 'grain') return { amount: Number(uniforms.uGrain!.value) }
        return { amount: Number(uniforms.uVignette!.value) }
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
        frames++
        if (cfg.post.enabled) {
          uniforms.uFrame!.value = typeof frameIndex === 'number' ? frameIndex : frames
          renderer.setRenderTarget(target)
          renderer.render(scene, camera)
          renderer.setRenderTarget(null)
          renderer.render(quadScene, quadCamera)
        } else {
          renderer.setRenderTarget(null)
          renderer.render(scene, camera)
        }
        sdk.renderCounts![cfg.instancePath] = (sdk.renderCounts![cfg.instancePath] ?? 0) + 1
      },
      dispose() {
        try {
          target.dispose()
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
