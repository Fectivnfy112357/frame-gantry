/**
 * `cel.shade`：按区域与虚拟光向分配档位（描边在 `form.offset` 的 stroke 模式，K-1 的 G-2）。
 *
 * N1「每根带自己的明暗」的落点就在这里：**光可以是每个区域各自一份**（`regions[].light`）。
 * 整件共用一份 relief 时，一束 8 根会得到同一个平均档位；逐根给光才会得到 8 个不同的读数。
 * 「改一根不影响邻根」是同一个实现的直接推论——每个区域只读自己的 `light`。
 *
 * 法向从多边形**最近的边**取（内向），所以一条带宽轮廓会自然出现「朝光一侧亮、背光一侧暗」；
 * 这一点是「沿边高光方向性」与「局部高光」两条能力的前提。
 */
import { fail } from '../errors.ts'
import { clamp, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, poly, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import { pointInPoly } from '../geometry/geom.ts'
import { distanceToRing, inwardNormal } from './normal.ts'

export interface ShadeLight {
  dir: [number, number]
  intensity: number
  ambient?: number
}

export interface HighlightSpec {
  x: number
  y: number
  gain: number
  falloff?: 'point' | 'edge'
  dir?: [number, number]
  widthCells?: number
}

export interface ShadeRegion {
  id?: string
  poly?: Poly
  samples?: Array<{ x: number; y: number; normal: [number, number] }>
  light?: ShadeLight
  baseLevel?: number
  highlights?: HighlightSpec[]
  gradient?: { from: number; to: number }
  alt?: string
  step?: number
}

export interface ShadeInput {
  ramp: number[]
  light?: ShadeLight
  regions: ShadeRegion[]
  field?: { cols: number; rows: number; colors: string[] }
}

export interface ShadeCell {
  x: number
  y: number
  level: number
  step: number
  alt?: string
  gradient?: { start: number; end: number }
}

export interface ShadeRegionResult {
  id: string
  mean: number
  distinct: number
  cells: ShadeCell[]
}

export interface ShadeResult {
  ramp: number[]
  regions: ShadeRegionResult[]
  field?: { cols: number; rows: number; colors: string[] }
}

const DEFAULT_LIGHT: ShadeLight = { dir: [0, -1], intensity: 1, ambient: 0.2 }

function normLight(light: ShadeLight | undefined, path: string): ShadeLight {
  const l = light ?? DEFAULT_LIGHT
  if (!Array.isArray(l.dir) || l.dir.length !== 2 || !l.dir.every((v) => Number.isFinite(v))) {
    fail('E_AUTHORING_SHADE_LIGHT', path + '/dir', 'light.dir must be [x, y]')
  }
  if (!Number.isFinite(l.intensity) || l.intensity < 0)
    fail('E_AUTHORING_SHADE_LIGHT', path + '/intensity', 'intensity must be >= 0')
  const ambient = l.ambient ?? 0.2
  if (!Number.isFinite(ambient) || ambient < 0)
    fail('E_AUTHORING_SHADE_LIGHT', path + '/ambient', 'ambient must be >= 0')
  const len = Math.hypot(l.dir[0], l.dir[1])
  if (len < 1e-12) fail('E_AUTHORING_SHADE_LIGHT', path + '/dir', 'light.dir must not be zero')
  return { dir: [l.dir[0] / len, l.dir[1] / len], intensity: l.intensity, ambient }
}

function levelAt(normal: { x: number; y: number }, light: ShadeLight, base: number): number {
  // 光方向指向「射向表面」的方向；与内向法向反向时为受光面
  const lambert = Math.max(0, -(normal.x * (light.dir[0] as number) + normal.y * (light.dir[1] as number)))
  return clamp(base + (light.ambient as number) * 0.5 + light.intensity * lambert * 0.5, 0, 1)
}

function samplePoly(poly: Poly, step: number): Array<{ x: number; y: number; normal: { x: number; y: number } }> {
  const xs = poly.map((p) => p.x)
  const ys = poly.map((p) => p.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const maxX = Math.max(...xs)
  const maxY = Math.max(...ys)
  const out: Array<{ x: number; y: number; normal: { x: number; y: number } }> = []
  for (let y = minY + step / 2; y < maxY; y += step) {
    for (let x = minX + step / 2; x < maxX; x += step) {
      const p = { x, y } as Pt
      if (!pointInPoly(p, poly)) continue
      out.push({ x, y, normal: inwardNormal(p, poly) })
    }
  }
  return out
}

function applyHighlights(cells: ShadeCell[], poly: Poly | undefined, highlights: HighlightSpec[]): void {
  highlights.forEach((h, i) => {
    if (!Number.isFinite(h.x) || !Number.isFinite(h.y) || !Number.isFinite(h.gain)) {
      fail('E_AUTHORING_SHADE_HIGHLIGHT', '/highlights/' + i, 'highlight needs finite x/y/gain')
    }
    const width = h.widthCells ?? 3
    const dir = h.dir
      ? (() => {
          const len = Math.hypot(h.dir[0], h.dir[1]) || 1
          return { x: h.dir[0] / len, y: h.dir[1] / len }
        })()
      : null
    cells.forEach((cell) => {
      const d = Math.hypot(cell.x - h.x, cell.y - h.y)
      if (h.falloff === 'edge') {
        if (!poly || !dir)
          fail('E_AUTHORING_SHADE_HIGHLIGHT', '/highlights/' + i, 'edge falloff needs a region poly and dir')
        const edgeDist = distanceToRing({ x: cell.x, y: cell.y }, poly)
        if (edgeDist > width) return
        const n = inwardNormal({ x: cell.x, y: cell.y }, poly)
        // 与 levelAt 同一个受光口径：lit = max(0, −(n·dir))；两处符号相反会让「沿边高光」照反
        const facing = -(n.x * dir.x + n.y * dir.y)
        if (facing <= 0) return
        cell.level = clamp(cell.level + h.gain * facing * (1 - edgeDist / width), 0, 1)
        return
      }
      if (d > width) return
      cell.level = clamp(cell.level + h.gain * (1 - d / width), 0, 1)
    })
  })
}

export function celShade(input: ShadeInput): ShadeResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_SHADE_INPUT', '/', 'expected an object')
  const ramp = input.ramp
  if (!Array.isArray(ramp) || ramp.length < 2) fail('E_AUTHORING_SHADE_RAMP', '/ramp', 'ramp needs at least 2 steps')
  const top = ramp.length - 1
  const globalLight = input.light === undefined ? null : normLight(input.light, '/light')

  if (input.field) {
    const f = input.field
    if (!Number.isInteger(f.cols) || !Number.isInteger(f.rows) || f.cols < 1 || f.rows < 1) {
      fail('E_AUTHORING_SHADE_FIELD', '/field', 'field needs positive integer cols/rows')
    }
    if (!Array.isArray(f.colors) || f.colors.length !== f.cols * f.rows) {
      fail('E_AUTHORING_SHADE_FIELD', '/field/colors', 'field.colors length must be cols*rows')
    }
    // 外部色场直通：不改色、不重量化（诊断与呈现能力验证专用，不作渲染输入）
    return { ramp: [...ramp], regions: [], field: { cols: f.cols, rows: f.rows, colors: [...f.colors] } }
  }

  if (!Array.isArray(input.regions) || input.regions.length === 0) {
    fail('E_AUTHORING_SHADE_INPUT', '/regions', 'regions must be a non-empty array')
  }

  const regions: ShadeRegionResult[] = input.regions.map((region, index) => {
    const path = '/regions/' + index
    const light = region.light ? normLight(region.light, path + '/light') : (globalLight ?? normLight(undefined, path))
    const base = region.baseLevel ?? 0.35
    if (!Number.isFinite(base) || base < 0 || base > 1)
      fail('E_AUTHORING_SHADE_BASE', path + '/baseLevel', 'baseLevel must be within [0,1]')

    if (region.step !== undefined && (!Number.isFinite(region.step) || region.step <= 0)) {
      fail('E_AUTHORING_SHADE_STEP', path + '/step', 'step must be a positive number')
    }
    let samples: Array<{ x: number; y: number; normal: { x: number; y: number } }> = []
    if (region.samples) {
      samples = region.samples.map((s, i) => {
        if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || !Array.isArray(s.normal) || s.normal.length !== 2) {
          fail('E_AUTHORING_SHADE_SAMPLE', path + '/samples/' + i, 'sample needs finite x/y and normal [x,y]')
        }
        return { x: s.x, y: s.y, normal: { x: s.normal[0], y: s.normal[1] } }
      })
    } else if (region.poly) {
      if (region.poly.length < 3) fail('E_AUTHORING_SHADE_REGION', path + '/poly', 'poly needs at least 3 points')
      const step = region.step ?? 1
      if (!Number.isFinite(step) || step <= 0)
        fail('E_AUTHORING_SHADE_STEP', path + '/step', 'step must be a positive number')
      samples = samplePoly(region.poly, step)
    } else {
      fail('E_AUTHORING_SHADE_REGION', path, 'region needs poly or samples')
    }

    const cells: ShadeCell[] = samples.map((s) => {
      const level = levelAt(s.normal, light, base)
      return { x: s.x, y: s.y, level, step: Math.round(level * top) }
    })
    if (region.highlights) {
      applyHighlights(cells, region.poly, region.highlights)
      // 档号在改完亮度之后重算：高光改了 level 而不改 step，会让「高出 2 档」在读数上永远看不出来
      cells.forEach((cell) => {
        cell.step = Math.round(cell.level * top)
      })
    }
    if (region.gradient) {
      const g = region.gradient
      if (!Number.isFinite(g.from) || !Number.isFinite(g.to))
        fail('E_AUTHORING_SHADE_GRADIENT', path + '/gradient', 'gradient needs finite from/to')
      cells.forEach((cell) => {
        cell.gradient = { start: g.from, end: g.to }
      })
    }
    if (region.alt !== undefined) {
      if (typeof region.alt !== 'string' || region.alt.length === 0)
        fail('E_AUTHORING_SHADE_ALT', path + '/alt', 'alt must be a non-empty color/role string')
      cells.forEach((cell) => {
        cell.alt = region.alt as string
      })
    }
    const mean = cells.length === 0 ? 0 : cells.reduce((sum, c) => sum + c.level, 0) / cells.length
    const distinct = new Set(cells.map((c) => c.step)).size
    return { id: region.id ?? 'region.' + index, mean, distinct, cells }
  })

  return { ramp: [...ramp], regions }
}

