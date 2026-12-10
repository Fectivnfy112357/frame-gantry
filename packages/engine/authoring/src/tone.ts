/**
 * 音调直通（tone pass）：把画面渲染成 0..1 的连续音调表，而不是调色板颜色。
 *
 * 为什么需要它：网点屏只能「看清」它拿到的东西。走 RGBA 路径时，音调在进屏之前
 * 就被取整到 ramp 档位，于是明暗必然是块面。音调直通把 level 当连续坐标。
 *
 * 三个能力挂在这里：
 *   · 形体光照 formShade：用「到部件边界的距离」（倒角距离变换）做明暗衰减；
 *   · 内缩环 insetShade：环宽按格给，环内是另一个音调；
 *   · 布尔掩码 clip / subtract：本件只画在 / 不画在某部件上（语义布尔落到格子归属）。
 *
 * 与音调角色（tone/roles.ts）的分工：角色决定「这一件应该在哪个点径档」，
 * 这里决定「同一件内部怎么从暗走到亮」——gradient（光向）与 formShade（形体）合成，
 * 而合成结果始终落在角色给出的音调区间内，所以相邻部件的点径差不会被内部过渡吃掉。
 */
import type { ResolvedLayer } from './solve.ts'
import type { Polygon } from './geometry/path.ts'
import { offsetPolygon } from './geometry/offset.ts'
import { evalField } from './field.ts'
import { coverageOf, createCellCanvas, type CellCanvas } from './rasterize/gridfill.ts'

/**
 * 「w 格带」的**唯一定义**：distanceTransform 的度量是格子（轴向 1、对角 4/3），
 * 所以最外一圈的 dist 是 1 或 1.333，带宽取 w + 0.5 正好把它们都算进来。
 * 实现（reliefRawLevel）与验收（rimBandMask）都只认这一条，不许各写一份。
 */
export const RIM_BAND_SLACK = 0.5

export function rimBandOf(dist: number, widthCells: number): boolean {
  return widthCells > 0 && dist <= widthCells + RIM_BAND_SLACK
}

/**
 * 一层的 rim 带掩码：覆盖率（与取色同一份掩码判据）→ 距离变换 → band。
 * 验收脚本调它来分类「带内/带外」，所以判据与实现量的是同一个东西。
 */
export function rimBandMask(layer: ResolvedLayer, canvas: CellCanvas, widthCells: number): Uint8Array {
  const cov = maskedCoverage(layer, canvas)
  const dist = distanceTransform(cov, canvas.cols, canvas.rows)
  const out = new Uint8Array(cov.length)
  for (let i = 0; i < cov.length; i++) {
    if ((cov[i] as number) >= 0.5 && rimBandOf(dist[i] as number, widthCells)) out[i] = 1
  }
  return out
}

export interface ToneMap {
  width: number
  height: number
  /** 0..1 音调 */
  data: Float32Array
}

export interface ToneCanvas {
  cols: number
  rows: number
  cell: number
  anchor: [number, number]
}

