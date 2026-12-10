/**
 * checkDoc 的引擎侧：编译前闭包预检（不起浏览器、不渲一帧）。
 *
 * 这是设计文档 §5.3 说的关键入口——把「轮廓闭合 / 层序全序 / 档位闭包 / 参数越界 / 网格余数」
 * 从渲染后挪到编译前。今天这些都要等一帧渲完才发现，代价是一次出片的钱。
 */
import type { FigureDoc, ShapeDoc, CameraPlan, ShapePartDoc } from '../../schema/src/authoring-docs.ts'
import { checkClosed, pathToPolygon } from './geometry/path.ts'
import { measure } from './geometry/measure.ts'
import { FormError } from './geometry/bezier.ts'
import { rigFromProportions } from './figure/rig.ts'
import { celRamp } from './shading/ramp.ts'

export interface DocError {
  code: string
  /** instancePath 形态的指针，与 defineProject 的错误风格一致 */
  pointer: string
  detail: string
}

export interface ClosureReport {
  totalPaths: number
  closedPaths: number
  /** ramp 名 → 声明档数 */
  levels: Record<string, number>
  /** 网格对齐余数（raster-chain 才有） */
  gridRemainder?: { cell: number; x: number; y: number; w: number; h: number }
}

export interface CheckResult {
  ok: boolean
  errors: DocError[]
  closures: ClosureReport
}

function checkPart(part: ShapePartDoc, index: number, joints: readonly string[] | null): DocError[] {
  const errors: DocError[] = []
  const ptr = 'parts[' + index + ']'
  if (typeof part.id !== 'string' || part.id.length === 0) {
    errors.push({ code: 'E_SHAPE_PART_ID', pointer: ptr + '.id', detail: 'part id must be a non-empty string' })
  }
  if (!Number.isInteger(part.order)) {
    errors.push({ code: 'E_SHAPE_ORDER', pointer: ptr + '.order', detail: 'order must be an integer' })
  }
  if (!('path' in part.geometry)) {
    errors.push({ code: 'E_SHAPE_GEOMETRY', pointer: ptr + '.geometry', detail: 'only {path} geometry is implemented in this build' })
  } else {
    try {
      const closed = checkClosed(part.geometry.path)
      if (!closed.closed) {
        errors.push({ code: 'E_SHAPE_CLOSED', pointer: ptr + '.geometry.path', detail: closed.detail })
      } else {
        const m = measure(pathToPolygon(part.geometry.path))
        if (m.area <= 0) {
          errors.push({ code: 'E_SHAPE_AREA', pointer: ptr + '.geometry.path', detail: 'polygon area must be > 0' })
        }
      }
    } catch (err) {
      errors.push({ code: 'E_SHAPE_PATH', pointer: ptr + '.geometry.path', detail: err instanceof FormError ? err.message : String(err) })
    }
  }
  if (part.bind && joints && !joints.includes(part.bind.joint)) {
    errors.push({
      code: 'E_FIGURE_UNBOUND',
      pointer: ptr + '.bind.joint',
      detail: 'joint "' + part.bind.joint + '" is not declared by the rig'
    })
  }
  if (typeof part.fill?.ramp !== 'string' || part.fill.ramp.length === 0) {
    errors.push({ code: 'E_CEL_RAMP', pointer: ptr + '.fill.ramp', detail: 'fill.ramp must name a semantic ramp' })
  } else if (part.fill.level !== undefined && part.fill.level !== 'auto') {
    // 档位的上界属于 palette（ramp 长度），不属于文档本身；这里只查「是不是合法档号」，
    // 真正的越界由 checkLevelsAgainstPalette(doc, palette) 判。
    // level 是「音调坐标」：音调直通路径里可以是小数（0..maxLevel 连续），
    // 调色板路径里会被 rampColor 取整。上界由 checkLevelsAgainstPalette 判。
    if (!Number.isFinite(part.fill.level) || part.fill.level < 0) {
      errors.push({
        code: 'E_CEL_LEVEL',
        pointer: ptr + '.fill.level',
        detail: 'level must be a finite number >= 0, got ' + String(part.fill.level)
      })
    }
  }
  if (part.fill.gradient) {
    const g = part.fill.gradient
    const okNums = [g.from, g.to, g.normal[0], g.normal[1]].every((n) => Number.isFinite(n))
    if (!okNums) {
      errors.push({ code: 'E_CEL_GRADIENT', pointer: ptr + '.fill.gradient', detail: 'gradient needs finite normal/from/to' })
    } else if (Math.hypot(g.normal[0], g.normal[1]) < 1e-6) {
      errors.push({ code: 'E_CEL_GRADIENT', pointer: ptr + '.fill.gradient.normal', detail: 'gradient normal must not be zero' })
    } else if (g.from < 0 || g.to < 0) {
      errors.push({ code: 'E_CEL_GRADIENT', pointer: ptr + '.fill.gradient', detail: 'gradient from/to must be >= 0' })
    }
  }
  if (part.stroke && !(part.stroke.width > 0)) {
    errors.push({ code: 'E_CEL_OUTLINE', pointer: ptr + '.stroke.width', detail: 'stroke width must be > 0' })
  }
  if (part.shade) {
    part.shade.forEach((r, i) => {
      try {
        const closed = checkClosed(r.path)
        if (!closed.closed) {
          errors.push({ code: 'E_SHAPE_CLOSED', pointer: ptr + '.shade[' + i + '].path', detail: closed.detail })
        }
      } catch (err) {
        errors.push({ code: 'E_SHAPE_PATH', pointer: ptr + '.shade[' + i + '].path', detail: String(err) })
      }
    })
  }
  return errors
}