const lightSchema = obj(
  { dir: arr(num(), { minItems: 2, maxItems: 2 }), intensity: num({ minimum: 0 }), ambient: num({ minimum: 0 }) },
  ['dir', 'intensity']
)

export const CEL_SHADE_SPEC: MemberSpec = spec({
  name: 'cel.shade',
  dir: 'shading',
  summary: '按区域与光向分配档位；每区域可带自己的光与局部高光（N1 逐根明暗）；field 分支是外部色场直通',
  level: 'L1',
  params: obj(
    {
      ramp: arr(num(), { minItems: 2 }),
      light: lightSchema,
      regions: arr(
        obj(
          {
            id: str(),
            poly: poly(3),
            samples: arr(
              obj({ x: num(), y: num(), normal: arr(num(), { minItems: 2, maxItems: 2 }) }, ['x', 'y', 'normal'])
            ),
            light: lightSchema,
            baseLevel: num({ minimum: 0, maximum: 1, default: 0.35 }),
            highlights: arr(
              obj(
                {
                  x: num(),
                  y: num(),
                  gain: num(),
                  falloff: str(['point', 'edge']),
                  dir: arr(num(), { minItems: 2, maxItems: 2 }),
                  widthCells: num({ minimum: 0 })
                },
                ['x', 'y', 'gain']
              )
            ),
            gradient: obj({ from: num(), to: num() }, ['from', 'to']),
            alt: str(),
            step: num({ minimum: 0, default: 1 })
          },
          []
        ),
        { minItems: 1 }
      ),
      field: obj({ cols: num({ minimum: 1 }), rows: num({ minimum: 1 }), colors: arr(str()) }, [
        'cols',
        'rows',
        'colors'
      ])
    },
    ['ramp'],
    { branchGroups: [{ id: 'shade-input', relation: 'exactly-one', members: ['regions', 'field'] }] }
  ),
  // 顶层默认值只列参数面里真实存在的属性；regions[] 内部的默认写在 items 的 default 上（下面两行）
  defaults: { light: { dir: [0, -1], intensity: 1, ambient: 0.2 } },
  errors: [
    'E_AUTHORING_SHADE_INPUT',
    'E_AUTHORING_SHADE_RAMP',
    'E_AUTHORING_SHADE_REGION',
    'E_AUTHORING_SHADE_SAMPLE',
    'E_AUTHORING_SHADE_LIGHT',
    'E_AUTHORING_SHADE_BASE',
    'E_AUTHORING_SHADE_STEP',
    'E_AUTHORING_SHADE_HIGHLIGHT',
    'E_AUTHORING_SHADE_GRADIENT',
    'E_AUTHORING_SHADE_ALT',
    'E_AUTHORING_SHADE_FIELD'
  ],
  since: '0.1.0'
})