/** 倒角距离变换（3-4 近似）：返回每个前景格到最近背景格的曼哈顿加权距离（格）。 */
export function distanceTransform(mask: Float32Array, cols: number, rows: number): Float32Array {
  const INF = 1e9
  const d = new Float32Array(mask.length)
  for (let i = 0; i < mask.length; i++) d[i] = (mask[i] as number) >= 0.5 ? INF : 0
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x
      let v = d[i] as number
      if (v === 0) continue
      if (x > 0) v = Math.min(v, (d[i - 1] as number) + 3)
      if (y > 0) {
        v = Math.min(v, (d[i - cols] as number) + 3)
        if (x > 0) v = Math.min(v, (d[i - cols - 1] as number) + 4)
        if (x < cols - 1) v = Math.min(v, (d[i - cols + 1] as number) + 4)
      }
      d[i] = v
    }
  }
  for (let y = rows - 1; y >= 0; y--) {
    for (let x = cols - 1; x >= 0; x--) {
      const i = y * cols + x
      let v = d[i] as number
      if (v === 0) continue
      if (x < cols - 1) v = Math.min(v, (d[i + 1] as number) + 3)
      if (y < rows - 1) {
        v = Math.min(v, (d[i + cols] as number) + 3)
        if (x < cols - 1) v = Math.min(v, (d[i + cols + 1] as number) + 4)
        if (x > 0) v = Math.min(v, (d[i + cols - 1] as number) + 4)
      }
      d[i] = v
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = (d[i] as number) / 3
  return d
}

/**
 * 引擎推导的明暗场（不是作者手写的参数）。
 *
 * 三个物理项各自归一到 [0,1]，再按权重合成一个「受光量」lit：
 *   · edge   —— 到部件边界的距离（形体：边缘暗、离边缘 1 个半径处最亮）
 *   · light  —— 主光方向在部件包围盒上的投影（主光渐变）
 *   · strand —— 沿部件长轴的条纹（头发、布料这类有走向的材质）
 * 然后 lit 线性映射到本件的音调窗口 [lo, hi]，**窗口跨满**，所以同一块内部
 * 点径能从纸色一路走到满墨——这正是「连续明暗」与「五档色块」的分界。
 */
export interface ReliefField {
  /** 音调窗口：lit=0 → lo（暗），lit=1 → hi（亮） */
  lo: number
  hi: number
  /** 三项权重 */
  edgeWeight: number
  lightWeight: number
  light: [number, number]
  /** 形体项的「离边缘多少格算最亮」 */
  edgeCells: number
  /** 件内结构（凸/凹/脊/沟/褶），design 坐标 */
  structures?: ReadonlyArray<{ kind: string; at: [number, number]; to?: [number, number]; r: number; h: number; sharp?: number }>
  strand?: { weight: number; freqCells: number; along: 'x' | 'y' }
  /**
   * 轮廓提亮（rim light）：沿部件边界 widthCells 格内，把档位抬高 gain 档（1 档 = 调色板一步）。
   * 为什么需要：形体项是「离边越远越亮」，轮廓因此比内部暗；参考口径要的恰恰相反——
   * 轮廓那一圈比内部亮一档。这是模型缺项，不是 lo/hi 能调出来的。
   */
  rim?: { widthCells: number; gain: number }
  /**
   * 高度场边缘项的权重（默认 1 = 旧行为）。1 时边界格被法线顶到 hi，
   * 任何"往上加"的高光都是 +0；压到 0..1 之间才有提升空间。
   */
  heightWeight?: number
  /**
   * 局部高光（第二个光源）：at 处最亮，radius 内线性衰减，gain 是档数。
   * 为什么要有它：relief 的主光只有一条方向，脸上「鼻尖亮一点」「腮红那团」这类
   * 局部受光无处表达——<locally> 不是靠调 lo/hi 能出来的。
   */
  highlights?: ReadonlyArray<{ at: [number, number]; radius: number; gain: number }>
  /** 部件包围盒（design 坐标），由解算层填 */
  bbox: { x: number; y: number; w: number; h: number }
}

export interface ToneRenderOptions {
  cell: number
  anchor?: [number, number]
  /** 底色音调 */
  base?: number
  /**
   * 实验开关（默认关）：把「明暗场算出来的连续值」的取值范围**单调压缩**到 [0,1] 之后
   * 再交给「深浅 → 点大小」。压缩用的是本次实际观测到的 p2..p98，不是给点径加上限。
   * 关掉时走原路径（逐字节不变）。
   */
  compressInput?: boolean
  /** 实验用：把每层「半调之前的逐格连续值」交出来（原样，未压缩、未夹） */
  captureRaw?: (layerId: string, grid: Float32Array) => void
  captureHeight?: (layerId: string, grid: Float32Array) => void
}

/** 形体光在「光向 + 形体」合成里的权重：0 = 只看光向，1 = 只看形体。 */
const FORM_WEIGHT = 0.45

/**
 * 把解出来的图层渲染成连续音调表。
 *
 * 网格就是**音调采样网格**：给 cell = 网点间距，一格一个网点，渲染成本与画布像素数无关
 * （1191×606 的画面在 pitch 10 下只有 120×61 格），这是「秒级反馈」的落点。
 */
export function renderToneMap(
  layers: readonly ResolvedLayer[],
  width: number,
  height: number,
  opts: ToneRenderOptions
): ToneMap {
  const cell = opts.cell
  if (!(cell > 0)) throw new Error('E_TONE_CELL: cell must be > 0, got ' + String(cell))
  const cols = Math.max(1, Math.floor(width / cell))
  const rows = Math.max(1, Math.floor(height / cell))
  const canvas: ToneCanvas = { cols, rows, cell, anchor: opts.anchor ?? [0, 0] }
  const maskCanvas = createCellCanvas(cols, rows, cell, canvas.anchor)
  const tone = new Float32Array(cols * rows)
  tone.fill(opts.base ?? 0)

  for (const layer of layers) {
    const cov = maskedCoverage(layer, maskCanvas)
    const maxLevel = Math.max(1, layer.maxLevel ?? 4)

    if (layer.inset) {
      const inner = offsetPolygon(layer.polygon, -layer.inset.widthCells * cell, 2)
      const covIn = coverageOf(inner, maskCanvas, 2)
      const value = Math.max(0, Math.min(1, layer.inset.level / maxLevel))
      for (let i = 0; i < cov.length; i++) {
        if ((cov[i] as number) >= 0.5 && (covIn[i] as number) < 0.5) tone[i] = value
      }
      continue
    }

    const rf = layer.reliefField
    const fs = layer.formShade
    const dist = rf || fs ? distanceTransform(cov, cols, rows) : null
    const Hgrid = rf && dist ? reliefHeightGrid(rf, dist, cov, cols, rows, cell, canvas.anchor) : null
    if (opts.captureHeight && Hgrid) opts.captureHeight(layer.id, Hgrid)
    const hasSpread = Boolean(layer.gradient || layer.field)
    // 压缩实验：先把逐格「连续明暗值」整层算出来，再按观测区间单调映射
    let rawLevel: Float32Array | null = null
    let rawLo = 0
    let rawHi = 0
    if ((opts.compressInput || opts.captureRaw) && rf) {
      rawLevel = new Float32Array(cols * rows)
      const vals: number[] = []
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const i = row * cols + col
          if ((cov[i] as number) < 0.5) continue
          const cx0 = canvas.anchor[0] + (col + 0.5) * cell
          const cy0 = canvas.anchor[1] + (row + 0.5) * cell
          rawLevel[i] = reliefRawLevel(
            rf,
            dist ? (dist[i] as number) : 0,
            cx0,
            cy0,
            cell,
            Hgrid ? litFromHeight(Hgrid, cols, rows, cell, rf.light, LIGHT_GAIN, col, row) : undefined
          )
          vals.push(rawLevel[i] as number)
        }
      }
      if (opts.captureRaw) opts.captureRaw(layer.id, rawLevel as Float32Array)
      if (vals.length > 20) {
        vals.sort((a, b) => a - b)
        rawLo = vals[Math.floor(vals.length * 0.02)] as number
        rawHi = vals[Math.floor(vals.length * 0.98)] as number
      } else {
        rawLevel = null
      }
      if (!opts.compressInput) rawLevel = null
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col
        if ((cov[i] as number) < 0.5) continue
        const cx = canvas.anchor[0] + (col + 0.5) * cell
        const cy = canvas.anchor[1] + (row + 0.5) * cell
        let level = layer.level
        if (rawLevel) {
          const span = Math.max(1e-6, rawHi - rawLo)
          const t = ((rawLevel[i] as number) - rawLo) / span
          level = (t < 0 ? 0 : t > 1 ? 1 : t) * Math.max(1, layer.maxLevel ?? 4)
        } else if (rf && dist) {
          // 引擎推导的明暗场：与「输入区间压缩」那条探针共用同一个求值函数，
          // 这样 reliefOf 量到的就是渲染真正用的值（有高度场时由高度场给 lit）。
          level = reliefRawLevel(
            rf,
            dist[i] as number,
            cx,
            cy,
            cell,
            Hgrid ? litFromHeight(Hgrid, cols, rows, cell, rf.light, LIGHT_GAIN, col, row) : undefined
          )
        } else if (layer.gradient) {
          const g = layer.gradient
          const [nx, ny] = g.normal
          const { x, y, w, h } = g.bbox
          const mid = { x: x + w / 2, y: y + h / 2 }
          const half = Math.max(1e-6, (Math.abs(nx) * w) / 2 + (Math.abs(ny) * h) / 2)
          const t = Math.max(0, Math.min(1, ((cx - mid.x) * nx + (cy - mid.y) * ny) / half / 2 + 0.5))
          level = g.from + (g.to - g.from) * t
        }
        if (!rf && layer.field) {
          const v = evalField(layer.field.spec, cx, cy)
          const amount = layer.field.amount
          if (layer.field.mode === 'mul') level = level * (0.5 + v)
          else if (layer.field.mode === 'add') level = level + (v - 0.5) * amount * maxLevel
          else level = level * (1 - amount) + v * amount * maxLevel
          level = Math.max(0, Math.min(maxLevel, level))
        }
        if (!rf && fs && dist) {
          // 距离 0（边界）→ near；距离 >= radiusCells → far
          const k = Math.min(1, (dist[i] as number) / Math.max(0.001, fs.radiusCells))
          const smooth = k * k * (3 - 2 * k)
          const formLevel = fs.near + (fs.far - fs.near) * smooth
          // 只有形体光时完全按旧行为（保持既有文档出图不变）；两者都给时按权重合成
          level = hasSpread ? level * (1 - FORM_WEIGHT) + formLevel * FORM_WEIGHT : formLevel
        }
        if (!rf && layer.lighting) {
          const L = layer.lighting
          const [lx, ly] = [L.light.x, L.light.y]
          const r = Math.max(1e-6, L.radius)
          const t = ((cx - L.center.x) * lx + (cy - L.center.y) * ly) / r
          level = L.baseLevel + (t > L.hi ? 1 : t < L.lo ? -1 : 0)
        }
        const v = level / maxLevel
        tone[i] = v < 0 ? 0 : v > 1 ? 1 : v
      }
    }
  }

  return { width: cols, height: rows, data: tone }
}