export function checkShapeDoc(doc: ShapeDoc): CheckResult {
  const errors: DocError[] = []
  if (doc.kind !== 'shape') errors.push({ code: 'E_DOC_KIND', pointer: 'kind', detail: 'expected kind "shape"' })
  if (doc.units !== 'design') errors.push({ code: 'E_DOC_UNITS', pointer: 'units', detail: 'units must be "design"' })
  if (doc.schemaVersion !== 1) errors.push({ code: 'E_DOC_VERSION', pointer: 'schemaVersion', detail: 'schemaVersion must be 1' })
  const closures = emptyClosures()
  doc.parts.forEach((p, i) => {
    errors.push(...checkPart(p, i, null))
    closures.totalPaths++
    if (isClosed(p)) closures.closedPaths++
    closures.levels[p.fill.ramp] = 3
  })
  errors.push(...checkOrder(doc.parts))
  return { ok: errors.length === 0, errors, closures }
}

export function checkFigureDoc(doc: FigureDoc): CheckResult {
  const errors: DocError[] = []
  if (doc.kind !== 'figure') errors.push({ code: 'E_DOC_KIND', pointer: 'kind', detail: 'expected kind "figure"' })
  if (doc.units !== 'design') errors.push({ code: 'E_DOC_UNITS', pointer: 'units', detail: 'units must be "design"' })
  if (doc.schemaVersion !== 1) errors.push({ code: 'E_DOC_VERSION', pointer: 'schemaVersion', detail: 'schemaVersion must be 1' })
  const closures = emptyClosures()
  let joints: string[] | null = null
  try {
    const rig = rigFromProportions({
      ...doc.rig.proportions,
      feet: { x: doc.rig.feet[0], y: doc.rig.feet[1] },
      totalHeight: doc.rig.totalHeight
    })
    joints = Object.keys(rig.joints)
  } catch (err) {
    errors.push({ code: 'E_FIGURE_PROPORTION', pointer: 'rig', detail: err instanceof FormError ? err.message : String(err) })
  }
  doc.parts.forEach((p, i) => {
    errors.push(...checkPart(p, i, joints))
    closures.totalPaths++
    if (isClosed(p)) closures.closedPaths++
    closures.levels[p.fill.ramp] = 3
  })
  errors.push(...checkOrder(doc.parts))
  if (doc.poses) {
    for (const [name, angles] of Object.entries(doc.poses)) {
      for (const [joint, deg] of Object.entries(angles)) {
        if (joints && !joints.includes(joint)) {
          errors.push({ code: 'E_FIGURE_UNBOUND', pointer: 'poses.' + name + '.' + joint, detail: 'unknown joint "' + joint + '"' })
        }
        if (!Number.isFinite(deg) || Math.abs(deg) > 360) {
          errors.push({ code: 'E_FIGURE_ANGLE', pointer: 'poses.' + name + '.' + joint, detail: 'angle must be within ±360°' })
        }
      }
    }
  }
  return { ok: errors.length === 0, errors, closures }
}

