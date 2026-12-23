import { compileScenePreparations, type CompiledScenePreparations } from './scene-preparations.ts'
import { registerCapabilities } from './capabilities.ts'
export { describeCapabilities, findCapabilities, type CapabilityQuery } from './capabilities.ts'
export {
  readWorldSources,
  prepareSlotRevision,
  acceptSlotRevision,
  restoreSlotRevision,
  type SlotRevision
} from './world-sources.ts'
import { compiledWorld, type CompiledWorld } from './world-definition.ts'
import { compiledEffects, type compileEffects, type ShutterCue } from './shot-effects.ts'
import { checkEffectCapacity } from './shot-capacity.ts'
export type { ShotEffects, ViewCue, TransitionCue } from './shot-effects.ts'
const exposureWindows = new WeakMap<object, ShutterCue[]>()
export function exposureScale(artifact: object, frame: number) {
  return (
    exposureWindows.get(artifact)?.find((c) => c.target === 'scene' && c.span[0] <= frame && c.span[1] > frame)
      ?.scale ?? 1
  )
}
export type { WorldDefinition, CompiledWorld } from './world-definition.ts'
export {
  prepareWorldRecords,
  prepareWorldTimeline,
  type WorldManifest,
  type WorldObservation,
  type WorldState,
  type WorldRead,
  type WorldMotionInput
} from './world-timeline.ts'
import { realpathSync, mkdirSync, writeFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs'
import { dirname, join, basename, sep } from 'node:path'
import { createRequire } from 'node:module'
import { sha256Hex, manifestKey, digestOf, collectVariantSelections } from '@framegantry/schema'
import type {
  BuildArtifact,
  RenderPlan,
  ResolvedTheme,
  ComponentManifestSet,
  StructureFacts,
  InjectedResource
} from '@framegantry/schema'
import type { Instance } from '@framegantry/registry'
import { deriveInstanceSeed } from '@framegantry/registry'
export { currentComponentDigest } from './bundle.ts'
import { globalNameFor, bundleComponent, bundleVendor, currentComponentDigest } from './bundle.ts'
import { AUTHORING_VENDOR_ENTRY, AUTHORING_VENDOR_FILE } from './authoring-channel.ts'
import { threeConfigFor, THREE_VENDOR_FILE, THREE_ADAPTER_FILE, THREE_VENDOR_ENTRY } from './adapters/three.ts'
import { SCENE3D_VENDOR_FILE, SCENE3D_ADAPTER_ENTRY, SCENE3D_THREE_SHIM } from './adapters/scene3d.ts'
import {
  pixiConfigFor,
  assertPixiPackages,
  PIXI_CORE_VENDOR_FILE,
  PIXI_FILTERS_VENDOR_FILE,
  PIXI_ADAPTER_FILE,
  PIXI_CORE_DIST,
  PIXI_FILTERS_ENTRY,
  PIXI_CORE_SHIM,
  PIXI_ADAPTER_ENTRY
} from './adapters/pixi.ts'
import { RASTER_ADAPTER_ENTRY, RASTER_VENDOR_FILE } from './adapters/raster.ts'
import { planAssets, copyAssets, assetMapOf, requiredAssetUrls } from './assets.ts'
import { assertAssetUsable } from './asset-support.ts'
import { gradeDeclsFrom, resolveGradeDeclarations, resolveGradeChain } from './color/grade.ts'

import { attachGradeChain } from './color/binding.ts'
import {
  CAPTURE_LAYER_ORDER,
  LAYER_CAPTURE_VERSION,
  attachLayerCaptureBinding,
  layerPlanDigestOf
} from '@framegantry/schema/internal/layers'
import type { CaptureLayerId, LayerCaptureEntry } from '@framegantry/schema/internal/layers'
import {
  previewHostImplementation,
  renderHostHtml,
  type HostInstance,
  type HostTemplateInput
} from './host-template.ts'
import { prepareLocalMediaLayer, type LocalMediaLayer } from './local-media.ts'
import { attachExposurePage, exposureResponseSource } from './exposure-page.ts'
import { coversCodepoint, readFontFacts } from './font-file.ts'
import type { FontFactForPage } from './font-ready.ts'
import type { ResponseFrameValue } from './response-track.ts'
import type { ResultInputs } from './result-declarations.ts'
import type { SolverInterpretation } from './domain-solve.ts'
const PRIMITIVES_VENDOR_FILE = 'vendor/primitives.min.js'
import { computeClosure } from './closure.ts'
import { sealCaptureIntoArtifact } from './credential.ts'
import { scanPerFrameFullScreenGradient } from './lint-theme.ts'
import type { CompileFault } from './host-template.ts'

export { resolveTheme } from './theme-resolve.ts'
export {
  compileAssembly,
  compileCameraWitness,
  compileDirectedAssembly,
  readCameraPlanningInput,
  readCompiledCaptureOrigin,
  readAdoptedFraming,
  interpretAssembly,
  checkStageArm,
  checkSlotArm,
  checkSolveArm
} from './assembly.ts'
export type { AssemblyCompileOptions, AssemblyCompileResult, AssemblyInterpretation } from './assembly.ts'
export { buildCaptureSealed, sealCaptureIntoArtifact, hasIssuedCaptureCredential } from './credential.ts'
export { visibilityWitnessVariant, assertSingleDelta } from './assembly-variant.ts'
export type { VisibilityVariant } from './assembly-variant.ts'
export { assertNoBarrel } from './closure.ts'
export { renderHostHtml } from './host-template.ts'
export { resolvePanel } from './adapters/raster.ts'
export { DEFAULT_SHOT_AZIMUTH } from './shot-camera.ts'
export { readShotFraming } from '@framegantry/scene3d/internal'
export {
  MOTION_BLUR_DEFAULT_ENABLED,
  ExposureError,
  accumulatePremultiplied,
  analyticCoverage,
  assertMotionBlurAllowed,
  exposureCapturePlan,
  exposureSamples,
  resolveExposureWindow
} from './exposure.ts'
export type { ExposureCapturePlan, ExposureRequest, ExposureSample, ResolvedWindow, ShotBounds } from './exposure.ts'
// 颜色空间的唯一产源（compiler/src/color/v1.ts）：曝光累加用同一对编解码，不另写一份 gamma。
export { decodeSrgbV1, encodeSrgbV1, encodeSrgb8V1 } from './color/v1.ts'
export { attachExposurePage, readExposurePage, hasDisplayReferencePage } from './exposure-page.ts'
export { lintSource, lintThemeSources, isRegisteredFinding } from './lint-theme.ts'
export type { LintThemeSource } from './lint-theme.ts'
export type { LintThemeFinding } from './lint-theme-types.ts'
export { scanAssetReferenceCalls } from './lint-asset-refs.ts'
export { SCENE_INPUT_BINDING, parseSceneInputBinding } from './scene-input-binding.ts'
export { readSceneProducerDeclaration } from './bundle.ts'
export { domAdapter } from './adapters/dom.ts'
export { threeConfigFor } from './adapters/three.ts'
export { pixiConfigFor } from './adapters/pixi.ts'
export { installThreeRuntime, THREE_SUPERSAMPLE_N } from './adapters/three-page.ts'
export { installPixiRuntime, PIXI_SUPERSAMPLE_N } from './adapters/pixi-page.ts'
export {
  supersampleFor,
  supersampleEnabled,
  downsampleBoxRgba,
  SUPERSAMPLE_N,
  SUPERSAMPLE_POLICY,
  SUPERSAMPLE_PAGE_INLINE
} from './supersample.ts'
export { planAssets, copyAssets, assetMapOf, requiredAssetUrls } from './assets.ts'
export { assertGradeBindingConsistency, attachGradeChain, gradeChainOf, readGradeChain } from './color/binding.ts'
export {
  gradeDeclsFrom,
  isIdentityLut,
  lutToCube,
  parseLut,
  parseLutDeclaration,
  resolveGradeChain,
  resolveGradeDeclarations
} from './color/grade.ts'
export { READY_AGGREGATION_SOURCE, readyAggregateForTest } from './ready.ts'
export { createBuiltinRegistry, createPagePrimitives } from './primitives/index.ts'
export {
  PRIMITIVE_NAME_RE,
  PRIMITIVE_KINDS,
  RESERVED_PRIMITIVE_NAMESPACES,
  PrimitiveRegistry,
  cameraAt,
  parallaxOffsets,
  transitionAt,
  revealRect,
  shapePoints,
  gradientAt,
  cssLinearGradient,
  parseColor,
  blendMode,
  transformOf,
  typeLines,
  beatGrid,
  cueFrame,
  envelopeAt,
  mixLevelAt,
  alignAudio,
  beatQuantize,
  duckAt,
  BUILTIN_PRIMITIVES
} from './primitives/index.ts'
export type { CompileFault } from './host-template.ts'

const worldManifests = new WeakMap<BuildArtifact, CompiledWorld>()
export function readWorldManifest(artifact: BuildArtifact): CompiledWorld | undefined {
  return worldManifests.get(artifact)
}

export interface CompileOptions {
  pathTracing?: boolean
  [compiledEffects]?: ReturnType<typeof compileEffects>
  [compiledWorld]?: CompiledWorld
  mediaLayer?: LocalMediaLayer
  localPreviewInstance?: string
  cameraWitness?: boolean
  quality?: import('@framegantry/schema').ProjectQuality
  outDir: string
  /** Caller project root: component/theme/asset and project evidence files only. */
  repoRoot: string
  /** Installed engine package root for compiler-owned source and browser vendor dependencies. */
  toolchainRoot?: string
  componentDirs: Map<string, string>
  theme: ResolvedTheme
  themeId: string
  themeFonts?: Array<{ family: string; src: string; weight?: string; style?: string }>
  themeCss?: string
  faults?: CompileFault[]
  assembly: {
    version: string
    digest: string
    roots: Array<{ kind: 'project' | 'packaged' | 'extra' | 'fixture' | 'unknown'; path: string }>
    stages: Record<string, { stage: string; rootKind: string }>
    atoms: Array<{ stage: string; atom: string; instancePath: string }>
  }
  /** 装配线的逐帧机位（尺度参照解出）。只走宿主注入，不进 RenderPlan（冻结契约不动）。 */
  cameraTrack?: Array<{ frame: number; position: number[]; target: number[]; fov: number; roll?: number }>
  cameraPath?: HostTemplateInput['cameraPath']
  subjectFocus?: HostTemplateInput['subjectFocus']
  shotExposure?: HostTemplateInput['shotExposure']
  /** 装配镜声明的响应曲线解出的逐帧响应值（实例规范路径 → 绝对帧 → 值）；缺省无。 */
  responseTrack?: Record<string, Record<number, ResponseFrameValue>>
  solveRequirements?: SolverInterpretation['solveRequirements']
  resultInputs?: Record<string, ResultInputs>
  worldOwners?: HostTemplateInput['worldOwners']
  /**
   * 子帧页：另出一页 `index.exposure.html`，绘制时间不折叠到整数帧。
   * 缺省 false = 不产该页，整片页与既有产物逐位不变。
   */
  subframe?: boolean
  displayReferenceInstances?: readonly string[]
  instanceShutter?: Readonly<Record<string, number>>
}

/** 收集实例 slots 里的声明文本（深度有限，避免把整棵数据当文本）。 */
function collectSlotText(value: unknown, depth: number, out: string[]): void {
  if (depth > 3) return
  if (typeof value === 'string') {
    if (value.length > 0) out.push(value)
    return
  }
  if (Array.isArray(value)) {
    for (const v of value) collectSlotText(v, depth + 1, out)
    return
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectSlotText(v, depth + 1, out)
  }
}

function installedPackageRoot(toolchainRoot: string, packageName: string): string | null {
  try {
    const resolved = createRequire(join(toolchainRoot, 'package.json')).resolve(packageName)
    let current = dirname(resolved)
    while (current !== dirname(current)) {
      const manifestPath = join(current, 'package.json')
      if (existsSync(manifestPath)) {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string }
        if (manifest.name === packageName) return current
      }
      current = dirname(current)
    }
  } catch {
    return null
  }
  return null
}