/**
 * 明暗场的逐格连续值（音调）。**渲染与探针都走这一个函数**：主循环与「输入区间压缩」
 * 的预扫用同一条求值路径，探针（collect.reliefOf）因此不会量到一份过时的旧公式。
 * litOverride 给了就跳过形体/主光项（件内结构存在时由高度场法线给出 lit）。
 *
 * 它原先写在 renderToneMap 里面（只被那条路径用）；逐格取色也要用同一份公式，
 * 所以提到模块级——**公式没有第二份**。
 */
function reliefRawLevel(
  rf: ReliefField,
  dist: number,
  cx: number,
  cy: number,
  cell: number,
  litOverride?: number
): number {
  const b = rf.bbox
  const mid = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  const k = Math.min(1, dist / Math.max(0.001, rf.edgeCells))
  const edgeLit = k * k * (3 - 2 * k)
  const [lx, ly] = rf.light
  const half = Math.max(1e-6, (Math.abs(lx) * b.w) / 2 + (Math.abs(ly) * b.h) / 2)
  const lightLit = Math.max(0, Math.min(1, ((cx - mid.x) * lx + (cy - mid.y) * ly) / half / 2 + 0.5))
  // 软并集而不是加权平均：任一项强就接近 1，受光面因此是**宽平顶**而不是单峰。
  // 加权平均只会得到一个尖峰，满墨面积不到 5%，p95 上不去（实测 0.36 vs 目标 0.55）。
  const e = Math.min(1, Math.max(0, rf.edgeWeight * edgeLit))
  const g = Math.min(1, Math.max(0, rf.lightWeight * lightLit))
  let lit = litOverride !== undefined ? 0.5 + (litOverride - 0.5) * (rf.heightWeight ?? 1) : 1 - (1 - e) * (1 - g)
  if (rf.strand) {
    const proj = rf.strand.along === 'x' ? cx - mid.x : cy - mid.y
    const s = 0.5 + 0.5 * Math.sin((2 * Math.PI * proj) / (rf.strand.freqCells * cell))
    lit = lit * (1 - rf.strand.weight) + s * rf.strand.weight
  }
  const span = Math.max(1e-6, rf.hi - rf.lo)
  let level = rf.lo + (rf.hi - rf.lo) * (lit < 0 ? 0 : lit > 1 ? 1 : lit)
  void span
  if (rf.rim && rimBandOf(dist, rf.rim.widthCells)) {
    // rim 直接加在**档位**上，不加在 0..1 的 lit 上：边缘恰好是高度场梯度最大的地方，
    // lit 常常先到 1，加在 lit 上就白加了（实测 92 格里 43 格没加上）。
    // 加档位后按 ramp 两端夹，所以「饱和格加不上去」是物理事实，不是实现漏了。
    level = Math.max(rf.lo, Math.min(rf.hi, level + rf.rim.gain))
  }
  if (rf.highlights) {
    for (const h of rf.highlights) {
      if (h.falloff === 'edge') {
        // 沿边高光：只照亮「贴边界 widthCells 格内」+「朝 dir 那一侧」的一条带。
        // 圆点光只能做鼻尖那种小点，做不出「轮廓受光的一整条」。
        const w = h.widthCells ?? 1
        if (dist > 0.5 + w) continue
        const dir = h.dir ?? [0, -1]
        const along = (cx - h.at[0]) * dir[0] + (cy - h.at[1]) * dir[1]
        // 替换而不是叠加：带内的档位由这条高光直接给（高度场项在这里不再决定明暗），
        // 否则边界本来就顶在 hi，加上去永远是 +0
        if (along > 0) level = rf.lo + (rf.hi - rf.lo) * 0.5 + h.gain * (h.widthCells === undefined ? 1 : 1)
        continue
      }
      const d = Math.hypot(cx - h.at[0], cy - h.at[1])
      if (d < h.radius) level = Math.min(rf.hi, level + h.gain * (1 - d / h.radius))
    }
  }
  return level
}

