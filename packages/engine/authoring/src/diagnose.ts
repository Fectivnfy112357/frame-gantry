/**
 * 诊断 —— 渲染前后各看一遍，给出**结构化、带改法**的问题清单。
 *
 * 四类判据（全部以网点格为尺度，因为作者的画面最终只存在于网点上）：
 *   1. 特征小于最小尺度（默认 2 格）：这件在下一次渲染里必然塌掉；
 *   2. 相邻部位分不开：两件在网点格上挨着/重叠，但点径差不到阈值；
 *   3. 轮廓不闭合：路径没有回到起点，填充会漏；
 *   4. 遮挡顺序可疑：这件几乎全被后来的部件盖住，但它不是底色。
 *
 * 每条都带 measured（实测）、limit（判据）、fix（可执行的下一步）。
 * 这个模块只判定与出话，不修文档：修文档是作者看诊断之后的事。
 * 格子归属（cellMask / masksTouch）与邻接（gridAdjacency）都复用既有实现，这里不另建一套。
 */
import type { Polygon } from './geometry/path.ts'
import { measure } from './geometry/measure.ts'
import { cellMask, type CellCanvas } from './rasterize/gridfill.ts'
import { rolesMustSeparate, type AdjacencyPair, type ToneRole } from './tone/roles.ts'

export interface ToneStatInput {
  p5: number
  p50: number
  p95: number
  medianDotPx: number
  targetP5: number
  targetP95: number
  targetMedianDotPx: number
  intent: 'noir' | 'light'
}

/**
 * 量程判据：画质不再靠作者调参，而是「渲出来的画面必须落在目标区间里」。
 * 目标区间来自参考图实测（p5 0.06 / p95 0.54 / 点径中位 1.95px）。
 * 这三条只在出图后才有意义（要从画面算），所以单独成一个入口。
 */
export function diagnoseTone(r: ToneStatInput): Diagnostic[] {
  const out: Diagnostic[] = []
  const tol = 0.06
  if (r.p5 > r.targetP5 + tol) {
    out.push({
      code: 'E_DIAG_TONE_P5',
      severity: 'error',
      subjects: [],
      measured: 'p5 = ' + r.p5.toFixed(3),
      limit: 'p5 <= ' + (r.targetP5 + tol).toFixed(3) + '（目标 ' + r.targetP5.toFixed(2) + '）',
      detail: '画面最暗处不够暗：' + (r.intent === 'noir' ? '暗底被点盖满了' : '浅纸被墨盖满了') + '，对比度起不来。',
      fix:
        r.intent === 'noir'
          ? '把每张墨的点径窗口下沿往下压（暗部要留出纸色），或把最暗那件的 role 从 shadow 降到 ink；也可以缩小 radius 的定标目标后重渲。'
          : '把每张墨的点径窗口上沿收住（亮部要留出纸色），或把最亮那件的 role 从 light 提到 highlight。'
    })
  }
  if (r.p95 < r.targetP95 - tol) {
    out.push({
      code: 'E_DIAG_TONE_P95',
      severity: 'error',
      subjects: [],
      measured: 'p95 = ' + r.p95.toFixed(3),
      limit: 'p95 >= ' + (r.targetP95 - tol).toFixed(3) + '（目标 ' + r.targetP95.toFixed(2) + '）',
      detail: '画面最亮处不够亮：受光面没有走到满墨，整幅偏灰。',
      fix: '把主光一侧的 role 提一档（light → highlight），或把明暗窗口半宽调大让受光面真正走到满墨。'
    })
  }
  const lo = r.targetMedianDotPx * 0.7
  const hi = r.targetMedianDotPx * 1.4
  if (r.medianDotPx > 0 && (r.medianDotPx < lo || r.medianDotPx > hi)) {
    out.push({
      code: 'E_DIAG_TONE_DOTMEDIAN',
      severity: 'error',
      subjects: [],
      measured: '点径中位 ' + r.medianDotPx.toFixed(2) + 'px',
      limit: lo.toFixed(2) + '–' + hi.toFixed(2) + 'px（目标 ' + r.targetMedianDotPx.toFixed(2) + 'px）',
      detail:
        r.medianDotPx > hi
          ? '点太大太满：相邻点快相碰，整幅发白/发糊。'
          : '点太小：网点存在感不足，层次塌成一档浅色。',
      fix:
        r.medianDotPx > hi
          ? '把定标目标 medianDotPx 调小，或把明暗窗口整体往暗侧移（减少满墨面积）。'
          : '把定标目标 medianDotPx 调大，或让更多件的 role 落在 mid/light。'
    })
  }
  return out
}

