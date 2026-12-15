/**
 * 声明式作者入口（候选侧出片路径）。
 *
 * 它**不是**公开 SDK 面，也不是新旧并行宿主：计划 规定「两侧旧历史包／候选原子出片路径」由
 * tests/fixtures 维护，规定「新接口先为引擎内部」。本文件只做两件事：
 *   1 把作者的语义声明（矩形面板、圆环弧、折线描边、渐变盒、字形串、水面线簇）翻译成引擎原子调用；
 *   2 把引擎原子渲染成每帧的 SVG 组，供页面与契约测试使用。
 * 几何／布尔、字形度量、时钟重定时、线簇生成全部由引擎成员承担（form.boolean、type.layout、
 * det 的 motionPhase、vector-lanes）；这里没有第二套数学，也没有作者可见的坐标计算。
 *
 * 作者通过 JSON 声明图形，见同目录 README.md。作者不写 contour、不写弧端点、不算渐变端点、
 * 不排字形格位、不列每根水线。
 */
import { formBoolean } from '../../../packages/engine/authoring/src/geometry/boolean.ts'
import { readGlyphOutlines, shapeGlyphRun, type FontAsset } from '../../../packages/engine/authoring/src/typography/glyphs.ts'
import { containPanel } from '../../../packages/engine/authoring/src/geometry/relative-panel.ts'
import { motionPhase } from '../../../packages/engine/det/src/retime.ts'
import {
  annularAtom,
  pathAtom,
  renderVectorAtoms,
  type Point,
  type Rect
} from '../../../packages/engine/compiler/src/adapters/vector-atom.ts'
import { laneAtoms } from '../../../packages/engine/compiler/src/adapters/vector-lanes.ts'

export type Vec2 = readonly [number, number]
export type Box = readonly [number, number, number, number]
export type Stop = Readonly<{ at: number; color: string; opacity?: number }>
export type Gradient =
  | Readonly<{ kind: 'linear'; from: Vec2; to: Vec2; stops: readonly Stop[] }>
  | Readonly<{ kind: 'radial'; center: Vec2; radius: number; stops: readonly Stop[] }>

export type DeclAtom =
  | Readonly<{ kind: 'panel'; at: Vec2; size: Vec2; hole?: { at: Vec2; size: Vec2 }; fill: string }>
  | Readonly<{ kind: 'annulus'; center: Vec2; radius: number; inner?: number; start?: number; sweep: number; fill: string }>
  | Readonly<{
      kind: 'polyline'
      points: readonly Vec2[]
      width: number
      color: string
      dash?: readonly number[]
      cap?: 'butt' | 'round' | 'square'
      join?: 'miter' | 'round' | 'bevel'
    }>
  | Readonly<{ kind: 'gradient-box'; at: Vec2; size: Vec2; gradient: Gradient }>
  | Readonly<{
      kind: 'glyph-run'
      font: string
      text: string
      at: Vec2
      cellSize: number
      direction: 'horizontal' | 'vertical'
      maxAdvance: number
      fill: string
    }>
  | Readonly<{
      kind: 'lane-field'
      /** 可选：与所在组 clip 相同的水面盒；写了就必须一致，避免「声明了盒但实际用组裁剪」的静默错位 */
      bounds?: Box
      density: number
      amplitude: number
      segments: number
      budget: number
      width: number
      core: string
      glow: string
    }>

export interface DeclGroup {
  id: string
  clip?: Box
  atoms: readonly DeclAtom[]
}

export interface Delivery {
  viewport: readonly [number, number, number]
  holdSeconds: number
}

export type FontTable = FontAsset

export interface Declaration {
  version: 'vector-decl-v1'
  fps: number
  design: Vec2
  background: string
  deliveries: Readonly<Record<string, Delivery>>
  groups: readonly DeclGroup[]
}

/** 每种原子允许的字段闭集：未知字段必须具名拒绝，不能「写了但被静默忽略」。 */
const ALLOWED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  panel: ['kind', 'at', 'size', 'hole', 'fill'],
  annulus: ['kind', 'center', 'radius', 'inner', 'start', 'sweep', 'fill'],
  polyline: ['kind', 'points', 'width', 'color', 'dash', 'cap', 'join'],
  'gradient-box': ['kind', 'at', 'size', 'gradient'],
  'glyph-run': ['kind', 'font', 'text', 'at', 'cellSize', 'direction', 'maxAdvance', 'fill'],
  'lane-field': ['kind', 'bounds', 'density', 'amplitude', 'segments', 'budget', 'width', 'core', 'glow']
}