/**
 * 覆盖率 × 布尔掩码。clip = 只保留掩码内；exclude = 掩码内一律不画。
 * 掩码用同一套 coverageOf（同一份格子归属判据），不引入第二套裁剪。
 */
function maskedCoverage(layer: ResolvedLayer, canvas: CellCanvas): Float32Array {
  const cov = coverageOf(layer.polygon, canvas, 2)
  if (layer.clip) {
    const c = coverageOf(layer.clip, canvas, 2)
    for (let i = 0; i < cov.length; i++) cov[i] = (cov[i] as number) * (c[i] as number)
  }
  if (layer.exclude && layer.exclude.length > 0) {
    for (const poly of layer.exclude) {
      const c = coverageOf(poly, canvas, 2)
      for (let i = 0; i < cov.length; i++) cov[i] = (cov[i] as number) * (1 - (c[i] as number))
    }
  }
  return cov
}

/** 局部对比增强（unsharp）：让 3–4px 的特征在 10px 网点格里仍能改变点径。 */
export function boostLocalContrast(tone: ToneMap, radiusPx: number, amount: number): ToneMap {
  if (!(amount > 0)) return tone
  const { width, height, data } = tone
  const out = new Float32Array(data.length)
  const r = Math.max(1, Math.round(radiusPx))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      let n = 0
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= width) continue
          sum += data[yy * width + xx] as number
          n++
        }
      }
      const blur = n > 0 ? sum / n : (data[y * width + x] as number)
      const v = (data[y * width + x] as number) + amount * ((data[y * width + x] as number) - blur)
      out[y * width + x] = v < 0 ? 0 : v > 1 ? 1 : v
    }
  }
  return { width, height, data: out }
}

