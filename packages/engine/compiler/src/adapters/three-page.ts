import { mountOptics } from './optics.ts'
import { registerHostView, transitionInputs, transitionColor } from './transition.ts'
import { hasPaintAncestry, paintAncestry } from './paint-ancestry.ts'
import { snapshotDrawnBounds } from '@framegantry/scene3d/internal/drawn-bounds'
import { createSubmittedFocusHistory } from './focus-switch.ts'
import type { FocusHistoryMode } from './temporal.ts'
import {
  cameraDepthAttachment,
  cameraDrawStorage,
  cameraUsesFullRaster,
  sameCameraDrawStorage,
  separateCameraDrawStorage,
  sameCameraDepthAttachment,
  type CameraDepthAttachment
} from './camera-depth-attachment.ts'
import { emissivePass } from './emissive-pass.ts'
import { threeLayerEffects } from './three-layer-effects.ts'
import type { SpatialLayerEffect } from './layer-effects.ts'
import { createChannelLedger } from './channel-ledger.ts'
import { entityData, type EntityGroup } from './entity-data.ts'
import { bindPostTargets } from './post-targets.ts'
import { createSceneSampler, glassFragment } from './scene-sampling.ts'
import { reflectionPasses, type ReflectionSpec } from './planar-reflection.ts'
import { assertGraphicsContext, reportGraphics, cleanup } from './graphics.ts'
import { adoptedView, renderWithAdoptedView } from './adopted-view.ts'
import { bindDirectionalShadows } from '@framegantry/scene3d/internal/shadow-binding'
import { bindStudioLighting, type StudioLightingSpec } from './studio-lighting.ts'
import { mountLamps } from './lamp-stage.ts'
import { bindMedium } from './optical-medium.ts'
import { effectUse } from './effect-use.ts'
import { bindShader, type CustomShaderSpec } from './shader-bindings.ts'
export type { ShaderUniformSource, CustomShaderSpec } from './shader-bindings.ts'
import type { ThreeInstanceConfig } from './three.ts'
import { createColorWrites, type ColorWritePoint } from '@framegantry/authoring/internal'
import { ownDepthReduction } from './camera-depth-reduction.ts'
import type { ShotExposureIntent } from '../shot-exposure.ts'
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
type DrawMaterial = {
  transparent?: boolean
  opacity?: number
  blending?: number
  transmission?: number
  alphaToCoverage?: boolean
  side?: number
  depthTest?: boolean
  depthWrite?: boolean
  depthFunc?: number
  premultipliedAlpha?: boolean
  polygonOffset?: boolean
  stencilWrite?: boolean
  colorWrite?: boolean
  wireframe?: boolean
  displacementMap?: unknown
  isMeshStandardMaterial?: boolean
  isMeshPhysicalMaterial?: boolean
  onBeforeCompile?: unknown
}

/** The two canonical adjacent triangles cover a rectangle once, including their shared raster edge. */
function isSingleCoverageQuad(input: unknown, drawable: unknown): boolean {
  const geometry = input as {
    index?: { count: number; getX(i: number): number }
    attributes?: {
      position?: {
        count: number
        itemSize: number
        getX(i: number): number
        getY(i: number): number
        getZ(i: number): number
      }
    }
    morphAttributes?: object
    drawRange?: { start: number; count: number }
  }
  const mesh = drawable as {
    isMesh?: boolean
    isInstancedMesh?: boolean
    isSkinnedMesh?: boolean
    isBatchedMesh?: boolean
  }
  const pos = geometry?.attributes?.position
  const index = geometry?.index
  if (
    !mesh?.isMesh ||
    mesh.isInstancedMesh ||
    mesh.isSkinnedMesh ||
    mesh.isBatchedMesh ||
    !pos ||
    pos.count !== 4 ||
    pos.itemSize !== 3 ||
    index?.count !== 6 ||
    geometry.drawRange?.start !== 0 ||
    geometry.drawRange.count < 6 ||
    Object.keys(geometry.morphAttributes ?? {}).length
  )
    return false
  const [l, r, l2, r2] = [0, 1, 2, 3].map((i) => pos.getX(i))
  const [t, t2, b, b2] = [0, 1, 2, 3].map((i) => pos.getY(i))
  return (
    [l, r, t, b].every(Number.isFinite) &&
    l! < r! &&
    b! < t! &&
    l === l2 &&
    r === r2 &&
    t === t2 &&
    b === b2 &&
    [0, 1, 2, 3].every((i) => pos.getZ(i) === 0) &&
    [0, 2, 1, 2, 3, 1].every((v, i) => index.getX(i) === v)
  )
}

interface ThreeLike {
  NoBlending?: number
  NormalBlending?: number
  FrontSide?: number
  LessEqualDepth?: number
  Material?: { prototype: { onBeforeCompile: unknown } }

  WebGLRenderer: new (o: Record<string, unknown>) => {
    getContext?(): WebGL2RenderingContext
    outputColorSpace?: string
    renderBufferDirect?(
      camera: unknown,
      scene: unknown,
      geometry: unknown,
      material: DrawMaterial,
      object: unknown,
      group: unknown
    ): void
    debug?: {
      onShaderError?: (
        gl: WebGL2RenderingContext,
        program: WebGLProgram,
        vertex: WebGLShader,
        fragment: WebGLShader
      ) => void
    }
    shadowMap: Record<string, unknown>
    setPixelRatio(v: number): void
    setSize(w: number, h: number, updateStyle: boolean): void
    setClearColor(c: string, a?: number): void
    setRenderTarget(t: unknown): void
    getRenderTarget?(): unknown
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
    position: Vec3 & { x: number; y: number; z: number }
    projectionMatrix?: { elements: readonly number[] }
    matrixWorldInverse?: { elements: readonly number[] }
    lookAt(x: number, y: number, z: number): void
    rotateZ(angle: number): void
    fov: number
    copy(source: unknown, recursive: boolean): void
    updateProjectionMatrix(): void
    updateMatrixWorld(force?: boolean): void
  }
  OrthographicCamera: new (
    l: number,
    r: number,
    t: number,
    b: number,
    n: number,
    f: number
  ) => Omit<InstanceType<ThreeLike['PerspectiveCamera']>, 'fov'>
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
  /** 主视图的景深与接触遮蔽共用深度。 */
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
  __renderSdkScene3d?: { certifiesTerrainDiffuse(subject: unknown): boolean }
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
 * 标准材质档的可选参数。
 *
 * 两者都只接受**受控来源**：贴图必须是 `loadTexture` 返回的对象，自发光必须是主题 token 名。
 * 组件传色值或裸数字仍会被 LINT-THEME-006 拦；这里再把「未知 token」显式拒掉。
 */
export interface MaterialOptions {
  map?: unknown
  emissive?: string
}

/** Display-referred sRGB8, opaque coverage, top row first. Not an HDR scene buffer. */
export interface ThreeOpaqueExposureFrame {
  canvas: HTMLCanvasElement
  width: number
  height: number
  readRgba8(storage?: Uint8Array): Uint8Array
}

function deviceHostNow() {
  // The recorder replaces performance.now on the instance with film time.
  // Use the browser clock intrinsic only for diagnostics, never to evaluate the film.
  return Performance.prototype.now.call(performance)
}

interface PaintView {
  position: { x: number; y: number; z: number }
  clip?: { projection: readonly number[]; inverseWorld: readonly number[] }
}

export interface CameraPaintView {
  viewProjection: number[]
  referenceUp: [number, number, number]
  right: [number, number, number]
  up: [number, number, number]
}

type AdoptedSubjectFocus = {
  scope: string
  epochStartSeconds: number
  predecessorSeconds: number | null
  dof?: CameraPose['depthOfField']
  mark: {
    key: string
    cut: boolean
    subject: { instancePath: string; objectId: string; resultName: string } | null
    distance: number | null
    sourceSeconds: number
    bounds?: { objectId: string; seconds: number; min: readonly number[]; max: readonly number[] }
    pixel?: readonly [number, number]
  }
}
type SubjectFocusReader = {
  active(frame: number): boolean
  read(frame: number): AdoptedSubjectFocus
}
export interface ThreeAdapterApi {
  scene: unknown
  camera: unknown
  componentCamera: unknown
  optics?: ReturnType<typeof mountOptics>
  checkPathTracing(): void
  retainResource(resource: {
    dispose(): void
    addEventListener(type: 'dispose', listener: () => void): void
    removeEventListener(type: 'dispose', listener: () => void): void
  }): void
  ownsOpaqueUpload(): boolean
  onBeforePaintFromView(update: (view: PaintView) => void): void
  lockView(track?: CameraPose, fractional?: boolean, exposure?: ShotExposureIntent, absolute?: number): void
  renderer: unknown
  /** 受控材质：只接受已声明 token；未知 token 返回 null（不回落默认色） */
  /** 受控材质：颜色取 token，粗糙度/金属度取 material.*（组件不传数字） */
  material(token: string, options?: MaterialOptions): { params: Record<string, unknown> } | null
  multisample(samples: number): void
  entityGroup(spec: EntityGroup): void
  planarReflection(spec: ReflectionSpec): void
  shader(spec: CustomShaderSpec, theme?: Record<string, string>): unknown
  /** 受控灯光：kind ∈ key/fill/ambient；强度与颜色取 light.*；只有 key 投影 */
  light(kind: string): any
  studioLighting(spec: StudioLightingSpec): void
  registerFinish(mesh: any, slot: number, material: any, radius?: number): () => void
  /** 受控后处理参数：取值来自 post.*，返回实际生效值 */
  post(kind: string): Record<string, number>
  layerEffects(effects: readonly SpatialLayerEffect[], sources?: { emissive: readonly object[] }): void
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
  render(frameIndex?: number, absolute?: number, fps?: number, focusMode?: FocusHistoryMode): (() => void) | undefined
  hasAcceptedFocus(frame: number, scope: string): boolean
  acceptedFocusSubject(
    frame: number,
    scope: string
  ): { instancePath: string; objectId: string; resultName: string } | null | undefined
  cancelFocusAttempt(invalidate: boolean): void
  sceneExposureWrite(): Readonly<ShotExposureIntent & { frame: number }> | undefined
  colorWrite(): Readonly<ColorWritePoint & { applied: boolean }> | undefined
  /** The selected encoding route; a declaration alone is not an applied exposure or grade. */
  colorOutputWritePoint(): ColorWritePoint | undefined
  renderCameraWitness(frameIndex: number, absolute: number, fps: number): void
  provesCameraPaint(mesh: object, absolute: number, requireAncestry?: boolean): boolean
  cameraPaintSize(absolute: number): number
  cameraPaintMeshes(absolute: number): readonly object[] | null
  cameraPaintDepthBits(absolute: number): number | null
  cameraPaintDepthMaximum(
    absolute: number,
    rectangle: readonly [number, number, number, number],
    viewport: { width: number; height: number }
  ): number | null
  cameraPaintView(absolute: number): CameraPaintView | null
  worldView(absolute: number): (CameraPaintView & { width: number; height: number; draws: number }) | null
  cameraSubjectBounds(mesh: unknown): { min: readonly number[]; max: readonly number[] } | null
  /** Replaces render for this exposure sample. Never claims a previous render. */
  renderOpaqueExposure(frameIndex: number, absolute: number, fps: number): ThreeOpaqueExposureFrame | undefined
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
 * 固定顺序：场景 → 有发光输入才绘制半分辨率发光掩码 → 横向模糊与阈值 → 纵向模糊 → 合成
 * （泛光叠加 + 可选景深 + 暗角 + 颗粒 + 输出色彩空间）。
 * 每一趟只由「上一趟的 target + 主题参数 + 帧号」决定：没有噪声序列、没有时间累积，
 * 所以独立 seek 第 N 帧与顺序渲染第 N 帧仍然是同一个值（DET 口径不变）。
 */
const BLUR_FRAG = [
  'precision highp float;',
  'varying vec2 vUv;',
  'uniform sampler2D uScene;',
  'uniform vec2 uDir;',
  'uniform float uThreshold;',
  'uniform bool uThresholdSource;',
  'vec3 radiance(vec2 uv) {',
  '  vec3 color = texture2D(uScene, uv).rgb;',
  '  if (!uThresholdSource) return color;',
  '  float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));',
  '  return color * smoothstep(uThreshold, uThreshold + 0.25, luminance);',
  '}',
  'void main(){',
  '  vec3 acc = radiance(vUv) * 0.2270270270;',
  '  acc += (radiance(vUv + uDir * 1.3846153846) + radiance(vUv - uDir * 1.3846153846)) * 0.3162162162;',
  '  acc += (radiance(vUv + uDir * 3.2307692308) + radiance(vUv - uDir * 3.2307692308)) * 0.0702702703;',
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
  '#ifdef FG_TRANSITION',
  transitionInputs,
  '#endif',
  'uniform vec2 uTexel;',
  'uniform float uStrength;',
  'uniform float uSceneExposureGain;',
  'uniform bool uSceneExposureRegion;',
  'uniform vec4 uSceneExposureBounds;',
  'uniform float uGrain;',
  'uniform float uVignette;',
  'uniform float uFrame;',
  'uniform float uNear;',
  'uniform float uFar;',
  'uniform float uDofLimit;',
  'uniform float uDofNear;',
  'uniform float uDofFar;',
  'uniform float uDofScale;',
  'uniform float uOcclusion;',
  'uniform bool uCaptureAlpha;',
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
  '#ifdef FG_ORTHOGRAPHIC',
  '  return mix(uNear,uFar,d);',
  '#else',
  '  float z = d * 2.0 - 1.0;',
  '  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));',
  '#endif',
  '}',
  '#ifdef FG_GLASS',
  glassFragment,
  '#endif',
  'void main(){',
  '#ifdef FG_GLASS',
  '  vec4 base = sceneAt(vUv);',
  '#else',
  '  vec4 base = texture2D(uScene,vUv);',
  '#endif',
  '#ifdef FG_TRANSITION',
  transitionColor,
  '#endif',
  '  vec3 col = base.rgb;',
  // 只计入局部深度凹陷，忽略远景轮廓和透明背景。Bloom 不参与遮暗。
  '  if (uOcclusion > 0.0 && base.a > 0.0) {',
  '    float d = texture2D(uDepth, vUv).x;',
  '    float z=linearDepth(d);',
  '    if(d<1.0 && z>0.0){',
  '      float contact=0.0;',
  '      for(int i=0; i<4; ++i){',
  '        float angle=float(i)*0.7853981634;',
  '        vec2 off=vec2(cos(angle),sin(angle))*uTexel*3.0;',
  '        float a=linearDepth(texture2D(uDepth,vUv-off).x);',
  '        float b=linearDepth(texture2D(uDepth,vUv+off).x);',
  '        float delta=(z-0.5*(a+b))/z;',
  '        float separation=max(abs(a-z),abs(b-z))/z;',
  '        contact+=smoothstep(0.001,0.018,delta)*(1.0-smoothstep(0.04,0.1,separation));',
  '      }',
  '      col *= 1.0-uOcclusion*contact*0.25;',
  '    }',
  '  }',
  '#ifdef FG_BLOOM',
  '  if (uStrength != 0.0) col += texture2D(uBloom, vUv).rgb * uStrength;',
  '#endif',
  '  if (uDofScale > 0.0) {',
  '    float dist = linearDepth(texture2D(uDepth, vUv).x);',
  '    float coc = min(max(max(uDofNear-dist,dist-uDofFar),0.0)*uDofScale,uDofLimit);',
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
  // 透明层的离屏混合存的是预乘线性 RGB。非线性映射与 LUT 必须处理直色，
  // 编码后才按同一覆盖率预乘，交给浏览器的预乘画布。
  '  float alpha = uCaptureAlpha ? clamp(base.a,0.0,1.0) : 1.0;',
  '  if (alpha == 0.0) { gl_FragColor = vec4(0.0); return; }',
  '  float gain = uSceneExposureGain;',
  // Composite UV addresses the entire adopted output, before any CSS scaling or export resize.
  '  if (uSceneExposureRegion) {',
  '    vec2 uvTopLeft = vec2(vUv.x, 1.0 - vUv.y);',
  '    if (any(lessThan(uvTopLeft, uSceneExposureBounds.xy)) || any(greaterThanEqual(uvTopLeft, uSceneExposureBounds.zw))) gain = 1.0;',
  '  }',
  '  col = toneMapV1SceneExposure(col / alpha, gain);',
  '  col = linearToSrgbV1(col);',
  // 场景作用域调色：只作用在这一层编码后的值上（显示参考层在页面里，不经过这里）
  '  if (uLutOn > 0.5) col = lutSampleV1(col);',
  '  gl_FragColor = vec4(col * alpha, alpha);',
  '}'
].join('\n')

const KNOWN_LIGHT_KINDS = new Set(['key', 'fill', 'ambient'])
const KNOWN_POST_KINDS = new Set(['bloom', 'grain', 'vignette', 'dof', 'pipeline'])

/**
 * 统一渲染段的采样格：three 保持 1。
 * 渲染器仍是 `antialias:false`；改它要连带重定基线，不在本 phase 的开启范围。
 */
export const THREE_SUPERSAMPLE_N = 1

function sceneResources(root: any, imported = false) {
  const resources = new Set<any>()
  root?.traverse?.((o: any) => {
    if (o.isInstancedMesh || o.isBatchedMesh || (o.isLight && o.dispose)) resources.add(o)
    if (o.geometry && !o.isBatchedMesh) resources.add(o.geometry)
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m) continue
      resources.add(m)
      // 程序材质自行释放通道贴图。GLTF 外部纹理由加载器收集。
      if (imported) for (const v of Object.values(m)) if ((v as any)?.isTexture) resources.add(v)
    }
  })