/** 编译内部侧通道，不进入冻结的 BuildArtifact 契约。 */
export interface CompileSideChannel {
  localPreviewEntry?: string
  bundleInputs: Record<string, string[]>
  variantSelections?: Record<string, string>
  fontDigest?: string
  [exposureResponseSource]?: NonNullable<Parameters<typeof attachExposurePage>[3]>['source']
}

/**
 * 轴对齐矩形并集是否盖满画幅（分层可分离性判据用）。
 * 坐标压缩后逐格检查中点：格数受实例数约束，编译期一次性开销。
 */
function rectUnionCoversAll(
  rects: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
  width: number,
  height: number
): boolean {
  if (rects.length === 0) return false
  const xs = [...new Set([0, width, ...rects.flatMap((r) => [r.x, r.x + r.w])])]
    .filter((v) => v >= 0 && v <= width)
    .sort((a, b) => a - b)
  const ys = [...new Set([0, height, ...rects.flatMap((r) => [r.y, r.y + r.h])])]
    .filter((v) => v >= 0 && v <= height)
    .sort((a, b) => a - b)
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2
      const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2
      if (!rects.some((r) => cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h)) return false
    }
  }
  return true
}

/** 一个活动窗口段：这一段有几个 three 在活动、它们的矩形联合是否盖满画幅。 */
interface ThreeWindowFact {
  frame: number
  next: number
  active: number
  covers: boolean
}

type CoverageInstance = Pick<HostInstance, 'hostLayer' | 'startFrame' | 'endFrame' | 'rect'>

/**
 * 按实例活动窗口逐段判 three 的覆盖（遮挡证明与可分离性判据共用）。
 *
 * 互不同时的实例不合并：矩形只在「同时活动」的实例之间求并，否则
 * 「A 盖左半、B 盖右半但从不同时出现」会被算成盖满画幅。
 */
function threeWindowFacts(
  instances: readonly CoverageInstance[],
  durationFrames: number,
  width: number,
  height: number
): ThreeWindowFact[] {
  const three = instances.filter((h) => h.hostLayer === 'three')
  if (three.length === 0 || durationFrames <= 0) return []
  const full = { x: 0, y: 0, w: width, h: height }
  const events = new Set<number>([0])
  for (const h of three) {
    events.add(Math.max(0, Math.min(durationFrames, h.startFrame)))
    events.add(Math.max(0, Math.min(durationFrames, h.endFrame)))
  }
  const frames = [...events].sort((a, b) => a - b)
  const out: ThreeWindowFact[] = []
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i] as number
    const next = (frames[i + 1] ?? durationFrames) as number
    if (next <= f) continue
    const active = three.filter((h) => f >= h.startFrame && f < h.endFrame)
    out.push({
      frame: f,
      next,
      active: active.length,
      covers:
        active.length > 0 &&
        rectUnionCoversAll(
          active.map((h) => h.rect ?? full),
          width,
          height
        )
    })
  }
  return out
}