// ---------------------------------------------------------------- 件内结构（高度场）

/** 结构项的解析高度（可逐格与闭式解对账）。sharp=2 圆滑、sharp=1 折线（褶）。 */
export function structureHeight(
  s: { kind: string; at: [number, number]; to?: [number, number]; r: number; h: number; sharp?: number },
  x: number,
  y: number
): number {
  const p = s.sharp === 1 ? 1 : 2
  let d: number
  if (s.to) {
    const ax = s.at[0]
    const ay = s.at[1]
    const dx = s.to[0] - ax
    const dy = s.to[1] - ay
    const L2 = dx * dx + dy * dy
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0
    d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t))
  } else {
    d = Math.hypot(x - s.at[0], y - s.at[1])
  }
  const u = d / Math.max(1e-6, s.r)
  if (u >= 1) return 0
  return s.h * (p === 1 ? 1 - u : 1 - u * u)
}

/** 整层高度场：形体项（到边界距离的平滑台阶）+ 结构项。 */
export function reliefHeightGrid(
  rf: ReliefField,
  dist: Float32Array,
  cov: Float32Array,
  cols: number,
  rows: number,
  cell: number,
  anchor: [number, number]
): Float32Array {
  const H = new Float32Array(cols * rows)
  const structs = rf.structures ?? []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col
      if ((cov[i] as number) < 0.5) continue
      const k = Math.min(1, (dist[i] as number) / Math.max(0.001, rf.edgeCells))
      let h = k * k * (3 - 2 * k)
      if (structs.length > 0) {
        const cx = anchor[0] + (col + 0.5) * cell
        const cy = anchor[1] + (row + 0.5) * cell
        for (const s of structs) h += structureHeight(s, cx, cy)
      }
      H[i] = h
    }
  }
  return H
}