function fail(code: string, where: string, message: string): never {
  throw new Error(code + ': ' + where + ' — ' + message)
}

function nums(value: unknown, count: number, code: string, where: string): number[] {
  if (!Array.isArray(value) || value.length !== count || !value.every((n) => Number.isFinite(n))) {
    fail(code, where, 'expected ' + count + ' finite numbers')
  }
  return value as number[]
}

const corners = (at: Vec2, size: Vec2): Point[] => {
  const [x, y] = at
  const [w, h] = size
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h]
  ]
}

/** 盒相对 [0,1] 的渐变端点 → 设计坐标；作者不写绝对端点，也不为径向渐变算圆心偏移。 */
function gradientOf(gradient: Gradient, box: Box, where: string): Gradient {
  if (!gradient || typeof gradient !== 'object') fail('E_DECL_GRADIENT', where, 'expected a gradient object')
  if (!Array.isArray(gradient.stops) || gradient.stops.length < 2) {
    fail('E_DECL_STOPS', where + '.stops', 'expected at least two stops')
  }
  const [bx, by, bw, bh] = box
  const abs = (p: Vec2, name: string): Vec2 => {
    const [u, v] = nums(p, 2, 'E_DECL_GRADIENT', where + '.' + name) as [number, number]
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) {
      fail('E_DECL_GRADIENT', where + '.' + name, 'expects box-relative [0,1] fractions, not design pixels')
    }
    return [bx + u * bw, by + v * bh]
  }
  if (gradient.kind === 'linear') {
    return { kind: 'linear', from: abs(gradient.from, 'from'), to: abs(gradient.to, 'to'), stops: gradient.stops }
  }
  if (gradient.kind === 'radial') {
    const [u, v] = nums(gradient.center, 2, 'E_DECL_GRADIENT', where + '.center') as [number, number]
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) {
      fail('E_DECL_GRADIENT', where + '.center', 'expects box-relative [0,1] fractions, not design pixels')
    }
    return { kind: 'radial', center: [bx + u * bw, by + v * bh], radius: gradient.radius, stops: gradient.stops }
  }
  fail('E_DECL_GRADIENT', where + '.kind', 'unsupported gradient kind')
}

