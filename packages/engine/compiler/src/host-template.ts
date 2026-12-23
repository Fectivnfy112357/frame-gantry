import type { SubjectFocusIntent } from './subject-focus.ts'
import type { CompiledWorld } from './world-definition.ts'
import { captureSessionSource } from './capture-session.ts'
import { encodeCheckpointJson } from '@framegantry/authoring/internal'
import type { CompiledScenePreparations } from './scene-preparations.ts'
import { SCENE_PRODUCER_EXPORT } from './scene-input-binding.ts'
import type { PreparedLocalMediaLayer } from './local-media.ts'
import { EXPOSURE_DOM_PAGE_INLINE } from './exposure-dom.ts'
import type { RenderPlan, ResultRef } from '@framegantry/schema'
import type { ThreeInstanceConfig } from './adapters/three.ts'
import type { PixiInstanceConfig } from './adapters/pixi.ts'
import { shotExposureAt, type ShotExposureIntent } from './shot-exposure.ts'
import { READY_AGGREGATION_SOURCE } from './ready.ts'
import { FONT_READY_INLINE } from './font-ready.ts'
import type { FontFactForPage } from './font-ready.ts'
import { SUPERSAMPLE_POLICY, SUPERSAMPLE_PAGE_INLINE } from './supersample.ts'
import { AUTHORING_PAGE_INLINE } from './authoring-channel.ts'
import { DOM_ATOM_PAGE_INLINE } from './dom-atom.ts'
import type { ResponseFrameValue } from './response-track.ts'
import type { ResultInputs } from './result-declarations.ts'
import type { SolverInterpretation } from './domain-solve.ts'
import type { CaptureLayerId } from '@framegantry/schema/internal/layers'

export type CompileFault =
  | 'no-root' // SIL-02：去掉 <main data-composition-id>
  | 'no-notimeline' // SIL-03：不写 window.__timelines，也不写 data-no-timeline
  | 'truncate-meta' // SIL-06：宿主 trace 只留第一行（runtime 层执行）
  | 'empty-log' // SIL-06：清空 render 日志（runtime 层执行）
  | 'no-media-id' // SIL-04：媒体元素缺 id（G6-e 与 lint 各自独立发现）

export interface HostInstance {
  shutterScale?: number | { span: [number, number]; scale: number }[]
  instancePath: string
  /**
   * 实例在**合成画幅**内的矩形（plan 0.3.0 的 `rect`，缺省 = 整帧）。
   * 与 `layout` 不在同一坐标系：rect 是摆位，layout 是组件内部的设计空间。
   */
  rect?: { x: number; y: number; w: number; h: number }
  /**
   * 组件声明的设计空间（manifest 1.2.0 的 `layout`）。
   * **只有声明了才缩放**：没声明的组件按今天的绝对像素排版，逐位不变。
   */
  layout?: { designWidth: number; designHeight: number; origin: 'top-left' | 'center' }
  /** 组件 id：ctx.asset() 按它找资产映射的命名空间 */
  componentId: string
  globalName: string
  startFrame: number
  endFrame: number
  instanceSeed: number
  slots: Record<string, unknown>
  resultRefs?: Record<string, ResultRef>
  resultInputs?: ResultInputs
  allowedTokens: string[]
  /** three 实例的场景配置（主题派生）；非 3D 实例为 undefined */
  three?: ThreeInstanceConfig
  /** pixi 实例的栅格配置（主题派生）；非栅格实例为 undefined */
  pixi?: PixiInstanceConfig
  /** 叠放层序：1 = three 底层 / 2 = pixi 中层 / 3 = DOM 顶层 */
  layer: number
  /**
   * 该实例落在哪个**捕获层**：由 layer 换算，与 z-index 同源。
   * 分层捕获页按它写 data-fg-layer（CSS 据此隐藏别的层）；整片页不写这个属性。
   */
  hostLayer?: CaptureLayerId
  /**
   * 组件模态（manifest.modality）：统一渲染段按它取采样格。
   * 只有 DOM（矢量路径所在模态）拿到 > 1 的采样格，其余模态保持 1。
   * 缺省（例如只构造宿主标记的单测）按 1 处理：不写就等于不开。
   */
  modality?: 'dom' | 'pixi' | 'three' | 'mixed'
}