export function checkCameraPlan(doc: CameraPlan): CheckResult {
  const errors: DocError[] = []
  if (doc.kind !== 'camera-plan') errors.push({ code: 'E_DOC_KIND', pointer: 'kind', detail: 'expected kind "camera-plan"' })
  if (!(doc.damping >= 0 && doc.damping <= 1)) {
    errors.push({ code: 'E_CAMERA_DAMPING', pointer: 'damping', detail: 'damping must be within [0,1]' })
  }
  if (!(doc.fov[0] > 0 && doc.fov[0] < 180 && doc.fov[1] > 0 && doc.fov[1] < 180)) {
    errors.push({ code: 'E_CAMERA_FOV', pointer: 'fov', detail: 'fov must be within (0,180)' })
  }
  return { ok: errors.length === 0, errors, closures: emptyClosures() }
}

/**
 * 档位闭包（对 palette）：每个部件的 fill.level 与 gradient from/to 必须落在该 ramp 的长度内。
 * 这条判据需要 palette，所以不放进 checkShapeDoc（那份只看文档自身）。
 */
export function checkLevelsAgainstPalette(
  doc: ShapeDoc | FigureDoc,
  ramps: Record<string, readonly string[]>
): CheckResult {
  const errors: DocError[] = []
  doc.parts.forEach((p, i) => {
    const ramp = ramps[p.fill.ramp]
    const ptr = 'parts[' + i + '].fill'
    if (!ramp) {
      errors.push({ code: 'E_PALETTE_ROLE', pointer: ptr + '.ramp', detail: 'palette has no ramp "' + p.fill.ramp + '"' })
      return
    }
    const max = ramp.length - 1
    if (p.fill.level !== undefined && p.fill.level !== 'auto' && p.fill.level > max) {
      errors.push({ code: 'E_CEL_LEVEL', pointer: ptr + '.level', detail: 'level ' + p.fill.level + ' exceeds ramp "' + p.fill.ramp + '" length ' + ramp.length })
    }
    if (p.fill.gradient && (p.fill.gradient.from > max || p.fill.gradient.to > max)) {
      errors.push({
        code: 'E_CEL_GRADIENT',
        pointer: ptr + '.gradient',
        detail: 'gradient from/to must be within [0,' + max + '] for ramp "' + p.fill.ramp + '"'
      })
    }
  })
  return { ok: errors.length === 0, errors, closures: { totalPaths: 0, closedPaths: 0, levels: {} } }
}

/** 网格对齐：design-space 尺寸与 anchor 必须是 cell 的整数倍（判据「网格对齐」）。 */
export function checkGridAlign(
  grid: { cell: number; anchor: [number, number] },
  design: { width: number; height: number }
): CheckResult {
  const errors: DocError[] = []
  const cell = grid.cell
  if (!(cell > 0)) errors.push({ code: 'E_RASTER_GRID', pointer: 'grid.cell', detail: 'cell must be > 0' })
  const rem = (a: number): number => {
    const r = a % cell
    return r < 0 ? r + cell : r
  }
  const remainder = { cell, x: rem(grid.anchor[0]), y: rem(grid.anchor[1]), w: rem(design.width), h: rem(design.height) }
  if (remainder.x !== 0 || remainder.y !== 0) {
    errors.push({
      code: 'E_RASTER_GRID_ANCHOR',
      pointer: 'grid.anchor',
      detail: 'anchor must be a multiple of cell; remainder = (' + remainder.x + ',' + remainder.y + ')'
    })
  }
  if (remainder.w !== 0 || remainder.h !== 0) {
    errors.push({
      code: 'E_RASTER_GRID_SIZE',
      pointer: 'canvas',
      detail: 'design size must be a multiple of cell; remainder = (' + remainder.w + ',' + remainder.h + ')'
    })
  }
  return { ok: errors.length === 0, errors, closures: { ...emptyClosures(), gridRemainder: remainder } }
}

function emptyClosures(): ClosureReport {
  return { totalPaths: 0, closedPaths: 0, levels: {} }
}

function isClosed(part: ShapePartDoc): boolean {
  if (!('path' in part.geometry)) return false
  try {
    return checkClosed(part.geometry.path).closed
  } catch {
    return false
  }
}

function checkOrder(parts: readonly ShapePartDoc[]): DocError[] {
  const seen = new Map<number, string>()
  const errors: DocError[] = []
  parts.forEach((p, i) => {
    const prev = seen.get(p.order)
    if (prev !== undefined) {
      errors.push({
        code: 'E_SHAPE_ORDER',
        pointer: 'parts[' + i + '].order',
        detail: 'order ' + String(p.order) + ' is already used by "' + prev + '"'
      })
    }
    seen.set(p.order, p.id)
  })
  return errors
}
