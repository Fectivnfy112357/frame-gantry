import type { ThreeOpaqueExposureFrame } from './adapters/three-page.ts'
import { ColorError, decodeSrgbV1, encodeSrgbV1 } from './color/v1.ts'

/**
 * The screenshot backend cannot recover individual colors from a flattened
 * translucent pixel. On a materialized exposure sample, qualify a small paint
 * subset before letting Chromium capture it. Solid DOM rectangles and bounded
 * SVG fill masks have sufficient paint information; other renderers and effects
 * stay available to the normal non-exposure page.
 */
function exposureDomComposer(
  width: number,
  height: number,
  decode: (encoded: number) => number,
  encode: (linear: number) => number,
  ownsVectorLayer: ((element: Element) => boolean) | undefined,
  vectorLayerFill: ((element: Element) => string | undefined) | undefined
) {
  type Rect = { x0: number; y0: number; x1: number; y1: number }
  type Mask = { path: Path2D; originX: number; originY: number; rule: CanvasFillRule }
  type GpuPaint = { receipt: ThreeOpaqueExposureFrame; left: number; top: number }
  type Paint = Rect & { rgb: number[]; a: number; mask?: Mask; gpu?: GpuPaint }
  let canvas: HTMLCanvasElement | null = null
  let maskContext: CanvasRenderingContext2D | null = null
  const code = 'E_EXPOSURE_LINEAR_COMPOSITION'
  const stage = document.getElementById('__stage')!
  const root = document.getElementById('__root')!
  const backdrop = document.getElementById('__backdrop')!
  const identify = (element: Element) =>
    element.closest('[data-instance]')?.getAttribute('data-instance') ?? element.id ?? null
  function refuse(element: Element, reason: string): never {
    const owner = identify(element) || element.tagName
    throw Object.assign(new Error(code + ': ' + owner + ': ' + reason), { code, instance: owner })
  }
  function check(element: Element, style: CSSStyleDeclaration) {
    for (const [property, neutral] of [
      ['background-image', 'none'],
      ['background-blend-mode', 'normal'],
      ['background-clip', 'border-box'],
      ['border-image-source', 'none'],
      ['mix-blend-mode', 'normal'],
      ['filter', 'none'],
      ['backdrop-filter', 'none'],
      ['mask-image', 'none'],
      ['clip-path', 'none'],
      ['clip', 'auto'],
      ['content-visibility', 'visible'],
      ['contain', 'none'],
      ['padding-top', '0px'],
      ['padding-right', '0px'],
      ['padding-bottom', '0px'],
      ['padding-left', '0px'],
      ['-webkit-box-reflect', 'none'],
      ['transform', 'none'],
      ['translate', 'none'],
      ['scale', 'none'],
      ['zoom', '1'],
      ['rotate', 'none'],
      ['perspective', 'none'],
      ['box-shadow', 'none'],
      ['outline-style', 'none'],
      ['border-top-width', '0px'],
      ['border-right-width', '0px'],
      ['border-bottom-width', '0px'],
      ['border-left-width', '0px'],
      ['border-top-left-radius', '0px'],
      ['border-top-right-radius', '0px'],
      ['border-bottom-right-radius', '0px'],
      ['border-bottom-left-radius', '0px']
    ] as const) {
      if (style.getPropertyValue(property) !== neutral) refuse(element, 'unsupported ' + property)
    }
    if (element.scrollLeft || element.scrollTop) refuse(element, 'paint is shifted by scrolling')
    if (style.display === 'list-item' || element.getAnimations().length)
      refuse(element, 'list markers or active CSS animation')
    for (const name of ['::before', '::after']) {
      const content = getComputedStyle(element, name).content
      if (content !== 'none' && content !== 'normal') refuse(element, 'pseudo-element paint')
    }
  }
  function simpleChildren(element: Element) {
    for (const node of Array.from(element.childNodes))
      if (node.nodeType === 3 && node.textContent?.trim()) refuse(element, 'text paint requires a linear compositor')
    return Array.from(element.children)
  }
  function color(element: Element, style: CSSStyleDeclaration, paint = style.backgroundColor) {
    const match = /^rgba?\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)(?:, (\d+(?:\.\d+)?))?\)$/.exec(paint)
    if (!match) refuse(element, 'unsupported paint color space')
    const rgb = match.slice(1, 4).map((x) => Number(x))
    const a = match[4] === undefined ? 1 : Number(match[4])
    if (rgb.some((c) => c < 0 || c > 255) || a < 0 || a > 1) refuse(element, 'background color range')
    return { rgb, a }
  }
  function bounds(element: Element): Rect {
    const { left, top, right, bottom } = element.getBoundingClientRect()
    if (![left, top, right, bottom].every(Number.isInteger)) refuse(element, 'non-pixel-aligned rectangle')
    return { x0: Math.max(0, left), y0: Math.max(0, top), x1: Math.min(width, right), y1: Math.min(height, bottom) }
  }
  function clipped(rect: Rect, clip?: Rect): Rect {
    return {
      x0: Math.max(rect.x0, clip?.x0 ?? 0),
      y0: Math.max(rect.y0, clip?.y0 ?? 0),
      x1: Math.min(rect.x1, clip?.x1 ?? width),
      y1: Math.min(rect.y1, clip?.y1 ?? height)
    }
  }
  function addPaint(paints: Paint[], element: Element, css: CSSStyleDeclaration, opacity = 1, clip?: Rect) {
    const { rgb, a } = color(element, css)
    if (a === 0 || opacity === 0 || css.visibility === 'hidden') return
    const rect = clipped(bounds(element), clip)
    if (rect.x0 < rect.x1 && rect.y0 < rect.y1) paints.push({ ...rect, rgb, a: a * opacity })
  }
  function wrapper(element: Element, css: CSSStyleDeclaration) {
    check(element, css)
    if (css.opacity !== '1' || css.visibility !== 'visible')
      refuse(element, 'group opacity or visibility ' + css.opacity + '/' + css.visibility)
  }
  function hiddenSubtree(element: Element) {
    // A descendant or pseudo-element can reset visibility. Do not accept a
    // hidden ancestor as proof that its unsupported paint is irrelevant.
    return [element, ...Array.from(element.querySelectorAll('*'))].every((child) =>
      ['', '::before', '::after'].every((pseudo) => {
        const style = getComputedStyle(child, pseudo || null)
        return style.visibility === 'hidden' || style.display === 'none'
      })
    )
  }
  let fillOverrides: string[] | undefined
  function readVectorAlpha(leaf: SVGGeometryElement, rgb: number[], cssAlpha: number) {
    const fill = vectorLayerFill?.(leaf)
    if (!fill || fill !== leaf.getAttribute('fill')) refuse(leaf, 'engine-owned SVG fill source is unverified')
    if (leaf.style.fill || leaf.style.getPropertyValue('all')) refuse(leaf, 'engine-owned SVG fill is overridden')
    if (!fillOverrides) {
      fillOverrides = []
      const inspect = (rules: CSSRuleList) => {
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSStyleRule && (rule.style.fill || rule.style.getPropertyValue('all')))
            fillOverrides!.push(rule.selectorText)
          if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule) inspect(rule.cssRules)
          if (rule instanceof CSSImportRule && rule.styleSheet) inspect(rule.styleSheet.cssRules)
        }
      }
      try {
        for (const sheet of [...Array.from(document.styleSheets), ...document.adoptedStyleSheets])
          inspect(sheet.cssRules)
      } catch {
        refuse(leaf, 'engine-owned SVG fill cannot verify stylesheet cascade')
      }
    }
    const matches = (selector: string) => {
      try {
        return leaf.matches(selector)
      } catch {
        return true
      }
    }
    if (fillOverrides.some(matches)) refuse(leaf, 'engine-owned SVG fill is overridden')
    const a = fill.length === 9 ? Number.parseInt(fill.slice(7, 9), 16) : 255
    if (
      rgb.some((value, i) => value !== Number.parseInt(fill.slice(i * 2 + 1, i * 2 + 3), 16)) ||
      Math.round(cssAlpha * 255) !== a
    )
      refuse(leaf, 'engine-owned SVG fill does not match presentation paint')
    return a / 255
  }
  function svgPaint(paints: Paint[], svg: SVGSVGElement, style: CSSStyleDeclaration, clip?: Rect, owned = false) {
    wrapper(svg, style)
    if (style.position !== 'absolute' || style.zIndex !== 'auto' || style.overflow !== 'hidden')
      refuse(svg, 'SVG requires an absolute, non-stacking, clipped viewport')
    const { left, top, width: vw, height: vh } = svg.getBoundingClientRect()
    const viewport = clipped(bounds(svg), clip)
    if (!vw || !vh) return
    const viewBox = svg.viewBox.baseVal
    if (
      svg.hasAttribute('viewBox') &&
      (viewBox.x !== 0 || viewBox.y !== 0 || viewBox.width !== vw || viewBox.height !== vh)
    )
      refuse(svg, 'SVG viewBox must match the pixel-aligned viewport without rescaling')
    addPaint(paints, svg, style, 1, clip)
    for (const leaf of simpleChildren(svg)) {
      const paint = getComputedStyle(leaf)
      if (paint.display === 'none') continue
      if (
        leaf.namespaceURI !== 'http://www.w3.org/2000/svg' ||
        !['path', 'circle'].includes(leaf.localName) ||
        simpleChildren(leaf).length
      )
        refuse(leaf, 'only direct SVG circle and path fills have verifiable coverage')
      check(leaf, paint)
      if (paint.visibility === 'hidden') continue
      if (paint.visibility !== 'visible' || paint.shapeRendering !== 'auto')
        refuse(leaf, 'SVG visibility or coverage algorithm')
      if (paint.stroke !== 'none' || [paint.markerStart, paint.markerMid, paint.markerEnd].some((m) => m !== 'none'))
        refuse(leaf, 'SVG stroke or marker has no linear-composition proof')
      if (paint.fill === 'none') continue
      const { rgb, a } = color(leaf, paint, paint.fill)
      const shape = leaf as SVGGeometryElement
      // Owned vector fills are definitively UNORM8; Chromium can round their
      // CSS serialization. Unowned SVG keeps its actual floating CSS alpha.
      const sourceAlpha = owned ? readVectorAlpha(shape, rgb, a) : a
      const alpha = sourceAlpha * Number(paint.fillOpacity) * Number(paint.opacity)
      if (alpha === 0) continue
      let path: Path2D
      if (leaf.localName === 'circle') {
        const coords = ['cx', 'cy', 'r'].map((key) => {
          const value = paint.getPropertyValue(key)
          if (!/^-?\d+(?:\.\d+)?px$/.test(value)) refuse(leaf, 'SVG circle uses non-pixel ' + key)
          return Number.parseFloat(value)
        })
        if (coords[2]! <= 0) continue
        path = new Path2D()
        path.arc(coords[0]!, coords[1]!, coords[2]!, 0, 2 * Math.PI)
      } else {
        // Computed SVG d, not the attribute: CSS can change the actual shape.
        const d = /^path\("([MmZzLlHhVvCcSsQqTtAa0-9., +eE-]+)"\)$/.exec(paint.getPropertyValue('d'))?.[1]
        if (!d) refuse(leaf, 'SVG path data is not a directly readable path')
        path = new Path2D(d)
      }
      const { x, y, width: w, height: h } = shape.getBBox()
      if (![x, y, w, h].every(Number.isFinite)) refuse(leaf, 'SVG paint bounds are not finite')
      const rect = clipped(
        {
          x0: Math.floor(left + x),
          y0: Math.floor(top + y),
          x1: Math.ceil(left + x + w),
          y1: Math.ceil(top + y + h)
        },
        viewport
      )
      if (rect.x0 >= rect.x1 || rect.y0 >= rect.y1) continue
      if (paint.fillRule !== 'nonzero' && paint.fillRule !== 'evenodd') refuse(leaf, 'SVG fill rule')
      paints.push({ ...rect, rgb, a: alpha, mask: { path, originX: left, originY: top, rule: paint.fillRule } })
    }
  }
  function vectorLayerPaint(paints: Paint[], holder: Element, style: CSSStyleDeclaration, clip?: Rect) {
    if (style.visibility === 'hidden' && hiddenSubtree(holder)) return
    wrapper(holder, style)
    if (
      style.position !== 'absolute' ||
      style.zIndex !== 'auto' ||
      style.overflow !== 'visible' ||
      color(holder, style).a
    )
      refuse(holder, 'vector host must be a neutral untransformed holder')
    const children = simpleChildren(holder)
    const svg = children[0]
    if (children.length !== 1 || !svg || svg.namespaceURI !== 'http://www.w3.org/2000/svg' || svg.localName !== 'svg')
      refuse(holder, 'vector host requires one verified SVG surface')
    const svgStyle = getComputedStyle(svg)
    if (svgStyle.display !== 'none') svgPaint(paints, svg as SVGSVGElement, svgStyle, clip, true)
  }
  function coverageRow(p: Paint, y: number) {
    if (!p.mask) return null
    if (!maskContext) {
      const mask = document.createElement('canvas')
      mask.width = width
      mask.height = 1
      maskContext = mask.getContext('2d', { willReadFrequently: true })
      if (!maskContext) refuse(stage, 'SVG coverage canvas is unavailable')
      maskContext.fillStyle = 'white'
    }
    // The browser supplies geometric coverage only. Reuse one CPU-backed
    // scanline across all shapes, rather than retaining a bitmap per layer.
    maskContext.setTransform(1, 0, 0, 1, 0, 0)
    maskContext.clearRect(p.x0, 0, p.x1 - p.x0, 1)
    maskContext.setTransform(1, 0, 0, 1, p.mask.originX, p.mask.originY - y)
    maskContext.fill(p.mask.path, p.mask.rule)
    return maskContext.getImageData(p.x0, 0, p.x1 - p.x0, 1).data
  }
  function threePaint(
    paints: Paint[],
    element: HTMLCanvasElement,
    style: CSSStyleDeclaration,
    receipt: ThreeOpaqueExposureFrame,
    clip?: Rect
  ) {
    wrapper(element, style)
    if (
      style.display !== 'block' ||
      style.position !== 'static' ||
      style.zIndex !== 'auto' ||
      style.overflow !== 'clip' ||
      style.objectFit !== 'fill' ||
      color(element, style).a !== 0
    )
      refuse(element, 'opaque Three receipt requires a neutral direct canvas')
    const { left, top, width: vw, height: vh } = element.getBoundingClientRect()
    if (vw !== receipt.width || vh !== receipt.height || element.width !== vw || element.height !== vh)
      refuse(element, 'opaque Three receipt must map one-to-one to device pixels')
    const rect = clipped(bounds(element), clip)
    if (rect.x0 >= rect.x1 || rect.y0 >= rect.y1) refuse(element, 'opaque Three canvas has no exposed area')
    paints.push({ ...rect, rgb: [], a: 1, gpu: { receipt, left, top } })
  }
  function readThree({ receipt }: GpuPaint, storage?: Uint8Array): Uint8Array {
    try {
      // Mandatory: the adapter checks freshness, device/readback state and all alpha bytes.
      const rgba = receipt.readRgba8(storage)
      if (!(rgba instanceof Uint8Array) || rgba.byteLength !== receipt.width * receipt.height * 4)
        refuse(receipt.canvas, 'opaque Three readback has the wrong shape')
      return rgba
    } catch (error) {
      const e = error as Error & { code?: string; instance?: string }
      if (e.code === 'E_EXPOSURE_LAYER_ORDER')
        refuse(receipt.canvas, e.message.replace(/^E_EXPOSURE_LAYER_ORDER: */, ''))
      e.instance ??= identify(receipt.canvas) || receipt.canvas.tagName
      throw error
    }
  }
  const isInstance = (element: Element) => element.tagName === 'DIV' && /^__inst_\d+$/.test(element.id)
  function paintLayer(
    paints: Paint[],
    element: Element,
    css: CSSStyleDeclaration,
    clip?: Rect,
    receipts: ReadonlyMap<Element, ThreeOpaqueExposureFrame> = new Map()
  ) {
    if (css.display === 'none') return
    if (css.visibility === 'hidden' && hiddenSubtree(element)) return
    const children = simpleChildren(element)
    wrapper(element, css)
    if (css.position !== 'absolute' || css.overflow !== 'visible')
      refuse(element, 'unsupported stacking or component clipping')
    addPaint(paints, element, css, 1, clip)
    for (const leaf of children) {
      const style = getComputedStyle(leaf)
      if (style.display === 'none') continue
      const receipt = receipts.get(leaf)
      if (receipt) {
        if (leaf.tagName !== 'CANVAS' || children[0] !== leaf)
          refuse(leaf, 'opaque Three canvas is not the direct first paint of its instance')
        threePaint(paints, leaf as HTMLCanvasElement, style, receipt, clip)
        continue
      }
      if (ownsVectorLayer?.(leaf)) {
        vectorLayerPaint(paints, leaf, style, clip)
        continue
      }
      if (leaf.namespaceURI === 'http://www.w3.org/2000/svg' && leaf.localName === 'svg') {
        svgPaint(paints, leaf as SVGSVGElement, style, clip)
        continue
      }
      // Unqualified effects, glyphs and GPU canvases may not reach the opaque shortcut.
      if (
        leaf.tagName !== 'DIV' ||
        simpleChildren(leaf).length ||
        style.position !== 'absolute' ||
        style.zIndex !== 'auto'
      )
        refuse(leaf, 'only flat, non-stacking solid DOM rectangles have verifiable paint')
      check(leaf, style)
      if (style.visibility !== 'visible' && style.visibility !== 'hidden')
        refuse(leaf, 'unverified rectangle visibility ' + style.visibility)
      if (!['visible', 'hidden', 'clip'].includes(style.overflow))
        refuse(leaf, 'scrollbar paint has no linear-composition proof')
      addPaint(paints, leaf, style, Number(style.opacity), clip)
    }
  }
  const overlayHidden = new Map<HTMLElement | SVGElement, { declaration: string; priority: string }>()
  function restoreDisplay() {
    for (const [element, { declaration, priority }] of overlayHidden) {
      if (declaration) element.style.setProperty('display', declaration, priority)
      else element.style.removeProperty('display')
    }
    overlayHidden.clear()
  }
  function compose(frames: readonly ThreeOpaqueExposureFrame[] = [], overlay = false) {
    const receipts = new Map<Element, ThreeOpaqueExposureFrame>()
    for (const frame of frames) {
      if (receipts.has(frame.canvas)) refuse(frame.canvas, 'duplicate opaque Three receipt for a single canvas')
      receipts.set(frame.canvas, frame)
    }
    fillOverrides = undefined
    if (devicePixelRatio !== 1) refuse(stage, 'viewport pixel scale does not match the paint grid')
    const box = stage.getBoundingClientRect()
    if (box.left !== 0 || box.top !== 0 || box.width !== width || box.height !== height)
      refuse(stage, 'viewport does not match the paint grid')
    for (const element of [document.documentElement, document.body, root, stage]) {
      const css = getComputedStyle(element)
      wrapper(element, css)
      if (overlay && color(element, css).a !== 0) refuse(element, 'display-reference page has an opaque ancestor')
      if (![css.overflowX, css.overflowY].every((axis) => axis === 'visible' || axis === 'hidden'))
        refuse(element, 'unverified viewport overflow')
      const ancestor = element.getBoundingClientRect()
      if (
        (css.overflowX === 'hidden' && (ancestor.left > 0 || ancestor.right < width)) ||
        (css.overflowY === 'hidden' && (ancestor.top > 0 || ancestor.bottom < height))
      )
        refuse(element, 'an ancestor clips the exposure viewport')
    }
    if (
      simpleChildren(root).some((child) => child !== stage) ||
      simpleChildren(document.body).some((child) => child !== root && getComputedStyle(child).display !== 'none')
    )
      refuse(stage, 'untracked page paint')
    const stageStyle = getComputedStyle(stage)
    if (color(stage, stageStyle).a !== (overlay ? 0 : 1))
      refuse(stage, overlay ? 'display-reference stage is not transparent' : 'stage background has no opaque support')
    const paints: Paint[] = []
    addPaint(paints, stage, stageStyle)
    const elements: Array<{ element: Element; style: CSSStyleDeclaration; z: number }> = []
    for (const element of simpleChildren(stage)) {
      if (
        element === canvas ||
        (element.tagName === 'AUDIO' && !element.hasAttribute('controls') && !element.getClientRects().length)
      )
        continue
      if (element !== backdrop && !isInstance(element) && !element.classList.contains('__box'))
        refuse(element, 'untracked stage paint or layout wrapper')
      const style = getComputedStyle(element)
      const z = Number(style.zIndex)
      if (!Number.isSafeInteger(z)) refuse(element, 'stacking order is not known')
      elements.push({ element, style, z })
    }
    elements.sort((a, b) => a.z - b.z)
    for (const { element, style } of elements) {
      if (!element.classList.contains('__box')) {
        paintLayer(paints, element, style, undefined, receipts)
        continue
      }
      if (style.display === 'none') continue
      wrapper(element, style)
      const children = simpleChildren(element)
      if (
        style.position !== 'absolute' ||
        style.overflow !== 'hidden' ||
        children.length !== 1 ||
        !isInstance(children[0]!)
      )
        refuse(element, 'unsupported layout wrapper')
      const instance = children[0]!
      const instanceStyle = getComputedStyle(instance)
      if (instanceStyle.zIndex !== 'auto') refuse(instance, 'unknown stacking inside layout wrapper')
      const clip = bounds(element)
      addPaint(paints, element, style)
      paintLayer(paints, instance, instanceStyle, clip, receipts)
    }
    const owned = new Set(paints.flatMap(({ gpu }) => (gpu ? [gpu.receipt] : [])))
    for (const frame of frames)
      if (!owned.has(frame)) refuse(frame.canvas, 'opaque Three receipt does not have an owned visible canvas')
    if (!overlay && !paints.some((paint) => paint.a < 1 || paint.mask || paint.gpu)) {
      if (canvas) canvas.style.setProperty('display', 'none', 'important')
      return
    }
    if (!canvas) {
      canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.style.cssText =
        'all:initial!important;position:absolute!important;left:0!important;top:0!important;' +
        'width:' +
        width +
        'px!important;height:' +
        height +
        'px!important;z-index:2147483647!important'
      stage.appendChild(canvas)
    }
    canvas.style.setProperty('display', 'block', 'important')
    const context = canvas.getContext('2d', { alpha: overlay })
    if (!context) refuse(stage, 'opaque output canvas is unavailable')
    const row = new Float64Array(width * 3)
    const alpha = overlay ? new Float64Array(width) : undefined
    const image = context.createImageData(width, 1)
    const decodeByte = frames.length ? Float64Array.from({ length: 256 }, (_, i) => decode(i / 255)) : undefined
    const multiple = frames.length > 1
    // At a pixel, the last opaque GPU paint erases everything before it. These planes
    // let us read every canvas once while retaining only one color/owner per output pixel.
    let gpuColors: Uint8Array | undefined
    let gpuOwners: Uint32Array | undefined
    let storage: Uint8Array | undefined
    if (multiple) {
      const pixels = width * height
      const bytes = frames.reduce((largest, frame) => Math.max(largest, frame.width * frame.height * 4), 0)
      if (!Number.isSafeInteger(pixels * 4) || !Number.isSafeInteger(bytes) || paints.length > 0xffffffff)
        refuse(stage, 'opaque viewport readback has an unrepresentable size')
      try {
        gpuColors = new Uint8Array(pixels * 3)
        gpuOwners = new Uint32Array(pixels)
        storage = new Uint8Array(bytes)
      } catch {
        refuse(stage, 'opaque viewport readback allocation failed')
      }
    }
    const prepared = paints.map<Paint & { rgba?: Uint8Array }>((p, index) => {
      const premultiplied = p.rgb.map((value) => decode(value / 255) * p.a)
      if (!p.gpu) return { ...p, rgb: premultiplied }
      const rgba = readThree(p.gpu, storage)
      if (!gpuColors || !gpuOwners) return { ...p, rgb: premultiplied, rgba }
      const gpu = p.gpu
      for (let y = p.y0; y < p.y1; y++) {
        const source = ((y - gpu.top) * gpu.receipt.width - gpu.left) * 4
        for (let x = p.x0; x < p.x1; x++) {
          const pixel = y * width + x
          const from = source + x * 4
          gpuOwners[pixel] = index + 1
          gpuColors[pixel * 3] = rgba[from]!
          gpuColors[pixel * 3 + 1] = rgba[from + 1]!
          gpuColors[pixel * 3 + 2] = rgba[from + 2]!
        }
      }
      return { ...p, rgb: premultiplied }
    })
    for (let y = 0; y < height; y++) {
      row.fill(0)
      alpha?.fill(0)
      if (gpuColors && gpuOwners)
        for (let x = 0; x < width; x++) {
          const pixel = y * width + x
          if (!gpuOwners[pixel]) continue
          row[x * 3] = decodeByte![gpuColors[pixel * 3]!]!
          row[x * 3 + 1] = decodeByte![gpuColors[pixel * 3 + 1]!]!
          row[x * 3 + 2] = decodeByte![gpuColors[pixel * 3 + 2]!]!
        }
      for (let index = 0; index < prepared.length; index++) {
        const p = prepared[index]!
        if (y < p.y0 || y >= p.y1) continue
        if (p.gpu && p.rgba) {
          const offset = ((y - p.gpu.top) * p.gpu.receipt.width - p.gpu.left) * 4
          for (let x = p.x0; x < p.x1; x++) {
            const i = x * 3,
              base = offset + x * 4
            row[i] = decodeByte![p.rgba[base]!]!
            row[i + 1] = decodeByte![p.rgba[base + 1]!]!
            row[i + 2] = decodeByte![p.rgba[base + 2]!]!
          }
          continue
        }
        if (p.gpu) continue
        const coverage = coverageRow(p, y)
        for (let x = p.x0; x < p.x1; x++) {
          if ((gpuOwners?.[y * width + x] ?? 0) > index + 1) continue
          const area = coverage ? coverage[(x - p.x0) * 4 + 3]! / 255 : 1
          const remain = 1 - area * p.a
          if (alpha) alpha[x] = area * p.a + remain * alpha[x]!
          const i = x * 3
          row[i] = area * p.rgb[0]! + remain * row[i]!
          row[i + 1] = area * p.rgb[1]! + remain * row[i + 1]!
          row[i + 2] = area * p.rgb[2]! + remain * row[i + 2]!
        }
      }
      for (let x = 0; x < width; x++) {
        const a = alpha?.[x] ?? 1
        const inv = a > 0 ? 1 / a : 0
        image.data[x * 4] = Math.round(255 * encode(row[x * 3]! * inv))
        image.data[x * 4 + 1] = Math.round(255 * encode(row[x * 3 + 1]! * inv))
        image.data[x * 4 + 2] = Math.round(255 * encode(row[x * 3 + 2]! * inv))
        image.data[x * 4 + 3] = Math.round(255 * a)
      }
      context.putImageData(image, 0, y)
    }
    // Only the computed display surface may reach the transparent screenshot.
    // Without muting the source DOM, semi-transparent glyphs would be painted twice.
    if (overlay)
      for (const { element } of elements) {
        if (!(element instanceof HTMLElement || element instanceof SVGElement))
          refuse(element, 'cannot isolate display-reference paint')
        overlayHidden.set(element, {
          declaration: element.style.getPropertyValue('display'),
          priority: element.style.getPropertyPriority('display')
        })
        element.style.setProperty('display', 'none', 'important')
      }
  }

  const render = (frames?: readonly ThreeOpaqueExposureFrame[], overlay = false) => {
    // HyperFrames hides its composition root while loading; qualification is
    // for the visible capture, without changing the capture host's visibility.
    const previous = root.style.getPropertyValue('visibility')
    const priority = root.style.getPropertyPriority('visibility')
    root.style.setProperty('visibility', 'visible', 'important')
    try {
      compose(frames, overlay)
    } finally {
      if (previous) root.style.setProperty('visibility', previous, priority)
      else root.style.removeProperty('visibility')
    }
  }
  return Object.assign(render, { restoreDisplay })
}

/** Self-contained script; only actual shutter captures enable it. */
export const EXPOSURE_DOM_PAGE_INLINE =
  '(function(width,height,ownsVectorLayer,vectorLayerFill){const ' +
  ColorError.name +
  '=(' +
  ColorError.toString() +
  ');return (' +
  exposureDomComposer.toString() +
  ')(width,height,(' +
  decodeSrgbV1.toString() +
  '),(' +
  encodeSrgbV1.toString() +
  '),ownsVectorLayer,vectorLayerFill);})'