function atomsOf(decl: Declaration, group: DeclGroup, fonts: readonly FontTable[], phase: number) {
  const [dw, dh] = nums(decl.design, 2, 'E_DECL_DESIGN', '/design') as [number, number]
  const out = [] as ReturnType<typeof pathAtom>[]
  for (const [index, atom] of group.atoms.entries()) {
    const where = '/' + group.id + '/atoms/' + index
    if (!atom || typeof atom !== 'object') fail('E_DECL_ATOM', where, 'expected an atom object')
    const allowed = ALLOWED_FIELDS[String(atom.kind)]
    if (!allowed) fail('E_DECL_KIND', where + '.kind', 'unknown atom kind: ' + String(atom.kind))
    for (const key of Object.keys(atom)) {
      if (!allowed.includes(key)) fail('E_DECL_FIELD', where + '.' + key, 'field is not part of ' + String(atom.kind))
    }
    switch (atom.kind) {
      case 'panel': {
        const at = nums(atom.at, 2, 'E_DECL_BOX', where + '.at') as unknown as Vec2
        const size = nums(atom.size, 2, 'E_DECL_BOX', where + '.size') as unknown as Vec2
        if (!(size[0] > 0 && size[1] > 0)) fail('E_DECL_BOX', where + '.size', 'expected positive size')
        const outer = corners(at, size).map(([x, y]) => ({ x, y }))
        const polygons = atom.hole
          ? formBoolean({
              op: 'subtract',
              a: outer,
              b: corners(
                nums(atom.hole.at, 2, 'E_DECL_BOX', where + '.hole.at') as unknown as Vec2,
                nums(atom.hole.size, 2, 'E_DECL_BOX', where + '.hole.size') as unknown as Vec2
              ).map(([x, y]) => ({ x, y }))
            }).polygons
          : [outer]
        out.push(
          pathAtom({
            contours: polygons.map((p) => p.map(({ x, y }): Point => [x, y])),
            closed: true,
            fill: atom.fill
          })
        )
        break
      }
      case 'annulus': {
        out.push(
          annularAtom({
            center: nums(atom.center, 2, 'E_DECL_ARC', where + '.center') as unknown as Vec2,
            radius: atom.radius,
            ...(atom.inner === undefined ? {} : { inner: atom.inner }),
            ...(atom.start === undefined ? {} : { start: atom.start }),
            sweep: atom.sweep,
            fill: atom.fill
          })
        )
        break
      }
      case 'polyline': {
        if (!Array.isArray(atom.points) || atom.points.length < 2) {
          fail('E_DECL_POLYLINE', where + '.points', 'expected at least two points')
        }
        const points = atom.points.map((p, i) => nums(p, 2, 'E_DECL_POLYLINE', where + '.points/' + i) as unknown as Point)
        out.push(
          pathAtom({
            contours: [points],
            closed: false,
            stroke: {
              color: atom.color,
              width: atom.width,
              ...(atom.dash === undefined ? {} : { dash: atom.dash }),
              ...(atom.cap === undefined ? {} : { cap: atom.cap }),
              ...(atom.join === undefined ? {} : { join: atom.join })
            }
          })
        )
        break
      }
      case 'gradient-box': {
        const at = nums(atom.at, 2, 'E_DECL_BOX', where + '.at') as unknown as Vec2
        const size = nums(atom.size, 2, 'E_DECL_BOX', where + '.size') as unknown as Vec2
        if (!(size[0] > 0 && size[1] > 0)) fail('E_DECL_BOX', where + '.size', 'expected positive size')
        const box: Box = [at[0], at[1], size[0], size[1]]
        const fill = gradientOf(atom.gradient, box, where + '.gradient')
        out.push(pathAtom({ contours: [corners(at, size)], closed: true, fill }))
        break
      }
      case 'glyph-run': {
        const matched = fonts.filter((font) => font.id === atom.font)
        if (matched.length !== 1) fail('E_DECL_FONT', where + '.font', 'expected exactly one fixture font: ' + atom.font)
        const font = matched[0]!
        const [x, y] = nums(atom.at, 2, 'E_DECL_GLYPH', where + '.at') as unknown as Vec2
        const run = shapeGlyphRun({
          font, text: atom.text, fontSize: atom.cellSize * 10,
          direction: atom.direction, maxAdvance: atom.maxAdvance
        })
        if (run.overflow || run.lines.length !== 1) fail('E_DOMAIN_2D_GLYPH_OVERFLOW', where, 'does not fit its single run')
        const contours = readGlyphOutlines(font, run, 0.01).flatMap((glyph) =>
          glyph.contours.map((ring) => ring.points.map(([px, py]): Point => [x + px, y + py])))
        if (contours.length) out.push(pathAtom({ contours, closed:true, fill:atom.fill }))
        break
      }
      case 'lane-field': {
        if (!group.clip) fail('E_DECL_LANES', where, 'lane-field needs the group clip as its bounds')
        if (atom.bounds !== undefined) {
          const declared = nums(atom.bounds, 4, 'E_DECL_LANES', where + '.bounds')
          const same = declared.every((n, i) => n === group.clip?.[i])
          if (!same) fail('E_DECL_LANES', where + '.bounds', 'must equal the group clip (one box, one source)')
        }
        const lanes = laneAtoms({
          bounds: group.clip,
          density: atom.density,
          amplitude: atom.amplitude,
          phase,
          segments: atom.segments,
          budget: atom.budget,
          core: atom.core,
          glow: atom.glow,
          width: atom.width
        })
        out.push(...lanes.atoms)
        break
      }
      default:
        fail('E_DECL_KIND', where + '.kind', 'unknown atom kind: ' + String((atom as { kind?: unknown }).kind))
    }
  }
  return { atoms: out, design: [dw, dh] as const }
}

export interface ResolvedFrame {
  /** 每组的 SVG；顺序与 declaration.groups 一致 */
  groups: Array<{ id: string; svg: string }>
  /** 与候选实现同形的页面片段（背景 + contain 缩放 + 叠放组） */
  html: string
  phase: number
  scale: number
  bounds: Box
}

/**
 * 解析一帧：声明 + 交付规格（横版/竖版）+ 帧号 → 页面片段。
 * 与实现者夹具 scene.ts 的可见行为相同，但不含任何作者坐标计算。
 */