export type DiagCode =
  | 'E_DIAG_FEATURE_TOO_SMALL'
  | 'E_DIAG_ADJACENT_INDISTINCT'
  | 'E_DIAG_CONTOUR_OPEN'
  | 'W_DIAG_OCCLUSION_SUSPECT'
  | 'W_DIAG_VOID'
  | 'E_DIAG_TONE_P5'
  | 'E_DIAG_TONE_P95'
  | 'E_DIAG_TONE_DOTMEDIAN'

export interface Diagnostic {
  code: DiagCode
  severity: 'error' | 'warn'
  /** 牵涉的部件 id（一到两个） */
  subjects: string[]
  /** 实测值，带单位 */
  measured: string
  /** 判据 */
  limit: string
  detail: string
  /** 可执行的改法：改哪个字段、改成什么 */
  fix: string
}

export interface DiagPart {
  id: string
  role: ToneRole
  /** 目标点径（pitch 的比例） */
  norm: number
  polygon: Polygon
  order: number
  /** 作者侧的尺寸写法，用于把改法写回作者的语言（如 "0.05 × head.h"） */
  sizeHint: string
}

export interface DiagStroke {
  id: string
  /** design 单位宽度 */
  width: number
  cells: number
  /** 作者侧的写法，如 "1 格" */
  hint: string
}

export interface DiagnoseInput {
  parts: readonly DiagPart[]
  strokes?: readonly DiagStroke[]
  /** 网点邻接关系（由 tone/roles.ts 的 gridAdjacency 算出，这里不重算） */
  adjacency?: readonly AdjacencyPair[]
  canvas: CellCanvas
  grid: { pitch: number; minCells: number }
  minDotDeltaPx: number
  /** 点径（pitch 比例）→ 像素 */
  normToPx: (norm: number) => number
  /** 闭合预检结果（由调用方用 geometry/path.ts 的 checkClosed 算出，避免第二套判定） */
  contours?: ReadonlyArray<{ id: string; closed: boolean; detail: string }>
  /**
   * 只作为布尔操作数（clipTo / subtract 的引用目标）使用的部件。
   * 它们本来就该被盖住/被挖掉，不参与「几乎看不见 = 废件」的判据。
   */
  operands?: readonly string[]
}

/**
 * 最小尺度按角色分档。判据原本一视同仁，于是 1 格的高光/瞳孔/发丝每条都报——
 * 但那几类本来就是「一个点」，不是「塌掉」。形状类（暗部/中间/亮部）才需要 2 格。
 */
const FLAT_ROLES: ReadonlySet<string> = new Set(['ink', 'highlight'])

export function minCellsForRole(role: string, base: number): number {
  return FLAT_ROLES.has(role) ? Math.max(1, base - 1) : base
}

export function diagnose(input: DiagnoseInput): Diagnostic[] {
  const { pitch, minCells } = input.grid
  return [
    ...featureTooSmall(input, pitch, minCells),
    ...contourOpen(input),
    ...occlusion(input, pitch),
    ...adjacentIndistinct(input, pitch),
    ...closedVoids(input, pitch)
  ]
}

/**
 * 封闭空洞：从画布四边洪泛，淹不到的空格就是「被部件包围、但自己没被任何部件覆盖」的区域。
 * 在网点画面上它就是一个纯背景色的洞——轮到自己画的时候最容易漏，眼睛还很难定位。
 * 改法用**画布比例**给（不是像素）：给得出 u/v 范围才写得出下一步。
 */