/**
 * three 实例是否在**每一帧**都联合盖满画幅（按实例活动窗口逐段判）。
 * 只有这种静态可证的情形，backdrop 才不存在任何可见像素。
 */
function threeCoversEveryFrame(
  instances: readonly CoverageInstance[],
  durationFrames: number,
  width: number,
  height: number
): boolean {
  const facts = threeWindowFacts(instances, durationFrames, width, height)
  if (facts.length === 0) return false
  return facts.every((w) => w.active > 0 && w.covers)
}

export async function compilePlan(
  plan: RenderPlan,
  instances: Instance[],
  manifests: ComponentManifestSet,
  opts: CompileOptions,
  side?: CompileSideChannel
): Promise<BuildArtifact> {
  if (opts.pathTracing !== undefined && typeof opts.pathTracing !== 'boolean')
    throw Error('E_RENDER_GRAPH: expected boolean pathTracing')
  const workDir = opts.outDir
  const toolchainRoot = opts.toolchainRoot ?? opts.repoRoot
  mkdirSync(join(workDir, 'components'), { recursive: true })
  mkdirSync(join(workDir, 'vendor'), { recursive: true })

  // 资产先规划与校验：缺资产/哈希不符在渲染前 Refuse，不进入「渲一半」。
  const plannedAssets = planAssets(plan, opts.componentDirs)
  if (side)
    side.variantSelections = collectVariantSelections(
      plannedAssets.flatMap((a) => (a.variantDoc ? [a.variantDoc] : []))
    )
  const assetFiles = copyAssets(workDir, plannedAssets)
  const assetMap = assetMapOf(plannedAssets)
  const preloadAssets = requiredAssetUrls(plannedAssets)

  const gsapRoot = installedPackageRoot(toolchainRoot, 'gsap')
  const gsapSrc = gsapRoot ? join(gsapRoot, 'dist/gsap.min.js') : ''
  if (existsSync(gsapSrc)) copyFileSync(gsapSrc, join(workDir, 'vendor/gsap.min.js'))

  // 原语通道：内置原语始终注入（很小、无外部依赖），
  const primitivesVendor = await bundleVendor(
    join(toolchainRoot, 'packages/engine/compiler/src/primitives/index.ts'),
    '__renderSdkPrimitives',
    { toolchainRoot }
  )
  writeFileSync(join(workDir, PRIMITIVES_VENDOR_FILE), primitivesVendor.text)
  const vendorScripts: string[] = []
  vendorScripts.push('./' + PRIMITIVES_VENDOR_FILE)
  const domain = await bundleVendor(
    join(toolchainRoot, 'packages/engine/compiler/src/domain-mount.ts'),
    '__renderSdkDomainMount',
    { toolchainRoot }
  )
  writeFileSync(join(workDir, 'vendor/domain-mount.min.js'), domain.text)
  vendorScripts.push('./vendor/domain-mount.min.js')
  const world = opts[compiledWorld]
  const effects = opts[compiledEffects]
  if (world) {
    const module = await bundleVendor(
      join(toolchainRoot, 'packages/engine/compiler/src/world-mount.ts'),
      '__renderSdkWorld',
      { toolchainRoot }
    )
    writeFileSync(join(workDir, 'vendor/world-mount.min.js'), module.text)
    vendorScripts.push('./vendor/world-mount.min.js')
  }
  const unique: Array<{ key: string; id: string; dir: string }> = []
  const seen = new Set<string>()
  for (const inst of instances) {
    const key = manifestKey(inst.id, inst.version)
    if (seen.has(key)) continue
    seen.add(key)
    const dir = opts.componentDirs.get(inst.id)
    if (dir) unique.push({ key, id: inst.id, dir })
  }

  // 宿主级 vendor：game 原语始终可用（ctx.primitives）；three 只在工程需要时注入（按需加载）
  const gameEntry = join(toolchainRoot, 'packages/engine/game/src/index.ts')
  if (existsSync(gameEntry)) {
    const gv = await bundleVendor(gameEntry, '__renderSdkGame', { toolchainRoot })
    writeFileSync(join(workDir, 'vendor/game.min.js'), gv.text)
    vendorScripts.push('./vendor/game.min.js')
  }
  // authoring 通道：与 game 同级——始终可用，是否使用由组件决定。
  // 只打 solve/query 两条通道；checkDoc 不进页面（它带 zod，编译期在 node 侧做闭包预检）。
  const authoringEntry = join(toolchainRoot, AUTHORING_VENDOR_ENTRY)
  if (existsSync(authoringEntry)) {
    const av = await bundleVendor(authoringEntry, '__renderSdkAuthoringVendor', { toolchainRoot })
    writeFileSync(join(workDir, AUTHORING_VENDOR_FILE), av.text)
    vendorScripts.push('./' + AUTHORING_VENDOR_FILE)
  }
  {
    const vector = await bundleVendor(
      join(toolchainRoot, 'packages/engine/compiler/src/adapters/vector-page.ts'),
      '__renderSdkVector',
      { toolchainRoot }
    )
    writeFileSync(join(workDir, 'vendor/vector.min.js'), vector.text)
    vendorScripts.push('./vendor/vector.min.js')
  }
  let sceneBrowserSolver: string | undefined
  if (plan.envRequirement.requiresThree) {
    const contents = opts.pathTracing
      ? THREE_VENDOR_ENTRY +
        "\nexport { PathTracingSceneGenerator, PhysicalPathTracingMaterial, DenoiseMaterial } from 'three-gpu-pathtracer'\nexport { MeshBVH, MeshBVHUniformStruct, FloatVertexAttributeTexture, BVHShaderGLSL } from 'three-mesh-bvh'"
      : THREE_VENDOR_ENTRY
    const threeVendor = await bundleVendor({ contents, resolveDir: toolchainRoot }, 'THREE', {
      toolchainRoot
    })
    writeFileSync(join(workDir, THREE_VENDOR_FILE), threeVendor.text)
    const adapter = await bundleVendor(
      join(toolchainRoot, 'packages/engine/compiler/src/adapters/three-page.ts'),
      '__renderSdkThreeAdapter',
      { toolchainRoot }
    )
    writeFileSync(join(workDir, THREE_ADAPTER_FILE), adapter.text)
    vendorScripts.push('./' + THREE_VENDOR_FILE, './' + THREE_ADAPTER_FILE)
    // 模型/场景构造：能力包 vendor 与 three 分开，但内部 'three' 别名到全局那一份（不打包第二份）
    // 模块的全局名与公开 API 的全局名必须分开：同名时 install() 会看见「自己」而直接返回，
    // 拿到的是模块命名空间（没有 build），表现为「vendor 注入了但 ctx.scene3d 不可用」（实测踩过）。
    const scene3dVendor = await bundleVendor(join(toolchainRoot, SCENE3D_ADAPTER_ENTRY), '__renderSdkScene3dVendor', {
      toolchainRoot,
      aliasThree: join(toolchainRoot, SCENE3D_THREE_SHIM)
    })
    writeFileSync(join(workDir, SCENE3D_VENDOR_FILE), scene3dVendor.text)
    vendorScripts.push('./' + SCENE3D_VENDOR_FILE)
    sceneBrowserSolver = sha256Hex([scene3dVendor.digest, threeVendor.digest].join(':'))
  }
  // pixi 通道：核心用官方 UMD 单文件原样复制，选中滤镜单独打包并别名到全局 PIXI。
  // 顺序固定：核心先定义 window.PIXI，滤镜与适配器在它之后加载。
  if (plan.envRequirement.requiresPixi) {
    const pixiRoot = installedPackageRoot(toolchainRoot, 'pixi.js')
    const pixiCore = pixiRoot ? join(pixiRoot, PIXI_CORE_DIST.slice('node_modules/pixi.js/'.length)) : ''
    if (!existsSync(pixiCore))
      throw new Error(
        'E_PIXI_VENDOR_MISSING: ' + PIXI_CORE_DIST + ' not found (run npm ci so the locked pixi.js build is present)'
      )
    copyFileSync(pixiCore, join(workDir, PIXI_CORE_VENDOR_FILE))
    assertPixiPackages(
      (id) => {
        const root = installedPackageRoot(toolchainRoot, id)
        return root ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) : null
      },
      readFileSync(pixiCore).equals(readFileSync(join(workDir, PIXI_CORE_VENDOR_FILE)))
    )
    const pixiFilters = await bundleVendor(
      { contents: PIXI_FILTERS_ENTRY, resolveDir: toolchainRoot },
      'PIXI_FILTERS',
      {
        toolchainRoot,
        aliasPixiCore: join(toolchainRoot, PIXI_CORE_SHIM)
      }
    )
    writeFileSync(join(workDir, PIXI_FILTERS_VENDOR_FILE), pixiFilters.text)
    const pixiAdapter = await bundleVendor(join(toolchainRoot, PIXI_ADAPTER_ENTRY), '__renderSdkPixiAdapter', {
      toolchainRoot
    })
    writeFileSync(join(workDir, PIXI_ADAPTER_FILE), pixiAdapter.text)
    // 栅格通道（C3）：6 枚栅格原子的像素算子来自 @framegantry/raster，页面侧只拿 vendor 里的那张表。
    // 与 pixi 同一段注入：只有声明了 pixi 的工程才需要它（其它工程的宿主标记因此逐位不变）。
    const rasterAdapter = await bundleVendor(join(toolchainRoot, RASTER_ADAPTER_ENTRY), '__renderSdkRaster', {
      toolchainRoot
    })
    writeFileSync(join(workDir, RASTER_VENDOR_FILE), rasterAdapter.text)
    vendorScripts.push('./' + PIXI_CORE_VENDOR_FILE, './' + PIXI_FILTERS_VENDOR_FILE, './' + PIXI_ADAPTER_FILE)
    vendorScripts.push('./' + RASTER_VENDOR_FILE)
  }

  const globals = new Map<string, string>()
  const bundles = new Map<string, { digest: string; file: string }>()
  const scriptFiles: string[] = []
  const sceneBindings = new Map<string, string>()
  for (const [i, u] of unique.entries()) {
    const g = globalNameFor(i)
    const entryTs = join(u.dir, 'src/index.ts')
    const entryJs = join(u.dir, 'src/index.js')
    const entry = existsSync(entryTs) ? entryTs : entryJs
    const file = 'components/' + basename(u.dir) + '@' + (manifests.get(u.key)?.version ?? '0.0.0') + '.js'
    const b = await bundleComponent(entry, g)
    if (b.sceneBinding !== undefined) {
      if (!manifests.get(u.key)?.capabilities.requiresThree)
        throw new Error('E_SCENE_PREPARATION: producer requires the three channel: ' + u.id)
      sceneBindings.set(u.id, b.sceneBinding)
    }
    writeFileSync(join(workDir, file), b.text)
    globals.set(u.key, g)
    bundles.set(u.key, { digest: b.digest, file })
    if (side) {
      side.bundleInputs[u.key] = b.inputs
    }
    scriptFiles.push('./' + file)
  }

  const lintFindings = unique.flatMap((component) => {
    const tsPath = join(component.dir, 'src/index.ts')
    const jsPath = join(component.dir, 'src/index.js')
    const sourcePath = existsSync(tsPath) ? tsPath : jsPath
    if (!existsSync(sourcePath)) return []
    return scanPerFrameFullScreenGradient('components/' + component.id + '/src/index', readFileSync(sourcePath, 'utf8'))
  })

  // 场景作用域调色。**只有计划里声明了 LUT 资产才生效**：
  // 声明解析 → 作用链解算（每域最多一次、限色冲突在这里拒）→ 场景臂进 three 合成趟。
  // 全片臂（film scope，含显示参考层）在编码期生效，由 SDK 的 encode 路径接。
  const gradeChain = resolveGradeChain(
    gradeDeclsFrom(resolveGradeDeclarations(plan.assets ?? [], (id) => opts.componentDirs.get(id)))
  )
  const sceneGrade = gradeChain.scene ? { dim: gradeChain.scene.dim, entries: gradeChain.scene.entries } : null
  // 场景臂的**唯一消费方**是 three 合成趟（three-page 的 LUT 查表）。
  // 计划里声明了场景 LUT 却没有 three 实例时，它没有任何消费方——静默忽略等于
  // 「声明了却没生效」。按既有的编译期拒绝路径（与 E_PIXI_CAPABILITY_MISMATCH 同一条）
  // 明确报错：不新增判据、不改退出码口径。
  if (sceneGrade !== null) {
    const hasThree = instances.some((inst) => {
      const m = manifests.get(manifestKey(inst.id, inst.version))
      return m?.capabilities.requiresThree === true || m?.modality === 'three'
    })
    if (!hasThree)
      throw new Error(
        'E_GRADE_SCENE_NO_THREE: 场景作用域调色只由 three 合成趟消费，本计划没有 three 实例，' +
          '这条 LUT 声明将不生效；不允许静默忽略'
      )
  }

  const hostInstances = instances.map((inst) => {
    const m = manifests.get(manifestKey(inst.id, inst.version))
    // 各世界视图独立投影到自己的画布，设计空间到实例盒的变换仅由宿主 CSS 施加一次。
    const instanceEffects = effects?.instances.get(inst.instancePath)
    const worldView =
      instanceEffects?.views.length ||
      instanceEffects?.cuts.length ||
      instanceEffects?.lamps.length ||
      world?.sources.some((s) => s.readers.some((r) => r.instancePath === inst.instancePath))
    const viewport = worldView ? plan.components.find((c) => c.instancePath === inst.instancePath)?.rect : undefined
    const design = worldView ? m?.layout : undefined
    const needsThree = m?.capabilities.requiresThree === true || m?.modality === 'three'
    const needsPixi = m?.capabilities.requiresPixi === true || m?.modality === 'pixi'
    // 声明了 pixi 通道但计划没要求注入 vendor：编译期失败，不产出「注入了却拿不到 ctx.pixi」的页面
    if (needsPixi && !plan.envRequirement.requiresPixi)
      throw new Error(
        'E_PIXI_CAPABILITY_MISMATCH: ' +
          inst.id +
          '@' +
          inst.version +
          ' uses modality pixi but manifest.capabilities.requiresPixi is false'
      )
    return {
      instancePath: inst.instancePath,
      componentId: inst.id,
      globalName: globals.get(manifestKey(inst.id, inst.version)) ?? '__rc_missing',
      startFrame: inst.startFrame,
      endFrame: inst.endFrame,
      instanceSeed: deriveInstanceSeed(plan.seed, inst.instancePath),
      slots: inst.slots,
      ...(inst.resultRefs ? { resultRefs: inst.resultRefs } : {}),
      ...(opts.resultInputs?.[inst.instancePath] ? { resultInputs: opts.resultInputs[inst.instancePath] } : {}),
      allowedTokens: plan.components.find((x) => x.instancePath === inst.instancePath)?.themeTokensUsed ?? [],
      // rect 来自 plan（缺省整帧）；layout 只在 manifest 显式声明时下传
      // （迁移补的缺省值不进这里：那会让「没声明设计空间」的组件在 1080p 上整体缩放，
      //  与「缺省时行为与今天一致」冲突）。
      ...(() => {
        const pc = plan.components.find((x) => x.instancePath === inst.instancePath)
        if (!pc) return {}
        const own = manifests.get(manifestKey(inst.id, inst.version))
        return {
          ...(pc.rect ? { rect: pc.rect } : {}),
          ...(own?.layout ? { layout: own.layout } : {})
        }
      })(),
      // 缺 token 时 threeConfigFor 抛 E_THREE_TOKEN_MISSING：让编译期失败，而不是渲染出「默认外观」
      ...(needsThree
        ? {
            three: {
              ...threeConfigFor(opts.theme, {
                instancePath: inst.instancePath,
                width: design?.designWidth ?? viewport?.w ?? plan.compositionWidth,
                height: design?.designHeight ?? viewport?.h ?? plan.compositionHeight,
                grade: sceneGrade
              }),
              ...(instanceEffects ? { effects: instanceEffects } : {})
            }
          }
        : {}),
      ...(needsPixi
        ? {
            pixi: pixiConfigFor(opts.theme, {
              instancePath: inst.instancePath,
              width: plan.compositionWidth,
              height: plan.compositionHeight,
              fps: plan.fps
            })
          }
        : {}),
      // 层序由编译器产出：three 底层 / pixi 中层 / DOM 顶层。组件不自己插画布。
      layer: needsThree ? 1 : needsPixi ? 2 : 3,
      // 同一层序的捕获层标识（分层页按它隐藏别的层）
      hostLayer: (needsThree ? 'three' : needsPixi ? 'pixi' : 'dom') as CaptureLayerId,
      // 模态下传只为统一渲染段的采样格：DOM 取 4，其余取 1。清单缺失时按 mixed（= 1）保守处理
      modality: (m?.modality ?? 'mixed') as 'dom' | 'pixi' | 'three' | 'mixed'
    }
  })

  if (effects) checkEffectCapacity(hostInstances)
  // 声明文本：项目里写在实例 slots 里的字符串（组件运行时可能再拼，那部分由页面侧按实际文本判）。
  const declaredTexts: string[] = []
  for (const inst of instances) collectSlotText(inst.slots, 0, declaredTexts)
  const fontRoot = existsSync(join(opts.repoRoot, 'components/themes', opts.themeId, 'theme.json'))
    ? opts.repoRoot
    : toolchainRoot
  const fontResult = emitFontFaces(opts.theme, opts.themeId, fontRoot, workDir, opts.themeFonts, declaredTexts)
  if (side) side.fontDigest = fontResult.fontDigest
  const themeCss = (opts.themeCss ?? themeToCss(opts.theme)) + (fontResult.css ? '\n' + fontResult.css : '')
  const mediaList = (plan as unknown as { mediaTracks?: Array<{ src: string; role: string }> }).mediaTracks ?? []
  const media = mediaList.map((m, i) => {
    const abs = join(opts.repoRoot, m.src)
    const base = m.src.split('/').pop() as string
    if (existsSync(abs)) {
      mkdirSync(join(workDir, 'assets'), { recursive: true })
      copyFileSync(abs, join(workDir, 'assets', base))
    }
    return {
      src: './assets/' + base,
      durationSec: (plan as unknown as { audioDurations?: Record<string, number> }).audioDurations?.[base] ?? 0,
      ...(opts.faults?.includes('no-media-id') ? {} : { id: 'media_' + (i + 1) + '_' + m.role })
    }
  })
  const videoLayer = await prepareLocalMediaLayer(
    opts.mediaLayer,
    hostInstances,
    plannedAssets,
    opts.componentDirs,
    workDir,
    plan
  )
  const scenePreparations: CompiledScenePreparations | undefined =
    sceneBrowserSolver && sceneBindings.size
      ? await compileScenePreparations(workDir, sceneBrowserSolver, plannedAssets, sceneBindings)
      : undefined
  const responseTrack = Object.values(opts.responseTrack ?? {}).some((frames) => Object.keys(frames).length > 0)
    ? opts.responseTrack
    : undefined
  const hostInput = {
    ...(world ? { world } : {}),
    ...(videoLayer ? { videoLayer } : {}),
    ...(opts.quality?.screenStep !== undefined ? { screenStep: opts.quality.screenStep } : {}),
    plan,
    instances: hostInstances,
    scriptFiles,
    vendorScripts,
    extraCss:
      themeCss +
      (opts.quality?.isolatePath
        ? 'html,body,#__stage{background:transparent!important}#__backdrop{display:none!important}.__inst:not(#__inst_' +
          hostInstances.findIndex((i) => i.instancePath === opts.quality?.isolatePath) +
          '){opacity:0!important}'
        : ''),
    media,
    themeTokens: opts.theme.tokens,
    assetMap,
    ...(scenePreparations ? { scenePreparations } : {}),
    assetVersions: Object.fromEntries(
      plannedAssets.map((asset) => [asset.componentId + '#' + asset.logicalPath, { digest: asset.sha256 }])
    ),
    preloadAssets,
    faults: opts.faults,
    ...(opts.cameraTrack ? { cameraTrack: opts.cameraTrack } : {}),
    ...(opts.shotExposure ? { shotExposure: opts.shotExposure } : {}),
    ...(opts.cameraPath ? { cameraPath: opts.cameraPath } : {}),
    ...(opts.subjectFocus?.length ? { subjectFocus: opts.subjectFocus } : {}),
    ...(responseTrack ? { responseTrack } : {}),
    ...(opts.solveRequirements?.length ? { solveRequirements: opts.solveRequirements } : {}),
    ...(opts.worldOwners?.length ? { worldOwners: opts.worldOwners } : {}),
    ...(opts.cameraWitness ? { cameraWitness: true } : {}),
    // 字体事实（cmap 区间 + advance）随页下发：加载、逐字符覆盖、宽度都按它判。
    ...(fontResult.facts.length > 0 ? { fontFacts: fontResult.facts } : {})
  }
  const html = renderHostHtml(hostInput)
  writeFileSync(join(workDir, 'index.html'), html)
  if (opts.localPreviewInstance !== undefined) {
    const preview = hostInstances.find((instance) => instance.instancePath === opts.localPreviewInstance)
    if (
      !preview ||
      !['shot.sprite-runner', 'shot.game-race'].includes(preview.componentId) ||
      !Number.isSafeInteger(plan.fps)
    )
      throw new Error(
        'E_LOCAL_PREVIEW: select an existing shot.sprite-runner or shot.game-race at an integer frame rate'
      )
    if (
      preview.componentId === 'shot.game-race' &&
      opts.solveRequirements?.some(({ instancePath }) => instancePath === preview.instancePath)
    )
      throw new Error('E_LOCAL_PREVIEW: a local race run cannot replace the explicitly requested offline solver')
    const previewVendor = await bundleVendor(
      join(toolchainRoot, 'packages/engine/game/src/preview-page.ts'),
      '__framegantryPreviewVendor',
      { toolchainRoot }
    )
    writeFileSync(join(workDir, 'vendor/local-preview.min.js'), previewVendor.text)
    const entry = join(workDir, 'local-preview.html')
    const previewHost = {
      ...hostInput,
      vendorScripts: [...vendorScripts, './vendor/local-preview.min.js'],
      localPreviewInstance: preview.instancePath
    }
    // Restart stores adopted controls, not a prior view or any process-global
    // cache. Seal only the state producers reachable from this preview; an
    // unrelated caption or output camera must not change their identity.
    const scope = new Set<string>([preview.instancePath])
    const scoped = () => hostInstances.filter(({ instancePath }) => scope.has(instancePath))
    for (let priorSize = 0; priorSize !== scope.size;) {
      priorSize = scope.size
      for (const owner of scoped()) {
        for (const ref of Object.values(owner.resultRefs ?? {})) scope.add(ref.instancePath)
        for (const instance of hostInstances)
          if (instance.instancePath.startsWith(owner.instancePath + '/')) scope.add(instance.instancePath)
      }
    }
    const producers = scoped().sort((a, b) => a.instancePath.localeCompare(b.instancePath))
    const usedIds = new Set(producers.map(({ componentId }) => componentId))
    const onlyThree = new Set([THREE_VENDOR_FILE, THREE_ADAPTER_FILE, SCENE3D_VENDOR_FILE].map((file) => './' + file))
    const onlyPixi = new Set(
      [PIXI_CORE_VENDOR_FILE, PIXI_FILTERS_VENDOR_FILE, PIXI_ADAPTER_FILE, RASTER_VENDOR_FILE].map(
        (file) => './' + file
      )
    )
    const localPreviewIdentity = digestOf({
      project: [
        realpathSync(opts.repoRoot),
        plan.compositionId,
        plan.fps,
        plan.seed,
        plan.compositionWidth,
        plan.compositionHeight
      ],
      // Include host implementation as well as scoped component and vendor
      // bytes. A compiler that no longer speaks this source shape must not
      // accept an old receipt even when its project description is identical.
      host: sha256Hex(previewHostImplementation()),
      producers: producers.map(({ globalName: _assigned, ...producer }) => ({
        ...producer,
        responses: responseTrack?.[producer.instancePath]
      })),
      scripts: [...usedIds].sort().map((id) => [id, currentComponentDigest(opts.componentDirs.get(id)!)]),
      vendors: previewHost.vendorScripts
        .filter(
          (file) =>
            (!onlyThree.has(file) || producers.some(({ three }) => !!three)) &&
            (!onlyPixi.has(file) || producers.some(({ pixi }) => !!pixi))
        )
        .map((file) => [file, sha256Hex(readFileSync(join(workDir, file)))]),
      assets: plannedAssets
        .filter(({ componentId }) => usedIds.has(componentId))
        .map(({ componentId, logicalPath, sha256 }) => [componentId, logicalPath, sha256])
        .sort(([a, b], [x, y]) => a!.localeCompare(x!) || b!.localeCompare(y!)),
      subjectFocus: opts.subjectFocus?.filter(({ owner }) => scope.has(owner)),
      owners: opts.worldOwners?.filter(({ instancePath }) => scope.has(instancePath)),
      solutions: opts.solveRequirements?.filter(({ instancePath }) => scope.has(instancePath))
    })
    writeFileSync(entry, renderHostHtml({ ...previewHost, localPreviewIdentity }))
    if (side) side.localPreviewEntry = entry
  }

  const structureFacts: StructureFacts = {
    compositionRootCount: (html.match(/data-composition-id=/g) ?? []).length,
    compositionId: plan.compositionId,
    hasTimeline: !(opts.faults ?? []).includes('no-notimeline'),
    hasNoTimelineFlag: html.includes('data-no-timeline'),
    mediaIds: [],
    dataWidth: plan.compositionWidth,
    dataHeight: plan.compositionHeight,
    dataFps: plan.fps,
    dataDuration: plan.durationFrames / plan.fps,
    timelineRegistryShape: (opts.faults ?? []).includes('no-notimeline') ? 'absent' : 'object'
  }

  const injectedResources: InjectedResource[] = [
    { kind: 'script', url: './vendor/gsap.min.js', componentId: null },
    ...scriptFiles.map((f) => ({ kind: 'script' as const, url: f, componentId: null }))
  ]

  const closure = computeClosure(instances, manifests, bundles)

  const artifact = {
    [Symbol.for('framegantry.BuildArtifact')]: true,
    planDigest: digestOf(plan),
    workDir,
    entry: join(workDir, 'index.html'),
    structureFacts,
    injectedResources,
    lintFindings,
    themeResolved: opts.theme,
    componentClosure: closure,
    assetFiles,
    hostHtmlDigest: sha256Hex(html)
  } as unknown as BuildArtifact

  // 捕获身份的唯一权威在编译产物一侧：在这一处封存，runtime 接纳/恢复/分片时验它。
  sealCaptureIntoArtifact({
    source: 'assembly',
    assemblyVersion: opts.assembly.version,
    assemblyDigest: opts.assembly.digest,
    roots: opts.assembly.roots,
    stages: opts.assembly.stages,
    atoms: opts.assembly.atoms,
    plan,
    artifact
  })

  if (world) worldManifests.set(artifact, world)
  registerCapabilities(artifact, hostInput)
  // 作用链只在这里解算一次，编码期读同一份（不产生第二条链）。
  attachGradeChain(artifact, gradeChain)

  // 层组作用域需要**真实分层产物**：整片页只有一个合成面，按它调色只能是全片。
  // 这里为每个实际用到的层产出自己的合成页（共用脚本/资产，只差「显示哪一层」），
  // 并把这批页的字节身份绑到产物上。未声明层组时一个文件都不多产。
  if (gradeChain.layers.length > 0) {
    const used = new Set<CaptureLayerId>(['backdrop'])
    for (const h of hostInstances) if (h.hostLayer) used.add(h.hostLayer)
    const layers = CAPTURE_LAYER_ORDER.filter((id) => used.has(id))
    // 声明了却本片没有这一层：不允许「声明了但没有作用对象」的无声出片。
    const declared = new Set<CaptureLayerId>(gradeChain.layers.flatMap((l) => l.layers))
    // ① 可分离性由「宿主这一块能不能单独交出背景」决定，**不由 LUT 的条数决定**。
    //
    //    宿主事实（两条都在源码里，不是推测）：不切透明时 three 块永远不透明——
    //    a. `adapters/three-page.ts` 的 WebGLRenderer 是 `alpha:false`；
    //    b. 渲染输出走合成趟，五个 pass 的 `gl_FragColor` 全部把 alpha 写死 1.0，
    //       而 `threeConfigFor` 的 `post.enabled` 恒为 true，所以没有「原生直渲」这条能保 alpha 的分支。
    //    于是画布矩形内没有几何体的像素画的就是 clearColor（color.surface）：不切透明时 three 块
    //    永远连这块底色一起交出，背景也就无法被独立调色。只把 renderer 改成 alpha:true 不够：
    //    合成趟仍写 alpha=1.0，各趟 target 也不传递覆盖。
    //
    //    两种能力分开，不混：
    //    · 统一映射——同一条 LUT 作用到 three 与 backdrop 两个块：每个可见像素各被调一次，
    //      等价于整帧调一次。不需要「两者是同一表面」，也不声称独立；不切捕获，放行。
    //    · 独立调色——three 与 backdrop 各一条不同 LUT：这时 three 层页改走**透明捕获**
    //      （`captureAlpha`：alpha:true、清屏 alpha 0、不写 scene.background、合成趟换 alpha 变体），
    //      这一块只交出几何体覆盖，背景由 backdrop 层负责，两块才真的分得开。
    //      只有「两者同时可见」的帧段要这么切：互不同时的镜头（满幅 3D / 只有背景）用不透明捕获
    //      就够，成片逐位不变——那是普通时空遮挡，不是烘底。
    // 谁被调、谁在哪些帧存在——这两条就够了，**不用 LUT 条数，也不把矩形满幅当几何覆盖**。
    //
    // 只要调色碰到 three 或 backdrop 里的**任一层**，而本片又有 three 块，两者在成片上就是
    // 连在一起的两块表面：
    //   · 只调 backdrop → 画布内那块烘入底色拿不到这次调色；
    //   · 只调 three   → 这次调色会顺带改掉画布内的主题底色。
    // 所以两种单层情形都要让 three 块单独交出覆盖（透明捕获），不能只有「两层各一条 LUT」才切。
    // 反过来，矩形盖满画幅**不能**用来证明「几何体盖满」：透明捕获下画布满幅但几何体不满幅时，
    // backdrop 依然可见。因此不再按矩形联合覆盖做取舍，只按「实例是否在该帧活动」逐实例判。
    const backdropGraded = declared.has('backdrop')
    const threeGraded = declared.has('three')
    const needsSeparatedCapture = used.has('three') && (backdropGraded || threeGraded)
    const instanceNeedsAlpha = (i: { startFrame: number; endFrame: number }): boolean =>
      needsSeparatedCapture && i.startFrame < plan.durationFrames && i.endFrame > 0
    // ② 只有**静态可证**「three 在每一帧都联合盖满画幅」时，backdrop 才没有可见像素。
    //    互不同时的实例矩形不能直接相加；活动窗口外的帧必须算进证明。
    if (
      // 只有在**不分离捕获**时，不透明画布盖满才真的让 backdrop 没有可见像素；
      // 一旦切了透明捕获，画布满幅不等于几何满幅，这条拒绝就不成立（也不该拦）。
      !needsSeparatedCapture &&
      declared.has('backdrop') &&
      threeCoversEveryFrame(hostInstances, plan.durationFrames, plan.compositionWidth, plan.compositionHeight)
    )
      throw new Error(
        'E_GRADE_LAYERS_OCCLUDED: three 在片长内每一帧都联合盖满画幅，backdrop 没有可见像素；' +
          '单独调 backdrop 不会产生任何可见变化（这是遮挡，不是可分离的层）'
      )
    const missing = [...declared].filter((id) => !used.has(id))
    if (missing.length > 0)
      throw new Error(
        'E_GRADE_LAYERS_NO_SUCH_LAYER: LUT 声明作用于 ' +
          missing.join(', ') +
          '，但本片没有这些层的任何实例；不允许静默产出一份「声明了却没作用对象」的成片'
      )
    // 每层「没有实例活动」的绝对帧区间：透明捕获的证明只落在这里（空窗口必须全透明）。
    // 活动窗口口径与宿主 drawAt 一致：f ∈ [startFrame, endFrame)。
    const emptyWindowsOf = (id: CaptureLayerId): Array<{ start: number; end: number }> => {
      const covered = new Uint8Array(Math.max(0, plan.durationFrames))
      for (const h of hostInstances) {
        if (h.hostLayer !== id) continue
        const from = Math.max(0, h.startFrame)
        const to = Math.min(plan.durationFrames - 1, h.endFrame - 1)
        for (let f = from; f <= to; f++) covered[f] = 1
      }
      const out: Array<{ start: number; end: number }> = []
      let open = -1
      for (let f = 0; f < covered.length; f++) {
        if (covered[f] === 0) {
          if (open < 0) open = f
        } else if (open >= 0) {
          out.push({ start: open, end: f - 1 })
          open = -1
        }
      }
      if (open >= 0) out.push({ start: open, end: covered.length - 1 })
      return out
    }
    const entries: Partial<Record<CaptureLayerId, LayerCaptureEntry>> = {}
    for (const id of layers) {
      // 透明捕获**逐实例**判：只有在该帧段活动的 three 实例才切，不是「一处命中整页全切」。
      // 其它层的页字节不变，整片页永不走这条分支。
      const layerInput =
        id === 'three' && needsSeparatedCapture
          ? {
              ...hostInput,
              layerFilter: id,
              instances: hostInput.instances.map((i) =>
                i.three && instanceNeedsAlpha(i) ? { ...i, three: { ...i.three, captureAlpha: true } } : i
              )
            }
          : { ...hostInput, layerFilter: id }
      const page = renderHostHtml({ ...layerInput, captureSubdir: true })
      mkdirSync(join(workDir, 'capture-pages'), { recursive: true })
      const file = join(workDir, 'capture-pages/index.layer-' + id + '.html')
      writeFileSync(file, page)
      entries[id] = {
        file,
        digest: sha256Hex(page),
        ...(id === 'three' && needsSeparatedCapture ? { captureAlpha: true, emptyWindows: emptyWindowsOf(id) } : {})
      }
    }
    attachLayerCaptureBinding(artifact, {
      version: LAYER_CAPTURE_VERSION,
      layers,
      entries,
      layerPlanDigest: layerPlanDigestOf({ layers, entries })
    })
  }

  const displayReference = opts.displayReferenceInstances ?? []
  const displayPaths = new Set(displayReference)
  const shutters = new Map<string, number>()
  const windows = effects?.shutters ?? []
  const timedDom = windows.flatMap((c) => (c.target === 'scene' ? [] : c.target.dom))
  if (opts.instanceShutter !== undefined || timedDom.length) {
    const scales = opts.instanceShutter === undefined ? {} : opts.instanceShutter
    if (
      !opts.subframe ||
      !scales ||
      typeof scales !== 'object' ||
      Array.isArray(scales) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(scales))
    )
      throw new Error('E_EXPOSURE_INSTANCE: expected an instance scale map on a subframe page')
    for (const [path, scale] of Object.entries({
      ...scales,
      ...Object.fromEntries(timedDom.map((path) => [path, 1]))
    })) {
      const target = hostInstances.find((i) => i.instancePath === path)
      if (
        !Number.isFinite(scale) ||
        scale < 0 ||
        scale > 1 ||
        !target ||
        target.modality !== 'dom' ||
        target.hostLayer !== 'dom' ||
        target.pixi ||
        target.three ||
        displayPaths.has(path) ||
        opts.localPreviewInstance !== undefined ||
        responseTrack?.[path] ||
        Object.keys(target.resultInputs ?? {}).length ||
        Object.keys(target.resultRefs ?? {}).length ||
        opts.solveRequirements?.some((s) => s.instancePath === path) ||
        opts.worldOwners?.some((s) => s.instancePath === path) ||
        world?.sources.some((s) => s.readers.some((r) => r.instancePath === path)) ||
        hostInstances.some((i) => Object.values(i.resultRefs ?? {}).some((r) => r.instancePath === path))
      )
        throw new Error('E_EXPOSURE_INSTANCE: expected an independent DOM instance and scale in [0,1] at ' + path)
      shutters.set(path, scale)
    }
  }
  if (
    displayReference.length &&
    (!opts.subframe ||
      displayPaths.size !== displayReference.length ||
      displayReference.some(
        (path) => !hostInstances.some((i) => i.instancePath === path && i.hostLayer === 'dom' && i.modality === 'dom')
      ))
  )
    throw new Error('E_EXPOSURE_DISPLAY_REFERENCE: requires subframe and unique DOM instance paths')
  if (
    displayPaths.size &&
    hostInstances.some((i) =>
      Object.values(i.resultRefs ?? {}).some(
        (ref) => displayPaths.has(ref.instancePath) !== displayPaths.has(i.instancePath)
      )
    )
  )
    throw new Error(
      'E_EXPOSURE_DISPLAY_REFERENCE: scene and display-reference instances cannot share result references'
    )
  if (displayReference.length && gradeChain.layers.length)
    throw new Error('E_EXPOSURE_LAYER_ORDER: display reference does not make separately graded scene layers composable')

  // 子帧页只在编译选项显式要求时多产一份（内部运动模糊链）；整片页不受影响。
  if (opts.subframe === true) {
    mkdirSync(join(workDir, 'capture-pages'), { recursive: true })
    const exposureFile = join(workDir, 'capture-pages/index.exposure.html')
    const source = side?.[exposureResponseSource]
    const integerOnly = !source && responseTrack !== undefined
    const exposureInput = { ...hostInput, subframe: true, captureSubdir: true, sealResponse: source !== undefined }
    writeFileSync(
      exposureFile,
      renderHostHtml({
        ...exposureInput,
        ...(shutters.size
          ? {
              instances: hostInstances.map((i) =>
                shutters.has(i.instancePath)
                  ? {
                      ...i,
                      shutterScale: timedDom.includes(i.instancePath)
                        ? windows
                            .filter((c) => c.target !== 'scene' && c.target.dom.includes(i.instancePath))
                            .map(({ span, scale }) => ({ span, scale }))
                        : shutters.get(i.instancePath)
                    }
                  : i
              )
            }
          : {}),
        ...(displayPaths.size ? { exposureDisplayPaths: displayPaths } : {})
      })
    )
    const overlay = displayPaths.size
      ? renderHostHtml({ ...exposureInput, exposureDisplayPaths: displayPaths, exposureOverlay: true })
      : undefined
    attachExposurePage(artifact, exposureFile, overlay, { ...(source ? { source } : {}), integerOnly })
    if (windows.length) exposureWindows.set(artifact, windows)
  }

  return artifact
}

