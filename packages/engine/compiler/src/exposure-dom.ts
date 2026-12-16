import { ColorError, decodeSrgbV1, encodeSrgbV1 } from './color/v1.ts'

/**
 * The screenshot backend cannot recover individual colors from a flattened
 * translucent pixel. On a materialized exposure sample, qualify a small paint
 * subset before letting Chromium capture it. Only source-over solid, aligned
 * DOM rectangles have sufficient paint information here; other renderers and
 * effects stay available to the normal non-exposure page.
 */
function exposureDomComposer(
  width: number,
  height: number,
  decode: (encoded: number) => number,
  encode: (linear: number) => number
) {
  type Rect = { x0: number; y0: number; x1: number; y1: number }
  type Paint = Rect & { rgb: number[]; a: number }
  let canvas: HTMLCanvasElement | null = null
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
  function color(element: Element, style: CSSStyleDeclaration) {
    const match = /^rgba?\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)(?:, (\d+(?:\.\d+)?))?\)$/.exec(
      style.backgroundColor
    )
    if (!match) refuse(element, 'unsupported background color space')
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
  function addPaint(paints: Paint[], element: Element, css: CSSStyleDeclaration, opacity = 1, clip?: Rect) {
    const { rgb, a } = color(element, css)
    if (a === 0 || opacity === 0 || css.visibility === 'hidden') return
    const rect = bounds(element)
    const x0 = Math.max(rect.x0, clip?.x0 ?? 0),
      y0 = Math.max(rect.y0, clip?.y0 ?? 0),
      x1 = Math.min(rect.x1, clip?.x1 ?? width),
      y1 = Math.min(rect.y1, clip?.y1 ?? height)
    if (x0 < x1 && y0 < y1) paints.push({ x0, y0, x1, y1, rgb, a: a * opacity })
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
  const isInstance = (element: Element) => element.tagName === 'DIV' && /^__inst_\d+$/.test(element.id)
  function paintLayer(paints: Paint[], element: Element, css: CSSStyleDeclaration, clip?: Rect) {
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
      // No arbitrary CSS/DOM, antialiased paths, glyphs, or partially covered
      // GPU canvases may reach the opaque browser-composition shortcut.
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
  function compose() {
    if (devicePixelRatio !== 1) refuse(stage, 'viewport pixel scale does not match the paint grid')
    const box = stage.getBoundingClientRect()
    if (box.left !== 0 || box.top !== 0 || box.width !== width || box.height !== height)
      refuse(stage, 'viewport does not match the paint grid')
    for (const element of [document.documentElement, document.body, root, stage]) {
      const css = getComputedStyle(element)
      wrapper(element, css)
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
    if (color(stage, stageStyle).a !== 1) refuse(stage, 'stage background has no opaque support')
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
        paintLayer(paints, element, style)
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
      paintLayer(paints, instance, instanceStyle, clip)
    }
    if (!paints.some((paint) => paint.a < 1)) {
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
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) refuse(stage, 'opaque output canvas is unavailable')
    const row = new Float64Array(width * 3)
    const image = context.createImageData(width, 1)
    const prepared = paints.map((p) => ({ ...p, rgb: p.rgb.map((value) => decode(value / 255) * p.a) }))
    for (let y = 0; y < height; y++) {
      row.fill(0)
      for (const p of prepared) {
        if (y < p.y0 || y >= p.y1) continue
        const remain = 1 - p.a
        for (let x = p.x0; x < p.x1; x++) {
          const i = x * 3
          row[i] = p.rgb[0]! + remain * row[i]!
          row[i + 1] = p.rgb[1]! + remain * row[i + 1]!
          row[i + 2] = p.rgb[2]! + remain * row[i + 2]!
        }
      }
      for (let x = 0; x < width; x++) {
        image.data[x * 4] = Math.round(255 * encode(row[x * 3]!))
        image.data[x * 4 + 1] = Math.round(255 * encode(row[x * 3 + 1]!))
        image.data[x * 4 + 2] = Math.round(255 * encode(row[x * 3 + 2]!))
        image.data[x * 4 + 3] = 255
      }
      context.putImageData(image, 0, y)
    }
  }

  return () => {
    // HyperFrames hides its composition root while loading; qualification is
    // for the visible capture, without changing the capture host's visibility.
    const previous = root.style.getPropertyValue('visibility')
    const priority = root.style.getPropertyPriority('visibility')
    root.style.setProperty('visibility', 'visible', 'important')
    try {
      compose()
    } finally {
      if (previous) root.style.setProperty('visibility', previous, priority)
      else root.style.removeProperty('visibility')
    }
  }
}

/** Self-contained script; only actual shutter captures enable it. */
export const EXPOSURE_DOM_PAGE_INLINE =
  '(function(width,height){const ' +
  ColorError.name +
  '=(' +
  ColorError.toString() +
  ');return (' +
  exposureDomComposer.toString() +
  ')(width,height,(' +
  decodeSrgbV1.toString() +
  '),(' +
  encodeSrgbV1.toString() +
  '));})'
