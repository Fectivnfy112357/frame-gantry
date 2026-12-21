import { containPanel } from '@framegantry/authoring/internal'
import { buildVectorLayer, type VectorLayerSpec, type ResolveToken } from './vector-layer.ts'
import { prepareVectorEffects, type ReadableOutput } from './layer-effects.ts'
import { renderVectorAtoms } from './vector-atom.ts'
import { nativeVectorPainter, timedVector } from './vector-surface.ts'

let serial = 0
const vectorHosts = new WeakSet<Element>()
const vectorFills = new WeakMap<Element, string>()

/** Private page-side ownership proof; attributes or classes cannot grant it. */
export function isVectorLayerHost(element: Element): boolean {
  return vectorHosts.has(element)
}

export function vectorLayerFill(element: Element): string | undefined {
  return vectorFills.get(element)
}

/** DOM 直接按设备尺寸挂 SVG。设计空间的父变换在本层抵消，不影响相邻 HTML。 */
export function mountVector(
  root: HTMLElement,
  spec: VectorLayerSpec,
  resolve: ResolveToken,
  fps: number,
  frames: number,
  width: number,
  height: number,
  owner: string
) {
  const {
    bounds: [left, top, w, h],
    scale
  } = containPanel([width, height], [spec.width, spec.height], 0)
  const clock = { fps, frames, holdSeconds: spec.holdSeconds ?? 0 }
  const prefix = 'fg-v' + ++serial + '-'
  const pixelRatio = window.devicePixelRatio
  const output: ReadableOutput = {
    id: owner + '/' + prefix,
    kind: 'vector',
    size: {
      width: Math.ceil((left + w) * pixelRatio) - Math.floor(left * pixelRatio),
      height: Math.ceil((top + h) * pixelRatio) - Math.floor(top * pixelRatio),
      pixelRatio
    },
    localToOutput: [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, 1, 0, left, top, 0, 1],
    colorSpace: 'srgb',
    alpha: 'straight',
    bounds: { x: 0, y: 0, width: spec.width, height: spec.height },
    owner
  }
  const dynamic = timedVector(spec)
  const holder = document.createElement('div')
  holder.style.position = 'absolute'
  holder.style.left = '0'
  holder.style.top = '0'
  holder.style.transformOrigin = '0 0'
  if (root.style.transform) {
    const origin = getComputedStyle(root).transformOrigin.split(' ').map(parseFloat)
    const [x = 0, y = 0] = origin
    const sx = parseFloat(root.style.width) / width
    const sy = parseFloat(root.style.height) / height
    holder.style.transform =
      'translate(' + x + 'px,' + y + 'px) scale(' + sx + ',' + sy + ') translate(' + -x + 'px,' + -y + 'px)'
  }
  if (spec.effects !== undefined) {
    const snapshot = structuredClone(spec)
    const sample = (frame: number) => buildVectorLayer(snapshot, resolve, { clock, frame })
    const layer = sample(0)
    const native = nativeVectorPainter(layer, owner)
    if (native) {
      const canvas = native.canvas
      canvas.style.cssText =
        'position:absolute;left:' + left + 'px;top:' + top + 'px;width:' + w + 'px;height:' + h + 'px'
      holder.appendChild(canvas)
      try {
        native.draw(layer)
        root.appendChild(holder)
        vectorHosts.add(holder)
      } catch (error) {
        native.dispose()
        throw error
      }
      return Object.assign(
        (frame: number) => {
          if (dynamic) native.draw(sample(frame))
        },
        {
          dispose() {
            native.dispose()
            holder.remove()
          }
        }
      )
    }
  }
  function draw(frame: number) {
    const layer = buildVectorLayer(spec, resolve, { clock, frame })
    // Keep native SVG painting. No DOM capture or materialized texture is needed.
    const clip = prepareVectorEffects(output, layer.clip, Boolean(layer.mask))
    const source = renderVectorAtoms(
      spec.width,
      spec.height,
      clip === null ? [] : layer.atoms,
      clip ?? undefined,
      { width: w, height: h },
      clip === null ? undefined : layer.mask,
      prefix
    )
    const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
    if (svg.localName !== 'svg') throw new Error('E_VECTOR_SVG: invalid engine SVG')
    svg.setAttribute('style', 'position:absolute;left:' + left + 'px;top:' + top + 'px')
    for (const node of Array.from(svg.children)) {
      const fill = node.getAttribute('fill')
      if (node.localName === 'path' && fill && /^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(fill)) vectorFills.set(node, fill)
    }
    holder.replaceChildren(svg)
  }
  draw(0)
  vectorHosts.add(holder)
  root.appendChild(holder)
  return dynamic ? draw : null
}