/**
 * 【字体】把主题声明的字体发出去，并复制文件。
 *
 * 缺文件不再「保留规则让 404 真的发生」：那会变成「CSS 里声明了 family、实际回退到别的字体」，
 * 画面看着出得来、字形却悄悄换了——排版错位与缺字都从这里开始，且没有任何报错。
 * 字体本身的许可/授权不在引擎判定范围（不要求声明或审批），但**文件必须在**：这是技术前提。
 */
export function emitFontFaces(
  _theme: ResolvedTheme,
  themeId: string,
  repoRoot: string,
  workDir: string,
  fonts?: Array<{ family: string; src: string; weight?: string; style?: string }>,
  declaredTexts: readonly string[] = []
): { css: string; facts: FontFactForPage[]; fontDigest?: string } {
  if (!fonts || fonts.length === 0) return { css: '', facts: [] }
  mkdirSync(join(workDir, 'assets'), { recursive: true })
  const lines: string[] = []
  const facts: FontFactForPage[] = []
  const hashes: string[] = []
  const themeDir = join(repoRoot, 'components/themes', themeId)
  for (const f of fonts) {
    const src = join(themeDir, f.src)
    const base = '/' + f.src.split('/').pop()
    // 路径范围：字体必须落在主题目录内（`../` 逃逸不因为「文件恰好存在」被放行）
    if (!src.startsWith(themeDir + sep))
      throw new Error(
        'E_FONT_PATH: theme ' +
          themeId +
          ' declares font "' +
          f.family +
          '" at ' +
          f.src +
          ' which escapes the theme directory'
      )
    if (!existsSync(src))
      throw new Error(
        'E_FONT_FILE_MISSING: theme ' +
          themeId +
          ' declares font "' +
          f.family +
          '" at ' +
          f.src +
          ' but the file is not on disk; a @font-face pointing at a missing file is a 404 and the run silently falls back to another family'
      )
    // 格式 / 字节 / 无可执行内容：与 manifest 资产同一套判据（kind = font），不另立一份规则。
    // 许可仍不在引擎判定范围——这里只判「这份字节能不能当字体加载」。
    if (!realpathSync(src).startsWith(realpathSync(themeDir) + sep))
      throw new Error('E_FONT_PATH: font symlink escapes theme')
    const bytes = readFileSync(src)
    assertAssetUsable({ kind: 'font', logicalPath: f.src, bytes })
    hashes.push(sha256Hex(bytes))
    // 字形覆盖：读字体自己的 cmap 判**声明文本**。这是编译期能证明的那一半；
    // 运行期那一半在页面里对**实际渲染出来的文本**再判一次（见 font-ready.ts）。
    const parsed = readFontFacts(src, bytes)
    // 多字面主题必须按实际文本节点选择字体，不能要求每个字面都覆盖全部槽位。
    for (const text of fonts.length === 1 ? declaredTexts : []) {
      for (const ch of text) {
        const cp = ch.codePointAt(0) ?? 0
        if (cp === 9 || cp === 10 || cp === 13 || cp === 32 || cp === 8204 || cp === 8205) continue
        if (!coversCodepoint(parsed, cp))
          throw new Error(
            'E_FONT_GLYPH_MISSING: theme ' +
              themeId +
              ' font "' +
              f.family +
              '" (' +
              parsed.format +
              ') has no glyph for U+' +
              cp.toString(16).toUpperCase() +
              ' used by declared text ' +
              JSON.stringify(text.slice(0, 24))
          )
      }
    }
    copyFileSync(src, join(workDir, 'assets', f.src.split('/').pop() as string))
    lines.push(
      '@font-face { font-family: "' +
        f.family +
        '"; src: url("./assets' +
        base +
        '");' +
        (f.weight ? ' font-weight: ' + f.weight + ';' : '') +
        (f.style ? ' font-style: ' + f.style + ';' : '') +
        // 首帧必须等真实字体：block 让未加载完时不进入回退渲染（回退字族的字宽不同，
        // 排版会整体偏移且不报错）。就绪判定在 __ready 的 FONTS 通道里。
        ' font-display: block;' +
        ' }'
    )
    facts.push({
      family: f.family,
      ...(f.weight ? { weight: f.weight } : {}),
      ...(f.style ? { style: f.style } : {}),
      unitsPerEm: parsed.unitsPerEm,
      ranges: parsed.ranges
    })
  }
  return { css: lines.join('\n'), facts, fontDigest: digestOf({ fonts, hashes }) }
}

export function cssVarName(token: string): string {
  // CSS 变量名是 <dashed-ident>，不允许出现点号（--color.surface 会让整条声明失效，
  // 组件 background 变透明 → 整帧全黑，会丢失背景）。
  return '--' + token.replace(/[^A-Za-z0-9_-]/g, '-')
}

export function themeToCss(theme: ResolvedTheme): string {
  const lines = [':root {']
  for (const [k, v] of Object.entries(theme.tokens)) lines.push('  ' + cssVarName(k) + ': ' + v + ';')
  lines.push('}')
  return lines.join('\n')
}

export type { ObservedShotFraming } from '@framegantry/scene3d/internal'

export { readVehicleCaptureClock, type VehicleCaptureClock } from './vehicle-capture.ts'