function closedVoids(input: DiagnoseInput, pitch: number): Diagnostic[] {
  const cols = input.canvas.cols
  const rows = input.canvas.rows
  const total = cols * rows
  const covered = new Uint8Array(total)
  for (const p of input.parts) {
    const m = cellMask(p.polygon, input.canvas)
    for (let i = 0; i < total; i++) if (m.on[i] === 1) covered[i] = 1
  }
  const outside = new Uint8Array(total)
  const stack: number[] = []
  for (let x = 0; x < cols; x++) {
    stack.push(x, (rows - 1) * cols + x)
  }
  for (let y = 0; y < rows; y++) {
    stack.push(y * cols, y * cols + cols - 1)
  }
  while (stack.length > 0) {
    const i = stack.pop() as number
    if (outside[i] === 1 || covered[i] === 1) continue
    outside[i] = 1
    const x = i % cols
    const y = (i - x) / cols
    if (x > 0) stack.push(i - 1)
    if (x < cols - 1) stack.push(i + 1)
    if (y > 0) stack.push(i - cols)
    if (y < rows - 1) stack.push(i + cols)
  }
  const seen = new Uint8Array(total)
  const out: Diagnostic[] = []
  for (let i = 0; i < total; i++) {
    if (covered[i] === 1 || outside[i] === 1 || seen[i] === 1) continue
    let n = 0
    let x0 = cols
    let x1 = -1
    let y0 = rows
    let y1 = -1
    const st = [i]
    seen[i] = 1
    while (st.length > 0) {
      const j = st.pop() as number
      const x = j % cols
      const y = (j - x) / cols
      n++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      const push = (k: number): void => {
        if (covered[k] === 1 || outside[k] === 1 || seen[k] === 1) return
        seen[k] = 1
        st.push(k)
      }
      if (x > 0) push(j - 1)
      if (x < cols - 1) push(j + 1)
      if (y > 0) push(j - cols)
      if (y < rows - 1) push(j + cols)
    }
    // 阈值：小面积（< 12 格 ≈ 100×120px）读不出「洞」，报出来只会训练作者忽略诊断
    if (n < 12) continue
    const u0 = (x0 / cols).toFixed(2)
    const u1 = (x1 / cols).toFixed(2)
    const v0 = (y0 / rows).toFixed(2)
    const v1 = (y1 / rows).toFixed(2)
    const near = nearestPart(input.parts, { x0, x1, y0, y1 }, pitch)
    out.push({
      code: 'W_DIAG_VOID',
      severity: 'warn',
      subjects: near ? [near] : [],
      measured: n + ' 格封闭空白（' + (x1 - x0 + 1) + '×' + (y1 - y0 + 1) + ' 格）',
      limit: '被部件包围的空白 < 12 格（更小的读不出洞）',
      detail:
        '画布 u ' + u0 + '–' + u1 + ' / v ' + v0 + '–' + v1 +
        ' 这一块被周围部件围住，却没有任何部件覆盖：在 ' + pitch + 'px 网点上它是一个纯底色的洞。',
      fix:
        (near ? '把离它最近的 "' + near + '" 往这边扩（改它的 w/h 或 u/v），' : '') +
        '或加一件覆盖 { frame: "canvas", u: ' + u0 + '–' + u1 + ', v: ' + v0 + '–' + v1 +
        ' }；如果这里本来就该是背景，说明周围的形状把画面切断了，也要改。'
    })
  }
  return out
}

/** 离空洞最近的部件（在格子空间算 bbox 间距），用于把改法指向具体一件。 */
function nearestPart(parts: readonly DiagPart[], rect: { x0: number; x1: number; y0: number; y1: number }, pitch: number): string {
  if (parts.length === 0) return ''
  let best = ''
  let bestD = Infinity
  for (const p of parts) {
    const bb = measure(p.polygon).bbox
    const px0 = bb.x / pitch
    const px1 = (bb.x + bb.w) / pitch
    const py0 = bb.y / pitch
    const py1 = (bb.y + bb.h) / pitch
    const dx = px0 > rect.x1 ? px0 - rect.x1 : px1 < rect.x0 ? rect.x0 - px1 : 0
    const dy = py0 > rect.y1 ? py0 - rect.y1 : py1 < rect.y0 ? rect.y0 - py1 : 0
    const d = Math.hypot(dx, dy)
    if (d < bestD) {
      bestD = d
      best = p.id
    }
  }
  return best
}

