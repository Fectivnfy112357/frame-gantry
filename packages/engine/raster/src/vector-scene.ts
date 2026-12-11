import { RasterError } from './image.ts'
import { vectorPathBounds, type VectorBounds } from './vector-path.ts'
import { vectorColorWithOpacity, vectorPaint, type VectorPaint } from './vector-paint.ts'

interface VectorShape {
  path: Path2D
  bounds: VectorBounds
}

type PaintCommand =
  | {
      kind: 'shape'
      shape: VectorShape
      opacity: number
      fill: VectorPaint | null
      stroke: string | null
      width: number
      cap: CanvasLineCap
      join: CanvasLineJoin
    }
  | { kind: 'clip'; shape: VectorShape; children: PaintCommand[] }

const ATTRIBUTES: Record<string, readonly string[]> = {
  svg: ['xmlns', 'width', 'height', 'viewBox'],
  defs: [],
  linearGradient: ['gradientUnits', 'x1', 'y1', 'x2', 'y2'],
  radialGradient: ['gradientUnits', 'cx', 'cy', 'r'],
  stop: ['offset', 'stop-color', 'stop-opacity'],
  clipPath: [],
  g: ['clip-path', 'fill'],
  path: ['d', 'fill', 'stroke', 'opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'],
  ellipse: ['cx', 'cy', 'rx', 'ry', 'fill', 'stroke', 'opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'],
  use: ['href', 'fill', 'stroke', 'opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']
}
const VECTOR_NS = 'http://www.w3.org/2000/svg'

function fail(message: string): never {
  throw new RasterError('E_RASTER_VECTOR', message)
}

function numberAttribute(node: Element, name: string, fallback: number): number {
  const raw = node.getAttribute(name)
  if (raw === null) return fallback
  const value = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw)
  if (!Number.isFinite(value)) fail('invalid ' + name)
  return value
}