export interface HostTemplateInput {
  localPreviewInstance?: string
  localPreviewIdentity?: string
  cameraWitness?: boolean
  screenStep?: number | 'free'
  plan: RenderPlan
  instances: HostInstance[]
  scriptFiles: string[]
  /** 宿主级 vendor 脚本（gsap 之后的顺序：game、three、three-adapter） */
  vendorScripts?: string[]
  extraCss: string
  media?: Array<{ src: string; id?: string; durationSec?: number }>
  videoLayer?: PreparedLocalMediaLayer
  hasNoTimelineFlag?: boolean
  themeTokens?: Record<string, string>
  /** 静态可枚举的资产映射：<componentId>#<logicalPath> → URL（唯一产源是编译器） */
  assetMap?: Record<string, string>
  assetVersions?: Record<string, { digest: string }>
  scenePreparations?: CompiledScenePreparations
  /** required 资产的预取条目（只覆盖 required，不是整份清单预加载） */
  preloadAssets?: string[]
  faults?: CompileFault[]
  /** 镜头尺度参照解出的逐帧位姿（装配线专用）；缺省时组件自己管相机，行为不变。 */
  cameraTrack?: Array<{
    frame: number
    position: number[]
    target: number[]
    fov: number
    roll?: number
    depthOfField?: { near: number; far: number; cocScale: number }
  }>
  cameraPath?: import('@framegantry/authoring').CameraPlan
  subjectFocus?: readonly SubjectFocusIntent[]
  shotExposure?: readonly ShotExposureIntent[]
  /** 装配镜声明的响应曲线解出的逐帧响应值（实例规范路径 → 绝对帧 → 值）；缺省无。 */
  responseTrack?: Record<string, Record<number, ResponseFrameValue>>
  /** Only Assembly's bound response declarations can materialize a sealed sample. */
  sealResponse?: boolean
  solveRequirements?: SolverInterpretation['solveRequirements']
  /** Compiler-private ownership map, never serialized into RenderPlan or ResultRef. */
  world?: CompiledWorld
  worldOwners?: readonly { instancePath: string; ownerKey: string }[]
  /**
   * 分层捕获页：只显示该层，其它层与铺底容器隐藏。
   * 缺省（undefined）= 整片页，页面标记与行为逐位不变。
   */
  exposureDisplayPaths?: ReadonlySet<string>
  exposureOverlay?: boolean
  layerFilter?: CaptureLayerId
  /** 辅助合成页与主入口共享资源根。 */
  captureSubdir?: boolean
  /**
   * 子帧页：宿主按**真实小数时间**绘制（`tl.time() * FPS`），不四舍五入到整数帧。
   * 缺省 false = 整片页的绘制时间口径逐字不变（整数帧）。
   */
  subframe?: boolean
  /**
   * 主题声明的字体族：给了就把「字体真的加载成这个族」并进 __ready；
   * 缺省（没有声明字体）= 页面行为逐位不变。
   */
  fontFacts?: FontFactForPage[]
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 六条结构标记的唯一产源，逐条对应 宿主结构 子判据：
 *  a data-composition-id 恰好一次（在 <main> 上）
 *  b data-width/height/fps/duration 取自 plan 的 composition* 与 durationFrames/fps
 *    〔实测 2026-12-08〕宿主 data-duration 的单位是秒：data-duration=24 + fps=24 → 576 帧。
 *  c window.__timelines 为按 id 键控的对象
 *  d hasTimeline=false 时组合根带 data-no-timeline
 *  e 媒体元素 id 用 media_<n>_ 前缀与组件内部 id 隔离（由组件 mount 负责）
 *  f index.html 落在 workDir 根
 */
/** Render the actual embedded preview machinery with a canonical empty
 * project. This binds executable code, not a source file absent from the SDK
 * or unrelated project captions, cameras and asset declarations. */
export function previewHostImplementation(): string {
  return renderHostHtml({
    plan: {
      compositionId: '__preview_host_implementation__',
      compositionWidth: 1,
      compositionHeight: 1,
      durationFrames: 1,
      fps: 1,
      seed: 0
    } as RenderPlan,
    localPreviewInstance: '__preview_target__',
    instances: [],
    scriptFiles: [],
    extraCss: ''
  })
}

export function renderHostHtml(input: HostTemplateInput): string {
  const { plan, instances, scriptFiles, extraCss, layerFilter } = input
  const fontFacts = input.fontFacts ?? []
  const subframe = input.subframe === true
  const preview = input.localPreviewInstance
  // 分层页的页面底色必须透明：不透明底会把「其它层」当成黑色画进去，合成时无法分辨。
  // 铺底层（backdrop）页保留底色——它就是整片页里那块不可见的整帧背景。
  const transparentPage = input.exposureOverlay || (layerFilter !== undefined && layerFilter !== 'backdrop')
  const pageBg = transparentPage ? 'transparent' : '#000'
  const themeTokens = input.themeTokens ?? {}
  const media = input.media ?? []
  const faults = input.faults ?? []
  const durationSeconds = plan.durationFrames / plan.fps
  // hasTimeline=false 时宿主需要 data-no-timeline；但 SIL-03 的构造是「两者都缺」，
  // 因此故障注入一律不写该属性（flag 与 registry 同源，才可能复现 45s 等待）。
  const emitNoTimelineFlag = input.hasNoTimelineFlag === true && !faults.includes('no-notimeline')

  const rootAttrs = [
    preview
      ? ' data-local-preview="true"'
      : faults.includes('no-root')
        ? ''
        : ' data-composition-id="' + esc(plan.compositionId) + '"',
    ' data-width="' + String(plan.compositionWidth) + '"',
    ' data-height="' + String(plan.compositionHeight) + '"',
    ' data-fps="' + String(plan.fps) + '"',
    ' data-duration="' + String(durationSeconds) + '"',
    emitNoTimelineFlag ? ' data-no-timeline=""' : ''
  ].join('')

  // 层序由编译器产出：z-index 让 three / pixi / DOM 三段叠放与实例顺序解耦，
  // 组件不自己插画布，也不靠「谁先声明谁在下」这种隐式规则。
  // 换算顺序固定：先按 layout 把组件内容缩放到它的设计尺寸，再由 rect 把该实例摆进画幅。
  // 两个字段都缺省时**必须逐位保持今天的标记形态**。
  const stageChildren = instances
    .map((i, n) => {
      const id = '__inst_' + n
      const hidden =
        input.exposureDisplayPaths &&
        input.exposureDisplayPaths.has(i.instancePath) !== (input.exposureOverlay === true)
      const mark = hidden ? ' data-fg-exposure-excluded=""' : ''
      const excludeStyle = hidden ? ';display:none!important' : ''
      // 捕获层标识只写进**分层页**：整片页的实例标记保持逐字不变（UT-HOST-01 的对照条件）。
      // 分层页用 CSS 决定「哪一层可见」，不自造第二条绘制路径。
      const layerOf = i.hostLayer ?? (i.layer === 1 ? 'three' : i.layer === 2 ? 'pixi' : 'dom')
      const dataAttr =
        ' data-instance="' +
        esc(i.instancePath) +
        '"' +
        (layerFilter !== undefined ? ' data-fg-layer="' + layerOf + '"' : '')
      // Pixi 纹理使用合成坐标，外层再套 rect 会缩放并二次平移。
      if ((!i.rect || i.layer === 2) && !i.layout)
        return (
          '<div class="__inst"' +
          mark +
          ' id="' +
          id +
          '"' +
          dataAttr +
          ' style="z-index:' +
          String(i.layer) +
          excludeStyle +
          '"></div>'
        )
      const box = i.rect ?? { x: 0, y: 0, w: plan.compositionWidth, h: plan.compositionHeight }
      const boxStyle = 'left:' + box.x + 'px;top:' + box.y + 'px;width:' + box.w + 'px;height:' + box.h + 'px'
      const z = 'z-index:' + String(i.layer) + ';'
      if (!i.layout)
        return (
          '<div class="__box"' +
          mark +
          ' style="' +
          z +
          boxStyle +
          excludeStyle +
          '"><div class="__inst" id="' +
          id +
          '"' +
          dataAttr +
          '></div></div>'
        )
      const sx = box.w / i.layout.designWidth
      const sy = box.h / i.layout.designHeight
      const origin = i.layout.origin === 'center' ? 'center center' : '0 0'
      const frameStyle =
        'width:' +
        i.layout.designWidth +
        'px;height:' +
        i.layout.designHeight +
        'px;transform:scale(' +
        sx +
        ',' +
        sy +
        ');transform-origin:' +
        origin
      return (
        '<div class="__box"' +
        mark +
        ' style="' +
        z +
        boxStyle +
        excludeStyle +
        '"><div class="__inst" id="' +
        id +
        '"' +
        dataAttr +
        ' style="' +
        frameStyle +
        '"></div></div>'
      )
    })
    .join('\n')

  const videoLayer = input.videoLayer
  const layerVideoHtml =
    videoLayer && (layerFilter === undefined || layerFilter === 'dom')
      ? (() => {
          const {
            rect: { x, y, w, h },
            mask,
            video,
            fps,
            startFrame,
            endFrame,
            sourceStartFrame
          } = videoLayer
          return (
            '<div data-fg-video-layer="" style="position:absolute;pointer-events:none;z-index:3;' +
            'left:' +
            x +
            'px;top:' +
            y +
            'px;width:' +
            w +
            'px;height:' +
            h +
            'px;overflow:hidden;mask-size:100% 100%;mask-repeat:no-repeat;mask-mode:alpha;mask-image:url(' +
            esc(mask) +
            ')">' +
            '<video muted preload="auto" id="media_' +
            (media.length + 1) +
            '_video" src="' +
            esc(video) +
            '" data-start="' +
            startFrame / fps +
            '" data-duration="' +
            (endFrame - startFrame) / fps +
            '" data-media-start="' +
            sourceStartFrame / fps +
            '" data-volume="0" style="position:absolute;left:0;top:0;width:' +
            w +
            'px;height:' +
            h +
            'px;object-fit:fill"></video></div>'
          )
        })()
      : ''
  const vendorScripts = (input.vendorScripts ?? []).map((f) => '<script src="' + esc(f) + '"></script>').join('\n')
  const scripts = scriptFiles.map((f) => '<script src="' + esc(f) + '"></script>').join('\n')
  // required 资产用 preload 表达「被引用」：编译器只在文件确实落盘时才发条目。
  const preload = (input.preloadAssets ?? [])
    .map((u) => '<link rel="preload" href="' + esc(u) + '" as="fetch" crossorigin>')
    .join('\n')
  // 资产映射：逐键赋值语句，静态可解析（不是一串 JSON 字符串，扫描正则下可见）。
  const assetMapLines = [
    '<script>',
    'window.__renderSdkAssets = Object.create(null);',
    'window.__fgSealedAssetVersions = ' + JSON.stringify(input.assetVersions ?? {}).replace(/</g, '\\u003c') + ';'
  ]
  for (const k of Object.keys(input.assetMap ?? {}).sort())
    assetMapLines.push(
      'window.__renderSdkAssets[' + JSON.stringify(k) + '] = ' + JSON.stringify((input.assetMap ?? {})[k]) + ';'
    )
  assetMapLines.push('</script>')
  const assetMapScript = assetMapLines.join('\n')

  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    ...(input.captureSubdir ? ['<base href="../">'] : []),
    preload,
    '<style>',
    'html,body{margin:0;padding:0;background:' + pageBg + ';overflow:hidden}',
    '#__stage{position:relative;width:' +
      plan.compositionWidth +
      'px;height:' +
      plan.compositionHeight +
      'px;overflow:hidden;background:' +
      pageBg +
      '}',
    '.__inst{position:absolute;inset:0;width:100%;height:100%}',
    // rect/layout 的摆位盒：只在声明了 rect 或 layout 时才出现在标记里（缺省标记不变）
    '.__box{position:absolute;overflow:hidden}',
    '.__inst canvas{display:block;width:100%;height:100%}',
    // 铺底容器：ctx.fill 只写这里，落在三层之下（z-index:0）。
    // 它不遮挡 three(1) / pixi(2) / DOM(3)；要「盖住」就用组件自己的元素，那才是覆盖。
    '#__backdrop{position:absolute;inset:0;z-index:0}',
    extraCss,
    ...(input.exposureDisplayPaths
      ? [
          '[data-fg-exposure-excluded]{display:none!important}',
          ...(input.exposureOverlay
            ? ['html,body,#__root,#__stage{background:transparent!important}', '#__backdrop{display:none!important}']
            : [])
        ]
      : []),
    // 分层页的底色覆盖放在主题 CSS 之后：主题里的 body 背景不能把「透明底」又填回去。
    // 分层页只显示这一层：其它实例隐藏但**照常绘制**（ctx.fill 写的是铺底容器，
    // 跳过绘制会让 backdrop 页拿不到主题铺底）。!important 压过 drawAt 写的行内 visibility。
    // 整片页不产这条规则（样式表逐字不变）。
    ...(layerFilter !== undefined
      ? [
          'html,body,#__stage{background:' +
            pageBg +
            ' !important}' +
            (layerFilter === 'backdrop'
              ? '.__inst{visibility:hidden !important}'
              : '.__inst:not([data-fg-layer="' + layerFilter + '"]){visibility:hidden !important}') +
            (layerFilter !== 'backdrop' ? '#__backdrop{display:none !important}' : '')
        ]
      : []),
    '</style></head><body>',
    '<main id="__root"' + rootAttrs + '>',
    '  <div id="__stage">',
    layerFilter !== undefined && layerFilter !== 'backdrop'
      ? '    <div id="__backdrop" style="display:none"></div>'
      : '    <div id="__backdrop"></div>',
    stageChildren,
    ...(layerVideoHtml ? [layerVideoHtml] : []),
    ...media.map(
      (m) =>
        '    <' +
        'audio' +
        (m.id ? ' id="' + esc(m.id) + '"' : '') +
        ' data-start="0" data-duration="' +
        String(m.durationSec ?? 0) +
        '" src="' +
        esc(m.src) +
        '"></' +
        'audio' +
        '>'
    ),
    '  </div>',
    '</main>',
    '<script src="./vendor/gsap.min.js"></script>',
    vendorScripts,
    scripts,
    assetMapScript,
    ...(!preview &&
    !subframe &&
    !input.exposureDisplayPaths &&
    !input.exposureOverlay &&
    layerFilter === undefined &&
    instances.some(({ componentId }) => componentId === 'shot.game-race')
      ? ['<script type="application/json" id="__fgVehicleCapture"></script>']
      : []),
    '<script>',
    bootstrap(
      plan,
      instances,
      faults,
      themeTokens,
      input.cameraTrack,
      input.responseTrack,
      input.layerFilter,
      input.exposureDisplayPaths !== undefined,
      input.exposureOverlay === true,
      fontFacts,
      subframe,
      input.screenStep,
      input.solveRequirements,
      preview,
      input.localPreviewIdentity,
      subframe ? input.cameraPath : undefined,
      input.worldOwners,
      input.cameraWitness,
      input.videoLayer,
      input.scenePreparations,
      subframe && !preview && input.sealResponse === true,
      input.shotExposure,
      input.subjectFocus,
      input.world
    ),
    '</script>',
    '</body></html>',
    ''
  ].join('\n')
}