function featureTooSmall(input: DiagnoseInput, pitch: number, minCells: number): Diagnostic[] {
  const out: Diagnostic[] = []
  for (const p of input.parts) {
    const m = measure(p.polygon)
    const cellsW = m.bbox.w / pitch
    const cellsH = m.bbox.h / pitch
    const cells = Math.min(cellsW, cellsH)
    const minCellsForThis = minCellsForRole(p.role, minCells)
    if (cells >= minCellsForThis - 0.001) continue
    const needK = minCellsForThis / Math.max(1e-6, cells)
    out.push({
      code: 'E_DIAG_FEATURE_TOO_SMALL',
      severity: 'error',
      subjects: [p.id],
      measured:
        cells.toFixed(2) + ' 格（' + (cells * pitch).toFixed(1) + 'px；包围盒 ' + cellsW.toFixed(1) + '×' + cellsH.toFixed(1) + ' 格）',
      limit: '最短边 >= ' + minCellsForThis + ' 格（' + minCellsForThis * pitch + 'px，角色 ' + p.role + ' 的分档）',
      detail:
        '"' + p.id + '" 在 ' + pitch + 'px 网点下最窄处只有 ' + cells.toFixed(2) + ' 格：它会被压成一格灰或被整格吃掉，这正是上一轮五官塌成一团的那类东西。',
      fix:
        '把 "' + p.id + '" 的宽度放大到 ' + (needK * 1.1).toFixed(2) + ' 倍（当前写法 ' + p.sizeHint + '）；' +
        '最小可写法是 { cells: ' + minCellsForThis + ' }（' + minCellsForThis * pitch + 'px），或把系数 ×' + (needK * 1.1).toFixed(2) +
        '；两者都不行就并进相邻部件当细节。'
    })
  }
  const strokeMin = Math.max(1, minCells - 1)
  for (const s of input.strokes ?? []) {
    if (s.cells >= strokeMin - 0.001) continue
    out.push({
      code: 'E_DIAG_FEATURE_TOO_SMALL',
      severity: 'error',
      subjects: [s.id],
      measured: s.cells.toFixed(2) + ' 格（' + s.width.toFixed(1) + 'px）',
      limit: '描边 >= ' + strokeMin + ' 格（墨线分档）',
      detail: '"' + s.id + '" 的描边只有 ' + s.cells.toFixed(2) + ' 格宽，网点屏上它既是线也是点，粗细会随相位跳。',
      fix: '把描边从 ' + s.hint + ' 改成 { cells: ' + strokeMin + ' }（' + strokeMin * pitch + 'px）或更粗，或者干脆不描边、靠音调角色拉开与相邻件的点径差。'
    })
  }
  return out
}

function contourOpen(input: DiagnoseInput): Diagnostic[] {
  const out: Diagnostic[] = []
  for (const c of input.contours ?? []) {
    if (c.closed) continue
    out.push({
      code: 'E_DIAG_CONTOUR_OPEN',
      severity: 'error',
      subjects: [c.id],
      measured: '未闭合',
      limit: '末段必须是 Z，或端点重合',
      detail: '"' + c.id + '": ' + c.detail,
      fix: '在路径末尾补 Z；如果是 profile / taper 生成的轮廓，检查 ridge 是否少于 2 点、或首尾半宽为 0 导致重合成一条线。'
    })
  }
  return out
}

function adjacentIndistinct(input: DiagnoseInput, pitch: number): Diagnostic[] {
  const out: Diagnostic[] = []
  const byId = new Map(input.parts.map((p) => [p.id, p] as [string, DiagPart]))
  for (const pair of input.adjacency ?? []) {
    const pa = byId.get(pair.a)
    const pb = byId.get(pair.b)
    if (!pa || !pb) continue
    // 同角色 = 同材质，相邻读成一块是设计结果，不判「分不开」
    if (!rolesMustSeparate(pa.role, pb.role)) continue
    const dPx = Math.abs(pa.norm - pb.norm) * pitch
    if (dPx >= input.minDotDeltaPx - 1e-6) continue
    const darker = pa.norm <= pb.norm ? pa : pb
    const brighter = darker === pa ? pb : pa
    out.push({
      code: 'E_DIAG_ADJACENT_INDISTINCT',
      severity: 'error',
      subjects: [pa.id, pb.id],
      measured:
        '点径差 ' + dPx.toFixed(2) + 'px（' + darker.id + ' ' + input.normToPx(darker.norm).toFixed(2) + 'px vs ' +
        brighter.id + ' ' + input.normToPx(brighter.norm).toFixed(2) + 'px）',
      limit: '相邻部位点径差 >= ' + input.minDotDeltaPx.toFixed(2) + 'px',
      detail:
        '"' + pa.id + '"（' + pa.role + '）与 "' + pb.id + '"（' + pb.role + '）在网点格上相邻，点径只差 ' +
        dPx.toFixed(2) + 'px：在 ' + pitch + 'px 网点上它们读成同一块灰度，边界只能靠猜。',
      fix:
        '把 "' + darker.id + '" 的角色降一档，或把 "' + brighter.id + '" 升一档；两件已经相邻到无档可挪时，' +
        '把 pitch 从 ' + pitch + ' 降到 ' + Math.floor(pitch * 0.8) + '（点径量程 ×1.25），或在两者之间加一条 ink 线并被最小尺度判据接受。'
    })
  }
  return out
}