function fragmentReference(value: string | null): string {
  if (!value || !/^#[A-Za-z][\w.-]*$/.test(value)) fail('expected a local fragment')
  return value.slice(1)
}

function solid(value: string): string {
  if (!/^#[\da-f]{6}$/i.test(value)) fail('unsupported color ' + value)
  return value
}

function compileVector(source: string) {
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  if (svg.namespaceURI !== VECTOR_NS || svg.localName !== 'svg') fail('expected a vector document')
  const width = numberAttribute(svg, 'width', 0)
  const height = numberAttribute(svg, 'height', 0)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16_777_216)
    fail('invalid canvas dimensions')
  if (svg.getAttribute('viewBox')?.trim().split(/\s+/).map(Number).join(' ') !== [0, 0, width, height].join(' '))
    fail('only a matching origin-zero viewBox is supported')

  const resources = new Map<string, Element>()
  for (const node of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    const allowed = ATTRIBUTES[node.localName]
    if (!Array.isArray(allowed) || node.namespaceURI !== VECTOR_NS) fail('unsupported element ' + node.localName)
    for (const attr of Array.from(node.attributes)) {
      if (attr.name !== 'id' && attr.name !== 'data-part' && !allowed.includes(attr.name))
        fail('unsupported attribute ' + node.localName + '.' + attr.name)
    }
    const id = node.getAttribute('id')
    if (id) {
      if (resources.has(id)) fail('duplicate resource ' + id)
      resources.set(id, node)
    }
  }

  function resource(id: string): Element {
    const node = resources.get(id)
    if (!node) fail('unknown resource ' + id)
    return node
  }

  function geometry(element: Element): VectorShape {
    const node = element.localName === 'use' ? resource(fragmentReference(element.getAttribute('href'))) : element
    if (node.localName === 'path') {
      const data = node.getAttribute('d') ?? ''
      const bounds = vectorPathBounds(data)
      return { path: new Path2D(data), bounds }
    }
    if (node.localName !== 'ellipse') fail('reference must point to path or ellipse')
    const x = numberAttribute(node, 'cx', 0)
    const y = numberAttribute(node, 'cy', 0)
    const rx = numberAttribute(node, 'rx', 0)
    const ry = numberAttribute(node, 'ry', 0)
    if (!(rx > 0 && ry > 0)) fail('ellipse radii must be positive')
    const path = new Path2D()
    path.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
    return { path, bounds: { x: x - rx, y: y - ry, width: rx * 2, height: ry * 2 } }
  }

  const gradients = new Map<string, VectorPaint>()
  function paint(value: string | null): VectorPaint | null {
    if (value === 'none') return null
    if (!value?.startsWith('url(')) return { color: solid(value ?? '#000000') }
    const id = fragmentReference(value.slice(4, -1))
    const cached = gradients.get(id)
    if (cached) return cached
    const definition = resource(id)
    const kind = definition.localName
    if (kind !== 'linearGradient' && kind !== 'radialGradient') fail('expected a gradient')
    const units = definition.getAttribute('gradientUnits')
    if (units && units !== 'objectBoundingBox') fail('unsupported gradient coordinates')
    const dimensions =
      kind === 'linearGradient'
        ? ['x1', 'y1', 'x2', 'y2'].map((name, i) => numberAttribute(definition, name, i === 2 ? 1 : 0))
        : ['cx', 'cy', 'r'].map((name) => numberAttribute(definition, name, 0.5))
    if (kind === 'radialGradient' && dimensions[2]! <= 0) fail('invalid radial radius')
    const stops: Array<readonly [number, string]> = []
    for (const stop of Array.from(definition.children)) {
      if (stop.localName !== 'stop') fail('unexpected gradient child')
      const offset = numberAttribute(stop, 'offset', 0)
      const opacity = numberAttribute(stop, 'stop-opacity', 1)
      if (offset < 0 || offset > 1 || opacity < 0 || opacity > 1 || offset < (stops.at(-1)?.[0] ?? 0))
        fail('invalid gradient stop')
      stops.push([offset, vectorColorWithOpacity(solid(stop.getAttribute('stop-color') ?? '#000000'), opacity)])
    }
    if (stops.length === 0) fail('gradient needs a stop')
    const result: VectorPaint = { kind: kind === 'linearGradient' ? 'linear' : 'radial', dimensions, stops }
    gradients.set(id, result)
    return result
  }

  function compile(parent: Element, inheritedFill = '#000000'): PaintCommand[] {
    const commands: PaintCommand[] = []
    for (const node of Array.from(parent.children)) {
      if (node.localName === 'defs') continue
      if (node.localName === 'g') {
        const definition = resource(fragmentReference(node.getAttribute('clip-path')?.slice(4, -1) ?? null))
        if (definition.localName !== 'clipPath' || definition.children.length !== 1)
          fail('expected a single-shape clip')
        commands.push({
          kind: 'clip',
          shape: geometry(definition.children[0]!),
          children: compile(node, node.getAttribute('fill') ?? inheritedFill)
        })
        continue
      }
      const opacity = numberAttribute(node, 'opacity', 1)
      const width = numberAttribute(node, 'stroke-width', 1)
      const cap = node.getAttribute('stroke-linecap') ?? 'butt'
      const join = node.getAttribute('stroke-linejoin') ?? 'miter'
      if (cap !== 'butt' && cap !== 'round' && cap !== 'square') fail('unsupported line cap')
      if (join !== 'miter' && join !== 'round' && join !== 'bevel') fail('unsupported line join')
      if (opacity < 0 || opacity > 1 || width <= 0) fail('invalid shape paint value')
      const color = node.getAttribute('stroke')
      const stroke = !color || color === 'none' ? null : solid(color)
      commands.push({
        kind: 'shape',
        shape: geometry(node),
        fill: paint(node.getAttribute('fill') ?? inheritedFill),
        opacity,
        stroke,
        width,
        cap,
        join
      })
    }
    return commands
  }

  return { width, height, commands: compile(svg) }
}

function draw(ctx: CanvasRenderingContext2D, commands: PaintCommand[]): void {
  for (const command of commands) {
    ctx.save()
    if (command.kind === 'clip') {
      ctx.clip(command.shape.path)
      draw(ctx, command.children)
    } else {
      ctx.globalAlpha = command.opacity
      if (command.fill) vectorPaint(ctx, command.shape.path, command.shape.bounds, command.fill)
      if (command.stroke) {
        ctx.strokeStyle = command.stroke
        ctx.lineWidth = command.width
        ctx.lineCap = command.cap
        ctx.lineJoin = command.join
        ctx.miterLimit = 4
        ctx.stroke(command.shape.path)
      }
    }
    ctx.restore()
  }
}

/** 把已支持的造型数据求解为独立透明画布，客户端无须插入 SVG 节点。 */
export function renderVectorArtwork(source: string): HTMLCanvasElement {
  const { width, height, commands } = compileVector(source)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) fail('Canvas 2D unavailable')
  draw(ctx, commands)
  return canvas
}