  return resources
}

export function installThreeRuntime(win: ThreeHostWindow): {
  /**
   * `cameraPoses` 是宿主声明的相机轨逐帧位姿。
   * 它只在「组件声明了盒体效果」时被消费：盒体的切片投影按挂载期的相机算一次，
   * 相机轨一动就对不上——与其让画面静默变成空框，不如在出帧前按既有 E_BOX_EFFECTS 路径拒绝。
   * 没有相机轨时传 null，行为与今天逐位一致。
   */
  create(
    el: any,
    cfg: ThreeInstanceConfig,
    cameraPoses?: readonly CameraPose[] | null,
    focusReader?: SubjectFocusReader,
    depthWitness?: boolean,
    worldWitness?: boolean
  ): ThreeAdapterApi
} {
  // 组件可在挂载期间直接向场景添加对象。仅在释放时核对其余实例的实际引用，
  // 同时覆盖已加载但尚未加入场景的资产，不在采样热路径扫描场景。
  const owners = new Set<() => Set<unknown>>()
  const effectOwner = effectUse((row) => win.console.info('__renderSdk:effect-capacity ' + JSON.stringify(row)))
  let activeRenderer: unknown
  function unreferenced(resources: Iterable<any>) {
    const remaining = new Set(resources)
    for (const collect of owners) for (const item of collect()) remaining.delete(item)
    return [...remaining]
  }
  const THREE = win.THREE
  // Only the SceneDoc producer can certify its material/geometry pair.
  const certifiesTerrainDiffuse = win.__renderSdkScene3d?.certifiesTerrainDiffuse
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

  function create(
    el: any,
    cfg: ThreeInstanceConfig,
    cameraPoses?: readonly CameraPose[] | null,
    focusReader?: SubjectFocusReader,
    depthWitness = false,
    worldWitness = false
  ): ThreeAdapterApi {
    const capacity = effectOwner(cfg)
    const focusTrack = cfg.effects?.views.some((v) => !!v.focus)
    if (
      cfg.effects?.views.length &&
      (cfg.camera.orthographicHeight !== undefined || cameraPoses?.length || focusReader)
    )
      throw Error('E_SHOT_VIEW: competing or orthographic view ' + cfg.instancePath)
    if (focusTrack && (cfg.post.glass || !THREE.DepthTexture || cfg.captureAlpha))
      throw Error('E_SHOT_VIEW: incompatible focus ' + cfg.instancePath)
    const trackDof =
      focusTrack || !!focusReader || cameraPoses?.some((pose) => pose.depthOfField !== undefined) === true
    const orthographic = cfg.camera.orthographicHeight
    const { sampling, glass, occlusionRadius } = cfg.post
    const sampled = !!(sampling || glass || occlusionRadius)
    const perViewLens = sampled && !!(trackDof || cfg.post.dof?.aperture)
    if (
      orthographic !== undefined &&
      (!Number.isFinite(orthographic) ||
        orthographic <= 0 ||
        !(cfg.camera.near >= 0 && cfg.camera.far > cfg.camera.near && Number.isFinite(cfg.camera.far)) ||
        cameraPoses?.length ||
        trackDof ||
        cfg.post.dof?.aperture)
    )
      throw new Error('E_ORTHOGRAPHIC_CAMERA: invalid extents or perspective track/focus at ' + cfg.instancePath)
    if (
      sampled &&
      (!cfg.post.enabled ||
        THREE.HalfFloatType === undefined ||
        focusReader ||
        (perViewLens && (glass || !THREE.DepthTexture)) ||
        (cfg.post.occlusion && !occlusionRadius) ||
        (occlusionRadius && !cfg.post.occlusion))
    )
      throw new Error(
        'E_SCENE_SAMPLING: requires HDR, explicit occlusion radius and precomputed focus without refraction'
      )
    // 机位轨在编译主题后才可知。让景深读已遮蔽的颜色需要一张独立全幅暂存。
    if (perViewLens && occlusionRadius) {
      const bytes = cfg.width * cfg.height * 8 * (sampling ? 3 : 2)
      if (
        !Number.isSafeInteger(bytes) ||
        bytes > Number(cfg.tokens['sampling.maxScratchBytes'] ?? Number.MAX_SAFE_INTEGER)
      )
        throw new Error('E_SCENE_SAMPLING: insufficient lens scratch budget')
    }
    if (trackDof && !cfg.post.enabled)
      throw new Error('E_DOMAIN_CAMERA_FOCUS_PASS: no depth composite at ' + cfg.instancePath)
    const grade = cfg.grade
    if (grade && (!cfg.post.enabled || !THREE.DataTexture))
      throw new Error('E_GRADE_SCENE_PASS: no scene composite texture write at ' + cfg.instancePath)
    // Exposure and an optional display-domain LUT are ordered inside one
    // shader submission, not separate owners of the scene's color output.
    // Preserve the existing LUT receipt id when a LUT owns this pass.
    const colorWrites = createColorWrites()
    const sceneColorPoint: ColorWritePoint = {
      id: cfg.instancePath + (grade ? '/scene-lut' : '/scene-exposure'),
      scope: 'scene',
      stage: 'composite-pass',
      colorSpaceAfter: 'srgb'
    }
    let gradeReceipt: ReturnType<ThreeAdapterApi['colorWrite']>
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
      premultipliedAlpha: true,
      preserveDrawingBuffer: true
    })
    // Three BufferAttribute callbacks are shared across graphics contexts.
    // Bind upload evidence to the actual renderer, including nested passes.
    const drawOwned = renderer.render.bind(renderer)
    renderer.render = (...args) => {
      const previous = activeRenderer
      activeRenderer = renderer
      try {
        drawOwned(...args)
      } finally {
        activeRenderer = previous
      }
    }
    const gl = renderer.getContext?.()
    reportGraphics(gl, cfg.instancePath, win.console)
    if (renderer.debug)
      renderer.debug.onShaderError = (ctx, program, vertex, fragment) => {
        const detail = [ctx.getProgramInfoLog(program), ctx.getShaderInfoLog(vertex), ctx.getShaderInfoLog(fragment)]
          .filter(Boolean)
          .join(' ')
        throw Object.assign(new Error(cfg.instancePath + ' ' + detail), { code: 'E_SHADER_LINK' })
      }
    renderer.setPixelRatio(1)
    renderer.setSize(cfg.width, cfg.height, false)
    // 合成趟自己映射（离屏 target 里的材质若再被 renderer 映射一次就成了两次）；
    // 直渲趟没有合成趟，只能由 renderer 接 v1。缺 CustomToneMapping 时留 'none'，不冒充已映射。
    if (!cfg.post.enabled && materialToneMapping !== undefined) renderer.toneMapping = materialToneMapping
    if (cfg.post.enabled) colorWrites.register(sceneColorPoint)
    else if (
      materialToneMapping !== undefined &&
      renderer.toneMapping === materialToneMapping &&
      renderer.outputColorSpace === 'srgb'
    )
      colorWrites.register({
        id: cfg.instancePath + '/material-tone',
        scope: 'scene',
        stage: 'material-pass',
        colorSpaceAfter: 'srgb'
      })
    win.console.info(
      '__renderSdk:color-v1 ' +
        JSON.stringify({
          instance: cfg.instancePath,
          version: COLOR_V1.version,
          domain: 'linear-bt709-d65',
          transfer: 'srgb',
          sceneMap:
            colorWrites.writer('scene')?.stage === 'material-pass'
              ? 'material'
              : cfg.post.enabled
                ? 'composite'
                : 'none',
          targetType: THREE.HalfFloatType === undefined ? 'unorm8' : 'half-float',
          grade: grade ? 'scene:' + grade.dim : 'none'
        })
    )
    renderer.shadowMap.enabled = cfg.shadows.enabled
    renderer.shadowMap.type = THREE.PCFShadowMap

    const scene = new THREE.Scene()
    registerHostView(scene)
    const shadows = bindDirectionalShadows(THREE, scene)
    // 透明捕获不写 scene.background：它就是被烘进这一块的主题底色。清屏 alpha 置 0，
    // 这一块只交出几何体的覆盖，背景交给 backdrop 层——这是「独立调色」成立的前提。
    // 不透明捕获（缺省）逐位不变：底色照旧由 scene.background 烘进来。
    if (cfg.captureAlpha === true)
      (renderer as unknown as { setClearColor(c: unknown, a: number): void }).setClearColor(0x000000, 0)
    else scene.background = new THREE.Color(cfg.clearColor)

    function makeCamera() {
      const halfH = (orthographic ?? 0) / 2
      const halfW = halfH * (cfg.width / cfg.height)
      const cam =
        orthographic === undefined
          ? new THREE.PerspectiveCamera(cfg.camera.fov, cfg.width / cfg.height, cfg.camera.near, cfg.camera.far)
          : new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, cfg.camera.near, cfg.camera.far)
      cam.position.set(cfg.camera.position[0], cfg.camera.position[1], cfg.camera.position[2])
      cam.lookAt(cfg.camera.lookAt[0], cfg.camera.lookAt[1], cfg.camera.lookAt[2])
      return cam
    }
    // 组件写候选机位；主视图、镜像与投影使用宿主提交的机位。
    const camera = makeCamera()
    const componentCamera = makeCamera()
    const optics = cfg.effects
      ? mountOptics(THREE, scene, componentCamera, cfg, capacity?.add, { renderer, select: selectTarget })
      : undefined
    const trackCameraDefaults = makeCamera()
    const finalView = adoptedView(camera, cfg.instancePath)

    // 多趟后处理：场景 target + 半分辨率泛光两级缓冲 + 合成趟；关闭时直渲屏幕
    // 不传 minFilter/magFilter：three 的默认值就是 LinearFilter，而传字符串会让
    // glTexParameteri 收到非法枚举（实测：SwiftShader 下报 GL_INVALID_ENUM 且采样全黑）。
    const halfW = Math.max(1, Math.floor(cfg.width / 2))
    const halfH = Math.max(1, Math.floor(cfg.height / 2))
    const bloom = cfg.post.enabled && cfg.post.bloom.strength !== 0
    const passes = cfg.post.enabled
      ? (bloom ? 5 : 2) +
        (sampling ? 2 * sampling.count - 1 : occlusionRadius ? 1 : 0) +
        (perViewLens && occlusionRadius ? (sampling?.count ?? 1) : 0) +
        (glass ? (glass.radius ? 3 : 1) : 0)
      : 1
    const dof = cfg.post.enabled && cfg.post.dof?.aperture ? cfg.post.dof : null
    const occlusion = cfg.post.enabled ? (cfg.post.occlusion ?? 0) : 0
    const needsDepth =
      trackDof ||
      !!dof ||
      occlusion > 0 ||
      (depthWitness && cfg.post.enabled) ||
      !!cfg.effects?.cuts.some((c) => c.kind === 'portal')
    // The existing theme settings describe a symmetric in-focus span with a
    // max blur. Convert to the shared interval once, without changing that look.
    const themeDepth = dof
      ? {
          near: dof.focus - Math.max(dof.range, 0.0001),
          far: dof.focus + Math.max(dof.range, 0.0001),
          cocScale: dof.aperture / Math.max(dof.range, 0.0001),
          limit: dof.aperture
        }
      : { near: 0, far: 0, cocScale: 0, limit: 0 }
    let focus: CameraPose['depthOfField']
    const sampleLens = { ...themeDepth }
    function applyFocus(value: CameraPose['depthOfField']) {
      const depth = value ?? themeDepth
      compositeUniforms.uDofNear!.value = depth.near
      compositeUniforms.uDofFar!.value = depth.far
      compositeUniforms.uDofScale!.value = perViewLens ? 0 : depth.cocScale
      if (perViewLens) Object.assign(sampleLens, depth, { limit: value ? 1 : themeDepth.limit })
      compositeUniforms.uDofLimit!.value = value ? 1 : themeDepth.limit
    }

    const shaders = new Set<any>()
    // 中间目标必须是半浮点：8 位 target 会在合成趟之前把 >1 的线性值夹断，
    // 那等于「编码端夹断冒充映射」——映射函数的 HDR 分支永远走不到（实测 gray-y2 被拉到 188 而不是 213）。
    const hdrOptions = THREE.HalfFloatType === undefined ? undefined : { type: THREE.HalfFloatType }
    const rt = (w: number, h: number, extra?: Record<string, unknown>): any => {
      const o = extra ?? hdrOptions
      return o === undefined ? new THREE.WebGLRenderTarget(w, h) : new THREE.WebGLRenderTarget(w, h, o)
    }
    let multisampleCount = 0
    // Non-owning pointer for a direct draw witness; the ledger retains the output.
    let activePostScene: any
    let activeFrame = -1
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const quadGeo = cfg.post.enabled ? new THREE.PlaneGeometry(2, 2) : null
    let depthReduction: ReturnType<typeof ownDepthReduction> | undefined

    function pass(uniforms: Record<string, { value: unknown }>, fragment: string): any {
      if (!cfg.post.enabled) return
      const s = new THREE.Scene()
      const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: POST_SHADER_VERT,
        fragmentShader: fragment,
        depthTest: false,
        depthWrite: false
      })
      shaders.add(material)
      s.add(new THREE.Mesh(quadGeo, material))
      return s
    }

    // The horizontal read thresholds actual emitted radiance; the vertical read only blurs.
    const blurUniforms: Record<string, { value: unknown }> = {
      uScene: { value: null },
      uDir: { value: new THREE.Vector2(0, 0) },
      uThreshold: { value: cfg.post.bloom.threshold },
      uThresholdSource: { value: false }
    }
    // 场景作用域调色：LUT 作为数据纹理（不做色彩空间转换），缺省 1×1 占位 + uLutOn=0
    let lutTexture: unknown = null
    if (grade) {
      const d = grade.dim
      const rgba = new Uint8Array(d * d * d * 4)
      for (let b = 0; b < d; b++)
        for (let g = 0; g < d; g++)
          for (let r = 0; r < d; r++) {
            const src = ((b * d + g) * d + r) * 3
            const dst = (g * d * d + b * d + r) * 4
            rgba[dst] = grade.entries[src] as number
            rgba[dst + 1] = grade.entries[src + 1] as number
            rgba[dst + 2] = grade.entries[src + 2] as number
            rgba[dst + 3] = 255
          }
      const tex = new THREE.DataTexture!(rgba, d * d, d, THREE.RGBAFormat)
      tex.magFilter = THREE.NearestFilter
      tex.minFilter = THREE.NearestFilter
      if (THREE.NoColorSpace !== undefined) tex.colorSpace = THREE.NoColorSpace
      tex.flipY = false
      tex.needsUpdate = true
      lutTexture = tex
    } else if (cfg.post.enabled && THREE.DataTexture) {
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
      ...optics?.transition?.uniforms,
      uScene: { value: null },
      uBloom: { value: null },
      uDepth: { value: null },
      uOcclusion: { value: occlusionRadius ? 0 : occlusion },
      uCaptureAlpha: { value: cfg.captureAlpha === true },
      uTexel: { value: new THREE.Vector2(1 / cfg.width, 1 / cfg.height) },
      uStrength: { value: cfg.post.bloom.strength },
      uSceneExposureGain: { value: 1 },
      uSceneExposureRegion: { value: false },
      uSceneExposureBounds: { value: [0, 0, 0, 0] },
      uGrain: { value: cfg.post.grain },
      uVignette: { value: cfg.post.vignette },
      uFrame: { value: 0 },
      uNear: { value: cfg.camera.near },
      uFar: { value: cfg.camera.far },
      uDofNear: { value: themeDepth.near },
      uDofFar: { value: themeDepth.far },
      uDofScale: { value: themeDepth.cocScale },
      uDofLimit: { value: themeDepth.limit },
      uLut: { value: lutTexture },
      uLutDim: { value: grade ? grade.dim : 2 },
      uLutOn: { value: grade ? 1 : 0 }
    }
    const blurScene = bloom && pass(blurUniforms, BLUR_FRAG)
    const sceneSampler = sampled
      ? createSceneSampler(cfg, {
          T: THREE,
          scene,
          select: selectTarget,
          draw: (s) => renderer.render(s, quadCamera),
          pass,
          lens: perViewLens ? sampleLens : undefined,
          composite: compositeUniforms
        })
      : undefined
    let integrated: unknown
    const compositeScene = pass(
      compositeUniforms,
      (bloom ? '#define FG_BLOOM\n' : '') +
        (orthographic ? '#define FG_ORTHOGRAPHIC\n' : '') +
        (glass ? '#define FG_GLASS\n' : '') +
        (optics?.transition ? '#define FG_TRANSITION\n' : '') +
        COMPOSITE_FRAG
    )
    const halfTexel = new THREE.Vector2(1 / halfW, 1 / halfH) as { x: number; y: number }
    const drawView = (view: any) =>
      renderWithAdoptedView(THREE, scene, view, cfg.instancePath, finalView.read, () => renderer.render(scene, view))
    const emission = bloom ? emissivePass(THREE, scene, renderer, cfg.instancePath) : undefined
    let localLayer: ReturnType<typeof threeLayerEffects> | undefined
    let localLayerDeclared = false
    let localEmission: ReturnType<typeof emissivePass> | undefined
    let localMarkers: readonly object[] = []
    let firstDraw = false
    const layerError = (reason: string) =>
      Object.assign(new Error(cfg.instancePath + '/Three layer: ' + reason), { code: 'E_DOMAIN_LAYER_EFFECT' })
    function requireLayerEmitters() {
      for (const marker of localMarkers as readonly any[]) {
        let parent = marker
        while (parent && parent !== scene) parent = parent.parent
        const materials = Array.isArray(marker.material) ? marker.material : [marker.material]
        if (!parent || !materials.some((m: any) => m?.isMeshStandardMaterial === true && m.emissive?.isColor))
          throw layerError('emissive source must be an adopted native mesh of this layer with an emissive material')
      }
    }
    let drawingEmission = false
    const channels = createChannelLedger()
    let renderAttempt = 0
    let shaderSequence = 0
    const mirrors = reflectionPasses(
      THREE,
      renderer,
      scene,
      camera,
      cfg.width,
      cfg.height,
      drawView,
      channels,
      cfg.instancePath
    )
    const entities = entityData(THREE, scene, cfg.instancePath, channels, gl)
    const bindings = new Set<ReturnType<typeof bindShader>>()
    const textures = new Map<unknown, TextureChannel>()
    const owned = new Set<any>()
    const releasedShaders = new WeakSet<object>()
    const collect = () => new Set([...sceneResources(scene), ...owned, ...textures.keys(), ...shaders])
    const checked = new WeakSet<object>()
    function selectTarget(output: object, name: string) {
      renderer.setRenderTarget(output)
      if (gl && !checked.has(output)) {
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Object.assign(new Error(cfg.instancePath + ' ' + name), { code: 'E_GRAPHICS_FRAMEBUFFER' })
        checked.add(output)
      }
    }

    const shaft = cfg.effects?.lamps.some((l) => l.kind === 'shaft')
    const makeMedium = (kind: 'screen' | 'shaft') =>
      bindMedium(
        {
          T: THREE,
          renderer,
          cfg,
          ledger: channels,
          select: selectTarget,
          pass,
          draw: (s) => renderer.render(s, quadCamera)
        },
        kind
      )
    let medium = shaft ? makeMedium('shaft') : undefined
    const post = cfg.post.enabled
      ? bindPostTargets<any>({
          ledger: channels,
          instance: cfg.instancePath,
          size: { width: cfg.width, height: cfg.height },
          ...(bloom ? { bloomSize: { width: halfW, height: halfH } } : {}),
          needsDepth,
          allocate({ width, height }, depth) {
            if (!depth && !medium) return rt(width, height)
            const attachment = new THREE.DepthTexture(width, height)
            try {
              return rt(width, height, { ...(hdrOptions ?? {}), depthTexture: attachment })
            } catch (error) {
              ;(attachment as { dispose(): void }).dispose()
              throw error
            }
          },
          drawScene(target) {
            activePostScene = target
            try {
              if (multisampleCount) target.samples = multisampleCount
              const paint = (view: any) => {
                if (sampling?.sun) shadows.update(view, renderer.shadowMap.enabled === true)
                const paintLayer = () =>
                  localEmission
                    ? localEmission.adoptMain(view, target, () => renderMainView(view, activeFrame))
                    : renderMainView(view, activeFrame)
                if (emission) {
                  emission.adoptMain(view, target, paintLayer)
                  if (sampling && emission.hasSource())
                    throw new Error('E_SCENE_SAMPLING: multiple scene samples cannot share one bloom source')
                } else paintLayer()
              }
              integrated = undefined
              if (sceneSampler) integrated = sceneSampler.render(target, finalView.read(), lights.key, paint)
              else {
                selectTarget(target, 'main')
                paint(finalView.read())
              }
            } finally {
              activePostScene = undefined
            }
          },
          hasBloomSource() {
            if (emission?.hasSource()) return true
            emission?.releaseUnused()
            return false
          },
          drawBloom({ a, b }) {
            selectTarget(a, 'bloom-a')
            drawingEmission = true
            try {
              const view = finalView.read()
              emission!.draw(view, a, () => drawView(view))
            } finally {
              drawingEmission = false
            }
            blurUniforms.uScene!.value = a.texture
            blurUniforms.uThresholdSource!.value = true
            ;(blurUniforms.uDir!.value as { set(x: number, y: number): void }).set(halfTexel.x, 0)
            selectTarget(b, 'bloom-b')
            renderer.render(blurScene, quadCamera)
            blurUniforms.uThresholdSource!.value = false
            blurUniforms.uScene!.value = b.texture
            ;(blurUniforms.uDir!.value as { set(x: number, y: number): void }).set(0, halfTexel.y)
            selectTarget(a, 'bloom-a')
            renderer.render(blurScene, quadCamera)
          }
        })
      : null

    let disposed = false
    let exposureFrame: ThreeOpaqueExposureFrame | undefined
    let sceneExposure: ShotExposureIntent | undefined
    let sceneExposureReceipt: Readonly<ShotExposureIntent & { frame: number }> | undefined

    // 后处理链的观测通道：只在建实例时写一行（真实渲染链路里「多趟是否生效」可被断言，
    // 不靠读源码猜）。不参与任何裁决。
    if (needsDepth)
      win.console.info(
        '__renderSdk:depth ' +
          JSON.stringify({
            instance: cfg.instancePath,
            view: 'main',
            consumers: [...(dof || trackDof ? ['dof'] : []), ...(occlusion > 0 ? ['occlusion'] : [])]
          })
      )
    if (cfg.post.enabled)
      win.console.info(
        '__renderSdk:post-pipeline ' + JSON.stringify({ instance: cfg.instancePath, passes, dof: dof ? 1 : 0 })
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

    // 受控灯光登记表：组件只能拿到这里创建出来的灯
    const lights: Record<string, any> = {}
    const lamps = cfg.effects?.lamps.length && optics ? mountLamps(THREE, scene, cfg, optics) : undefined
    const finishes = new Map<any, { mesh: any; slot: number; material: any; radius?: number }>()
    let studio: ReturnType<typeof bindStudioLighting> | undefined
    function refuseMixedStudio() {
      throw Object.assign(
        new Error('E_DOMAIN_STUDIO_INTENT: ' + cfg.instancePath + ': studio and manual key/fill cannot share a mount'),
        { code: 'E_DOMAIN_STUDIO_INTENT' }
      )
    }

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

    function ensureLive() {
      assertGraphicsContext(gl, disposed, cfg.instancePath)
    }
    const updates = new Set<(frame: number) => void>()
    const viewUpdates = new Set<(view: PaintView) => void>()
    const sampledVolumeChecks = new Set<(pose: CameraPose) => void>()
    function cameraPaintState(mesh: any, material: any) {
      return [
        mesh.name,
        mesh.geometry,
        material,
        mesh.geometry?.index,
        mesh.geometry?.attributes.position,
        mesh.geometry?.drawRange.start,
        mesh.geometry?.drawRange.count,
        material.constructor,
        material.visible,
        material.side,
        material.depthTest,
        material.depthWrite,
        material.depthFunc,
        material.colorWrite,
        material.transparent,
        material.opacity,
        material.wireframe,
        material.vertexColors,
        material.alphaTest,
        material.alphaHash,
        material.alphaToCoverage,
        material.map,
        material.alphaMap,
        material.clippingPlanes,
        material.clippingPlanes?.length,
        material.polygonOffset,
        material.stencilWrite,
        material.blending,
        material.onBeforeCompile,
        ...mesh.matrixWorld.elements,
        ...(camera.projectionMatrix?.elements ?? []),
        ...(camera.matrixWorldInverse?.elements ?? [])
      ]
    }
    let worldPaint: { absolute: number; viewKey: string; view: CameraPaintView; draws: number } | undefined
    let cameraPaint:
      | {
          absolute: number
          draws: WeakMap<object, readonly unknown[]>
          meshes: readonly object[] | null
          ancestry: WeakMap<object, NonNullable<ReturnType<typeof paintAncestry>>>
          size: number
          view: CameraPaintView
          viewKey: string
          depthBits: number | null
          maximumDepth?: (rectangle: readonly [number, number, number, number]) => number | null
        }
      | undefined
    function measurePaintView(): CameraPaintView | null {
      const witnessed = camera as typeof camera & {
        matrixWorld?: { elements: readonly number[] }
        up?: { x: number; y: number; z: number }
      }
      const world = witnessed.matrixWorld?.elements
      const projection = witnessed.projectionMatrix?.elements
      const inverse = witnessed.matrixWorldInverse?.elements
      if (
        !world ||
        !projection ||
        !inverse ||
        !witnessed.up ||
        [world, projection, inverse].some((matrix) => matrix.length !== 16 || !matrix.every(Number.isFinite))
      )
        return null
      const viewProjection = Array.from({ length: 16 }, (_, i) => {
        const column = i - (i % 4)
        const row = i % 4
        return (
          projection[row]! * inverse[column]! +
          projection[4 + row]! * inverse[column + 1]! +
          projection[8 + row]! * inverse[column + 2]! +
          projection[12 + row]! * inverse[column + 3]!
        )
      })
      return {
        viewProjection,
        referenceUp: [witnessed.up.x, witnessed.up.y, witnessed.up.z],
        right: world.slice(0, 3) as CameraPaintView['right'],
        up: world.slice(4, 7) as CameraPaintView['up']
      }
    }
    const paintViewKey = (view: CameraPaintView | null) =>
      view && JSON.stringify([view.viewProjection, view.referenceUp, view.right, view.up, (camera as any).layers.mask])
    const focusHistory = focusReader && createSubmittedFocusHistory()
    let witnessFrame: number | undefined
    let focusFrame: number | undefined
    function renderMainView(view: unknown, absolute: number) {
      if (!localLayer && !sceneSampler && (worldWitness || witnessFrame === absolute || focusFrame === absolute))
        recordMainPaint(absolute, () => drawView(view))
      else drawView(view)
    }
    function recordMainPaint(absolute: number, submit: () => void) {
      const draw = renderer.renderBufferDirect
      const draws = new WeakMap<object, readonly unknown[]>()
      const meshes: object[] = []
      const ancestry = new WeakMap<object, NonNullable<ReturnType<typeof paintAncestry>>>()
      const info = (renderer as { info?: { render: { calls: number } } }).info
      if (typeof draw !== 'function' || !info || !gl) {
        submit()
        return
      }
      const mainStorage = cameraDrawStorage(gl)
      const witnessedTarget = activePostScene
      const attachmentTexture = witnessedTarget?.depthTexture
      const three = THREE as any
      const drawRenderer = renderer as any
      const callbacks = three.Object3D?.prototype
      const sceneState = scene as any
      let depthWriters =
        !!witnessedTarget &&
        !!attachmentTexture &&
        !!mainStorage?.depth &&
        !bloom &&
        !dof &&
        !focus &&
        // The main attachment is read before applying this frame’s adopted focus.
        occlusion === 0 &&
        witnessedTarget.width === cfg.width &&
        witnessedTarget.height === cfg.height &&
        witnessedTarget.samples === 0 &&
        sceneState.onBeforeRender === callbacks?.onBeforeRender &&
        sceneState.onAfterRender === callbacks?.onAfterRender &&
        !sceneState.overrideMaterial &&
        !scene.background &&
        !drawRenderer.localClippingEnabled &&
        !drawRenderer.clippingPlanes?.length &&
        (gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ?? 0) >= 23
      let supported = Boolean(mainStorage)
      let singleDraw = true
      let meshInventory = true
      let size = 0
      let firstMainView: string | undefined
      const attachment: { main: CameraDepthAttachment | null; valid: boolean } = { main: null, valid: true }
      renderer.renderBufferDirect = function (...args) {
        const [view, drawScene, geometry, material, drawable, group] = args
        const object = drawable as { isMesh?: boolean; geometry?: unknown } | undefined
        // 透射预趟使用同一相机和场景，写入独立颜色与深度。仅其后的主目标绘制计入世界视图。
        const auxiliary =
          worldWitness &&
          view === camera &&
          drawScene === scene &&
          renderer.getRenderTarget?.() !== (witnessedTarget ?? null)
        if (auxiliary) singleDraw = false
        const inMain = !drawingEmission && !auxiliary && view === camera && drawScene === scene
        if (inMain && !object?.isMesh) meshInventory = false
        const main = inMain && object?.isMesh
        function checkDrawStorage() {
          if (!mainStorage || !gl) return false
          const observed = cameraDrawStorage(gl)
          return Boolean(
            observed &&
            (inMain ? sameCameraDrawStorage(mainStorage, observed) : separateCameraDrawStorage(mainStorage, observed))
          )
        }
        if (!checkDrawStorage()) supported = false
        if (inMain && gl && !cameraUsesFullRaster(gl, cfg.width, cfg.height)) supported = false
        if (inMain && depthWriters && gl) {
          const mesh = object as any
          const writer = material as any
          depthWriters = Boolean(
            main &&
            !group &&
            mesh.onBeforeRender === callbacks.onBeforeRender &&
            mesh.onAfterRender === callbacks.onAfterRender &&
            !mesh.isBatchedMesh &&
            !mesh.isInstancedMesh &&
            writer?.constructor === three.MeshBasicMaterial &&
            writer.onBeforeCompile === three.Material.prototype.onBeforeCompile &&
            writer.visible &&
            writer.colorWrite &&
            writer.depthWrite &&
            writer.depthTest &&
            writer.depthFunc === three.LessEqualDepth &&
            writer.blending === three.NormalBlending &&
            !writer.transparent &&
            !writer.wireframe &&
            writer.opacity === 1 &&
            !writer.alphaTest &&
            !writer.map &&
            !writer.alphaMap &&
            !writer.alphaHash &&
            !writer.alphaToCoverage &&
            !writer.stencilWrite &&
            !writer.polygonOffset &&
            !writer.clippingPlanes?.length
          )
        }
        const before = main && cameraPaintState(object, material)
        const parents = main && focusFrame === absolute && paintAncestry(object as any, scene as any)
        if (main) {
          const key = paintViewKey(measurePaintView())
          if (firstMainView !== undefined && firstMainView !== key) supported = false
          if (!key) supported = false
          else firstMainView = key
          // Reflections and emission are excluded above. Only sample the
          // main draw's own bound target, before post effects or resolve.
          const target = renderer.getRenderTarget?.()
          const depth =
            target === (activePostScene ?? null) && (!post || (activePostScene && activePostScene.samples === 0))
              ? cameraDepthAttachment(gl, Boolean(target))
              : null
          if (!depth || (attachment.main && !sameCameraDepthAttachment(attachment.main, depth)))
            attachment.valid = false
          else attachment.main = depth
        }
        const count = info.render.calls
        draw.apply(this, args)
        if (!checkDrawStorage()) supported = false
        if (!main || !object) return
        if (!gl || !cameraUsesFullRaster(gl, cfg.width, cfg.height)) supported = false
        if (group || draws.has(object)) singleDraw = false
        if (
          !before ||
          geometry !== object.geometry ||
          info.render.calls !== count + 1 ||
          !cameraPaintState(object, material).every((value, i) => Object.is(value, before[i]))
        ) {
          supported = false
        } else {
          draws.set(object, before)
          if (focusFrame === absolute) {
            if (parents && hasPaintAncestry(object as any, scene as any, parents)) ancestry.set(object, parents)
            else meshInventory = false
          }
          meshes.push(object)
          size++
        }
      }
      try {
        submit()
        const submitted = measurePaintView()
        const finalStorage = cameraDrawStorage(gl)
        if (!mainStorage || !finalStorage || !sameCameraDrawStorage(mainStorage, finalStorage)) supported = false
        const submittedKey = paintViewKey(submitted)
        // 多材质组可以证明共同使用的机位，不能据此签发逐网格的唯一绘制或可见性证明。
        if (
          worldWitness &&
          supported &&
          submitted &&
          submittedKey &&
          firstMainView === submittedKey &&
          size &&
          attachment.valid &&
          attachment.main
        )
          worldPaint = { absolute, viewKey: submittedKey, view: submitted, draws: size }
        if (singleDraw && supported && submitted && submittedKey && firstMainView === submittedKey)
          cameraPaint = {
            absolute,
            draws,
            meshes: meshInventory ? meshes : null,
            ancestry,
            size,
            view: submitted,
            viewKey: submittedKey,
            depthBits: attachment.valid ? (attachment.main?.bits ?? null) : null,
            maximumDepth:
              depthWriters && attachment.valid && attachment.main && mainStorage
                ? (rectangle) => {
                    const [x, y, width, height] = rectangle
                    if (!quadGeo || witnessedTarget.depthTexture !== attachmentTexture) return null
                    if (
                      !gl ||
                      !rectangle.every(Number.isSafeInteger) ||
                      x < 0 ||
                      y < 0 ||
                      width < 1 ||
                      height < 1 ||
                      x + width > cfg.width ||
                      y + height > cfg.height
                    )
                      return null
                    const previous = renderer.getRenderTarget?.() ?? null
                    try {
                      renderer.setRenderTarget(witnessedTarget)
                      const current = cameraDrawStorage(gl)
                      if (!current || !sameCameraDrawStorage(mainStorage, current)) return null
                      depthReduction ??= ownDepthReduction(three, drawRenderer, quadGeo, quadCamera)
                      return depthReduction.read(attachmentTexture, x, cfg.height - y - height, width, height)
                    } catch {
                      return null
                    } finally {
                      renderer.setRenderTarget(previous)
                    }
                  }
                : undefined
          }
      } finally {
        renderer.renderBufferDirect = draw
      }
    }
    const api: ThreeAdapterApi = {
      scene,
      get camera() {
        return finalView.read()
      },
      componentCamera,
      registerFinish(mesh, slot, material, radius) {
        ensureLive()
        if (
          radius !== undefined &&
          (shaft ||
            Array.isArray(mesh.material) ||
            !material.transmission ||
            [...finishes.values()].some((f) => f.radius !== undefined))
        )
          throw Error('E_SURFACE_FINISH: incompatible screen reader')
        if (material.transmission > 0) {
          if (
            sampled ||
            focusTrack ||
            shaft ||
            cfg.effects?.cuts.length ||
            cfg.captureAlpha ||
            [...finishes.values()].some((f) => f.material.transmission > 0)
          )
            throw Error('E_SURFACE_FINISH: incompatible glass readers')
        }
        for (const texture of [material.normalMap, material.anisotropyMap, material.iridescenceThicknessMap]) {
          if (!texture) continue
          if (!textures.has(texture) || !(renderer as any).initTexture) throw Error('E_SURFACE_FINISH: foreign texture')
          ;(renderer as any).initTexture(texture)
          if (gl && gl.getError() !== gl.NO_ERROR) throw Error('E_SURFACE_FINISH: texture upload failed')
          ensureLive()
        }
        if (radius !== undefined && !medium) {
          capacity?.screen()
          medium = makeMedium('screen')
        }
        finishes.set(material, { mesh, slot, material, radius })
        return () => {
          finishes.delete(material)
        }
      },
      optics,
      checkPathTracing() {
        ensureLive()
        // 图内追踪有自己的光源、反弹和镜头。主视图后期无法再次还原这些射线。
        if (orthographic !== undefined || occlusion || sampling?.sun || trackDof || dof)
          throw Error(
            'E_RENDER_GRAPH: path tracing requires a perspective view without host AO, sun sampling or lens blur'
          )
      },
      retainResource(resource) {
        ensureLive()
        if (owned.has(resource)) return
        const release = () => {
          owned.delete(resource)
          resource.removeEventListener('dispose', release)
        }
        owned.add(resource)
        resource.addEventListener('dispose', release)
      },
      ownsOpaqueUpload: () => activeRenderer === renderer,
      onBeforePaintFromView(update) {
        ensureLive()
        viewUpdates.add(update)
      },
      lockView(track, fractional, exposure, absolute) {
        const shot = optics?.sample(absolute!, trackCameraDefaults)
        if (shot && track) throw Error('E_SHOT_VIEW: competing adopted camera ' + cfg.instancePath)
        if (shot) track = shot
        ensureLive()
        // Lock may repeat at the very same source second. An unsuccessful lock
        // or a not-yet-rendered view cannot vouch for the previous draw.
        finalView.invalidate()
        cameraPaint = undefined
        worldPaint = undefined
        exposureFrame = undefined
        gradeReceipt = undefined
        sceneExposure = undefined
        sceneExposureReceipt = undefined
        if (exposure?.instance && exposure.instance !== cfg.instancePath)
          throw new Error(
            'E_SHOT_EXPOSURE_TARGET: foreign exposure from ' + exposure.instance + ' at ' + cfg.instancePath
          )
        if (exposure && (exposure.instance || exposure.gain !== 1) && !post)
          throw new Error('E_SHOT_EXPOSURE_PASS: non-neutral gain requires the scene composite at ' + cfg.instancePath)
        if (track && fractional) for (const check of sampledVolumeChecks) check(track)
        // A supplied track, not the component draft, owns projection as
        // well as pose. Start from host lens/viewport defaults so an old
        // draft (or prior draft-only seek) cannot leak crop, zoom or up.
        camera.copy(track ? trackCameraDefaults : componentCamera, false)
        if (track) {
          if (orthographic) throw new Error('E_ORTHOGRAPHIC_CAMERA: perspective track')
          if (sampled && track.depthOfField && !perViewLens) throw new Error('E_SCENE_SAMPLING: undeclared lens blur')
          camera.position.set(track.position[0]!, track.position[1]!, track.position[2]!)
          camera.lookAt(track.target[0]!, track.target[1]!, track.target[2]!)
          if (track.roll) camera.rotateZ((track.roll * Math.PI) / 180)
          ;(camera as InstanceType<ThreeLike['PerspectiveCamera']>).fov = track.fov
          camera.updateProjectionMatrix()
        }
        if (orthographic) {
          const view = camera as any
          if (!(
            view.left < view.right &&
            view.bottom < view.top &&
            view.near >= 0 &&
            view.far > view.near &&
            view.zoom > 0
          ))
            throw new Error('E_ORTHOGRAPHIC_CAMERA: invalid draft projection')
          camera.updateProjectionMatrix()
        }
        camera.updateMatrixWorld(true)
        optics?.project(camera)
        if (track?.depthOfField && !needsDepth)
          throw new Error('E_DOMAIN_CAMERA_FOCUS_PASS: no depth composite at ' + cfg.instancePath)
        finalView.publish()
        sceneExposure = exposure
        focus = track?.depthOfField
      },
      layerEffects(effects, sources) {
        ensureLive()
        if (firstDraw || localLayerDeclared)
          throw layerError('declare one effect chain at mount, before the first draw')
        if (Array.isArray(effects) && effects.length === 0) return
        const markers = sources?.emissive ?? []
        if (
          !Array.isArray(markers) ||
          markers.some((marker) => !marker || typeof marker !== 'object' || !(marker as any).isMesh)
        )
          throw layerError('emissive needs explicit native mesh sources from this mount')
        const maxSize = Number(gl?.getParameter(gl.MAX_TEXTURE_SIZE))
        const configured = threeLayerEffects(
          THREE,
          cfg.instancePath,
          cfg.width,
          cfg.height,
          maxSize,
          effects,
          markers.length > 0
        )
        if (!configured.active) return
        if (configured.glow && sampling) throw layerError('multiple scene samples cannot share one emissive extraction')
        const { x, y, width, height } = configured.bounds
        const fullViewport = x === 0 && y === 0 && width === cfg.width && height === cfg.height
        if (
          fullViewport &&
          !configured.glow &&
          !effects.some((effect) => effect.kind === 'blur' && effect.footprintPx > 0)
        ) {
          // A crop that contains every native pixel does not create a second
          // color attachment or change the meaning of the direct paint proof.
          localLayerDeclared = true
          return
        }
        if (!post || !gl) throw layerError('native scene composite attachment is unavailable')
        localLayerDeclared = true
        localLayer = configured
        if (configured.glow) {
          localMarkers = Object.freeze([...new Set(markers)])
          const adopted = new Set(localMarkers)
          localEmission = emissivePass(THREE, scene, renderer, cfg.instancePath, (marker) => adopted.has(marker))
        }
        if (!cfg.captureAlpha && canvas.style) {
          // Opaque drawing buffers cannot carry the crop's alpha to the page.
          // Clip this managed canvas only (never the holder or its neighbors).
          const { x, y, width, height } = configured.bounds
          if (!width || !height) canvas.style.clipPath = 'inset(0 100% 0 0)'
          else if (x || y || width !== cfg.width || height !== cfg.height)
            canvas.style.clipPath =
              'inset(' + y + 'px ' + (cfg.width - x - width) + 'px ' + (cfg.height - y - height) + 'px ' + x + 'px)'
        }
      },
      renderer,
      material(token, options) {
        ensureLive()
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
          if (textures.get(options.map) !== 'albedo') return null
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
        const material = new Ctor(params)
        owned.add(material)
        return material
      },
      entityGroup(spec) {
        ensureLive()
        entities.register(spec)
      },
      planarReflection(spec) {
        ensureLive()
        if (orthographic) throw new Error('E_ORTHOGRAPHIC_CAMERA: planar reflection requires perspective')
        if (sampling) throw new Error('E_SCENE_SAMPLING: cannot reuse one reflection for multiple samples')
        mirrors.register(spec)
      },
      shader(spec, theme = cfg.tokens) {
        ensureLive()
        if (sampling?.pixel && Object.values(spec?.uniforms ?? {}).some((u) => u?.source === 'camera.projection'))
          throw new Error('E_SCENE_SAMPLING: explicit camera.projection would be stale across jittered views')
        const shaderId = cfg.instancePath + '/shader-' + shaderSequence++
        const claims: string[] = []
        function scoped(name: string, acquire: (reader: string) => (() => unknown) | undefined) {
          const claim = shaderId + '/' + name
          const read = acquire(claim)
          if (read) claims.push(claim)
          return read
        }
        function release() {
          cleanup(
            win.console,
            cfg.instancePath,
            claims.map((claim) => () => channels.release(claim))
          )
          claims.length = 0
        }
        try {
          let mirrored = false
          const binding = bindShader(spec, {
            instance: cfg.instancePath,
            token: (key) => (Object.hasOwn(theme, key) ? theme[key] : undefined),
            color: (hex) => new THREE.Color(hex),
            camera,
            owns: (t) => textures.has(t),
            entity: (id, name) => scoped(name, (claim) => entities.resource(id, claim)),
            resource: (id, source, name) => {
              const read = scoped(name, (claim) => mirrors.resource(id, source, claim))
              if (read) mirrored = true
              return read
            }
          })
          const shader = new THREE.ShaderMaterial({
            uniforms: binding.uniforms,
            vertexShader: spec.vertex ?? SHADER_DEFAULT_VERT,
            fragmentShader: spec.fragment
          })
          bindings.add(binding)
          shaders.add(shader)
          if (mirrored) mirrors.readers.add(shader)
          win.console.info(
            '__renderSdk:shader ' +
              JSON.stringify({ instance: cfg.instancePath, uniforms: Object.keys(binding.uniforms).sort() })
          )
          const onDispose = () => {
            binding.dispose()
            bindings.delete(binding)
            shaders.delete(shader)
            releasedShaders.add(shader as object)
            mirrors.readers.delete(shader)
            release()
            ;(shader as any).removeEventListener('dispose', onDispose)
          }
          ;(shader as any).addEventListener?.('dispose', onDispose)
          return shader
        } catch (error) {
          release()
          throw error
        }
      },
      multisample(samples) {
        ensureLive()
        // 主颜色附件和深度附件必须支持同一采样数。设备不支持时不能让驱动自行降档。
        if (
          !post ||
          !gl ||
          !Number.isInteger(samples) ||
          samples < 2 ||
          multisampleCount ||
          ![gl.RGBA16F, gl.DEPTH_COMPONENT24].every((format) =>
            gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)?.includes(samples)
          )
        )
          throw Object.assign(Error('E_SCENE_MSAA: ' + samples), { code: 'E_SCENE_MSAA' })
        multisampleCount = samples
        win.console.info('__renderSdk:msaa ' + JSON.stringify({ instance: cfg.instancePath, samples }))
      },
      studioLighting(spec) {
        ensureLive()
        if (lights.key || lights.fill) refuseMixedStudio()
        studio ??= bindStudioLighting(
          THREE as unknown as typeof import('three'),
          scene,
          cfg,
          (light) => owned.add(light),
          certifiesTerrainDiffuse
        )
        studio.prepare(spec)
      },
      light(kind) {
        ensureLive()
        if (studio?.active() && (kind === 'key' || kind === 'fill')) refuseMixedStudio()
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
        owned.add(l)
        // A directional source starts undefined, not at a plausible-looking studio position.
        l.position.set(0, 0, 0)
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
            threshold: cfg.post.bloom.threshold,
            strength: cfg.post.bloom.strength
          }
        if (kind === 'grain') return { amount: Number(compositeUniforms.uGrain!.value) }
        if (kind === 'vignette') return { amount: Number(compositeUniforms.uVignette!.value) }
        if (kind === 'dof')
          return dof
            ? { aperture: dof.aperture, focus: dof.focus, range: dof.range }
            : { aperture: 0, focus: 0, range: 0 }
        // 观测：后处理链生效档位与趟数（不参与裁决）
        return { passes, dof: dof ? 1 : 0, enabled: cfg.post.enabled ? 1 : 0 }
      },
      /**
       * 三维盒体附件：组件给**显式世界盒**，运行时按实例的声明相机算切片投影。
       * 投影口径：透视相机沿 −Z 看原点（声明相机），切片平面取 volume.max[2]；
       * 相机轨移动时体积切片**不跟随**（挂载期算一次，边界写在这里，不静默跟随）。
       */
      attachBoxEffects(spec: BoxEffectSpec) {
        ensureLive()
        if (orthographic && spec.volume) throw new Error('E_ORTHOGRAPHIC_CAMERA: volume slice requires perspective')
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
        const verifyPose = spec.volume
          ? (pose: CameraPose) => assertBoxEffectsCameraPoses(spec, [pose], far, { eyeZ, fov, near })
          : undefined
        if (verifyPose && cameraPoses && cameraPoses.length > 0)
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
        const handle = {
          object: attached.object,
          dispose() {
            if (verifyPose) sampledVolumeChecks.delete(verifyPose)
            if (owned.delete(handle)) attached.dispose()
          }
        }
        owned.add(handle)
        if (verifyPose) sampledVolumeChecks.add(verifyPose)
        return handle
      },
      /**
       * 受控矢量原子层：声明 → 受控原子 → 受控栅格表面（SVG 光栅化）→ 可信纹理。
       * 走的是既有 vector surface 通道，不另写 SVG→three 几何转换器。
       */
      async vectorLayer(spec, clock) {
        ensureLive()
        const maxSize = gl?.getParameter(gl.MAX_TEXTURE_SIZE)
        const layer = await threeVectorLayer(
          THREE as never,
          prepareVector(spec, (token) => cfg.tokens?.[token] ?? null, clock),
          {
            owner: cfg.instancePath,
            maxSize: typeof maxSize === 'number' ? maxSize : undefined,
            assertMounted: ensureLive
          }
        )
        try {
          ensureLive()
        } catch (error) {
          layer.dispose()
          throw error
        }
        const scale = spec.scale ?? 1
        const object = layer.object as {
          scale?: { set(x: number, y: number, z: number): void }
          position?: { set(x: number, y: number, z: number): void }
        }
        object.scale?.set(scale, scale, 1)
        if (spec.position) object.position?.set(spec.position[0], spec.position[1], spec.position[2])
        scene.add(layer.object)
        if (layer.update) updates.add(layer.update)
        const handle = {
          object: layer.object,
          dispose() {
            if (!owned.delete(handle)) return
            if (layer.update) updates.delete(layer.update)
            scene.remove?.(layer.object)
            layer.dispose()
          }
        }
        owned.add(handle)
        return handle
      },
      loadModel(url) {
        ensureLive()
        return track(
          new Promise((resolve, reject) => {
            new THREE.GLTFLoader().load(
              url,
              (gltf: { scene: any; animations?: unknown[] }) => {
                const resources = sceneResources(gltf.scene, true)
                if (disposed || gl?.isContextLost()) {
                  reject(loadError('model', url, 'context disposed'))
                  cleanup(
                    win.console,
                    cfg.instancePath,
                    unreferenced(resources).map((r) => () => r.dispose())
                  )
                } else {
                  for (const resource of resources) owned.add(resource)
                  resolve(gltf)
                }
              },
              undefined,
              (err: unknown) => reject(loadError('model', url, err))
            )
          })
        )
      },
      loadTexture(url, channel = 'albedo') {
        ensureLive()
        if (!['albedo', 'emissive', 'normal', 'roughness', 'metalness'].includes(channel))
          throw new Error('E_TEXTURE_ROLE: ' + channel)
        return track(
          new Promise((resolve, reject) => {
            new THREE.TextureLoader().load(
              url,
              (tex: any) => {
                // 异步回调已经离开 Promise 构造器。先核本代所有权，上传准备失败也要结束就绪等待。
                try {
                  if (disposed || gl?.isContextLost()) throw new Error('context disposed')
                  tex.colorSpace =
                    channel === 'albedo' || channel === 'emissive' ? THREE.SRGBColorSpace : THREE.NoColorSpace
                  tex.needsUpdate = true
                  textures.set(tex, channel)
                  resolve(tex)
                } catch (error) {
                  reject(Object.assign(loadError('texture', url, error), { cause: error }))
                  cleanup(
                    win.console,
                    cfg.instancePath,
                    unreferenced([tex]).map((resource) => () => resource.dispose())
                  )
                }
              },
              undefined,
              (err: unknown) => reject(loadError('texture', url, err))
            )
          })
        )
      },
      setEnvironment(url) {
        ensureLive()
        return track(
          new Promise((resolve, reject) => {
            new THREE.HDRLoader().load(
              url,
              (tex: any) => {
                let pmrem
                try {
                  ensureLive()
                  tex.mapping = THREE.EquirectangularReflectionMapping
                  pmrem = new THREE.PMREMGenerator(renderer)
                  const env = pmrem.fromEquirectangular(tex)
                  owned.add(env)
                  ;(scene as { environment?: unknown }).environment = env.texture
                  resolve(env.texture)
                } catch (error) {
                  reject(loadError('environment', url, error))
                } finally {
                  pmrem?.dispose()
                  tex.dispose()
                }
              },
              undefined,
              (err: unknown) => reject(loadError('environment', url, err))
            )
          })
        )
      },
      colorWrite: () => gradeReceipt,
      colorOutputWritePoint: () => colorWrites.writer('scene'),
      sceneExposureWrite: () => sceneExposureReceipt,
      hasAcceptedFocus(frame, scope) {
        return focusHistory?.hasAccepted(frame, scope) ?? false
      },
      acceptedFocusSubject(frame, scope) {
        return focusHistory?.acceptedSubject(frame, scope)
      },
      cancelFocusAttempt(invalidate: boolean) {
        if (invalidate) focusHistory?.clear()
        else focusHistory?.abort()
      },
      render(f = 0, absolute = f, fps = Number.NaN, requestedHistory: FocusHistoryMode = 'normal') {
        const ownsHistory = requestedHistory === 'normal' || focusReader?.active(absolute)
        // Paint-only probes must not replace or consume the main output history.
        const publishFocus =
          witnessFrame === undefined && ownsHistory ? focusHistory?.begin(requestedHistory) : undefined
        gradeReceipt = undefined
        sceneExposureReceipt = undefined
        exposureFrame = undefined
        cameraPaint = undefined
        worldPaint = undefined
        focusFrame = focusReader?.active(absolute) ? absolute : undefined
        activeFrame = absolute
        ensureLive()
        firstDraw = true
        if (localLayer && focusFrame !== undefined)
          throw layerError(
            'subject focus requires an unfiltered adopted drawing; local effects can change its visible pixels'
          )
        if (localEmission) requireLayerEmitters()
        finalView.read()
        if (sceneExposure && !(absolute >= sceneExposure.from && absolute < sceneExposure.end))
          throw new Error(
            'E_SHOT_EXPOSURE_TIME: exposure does not belong to frame ' + absolute + ' at ' + cfg.instancePath
          )
        const colorSample = post && (grade || sceneExposure) ? colorWrites.beginSample() : undefined
        let adoptedFocus: AdoptedSubjectFocus | undefined
        try {
          // A repeated or fractional seek still starts a fresh attachment proof.
          channels.beginFrame(renderAttempt++)
          // A component's draft camera can be superseded by the assembly track at lockView.
          for (const update of viewUpdates) {
            const { x, y, z } = camera.position
            const projection = camera.projectionMatrix?.elements
            const inverseWorld = camera.matrixWorldInverse?.elements
            // A reflected camera can see blocks outside the primary camera.
            const clip =
              !mirrors.hasActiveViews() && projection && inverseWorld
                ? { projection: [...projection], inverseWorld: [...inverseWorld] }
                : undefined
            update({ position: { x, y, z }, ...(clip ? { clip } : {}) })
          }
          for (const update of updates) update(f)
          for (const binding of bindings) binding.update(f, absolute, fps)
          entities.update(absolute)
          finalView.read()
          for (const kind of ['key', 'fill']) {
            const light = lights[kind]
            if (!light || light.visible === false) continue
            const position = light.getWorldPosition(light.position.clone())
            const target = light.target.getWorldPosition(light.target.position.clone())
            const length = Math.hypot(position.x - target.x, position.y - target.y, position.z - target.z)
            if (!(length > 0 && Number.isFinite(length)))
              throw new Error('E_DOMAIN_LIGHT_DIRECTION: ' + cfg.instancePath + '/' + kind + ' has no finite direction')
          }
          studio?.update(finalView.read())
          for (const { mesh, slot, material } of finishes.values()) {
            let root = mesh
            while (root.parent) root = root.parent
            if (
              root !== scene ||
              (Array.isArray(mesh.material) ? mesh.material[slot] : mesh.material) !== material ||
              (material.transmission > 0 && sceneExposure)
            )
              throw Error('E_SURFACE_FINISH: stale or incompatible reader')
          }
          const volume = lamps?.update(camera, absolute, !!(studio || lights.key))
          const frost = [...finishes.values()].find((f) => f.radius !== undefined)
          if (medium && (sceneExposure || multisampleCount || focus || mirrors.hasActiveViews() || localLayer))
            throw Error('E_OPTICAL_MEDIUM: incompatible view or exposure')
          shadows.update(camera, renderer.shadowMap.enabled === true, lamps?.required)
          mirrors.render()
          finalView.read()
          ensureLive()
          if (post) {
            try {
              compositeUniforms.uFrame!.value = f
              compositeUniforms.uSceneExposureGain!.value = sceneExposure?.gain ?? 1
              const region = sceneExposure?.region
              compositeUniforms.uSceneExposureRegion!.value = region !== undefined
              if (region) {
                const bounds = compositeUniforms.uSceneExposureBounds!.value as number[]
                bounds[0] = region.x / cfg.width
                bounds[1] = region.y / cfg.height
                bounds[2] = (region.x + region.w) / cfg.width
                bounds[3] = (region.y + region.h) / cfg.height
              }
              compositeUniforms.uNear!.value = (camera as any).near
              compositeUniforms.uFar!.value = (camera as any).far
              if (focusFrame === undefined) applyFocus(focus)
              const paint = () => {
                const visible = frost?.material.visible
                try {
                  if (frost) frost.material.visible = false
                  return post.draw()
                } finally {
                  if (frost) frost.material.visible = visible
                }
              }
              const produce = () =>
                optics?.transition ? optics.transition.render(absolute, camera, renderer, selectTarget, paint) : paint()
              const output = optics ? optics.paint(absolute, camera, renderer, produce) : produce()
              if (medium) {
                integrated = medium.draw(
                  output.scene,
                  camera,
                  frost && { mesh: frost.mesh, material: frost.material, radius: frost.radius! },
                  volume
                )
                win.console.info(
                  '__renderSdk:medium ' +
                    JSON.stringify({
                      instance: cfg.instancePath,
                      frame: absolute,
                      resident: medium.resident,
                      coverage: medium.coverage(),
                      radius: frost?.radius,
                      steps: volume?.cue.steps
                    })
                )
              }
              if (focusFrame !== undefined && focusReader) {
                const adopted = focusReader.read(absolute)
                applyFocus(adopted.dof)
                adoptedFocus = adopted
              }
              compositeUniforms.uScene!.value = integrated ?? output.scene.texture
              compositeUniforms.uDepth!.value = needsDepth ? output.scene.depthTexture : output.scene.texture
              compositeUniforms.uBloom!.value = output.bloom?.texture
              compositeUniforms.uStrength!.value = output.bloom ? cfg.post.bloom.strength : 0
            } finally {
              renderer.setRenderTarget(null)
            }
            // 合成到屏幕：屏幕永远是最后一次目标。
            const paintComposite = () => renderer.render(compositeScene, quadCamera)
            const composite = () => {
              if (!localLayer) return paintComposite()
              const view = finalView.read()
              localLayer.render(
                renderer,
                selectTarget,
                paintComposite,
                localEmission
                  ? (target) => {
                      drawingEmission = true
                      try {
                        localEmission!.draw(view, target, () => drawView(view))
                      } finally {
                        drawingEmission = false
                      }
                    }
                  : undefined
              )
            }
            if (colorSample) colorSample.apply(sceneColorPoint.id, sceneColorPoint.stage, composite)
            else composite()
          } else {
            renderer.setRenderTarget(null)
            renderMainView(finalView.read(), absolute)
          }
          finalView.read()
          // WebGL may lose the context during a pass without throwing. Do not record that draw.
          ensureLive()
          optics?.report(camera, absolute)
          if (lamps)
            win.console.info(
              '__renderSdk:lamps ' + JSON.stringify({ instance: cfg.instancePath, frame: absolute, ...lamps.report() })
            )
          const receipt = colorSample?.report()[0]
          if (receipt?.applied) {
            if (grade) gradeReceipt = Object.freeze(receipt)
            if (sceneExposure) sceneExposureReceipt = Object.freeze({ ...sceneExposure, frame: absolute })
          }
          sdk.renderCounts![cfg.instancePath] = (sdk.renderCounts![cfg.instancePath] ?? 0) + 1
        } catch (error) {
          sceneSampler?.dispose()
          throw error
        } finally {
          integrated = undefined
          lamps?.restore()
          if (sceneSampler) compositeUniforms.uScene!.value = null
          emission?.endFrame()
          localEmission?.endFrame()
          channels.endFrame()
        }
        if (!publishFocus) return
        const mark = adoptedFocus?.mark
        const publish = publishFocus(
          adoptedFocus && mark
            ? {
                frame: absolute,
                scope: adoptedFocus.scope,
                epochStartSeconds: adoptedFocus.epochStartSeconds,
                predecessorSeconds: adoptedFocus.predecessorSeconds,
                sourceSeconds: mark.sourceSeconds,
                subject: mark.subject
              }
            : null
        )
        // Only the composition host can certify that all its renderers and
        // final composition accepted the output. A witness never has a token.
        return () => {
          const transition = publish()
          if (!mark) return
          win.console.info(
            '__renderSdk:camera-focus ' + JSON.stringify({ instance: cfg.instancePath, frame: absolute, ...mark })
          )
          if (transition)
            win.console.info(
              '__renderSdk:camera-focus-switch ' + JSON.stringify({ instance: cfg.instancePath, ...transition })
            )
        }
      },
      renderCameraWitness(f, absolute, fps) {
        const previousWitness = witnessFrame
        witnessFrame = absolute
        try {
          api.render(f, absolute, fps)
        } finally {
          witnessFrame = previousWitness
        }
      },
      provesCameraPaint(mesh: any, absolute, requireAncestry = false) {
        if (!cameraPaint || cameraPaint.absolute !== absolute || !mesh?.geometry || !mesh.material) return false
        if (requireAncestry) {
          const path = cameraPaint.ancestry.get(mesh)
          if (!path || !hasPaintAncestry(mesh, scene as any, path)) return false
        }
        const state = cameraPaint.draws.get(mesh)
        return Boolean(state && cameraPaintState(mesh, mesh.material).every((value, i) => Object.is(value, state[i])))
      },
      cameraPaintMeshes(absolute) {
        return cameraPaint?.absolute === absolute ? cameraPaint.meshes : null
      },
      cameraPaintSize(absolute) {
        return cameraPaint?.absolute === absolute ? cameraPaint.size : -1
      },
      cameraPaintDepthBits(absolute) {
        return cameraPaint?.absolute === absolute ? cameraPaint.depthBits : null
      },
      cameraPaintDepthMaximum(absolute, rectangle, viewport) {
        if (viewport.width !== cfg.width || viewport.height !== cfg.height || !api.cameraPaintView(absolute))
          return null
        return cameraPaint?.maximumDepth?.(rectangle) ?? null
      },
      cameraPaintView(absolute) {
        if (localLayer) return null
        if (cameraPaint?.absolute !== absolute || cameraPaint.viewKey !== paintViewKey(measurePaintView())) return null
        return cameraPaint.view
      },
      worldView(absolute) {
        ensureLive()
        // 使用本次实际提交的主画面矩阵，不能将作者交给 lockView 的草稿当作实测。
        if (
          !worldWitness ||
          worldPaint?.absolute !== absolute ||
          worldPaint.viewKey !== paintViewKey(measurePaintView())
        )
          return null
        return { ...worldPaint.view, width: cfg.width, height: cfg.height, draws: worldPaint.draws }
      },
      cameraSubjectBounds(candidate) {
        const mesh = candidate as any
        if (
          !mesh?.isMesh ||
          mesh.isSkinnedMesh ||
          mesh.isInstancedMesh ||
          mesh.isBatchedMesh ||
          mesh.geometry?.morphAttributes?.position?.length ||
          mesh.children.length ||
          !mesh.geometry?.attributes?.position?.count ||
          Array.isArray(mesh.material)
        )
          return null
        let parent = mesh
        while (parent && parent !== scene) {
          if (parent.visible !== true) return null
          parent = parent.parent
        }
        if (!parent || (!Number.isFinite(mesh.geometry.drawRange.count) && mesh.geometry.drawRange.count !== Infinity))
          return null
        const bounds = snapshotDrawnBounds(mesh.name, 0, [mesh])
        return bounds && { min: bounds.min, max: bounds.max }
      },
      renderOpaqueExposure(f, absolute, fps) {
        if (glass) throw layerError('opaque exposure sampling cannot certify a refracted layer')
        if (localLayer) throw layerError('opaque exposure sampling cannot certify a locally filtered layer')
        if (focusReader?.active(absolute))
          throw new Error('E_DOMAIN_CAMERA_FOCUS_PASS: subject focus requires the adopted depth composite')
        const renderDraw = renderer.renderBufferDirect
        // Three may allocate an alpha channel even when its renderer is configured
        // opaque. Require actual full coverage at readback, not a context attribute.
        const canvasIsOpaque = () =>
          !cfg.captureAlpha &&
          Number.isFinite(f) &&
          Number.isFinite(absolute) &&
          gl?.getContextAttributes()?.preserveDrawingBuffer === true &&
          gl.drawingBufferColorSpace === 'srgb' &&
          renderer.outputColorSpace === 'srgb'
        if (
          !renderDraw ||
          !canvasIsOpaque() ||
          !gl ||
          THREE.NoBlending === undefined ||
          THREE.NormalBlending === undefined
        ) {
          api.render(f, absolute, fps)
          return undefined
        }
        let qualifying = true
        let draws = 0
        let sheets = 0
        renderer.renderBufferDirect = function (...args) {
          const material = args[3]
          const rt = renderer.getRenderTarget?.()
          renderDraw.apply(this, args)
          if (!drawingEmission && material.transparent) {
            const [, , geometry, , object, group] = args
            // Only one planar, single-sided draw overlaps opaque shared-depth scene geometry.
            // Do not trust a material flag or geometry name as a fragment-order proof.
            qualifying &&=
              ++sheets === 1 &&
              !!activePostScene &&
              rt === activePostScene &&
              args[0] === camera &&
              args[1] === scene &&
              activePostScene.texture?.type === THREE.HalfFloatType &&
              material.isMeshStandardMaterial === true &&
              material.isMeshPhysicalMaterial !== true &&
              material.onBeforeCompile === THREE.Material?.prototype.onBeforeCompile &&
              material.side === THREE.FrontSide &&
              material.depthFunc === THREE.LessEqualDepth &&
              material.depthTest === true &&
              material.depthWrite === false &&
              material.colorWrite === true &&
              !material.transmission &&
              !material.alphaToCoverage &&
              !material.polygonOffset &&
              !material.stencilWrite &&
              !material.wireframe &&
              !material.displacementMap &&
              Number.isFinite(material.opacity) &&
              material.opacity! > 0 &&
              material.opacity! < 1 &&
              material.blending === THREE.NormalBlending &&
              group === null &&
              isSingleCoverageQuad(geometry, object) &&
              gl.getFramebufferAttachmentParameter(
                gl.DRAW_FRAMEBUFFER,
                gl.COLOR_ATTACHMENT0,
                gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE
              ) === gl.FLOAT &&
              gl.getFramebufferAttachmentParameter(
                gl.DRAW_FRAMEBUFFER,
                gl.COLOR_ATTACHMENT0,
                gl.FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING
              ) === gl.LINEAR &&
              gl.isEnabled(gl.DEPTH_TEST) &&
              gl.getParameter(gl.DEPTH_FUNC) === gl.LEQUAL &&
              gl.getParameter(gl.DEPTH_WRITEMASK) === false &&
              gl.isEnabled(gl.BLEND) &&
              gl.getParameter(gl.BLEND_EQUATION_RGB) === gl.FUNC_ADD &&
              gl.getParameter(gl.BLEND_EQUATION_ALPHA) === gl.FUNC_ADD &&
              gl.getParameter(gl.BLEND_SRC_RGB) === (material.premultipliedAlpha ? gl.ONE : gl.SRC_ALPHA) &&
              gl.getParameter(gl.BLEND_SRC_ALPHA) === gl.ONE &&
              gl.getParameter(gl.BLEND_DST_RGB) === gl.ONE_MINUS_SRC_ALPHA &&
              gl.getParameter(gl.BLEND_DST_ALPHA) === gl.ONE_MINUS_SRC_ALPHA
          } else {
            qualifying &&=
              material.transparent === false &&
              material.opacity === 1 &&
              !material.transmission &&
              !material.alphaToCoverage &&
              (material.blending === THREE.NoBlending || material.blending === THREE.NormalBlending) &&
              !gl.isEnabled(gl.BLEND)
          }
          draws++
        }
        try {
          api.render(f, absolute, fps)
        } finally {
          renderer.renderBufferDirect = renderDraw
        }
        if (!draws || !qualifying || !canvasIsOpaque()) return undefined
        const width = gl.drawingBufferWidth
        const height = gl.drawingBufferHeight
        if (!width || !height || width !== canvas.width || height !== canvas.height) return undefined
        const refuse = (reason: string): never => {
          throw Object.assign(new Error('E_EXPOSURE_LAYER_ORDER: ' + reason), { code: 'E_EXPOSURE_LAYER_ORDER' })
        }
        // Submit this qualified view even if the host has more independent views
        // to paint. Synchronize only when the compositor actually needs its bytes.
        gl.flush()
        const submittedMs = deviceHostNow()
        const receipt: ThreeOpaqueExposureFrame = {
          canvas,
          width,
          height,
          readRgba8(storage) {
            ensureLive()
            if (
              exposureFrame !== receipt ||
              !canvasIsOpaque() ||
              gl.drawingBufferWidth !== width ||
              gl.drawingBufferHeight !== height ||
              gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) !== null ||
              gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) !== null ||
              gl.getParameter(gl.PACK_ROW_LENGTH) !== 0 ||
              (width * 4) % Number(gl.getParameter(gl.PACK_ALIGNMENT)) !== 0 ||
              gl.getParameter(gl.PACK_SKIP_PIXELS) !== 0 ||
              gl.getParameter(gl.PACK_SKIP_ROWS) !== 0
            )
              refuse('opaque Three sample is no longer readable')
            const bytes = width * height * 4
            if (storage && storage.byteLength < bytes) refuse('opaque Three readback buffer is too small')
            const rgba = storage?.subarray(0, bytes) ?? new Uint8Array(bytes)
            const waitStartedMs = deviceHostNow()
            // WebGL finish establishes completion on this context. These are host
            // observations, not device hardware timestamps or draw-only timings.
            gl.finish()
            const deviceReadyMs = deviceHostNow()
            ensureLive()
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
            const readableMs = deviceHostNow()
            ensureLive()
            if (gl.getError() !== gl.NO_ERROR) refuse('opaque Three readback failed')
            for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) refuse('opaque Three coverage failed')
            const stride = width * 4
            const row = new Uint8Array(stride)
            for (let y = 0; y < Math.floor(height / 2); y++) {
              const top = y * stride
              const bottom = (height - 1 - y) * stride
              row.set(rgba.subarray(top, top + stride))
              rgba.copyWithin(top, bottom, bottom + stride)
              rgba.set(row, bottom)
            }
            win.console.info(
              '__renderSdk:exposure-readback ' +
                JSON.stringify({
                  instance: cfg.instancePath,
                  frame: absolute,
                  submittedMs,
                  waitStartedMs,
                  deviceReadyMs,
                  readableMs,
                  bytes
                })
            )
            return rgba
          }
        }
        exposureFrame = receipt
        return receipt
      },
      dispose() {
        if (disposed) return
        disposed = true
        optics?.dispose()
        lamps?.dispose()
        capacity?.dispose()
        finishes.clear()
        focusHistory?.clear()
        gradeReceipt = undefined
        bindings.clear()
        updates.clear()
        viewUpdates.clear()
        sampledVolumeChecks.clear()
        owners.delete(collect)
        const exclusive = unreferenced(collect()).filter((resource) => !releasedShaders.has(resource))
        const resources: any[] = [
          shadows,
          { dispose: () => studio?.release() },
          ...exclusive,
          channels,
          { dispose: () => emission?.releaseUnused() },
          { dispose: () => localEmission?.releaseUnused() },
          localLayer,
          sceneSampler,
          lutTexture,
          depthReduction,
          quadGeo,
          renderer,
          { dispose: () => canvas.remove?.() }
        ]
        cleanup(
          win.console,
          cfg.instancePath,
          resources.map((r) => () => r?.dispose?.())
        )
        owned.clear()
        textures.clear()
        shaders.clear()
      }
    }
    capacity?.mount()
    owners.add(collect)
    return api
  }

  return { create }
}
