/**
 * 分数倍尺寸与覆盖（EXT-06 的隔离候选路径）。
 *
 * 这份模块只回答两件事，且都是纯函数：
 *  1 `page` / `contain` 两种摆放方式在**给定输出尺寸**下把源矩形放到哪里（可以是小数坐标）；
 *  2 落在这个位置上的矩形，对每个输出像素贡献多少**覆盖**（解析面积比，不做重采样、不做最近邻）。
 *
 * 为什么要把覆盖单独算：1.125 这类比例在二进制里不可精确表示（1.125 = 9/8 可以，
 * 但 1.125 乘以奇数行高就落在半像素上），「取整到最近设备像素」会让边缘逐行漂移 1px，
 * 而这正是分数倍下和原生光栅化对不上的来源。这里不改取整策略，只把**真实重叠面积**
 * 显式算出来：边缘落在半像素上时，两侧各得 0.5 覆盖，而不是靠四舍五入把它判给一边。
 *
 * 边界（别把这里当已接通）：
 *  - 还没有生产入口消费它：当前工程里没有 `page`/`contain` 的摆放实现（raster 包内无 fit）；
 *  - **不声称与浏览器原生光栅化逐像素等价**：等价要拿实测比对，本模块只固定「尺寸与覆盖」的口径；
 *  - 不改任何已签基准、不改 CT 快照、不改 AA 与采样格。
 */

export type FitMode = 'page' | 'contain'

export interface Size {
  width: number
  height: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 摆放后的尺寸：page 拉伸到目标框，contain 保持比例并放入目标框。两者都返回**未取整**的精确值。 */
export function resolveFitSize(mode: FitMode, source: Size, target: Size): Size {
  if (!(source.width > 0 && source.height > 0)) throw new Error('E_FIT_SOURCE: source size must be positive')
  if (!(target.width > 0 && target.height > 0)) throw new Error('E_FIT_TARGET: target size must be positive')
  if (mode === 'page') return { width: target.width, height: target.height }
  const k = Math.min(target.width / source.width, target.height / source.height)
  return { width: source.width * k, height: source.height * k }
}

/**
 * 摆放矩形：默认在目标框内居中（contain 的常规行为）。
 * 传入的 scale 只是**输出倍率**（例如 1.125）：它参与坐标计算，但不参与取整。
 */
export function resolveFitRect(
  mode: FitMode,
  source: Size,
  target: Size,
  scale = 1,
  align: 'center' | 'origin' = 'center'
): Rect {
  if (!(scale > 0)) throw new Error('E_FIT_SCALE: scale must be positive')
  const size = resolveFitSize(mode, source, target)
  const w = size.width * scale
  const h = size.height * scale
  const boxW = target.width * scale
  const boxH = target.height * scale
  const x = align === 'center' ? (boxW - w) / 2 : 0
  const y = align === 'center' ? (boxH - h) / 2 : 0
  return { x, y, width: w, height: h }
}

/**
 * 一维覆盖：区间 [lo, hi) 落在 cells 个等宽格子上的重叠长度（按格子长度归一）。
 * 纯解析计算，不做累积误差修正——因为每个格子都独立按原始浮点区间算，不继承上一格误差。
 */
export function spanCoverage(lo: number, hi: number, cells: number, cellSize: number): Float64Array {
  if (!Number.isInteger(cells) || cells <= 0) throw new Error('E_FIT_CELLS: cells must be a positive integer')
  if (!(cellSize > 0)) throw new Error('E_FIT_CELL: cell size must be positive')
  const out = new Float64Array(cells)
  if (!(hi > lo)) return out
  for (let i = 0; i < cells; i++) {
    const a = i * cellSize
    const b = a + cellSize
    const overlap = Math.min(hi, b) - Math.max(lo, a)
    if (overlap > 0) out[i] = Math.min(1, overlap / cellSize)
  }
  return out
}

/**
 * 二维覆盖：摆放矩形对每个输出像素的覆盖（行优先，长度 = cols × rows）。
 *
 * 这一份是「分数倍下最该被固定住的口径」：矩形边缘落在 1.125 的位置上时，
 * 覆盖按真实重叠面积给（例如 0.125 / 0.875），而不是把它判给左边或右边。
 * 有了它，取整策略无论怎么调，都只是「用这份覆盖去合成」的一种选择，不是判据本身。
 */
export function fitCoverage(rect: Rect, output: Size): { cols: number; rows: number; coverage: Float32Array } {
  if (!Number.isInteger(output.width) || !Number.isInteger(output.height) || output.width <= 0 || output.height <= 0)
    throw new Error('E_FIT_OUTPUT: output size must be positive integers')
  const cols = output.width
  const rows = output.height
  const cx = spanCoverage(rect.x, rect.x + rect.width, cols, 1)
  const cy = spanCoverage(rect.y, rect.y + rect.height, rows, 1)
  const coverage = new Float32Array(cols * rows)
  for (let y = 0; y < rows; y++) {
    const wy = cy[y] as number
    if (wy === 0) continue
    for (let x = 0; x < cols; x++) {
      const wx = cx[x] as number
      if (wx === 0) continue
      coverage[y * cols + x] = wx * wy
    }
  }
  return { cols, rows, coverage }
}

/** 覆盖总面积：恒等于摆放矩形的面积被输出像素网格裁过的部分——用它自检覆盖计算没漏没重。 */
export function coverageArea(coverage: Float32Array): number {
  let sum = 0
  for (let i = 0; i < coverage.length; i++) sum += coverage[i] as number
  return sum
}