function occlusion(input: DiagnoseInput, pitch: number): Diagnostic[] {
  const out: Diagnostic[] = []
  if (input.parts.length < 2) return out
  const masks = new Map(input.parts.map((p) => [p.id, cellMask(p.polygon, input.canvas)] as [string, ReturnType<typeof cellMask>]))
  const operands = new Set(input.operands ?? [])
  for (const p of input.parts) {
    if (operands.has(p.id)) continue
    const self = masks.get(p.id) as ReturnType<typeof cellMask>
    if (self.area === 0) continue
    // 关键：按「盖住多少格」排，而不是按层序取最后一个。
    // 按层序取会指向最晚上色的那件（常常只是压住一个小角），真凶往往是更早、更大的一件。
    const coveredBy = new Map<string, number>()
    let visible = 0
    for (let i = 0; i < self.on.length; i++) {
      if (self.on[i] !== 1) continue
      let covered = false
      for (const q of input.parts) {
        if (q.id === p.id || q.order <= p.order) continue
        const mq = masks.get(q.id) as ReturnType<typeof cellMask>
        if (mq.on[i] === 1) {
          covered = true
          coveredBy.set(q.id, (coveredBy.get(q.id) ?? 0) + 1)
        }
      }
      if (!covered) visible++
    }
    const ranked = [...coveredBy.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const top = ranked[0]
    if (top === undefined) continue
    const ratio = visible / self.area
    if (ratio >= 0.12) continue
    const topOccluder = top[0]
    const topOccluderOrder = input.parts.find((q) => q.id === topOccluder)?.order ?? 0
    const others = ranked
      .slice(1, 3)
      .map(([id, n]) => id + ' ' + n + ' 格')
      .join('、')
    out.push({
      code: 'W_DIAG_OCCLUSION_SUSPECT',
      severity: 'warn',
      subjects: [p.id, topOccluder],
      measured:
        '可见 ' + (ratio * 100).toFixed(1) + '%（' + visible + '/' + self.area + ' 格）；被盖：' +
        ranked.slice(0, 2).map(([id, n]) => id + ' ' + n + ' 格').join('、'),
      limit: '可见 >= 12%',
      detail:
        '"' + p.id + '" 的格子有 ' + ((1 - ratio) * 100).toFixed(1) + '% 被盖住，其中盖得最多的是 "' + topOccluder +
        '"（' + top[1] + ' 格，order ' + topOccluderOrder + '）' + (others ? '；其次 ' + others : '') +
        '：按当前层序它几乎画不出来。',
      fix:
        '把 "' + p.id + '" 放到 "' + topOccluder + '" 之前：order: { before: \'' + topOccluder + '\' }；' +
        '或者删掉它——被盖住的部件不会给画面任何信息。'
    })
  }
  void pitch
  return out
}

/**
 * 按格回读：每件在网格上到底占了几格、宽高几格、落在哪、离指定部件几个格。
 *
 * 为什么要有它：作者写的是 design 单位的路径（rx=0.04），画面只存在于格子上；
 * 没有这份回读，「眼睛 5×6 格、嘴 2×1 格」这类判据只能渲完再看图，改一件要重看一遍，
 * 而 64 格尺度上一两格就是「像」和「不像」的区别。**这是判据，不是美化**：
 * 它只报实测，不修文档。
 *
 * 格子归属复用 cellMask（同一份覆盖率判据），不另算一套。
 */
export interface PartCellEntry {
  /** 图层 id：部件的填充层等于部件 id，描边是 id.outline，内缩环是 id.inset，色区是 id.<shadeId> */
  id: string
  /** 归属部件 id（取自 layer.from 的部件段） */
  part: string
  kind: 'fill' | 'outline' | 'inset' | 'shade' | 'other'
  role: string
  /** 该层在网格上占的格数（覆盖率 >= 0.5） */
  cells: number
  /** 包围盒宽/高（格，含端点） */
  wCells: number
  hCells: number
  bbox: { c0: number; r0: number; c1: number; r1: number }
  /** 归属单元（part.unit），没有就是 undefined */
  unit?: string
  /** 相对指定部件**填充层**中心的偏移（格，右/下为正） */
  rel?: Record<string, { dx: number; dy: number }>
}

export interface PartCellReportOptions {
  /** 相对位置参照的部件 id（取它的 fill 层中心） */
  relativeTo?: readonly string[]
}

export function partCellReport(
  solved: { layers: readonly import('./solve.ts').ResolvedLayer[] },
  canvas: CellCanvas,
  opts: PartCellReportOptions = {}
): PartCellEntry[] {
  const out: PartCellEntry[] = []
  for (const layer of solved.layers) {
    const seg = layer.from.split(':')
    const part = seg[1] ?? layer.id
    const suffix = layer.id === part ? '' : layer.id.slice(part.length + 1)
    const kind: PartCellEntry['kind'] =
      suffix === '' ? 'fill' : suffix === 'outline' ? 'outline' : suffix === 'inset' ? 'inset' : 'shade'
    const mask = cellMask(layer.polygon, canvas)
    const empty = mask.area === 0
    out.push({
      id: layer.id,
      part,
      kind,
      role: layer.role,
      unit: layer.unit,
      cells: mask.area,
      wCells: empty ? 0 : mask.bbox.c1 - mask.bbox.c0 + 1,
      hCells: empty ? 0 : mask.bbox.r1 - mask.bbox.r0 + 1,
      bbox: mask.bbox
    })
  }
  const refs = opts.relativeTo ?? []
  if (refs.length > 0) {
    const centerOf = new Map<string, { x: number; y: number }>()
    for (const e of out) {
      if (e.kind !== 'fill' || e.cells === 0) continue
      centerOf.set(e.part, { x: (e.bbox.c0 + e.bbox.c1 + 1) / 2, y: (e.bbox.r0 + e.bbox.r1 + 1) / 2 })
    }
    for (const e of out) {
      if (e.cells === 0) continue
      const c = { x: (e.bbox.c0 + e.bbox.c1 + 1) / 2, y: (e.bbox.r0 + e.bbox.r1 + 1) / 2 }
      const rel: Record<string, { dx: number; dy: number }> = {}
      let any = false
      for (const ref of refs) {
        const rc = centerOf.get(ref)
        if (!rc) continue
        rel[ref] = { dx: c.x - rc.x, dy: c.y - rc.y }
        any = true
      }
      if (any) e.rel = rel
    }
  }
  return out
}

/**
 * 按**复合单元**聚合：把同一个 unit 的各件填充层并成一个掩码（并集，不重复计）。
 * 为什么要有它：眼睛是 socket/iris/pupil/spark 四件，按件验收永远说不清「这一团到底清不清楚」；
 * 按单元才有一致的读数。引擎只做聚合，不解释 unit 的语义。
 */
export interface UnitCellEntry {
  unit: string
  parts: string[]
  cells: number
  bbox: { c0: number; r0: number; c1: number; r1: number }
}

export function unitCellReport(
  solved: { layers: readonly import('./solve.ts').ResolvedLayer[] },
  canvas: CellCanvas
): UnitCellEntry[] {
  const groups = new Map<string, { parts: Set<string>; on: Uint8Array }>()
  for (const layer of solved.layers) {
    if (!layer.unit) continue
    const m = cellMask(layer.polygon, canvas)
    let g = groups.get(layer.unit)
    if (!g) {
      g = { parts: new Set<string>(), on: new Uint8Array(m.on.length) }
      groups.set(layer.unit, g)
    }
    const seg = layer.from.split(':')
    if (seg[1]) g.parts.add(seg[1])
    for (let i = 0; i < m.on.length; i++) if (m.on[i] === 1) g.on[i] = 1
  }
  const out: UnitCellEntry[] = []
  for (const [unit, g] of groups) {
    let cells = 0
    let c0 = Infinity, r0 = Infinity, c1 = -Infinity, r1 = -Infinity
    for (let i = 0; i < g.on.length; i++) {
      if (g.on[i] !== 1) continue
      cells++
      const col = i % canvas.cols
      const row = (i / canvas.cols) | 0
      if (col < c0) c0 = col
      if (col > c1) c1 = col
      if (row < r0) r0 = row
      if (row > r1) r1 = row
    }
    out.push({ unit, parts: [...g.parts], cells, bbox: Number.isFinite(c0) ? { c0, r0, c1, r1 } : { c0: 0, r0: 0, c1: -1, r1: -1 } })
  }
  return out
}

/** 墨色占落格的比例（描边层格数 / 非空 fill 层格数之和），用来判「描边是否把画面糊住」。 */
export function inkRatio(report: readonly PartCellEntry[]): number {
  let fill = 0
  let ink = 0
  for (const e of report) {
    if (e.kind === 'fill') fill += e.cells
    else if (e.kind === 'outline') ink += e.cells
  }
  return fill > 0 ? ink / fill : 0
}