function bootstrap(
  plan: RenderPlan,
  instances: HostInstance[],
  faults: CompileFault[],
  themeTokens: Record<string, string>,
  cameraTrack: HostTemplateInput['cameraTrack'] = undefined,
  responseTrack: HostTemplateInput['responseTrack'] = undefined,
  _layerFilter: CaptureLayerId | undefined = undefined,
  splitExposure = false,
  exposureOverlay = false,
  fontFacts: FontFactForPage[] = [],
  subframe = false,
  screenStep?: HostTemplateInput['screenStep'],
  solveRequirements?: HostTemplateInput['solveRequirements'],
  preview?: string,
  localPreviewIdentity = '',
  cameraPath?: HostTemplateInput['cameraPath'],
  worldOwners?: HostTemplateInput['worldOwners'],
  cameraWitness = false,
  videoLayer?: PreparedLocalMediaLayer,
  scenePreparations?: CompiledScenePreparations,
  sealResponse = false,
  shotExposure?: readonly ShotExposureIntent[],
  subjectFocus?: readonly SubjectFocusIntent[],
  world?: CompiledWorld
): string {
  const scopedFocus = subjectFocus?.filter(({ owner }) => instances.some(({ instancePath }) => instancePath === owner))
  const wantsFocus = !!scopedFocus?.length
  const needsViewProof = cameraWitness || wantsFocus
  const selective = subframe && instances.some((i) => i.shutterScale !== undefined)
  const sampleFrame = selective ? 'objectFrame' : 'f'
  const data = instances.map((i) => ({
    p: i.instancePath,
    cid: i.componentId,
    m: i.modality,
    g: i.globalName,
    s: i.startFrame,
    e: i.endFrame,
    seed: i.instanceSeed,
    ...(selective && i.shutterScale !== undefined ? { shutter: i.shutterScale } : {}),
    slots: i.slots,
    refs: i.resultRefs ?? {},
    ...(i.resultInputs ? { refInputs: i.resultInputs } : {}),
    a: i.allowedTokens,
    ...(i.rect ? { r: i.rect } : {}),
    ...(world && i.layout ? { layout: i.layout } : {}),
    // 响应值按绝对帧注入（窗口外的帧没有键 → ctx.response 为 null，不是 0）
    ...(responseTrack && responseTrack[i.instancePath] ? { rsp: responseTrack[i.instancePath] } : {}),
    ...(i.three ? { t: i.three } : {}),
    ...(i.pixi ? { x: i.pixi } : {})
  }))
  const lines: string[] = [
    '(function(){',
    '  var FPS = ' + plan.fps + ';',
    '  var DURATION = ' + plan.durationFrames + ';',
    // 镜头尺度参照解出的逐帧位姿。没有它时这一行是 null，相机仍由组件自己管。
    '  var CAMERA_TRACK = ' + JSON.stringify(cameraTrack ?? null) + ';',
    ...(shotExposure?.length
      ? [
          '  var SHOT_EXPOSURE=' +
            JSON.stringify(shotExposure).replace(/</g, '\\u003c') +
            ', SHOT_EXPOSURE_AT=(' +
            shotExposureAt.toString() +
            ');'
        ]
      : []),
    ...(cameraPath ? ['  var CAMERA_PATH = ' + JSON.stringify(cameraPath).replace(/</g, '\\u003c') + ';'] : []),
    // 盒体效果的相机前提只按**该实例的活动帧窗口**取位姿：窗口外的相机运动与这一帧无关，
    // 拿整片相机轨去拒绝会误杀别的段落。window 为 null（没有相机轨）时整段前提校验跳过。
    '  var CAMERA_POSES = CAMERA_TRACK ? function (s, e) { var out = []; for (var cf = s; cf < e; cf++) { var cp = CAMERA_TRACK[cf]; if (cp) out.push({ frame: cf, position: cp.position, target: cp.target, fov: cp.fov, roll: cp.roll, depthOfField: cp.depthOfField }); } return out; } : null;',
    // 前提被违反的盒体效果升级成「出帧前失败」——不进成片，也不静默空画面。
    '  var FATAL = null;',
    '  function fatal(e) { var m = String((e && e.message) || e || ""); if (m.indexOf("E_BOX_EFFECTS:") === 0 && !FATAL) FATAL = e; throw e; }',
    // 合成画幅是「没有实例面板」时的唯一兜底（C4：组件不持有绝对面板常量）
    '  var COMP_W = ' + plan.compositionWidth + ';',
    '  var COMP_H = ' + plan.compositionHeight + ';',
    // 栅格通道的页面 API（vendor/raster.min.js）；没有声明 pixi 的工程里它是 null，组件 mount 期显式失败
    '  var RASTER_API = window.__renderSdkRaster && window.__renderSdkRaster.api ? Object.freeze(Object.assign({}, window.__renderSdkRaster.api, ' +
      JSON.stringify({ screenStep }) +
      ')) : null;',
    '  var THEME = ' + JSON.stringify(themeTokens) + ';',
    // DOM 原子：组件只能声明盒子，宿主创建元素；宿主不向组件暴露宿主元素
    '  ' + DOM_ATOM_PAGE_INLINE,
    // 宿主的每实例状态袋：不是宿主元素；任何 DOM 访问立即抛 E_HOST_HANDLE_REMOVED
    '  function __fgState() {',
    '    var s = {};',
    '    var blocked = { innerHTML: 1, outerHTML: 1, innerText: 1, textContent: 1, style: 1, classList: 1, dataset: 1, appendChild: 1, insertAdjacentHTML: 1, insertAdjacentText: 1, insertBefore: 1, removeChild: 1, replaceChild: 1, querySelector: 1, querySelectorAll: 1, getContext: 1, getBoundingClientRect: 1, setAttribute: 1, getAttribute: 1, removeAttribute: 1, addEventListener: 1, removeEventListener: 1, append: 1, prepend: 1, after: 1, before: 1, remove: 1, children: 1, firstChild: 1, parentNode: 1, clientWidth: 1, clientHeight: 1, offsetWidth: 1, offsetHeight: 1 };',
    '    function guard(k) { if (blocked[k]) throw new Error("E_HOST_HANDLE_REMOVED: " + String(k) + " is not available in component state; use ctx.dom boxes") }',
    '    return new Proxy(s, { set: function (t, k, v) { guard(k); t[k] = v; return true }, get: function (t, k) { guard(k); return t[k] } })',
    '  }',
    // 统一渲染段（D8 /）：采样格按模态取（DOM=4，three/pixi=1），采样点位置固定（整数 4×4 网格，不随机）。
    // **单行是硬约束**：宿主的结构行数已贴着 宿主静态检查 的 300 行线，多行贴进去会把既有工程推过去（见 supersample.ts）。
    '  var SUPERSAMPLE = ' +
      JSON.stringify(SUPERSAMPLE_POLICY) +
      ';' +
      SUPERSAMPLE_PAGE_INLINE +
      '; function supersampleFor(m) { var n = SUPERSAMPLE[m] || 1; return n > 1 ? __fgCreateSupersample(n) : null; }',
    '  var INSTANCES = ' + JSON.stringify(data) + ';',
    '  var SOLVE_REQUIREMENTS = ' + JSON.stringify(solveRequirements ?? []) + ';',
    '  var PRIMS = window.__renderSdkGame || {};',
    // 原语通道：内置与自定义原语共用一个注册表。注册失败汇进 mounts，
    // 让「原语注册不上」变成渲染前失败，而不是少一个原语的静默降级。
    '  var PRIM_BUNDLE = window.__renderSdkPrimitives || null;',
    // vendor 是模块命名空间；页面侧注册表由 createPagePrimitives() 现建一份，避免模块级单例跨实例共享
    '  var PRIM_PAGE = PRIM_BUNDLE && typeof PRIM_BUNDLE.createPagePrimitives === "function" ? PRIM_BUNDLE.createPagePrimitives() : null;',
    '  var PRIM_NS = PRIM_PAGE ? PRIM_PAGE.ns : {};',
    '  var PRIM_FAILURES = [];',
    '  if (!PRIM_PAGE) PRIM_FAILURES.push("E_PRIM_VENDOR_MISSING: vendor/primitives.min.js must load before the host script");',
    '  var ASSETS = window.__renderSdkAssets || Object.create(null), CONTACT_AUDIO = new Map(), WORLD_AUDIO_OWNERS = new Map(' +
      JSON.stringify((worldOwners ?? []).map(({ instancePath, ownerKey }) => [instancePath, ownerKey])).replace(
        /</g,
        '\\u003c'
      ) +
      ');',
    '  window.__renderSdkAssetLoads = window.__renderSdkAssetLoads || [];',
    // 资产取用唯一入口：只接受清单里的逻辑路径，未声明即抛错（不回落、不拼路径）
    '  var ASSET_READS = new Map(); function inputAssets(instancePath){return Array.from((ASSET_READS.get(instancePath)||new Map()).values());}',
    '  function resolveAsset(cid, logicalPath, instancePath, deliveryOnly) {',
    '    var key=cid+"#"+logicalPath, url = ASSETS[key];',
    '    if (!url) {',
    '      console.error("__renderSdk:asset-undeclared " + JSON.stringify({ instance: instancePath, component: cid, asset: String(logicalPath) }));',
    '      throw new Error("E_ASSET_UNDECLARED: " + logicalPath + " is not declared in " + cid + " manifest assets[]");',
    '    }',
    '    var admitted=window.__fgSealedAssetVersions[key]; if(admitted && !deliveryOnly){var refs=ASSET_READS.get(instancePath)||new Map();refs.set(key,{id:"manifest:"+key,digest:admitted.digest});ASSET_READS.set(instancePath,refs);} return url;',
    '  }',
    // fill 的目标是铺底容器，不是实例自己的整帧 div：实例 div 铺满画布，往它上面写背景
    // 等于在顶层画一张不透明整帧色块，会把下面的 three / pixi 层整层盖掉（CT-RASTER-03 的成因）。
    '  var BACKDROP = document.getElementById("__backdrop");',
    '  var components = {}, CONTACT_AUDIO_SEALED = false; function stageContactSound(inst,asset,gain,events){if(CONTACT_AUDIO_SEALED)throw new Error("E_DOMAIN_CONTACT_AUDIO: sound cannot be introduced after preparation "+inst.p); if(CONTACT_AUDIO.has(inst.p)||typeof asset!=="string"||!asset||!Number.isFinite(gain)||gain<0||!Array.isArray(events)) throw new Error("E_DOMAIN_CONTACT_AUDIO: invalid track " + inst.p); resolveAsset(inst.cid,asset,inst.p,true); var rows=events.map(function(event){if(!event||event.kind!=="enter"||!Number.isFinite(event.seconds)||event.seconds<0||event.seconds>=(inst.e-inst.s)/FPS)throw new Error("E_DOMAIN_CONTACT_AUDIO: invalid adopted contact " + inst.p); return { time:inst.s/FPS+event.seconds, subject:event.subjectId, part:event.partId, surface:event.surfaceId, crossing:event.crossingIndex };}); CONTACT_AUDIO.set(inst.p,{asset:asset,gain:gain,worldOwner:WORLD_AUDIO_OWNERS.get(inst.p)||null,rows:rows}); }',
    '  var DOMAIN_MOUNT = window.__renderSdkDomainMount.createDomainMount(SOLVE_REQUIREMENTS,inputAssets);' +
      (needsViewProof
        ? ' var CAMERA_PROJECTIONS = new WeakMap(), CAMERA_WITNESS_FRAME = null, CAMERA_TRACKING_OWNER = null;'
        : ''),
    ...(wantsFocus
      ? [
          [
            '  var SUBJECT_FOCUS=' +
              JSON.stringify(scopedFocus).replace(/</g, '\\u003c') +
              ', FOCUS_CUTS=' +
              JSON.stringify(plan.cuts.filter(({ kind }) => kind === 'hard').map(({ frame }) => frame)) +
              ';',
            '  function focusCut(intent,f){return FOCUS_CUTS.reduce(function(last,frame){return frame>=intent.from&&frame<=f?Math.max(last,frame):last;},-1);}',
            '  function focusFor(o){ var entries=SUBJECT_FOCUS.filter(function(e){return e.owner===o.inst.p;}); if(!entries.length)return; var at=function(f){return entries.find(function(e){return f>=e.from&&f<e.to;});}; return {active:function(f){return !!at(f);},read:function(f){return readSubjectFocus(o,at(f),f);}}; }',
            '  function readSubjectFocus(o,intent,f){ var previous=CAMERA_WITNESS_FRAME, previousOwner=CAMERA_TRACKING_OWNER; CAMERA_WITNESS_FRAME=f; CAMERA_TRACKING_OWNER=o.inst.p; try { CAMERA_PROJECTIONS=new WeakMap(); DOMAIN_MOUNT.resetViewReads(); var subject=null,distance=null,dof,tracked; var adopted=o.threeApi.cameraPaintView(f);',
            '    if(adopted) for(var entry of intent.ordered){ var observedDistance,witness; var found=DOMAIN_MOUNT.readCertifiedView(o.inst.p,entry.name,f/FPS,function(raw){var r=raw&&CAMERA_PROJECTIONS.get(raw);if(!r||r.owner!==o.inst.p||r.view!==adopted||r.shape!==JSON.stringify(raw)||r.visibility.kind!=="visible"||!r.tracked)return false; observedDistance=r.axisDistance; witness=r.tracked; return true;}); if(!found)continue;',
            '      if(found.viewId!==o.inst.p||witness.bounds.objectId!==entry.ref.objectId||witness.bounds.seconds!==f/FPS-o.inst.s/FPS||found.viewport.width!==o.threeApi.renderer.domElement.width||found.viewport.height!==o.threeApi.renderer.domElement.height||!Number.isFinite(observedDistance)||observedDistance<=0)throw new Error("E_DOMAIN_CAMERA_FOCUS_SOURCE: invalid adopted focus at "+o.inst.p+"/"+entry.name);',
            '      subject=entry.ref; distance=observedDistance; tracked=witness; dof=AUTHORING_API.cameraDof({focus:distance,range:intent.range,aperture:intent.aperture}); break; }',
            '    var cut=focusCut(intent,f); var epoch=Math.max(intent.from,cut), source=function(frame){return frame/FPS-o.inst.s/FPS;}; return {dof:dof,scope:JSON.stringify([intent.from,intent.to,epoch]),epochStartSeconds:source(epoch),predecessorSeconds:f-1>=epoch?source(f-1):null,mark:{key:JSON.stringify([intent.from,intent.to,cut,subject]),cut:cut===f,subject:subject,distance:distance,sourceSeconds:source(f),bounds:tracked&&tracked.bounds,pixel:tracked&&tracked.pixel}};',
            '  }finally{CAMERA_WITNESS_FRAME=previous;CAMERA_TRACKING_OWNER=previousOwner;} }'
          ].join(' ')
        ]
      : []),
    '  var DRAW_ORDER = [];',
    // 宿主不把实例记录（含宿主元素）挂到页全局：组件只能拿状态袋与 ctx.dom
    '  window.__renderSdk = { instances: INSTANCES, frame: -1, themeViolations: [], authoringDegraded: (window.__renderSdk && window.__renderSdk.authoringDegraded) || [], renderCounts: (window.__renderSdk && window.__renderSdk.renderCounts) || {}, drawCounts: {} };',
    // authoring 双通道：声明在这里、装配在 mount/ctx 两处，降级一律走 authoringDegraded 通道。
    // 通道源码压成一行：宿主结构行数贴着 宿主静态检查 的 300 行线（见 authoring-channel.ts）。
    '  var AUTHORING_API = window.__renderSdkAuthoring || (window.__renderSdkAuthoringVendor && window.__renderSdkAuthoringVendor.install ? window.__renderSdkAuthoringVendor.install(window) : null); if(AUTHORING_API) console.info("__renderSdk:authoring-channel");',
    ...(cameraPath ? ['  var CAMERA_SAMPLE = AUTHORING_API.bindCameraPlan(CAMERA_PATH);'] : []),
    '  var authoringNote = function (rec) { window.__renderSdk.authoringDegraded.push(rec); if (window.__renderSdk.authoringDegraded.length <= 20) console.info("__renderSdk:authoring-degraded " + JSON.stringify(rec)); };',
    '  ' + AUTHORING_PAGE_INLINE,
    // 通道哨兵：有它才证明「guard 装上了且跑过」。没有它时日志非空也不能当成 0 次越权读。
    '  console.info("__renderSdk:theme-guard-channel");',
    '  function comp(g) { var c = window[g]; return c && (c.default || c); }',
    // three 通道：适配器由 vendor/three-adapter.js 提供，先建再 mount（mount 需要 scene/camera/material）
    '  var THREE_RT = null;',
    // pixi 通道：适配器由 vendor/pixi-adapter.min.js 提供；安装失败只影响声明了 pixi 的实例（日志留原因）
    '  var PIXI_RT = null;',
    // scene3d（模型描述构造）：必须在 three 之后 install；失败不吞，日志里留原因
    '  var SCENE3D = null, SCENE3D_FAILURE = null, VEHICLE_CAPTURE = null; var VEHICLE_JOB = document.getElementById("__fgVehicleCapture"); if(VEHICLE_JOB && VEHICLE_JOB.textContent) try { VEHICLE_CAPTURE = window.__renderSdkDomainMount.prepareVehicleCapture(VEHICLE_JOB.textContent,DURATION,INSTANCES,FPS); } catch(e) { PRIM_FAILURES.push(String(e)); }',
    '  if (window.__renderSdkScene3dVendor && window.__renderSdkScene3dVendor.install) {',
    '    try { SCENE3D = window.__renderSdkScene3dVendor.install(window, { resolveToken: function (t) { return THEME[t] }, performanceSeed: ' +
      JSON.stringify({
        worldKey: plan.compositionId,
        worldSeed: plan.seed,
        ...(worldOwners?.length ? { bindings: worldOwners } : {})
      }).replace(/</g, '\\u003c') +
      ', vehicleCapture: VEHICLE_CAPTURE ? VEHICLE_CAPTURE.forVehicle : undefined }) }',
    '    catch (errS3) { SCENE3D_FAILURE = errS3; console.error("scene3d install failed", errS3 && errS3.message) }',
    '  }',
    '  for (var n = 0; n < INSTANCES.length; n++) {',
    '    var inst = INSTANCES[n];',
    '    var el = document.getElementById("__inst_" + n);',
    '    var c = comp(inst.g);',
    '    if (!c || !el) continue;',
    '    components[inst.p] = { c: c, el: el, state: __fgState(), inst: inst, threeApi: null, pixiApi: null, ss: supersampleFor(inst.m), draws: 0, renders: 0, domNodes: {}, vectors: [], optionalRefs: Object.create(null), boundRefs: Object.create(null), theme: guardTheme(THEME, inst.a, inst.p) };',
    '  }',
    '  var draining=null; function disposeInstances(){ if(draining)return draining; if(WORLD)WORLD.dispose(); if(document.removeEventListener) document.removeEventListener("webglcontextlost",contextLost,true); draining=DOMAIN_MOUNT.dispose().catch(function(e){console.error("__renderSdk:dispose-failed " + JSON.stringify({message:String(e)}))}).then(function(){Object.values(components).forEach(function(o){ o.vectors.forEach(function(draw){if(typeof draw.dispose==="function")try{draw.dispose()}catch(e){console.error("__renderSdk:dispose-failed " + JSON.stringify({instance:o.inst.p,message:String(e)}))}}); o.vectors.length=0; ["rasterScope","threeApi","pixiApi"].forEach(function(k){var api=o[k]; o[k]=null; if(api && typeof api.dispose === "function") try {api.dispose()} catch(e){console.error("__renderSdk:dispose-failed " + JSON.stringify({instance:o.inst.p,message:String(e)}))} }); });}); return draining; }',
    '  if(window.addEventListener) window.addEventListener("pagehide",function(e){ if(!e.persisted) disposeInstances(); });',
    '  var SCENE_PREPARED = JSON.parse(' +
      JSON.stringify(encodeCheckpointJson(scenePreparations ?? {})).replace(/</g, '\\u003c') +
      ');',
    '  function threeExtras(o) {',
    '    if (!o.threeApi) return {}',
    '    return {',
    '      three: window.THREE, scene: o.threeApi.scene, camera: o.threeApi.componentCamera,',
    '      onBeforePaintFromView: o.threeApi.onBeforePaintFromView,',
    '      material: function (token, options) { return o.threeApi.material(token, options) },',
    // 受控着色入口：宿主注入当前实例的主题访问检查
    '      shader: function (spec) { return o.threeApi.shader(spec,o.theme) }, planarReflection:o.threeApi.planarReflection, entityGroup:o.threeApi.entityGroup,',
    '      light: function (kind) { return o.threeApi.light(kind) },',
    '      studioLighting: o.threeApi.studioLighting,',
    '      post: function (kind) { return o.threeApi.post(kind) },',
    '      boxEffects: function (spec) { try { return o.threeApi.attachBoxEffects(spec); } catch (e3b) { fatal(e3b); return null; } },',
    // 受控矢量原子层：声明 → 受控原子 → 受控栅格表面 → 可信纹理进 three
    '      vectorLayer: function (spec) { return o.threeApi.vectorLayer(spec,{fps:FPS,frames:o.inst.e-o.inst.s}) },',
    // 加载器只在 mount 期可用：模型/贴图/环境都由受控入口创建，组件不自己 new 加载器
    '      model: function (url) { return o.threeApi.loadModel(url) },',
    '      texture: function (url, role) { return o.threeApi.loadTexture(url, role) },',
    '      environment: function (url) { return o.threeApi.setEnvironment(url) },',
    // 模型描述构造器（宿主以 ctx 注入，组件不 import 能力包）
    // 实例级绑定：token 解析走该实例的 guard（未声明 token 会被记成越权读，而不是静默取到值）
    '      scene3d: SCENE3D && typeof SCENE3D.bind === "function" ? SCENE3D.bind(o.theme, { instancePath:o.inst.p, instanceClock:{fps:FPS, projectSeconds:o.inst.s/FPS, instanceStartFrame:o.inst.s, localFrame:0, validFrames:o.inst.e-o.inst.s}, readView:function(){return o.threeApi.camera}, readDraft:function(){return o.threeApi.componentCamera}, finishTexture:function(id,channel){return o.threeApi.loadTexture(resolveAsset(o.inst.cid,id,o.inst.p),channel)}, registerFinish:o.threeApi.registerFinish, readScene:function(){return o.threeApi.scene}, ownsOpaqueUpload:o.threeApi.ownsOpaqueUpload, retainResource:o.threeApi.retainResource, checkPathTracing:o.threeApi.checkPathTracing, recordRay:WORLD?function(record,state,verify){WORLD.recordRay(o.inst.p,record,state,verify)}:undefined, readSupport:WORLD?function(key,state,verify){return WORLD.readSupport(o.inst.p,key,state,verify)}:undefined, stageContactSound:function(asset,gain,events){stageContactSound(o.inst,asset,gain,events)}, prepared: SCENE_PREPARED[o.inst.cid] && function(kind,input){var entries=SCENE_PREPARED[o.inst.cid].values;var found=entries.find(function(row){return row.result.kind===kind&&row.input===input});if(!found)return undefined;console.info("__renderSdk:scene-prepared "+JSON.stringify({instance:o.inst.p,kind:kind}));return structuredClone(found.result);}, onDegraded: authoringNote, planarReflection:o.threeApi.planarReflection, shader:function(spec){ return o.threeApi.shader(spec,o.theme) }' +
      (needsViewProof
        ? ', readPaint:function(mesh){return CAMERA_WITNESS_FRAME!==null && o.threeApi.provesCameraPaint(mesh,CAMERA_WITNESS_FRAME,CAMERA_TRACKING_OWNER===o.inst.p);}, paintSize:function(){return CAMERA_WITNESS_FRAME===null?-1:o.threeApi.cameraPaintSize(CAMERA_WITNESS_FRAME);}, paintDepthBits:function(){return CAMERA_WITNESS_FRAME===null?null:o.threeApi.cameraPaintDepthBits(CAMERA_WITNESS_FRAME);}, paintDepthMaximum:function(pixel,viewport){return CAMERA_WITNESS_FRAME===null?null:o.threeApi.cameraPaintDepthMaximum(CAMERA_WITNESS_FRAME,pixel,viewport);}, readTrackingDraws:function(){return CAMERA_TRACKING_OWNER===o.inst.p&&CAMERA_WITNESS_FRAME!==null?o.threeApi.cameraPaintMeshes(CAMERA_WITNESS_FRAME):undefined;}, certifyProjection:function(result,visibility,mesh,axisDistance,tracked){if(CAMERA_WITNESS_FRAME!==null)CAMERA_PROJECTIONS.set(result,{owner:o.inst.p,shape:JSON.stringify(result),visibility:visibility,axisDistance:axisDistance,tracked:tracked,depthBits:o.threeApi.cameraPaintDepthBits(CAMERA_WITNESS_FRAME),view:o.threeApi.cameraPaintView(CAMERA_WITNESS_FRAME),subjectBounds:tracked?tracked.bounds:o.threeApi.cameraSubjectBounds(mesh)});}'
        : '') +
      ' }) : SCENE3D',
    '    }',
    '  }',
    // pixi 通道的受控入口：应用 / 舞台 / 受控滤镜 / 色值 / 受控纹理源。组件不自建画布、不 new 应用。
    '  function pixiExtras(o) {',
    '    if (!o.pixiApi) return {}',
    '    return {',
    '      pixi: {',
    '        app: o.pixiApi.app, stage: o.pixiApi.stage, PIXI: o.pixiApi.PIXI,',
    '        filter: function (name) { return o.pixiApi.filter(name) },',
    '        color: function (token) { return o.pixiApi.color(token) },',
    // 受控纹理源（pixi.texture-source）：画布/纹理/精灵由适配器持有，组件只写像素缓冲
    '        texture: function (spec) { return o.pixiApi.texture(spec) }, vectorLayer: function(spec){return o.pixiApi.vectorLayer(spec,{fps:FPS,frames:o.inst.e-o.inst.s})}',
    '      }',
    '    }',
    '  }',
    // f 可以是**小数帧时**（子帧页）。整数键的查表（相机轨）必须落到帧号，
    // 而 ctx 的 frameIndex / filmTime 保留真实时间——四舍五入会把子帧渲染成同一整数帧。
    '  var GRAPHICS_FAILURE = null;',
    '  function reportDrawFailure(o,f,err) { console.error("__renderSdk:draw-failed " + JSON.stringify({instance:o.inst.p,component:o.inst.cid,frame:f,localFrame:f-o.inst.s,code:err && typeof err.code === "string" ? err.code : null,message:String((err && err.message) || err)})); }',
    '  function drawFailure(o,f,err) { if(err && err.code === "E_GRAPHICS_CONTEXT_LOST") { if(GRAPHICS_FAILURE) throw GRAPHICS_FAILURE; GRAPHICS_FAILURE=err; } reportDrawFailure(o,f,err); throw err; }',
    // The context-lost event can arrive after a draw returns but before capture reads the canvas.
    // Use the same terminal diagnostic as a synchronous failure, without treating unrelated canvases as renderers.
    '  function contextLost(event) {',
    '    if(GRAPHICS_FAILURE) return;',
    '    var canvas=event.target, path=canvas && canvas.getAttribute && canvas.getAttribute("data-instance"), o=components[path];',
    '    if(!o || !((o.threeApi && o.threeApi.renderer.domElement===canvas) || (o.pixiApi && o.pixiApi.app.view===canvas))) return;',
    '    GRAPHICS_FAILURE=Object.assign(new Error("E_GRAPHICS_CONTEXT_LOST: " + path), {code:"E_GRAPHICS_CONTEXT_LOST"});',
    '    reportDrawFailure(o,window.__renderSdk.frame,GRAPHICS_FAILURE);',
    '  }',
    '  if(document.addEventListener) document.addEventListener("webglcontextlost",contextLost,true);',
    ...(subframe
      ? [
          '  var composeExposure = (' +
            EXPOSURE_DOM_PAGE_INLINE +
            ')(COMP_W,COMP_H,window.__renderSdkVector && window.__renderSdkVector.isVectorLayerHost,window.__renderSdkVector && window.__renderSdkVector.vectorLayerFill);'
        ]
      : []),
    ...(wantsFocus ? ['  var submittingFocusFrame=false, focusPass="normal";'] : []),
    preview
      ? '  function drawAt(f, previewInput, previewTarget, previewRuleState, previewReverse, previewMotion) {'
      : '  function drawAt(f) {',
    '    if(GRAPHICS_FAILURE) throw GRAPHICS_FAILURE; if(draining) return;',
    // 时间线注册后可能先收到 seek。挂载与资源聚合完成后才允许触碰实例。
    '    if (!window.__renderSdk.ready || !window.__renderSdk.ready.ok) return;',
    ...(world ? ['    var worldStarted=false,worldSuccess=false; try {'] : []),
    ...(wantsFocus
      ? [
          '    if(submittingFocusFrame) throw Object.assign(new Error("E_DOMAIN_TEMPORAL_REENTRANT: composition already submitting a frame"),{code:"E_DOMAIN_TEMPORAL_REENTRANT"});',
          '    submittingFocusFrame=true; var acceptedFocus=[]; try {'
        ]
      : []),
    ...(subframe
      ? [
          sealResponse
            ? '    var verifyExposure = false, exactResponse = null; /*FG_EXPOSURE_TIME*/ /*FG_EXPOSURE_RESPONSE*/ if (!verifyExposure && !Number.isInteger(f)) throw new Error("E_EXPOSURE_TEMPLATE: fractional response requires a sealed sample");'
            : '    var verifyExposure = false; /*FG_EXPOSURE_TIME*/'
        ]
      : []),
    ...(exposureOverlay ? ['    composeExposure.restoreDisplay();'] : []),
    '    if (VEHICLE_CAPTURE && (f < VEHICLE_CAPTURE.from || f >= VEHICLE_CAPTURE.to)) throw new Error("E_DOMAIN_VEHICLE_CAPTURE: frame outside prepared window " + f);',
    '    ' + (wantsFocus ? 'if(focusPass==="normal") ' : '') + 'window.__renderSdk.frame = f;',
    // 动态求值回调与本次绘制共用一个采样代次，即使重复读取同一帧也要先换代。
    '    if (RASTER_API) for (var ri = 0; ri < DRAW_ORDER.length; ri++) components[DRAW_ORDER[ri]].rasterScope.beginSample();',
    ...(world
      ? ['    var emitted=WORLD.sample(f); worldStarted=true; if(SCENE3D) SCENE3D.checkPoints(f,emitted);']
      : []),
    '    DOMAIN_MOUNT.sample(f / FPS);',
    '    var fk = Math.floor(f), paints = [];',
    ...(shotExposure?.length ? ['    var sceneExposure = SHOT_EXPOSURE_AT(SHOT_EXPOSURE,f);'] : []),
    ...(cameraPath
      ? [
          '    var fractionalView = f !== fk && f >= 0 && f < DURATION;',
          '    var sharedView = fractionalView ? CAMERA_SAMPLE(f) : CAMERA_TRACK[fk];',
          '    if (fractionalView) { var p=sharedView.position,t=sharedView.target; var distance=Math.hypot(t[0]-p[0],t[1]-p[1],t[2]-p[2]); if (!Number.isFinite(distance) || distance===0) throw new Error("E_CAMERA_PATH_VIEW: invalid direction at frame " + f); }'
        ]
      : []),

    '    for (var di = 0; di < DRAW_ORDER.length; di++) {',
    '      var k = DRAW_ORDER[di], o = components[k];',
    ...(selective
      ? [
          '      var objectFrame = f;',
          '      if (verifyExposure && o.inst.shutter !== undefined) {var control=o.inst.shutter, scale=Array.isArray(control)?control.find(function(c){return c.span[0]<=exposureCenter&&exposureCenter<c.span[1]})?.scale??1:control;objectFrame = exposureCenter + (f - exposureCenter) * scale;}'
        ]
      : []),
    '      var active = ' + sampleFrame + ' >= o.inst.s && ' + sampleFrame + ' < o.inst.e;',
    '      o.el.style.visibility = active ? "visible" : "hidden";',
    '      if (!active) continue;',
    ...(splitExposure ? ['      if(verifyExposure && o.el.closest("[data-fg-exposure-excluded]")) continue;'] : []),
    '      try {',
    '        o.draws++; o.vectors.forEach(function(draw){draw(' + sampleFrame + '-o.inst.s)});',
    '        window.__renderSdk.drawCounts[o.inst.p] = o.draws;',
    // 仅挂载的静态组件和托管矢量层可省略回调。显式提供的非函数仍应报告绘制失败。
    preview
      ? '        if (o.c.drawAt !== undefined || typeof o.c.mount !== "function") { var ctx = ctxFor(o, f); if(o.inst.p===' +
        JSON.stringify(preview) +
        ') { ctx.localPreviewInput=previewInput; ctx.localPreviewTarget=previewTarget; ctx.localPreviewRuleState=previewRuleState; ctx.localPreviewReverse=previewReverse; ctx.localPreviewMotion=previewMotion; } o.c.drawAt(ctx); }'
      : '        if (o.c.drawAt !== undefined || typeof o.c.mount !== "function") o.c.drawAt(ctxFor(o, ' +
        sampleFrame +
        (sealResponse ? ', exactResponse' : '') +
        '));',
    // 盒体效果前提被违反时，这一帧不许出——静默空画面不能进成片。
    '      if (FATAL) throw FATAL;',
    // 生产者先交位姿；依赖者才能按同一帧读取锁定机位。全部求值成功后才交给渲染适配器。
    ...(shotExposure?.length
      ? [
          '        var instanceExposure = sceneExposure && (!sceneExposure.instance || sceneExposure.instance === o.inst.p) ? sceneExposure : undefined;'
        ]
      : []),
    cameraPath
      ? '        if (o.threeApi) o.threeApi.lockView(sharedView, fractionalView' +
        (shotExposure?.length ? ', instanceExposure,f' : ',undefined,f') +
        '); paints.push(o);'
      : '        if (o.threeApi) o.threeApi.lockView(CAMERA_TRACK ? CAMERA_TRACK[fk] : undefined' +
        (shotExposure?.length ? ', false, instanceExposure,f' : ',false,undefined,f') +
        '); paints.push(o);',
    '      } catch (err) { drawFailure(o,f,err); } finally { if(WORLD)WORLD.closeRead(); } }',
    ...(subframe
      ? [
          '    var receipts=[];',
          '    function unsupportedExposure(reason) { return Object.assign(new Error("E_EXPOSURE_LINEAR_COMPOSITION: "+reason),{code:"E_EXPOSURE_LINEAR_COMPOSITION"}); }',
          '    if(verifyExposure) { var pixi=paints.find(function(o){return o.pixiApi;}); if(pixi) drawFailure(pixi,f,unsupportedExposure("Pixi canvas is not supported by opaque Three exposure")); }'
        ]
      : []),
    '    for (var pi = 0; pi < paints.length; pi++) { var o = paints[pi];',
    ...(subframe
      ? [
          '      try { if(o.threeApi && verifyExposure) { var receipt=o.threeApi.renderOpaqueExposure(f-o.inst.s,f,FPS); if(!receipt || receipt.canvas!==o.threeApi.renderer.domElement) throw unsupportedExposure("no current opaque Three receipt"); receipts.push(receipt); } else { if(o.threeApi) ' +
            (wantsFocus ? 'acceptedFocus.push(' : '') +
            (cameraWitness
              ? '(CAMERA_WITNESS_FRAME===f?o.threeApi.renderCameraWitness:o.threeApi.render)'
              : 'o.threeApi.render') +
            (wantsFocus ? '(f-o.inst.s,f,FPS,focusPass)' : '(f-o.inst.s,f,FPS)') +
            (wantsFocus ? ')' : '') +
            '; if(o.pixiApi) o.pixiApi.render(f-o.inst.s); } } catch(err) { drawFailure(o,f,err); }'
        ]
      : [
          '      try { if (o.threeApi) ' +
            (wantsFocus ? 'acceptedFocus.push(' : '') +
            '(' +
            (cameraWitness
              ? 'CAMERA_WITNESS_FRAME===f?o.threeApi.renderCameraWitness:o.threeApi.render'
              : 'o.threeApi.render') +
            (wantsFocus ? ')(f-o.inst.s,f,FPS,focusPass)' : ')(f-o.inst.s,f,FPS)') +
            (wantsFocus ? ')' : '') +
            '; if (o.pixiApi) o.pixiApi.render(f - o.inst.s); } catch (err) { drawFailure(o,f,err); }'
        ]),
    '      if (o.threeApi || o.pixiApi) {',
    ...(world
      ? [
          '        if(o.threeApi&&WORLD.hasReader(o.inst.p)) WORLD.recordView(o.inst.p,o.threeApi.worldView(f),o.inst.layout);'
        ]
      : []),
    '        o.renders = window.__renderSdk.renderCounts[o.inst.p] || 0;',
    ...(shotExposure?.length
      ? [
          '        var adoptedExposure=o.threeApi && o.threeApi.sceneExposureWrite(); if(' +
            (wantsFocus ? 'focusPass==="normal" && ' : '') +
            'adoptedExposure && adoptedExposure.frame===f) console.info("__renderSdk:shot-exposure " + JSON.stringify({instance:o.inst.p,apply:"three-scene-composite",...adoptedExposure}));'
        ]
      : []),
    // DET-007 的观测通道：按实例标记绝对帧号，draws 与 renders 按页面累计
    ...(subframe
      ? [
          '        ' +
            (wantsFocus ? 'if(focusPass==="normal") ' : '') +
            'console.info((verifyExposure?"__renderSdk:exposure-render ":"__renderSdk:render-count ") + JSON.stringify({ instance: o.inst.p, frame: f, draws: o.draws, renders: o.renders }));'
        ]
      : [
          '        ' +
            (wantsFocus ? 'if(focusPass==="normal") ' : '') +
            'console.info("__renderSdk:render-count " + JSON.stringify({ instance: o.inst.p, frame: f, draws: o.draws, renders: o.renders }));'
        ]),
    '      }',
    '    }',
    ...(subframe
      ? [
          '    if(verifyExposure) try { composeExposure(receipts,' +
            String(exposureOverlay) +
            '); } catch(err) { console.error("__renderSdk:draw-failed " + JSON.stringify({instance:err.instance || null,frame:f,code:err.code || null,message:String(err.message || err)})); throw err; }'
        ]
      : []),
    ...(wantsFocus
      ? [
          '    if(GRAPHICS_FAILURE) throw GRAPHICS_FAILURE; if(focusPass!=="normal"&&acceptedFocus.filter(Boolean).length!==1)throw Object.assign(new Error("E_DOMAIN_TEMPORAL_HISTORY: no single accepted native subject-focus submission"),{code:"E_DOMAIN_TEMPORAL_HISTORY"}); acceptedFocus.forEach(function(adopt){if(adopt)adopt();}); if(focusPass==="strict")window.__renderSdk.frame=f;',
          '    } catch(err) { ' +
            (cameraWitness ? 'if(CAMERA_WITNESS_FRAME!==f) ' : '') +
            'Object.values(components).forEach(function(o){if(o.threeApi)o.threeApi.cancelFocusAttempt(Boolean(GRAPHICS_FAILURE));}); throw err; } finally { submittingFocusFrame=false; }'
        ]
      : []),
    ...(world
      ? [
          '    worldSuccess=true; } finally { if(worldStarted)WORLD.finish(worldSuccess,function(path,error){drawFailure(components[path],f,error)}); }'
        ]
      : []),
    '  }',
    ...(wantsFocus
      ? [
          '  window.__framegantryReadFocusEpoch=function(frame){if(!Number.isSafeInteger(frame)||!window.__renderSdk.ready?.ok||draining||GRAPHICS_FAILURE)return null; var intent=SUBJECT_FOCUS.find(function(row){return frame>=row.from&&frame<row.to;}); if(!intent||!components[intent.owner]?.threeApi)return null; var from=Math.max(intent.from,focusCut(intent,frame)), owner=components[intent.owner]; return {owner:intent.owner,from:from,sourceSeconds:frame/FPS-owner.inst.s/FPS,subject:structuredClone(owner.threeApi.acceptedFocusSubject(frame,JSON.stringify([intent.from,intent.to,from])))};};',
          '  window.__framegantrySubmitFocusedFrame=function(frame){',
          '    function refuse(reason){throw Object.assign(new Error("E_DOMAIN_TEMPORAL_HISTORY: "+reason),{code:"E_DOMAIN_TEMPORAL_HISTORY"});}',
          '    if(submittingFocusFrame||focusPass!=="normal")throw Object.assign(new Error("E_DOMAIN_TEMPORAL_REENTRANT: composition already submitting a frame"),{code:"E_DOMAIN_TEMPORAL_REENTRANT"});',
          '    if(GRAPHICS_FAILURE)throw GRAPHICS_FAILURE; if(draining||!window.__renderSdk.ready?.ok||!Number.isSafeInteger(frame))refuse("a ready native integral frame is required");',
          '    var intent=SUBJECT_FOCUS.find(function(row){return frame>=row.from&&frame<row.to;}); if(!intent)refuse("no adopted subject-focus view at frame "+frame);',
          '    var epoch=Math.max(intent.from,focusCut(intent,frame));',
          '    if(arguments.length!==1)refuse("strict focus submission accepts only a frame; "+(frame===epoch?"the focus epoch starts at "+epoch+" and needs no predecessor":"submit and accept predecessor ["+(frame-1)+","+frame+") in the same active focus epoch first"));',
          '    if(frame>epoch&&!components[intent.owner]?.threeApi?.hasAcceptedFocus(frame-1,JSON.stringify([intent.from,intent.to,epoch])))refuse("missing accepted same-source focus history; required output prefix ["+(frame-1)+","+frame+")");',
          '    function snapshotCounters(){var host=window.__renderSdk; return {draw:{...host.drawCounts},paint:{...host.renderCounts},owners:Object.values(components).map(function(o){return [o,o.draws,o.renders];})};}',
          '    function restoreCounters(prior){var host=window.__renderSdk; function restore(target,source){Object.keys(target).forEach(function(k){delete target[k];});Object.assign(target,source);} restore(host.drawCounts,prior.draw);restore(host.renderCounts,prior.paint);prior.owners.forEach(function(row){row[0].draws=row[1];row[0].renders=row[2];});}',
          '    var prior=snapshotCounters(); try { focusPass="strict"; drawAt(frame); return {frame:frame,history:frame===epoch?"epoch-start":"committed"};',
          '    } catch(err) { restoreCounters(prior); if(err?.code==="E_DOMAIN_TEMPORAL_HISTORY"&&frame>epoch)err.message+="; required output prefix ["+(frame-1)+","+frame+")"; throw err; } finally { focusPass="normal"; }',
          '  };'
        ]
      : []),
    // mount 可以是异步：返回的 Promise 必须被收集，失败归因到组件，不吞掉
    captureSessionSource(),
    world
      ? '  var WORLD = window.__renderSdkWorld.mountWorld(' +
        JSON.stringify(world).replace(/</g, '\\u003c') +
        ', FPS, ' +
        JSON.stringify(plan.seed) +
        ');'
      : '  var WORLD = null;',
    '  var session = createCaptureSession({fps:FPS,prepare:function(){return preparedReady;},draw:function(frame){',
    '    if(draining || !window.__renderSdk.ready?.ok) throw new Error("E_CAPTURE_PAGE_EXPIRED");',
    '    drawAt(frame); if(FATAL || GRAPHICS_FAILURE) throw FATAL || GRAPHICS_FAILURE;',
    ...(fontFacts.length ? ['    if(!fontWatchStarted){__fgWatchFonts(); fontWatchStarted=true;}'] : []),
    '  },collect:function(){return WORLD ? WORLD.collect() : null;}});',
    '  var mounts = [], fontWatchStarted=false;',
    '  for (var pf = 0; pf < PRIM_FAILURES.length; pf++) mounts.push(Promise.reject(new Error("primitive registration failed: " + PRIM_FAILURES[pf])));',
    '  console.info("__renderSdk:seed-channel");',
    '  function readSeed(inst){if(!inst.seedRead){inst.seedRead=true; console.info("__renderSdk:seed-read "+JSON.stringify({path:inst.p,seed:inst.seed}));} return inst.seed;}',
    '  function runMount(o2) {',
    '    return Promise.resolve().then(function () {',
    '    var inst = o2.inst; o2.rasterScope = RASTER_API ? window.__renderSdkRaster.bindRasterPage(inst.p) : null; o2.raster = o2.rasterScope ? Object.freeze(Object.assign({},o2.rasterScope.api,{screenStep:RASTER_API.screenStep,effects:o2.rasterScope.applyEffects})) : null;',
    '    if (inst.t) { if(SCENE3D_FAILURE) throw SCENE3D_FAILURE; if(!THREE_RT) THREE_RT = window.__renderSdkThreeAdapter.installThreeRuntime(window); o2.threeApi = THREE_RT.create(o2.el, inst.t, CAMERA_POSES ? CAMERA_POSES(inst.s, inst.e) : null' +
      (wantsFocus ? ', focusFor(o2)' : ', undefined') +
      (world ? ', ' + String(cameraWitness) + ', WORLD.hasReader(inst.p)' : cameraWitness ? ', true' : '') +
      '); }',
    '    if (inst.x) { if(!PIXI_RT) PIXI_RT = window.__renderSdkPixiAdapter.installPixiRuntime(window,true); o2.pixiApi = PIXI_RT.create(o2.el, inst.x, o2.rasterScope); }',
    '    var producer=Object.hasOwn(SCENE_PREPARED,inst.cid)?SCENE_PREPARED[inst.cid]:undefined; var mod=window[inst.g]; var producerExport=' +
      JSON.stringify(SCENE_PRODUCER_EXPORT) +
      '; if((producer || Object.hasOwn(mod,producerExport)) && (!producer || !o2.threeApi || typeof o2.c.mount !== "function")) throw new Error("E_SCENE_PREPARATION: invalid mounted producer " + inst.p);',
    '    if (typeof o2.c.mount !== "function") { if (Object.keys(inst.refs).length) throw new Error("E_DOMAIN_REFERENCE_UNUSED: " + inst.p + "/" + Object.keys(inst.refs)[0]); return; }',
    // fps 的唯一来源是计划（plan.fps）；烘焙要固定步长 dt = 1/fps，组件不应自己猜
    '    var extras = { instancePath: inst.p, get instanceSeed(){return readSeed(o2.inst)}, slots: o2.inst.slots, primitives: PRIMS, prim: PRIM_NS, fps: FPS, frames: inst.e-inst.s, clock: { fps: FPS, projectSeconds: inst.s/FPS, instanceStartFrame: inst.s, localFrame: 0, validFrames: inst.e-inst.s }, dom: __fgDomApi(o2.el, o2.domNodes),',
    '      rect: o2.inst.r || null, composition: { width: COMP_W, height: COMP_H }, raster: o2.raster, authoring: __fgAuthoringMount(AUTHORING_API, authoringNote, o2.rasterScope, FPS),',
    '      supersample: o2.ss || null, domain: DOMAIN_MOUNT.forInstance(inst.p), results: { bind: function(name, kind, space, required) { if (typeof name !== "string" || !name || typeof required !== "boolean" || !((kind === "screenProjection" && space === "screen") || (kind === "attachPoint" && space === "local"))) throw new Error("E_DOMAIN_BIND_INPUT: " + inst.p); if (o2.boundRefs[name]) throw new Error("E_DOMAIN_DUPLICATE: " + inst.p + "/" + name); o2.boundRefs[name] = true; var declared = inst.refInputs && Object.prototype.hasOwnProperty.call(inst.refInputs,name) ? inst.refInputs[name] : null; if (declared && (declared.kind !== kind || declared.required !== required)) throw new Error("E_DOMAIN_DECLARATION: " + inst.p + "/" + name + " does not match compiled input"); var ref = Object.prototype.hasOwnProperty.call(inst.refs,name) ? inst.refs[name] : null; if (!ref) { if (required) throw new Error("E_DOMAIN_MISSING: " + inst.p + "/" + name); o2.optionalRefs[name] = true; return; } DOMAIN_MOUNT.bind({ instancePath:inst.p, name:name, ref:ref, kind:kind, space:space, required:required, window:{fromSeconds:inst.s/FPS,toSeconds:inst.e/FPS} }); } } };',
    '    extras.dom.vectorLayer=function(spec){var r=o2.inst.r; var draw=window.__renderSdkVector.mountVector(o2.el,spec,function(token){return o2.theme[token]},FPS,o2.inst.e-o2.inst.s,r?r.w:COMP_W,r?r.h:COMP_H,o2.inst.p); if(draw)o2.vectors.push(draw)};',
    '    var tx = threeExtras(o2);' +
      (preview
        ? 'if(inst.p===' + JSON.stringify(preview) + ' && inst.cid==="shot.game-race")extras.localVehiclePreview=true;'
        : ''),
    '    if (o2.threeApi) {extras.multisample = o2.threeApi.multisample; if(o2.threeApi.optics)tx.scene3d.bindings=Object.assign({},tx.scene3d.bindings,o2.threeApi.optics.bindings);}',
    '    extras.layerEffects=function(chain,sources){ if(o2.threeApi)return o2.threeApi.layerEffects(chain,sources); throw Object.assign(new Error(inst.p+": no native Three output; declare effects on an owned vector, raster, or Pixi source"),{code:"E_DOMAIN_LAYER_EFFECT"}); };',
    '    for (var key in tx) extras[key] = tx[key];',
    '    var px = pixiExtras(o2);',
    '    for (var kp in px) extras[kp] = px[kp];',
    ...(world ? ['    extras.world=WORLD.mount(inst.p);'] : []),
    '    extras.asset = function (logicalPath) { return resolveAsset(o2.inst.cid, logicalPath, o2.inst.p); };',
    '    var mounting=producer ? window.__renderSdkDomainMount.prepareSceneProducer(producer,mod[producerExport],extras.asset,function(doc,models){var built=extras.scene3d.buildScene(doc,{models:models,clock:extras.clock});o2.threeApi.scene.add(built.root);if(built.root.userData.fog)o2.threeApi.scene.fog=built.root.userData.fog;return o2.c.mount(o2.state,extras,built);}) : o2.c.mount(o2.state, extras); if(WORLD&&!mounting?.then) WORLD.closeMount(inst.p); return Promise.resolve(mounting).then(function(){ if(WORLD)WORLD.closeMount(inst.p); Object.keys(inst.refs).forEach(function(name){if(!o2.boundRefs[name]) throw new Error("E_DOMAIN_REFERENCE_UNUSED: " + inst.p + "/" + name);}); }); }).catch(function (err2) {',
    '      var dependents = INSTANCES.flatMap(function(other){return Object.keys(other.refs).filter(function(name){return other.refs[name].instancePath === o2.inst.p}).map(function(name){return other.p + "/" + name})}).sort();',
    '      console.error("__renderSdk:mount-failed " + JSON.stringify({instance:o2.inst.p,component:o2.inst.cid,code:err2 && typeof err2.code === "string" ? err2.code : null,message:String((err2 && err2.message) || err2),dependents:dependents.length ? dependents : undefined}));',
    '      var refusal = DOMAIN_MOUNT.mountRefusal(err2, o2.inst.p, dependents); if (refusal) throw refusal;',
    '      throw new Error("mount failed: " + o2.inst.p + ": " + String((err2 && err2.message) || err2) + (dependents.length ? " dependents=" + dependents.join(",") : ""));',
    '    });',
    '  }',
    '  for (var k2 in components) mounts.push(runMount(components[k2]));',
    '  function cssVar(token) { return "var(--" + String(token).replace(/[^A-Za-z0-9_-]/g, "-") + ")" }',
    '  function guardTheme(theme, allowed, instancePath) {',
    '    var allow = Array.isArray(allowed) ? allowed : []',
    '    return new Proxy(theme, { get: function (t, k) {',
    '      if (typeof k === "string" && Object.prototype.hasOwnProperty.call(t, k) && allow.indexOf(k) === -1) {',
    '        window.__renderSdk.themeViolations.push({ instance: instancePath, token: k })',
    '        if (window.__renderSdk.themeViolations.length <= 20) console.warn("__renderSdk:theme-violation " + JSON.stringify({ instance: instancePath, token: k }))',
    '      }',
    '      return t[k]',
    '    } })',
    '  }',
    // ctx.ease 的唯一实现是 det.ease（闭集）；宿主不再自带「非 linear 一律 inOut」的降级表——
    // 那张表把「写了不存在的缓动名」变成「动效不够快」，在成片里看不出来（C7 的 SIL 缺陷）。
    // 未知名字由 det.ease 抛 E_EASE_UNKNOWN：drawAt 的 catch 会把它变成该实例本帧的失败日志，
    // 而不是静默画出 inOut。
    '  function rng(seed) { var s = seed >>> 0; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 } }',
    sealResponse ? '  function ctxFor(o, f, exactResponse) {' : '  function ctxFor(o, f) {',
    '    var el = o.el',
    '    var rand = rng(o.inst.seed + (f - o.inst.s))',
    '    function noteRole(role) {',
    '      if (typeof role !== "string") return',
    '      var allow = Array.isArray(o.inst.a) ? o.inst.a : []',
    '      if (allow.indexOf(role) !== -1) return',
    '      window.__renderSdk.themeViolations.push({ instance: o.inst.p, token: role })',
    '      if (window.__renderSdk.themeViolations.length <= 20) console.warn("__renderSdk:theme-violation " + JSON.stringify({ instance: o.inst.p, token: role }))',
    '    }',
    // 声明曲线解出的响应值（按绝对帧）；窗口外为 null——没有声明就是没有，不拿 0 冒充
    sealResponse
      ? '    var rsp = (exactResponse === null ? o.inst.rsp : exactResponse[o.inst.p])?.[f] ?? null'
      : '    var rsp = o.inst.rsp && o.inst.rsp[f] ? o.inst.rsp[f] : null',
    '    var ctx = {',
    ...(world ? ['      world:WORLD.reader(o.inst.p),'] : []),
    '      frameIndex: f - o.inst.s, filmTime: f / FPS, fps: FPS, frames: o.inst.e - o.inst.s, clock: { fps: FPS, projectSeconds: f/FPS, instanceStartFrame: o.inst.s, localFrame: f-o.inst.s, validFrames: o.inst.e-o.inst.s }, get instanceSeed(){return readSeed(o.inst)}, slots: o.inst.slots, el: o.state, dom: __fgDomApi(el, o.domNodes), theme: o.theme, response: rsp, results: { read: function(name) { return o.optionalRefs[name] ? null : DOMAIN_MOUNT.read(o.inst.p,name,f/FPS) } },',
    '      style: function (role) { noteRole(role); return cssVar(role) },',
    '      fill: function (role) { noteRole(role); ' +
      (splitExposure
        ? 'if(Boolean(o.el.closest("[data-fg-exposure-excluded]")) !== ' +
          String(exposureOverlay) +
          ') throw Object.assign(new Error("E_EXPOSURE_DISPLAY_REFERENCE: cannot own scene backdrop"),{code:"E_EXPOSURE_DISPLAY_REFERENCE"}); '
        : '') +
      'if (BACKDROP) BACKDROP.style.background = cssVar(role) },',
    '      stroke: function (role, w) { noteRole(role); if (el) { el.style.borderColor = cssVar(role); el.style.borderWidth = (typeof w === "number" ? w : 1) + "px"; el.style.borderStyle = "solid" } },',
    '      text: function (role, s) { noteRole(role); if (el) { el.textContent = s; el.style.color = cssVar(role) } },',
    '      asset: function (logicalPath) { return resolveAsset(o.inst.cid, logicalPath, o.inst.p) },',
    '      material: function (token, options) { noteRole(token); return o.threeApi ? o.threeApi.material(token, options) : null },',
    '      light: function (kind) { return o.threeApi ? o.threeApi.light(kind) : null },',
    '      post: function (kind) { return o.threeApi ? o.threeApi.post(kind) : {} },',
    '      boxEffects: function (spec) { if (!o.threeApi) return null; try { return o.threeApi.attachBoxEffects(spec); } catch (e3b) { fatal(e3b); return null; } },',
    '      primitives: PRIMS,',
    '      prim: PRIM_NS,',
    '      rect: o.inst.r || null,',
    '      composition: { width: COMP_W, height: COMP_H },',
    '      raster: o.raster,',
    // 统一渲染段入口：只有采样格 > 1 的模态拿到它（其余模态显式 null，而不是「给了却不用」）
    '      supersample: o.ss || null,',
    // L1 只给纯查询：挂载期的 solve 通道不进 ctx（drawAt 里重算几何 = 每帧重建，禁止）
    '      authoring: __fgAuthoringQuery(AUTHORING_API),',
    '      pixi: o.pixiApi ? { app: o.pixiApi.app, stage: o.pixiApi.stage, PIXI: o.pixiApi.PIXI, filter: function (name) { return o.pixiApi.filter(name) }, color: function (token) { return o.pixiApi.color(token) }, texture: function (spec) { return o.pixiApi.texture(spec) } } : null,',
    '      ease: function (name, t) { return PRIM_NS.det.ease(name, t) },',
    '      random: function () { return rand() },',
    '    }',
    '    if (o.threeApi) {',
    '      ctx.three = window.THREE',
    '      ctx.scene = o.threeApi.scene',
    '      ctx.camera = o.threeApi.componentCamera',
    '    }',
    '    return ctx',
    '  }'
  ]

  if (cameraWitness)
    lines.push(
      '  window.__framegantryCameraWitness=function(frame,requests){',
      ...(wantsFocus
        ? [
            '    if(submittingFocusFrame) throw Object.assign(new Error("E_DOMAIN_TEMPORAL_REENTRANT: composition already submitting a frame"),{code:"E_DOMAIN_TEMPORAL_REENTRANT"});'
          ]
        : []),
      '    if(!Number.isSafeInteger(frame)||frame<0||frame>=DURATION||!window.__renderSdk.ready?.ok||!CAMERA_TRACK||!CAMERA_TRACK[frame]) throw new Error("E_CAMERA_WITNESS: frame unavailable");',
      '    CAMERA_WITNESS_FRAME=frame; try { drawAt(frame); CAMERA_PROJECTIONS=new WeakMap(); DOMAIN_MOUNT.resetViewReads(); var view=CAMERA_TRACK[frame];',
      '    return {frame:frame,position:view.position,target:view.target,fov:view.fov,roll:view.roll||0,observations:requests.map(function(q){',
      '      var o=components[q.consumer], s=components[q.ref.instancePath];',
      '      if(!o || !s || !s.threeApi || frame<o.inst.s || frame>=o.inst.e || frame<s.inst.s || frame>=s.inst.e) return null;',
      '      var linked=o.inst.refs[q.name]; if(!linked || linked.instancePath!==q.ref.instancePath || linked.objectId!==q.ref.objectId || linked.resultName!==q.ref.resultName) throw new Error("E_CAMERA_WITNESS: fact does not match the bound source");',
      '      var evidence=null; var projection=DOMAIN_MOUNT.readCertifiedView(o.inst.p,q.name,frame/FPS,function(raw){var record=raw && CAMERA_PROJECTIONS.get(raw);if(!record || record.owner!==s.inst.p || record.shape!==JSON.stringify(raw))return false;evidence=record;return true;});',
      '      if(!projection || !("clip" in projection) || projection.viewId!==s.inst.p || projection.seconds!==(frame/FPS-s.inst.s/FPS)) return null;',
      '      var canvas=s.threeApi.renderer.domElement, bounds=canvas.getBoundingClientRect(), canvasStyle=getComputedStyle(canvas); if(canvasStyle.visibility!=="visible"||canvasStyle.opacity!=="1"||canvasStyle.transform!=="none"||canvasStyle.clipPath!=="none"||canvasStyle.filter!=="none"||canvasStyle.maskImage!=="none")return null;',
      '      if(bounds.x!==0 || bounds.y!==0 || bounds.width!==projection.viewport.width || bounds.height!==projection.viewport.height || bounds.width!==COMP_W || bounds.height!==COMP_H) return null;',
      // Single-canvas evidence cannot certify paint from other layers. A hidden
      // wrapper is safe only if no descendant resets its inherited visibility.
      ...(videoLayer
        ? ['      var footageActive=frame>=' + videoLayer.startFrame + ' && frame<' + videoLayer.endFrame + ';']
        : []),
      '      var overlapping=' +
        (videoLayer ? 'footageActive || ' : '') +
        'Object.values(components).some(function(v){',
      '        if(frame<v.inst.s||frame>=v.inst.e)return false; var css=getComputedStyle(v.el);',
      '        if(css.backgroundColor!=="rgba(0, 0, 0, 0)"||css.backgroundImage!=="none"||css.opacity!=="1"||css.transform!=="none"||css.boxShadow!=="none")return true;',
      '        return Array.from(v.el.children).some(function(child){if(child===canvas || getComputedStyle(child).display==="none")return false; return [child].concat(Array.from(child.querySelectorAll("*"))).some(function(n){var style=getComputedStyle(n);return style.visibility!=="hidden" && style.display!=="none" && n.getClientRects().length>0;});});',
      '      });',
      '      var adopted=s.threeApi.cameraPaintView(frame); if(adopted!==evidence.view)adopted=null; var visibility=overlapping||!adopted?{kind:"unknown",reason:"no-occluder-set"}:evidence.visibility; return {viewId:projection.viewId,sourceSeconds:projection.seconds,depthAttachmentBits:adopted&&!overlapping?evidence.depthBits:null,clip:projection.clip,point:projection.point,viewport:projection.viewport,visibility:visibility.kind,occlusion:visibility.kind==="occluded"?visibility:null,subjectBounds:evidence.subjectBounds,view:adopted};',
      '    })}; } finally { CAMERA_WITNESS_FRAME=null; }',
      '  };'
    )

  // 先登记字体加载，再构建和注册时间线。没有字体时不注入测量逻辑。
  if (fontFacts.length)
    lines.push('  var FONTS = ' + JSON.stringify(fontFacts) + ';' + FONT_READY_INLINE + ' __fgAwaitFonts(FONTS);')
  if (preview) {
    // The preview is not a capture timeline and cannot be selected by capture workers.
  } else if (faults.includes('no-notimeline')) {
    lines.push(
      '  var tl = { paused: true, time: function(){ return 0; }, duration: function(){ return DURATION / FPS; }, pause: function(){}, seek: function(){}, progress: function(){ return 0; }, kill: function(){} };'
    )
  } else {
    lines.push('  var state = { t: 0 };')
    // 正式捕获只由 hf-seek 提交。隔离探测在就绪后用时间线回放焦点历史前缀。
    lines.push(
      subframe
        ? '  var tl = gsap.timeline({ paused: true, onUpdate: function(){ if(session.mode!=="capture") drawAt(tl.time() * FPS); } });'
        : '  var tl = gsap.timeline({ paused: true, onUpdate: function(){ if(session.mode!=="capture") drawAt(Math.round(tl.time() * FPS)); } });'
    )
    lines.push('  tl.to(state, { t: 1, duration: DURATION / FPS, ease: "none" });')
    lines.push('  window.__timelines = {};')
    lines.push('  window.__timelines[' + JSON.stringify(plan.compositionId) + '] = tl;')
  }

  //就绪聚合：所有 mount + 所有资产加载。失败一次报全；任一失败都不进入绘制。
  lines.push('  ' + READY_AGGREGATION_SOURCE)
  lines.push('  window.__renderSdk.ready = null;')
  lines.push(
    '  var preparedReady = readyAggregate(mounts, function () { return window.__renderSdkAssetLoads || []; }).then(async function (r) {'
  )
  lines.push('    if (!r.ok) {')
  lines.push(
    '      var domainFailure = r.causes.find(function(c){ return c && c.name === "RefuseError" && typeof c.code === "string" && c.code.indexOf("E_DOMAIN_") === 0; }); if (domainFailure) throw Object.assign(domainFailure, {failures:r.failures,causes:r.causes.filter(function(c){return c!==domainFailure;})});'
  )
  lines.push('      throw new Error("__ready failed: " + r.failures.join(" | "));')
  lines.push('    }')
  if (wantsFocus)
    lines.push(
      '    SUBJECT_FOCUS.forEach(function(intent){intent.ordered.forEach(function(entry){DOMAIN_MOUNT.bind({instancePath:intent.owner,name:entry.name,ref:entry.ref,kind:"screenProjection",space:"screen",required:false,window:{fromSeconds:intent.from/FPS,toSeconds:intent.to/FPS}});});});'
    )
  lines.push(
    '    var prepared = await DOMAIN_MOUNT.prepare(' +
      (selective
        ? 'new Set(INSTANCES.filter(function(i){return i.shutter !== undefined;}).map(function(i){return i.p;}))'
        : '') +
      '); prepared.records.forEach(function(r){ console.info("__renderSdk:domain-prepare " + JSON.stringify({identity:r.identity,level:r.level,elapsedMs:r.elapsedMs,budgetMs:r.budgetMs,tableBytes:r.tableBytes})); });'
  )
  lines.push(
    '    DRAW_ORDER = DOMAIN_MOUNT.order(Object.keys(components)' +
      (world ? ',WORLD.dependencies' : '') +
      '); CONTACT_AUDIO_SEALED = true; DRAW_ORDER.forEach(function(k){components[k].threeApi?.optics?.seal(AUTHORING_API.cameraDof,AUTHORING_API.solve.prepareMorph)});'
  )
  if (world) lines.push('    WORLD.prepare(CONTACT_AUDIO);')
  lines.push('    window.__renderSdk.ready = r;')
  // 首帧画完立刻用**实际渲染出的文本**验字形覆盖（浏览器自己的字体引擎判），
  // 缺字不静默交给兜底字体；没有声明字体时这一步不执行。
  if (preview) {
    lines.push(
      '    var target = components[' + JSON.stringify(preview) + '];',
      '    if(!target) throw new Error("E_LOCAL_PREVIEW: target is missing");',
      '    function presentPreview(frame,input,ruleState,reverse,movement){ var f=target.inst.s+frame, marks=[]; drawAt(f,input,function(object){marks.push(object);},ruleState,reverse,movement);',
      // Only the single supported untransformed painter supplies visible coverage here.
      // Other layers may occlude it, so they cannot silently inherit these hits.
      '      if(!marks.length || target.el.style.transform || INSTANCES.some(function(i){return i!==target.inst && f>=i.s && f<i.e})) return;',
      '      var panel=RASTER_API.panel(target.inst.r || null,{width:COMP_W,height:COMP_H});',
      // Preserve the live identity even when its painted shape has completely left the viewport.
      '      return {viewId:reverse?target.inst.p+"/reverse":target.inst.p,width:COMP_W,height:COMP_H,targets:marks.map(function(mark){return {objectId:target.inst.p+"/"+mark.objectId,generation:mark.generation,xAxis:mark.xAxis,origin:[panel.x+mark.origin[0],panel.y+mark.origin[1]],visible:mark.visible.map(function(box){return [panel.x+box[0],panel.y+box[1],box[2],box[3]]})}})};',
      '    }',
      '    var ruleSource=target.state.previewRuleSource;',
      '    if (ruleSource && (!Array.isArray(ruleSource.rules) || !Array.isArray(ruleSource.targets) || typeof ruleSource.sampleMotion !== "function")) throw new Error("E_LOCAL_PREVIEW: crossing rule source is incomplete"); if(ruleSource && ruleSource.objectGeneration) {var owner=target.inst.p+"/", generation=ruleSource.objectGeneration; ruleSource=Object.assign({},ruleSource,{objectGeneration:function(object,tick,input){return object.indexOf(owner)===0?generation(object.slice(owner.length),tick,input):undefined}});}',
      '    var liveRace=target.inst.cid==="shot.game-race", canvas=liveRace ? target.el.querySelector("canvas") : target.pixiApi.app.view; if(!canvas || (liveRace && typeof target.state.vehiclePreview!=="function")) throw new Error("E_LOCAL_PREVIEW: active renderer or vehicle source is missing"); window.__framegantryLocalPreview = window.__framegantryPreviewVendor.mount(target.el, canvas, FPS, target.inst.e-target.inst.s, presentPreview, disposeInstances, ' +
        JSON.stringify(localPreviewIdentity) +
        ', ruleSource, liveRace ? target.state.vehiclePreview : undefined);'
    )
  } else
    lines.push(
      '    if(session.mode==="preview") drawAt(VEHICLE_CAPTURE ? VEHICLE_CAPTURE.from : 0); if(VEHICLE_CAPTURE) { window.__renderSdk.vehicleCapture = VEHICLE_CAPTURE.receipts(); VEHICLE_CAPTURE.recordChunks().forEach(function(chunk){console.info("__renderSdk:vehicle-prepared " + chunk);}); }'
    )
  // 字形检查只读排版结果。首帧纳入就绪承诺，后续变化由 DOM 观察者检查，不向时间线反馈测量值。
  if (fontFacts.length) lines.push('    if(session.mode==="preview") __fgWatchFonts();')
  lines.push(
    '    CONTACT_AUDIO.forEach(function(track,instance){console.info("__renderSdk:contact-audio-track " + JSON.stringify({instance:instance,asset:track.asset,gain:track.gain,count:track.rows.length,worldOwner:track.worldOwner})); track.rows.forEach(function(event,index){console.info("__renderSdk:contact-audio-event " + JSON.stringify({instance:instance,index:index,event:event}));});}); console.info("__renderSdk:contact-audio-complete " + JSON.stringify({tracks:CONTACT_AUDIO.size})); return true;'
  )
  lines.push(
    '  });',
    '  window.__ready = preparedReady.then(async function(ok){ if(session.mode==="probe") await session.seek(0); return ok; }).catch(async function(e){ window.__renderSdk.ready = null; await disposeInstances(); console.error("__renderSdk:ready-failed " + JSON.stringify([String((e && e.message) || e)])); throw e; });'
  )
  lines.push('})();')
  return lines.join('\n')
}