/**
 * 受光量：高度梯度的法线与主光点积 → 0..1。这是「明暗来自形体」的落点。
 *
 * 梯度按**每格的格高差**求，不按每像素：结构半径是以几十像素计的，按像素求导会把斜率
 * 削掉一个 pitch（实测结构对画面零影响），而按格求导后 gain 与网点间距无关——
 * 换 pitch 不用重调参数，这也符合「结构半径用相对量」的初衷。
 * cell 只用于保持签名稳定（斜率已归一化到格），不参与求值。
 */
export function litFromHeight(
  H: Float32Array,
  cols: number,
  rows: number,
  cell: number,
  light: [number, number],
  gain: number,
  col: number,
  row: number
): number {
  const at = (c: number, r: number): number => H[r * cols + c] as number
  const hx = col > 0 && col < cols - 1 ? (at(col + 1, row) - at(col - 1, row)) / 2 : 0
  const hy = row > 0 && row < rows - 1 ? (at(col, row + 1) - at(col, row - 1)) / 2 : 0
  const v = 0.5 + gain * (-hx * light[0] - hy * light[1])
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/** 高度 → 受光量的放大系数（引擎常量） */
const LIGHT_GAIN = 2.2

/**
 * 逐格取色用的明暗场：把音调直通路径的连续值**按格**算出来，供「每格一色」当 ramp 档用。
 *
 * 为什么需要它：引擎已经能从形体距离场 + 主光 + 件内结构推导明暗，但那条值此前只接在
 * 网点输出上；每格取色的路径只认 gradient/field/terminator，64 格尺度上头发这种大件
 * 于是只能出「三块硬色」。这里把同一份 reliefRawLevel/litFromHeight 搬到格子级，
 * 上调色板前只差一次四舍五入——公式仍然只有一份。
 */
export function reliefLevelGrid(
  layer: ResolvedLayer,
  cols: number,
  rows: number,
  cell: number,
  anchor: [number, number]
): Float32Array | null {
  const rf = layer.reliefField
  if (!rf) return null
  const maskCanvas = createCellCanvas(cols, rows, cell, anchor)
  const cov = maskedCoverage(layer, maskCanvas)
  const dist = distanceTransform(cov, cols, rows)
  const H = reliefHeightGrid(rf, dist, cov, cols, rows, cell, anchor)
  const out = new Float32Array(cols * rows)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col
      if ((cov[i] as number) < 0.5) continue
      const cx = anchor[0] + (col + 0.5) * cell
      const cy = anchor[1] + (row + 0.5) * cell
      const lit = litFromHeight(H, cols, rows, cell, rf.light, LIGHT_GAIN, col, row)
      out[i] = reliefRawLevel(rf, dist[i] as number, cx, cy, cell, lit)
    }
  }
  return out
}