export function renderDeclarationFrame(
  decl: Declaration,
  deliveryName: string,
  frame: number,
  fonts: readonly FontTable[],
  basis: 'design' | 'composition' = 'composition'
): ResolvedFrame {
  if (!decl || decl.version !== 'vector-decl-v1') fail('E_DECL_VERSION', '/version', 'expected vector-decl-v1')
  if (!Number.isFinite(decl.fps) || decl.fps <= 0) fail('E_DECL_FPS', '/fps', 'expected positive fps')
  const delivery = decl.deliveries?.[deliveryName]
  if (!delivery) fail('E_DECL_DELIVERY', '/deliveries/' + deliveryName, 'unknown delivery')
  const [width, height, frames] = nums(delivery.viewport, 3, 'E_DECL_DELIVERY', '/deliveries/' + deliveryName + '/viewport') as [number, number, number]
  if (!(width > 0 && height > 0 && Number.isSafeInteger(frames) && frames > 0)) {
    fail('E_DECL_DELIVERY', '/deliveries/' + deliveryName + '/viewport', 'expected positive width/height and integer frames')
  }
  const phase = motionPhase({ fps: decl.fps, frames, holdSeconds: delivery.holdSeconds }, frame)
  const [dw, dh] = nums(decl.design, 2, 'E_DECL_DESIGN', '/design') as [number, number]
  const fit = containPanel([width, height], [dw, dh], 0)
  const groups = decl.groups.map((group, g) => {
    const resolved = atomsOf(decl, group, fonts, phase)
    const clip = group.clip ? (nums(group.clip, 4, 'E_DECL_CLIP', '/' + group.id + '/clip') as unknown as Rect) : undefined
    // 两种采样基准：
    //  · design（基准 A）：按设计尺寸出 SVG，再用 CSS scale 放大——位图重采样，边缘由缩放滤波决定；
    //  · composition（基准 B）：SVG 的**设备尺寸**取 containPanel 的精确小数摆放（1.125 下高度 202.5），
    //    viewBox 仍是设计尺寸 → 浏览器在合成分辨率上直接光栅化矢量，且设计盒外内容照旧被裁掉。
    //    这与历史侧「直接在合成尺寸画布上 translate+scale+clip」同基准（比较日志里 4/4 pass）。
    const gfit = containPanel([width, height], [resolved.design[0], resolved.design[1]], 0)
    const svg =
      basis === 'composition'
        ? renderVectorAtoms(resolved.design[0], resolved.design[1], resolved.atoms, clip, {
            width: gfit.bounds[2],
            height: gfit.bounds[3]
          })
        : renderVectorAtoms(resolved.design[0], resolved.design[1], resolved.atoms, clip)
    return {
      id: group.id,
      svg: g === 0 ? svg : svg.replaceAll('vp-clip', 'decl-clip-' + group.id).replaceAll('vp-g', 'decl-g-' + group.id + '-')
    }
  })
  const [x, y] = fit.bounds
  if (basis === 'composition') {
    // 合成基准：不靠 CSS 放大，每个组的 SVG 都在自己的小数摆放矩形上原生光栅化，
    // 组间只差绝对定位；留白即背景（与历史侧画布的 translate 同源）。
    const body = groups
      .map((g) =>
        '<div style="position:absolute;left:' +
        fit.bounds[0] +
        'px;top:' +
        fit.bounds[1] +
        'px">' +
        g.svg +
        '</div>'
      )
      .join('')
    return {
      groups,
      html: '<div style="position:absolute;inset:0;background:' + decl.background + '">' + body + '</div>',
      phase,
      scale: fit.scale,
      bounds: fit.bounds
    }
  }
  const head =
    '<div style="position:absolute;inset:0;background:' +
    decl.background +
    '"><div style="position:absolute;left:' +
    x +
    'px;top:' +
    y +
    'px;transform-origin:0 0;transform:scale(' +
    fit.scale +
    ')">' +
    (groups[0]?.svg ?? '')
  const tail = groups
    .slice(1)
    .map((g) => '<div style="position:absolute;top:0;left:0">' + g.svg + '</div>')
    .join('')
  return {
    groups,
    html: head + tail + '</div></div>',
    phase,
    scale: fit.scale,
    bounds: [x, y, dw * fit.scale, dh * fit.scale]
  }
}
